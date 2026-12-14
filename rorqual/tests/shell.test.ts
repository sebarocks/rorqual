/**
 * Pruebas de la entrega 6.3: la capacidad `shell` y su tool `run_command`.
 *
 * El puerto de procesos es falso y registra cada orden de ejecución, así que «no se lanzó el
 * proceso» es una aserción directa: `specs.length` y el aborto de la señal. El puerto de rutas
 * también es en memoria, para validar el `cwd` con symlinks sin tocar el disco ni pedir permisos.
 * Ninguna prueba necesita `--allow-run`, `--allow-read` ni `--allow-env`.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalRequest,
  type CommandRunner,
  type CommandRunOutput,
  type CommandRunSpec,
  eventsComponent,
  HarnessError,
  type HarnessErrorCode,
  HarnessErrorCode as Codes,
  type Llm,
  type PathPort,
  shellProvider,
  type ShellProviderOptions,
  shellTools,
  toolsProvider,
  veto,
} from "../mod.ts"
import {
  installBase,
  installStorage,
  MemorySessionFileSystem,
  withTimeout,
} from "./support/harness.ts"
import "../src/contracts.ts"

const encoder = new TextEncoder()

function bytes(text: string): Uint8Array {
  return encoder.encode(text)
}

/** Puerto de procesos falso: registra las órdenes y devuelve la salida que se le guionice. */
class FakeRunner implements CommandRunner {
  readonly specs: CommandRunSpec[] = []
  readonly #behaviour: (spec: CommandRunSpec) => Promise<CommandRunOutput> | CommandRunOutput

  constructor(
    behaviour: (spec: CommandRunSpec) => Promise<CommandRunOutput> | CommandRunOutput = () => ({
      code: 0,
      stdout: bytes("ok\n"),
      stderr: new Uint8Array(),
    }),
  ) {
    this.#behaviour = behaviour
  }

  run(spec: CommandRunSpec): Promise<CommandRunOutput> {
    this.specs.push(spec)
    return Promise.resolve(this.#behaviour(spec))
  }
}

/**
 * Runner que no termina hasta que se aborta su señal, como el `Deno.Command` real: al abortar
 * resuelve con el código de un proceso muerto por SIGTERM en vez de rechazar.
 */
function hangingRunner(): {
  readonly runner: CommandRunner & { readonly specs: CommandRunSpec[] }
  readonly started: Promise<void>
} {
  let markStarted!: () => void
  const started = new Promise<void>((resolve) => markStarted = resolve)
  const specs: CommandRunSpec[] = []
  const runner = {
    specs,
    run(spec: CommandRunSpec) {
      specs.push(spec)
      markStarted()
      return new Promise<CommandRunOutput>((resolve) => {
        spec.signal.addEventListener("abort", () => {
          resolve({ code: 143, stdout: new Uint8Array(), stderr: new Uint8Array() })
        }, { once: true })
      })
    },
  }
  return { runner, started }
}

/**
 * Puerto de rutas en memoria: directorios, archivos y symlinks.
 *
 * Reproduce los errores que produce Deno por nombre, que es lo único que la resolución consulta.
 */
class MemoryPathPort implements PathPort {
  readonly pathStyle = "posix" as const
  readonly #directories = new Set<string>(["/"])
  readonly #files = new Set<string>()
  readonly #symlinks = new Map<string, string>()
  readonly #failures = new Map<string, () => Error>()

  addDirectory(path: string): this {
    this.#directories.add(normalize(path))
    for (const parent of parents(path)) this.#directories.add(parent)
    return this
  }

  addFile(path: string): this {
    this.#files.add(normalize(path))
    for (const parent of parents(path)) this.#directories.add(parent)
    return this
  }

  addSymlink(path: string, target: string): this {
    this.#symlinks.set(normalize(path), target)
    for (const parent of parents(path)) this.#directories.add(parent)
    return this
  }

  /** Hace que el puerto lance el error que produce esa fábrica para esa ruta. */
  fail(path: string, error: () => Error): this {
    this.#failures.set(normalize(path), error)
    return this
  }

  realPath(path: string): Promise<string> {
    this.#checkFailure(path)
    let resolved = "/"
    for (const segment of segmentsOf(path)) {
      const candidate = resolved === "/" ? `/${segment}` : `${resolved}/${segment}`
      const link = this.#symlinks.get(candidate)
      if (link === undefined) {
        resolved = candidate
        continue
      }
      resolved = link.startsWith("/") ? normalize(link) : normalize(`${resolved}/${link}`)
    }
    if (!this.#files.has(resolved) && !this.#directories.has(resolved)) {
      throw new Deno.errors.NotFound(`not found: ${resolved}`)
    }
    return Promise.resolve(resolved)
  }

