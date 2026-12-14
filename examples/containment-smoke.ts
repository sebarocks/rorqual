/**
 * Smoke opt-in de la contención real: `bwrap` en Linux (Fase 16, E16.2) y Microsoft MXC en
 * Windows 11 24H2+ (**P37**).
 *
 *   deno task smoke:containment
 *
 * Los tests de los backends prueban el `argv` y la política JSON con un runner falso; este smoke
 * cruza el kernel real. Monta una sesión `workspace-write` con el backend real, el runner de Deno
 * y el filesystem de Deno, y comprueba lo que el contrato promete: escribir dentro del workspace
 * se permite, escribir fuera se deniega con la marca del sandbox (`[sandbox: bwrap]` o
 * `[sandbox: mxc]`), un fallo normal sin firma conserva su código de salida, `read-only` no lanza
 * procesos y el plazo mata el árbol.
 *
 * Sin backend utilizable (`bwrap` sin userns en Linux, o sin `wxc-exec.exe` / Windows 11 24H2+ en
 * Windows) el smoke **se omite** con el motivo del probe; no finge una contención que no se aplicó.
 * Variables de entorno: `RORQUAL_BWRAP` (Linux), `RORQUAL_MXC_EXEC` y `RORQUAL_MXC_CONTRACT`
 * (Windows).
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  approvalComponent,
  type ContainmentService,
  eventsComponent,
  HarnessError,
  modelsProvider,
  runManagerComponent,
  sessionStoreComponent,
  shellProvider,
  staticModels,
  toolsProvider,
} from "@rorqual/harness"
import { containmentProbe } from "@rorqual/harness-deno"
import {
  denoCommandRunner,
  denoEnvironment,
  denoPathPort,
  denoSessionFileSystem,
} from "@rorqual/platform-deno"
import {
  bwrapBackend,
  bwrapProbeCommand,
  MXC_DENIAL_PREFIX,
  readBwrapVerdict,
} from "@rorqual/sandbox"

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:containment failed: ${label}`)
  checks.push(label)
}

const WINDOWS_SMOKE_ENV: readonly string[] = [
  "COMSPEC",
  "LOCALAPPDATA",
  "PATH",
  "PATHEXT",
  "PROGRAMFILES",
  "PROGRAMFILES(X86)",
  "SYSTEMDRIVE",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "USERPROFILE",
  "WINDIR",
]

const exists = (path: string): Promise<boolean> => Deno.stat(path).then(() => true, () => false)

/** Describe un error sin depender de su forma. */
function describe(value: unknown): string {
  return typeof value === "string" ? value : String(value)
}

