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
import { assert, assertEquals, assertRejects } from "@std/assert"
import { Context } from "@stroma/core"
import {
  type ContainmentEnforcement,
  containmentReport,
  type ExecutionMode,
  HarnessError,
  type SandboxBackend,
  SESSION_FORMAT_VERSION,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  echoLlm,
  installBase,
  installStorage,
  MemorySessionFileSystem,
  TEST_MODEL,
} from "./support/harness.ts"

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
  options: { workspace?: string; containment?: SandboxBackend; mode?: ExecutionMode } = {},
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, options)
  return ctx
}

/** Backend falso que aplica `read-only` con contención parcial. */
const READ_ONLY_BACKEND: SandboxBackend = {
  name: "fake",
  probeCommand: () => ({ command: "fake-probe", args: [] }),
  enforcement: (mode: ExecutionMode): ContainmentEnforcement | undefined =>
    mode === "read-only" ? "partial" : mode === "full" ? "full" : undefined,
  denialSignatures: [],
  confine: (spec) => ({ command: spec.command, args: spec.args }),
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
      mode: "full",
      model: TEST_MODEL,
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

Deno.test("una sesión v6 graba el perfil como metadata informativa", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const original = log(
    header("v6", { v: SESSION_FORMAT_VERSION, profile: "dev" }),
    { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
  )
  await fileSystem.appendTextFile("sessions/v6.jsonl", original)

  // El lanzamiento no selecciona perfil: la cabecera dice con cuál nació, pero no lo impone (D158).
  const ctx = await openStore(fileSystem)
  try {
    const [info] = ctx.sessionStore.list()
    assertEquals(info?.profile, "dev")
    const opened = await ctx.sessionStore.open("v6")
    assertEquals(opened?.entries().length, 1)
    assertEquals(opened?.session.messages(), [{ role: "user", content: "hola" }])
    // Abrir no reescribe: la cabecera y su metadata quedan como estaban.
    assertEquals(fileSystem.text("sessions/v6.jsonl"), original)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión v4 o v5 se rechaza sin migración", async () => {
  for (const version of [4, 5]) {
    const fileSystem = new MemorySessionFileSystem()
    const name = `v${version}`
    await fileSystem.appendTextFile(
      `sessions/${name}.jsonl`,
      log(
        header(name, { v: version, profile: "dev", generation: "d".repeat(16) }),
        { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
      ),
    )
    const ctx = await openStore(fileSystem)
    try {
      assertEquals(ctx.sessionStore.list(), [], `v${version}`)
      const [entry] = ctx.sessionStore.quarantined()
      assertEquals(entry?.id, name)
      assert(entry.error.includes("retired by M16"), entry.error)
    } finally {
      await ctx.fiber.dispose()
    }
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

Deno.test("una sesión v3 registra el workspace y el modo efectivo en la cabecera", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await openStore(fileSystem, { workspace: "/project/uno" })
  try {
    const session = await ctx.sessionStore.create()
    const content = fileSystem.text(`sessions/${session.id}.jsonl`)
    assert(content !== undefined)
    assertEquals(parseLog(content)[0], {
      type: "session",
      v: SESSION_FORMAT_VERSION,
      id: session.id,
      createdAt: session.createdAt,
      workspace: "/project/uno",
      mode: "full",
      model: TEST_MODEL,
    })
    // La metadata se proyecta en el listado sin montar la sesión.
    assertEquals(ctx.sessionStore.list(), [{
      id: session.id,
      createdAt: session.createdAt,
      workspace: "/project/uno",
      model: TEST_MODEL,
    }])
    // `create({ workspace })` sobrescribe el default del store.
    const other = await ctx.sessionStore.create({ workspace: "/project/dos" })
    assertEquals(
      ctx.sessionStore.list().find((entry) => entry.id === other.id)?.workspace,
      "/project/dos",
    )
    assertEquals(other.service("containment")?.mode, "full")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("una sesión v2 se migra en memoria a v3 y queda sin agrupar", async () => {
  const fileSystem = new MemorySessionFileSystem()
  // v2 literal: la migración 2→3 solo declara la versión y no inventa metadata.
  const original = log(
    header("v2", { v: 2 }),
    { type: "message", id: "e1", parentId: null, message: { role: "user", content: "hola" } },
  )
  await fileSystem.appendTextFile("sessions/v2.jsonl", original)

  const ctx = await openStore(fileSystem, { workspace: "/project/actual" })
  try {
    assertEquals(ctx.sessionStore.list(), [
      { id: "v2", createdAt: "2026-10-01T00:00:00.000Z" },
    ])
    assertEquals(ctx.sessionStore.history("v2"), [{ role: "user", content: "hola" }])
    // Abrir no reescribe: la versión sigue siendo la del archivo.
    assertEquals(fileSystem.text("sessions/v2.jsonl"), original)
    // Una sesión nueva del mismo store sí registra el workspace actual.
    const created = await ctx.sessionStore.create()
    assertEquals(
      ctx.sessionStore.list().find((entry) => entry.id === created.id)?.workspace,
      "/project/actual",
    )
    assertEquals(created.workspace, "/project/actual")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el modo registrado se revalida al abrir y falla cerrado sin backend", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const first = await openStore(fileSystem, {
    workspace: "/project/uno",
    containment: READ_ONLY_BACKEND,
  })
  let id: string
  let createdAt: string
  try {
    const session = await first.sessionStore.create({ mode: "read-only" })
    id = session.id
    createdAt = session.createdAt
    assertEquals(containmentReport(session.service("containment")!), {
      mode: "read-only",
      enforcement: "partial",
      backend: "fake",
    })
    const content = fileSystem.text(`sessions/${id}.jsonl`)
    assert(content !== undefined)
    assertEquals(parseLog(content)[0].mode, "read-only")
  } finally {
    await first.fiber.dispose()
  }

  // Sin backend, abrir la sesión no la degrada a `full`: falla con `not_implemented` y sigue
  // listada para que el operador vea el motivo, en vez de desaparecer o montarse más abierta.
  const second = await openStore(fileSystem)
  try {
    const error = await assertRejects(
      () => second.sessionStore.open(id),
      HarnessError,
    )
    assertEquals(error.code, "not_implemented")
    assertEquals(error.message.includes("read-only"), true)
    assertEquals(second.sessionStore.list(), [{
      id,
      createdAt,
      workspace: "/project/uno",
      model: TEST_MODEL,
    }])
  } finally {
    await second.fiber.dispose()
  }

  // Con el backend de nuevo, la sesión se monta con su modo, no con el default del store.
  const third = await openStore(fileSystem, { containment: READ_ONLY_BACKEND })
  try {
    const reopened = await third.sessionStore.open(id)
    assertEquals(reopened?.service("containment")?.mode, "read-only")
  } finally {
    await third.fiber.dispose()
  }
})

Deno.test("una cabecera v3 con workspace vacío o modo desconocido se aparta", async () => {
  for (
    const [name, extra] of [
      ["workspace-vacio", { v: 3, workspace: "" }],
      ["modo-desconocido", { v: 3, mode: "root" }],
    ] as const
  ) {
    const fileSystem = new MemorySessionFileSystem()
    await fileSystem.appendTextFile(`sessions/${name}.jsonl`, log(header(name, extra)))
    const ctx = await openStore(fileSystem)
    try {
      assertEquals(ctx.sessionStore.list(), [], name)
      assertEquals(ctx.sessionStore.quarantined().map(({ id }) => id), [name])
    } finally {
      await ctx.fiber.dispose()
    }
  }
})

Deno.test("un mensaje tool con toolResult se lee y un toolResult ajeno se aparta (D257)", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const full = { before: "a\n", after: "b\n", operation: "update" }
  await fileSystem.appendTextFile(
    "sessions/meta.jsonl",
    log(
      header("meta", { v: SESSION_FORMAT_VERSION }),
      {
        type: "message",
        id: "e1",
        parentId: null,
        message: {
          role: "tool",
          name: "write_file",
          toolCallId: "c1",
          content: "{}",
          toolResult: full,
        },
      },
    ),
  )
  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.quarantined(), [])
    assertEquals(ctx.sessionStore.history("meta"), [{
      role: "tool",
      name: "write_file",
      toolCallId: "c1",
      content: "{}",
      toolResult: full,
    }])
  } finally {
    await ctx.fiber.dispose()
  }

  const corrupt = new MemorySessionFileSystem()
  await corrupt.appendTextFile(
    "sessions/ajena.jsonl",
    log(
      header("ajena", { v: SESSION_FORMAT_VERSION }),
      {
        type: "message",
        id: "e1",
        parentId: null,
        message: { role: "user", content: "hola", toolResult: 1 },
      },
    ),
  )
  const other = await openStore(corrupt)
  try {
    assertEquals(other.sessionStore.list(), [])
    assertEquals(other.sessionStore.quarantined()[0]?.id, "ajena")
  } finally {
    await other.fiber.dispose()
  }
})

Deno.test("un mensaje user con uiSnapshot se lee y un uiSnapshot ajeno se aparta (D296)", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const snapshot = {
    surfaceId: "order-card",
    catalogId: "rorqual.dev:a2ui-kit@1",
    tree: [{ id: "root", component: "Text", text: "Hola" }],
    dataModel: { order: { id: "A-42" } },
    frozenBy: { via: "event", name: "order.cancel", componentId: "cancel" },
  }
  await fileSystem.appendTextFile(
    "sessions/snap.jsonl",
    log(
      header("snap", { v: SESSION_FORMAT_VERSION }),
      {
        type: "message",
        id: "e1",
        parentId: null,
        message: { role: "user", content: "hola", uiSnapshot: snapshot },
      },
    ),
  )
  const ctx = await openStore(fileSystem)
  try {
    assertEquals(ctx.sessionStore.quarantined(), [])
    assertEquals(ctx.sessionStore.history("snap"), [{
      role: "user",
      content: "hola",
      uiSnapshot: snapshot,
    }])
  } finally {
    await ctx.fiber.dispose()
  }

  const corrupt = new MemorySessionFileSystem()
  await corrupt.appendTextFile(
    "sessions/ajena.jsonl",
    log(
      header("ajena", { v: SESSION_FORMAT_VERSION }),
      {
        type: "message",
        id: "e1",
        parentId: null,
        message: { role: "assistant", content: "hola", uiSnapshot: snapshot },
      },
    ),
  )
  const other = await openStore(corrupt)
  try {
    assertEquals(other.sessionStore.list(), [])
    assertEquals(other.sessionStore.quarantined()[0]?.id, "ajena")
  } finally {
    await other.fiber.dispose()
  }
})