  stat(path: string): Promise<{ readonly isDirectory: boolean }> {
    this.#checkFailure(path)
    const canonical = normalize(path)
    if (this.#directories.has(canonical)) return Promise.resolve({ isDirectory: true })
    if (this.#files.has(canonical)) return Promise.resolve({ isDirectory: false })
    throw new Deno.errors.NotFound(`not found: ${canonical}`)
  }

  #checkFailure(path: string): void {
    const failure = this.#failures.get(normalize(path))
    if (failure !== undefined) throw failure()
  }
}

function normalize(path: string): string {
  return `/${segmentsOf(path).join("/")}`
}

function segmentsOf(path: string): string[] {
  const result: string[] = []
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      result.pop()
      continue
    }
    result.push(segment)
  }
  return result
}

function parents(path: string): string[] {
  const segments = segmentsOf(path)
  return segments.slice(1).map((_segment, index) => `/${segments.slice(0, index + 1).join("/")}`)
}

interface ApprovalSetup {
  readonly policy?: ApprovalPolicy
  readonly timeoutMs?: number
  readonly createId?: () => string
}

interface ShellSetup {
  readonly commands?: readonly string[]
  readonly cwdRoots?: readonly string[]
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
  readonly envAllowlist?: readonly string[]
  readonly environment?: () => Readonly<Record<string, string>>
  readonly runner: CommandRunner
  readonly paths?: MemoryPathPort
  readonly fileSystem?: PathPort
  /** `false` monta la capacidad sin `approval`; `null` la monta sin config de sesión. */
  readonly approval?: ApprovalSetup | false
  readonly sessionId?: string | null
}