/** Smoke en Linux con `bwrap` (`enforcement: "full"`). */
async function runLinuxSmoke(): Promise<void> {
  const decoder = new TextDecoder()
  const binary = Deno.env.get("RORQUAL_BWRAP") ?? "bwrap"

  const probe = bwrapProbeCommand({ binary })
  let verdict: ReturnType<typeof readBwrapVerdict>
  try {
    const output = await denoCommandRunner.run({
      command: probe.command,
      args: probe.args,
      cwd: Deno.cwd(),
      env: {},
      signal: new AbortController().signal,
    })
    verdict = readBwrapVerdict({ code: output.code, stderr: decoder.decode(output.stderr) })
  } catch (error) {
    verdict = readBwrapVerdict({
      error: error instanceof Error ? error.message : describe(error),
    })
  }

  if (!verdict.available) {
    console.log(`smoke:containment omitido: ${verdict.reason ?? "bwrap no está disponible"}`)
    console.log(
      "  instala bubblewrap y verifica que el host permita namespaces de usuario; " +
        "RORQUAL_BWRAP apunta a otro binario. Ver dev-docs/guia-uso.md.",
    )
    Deno.exit(0)
  }

  const base = `${Deno.cwd()}/.scratch/containment-smoke`
  const workspace = `${base}/workspace`
  const outside = `${base}/outside`
  await Deno.remove(base, { recursive: true }).catch(() => {})
  await Deno.mkdir(workspace, { recursive: true })
  await Deno.mkdir(outside, { recursive: true })

  const backend = bwrapBackend({ verdict, binary })
  const MODEL = { provider: "smoke", model: "smoke" } as const

  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(
    modelsProvider(staticModels([{
      ref: MODEL,
      llm: { complete: () => Promise.resolve({ content: "smoke" }) },
    }], { default: MODEL })),
  ).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: `${base}/sessions`,
    workspace,
    fileSystem: denoSessionFileSystem,
    model: MODEL,
    mode: "workspace-write",
    containment: backend,
    composition: [
      approvalComponent({ policy: () => "allow" }),
      shellProvider({
        commands: ["/bin/sh"],
        cwdRoots: [workspace],
        runner: denoCommandRunner,
        fileSystem: denoPathPort,
        timeoutMs: 10_000,
      }),
      agentComponent(),
    ],
  })).await()
  await ctx.use(runManagerComponent()).await()

  try {
    const session = await ctx.sessionStore.create()
    const containment = session.service("containment") as ContainmentService
    check(
      "el reporte de la sesión dice workspace-write/full/bwrap",
      containment.mode === "workspace-write" &&
        containment.enforcement === "full" &&
        containment.backend === "bwrap",
    )
    const view = ctx.sessionStore.view(session.id)
    check(
      "la vista publica el reporte serializable sin funciones",
      view?.containment?.mode === "workspace-write" &&
        view.containment.enforcement === "full" &&
        view.containment.backend === "bwrap",
    )

    const shell = session.service("shell")
    check("la sesión monta el shell", shell !== undefined)

    const inside = await shell!.run({
      command: "/bin/sh",
      args: ["-c", "printf hola > inside.txt"],
    })
    check("escribir dentro del workspace se permite", inside.code === 0)
    check(
      "el archivo escrito dentro se ve en el host",
      (await Deno.readTextFile(`${workspace}/inside.txt`)) === "hola",
    )

    const denied = await shell!.run({
      command: "/bin/sh",
      args: ["-c", `printf malo > ${outside}/x.txt`],
    }).then(() => undefined, (error: unknown) => error)
    check(
      "escribir fuera se clasifica como denegación del sandbox",
      denied instanceof HarnessError &&
        denied.code === "permission_denied" &&
        denied.message.includes("[sandbox: bwrap]"),
    )
    check(
      "el motivo lleva el dialecto EROFS del perfil",
      denied instanceof Error && denied.message.includes("Read-only file system"),
    )
    check("la escritura fuera no llega al host", !(await exists(`${outside}/x.txt`)))

    const failed = await shell!.run({ command: "/bin/sh", args: ["-c", "exit 7"] })
    check("un fallo sin firma sigue siendo un resultado con código", failed.code === 7)

    const readOnly = await ctx.sessionStore.create({ mode: "read-only" })
    const marker = `${workspace}/read-only.txt`
    const refused = await readOnly.service("shell")!.run({
      command: "/bin/sh",
      args: ["-c", `printf x > ${marker}`],
    }).then(() => undefined, (error: unknown) => error)
    check(
      "read-only no lanza procesos",
      refused instanceof HarnessError && refused.code === "permission_denied",
    )
    check("read-only no deja marca en el workspace", !(await exists(marker)))

    const started = Date.now()
    const timedOut = await shell!.run({
      command: "/bin/sh",
      args: ["-c", "sleep 5"],
      timeoutMs: 200,
    }).then(() => undefined, (error: unknown) => error)
    const elapsed = Date.now() - started
    check(
      "el plazo mata el árbol del sandbox con código timeout",
      timedOut instanceof HarnessError && timedOut.code === "timeout",
    )
    check(`el proceso no sobrevive al plazo (${elapsed} ms)`, elapsed < 3000)
  } finally {
    await ctx.fiber.dispose()
    await Deno.remove(base, { recursive: true }).catch(() => {})
  }
}

