/**
 * Pruebas de M2, entrega (a): versión del formato de sesión y migradores.
 *
 * Fijan tres propiedades: una sesión nueva declara la versión, una sesión vieja se lee como v0 y se
 * migra en memoria sin reescribir el archivo, y una versión que este binario no conoce se aparta en
 * cuarentena en vez de interpretarse como la actual.
 *
 * La capa elegida es el store, no el replay: aquí es donde se decide la versión y donde vive el
 * migrador. El replay cubre el loop y el formato vigente con sus fixtures.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "@stroma/core"
import { SESSION_FORMAT_VERSION } from "../mod.ts"
import "../src/contracts.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"

/** Compone un `.jsonl` con los registros dados, terminado en salto de línea como el store. */
function log(...records: readonly Record<string, unknown>[]): string {
  return `${records.map((record) => JSON.stringify(record)).join("\n")}\n`
}

/** Cabecera de sesión; `extra` permite variar la versión sin duplicar el resto. */
function header(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { type: "session", ...extra, id, createdAt: "2026-10-01T00:00:00.000Z" }
}

function parseLog(content: string): readonly Record<string, unknown>[] {
  return content.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
}

/** Instala el store sobre un filesystem en memoria con el contenido inicial dado. */
async function openStore(
  fileSystem: MemorySessionFileSystem,
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem)
  return ctx
}