/** Monta `shell` (y `approval` si se pide) en un contexto propio y lo desmonta al terminar. */
async function withShell(
  options: ShellSetup,
  run: (ctx: Context, paths: MemoryPathPort, runner: CommandRunner) => Promise<void>,
): Promise<void> {
  const paths = options.paths ?? new MemoryPathPort().addDirectory("/ws")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  if (options.approval !== false) {
    const approval = options.approval ?? {}
    await ctx.use(approvalComponent({
      policy: approval.policy ?? (() => "allow"),
      ...(approval.timeoutMs === undefined ? {} : { timeoutMs: approval.timeoutMs }),
      ...(approval.createId === undefined ? {} : { createId: approval.createId }),
    })).await()
  }
  const provider: ShellProviderOptions = {
    commands: options.commands ?? ["echo"],
    cwdRoots: options.cwdRoots ?? ["/ws"],
    runner: options.runner,
    fileSystem: options.fileSystem ?? paths,
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    ...(options.maxOutputBytes === undefined ? {} : { maxOutputBytes: options.maxOutputBytes }),
    ...(options.envAllowlist === undefined ? {} : { envAllowlist: options.envAllowlist }),
    ...(options.environment === undefined ? {} : { environment: options.environment }),
  }
  const config = options.sessionId === null ? undefined : {
    id: options.sessionId ?? "test-session",
    createdAt: "2026-01-01T00:00:00.000Z",
  }
  await ctx.use(shellProvider(provider), config).await()
  try {
    await run(ctx, paths, options.runner)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function assertShellError(
  action: () => Promise<unknown>,
  code: HarnessErrorCode,
): Promise<string> {
  const error = await assertRejects(action, HarnessError)
  assertEquals(error.code, code)
  return error.message
}

Deno.test("lanza un comando permitido con argv estructurado y el primer root como cwd", async () => {
  const runner = new FakeRunner(() => ({ code: 0, stdout: bytes("hola\n"), stderr: bytes("x") }))
  await withShell({ runner }, async (ctx) => {
    const result = await ctx.shell.run({ command: "echo", args: ["-n", "hola"] })

    assertEquals(result, { code: 0, stdout: "hola\n", stderr: "x", truncated: false })
    assertEquals(runner.specs.length, 1)
    const spec = runner.specs[0]
    assertEquals(spec.command, "echo")
    assertEquals(spec.args, ["-n", "hola"])
    // Sin `cwd` el proceso no hereda el directorio del harness: usa el primer root declarado.
    assertEquals(spec.cwd, "/ws")
    // Sin `envAllowlist` el proceso arranca sin variables.
    assertEquals(spec.env, {})
    assertEquals(spec.signal.aborted, false)
  })
})

Deno.test("los argumentos no se interpretan como una cadena de shell", async () => {
  const runner = new FakeRunner()
  await withShell({ runner }, async (ctx) => {
    await ctx.shell.run({ command: "echo", args: ["; rm -rf /", "a b", "--flag"] })

    assertEquals(runner.specs[0].args, ["; rm -rf /", "a b", "--flag"])
  })
})

Deno.test("un comando fuera de la allowlist se deniega sin pedir autorización", async () => {
  const runner = new FakeRunner()
  const events: string[] = []
  await withShell({ runner, commands: ["echo"] }, async (ctx) => {
    ctx.events.subscribe((event) => events.push(event.type))
    const message = await assertShellError(
      () => ctx.shell.run({ command: "rm", args: ["-rf", "/"] }),
      Codes.PERMISSION_DENIED,
    )

    assertEquals(message.includes("Command is not allowed: rm"), true)
    assertEquals(runner.specs.length, 0)
    // La allowlist precede a la autorización: nadie recibe una solicitud por un comando que no
    // puede ejecutarse.
    assertEquals(events, [])
    assertEquals(ctx.approval.pending(), [])
  })
})

Deno.test("la allowlist se compara de forma exacta", async () => {
  const runner = new FakeRunner()
  await withShell({ runner, commands: ["git"] }, async (ctx) => {
    await assertShellError(
      () => ctx.shell.run({ command: "/usr/bin/git" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(runner.specs.length, 0)
    await ctx.shell.run({ command: "git" })
    assertEquals(runner.specs.length, 1)
  })
})

Deno.test("sin la capacidad approval no se lanza el proceso", async () => {
  const runner = new FakeRunner()
  await withShell({ runner, approval: false }, async (ctx) => {
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo" }),
      Codes.PERMISSION_DENIED,
    )

    assertEquals(message.includes("does not mount the approval capability"), true)
    assertEquals(runner.specs.length, 0)
  })
})

Deno.test("montada fuera de una sesión no hay a quién pedir autorización", async () => {
  const runner = new FakeRunner()
  const events: string[] = []
  await withShell({ runner, sessionId: null }, async (ctx) => {
    ctx.events.subscribe((event) => events.push(event.type))
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo" }),
      Codes.PERMISSION_DENIED,
    )

    assertEquals(message.includes("not mounted in a session"), true)
    assertEquals(runner.specs.length, 0)
    // Sin sesión no se publica una solicitud que ningún cliente podría resolver.
    assertEquals(events, [])
  })
})

Deno.test("una decisión denied no lanza el proceso", async () => {
  const runner = new FakeRunner()
  await withShell({ runner, approval: { policy: () => "deny" } }, async (ctx) => {
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo" }),
      Codes.PERMISSION_DENIED,
    )

    assertEquals(message.includes("denied: policy denies shell"), true)
    assertEquals(runner.specs.length, 0)
  })
})

Deno.test("una decisión allowed lanza el proceso con el cwd y el detalle resueltos", async () => {
  const runner = new FakeRunner()
  const seen: ApprovalRequest[] = []
  await withShell({
    runner,
    paths: new MemoryPathPort().addDirectory("/ws").addDirectory("/ws/sub"),
    // Política por defecto (ask) con ids deterministas: la solicitud se publica y el test la
    // resuelve como haría un transporte.
    approval: { policy: () => "ask", createId: () => "approval-1" },
  }, async (ctx) => {
    ctx.events.subscribe((event) => {
      if (event.type === "approval.requested") seen.push(event.request)
    })
    const resolving = (async () => {
      await withTimeout(
        new Promise<void>((resolve) => {
          const unsubscribe = ctx.events.subscribe((event) => {
            if (event.type !== "approval.requested") return
            unsubscribe()
            resolve()
          })
        }),
      )
      assertEquals(ctx.approval.resolve("approval-1", { outcome: "allowed" }), true)
    })()
    const result = await ctx.shell.run({ command: "echo", args: ["hi"], cwd: "sub" })
    await resolving

    assertEquals(result.code, 0)
    assertEquals(runner.specs[0].cwd, "/ws/sub")
    const { inputDigest, ...request } = seen[0]
    assertEquals(request, {
      id: "approval-1",
      sessionId: "test-session",
      kind: "shell",
      tool: "run_command",
      summary: "Run echo hi in /ws/sub",
      details: { command: "echo", args: ["hi"], cwd: "/ws/sub" },
    })
    assertEquals(typeof inputDigest === "string" && /^[0-9a-f]{64}$/.test(inputDigest), true)
  })
})

Deno.test("el resumen de la autorización se acota y el detalle conserva argv y cwd", async () => {
  const runner = new FakeRunner()
  const long = "a".repeat(500)
  let request: { readonly summary?: string; readonly details?: unknown } = {}
  await withShell({ runner, approval: { policy: () => "ask", timeoutMs: 20 } }, async (ctx) => {
    ctx.events.subscribe((event) => {
      if (event.type === "approval.requested") request = event.request
    })
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo", args: [long], cwd: "/ws" }),
      Codes.PERMISSION_DENIED,
    )

    // Nadie resolvió: el plazo de approval cierra la solicitud como denegada (fail closed).
    assertEquals(message.includes("denied: no decision within 20 ms"), true)
    assertEquals(runner.specs.length, 0)
    const summary = request.summary ?? ""
    assertEquals(Array.from(summary).length, 200)
    assertEquals(summary.endsWith("\u2026"), true)
    assertEquals(request.details, { command: "echo", args: [long], cwd: "/ws" })
  })
})

Deno.test("el plazo vence, mata el proceso y la llamada falla con código timeout", async () => {
  const { runner, started } = hangingRunner()
  await withShell({ runner, commands: ["sleep"], timeoutMs: 10 }, async (ctx) => {
    const running = ctx.shell.run({ command: "sleep", args: ["60"] })
    await started
    const message = await assertShellError(() => running, Codes.TIMEOUT)

    assertEquals(message.includes("Command timed out after 10 ms: sleep"), true)
    assertEquals(runner.specs[0].signal.aborted, true)
  })
})

Deno.test("cancelar la llamada aborta la señal del runner y propaga la cancelación", async () => {
  const { runner, started } = hangingRunner()
  await withShell({ runner, commands: ["sleep"], timeoutMs: 5000 }, async (ctx) => {
    const controller = new AbortController()
    const running = ctx.shell.run({ command: "sleep", args: ["60"] }, controller.signal)
    await started
    controller.abort(new Error("stop the run"))

    await assertRejects(() => running, Error, "stop the run")
    assertEquals(runner.specs[0].signal.aborted, true)
  })
})

Deno.test("un runner que resuelve tras la cancelación no presenta un resultado", async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => release = resolve)
  // Ignora la señal a propósito: simula el proceso que termina en la carrera con el abort.
  const runner: CommandRunner = {
    async run() {
      await gate
      return { code: 0, stdout: bytes("tarde"), stderr: new Uint8Array() }
    },
  }
  await withShell({ runner }, async (ctx) => {
    const controller = new AbortController()
    const running = ctx.shell.run({ command: "echo" }, controller.signal)
    controller.abort(new Error("stop the run"))
    release()

    await assertRejects(() => running, Error, "stop the run")
  })
})