/** Smoke en Windows 11 24H2+ con Microsoft MXC (`enforcement: "partial"`). */
async function runWindowsSmoke(): Promise<void> {
  const setup = await containmentProbe({
    mxcExec: Deno.env.get("RORQUAL_MXC_EXEC"),
    mxcContract: Deno.env.get("RORQUAL_MXC_CONTRACT"),
    cwd: Deno.cwd(),
  })
  if (!setup.verdict.available || setup.backend === undefined) {
    console.log(`smoke:containment omitido: ${setup.verdict.reason ?? "mxc no está disponible"}`)
    console.log(
      "  requiere Windows 11 24H2+ y @microsoft/mxc-sdk (wxc-exec.exe, contrato 1.0.0) instalado, " +
        "en PATH o en RORQUAL_MXC_EXEC. Ver dev-docs/windows.md.",
    )
    Deno.exit(0)
  }

  const base = `${Deno.cwd()}\\.scratch\\containment-smoke`
  const workspace = `${base}\\workspace`
  const outside = `${base}\\outside`
  await Deno.remove(base, { recursive: true }).catch(() => {})
  await Deno.mkdir(workspace, { recursive: true })
  await Deno.mkdir(outside, { recursive: true })

  const MODEL = { provider: "smoke", model: "smoke" } as const
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(
    modelsProvider(staticModels([{
      ref: MODEL,
      llm: { complete: () => Promise.resolve({ content: "smoke" }) },
    }], { default: MODEL })),
  ).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: `${base}\\sessions`,
    workspace,
    fileSystem: denoSessionFileSystem,
    model: MODEL,
    mode: "workspace-write",
    containment: setup.backend,
    composition: [
      approvalComponent({ policy: () => "allow" }),
      shellProvider({
        commands: ["cmd.exe"],
        cwdRoots: [workspace],
        envAllowlist: WINDOWS_SMOKE_ENV,
        environment: denoEnvironment,
        runner: denoCommandRunner,
        fileSystem: denoPathPort,
        timeoutMs: 15_000,
      }),
      agentComponent(),
    ],
  })).await()
  await ctx.use(runManagerComponent()).await()

  try {
    const session = await ctx.sessionStore.create()
    const containment = session.service("containment") as ContainmentService
    check(
      "el reporte de la sesión dice workspace-write/partial/mxc",
      containment.mode === "workspace-write" &&
        containment.enforcement === "partial" &&
        containment.backend === "mxc",
    )
    const view = ctx.sessionStore.view(session.id)
    check(
      "la vista publica el reporte serializable sin funciones",
      view?.containment?.mode === "workspace-write" &&
        view.containment.enforcement === "partial" &&
        view.containment.backend === "mxc",
    )

    const shell = session.service("shell")
    check("la sesión monta el shell", shell !== undefined)

    const inside = await shell!.run({
      command: "cmd.exe",
      args: ["/d", "/c", "echo hola> inside.txt"],
    })
    check("escribir dentro del workspace se permite", inside.code === 0)
    check(
      "el archivo escrito dentro se ve en el host",
      (await Deno.readTextFile(`${workspace}\\inside.txt`)).trim() === "hola",
    )

    // Usamos ruta relativa `..\outside\x.txt` para evitar el citado anidado de `cmd.exe /c`
    // cuando la ruta del repositorio contiene espacios.
    const denied = await shell!.run({
      command: "cmd.exe",
      args: ["/d", "/c", "echo malo> ..\\outside\\x.txt"],
    }).then(() => undefined, (error: unknown) => error)
    check(
      "escribir fuera se clasifica como denegación del sandbox",
      denied instanceof HarnessError &&
        denied.code === "permission_denied" &&
        denied.message.includes("[sandbox: mxc]"),
    )
    check(
      "el motivo lleva la firma canónica de captureDenials",
      denied instanceof Error && denied.message.includes(MXC_DENIAL_PREFIX),
    )
    check("la escritura fuera no llega al host", !(await exists(`${outside}\\x.txt`)))

    const hostTemp = Deno.env.get("TEMP") ?? Deno.env.get("TMP")
    const probeName = `rorqual-smoke-${crypto.randomUUID()}.txt`
    const tempCheck = await shell!.run({
      command: "cmd.exe",
      args: ["/d", "/c", `echo ok> %TEMP%\\${probeName} && echo %TEMP%`],
    })
    const sandboxTemp = tempCheck.stdout.trim()
    const sandboxTempLower = sandboxTemp.toLowerCase()
    const hostTempLower = hostTemp?.trim().replace(/[\\/]+$/, "").toLowerCase()
    check("escribir en %TEMP% privado dentro de workspace-write se permite", tempCheck.code === 0)
    check(
      `%TEMP% está aislado del host (${sandboxTemp})`,
      sandboxTemp.length > 0 &&
        sandboxTempLower.replace(/[\\/]+$/, "") !== hostTempLower &&
        (sandboxTempLower.includes("rorqual-mxc-") ||
          sandboxTempLower.includes("\\ac\\temp") ||
          sandboxTempLower.includes("sandbox.")),
    )
    if (hostTemp !== undefined && hostTemp.length > 0) {
      check(
        "lo escrito en %TEMP% del sandbox no aparece en el %TEMP% del host",
        !(await exists(`${hostTemp.replace(/[\\/]+$/, "")}\\${probeName}`)),
      )
    }

    const failed = await shell!.run({ command: "cmd.exe", args: ["/d", "/c", "exit 7"] })
    check("un fallo sin firma sigue siendo un resultado con código", failed.code === 7)

    const readOnly = await ctx.sessionStore.create({ mode: "read-only" })
    const marker = `${workspace}\\read-only.txt`
    const refused = await readOnly.service("shell")!.run({
      command: "cmd.exe",
      args: ["/d", "/c", "echo x> read-only.txt"],
    }).then(() => undefined, (error: unknown) => error)
    check(
      "read-only no lanza procesos",
      refused instanceof HarnessError && refused.code === "permission_denied",
    )
    check("read-only no deja marca en el workspace", !(await exists(marker)))

    const started = Date.now()
    const timedOut = await shell!.run({
      command: "cmd.exe",
      args: ["/d", "/c", "ping -n 6 127.0.0.1 >nul"],
      timeoutMs: 400,
    }).then(() => undefined, (error: unknown) => error)
    const elapsed = Date.now() - started
    check(
      "el plazo mata el árbol del sandbox con código timeout",
      timedOut instanceof HarnessError && timedOut.code === "timeout",
    )
    check(`el proceso no sobrevive al plazo (${elapsed} ms)`, elapsed < 4000)
  } finally {
    await ctx.fiber.dispose()
    await Deno.remove(base, { recursive: true }).catch(() => {})
  }
}

if (Deno.build.os === "windows") {
  await runWindowsSmoke()
} else if (Deno.build.os === "linux") {
  await runLinuxSmoke()
} else {
  console.log(`smoke:containment omitido: sin backend verificado para ${Deno.build.os}`)
  Deno.exit(0)
}

console.log(`smoke:containment ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)
