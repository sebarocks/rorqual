/**
 * Smoke opt-in de la contención real con `bwrap` (Fase 16, E16.2).
 *
 *   deno task smoke:containment
 *
 * Los tests del backend prueban el `argv` con un runner falso; este smoke cruza el kernel. Monta una
 * sesión `workspace-write` con el backend real, el runner de Deno y el filesystem de Deno, y
 * comprueba lo que el contrato promete: escribir dentro del workspace se permite, escribir fuera se
 * deniega con la marca del sandbox, `read-only` no lanza procesos y el plazo mata el árbol. También
 * comprueba que el reporte dice `full` y que el veredicto del probe habilita los modos.
 *
 * Sin `bwrap` (o con namespaces de usuario deshabilitados) el smoke **se omite** con el motivo del
 * probe; no finge una contención que no se aplicó. `RORQUAL_BWRAP` permite apuntar a otro binario.
 *
 * Necesita `--allow-run` (lanza `bwrap`), `--allow-read` y `--allow-write` sobre el repositorio (el
 * workspace, las sesiones y los temporales del smoke viven bajo `.scratch/`) y `--allow-env` solo
 * para leer `RORQUAL_BWRAP`.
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
import { denoCommandRunner, denoPathPort, denoSessionFileSystem } from "@rorqual/platform-deno"
import { bwrapBackend, bwrapProbeCommand, readBwrapVerdict } from "@rorqual/sandbox"

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:containment failed: ${label}`)
  checks.push(label)
}

const decoder = new TextDecoder()
const binary = Deno.env.get("RORQUAL_BWRAP") ?? "bwrap"

/** Ejecuta el probe funcional con el runner real; el error se traduce a «no disponible». */
async function probeBwrap(): Promise<ReturnType<typeof readBwrapVerdict>> {
  const probe = bwrapProbeCommand({ binary })
  try {
    const output = await denoCommandRunner.run({
      command: probe.command,
      args: probe.args,
      cwd: Deno.cwd(),
      env: {},
      signal: new AbortController().signal,
    })
    return readBwrapVerdict({ code: output.code, stderr: decoder.decode(output.stderr) })
  } catch (error) {
    return readBwrapVerdict({
      error: error instanceof Error ? error.message : describe(error),
    })
  }
}

const verdict = await probeBwrap()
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

const exists = (path: string): Promise<boolean> => Deno.stat(path).then(() => true, () => false)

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

console.log(`smoke:containment ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)

/** Describe un error sin depender de su forma. */
function describe(value: unknown): string {
  return typeof value === "string" ? value : String(value)
}