Deno.test("trunca stdout y stderr al tope por flujo", async () => {
  const runner = new FakeRunner(() => ({
    code: 0,
    stdout: bytes("1234567890"),
    stderr: bytes("abcdefghij"),
  }))
  await withShell({ runner, maxOutputBytes: 4 }, async (ctx) => {
    assertEquals(await ctx.shell.run({ command: "echo" }), {
      code: 0,
      stdout: "1234",
      stderr: "abcd",
      truncated: true,
    })
  })
})

Deno.test("un tope que cabe justo no marca truncado", async () => {
  const runner = new FakeRunner(() => ({
    code: 3,
    stdout: bytes("1234"),
    stderr: new Uint8Array(),
  }))
  await withShell({ runner, maxOutputBytes: 4 }, async (ctx) => {
    assertEquals(await ctx.shell.run({ command: "echo" }), {
      code: 3,
      stdout: "1234",
      stderr: "",
      truncated: false,
    })
  })
})

Deno.test("una llamada puede acortar el tope, nunca ampliarlo", async () => {
  const runner = new FakeRunner(() => ({
    code: 0,
    stdout: bytes("1234567890"),
    stderr: new Uint8Array(),
  }))
  await withShell({ runner, maxOutputBytes: 4 }, async (ctx) => {
    assertEquals((await ctx.shell.run({ command: "echo", maxOutputBytes: 2 })).stdout, "12")
    assertEquals((await ctx.shell.run({ command: "echo", maxOutputBytes: 99 })).stdout, "1234")
  })
})

Deno.test("una llamada puede acortar el plazo, nunca ampliarlo", async () => {
  const { runner, started } = hangingRunner()
  await withShell({ runner, commands: ["sleep"], timeoutMs: 15 }, async (ctx) => {
    const running = ctx.shell.run({ command: "sleep", timeoutMs: 5000 })
    await started
    const message = await assertShellError(() => running, Codes.TIMEOUT)

    assertEquals(message.includes("Command timed out after 15 ms: sleep"), true)
  })
})

Deno.test("la salida que no es UTF-8 se decodifica con reemplazo", async () => {
  const runner = new FakeRunner(() => ({
    code: 0,
    stdout: new Uint8Array([0xff, 0xfe, 0x62]),
    stderr: new Uint8Array(),
  }))
  await withShell({ runner }, async (ctx) => {
    // Al contrario que `fs`, la salida de un proceso no falla la llamada: el comando terminó bien.
    assertEquals(await ctx.shell.run({ command: "echo" }), {
      code: 0,
      stdout: "\ufffd\ufffdb",
      stderr: "",
      truncated: false,
    })
  })
})

