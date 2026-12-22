/** Techo de modo de ejecución por despliegue (D324). */
import { assert, assertEquals, assertRejects } from "@std/assert"
import { Context } from "../src/contracts.ts"
import type { ContainmentEnforcement, ExecutionMode, SandboxBackend } from "../src/contracts.ts"
import { HarnessError } from "../src/errors.ts"
import {
  api,
  echoLlm,
  installBase,
  installHttp,
  installStorage,
  jsonApi,
  MemorySessionFileSystem,
  readApi,
  TEST_TOKEN,
} from "./support/harness.ts"

/** Backend que aplica los tres modos. */
const BACKEND: SandboxBackend = {
  name: "fake",
  probeCommand: () => ({ command: "fake-probe", args: [] }),
  enforcement: (mode: ExecutionMode): ContainmentEnforcement | undefined =>
    mode === "full" ? "none" : "full",
  denialSignatures: [],
  confine: (spec) => ({ command: spec.command, args: spec.args }),
}

async function storeContext(
  fileSystem: MemorySessionFileSystem,
  options: { mode?: ExecutionMode; ceiling?: ExecutionMode; containment?: SandboxBackend } = {},
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, {
    mode: options.mode ?? "full",
    ceiling: options.ceiling ?? options.mode ?? "full",
    ...(options.containment === undefined ? {} : { containment: options.containment }),
  })
  return ctx
}

