/**
 * Pruebas de M3 y de la costura de la Fase 16 (E16.1): contrato de modos, reporte de contención y
 * punto de enforcement.
 *
 * Fijan lo que el contrato promete y lo que no: sin backend solo `full`/`none` se monta; un modo
 * que promete contención sin backend falla cerrado; un backend declara `full` o `partial`, envuelve
 * el `argv` **después** de autorizarlo y aporta las firmas que convierten una denegación en
 * `permission_denied`. El backend es falso: la contención real la prueba el smoke de E16.2.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  type CommandRunner,
  type CommandRunOutput,
  type CommandRunSpec,
  type ConfinedCommand,
  type ContainmentEnforcement,
  type ContainmentReport,
  containmentReport,
  type ContainmentService,
  type ExecutionMode,
  HarnessError,
  type ManagedSession,
  type PathPort,
  readExecutionMode,
  resolveContainment,
  type SandboxBackend,
  type SandboxCommand,
  type SandboxPolicy,
  type SandboxRequest,
  shellProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"

const encoder = new TextEncoder()

function bytes(text: string): Uint8Array {
  return encoder.encode(text)
}

/** Orden de envoltura recibida por el backend falso. */
interface ConfineCall {
  readonly spec: SandboxRequest
  readonly policy: SandboxPolicy
}

/**
 * Backend falso: declara el grado de cada modo, registra cada envoltura y detecta las firmas que se
 * le declaren. La transformación por defecto prefija `sandbox`, así que un runner que recibe ese
 * comando prueba que el `argv` sí pasó por `confine`.
 */
class FakeBackend implements SandboxBackend {
  readonly name = "fake"
  readonly denialSignatures: readonly string[]
  readonly confined: ConfineCall[] = []
  readonly #grants: Partial<Record<ExecutionMode, ContainmentEnforcement>>
  readonly #wrap: (spec: SandboxRequest) => ConfinedCommand

  constructor(options: {
    readonly grants: Partial<Record<ExecutionMode, ContainmentEnforcement>>
    readonly wrap?: (spec: SandboxRequest) => ConfinedCommand
    readonly denialSignatures?: readonly string[]
  }) {
    this.#grants = options.grants
    this.#wrap = options.wrap ??
      ((spec) => ({ command: "sandbox", args: [spec.command, ...spec.args] }))
    this.denialSignatures = options.denialSignatures ?? []
  }

  probeCommand(): SandboxCommand {
    return { command: "fake-probe", args: [] }
  }

  enforcement(mode: ExecutionMode): ContainmentEnforcement | undefined {
    return this.#grants[mode]
  }

  confine(spec: SandboxRequest, policy: SandboxPolicy): ConfinedCommand {
    this.confined.push({ spec, policy })
    return this.#wrap(spec)
  }
}

/** Atajo de las pruebas de M3: un backend que solo declara grados. */
function backend(
  grants: Partial<Record<ExecutionMode, ContainmentEnforcement>>,
  options: {
    readonly wrap?: (spec: SandboxRequest) => ConfinedCommand
    readonly denialSignatures?: readonly string[]
  } = {},
): FakeBackend {
  return new FakeBackend({ grants, ...options })
}

/** Runner que registra el spec que recibe y devuelve la salida guionizada. */
class RecordingRunner implements CommandRunner {
  readonly specs: CommandRunSpec[] = []
  readonly #output: CommandRunOutput

  constructor(
    output: CommandRunOutput = { code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() },
  ) {
    this.#output = output
  }