Deno.test("traduce los errores del runner con código estable", async () => {
  await withShell({
    runner: new FakeRunner(() => {
      throw new Deno.errors.NotFound("spawn echo")
    }),
  }, async (ctx) => {
    await assertShellError(() => ctx.shell.run({ command: "echo" }), Codes.NOT_FOUND)
  })
  await withShell({
    runner: new FakeRunner(() => {
      throw new Deno.errors.PermissionDenied("allow-run")
    }),
  }, async (ctx) => {
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(message.includes("Permission denied: echo"), true)
  })
  // Un error que el puerto no sabe traducir pasa tal cual: no se finge un código estable.
  const unknown = new Error("boom")
  await withShell({
    runner: new FakeRunner(() => {
      throw unknown
    }),
  }, async (ctx) => {
    const error = await assertRejects(() => ctx.shell.run({ command: "echo" }), Error)
    assertEquals(error, unknown)
  })
})

Deno.test("valida el cwd contra los roots", async () => {
  const runner = new FakeRunner()
  const paths = new MemoryPathPort()
    .addDirectory("/ws")
    .addDirectory("/ws/sub")
    .addDirectory("/outside")
    .addFile("/ws/notes.txt")
    .addSymlink("/ws/link", "/outside")
  await withShell({ runner, paths }, async (ctx) => {
    assertEquals((await ctx.shell.run({ command: "echo", cwd: "sub" })).code, 0)
    assertEquals(runner.specs.at(-1)?.cwd, "/ws/sub")
    assertEquals((await ctx.shell.run({ command: "echo", cwd: "/ws/sub" })).code, 0)
    assertEquals(runner.specs.at(-1)?.cwd, "/ws/sub")
    // `..` que no escapa es legítimo y se colapsa.
    assertEquals((await ctx.shell.run({ command: "echo", cwd: "sub/.." })).code, 0)
    assertEquals(runner.specs.at(-1)?.cwd, "/ws")

    await assertShellError(
      () => ctx.shell.run({ command: "echo", cwd: "../outside" }),
      Codes.OUTSIDE_ROOTS,
    )
    await assertShellError(
      () => ctx.shell.run({ command: "echo", cwd: "/outside" }),
      Codes.OUTSIDE_ROOTS,
    )
    // El escape por symlink es la otra forma del mismo escape.
    await assertShellError(
      () => ctx.shell.run({ command: "echo", cwd: "link" }),
      Codes.OUTSIDE_ROOTS,
    )
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo", cwd: "notes.txt" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(message.includes("cwd is not a directory: notes.txt"), true)
    await assertShellError(
      () => ctx.shell.run({ command: "echo", cwd: "missing" }),
      Codes.NOT_FOUND,
    )
    assertEquals(runner.specs.length, 3)
  })
})

Deno.test("con varios roots el cwd se resuelve en orden de declaración", async () => {
  const runner = new FakeRunner()
  const paths = new MemoryPathPort().addDirectory("/a").addDirectory("/b/only")
  await withShell({ runner, paths, cwdRoots: ["/a", "/b"] }, async (ctx) => {
    assertEquals((await ctx.shell.run({ command: "echo", cwd: "only" })).code, 0)
    assertEquals(runner.specs[0].cwd, "/b/only")
  })
})

Deno.test("el entorno se filtra por la allowlist", async () => {
  const runner = new FakeRunner()
  await withShell({
    runner,
    envAllowlist: ["PATH", "MISSING"],
    environment: () => ({ PATH: "/bin", Path: "/win", SECRET: "s3" }),
  }, async (ctx) => {
    await ctx.shell.run({ command: "echo" })
    assertEquals(runner.specs[0].env, { PATH: "/bin" })
  })
})

Deno.test("en win32 la allowlist de entorno coincide sin distinguir mayúsculas", async () => {
  const runner = new FakeRunner()
  const winPaths: PathPort = {
    pathStyle: "win32",
    realPath: (path) => Promise.resolve(path),
    stat: () => Promise.resolve({ isDirectory: true }),
  }
  await withShell({
    runner,
    fileSystem: winPaths,
    cwdRoots: ["C:\\ws"],
    envAllowlist: ["PATH", "SYSTEMROOT", "LOCALAPPDATA", "MISSING"],
    environment: () => ({
      Path: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      LocalAppData: "C:\\Users\\alice\\AppData\\Local",
      SECRET: "s3",
    }),
  }, async (ctx) => {
    await ctx.shell.run({ command: "echo" })
    assertEquals(runner.specs[0].env, {
      PATH: "C:\\Windows\\System32",
      SYSTEMROOT: "C:\\Windows",
      LOCALAPPDATA: "C:\\Users\\alice\\AppData\\Local",
    })
  })
})

Deno.test("sin permiso para leer el entorno no se pide autorización y no se lanza", async () => {
  const runner = new FakeRunner()
  const events: string[] = []
  await withShell({
    runner,
    envAllowlist: ["PATH"],
    environment: () => {
      throw new Deno.errors.NotCapable("Requires env access")
    },
  }, async (ctx) => {
    ctx.events.subscribe((event) => events.push(event.type))
    const message = await assertShellError(
      () => ctx.shell.run({ command: "echo" }),
      Codes.PERMISSION_DENIED,
    )

    assertEquals(message.includes("Permission denied: environment"), true)
    // El entorno se resuelve antes de la autorización: quien decide no ve una solicitud que no
    // puede terminar en un proceso.
    assertEquals(events, [])
    assertEquals(ctx.approval.pending(), [])
    assertEquals(runner.specs.length, 0)
  })
})

