/**
 * Pruebas de M3: contrato de modos y reporte de contención.
 *
 * Fijan lo que el contrato promete y lo que no: sin backend solo `full`/`none` se monta; un modo
 * que promete contención sin backend falla cerrado; un backend declara `full` o `partial` y su
 * ausencia también falla. El reporte lo publica el store de sesiones, así que el árbol siempre lo
 * tiene. El `shell` en `read-only` no lanza procesos. El backend es falso: la contención real es la
 * postura de contenedor (P9.3 para los backends nativos).
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import {
  agentComponent,
  type CommandRunner,
  type CommandRunSpec,
  type ContainmentEnforcement,
  type ExecutionMode,
  HarnessError,
  type ManagedSession,
  type PathPort,
  readExecutionMode,
  type SandboxBackend,
  shellProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"

/** Backend falso: declara el grado que cada modo tiene en el mapa. */
function backend(
  grants: Partial<Record<ExecutionMode, ContainmentEnforcement>>,
): SandboxBackend {
  return {
    name: "fake",
    enforcement: (mode) => grants[mode],
  }
}

/** Runner que solo cuenta: el read-only tiene que fallar antes de llamarlo. */
class RecordingRunner implements CommandRunner {
  readonly specs: CommandRunSpec[] = []

  run(spec: CommandRunSpec): Promise<{ code: number; stdout: Uint8Array; stderr: Uint8Array }> {
    this.specs.push(spec)
    return Promise.resolve({ code: 0, stdout: new Uint8Array(), stderr: new Uint8Array() })
  }
}

/** Puerto de rutas mínimo para el `shell` de la prueba de read-only. */
const PATHS: PathPort = {
  pathStyle: "posix",
  realPath: (path) => Promise.resolve(path),
  stat: () => Promise.resolve({ isDirectory: true }),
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
    assertEquals(session.service("containment"), {
      mode: "full",
      enforcement: "none",
      backend: "none",
    })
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
    assertEquals(session.service("containment"), {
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

Deno.test("el shell no lanza procesos en una sesión read-only", async () => {
  const runner = new RecordingRunner()
  const { ctx, session } = await sessionWith({
    storeMode: "read-only",
    backend: backend({ "read-only": "partial", full: "full" }),
    composition: [
      shellProvider({
        commands: ["echo"],
        cwdRoots: ["/ws"],
        fileSystem: PATHS,
        runner,
      }),
      agentComponent(),
    ],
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
  } finally {
    await ctx.fiber.dispose()
  }
})
