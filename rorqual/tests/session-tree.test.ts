/**
 * Pruebas de M2, entrega (b): árbol de sesión, fork y clone.
 *
 * Fijan la forma del `.jsonl` v2 —cada entrada con `id`/`parentId`—, que la hoja manda (el
 * transcript es el camino de la última entrada a la raíz), que una rama se puede bifurcar en
 * cualquier entrada y que una sesión vieja se puede bifurcar sin reescribirla: el fork nace v2.
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import { Context } from "@stroma/core"
import { HarnessError, SESSION_FORMAT_VERSION, type SessionStoreOptions } from "../mod.ts"
import "../src/contracts.ts"
import {
  echoLlm,
  installBase,
  installStorage,
  MemorySessionFileSystem,
  TEST_MODEL,
} from "./support/harness.ts"

function log(...records: readonly Record<string, unknown>[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`
}

function header(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: "session", ...extra, id, createdAt: "2026-10-02T00:00:00.000Z" }
}

function message(id: string, parentId: string | null, content: string) {
  return { type: "message", id, parentId, message: { role: "user", content } }
}

function parse(content: string): readonly Record<string, unknown>[] {
  return content.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

function sequential(prefix: string): () => string {
  let count = 0
  return () => `${prefix}${++count}`
}

async function openStore(
  fileSystem: MemorySessionFileSystem,
  options: Omit<SessionStoreOptions, "fileSystem"> = {},
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, options)
  return ctx
}

/** Árbol de tres entradas con dos ramas: e2 y e3 cuelgan de e1; la hoja es e3. */
const BRANCHED = log(
  header("branched", { v: SESSION_FORMAT_VERSION }),
  message("e1", null, "hola"),
  { type: "message", id: "e2", parentId: "e1", message: { role: "assistant", content: "rama A" } },
  { type: "message", id: "e3", parentId: "e1", message: { role: "assistant", content: "rama B" } },
)