Deno.test("valida el input del servicio", async () => {
  const runner = new FakeRunner()
  await withShell({ runner }, async (ctx) => {
    await assertRejects(
      () => ctx.shell.run({} as never),
      TypeError,
      "shell.run requires a command string",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "" }),
      TypeError,
      "shell.run requires a command string",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "echo", args: "hola" } as never),
      TypeError,
      "shell.run requires args to be an array of strings",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "echo", args: [1] } as never),
      TypeError,
      "shell.run requires args to be an array of strings",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "echo", cwd: 3 } as never),
      TypeError,
      "shell.run requires cwd to be a string",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "echo", timeoutMs: 0 }),
      RangeError,
      "positive integer",
    )
    // Un NUL corta la cadena en la frontera del sistema: se rechaza antes de intentar lanzar.
    await assertRejects(
      () => ctx.shell.run({ command: "ec\0ho" }),
      TypeError,
      "does not accept NUL bytes in command",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "echo", args: ["a\0b"] }),
      TypeError,
      "does not accept NUL bytes in args",
    )
    await assertRejects(
      () => ctx.shell.run({ command: "echo", cwd: "/ws\0" }),
      TypeError,
      "does not accept NUL bytes in cwd",
    )
    assertEquals(runner.specs.length, 0)
  })
})

Deno.test("valida sus opciones al construirse", () => {
  const paths = new MemoryPathPort().addDirectory("/ws")
  const base = {
    commands: ["ok"],
    cwdRoots: ["/ws"],
    runner: new FakeRunner(),
    fileSystem: paths,
  }
  assertThrows(
    () => shellProvider({ ...base, commands: [] }),
    Error,
    "at least one allowed command",
  )
  assertThrows(
    () => shellProvider({ ...base, cwdRoots: [] }),
    Error,
    "at least one cwd root",
  )
  assertThrows(
    () => shellProvider({ ...base, commands: [""] }),
    Error,
    "commands must be non-empty strings",
  )
  assertThrows(
    () => shellProvider({ ...base, timeoutMs: 0 }),
    RangeError,
    "positive integer",
  )
  assertThrows(
    () => shellProvider({ ...base, timeoutMs: 2 ** 31 }),
    RangeError,
    "between 1 and 2147483647",
  )
  assertThrows(
    () => shellProvider({ ...base, maxOutputBytes: 0 }),
    RangeError,
    "positive integer",
  )
  assertThrows(
    () => shellProvider({ ...base, commands: ["ec\0ho"] }),
    TypeError,
    "commands must not contain NUL bytes",
  )
  assertThrows(
    () => shellProvider({ ...base, cwdRoots: ["/ws\0"] }),
    TypeError,
    "cwdRoots must not contain NUL bytes",
  )
  assertThrows(
    () => shellProvider({ ...base, envAllowlist: ["PA\0TH"] }),
    TypeError,
    "envAllowlist must not contain NUL bytes",
  )
  assertThrows(
    () => shellProvider({ ...base, environment: {} as never }),
    TypeError,
    "environment must be a function",
  )
  // Sin puerto de entorno no hay de dónde copiar: falla al construir, no en la primera ejecución.
  assertThrows(
    () => shellProvider({ ...base, envAllowlist: ["PATH"] }),
    TypeError,
    "requires an environment port",
  )
  assertThrows(
    () => shellProvider({ ...base, runner: {} as never }),
    TypeError,
    "runner must implement run(spec)",
  )
  // Los puertos no tienen default: el provider no adivina el host.
  assertThrows(
    () => shellProvider({ ...base, fileSystem: undefined as never }),
    TypeError,
    "requires a fileSystem port",
  )
})