Deno.test("el techo rechaza un modo explícito por encima antes de consultar el backend (D324)", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await storeContext(fileSystem, {
    mode: "workspace-write",
    ceiling: "workspace-write",
    containment: BACKEND,
  })
  try {
    const error = await assertRejects(
      () => ctx.sessionStore.create({ mode: "full" }),
      HarnessError,
    )
    assertEquals(error.code, "mode_exceeds_ceiling")
    assertEquals(await fileSystem.listFiles("sessions"), [])

    const report = ctx.sessionStore.executionModes?.()
    assert(report !== undefined)
    assertEquals(report.defaultMode, "workspace-write")
    assertEquals(report.ceiling, "workspace-write")
    assertEquals(report.modes.find((entry) => entry.mode === "full")?.available, false)
    assertEquals(report.modes.find((entry) => entry.mode === "workspace-write")?.available, true)

    // Un modo dentro del techo sigue pasando por la disponibilidad real del backend.
    const created = await ctx.sessionStore.create({ mode: "read-only" })
    assertEquals(ctx.sessionStore.view(created.id)?.mode, "read-only")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("GET /execution-modes publica el techo y POST /sessions devuelve 403 por encima (D324)", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await storeContext(fileSystem, {
    mode: "workspace-write",
    ceiling: "workspace-write",
    containment: BACKEND,
  })
  await installHttp(ctx)
  try {
    const modesResponse = await readApi(ctx, api("/execution-modes", {}, TEST_TOKEN))
    assertEquals(modesResponse.status, 200)
    const modes = await modesResponse.json() as {
      default: string
      ceiling: string
      modes: Array<{ mode: string; available: boolean }>
    }
    assertEquals(modes.default, "workspace-write")
    assertEquals(modes.ceiling, "workspace-write")
    assertEquals(modes.modes.find((entry) => entry.mode === "full")?.available, false)
    assertEquals(modes.modes.find((entry) => entry.mode === "read-only")?.available, true)

    const rejected = await readApi(
      ctx,
      jsonApi("/sessions", "POST", { mode: "full" }, TEST_TOKEN),
    )
    assertEquals(rejected.status, 403)
    const rejectedBody = await rejected.json() as { error: { code: string } }
    assertEquals(rejectedBody.error.code, "mode_exceeds_ceiling")

    const accepted = await readApi(
      ctx,
      jsonApi("/sessions", "POST", { mode: "read-only" }, TEST_TOKEN),
    )
    assertEquals(accepted.status, 201)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión existente por encima del techo queda bloqueada sin tocar el .jsonl (D324)", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await storeContext(fileSystem)
  let id: string
  try {
    id = (await first.sessionStore.create()).id
  } finally {
    await first.fiber.dispose()
  }
  const path = `sessions/${id}.jsonl`
  const before = fileSystem.text(path)
  assert(before !== undefined)

  const second = await storeContext(fileSystem, {
    mode: "read-only",
    ceiling: "read-only",
    containment: BACKEND,
  })
  await installHttp(second)
  try {
    const blocked = { reason: "mode_exceeds_ceiling", mode: "full", ceiling: "read-only" }
    assertEquals(second.sessionStore.view(id)?.blocked, blocked)
    const listed = second.sessionStore.list().find((session) => session.id === id)
    assertEquals(listed?.blocked, blocked)
    assertEquals(
      second.sessionStore.groups().flatMap((group) => group.sessions)
        .find((session) => session.id === id)?.blocked,
      blocked,
    )
    assertEquals(second.sessionStore.view(id)?.mode, "full")

    const openError = await assertRejects(
      () => second.sessionStore.open(id),
      HarnessError,
    )
    assertEquals(openError.code, "mode_exceeds_ceiling")
    const runError = await assertRejects(
      () => second.runManager.start(id, "hola"),
      HarnessError,
    )
    assertEquals(runError.code, "mode_exceeds_ceiling")
    const reloadError = await assertRejects(
      () => second.sessionStore.reload(id),
      HarnessError,
    )
    assertEquals(reloadError.code, "mode_exceeds_ceiling")
    const forkError = await assertRejects(
      () => second.sessionStore.fork(id),
      HarnessError,
    )
    assertEquals(forkError.code, "mode_exceeds_ceiling")
    const cloneError = await assertRejects(
      () => second.sessionStore.clone(id),
      HarnessError,
    )
    assertEquals(cloneError.code, "mode_exceeds_ceiling")

    const listResponse = await readApi(second, api("/sessions", {}, TEST_TOKEN))
    assertEquals(listResponse.status, 200)
    const listBody = await listResponse.json() as {
      groups: Array<{ sessions: Array<{ id: string; blocked?: unknown }> }>
    }
    assertEquals(
      listBody.groups.flatMap((group) => group.sessions)
        .find((session) => session.id === id)?.blocked,
      blocked,
    )
    const viewResponse = await readApi(second, api(`/sessions/${id}`, {}, TEST_TOKEN))
    assertEquals(viewResponse.status, 200)
    const view = await viewResponse.json() as { blocked?: unknown }
    assertEquals(view.blocked, blocked)

    for (
      const [method, route] of [
        ["POST", `/sessions/${id}/messages`],
        ["POST", `/sessions/${id}/reload`],
        ["POST", `/sessions/${id}/fork`],
        ["POST", `/sessions/${id}/clone`],
      ] as const
    ) {
      const response = await readApi(
        second,
        method === "POST" && route.endsWith("/messages")
          ? jsonApi(route, method, { message: "hola" }, TEST_TOKEN)
          : api(route, { method }, TEST_TOKEN),
      )
      assertEquals(response.status, 403, `${method} ${route}`)
      const body = await response.json() as { error: { code: string } }
      assertEquals(body.error.code, "mode_exceeds_ceiling")
    }

    // Las lecturas y los intentos fallidos no tocan el transcript.
    assertEquals(fileSystem.text(path), before)
    assertEquals(await fileSystem.listFiles("sessions"), [`${id}.jsonl`])

    const deleted = await readApi(
      second,
      api(`/sessions/${id}`, { method: "DELETE" }, TEST_TOKEN),
    )
    assertEquals(deleted.status, 204)
    assertEquals(second.sessionStore.view(id), undefined)
    assertEquals(fileSystem.text(path), undefined)
  } finally {
    await second.fiber.dispose()
  }
})