  run(spec: CommandRunSpec): Promise<CommandRunOutput> {
    this.specs.push(spec)
    return Promise.resolve(this.#output)
  }
}

/** Puerto de rutas mínimo para el `shell` de las pruebas. */
const PATHS: PathPort = {
  pathStyle: "posix",
  realPath: (path) => Promise.resolve(path),
  stat: () => Promise.resolve({ isDirectory: true }),
}

/** Reporte comparable: `ContainmentReport` es lo que la sesión publica. */
function report(service: ContainmentService | undefined): ContainmentReport | undefined {
  return service === undefined ? undefined : containmentReport(service)
}

/** Monta un store de sesiones con sus opciones y devuelve el árbol y la sesión. */
async function sessionWith(options: {
  readonly storeMode?: ExecutionMode
  readonly createMode?: ExecutionMode
  readonly backend?: SandboxBackend
  readonly composition?: readonly Component[]
}): Promise<{ ctx: Context; session: ManagedSession }> {
  const ctx = Context.create()
  try {
    await installBase(ctx, echoLlm())
    await installStorage(ctx, new MemorySessionFileSystem(), {
      mode: options.storeMode ?? "full",
      ...(options.backend === undefined ? {} : { containment: options.backend }),
      composition: options.composition ?? [agentComponent()],
    })
    const session = await ctx.sessionStore.create(
      options.createMode === undefined ? undefined : { mode: options.createMode },
    )
    return { ctx, session }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
}

/** Composición de sesión con `shell` autorizado por una política que decide `allow`. */
function shellComposition(
  runner: CommandRunner,
  options: { readonly approved?: unknown[] } = {},
): readonly Component[] {
  return [
    approvalComponent({
      policy: (context) => {
        options.approved?.push(context.input)
        return "allow"
      },
    }),
    shellProvider({ commands: ["echo"], cwdRoots: ["/ws"], fileSystem: PATHS, runner }),
    agentComponent(),
  ]
}

Deno.test("readExecutionMode acepta los tres modos y rechaza el resto", () => {
  assertEquals(readExecutionMode("read-only"), "read-only")
  assertEquals(readExecutionMode("workspace-write"), "workspace-write")
  assertEquals(readExecutionMode("full"), "full")
  assertThrows(() => readExecutionMode("sandbox"), TypeError)
  assertThrows(() => readExecutionMode(undefined), TypeError)
})

Deno.test("sin backend, full reporta none y los demás modos no se montan", async () => {
  const { ctx, session } = await sessionWith({})
  try {
    const containment = session.service("containment")
    assertEquals(report(containment), { mode: "full", enforcement: "none", backend: "none" })
    // Sin backend no hay firmas: nada que clasificar como denegación.
    assertEquals(containment?.denialSignatures, [])
  } finally {
    await ctx.fiber.dispose()
  }

  for (const storeMode of ["read-only", "workspace-write"] as const) {
    const error = await assertRejects(
      () => sessionWith({ storeMode }),
      HarnessError,
    )
    assertEquals(error.code, "not_implemented")
    assertEquals(error.message.includes(storeMode), true)
  }
})

Deno.test("un backend que aplica workspace-write reporta partial", async () => {
  const { ctx, session } = await sessionWith({
    storeMode: "workspace-write",
    backend: backend({ "workspace-write": "partial", full: "full" }),
  })
  try {
    assertEquals(report(session.service("containment")), {
      mode: "workspace-write",
      enforcement: "partial",
      backend: "fake",
    })
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un backend sin el modo o que no aplica contención falla cerrado", async () => {
  const unsupported = await assertRejects(
    () =>
      sessionWith({
        storeMode: "workspace-write",
        backend: backend({ full: "full" }),
      }),
    HarnessError,
  )
  assertEquals(unsupported.code, "not_implemented")

  // `none` en un modo que promete contención es un backend que no la aplica: no cuenta.
  const none = await assertRejects(
    () =>
      sessionWith({
        storeMode: "workspace-write",
        backend: backend({ "workspace-write": "none", full: "full" }),
      }),
    HarnessError,
  )
  assertEquals(none.code, "not_implemented")
})

Deno.test("un backend sin confine o con una firma vacía no cuenta como backend", () => {
  const incomplete = {
    name: "fake",
    probeCommand: () => ({ command: "fake-probe", args: [] }),
    enforcement: () => "full" as ContainmentEnforcement,
    denialSignatures: [],
  }
  // Sin punto de enforcement el reporte sería una promesa vacía: el alta falla en el sitio donde
  // se declara, no en la primera ejecución.
  assertThrows(
    () => resolveContainment("workspace-write", incomplete as unknown as SandboxBackend),
    TypeError,
    "confine",
  )
  // Una firma vacía coincidiría con cualquier `stderr` y convertiría todo en una denegación.
  assertThrows(
    () =>
      resolveContainment("workspace-write", {
        ...incomplete,
        confine: (spec: SandboxRequest) => ({ command: spec.command, args: spec.args }),
        denialSignatures: [""],
      }),
    TypeError,
    "non-empty",
  )
})

Deno.test("el argv que devuelve el backend se valida antes del runner", () => {
  const invalid: readonly unknown[] = [
    { command: "", args: [] },
    { command: "wrap", args: [1] },
    { command: "wrap", args: ["a\u0000b"] },
  ]
  for (const value of invalid) {
    const fake = backend(
      { "workspace-write": "full" },
      { wrap: () => value as ConfinedCommand },
    )
    const containment = resolveContainment("workspace-write", fake)
    assertThrows(
      () => containment!.confine({ command: "echo", args: [], cwd: "/ws" }, ["/ws"]),
      TypeError,
    )
  }
})

Deno.test("sin backend, confine es la identidad", () => {
  const containment = resolveContainment("full", undefined)
  assertEquals(
    containment?.confine({ command: "echo", args: ["hi"], cwd: "/ws" }, []),
    { command: "echo", args: ["hi"] },
  )
  assertEquals(containment?.denialSignatures, [])
})

Deno.test("create({ mode }) sobrescribe el default del store para esa sesión", async () => {
  const { ctx, session } = await sessionWith({
    storeMode: "full",
    createMode: "workspace-write",
    backend: backend({ "workspace-write": "partial", full: "full" }),
  })
  try {
    assertEquals(session.service("containment")?.mode, "workspace-write")
    const second = await ctx.sessionStore.create()
    assertEquals(second.service("containment")?.mode, "full")
  } finally {
    await ctx.fiber.dispose()
  }

  // Un override que ningún backend aplica falla el alta, no degrada a `full`.
  const full = await sessionWith({
    storeMode: "full",
    backend: backend({ full: "full" }),
  })
  try {
    const error = await assertRejects(
      () => full.ctx.sessionStore.create({ mode: "read-only" }),
      HarnessError,
    )
    assertEquals(error.code, "not_implemented")
  } finally {
    await full.ctx.fiber.dispose()
  }
})

Deno.test("el shell no lanza procesos en una sesión read-only ni envuelve", async () => {
  const runner = new RecordingRunner()
  const fake = backend({ "read-only": "partial", full: "full" })
  const { ctx, session } = await sessionWith({
    storeMode: "read-only",
    backend: fake,
    composition: shellComposition(runner),
  })
  try {
    const shell = session.service("shell")
    assertEquals(shell === undefined, false)
    const error = await assertRejects(
      () => shell!.run({ command: "echo", args: ["hi"] }),
      HarnessError,
    )
    assertEquals(error.code, "permission_denied")
    assertEquals(error.message.includes("read-only"), true)
    assertEquals(runner.specs.length, 0)
    assertEquals(fake.confined.length, 0)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un backend workspace-write envuelve el comando después de autorizarlo", async () => {
  const runner = new RecordingRunner()
  const fake = backend({ "workspace-write": "full", full: "none" })
  const approved: unknown[] = []
  const { ctx, session } = await sessionWith({
    storeMode: "workspace-write",
    backend: fake,
    composition: shellComposition(runner, { approved }),
  })
  try {
    const result = await session.service("shell")!.run({ command: "echo", args: ["hi"] })
    assertEquals(result.code, 0)
    // La allowlist y `approval` decidieron sobre `echo`, el comando original; el runner recibe el
    // `argv` del backend, que no está en la allowlist (y no hace falta que lo esté).
    assertEquals(approved.length, 1)
    assertEquals((approved[0] as { readonly command: string }).command, "echo")
    assertEquals(runner.specs.length, 1)
    assertEquals(runner.specs[0].command, "sandbox")
    assertEquals(runner.specs[0].args, ["echo", "hi"])
    assertEquals(runner.specs[0].cwd, "/ws")
    // El backend ve el `cwd` canónico y las raíces escribibles de la sesión, no las del harness.
    assertEquals(fake.confined[0]?.spec, { command: "echo", args: ["hi"], cwd: "/ws" })
    assertEquals(fake.confined[0]?.policy, {
      mode: "workspace-write",
      writableRoots: ["/ws"],
    })
    assertEquals(report(session.service("containment")), {
      mode: "workspace-write",
      enforcement: "full",
      backend: "fake",
    })
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una firma de denegación del sandbox devuelve permission_denied", async () => {
  const runner = new RecordingRunner({
    code: 1,
    stdout: new Uint8Array(),
    stderr: bytes("bwrap: Can't open /etc/hosts: Permission denied\n"),
  })
  const fake = backend(
    { "workspace-write": "full", full: "none" },
    { denialSignatures: ["bwrap: "] },
  )
  const { ctx, session } = await sessionWith({
    storeMode: "workspace-write",
    backend: fake,
    composition: shellComposition(runner),
  })
  try {
    const error = await assertRejects(
      () => session.service("shell")!.run({ command: "echo", args: ["hi"] }),
      HarnessError,
    )
    assertEquals(error.code, "permission_denied")
    // La marca distingue la denegación del backend de un comando que falló.
    assertEquals(error.message.includes("[sandbox: fake]"), true)
    assertEquals(error.message.includes("bwrap: Can't open"), true)
    // El proceso sí se lanzó: la denegación ocurrió dentro del sandbox, no antes.
    assertEquals(runner.specs.length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin firma, un código distinto de cero sigue siendo un resultado", async () => {
  const runner = new RecordingRunner({
    code: 1,
    stdout: new Uint8Array(),
    stderr: bytes("ls: cannot open directory '/x': Permission denied\n"),
  })
  const { ctx, session } = await sessionWith({
    storeMode: "workspace-write",
    backend: backend({ "workspace-write": "full", full: "none" }),
    composition: shellComposition(runner),
  })
  try {
    const result = await session.service("shell")!.run({ command: "echo", args: [] })
    assertEquals(result.code, 1)
    assertEquals(result.stderr.includes("Permission denied"), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una firma con código cero sigue siendo un resultado", async () => {
  // Un comando puede *informar* del texto del dialecto —un `grep`, un `cat` de un log— y terminar
  // bien: la denegación exige que el proceso haya fallado, no solo que el texto aparezca.
  const runner = new RecordingRunner({
    code: 0,
    stdout: bytes("Read-only file system\n"),
    stderr: bytes("Read-only file system\n"),
  })
  const fake = backend(
    { "workspace-write": "full", full: "none" },
    { denialSignatures: ["Read-only file system"] },
  )
  const { ctx, session } = await sessionWith({
    storeMode: "workspace-write",
    backend: fake,
    composition: shellComposition(runner),
  })
  try {
    const result = await session.service("shell")!.run({ command: "echo", args: [] })
    assertEquals(result.code, 0)
    assertEquals(result.stderr.includes("Read-only file system"), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("full no se envuelve aunque el backend sepa envolver", async () => {
  const runner = new RecordingRunner()
  // El backend declara el grado equivocado para `full` a propósito: el modo histórico no depende de
  // que el plugin acierte, y el reporte lo sigue diciendo (`none`).
  const fake = backend(
    { full: "full", "workspace-write": "full" },
    {
      wrap: () => {
        throw new Error("full no debe envolver")
      },
    },
  )
  const { ctx, session } = await sessionWith({
    storeMode: "full",
    backend: fake,
    composition: shellComposition(runner),
  })
  try {
    const result = await session.service("shell")!.run({ command: "echo", args: ["hi"] })
    assertEquals(result.code, 0)
    assertEquals(fake.confined.length, 0)
    assertEquals(runner.specs[0].command, "echo")
    assertEquals(runner.specs[0].args, ["hi"])
    assertEquals(report(session.service("containment")), {
      mode: "full",
      enforcement: "none",
      backend: "fake",
    })
  } finally {
    await ctx.fiber.dispose()
  }
})