Deno.test("shellTools registra run_command y la retira al descargar", async () => {
  const runner = new FakeRunner()
  const paths = new MemoryPathPort().addDirectory("/ws")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({ policy: () => "allow" })).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(
    shellProvider({ commands: ["echo"], cwdRoots: ["/ws"], runner, fileSystem: paths }),
    { id: "s1", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  const tools = ctx.use(shellTools())
  await tools.await()

  assertEquals(ctx.tools.list().map((tool) => tool.name), ["run_command"])
  assertEquals(await ctx.tools.execute("run_command", { command: "echo", args: ["hi"] }), {
    code: 0,
    stdout: "ok\n",
    stderr: "",
    truncated: false,
  })

  await tools.dispose()
  assertEquals(ctx.tools.list(), [])
  await ctx.fiber.dispose()
})

Deno.test("la tool run_command valida su input", async () => {
  const runner = new FakeRunner()
  const paths = new MemoryPathPort().addDirectory("/ws")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(approvalComponent({ policy: () => "allow" })).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(
    shellProvider({ commands: ["echo"], cwdRoots: ["/ws"], runner, fileSystem: paths }),
    { id: "s1", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  await ctx.use(shellTools()).await()

  await assertRejects(
    () => ctx.tools.execute("run_command", {}),
    TypeError,
    "run_command requires a command string",
  )
  assertEquals(runner.specs.length, 0)
  await ctx.fiber.dispose()
})

/** LLM que pide una tool en el primer turno y responde en el segundo. */
function toolCallLlm(name: string, input: unknown): Llm {
  let calls = 0
  return {
    complete() {
      calls += 1
      return Promise.resolve(
        calls === 1
          ? { content: "", toolCalls: [{ id: "call-1", name, input }] }
          : { content: "done" },
      )
    },
  }
}

/** Cuerpo del primer mensaje `tool` del transcript de una sesión. */
function toolResult(session: {
  session: { messages(): readonly { role: string; content: string }[] }
}): string {
  const message = session.session.messages().find((entry) => entry.role === "tool")
  assert(message !== undefined, "el run no dejó resultado de tool")
  return message.content
}

Deno.test("una sesión compuesta con approval, shellProvider y shellTools ejecuta el comando", async () => {
  const runner = new FakeRunner(() => ({
    code: 0,
    stdout: bytes("hi\n"),
    stderr: new Uint8Array(),
  }))
  const paths = new MemoryPathPort().addDirectory("/workspace")
  const ctx = Context.create()
  await installBase(ctx, toolCallLlm("run_command", { command: "echo", args: ["hi"] }))
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      approvalComponent({ policy: () => "allow" }),
      shellProvider({
        commands: ["echo"],
        cwdRoots: ["/workspace"],
        runner,
        fileSystem: paths,
      }),
      shellTools(),
      agentComponent(),
    ],
    createId: () => "session-1",
  })

  const session = await ctx.sessionStore.create()
  assertEquals(session.tools.list().map((tool) => tool.name).sort(), ["calculate", "run_command"])
  assert(session.service("shell") !== undefined)
  assertEquals(await session.tools.execute("run_command", { command: "echo", args: ["hi"] }), {
    code: 0,
    stdout: "hi\n",
    stderr: "",
    truncated: false,
  })
  assertEquals(runner.specs[0].cwd, "/workspace")

  // El ciclo completo por el agent loop: el resultado del proceso llega como mensaje `tool`.
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })
  assertEquals(JSON.parse(toolResult(session)), {
    code: 0,
    stdout: "hi\n",
    stderr: "",
    truncated: false,
  })
  await ctx.fiber.dispose()
})

Deno.test("cancelar la ejecución de run_command retira la aprobación pendiente", async () => {
  const runner = new FakeRunner()
  const paths = new MemoryPathPort().addDirectory("/workspace")
  const ctx = Context.create()
  await installBase(ctx, { complete: () => Promise.resolve({ content: "unused" }) })
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      approvalComponent({ policy: () => "ask", createId: () => "approval-1" }),
      shellProvider({ commands: ["echo"], cwdRoots: ["/workspace"], runner, fileSystem: paths }),
      shellTools(),
      agentComponent(),
    ],
    createId: () => "session-1",
  })
  const session = await ctx.sessionStore.create()
  const requested = new Promise<void>((resolve) => {
    ctx.events.subscribe((event) => {
      if (event.type === "approval.requested") resolve()
    })
  })

  // La señal llega a la tool, de ahí al servicio y de ahí a la solicitud: sin ese recorrido, el
  // aborto del run no cerraba la aprobación y el desmontaje esperaba al plazo entero.
  const controller = new AbortController()
  const execution = session.tools.execute("run_command", { command: "echo" }, controller.signal)
  await withTimeout(requested)
  controller.abort(new Error("stop the run"))
  await assertRejects(() => withTimeout(execution, 1000))
  assertEquals(session.service("approval")?.pending(), [])
  assertEquals(runner.specs.length, 0)
  await ctx.fiber.dispose()
})

Deno.test("en una sesión sin approval la tool deja la denegación como resultado de tool", async () => {
  const runner = new FakeRunner()
  const paths = new MemoryPathPort().addDirectory("/workspace")
  const ctx = Context.create()
  await installBase(ctx, toolCallLlm("run_command", { command: "echo" }))
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      shellProvider({
        commands: ["echo"],
        cwdRoots: ["/workspace"],
        runner,
        fileSystem: paths,
      }),
      shellTools(),
      agentComponent(),
    ],
    createId: () => "session-2",
  })

  const session = await ctx.sessionStore.create()
  const run = await ctx.runManager.start(session.id, "run it")
  assertEquals(await run.done, { status: "completed", answer: "done" })

  // Falla cerrado y el motivo viaja al modelo en vez de romper el run.
  assertEquals(runner.specs.length, 0)
  assertEquals(
    toolResult(session).includes("does not mount the approval capability"),
    true,
  )
  await ctx.fiber.dispose()
})