Deno.test("una sesión nueva declara la versión del formato en la cabecera", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openStore(fileSystem)
  try {
    const session = await ctx.sessionStore.create()
    const content = fileSystem.text(`sessions/${session.id}.jsonl`)
    assert(content !== undefined)
    assertEquals(parseLog(content)[0], {
      type: "session",
      v: SESSION_FORMAT_VERSION,
      id: session.id,
      createdAt: session.createdAt,
    })
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión v0 se lee, se migra en memoria y no se reescribe", async () => {
  const fileSystem = new MemorySessionFileSystem()
  // v0 es la cabecera sin `v`, con auditoría intercalada: abrir no puede perderla.
  const original = log(
    header("legacy"),
    { type: "message", message: { role: "user", content: "hola" } },
    { type: "operation", service: "fs", operation: "read", reversibility: "reversible" },
    { type: "message", message: { role: "assistant", content: "hey" } },
  )
  await fileSystem.appendTextFile("sessions/legacy.jsonl", original)

  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.list().map(({ id }) => id), ["legacy"])
    assertEquals(ctx.sessionStore.history("legacy"), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "hey" },
    ])
    assertEquals((await ctx.sessionStore.open("legacy"))?.session.messages().length, 2)
    assertEquals(ctx.sessionStore.quarantined(), [])
    // La prueba de que la migración es en memoria: bytes idénticos, cabecera v0 incluida.
    assertEquals(fileSystem.text("sessions/legacy.jsonl"), original)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión v1 se lee sin cuarentena", async () => {
  const fileSystem = new MemorySessionFileSystem()
  // v1 literal: la versión bajo prueba no puede seguir a la constante del formato.
  await fileSystem.appendTextFile(
    "sessions/actual.jsonl",
    log(
      header("actual", { v: 1 }),
      { type: "message", message: { role: "user", content: "hola" } },
    ),
  )

  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.list().map(({ id }) => id), ["actual"])
    assertEquals(ctx.sessionStore.history("actual"), [{ role: "user", content: "hola" }])
    assertEquals(ctx.sessionStore.quarantined(), [])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una versión futura se aparta en vez de leerse como la actual", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const future = SESSION_FORMAT_VERSION + 1
  await fileSystem.appendTextFile("sessions/futura.jsonl", log(header("futura", { v: future })))

  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.list(), [])
    const [entry] = ctx.sessionStore.quarantined()
    assertEquals(entry.id, "futura")
    assertEquals(entry.file, "futura.jsonl.corrupt")
    assert(entry.error.includes(`Unsupported session version ${future}`))
    assert(entry.error.includes(`reads up to ${SESSION_FORMAT_VERSION}`))
    assertEquals(await fileSystem.listFiles("sessions"), ["futura.jsonl.corrupt"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una versión de formato inválida se aparta", async () => {
  for (const version of ["1", -1, 1.5, null] as const) {
    const fileSystem = new MemorySessionFileSystem()
    await fileSystem.appendTextFile(
      "sessions/invalida.jsonl",
      log(header("invalida", { v: version })),
    )

    const ctx = await openStore(fileSystem)
    try {
      assertEquals(ctx.sessionStore.list(), [], `versión ${String(version)}`)
      assertEquals(ctx.sessionStore.quarantined().map(({ id }) => id), ["invalida"])
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

Deno.test("añadir a una sesión v0 no reescribe su cabecera y el archivo sigue abriendo", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const original = log(
    header("legacy"),
    { type: "message", message: { role: "user", content: "hola" } },
  )
  await fileSystem.appendTextFile("sessions/legacy.jsonl", original)

  const first = await openStore(fileSystem)
  try {
    const session = await first.sessionStore.open("legacy")
    assert(session !== undefined)
    await session.session.append({ role: "assistant", content: "hey" })
  } finally {
    await first.fiber.dispose()
  }

  const content = fileSystem.text("sessions/legacy.jsonl")
  assert(content !== undefined)
  assert(content.startsWith(original), "los registros originales no se reescriben")
  assertEquals(parseLog(content)[0].v, undefined)

  // Y el archivo que quedó en disco se vuelve a abrir sin cuarentena.
  const second = await openStore(fileSystem)
  try {
    assertEquals(second.sessionStore.history("legacy"), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "hey" },
    ])
    assertEquals(second.sessionStore.quarantined(), [])
  } finally {
    await second.fiber.dispose()
  }
})

Deno.test("un registro de aprobación se lee, no entra al transcript y se expone en el árbol", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const original = log(
    header("con-aprobacion", { v: 2 }),
    { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
    {
      type: "approval",
      id: "e2",
      parentId: "e1",
      approval: {
        approvalId: "approval-1",
        kind: "shell",
        tool: "run_command",
        summary: "Run ls",
        outcome: "denied",
        reason: "no",
        inputDigest: "a".repeat(64),
        decidedBy: "client",
      },
    },
    { type: "message", id: "e3", parentId: "e2", message: { role: "assistant", content: "ok" } },
  )
  await fileSystem.appendTextFile("sessions/con-aprobacion.jsonl", original)

  const ctx = await openStore(fileSystem)
  try {
    // El transcript son solo los mensajes: la aprobación no se convierte en contenido.
    assertEquals(ctx.sessionStore.history("con-aprobacion"), [
      { role: "user", content: "hola" },
      { role: "assistant", content: "ok" },
    ])
    const entries = ctx.sessionStore.entries("con-aprobacion") ?? []
    assertEquals(entries.map((entry) => entry.id), ["e1", "e2", "e3"])
    assertEquals(entries[1].approval?.approvalId, "approval-1")
    assertEquals(entries[1].approval?.outcome, "denied")
    assertEquals(ctx.sessionStore.quarantined(), [])
    // Abrir no reescribe: el registro es parte del formato v2, no una migración.
    assertEquals(fileSystem.text("sessions/con-aprobacion.jsonl"), original)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una aprobación con un desenlace desconocido se aparta", async () => {
  const fileSystem = new MemorySessionFileSystem()
  await fileSystem.appendTextFile(
    "sessions/aprobacion-mala.jsonl",
    log(
      header("aprobacion-mala", { v: 2 }),
      { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
      {
        type: "approval",
        id: "e2",
        parentId: "e1",
        approval: {
          approvalId: "approval-1",
          kind: "shell",
          summary: "Run ls",
          outcome: "maybe",
          decidedBy: "client",
        },
      },
    ),
  )

  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.list(), [])
    assertEquals(ctx.sessionStore.quarantined().map(({ id }) => id), ["aprobacion-mala"])
  } finally {
    await ctx.fiber.dispose()
  }
})