Deno.test("una sesión nueva escribe el árbol con id y parentId", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openStore(fileSystem, {
    createId: () => "s1",
    now: () => new Date("2026-10-02T01:00:00.000Z"),
    createEntryId: sequential("e"),
  })
  try {
    const session = await ctx.sessionStore.create()
    await session.session.append({ role: "user", content: "hola" })
    await session.session.append({ role: "assistant", content: "hey" })

    const content = fileSystem.text("sessions/s1.jsonl")
    assert(content !== undefined)
    assertEquals(parse(content), [
      {
        type: "session",
        v: SESSION_FORMAT_VERSION,
        id: "s1",
        createdAt: "2026-10-02T01:00:00.000Z",
        mode: "full",
        model: TEST_MODEL,
      },
      { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
      { type: "message", id: "e2", parentId: "e1", message: { role: "assistant", content: "hey" } },
    ])
    assertEquals(session.entries(), [
      { id: "e1", parentId: null, message: { role: "user", content: "hola" } },
      { id: "e2", parentId: "e1", message: { role: "assistant", content: "hey" } },
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la hoja manda: el transcript es su camino a la raíz, no todo el archivo", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("sessions/branched.jsonl", BRANCHED)
  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.history("branched"), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "rama B" },
    ])
    // La vista del árbol conserva la otra rama y no materializa la sesión.
    assertEquals(ctx.sessionStore.entries("branched")?.map(({ id }) => id), ["e1", "e2", "e3"])
    assertEquals(ctx.sessionStore.mounted("branched"), undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("fork corta en una entrada y conserva la forma del árbol", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("sessions/branched.jsonl", BRANCHED)
  const ctx = await openStore(fileSystem, {
    createId: () => "fork-1",
    now: () => new Date("2026-10-02T02:00:00.000Z"),
    createEntryId: sequential("n"),
  })
  try {
    const forked = await ctx.sessionStore.fork("branched", "e2")

    assertEquals(forked.id, "fork-1")
    assertEquals(forked.session.messages(), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "rama A" },
    ])
    const content = fileSystem.text("sessions/fork-1.jsonl")
    assert(content !== undefined)
    assertEquals(parse(content), [
      {
        type: "session",
        v: SESSION_FORMAT_VERSION,
        id: "fork-1",
        createdAt: "2026-10-02T02:00:00.000Z",
        mode: "full",
        model: TEST_MODEL,
      },
      { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
      {
        type: "message",
        id: "e2",
        parentId: "e1",
        message: { role: "assistant", content: "rama A" },
      },
    ])
    assertEquals(ctx.sessionStore.list().map(({ id }) => id), ["branched", "fork-1"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("clone copia la rama actual y no la rama hermana", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("sessions/branched.jsonl", BRANCHED)
  const ctx = await openStore(fileSystem, { createId: () => "clone-1" })
  try {
    const cloned = await ctx.sessionStore.clone("branched")

    assertEquals(cloned.session.messages(), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "rama B" },
    ])
    const content = fileSystem.text("sessions/clone-1.jsonl")
    assert(content !== undefined)
    assertEquals(parse(content).slice(1).map(({ id }) => id), ["e1", "e3"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("añadir a una sesión bifurcada encadena con la hoja copiada", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("sessions/branched.jsonl", BRANCHED)
  const ctx = await openStore(fileSystem, {
    createId: () => "fork-1",
    createEntryId: sequential("n"),
  })
  try {
    const forked = await ctx.sessionStore.fork("branched", "e2")
    await forked.session.append({ role: "user", content: "sigue" })

    assertEquals(forked.entries().at(-1), {
      id: "n1",
      parentId: "e2",
      message: { role: "user", content: "sigue" },
    })
  } finally {
    await ctx.fiber.dispose()
  }

  const restored = await openStore(fileSystem)
  try {
    assertEquals(restored.sessionStore.history("fork-1"), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "rama A" },
      { role: "user", content: "sigue" },
    ])
    assertEquals(restored.sessionStore.quarantined(), [])
  } finally {
    await restored.fiber.dispose()
  }
})

Deno.test("el fork conserva la auditoría del prefijo", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/audited.jsonl",
    log(
      header("audited", { v: SESSION_FORMAT_VERSION }),
      message("e1", null, "hola"),
      {
        type: "operation",
        id: "op1",
        parentId: "e1",
        service: "fs",
        operation: "readTextFile",
        reversibility: "reversible",
      },
      {
        type: "message",
        id: "e2",
        parentId: "op1",
        message: { role: "assistant", content: "hecho" },
      },
    ),
  )
  const ctx = await openStore(fileSystem, { createId: () => "fork-audited" })
  try {
    const forked = await ctx.sessionStore.fork("audited", "e2")

    assertEquals(forked.session.messages(), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "hecho" },
    ])
    assertEquals(forked.entries().map((entry) => entry.id), ["e1", "op1", "e2"])
    const content = fileSystem.text("sessions/fork-audited.jsonl")
    assert(content !== undefined)
    assertEquals(parse(content).filter((record) => record.type === "operation"), [{
      type: "operation",
      id: "op1",
      parentId: "e1",
      service: "fs",
      operation: "readTextFile",
      reversibility: "reversible",
    }])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("bifurcar una sesión v1 produce un archivo v2 con ids sintéticos", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/legacy.jsonl",
    log(
      header("legacy", { v: 1 }),
      { type: "message", message: { role: "user", content: "hola" } },
      { type: "message", message: { role: "assistant", content: "hey" } },
    ),
  )
  const ctx = await openStore(fileSystem, { createId: () => "fork-legacy" })
  try {
    const forked = await ctx.sessionStore.fork("legacy", "legacy-1")

    assertEquals(forked.session.messages(), [{ role: "user", content: "hola" }])
    const content = fileSystem.text("sessions/fork-legacy.jsonl")
    assert(content !== undefined)
    const records = parse(content)
    assertEquals(records[0].v, SESSION_FORMAT_VERSION)
    assertEquals(records.slice(1), [
      {
        type: "message",
        id: "legacy-1",
        parentId: null,
        message: { role: "user", content: "hola" },
      },
    ])
    // El archivo viejo sigue siendo v1 y no se reescribe.
    assertEquals(parse(fileSystem.text("sessions/legacy.jsonl") ?? "")[0].v, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("fork rechaza una sesión en ejecución y un punto de corte desconocido", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile("sessions/branched.jsonl", BRANCHED)
  const ctx = await openStore(fileSystem, { createId: sequential("fork-") })
  try {
    const lease = ctx.sessionRuns.acquire("branched")
    try {
      await assertRejects(
        () => ctx.sessionStore.fork("branched"),
        HarnessError,
        "Session is running",
      )
    } finally {
      lease.release()
    }

    await assertRejects(
      () => ctx.sessionStore.fork("branched", "nope"),
      HarnessError,
      "Unknown entry",
    )
    await assertRejects(
      () => ctx.sessionStore.fork("missing"),
      HarnessError,
      "Unknown session",
    )
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un árbol v2 con un padre desconocido se aparta", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/bad-tree.jsonl",
    log(
      header("bad-tree", { v: SESSION_FORMAT_VERSION }),
      message("e1", null, "hola"),
      message("e2", "nope", "sigue"),
    ),
  )
  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.list(), [])
    assertEquals(ctx.sessionStore.quarantined().map(({ id }) => id), ["bad-tree"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un generador de ids de entrada repetido falla cerrado", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openStore(fileSystem, {
    createId: () => "dup",
    createEntryId: () => "same",
  })
  try {
    const session = await ctx.sessionStore.create()
    await session.session.append({ role: "user", content: "uno" })
    await assertRejects(
      async () => await session.session.append({ role: "assistant", content: "dos" }),
      HarnessError,
      "Duplicate session entry id",
    )
    // No se pisa la entrada buena ni se avanza la hoja.
    assertEquals(session.session.messages(), [{ role: "user", content: "uno" }])
    assertEquals(session.entries().length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el fork hereda el workspace y el modo de la cabecera de origen", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/with-workspace.jsonl",
    log(
      header("with-workspace", {
        v: SESSION_FORMAT_VERSION,
        workspace: "/project/uno",
        mode: "full",
      }),
      message("e1", null, "hola"),
    ),
  )
  const ctx = await openStore(fileSystem, {
    createId: () => "fork-workspace",
    workspace: "/project/otro",
  })
  try {
    const forked = await ctx.sessionStore.fork("with-workspace")
    // La bifurcación no adopta el workspace del entrypoint actual: es una copia de la conversación.
    assertEquals(forked.workspace, "/project/uno")
    const records = parse(fileSystem.text("sessions/fork-workspace.jsonl") ?? "")
    assertEquals(records[0], {
      type: "session",
      v: SESSION_FORMAT_VERSION,
      id: "fork-workspace",
      createdAt: records[0].createdAt,
      workspace: "/project/uno",
      mode: "full",
      model: TEST_MODEL,
    })
  } finally {
    await ctx.fiber.dispose()
  }
})