Deno.test("el detalle de la solicitud acota el argv y marca lo omitido", async () => {
  const runner = new FakeRunner()
  const long = "a".repeat(2_000_000)
  let request: { readonly details?: unknown; readonly summary?: string } = {}
  await withShell({ runner, approval: { policy: () => "ask", timeoutMs: 30 } }, async (ctx) => {
    ctx.events.subscribe((event) => {
      if (event.type === "approval.requested") request = event.request
    })
    await assertShellError(
      () => ctx.shell.run({ command: "echo", args: [long, "tail"], cwd: "/ws" }),
      Codes.PERMISSION_DENIED,
    )

    // El frame de `approval.requested` compite por el presupuesto del stream de transporte (1 MiB
    // por defecto): un argumento del tamaño que el modelo quiera no puede cerrarlo antes de que el
    // cliente apruebe.
    const frame = JSON.stringify(request).length
    assertEquals(frame < 16 * 1024, true)
    assertEquals(runner.specs.length, 0)
    assertEquals(request.details, {
      command: "echo",
      args: [],
      cwd: "/ws",
      argsOmitted: { arguments: 2, characters: long.length + 4 },
    })
    const summary = request.summary ?? ""
    assertEquals(Array.from(summary).length, 200)
    assertEquals(summary.endsWith("\u2026"), true)
  })
})

Deno.test("un detalle que cabe no lleva marca de omisión", async () => {
  const runner = new FakeRunner()
  let details: unknown
  await withShell({ runner, approval: { policy: () => "ask", timeoutMs: 30 } }, async (ctx) => {
    ctx.events.subscribe((event) => {
      if (event.type === "approval.requested") details = event.request.details
    })
    await assertShellError(
      () => ctx.shell.run({ command: "echo", args: ["a", "b"] }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(details, { command: "echo", args: ["a", "b"], cwd: "/ws" })
  })
})

Deno.test("el resumen se corta por puntos de código", async () => {
  const runner = new FakeRunner()
  let summary = ""
  await withShell({ runner, approval: { policy: () => "ask", timeoutMs: 30 } }, async (ctx) => {
    ctx.events.subscribe((event) => {
      if (event.type === "approval.requested") summary = event.request.summary
    })
    await assertShellError(
      () => ctx.shell.run({ command: "echo", args: ["\u{1f600}".repeat(300)] }),
      Codes.PERMISSION_DENIED,
    )
    // 199 puntos de código más el marcador: ningún par suplente partido.
    assertEquals(summary, `Run echo ${"\u{1f600}".repeat(190)}\u2026`)
    assertEquals(Array.from(summary).length, 200)
  })
})

Deno.test("el entorno se copia solo de propiedades propias del origen", async () => {
  const runner = new FakeRunner()
  await withShell({
    runner,
    envAllowlist: ["PATH", "HOME"],
    // `PATH` solo existe en la cadena de prototipos: no es parte del entorno.
    environment: () => Object.create({ PATH: "/evil" }) as Readonly<Record<string, string>>,
  }, async (ctx) => {
    await ctx.shell.run({ command: "echo" })
    assertEquals(runner.specs[0].env, {})
  })

  // Un `__proto__` propio del origen (POSIX admite el nombre) viaja como variable y no toca el
  // prototipo del entorno que recibe el runner.
  const withProto = new FakeRunner()
  await withShell({
    runner: withProto,
    envAllowlist: ["__proto__"],
    environment: () => JSON.parse('{"__proto__": "/bin"}') as Record<string, string>,
  }, async (ctx) => {
    await ctx.shell.run({ command: "echo" })
    const env = withProto.specs[0].env
    assertEquals(Object.hasOwn(env, "__proto__"), true)
    assertEquals(Object.getPrototypeOf(env), Object.prototype)
    assertEquals(Object.keys(env), ["__proto__"])
  })
})

Deno.test("la autorización del shell no pasa por el seam de tools", async () => {
  const runner = new FakeRunner()
  const seen: string[] = []
  await withShell({ runner }, async (ctx) => {
    ctx.events.on("tools.pre_execute", (decision) => {
      seen.push(decision.request.name)
      return veto("the operator vetoes every guarded tool")
    })
    // El observador del seam no ve la llamada —la autoridad es la política de `approval`, que aquí
    // permite—, así que quien quiera vetar comandos escribe esa política y no un hook del seam.
    assertEquals((await ctx.shell.run({ command: "echo" })).code, 0)
    assertEquals(seen, [])
    assertEquals(runner.specs.length, 1)
  })
})
