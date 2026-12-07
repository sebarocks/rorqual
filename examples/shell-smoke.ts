/**
 * Smoke opt-in del runner real de `shell` (entrega 6.3).
 *
 *   deno task smoke:shell
 *
 * Los tests de la capacidad usan un puerto de procesos falso, así que no necesitan permisos y tampoco
 * tocan el `Deno.Command` real. Este smoke cubre ese hueco: usa los puertos por defecto (procesos y
 * rutas de Deno) y comprueba la salida, el código de salida, el truncado, el plazo que mata el
 * proceso, el `cwd` resuelto contra un root real y el ciclo completo de autorización —la solicitud
 * se publica, el smoke la resuelve y solo entonces arranca el proceso—. Requiere `--allow-run` y
 * `--allow-read=.` para canonicalizar los roots del `cwd`.
 *
 * Los procesos se piden con el propio intérprete de Deno como comando permitido
 * (`Deno.execPath()`), que es portable: no depende de `sh`, `echo` ni de ninguna ruta de POSIX.
 * Permitir un intérprete equivale a permitir cualquier cosa que sepa ejecutar: es aceptable en un
 * smoke y **no** es un patrón para copiar en una composición real (ver `ShellProviderOptions`).
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  approvalComponent,
  type ApprovalRequest,
  eventsComponent,
  HarnessError,
  modelsProvider,
  runManagerComponent,
  type SessionFileSystem,
  sessionStoreComponent,
  shellProvider,
  shellTools,
  staticModels,
  toolsProvider,
} from "@rorqual/harness"
import { denoCommandRunner, denoPathPort } from "@rorqual/platform-deno"

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:shell failed: ${label}`)
  checks.push(label)
}

function memoryFileSystem(): SessionFileSystem {
  const files = new Map<string, string>()
  return {
    ensureDirectory: () => Promise.resolve(),
    listFiles: (path) =>
      Promise.resolve(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1)),
      ),
    listDirectories: () => Promise.resolve([]),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    appendTextFile: (path, content) => {
      files.set(path, (files.get(path) ?? "") + content)
      return Promise.resolve()
    },
    rename: (from, to) => {
      const content = files.get(from)
      if (content === undefined) return Promise.resolve(false)
      files.delete(from)
      files.set(to, content)
      return Promise.resolve(true)
    },
    remove: (path) => {
      files.delete(path)
      return Promise.resolve()
    },
  }
}

const deno = Deno.execPath()
const root = Deno.cwd()

const MODEL = { provider: "smoke", model: "smoke" } as const

const ctx = Context.create()
await ctx.use(eventsComponent()).await()
await ctx.use(
  modelsProvider(staticModels([{
    ref: MODEL,
    llm: { complete: () => Promise.resolve({ content: "smoke answer" }) },
  }], { default: MODEL })),
).await()
await ctx.use(toolsProvider([])).await()
await ctx.use(sessionStoreComponent({
  directory: "shell-smoke",
  workspace: Deno.cwd(),
  fileSystem: memoryFileSystem(),
  model: MODEL,
  composition: [
    // La política consulta: el smoke contesta cada solicitud, así que el camino que se recorre es el
    // real (publicar, esperar, resolver) y no el atajo de `allow`.
    approvalComponent({ policy: () => "ask", timeoutMs: 30_000 }),
    shellProvider({
      commands: [deno],
      cwdRoots: [root],
      runner: denoCommandRunner,
      fileSystem: denoPathPort,
      timeoutMs: 10_000,
      maxOutputBytes: 1024,
    }),
    shellTools(),
    agentComponent(),
  ],
  createId: () => `session-${checks.length}`,
})).await()
await ctx.use(runManagerComponent()).await()

const session = await ctx.sessionStore.create()
const approval = session.service("approval")
check("la sesión monta las capacidades approval y shell", approval !== undefined)

/** Espera la próxima solicitud de autorización, con plazo para que un fallo no cuelgue el smoke. */
function nextApproval(): Promise<ApprovalRequest> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("smoke:shell timed out waiting for approval")),
      5000,
    )
    const unsubscribe = ctx.events.subscribe((event) => {
      if (event.type !== "approval.requested") return
      clearTimeout(timer)
      unsubscribe()
      resolve(event.request)
    })
  })
}

/** Ejecuta la tool resolviendo en paralelo la autorización que la capacidad publique. */
async function run(
  input: unknown,
  decision: { readonly outcome: "allowed" | "denied"; readonly reason?: string } = {
    outcome: "allowed",
  },
): Promise<unknown> {
  const resolving = nextApproval().then((request) => {
    approval!.resolve(request.id, decision)
    return request
  })
  const result = session.tools.execute("run_command", input)
  const [request, outcome] = await Promise.all([
    resolving,
    result.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    ),
  ])
  check(
    `la autorización pedida es de clase shell y de la tool run_command (${request.kind})`,
    request.kind === "shell" && request.tool === "run_command" && request.sessionId === session.id,
  )
  if ("error" in outcome) throw outcome.error
  return outcome.value
}

try {
  const hello = await run({
    command: deno,
    args: ["eval", "--no-config", "console.log('hola')"],
  }) as { code: number; stdout: string; stderr: string; truncated: boolean }
  check("el proceso real devuelve su stdout", hello.stdout === "hola\n")
  check("el proceso real informa el código 0 y no trunca", hello.code === 0 && !hello.truncated)

  const failed = await run({
    command: deno,
    args: ["eval", "--no-config", "console.error('boom'); Deno.exit(3)"],
  }) as { code: number; stderr: string }
  check("el código de salida real viaja (3)", failed.code === 3)
  check("el stderr real viaja", failed.stderr === "boom\n")

  const cut = await run({
    command: deno,
    args: ["eval", "--no-config", "console.log('1234567890')"],
    maxOutputBytes: 4,
  }) as { stdout: string; truncated: boolean }
  check("el tope por llamada trunca la salida real", cut.stdout === "1234" && cut.truncated)

  const started = Date.now()
  const timedOut = await run({
    command: deno,
    args: ["eval", "--no-config", "await new Promise((resolve) => setTimeout(resolve, 5000))"],
    timeoutMs: 200,
  }).then(() => undefined, (error: unknown) => error)
  const elapsed = Date.now() - started
  check(
    "el plazo mata el proceso real con código timeout",
    timedOut instanceof HarnessError && timedOut.code === "timeout",
  )
  check(`el proceso moribundo no espera al comando (${elapsed} ms)`, elapsed < 4000)

  const cwd = await run({
    command: deno,
    args: ["eval", "--no-config", "console.log(Deno.cwd())"],
    cwd: "docs",
  }) as { stdout: string }
  check("el cwd real se resuelve contra el root", cwd.stdout.trim().endsWith("/docs"))

  const denied = await run({
    command: deno,
    args: ["eval", "--no-config", "console.log('no deberia salir')"],
  }, { outcome: "denied", reason: "smoke" }).then(() => undefined, (error: unknown) => error)
  check(
    "una decisión denegada no arranca el proceso",
    denied instanceof HarnessError && denied.code === "permission_denied",
  )

  const outside = await session.tools.execute("run_command", {
    command: "sh",
    args: ["-c", "true"],
  })
    .then(() => undefined, (error: unknown) => error)
  check(
    "un comando fuera de la allowlist se rechaza sin autorización",
    outside instanceof HarnessError && outside.code === "permission_denied",
  )
} finally {
  await ctx.fiber.dispose()
}

console.log(`smoke:shell ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)
