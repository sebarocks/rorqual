/**
 * Pruebas de la proyección de ACP (M21.1, M21.4).
 *
 * Fijan las reglas que deciden qué ve el editor: el prompt aplanado, la categoría y el título de una
 * tool, el diff reconstruido del resultado y el ciclo `completed`/`failed`. Son funciones puras, así
 * que se prueban sin sesión ni bus.
 */
import { assert, assertEquals } from "@std/assert"
import { AcpError } from "../src/acp/connection.ts"
import {
  historyUpdates,
  MAX_TOOL_TEXT_BYTES,
  promptText,
  toolCallFor,
  toolCallUpdateFor,
  toolKindOf,
  usageUpdateFor,
} from "../src/acp/content.ts"
import { type ContentBlock, JSON_RPC_INVALID_PARAMS } from "../src/acp/protocol.ts"

Deno.test("el prompt aplana texto, referencias y recursos embebidos", () => {
  const blocks: ContentBlock[] = [
    { type: "text", text: "lee esto" },
    { type: "resource_link", uri: "file:///a.ts", name: "a.ts" },
    {
      type: "resource",
      resource: { uri: "file:///b.ts", mimeType: "text/plain", text: "const b = 1" },
    },
  ]
  assertEquals(
    promptText(blocks),
    "lee esto\n[resource_link name=a.ts uri=file:///a.ts]\nconst b = 1",
  )
})

Deno.test("un recurso binario se nombra en vez de volcarse en base64", () => {
  const text = promptText([{
    type: "resource",
    resource: { uri: "file:///logo.png", mimeType: "image/png", blob: "AAAA" },
  }])
  assertEquals(text, "[resource uri=file:///logo.png mimeType=image/png binary omitted]")
})

Deno.test("una imagen en el prompt se rechaza: no se anuncia esa capacidad", () => {
  let failure: unknown
  try {
    promptText([{ type: "image", data: "AAAA", mimeType: "image/png" }])
  } catch (error) {
    failure = error
  }
  assert(failure instanceof AcpError)
  assertEquals(failure.code, JSON_RPC_INVALID_PARAMS)
  assert(failure.message.includes("image"))
})

Deno.test("un bloque de contenido que no es objeto se rechaza con -32602", () => {
  let failure: unknown
  try {
    // Un cliente roto no puede provocar un error interno: el protocolo espera parámetros inválidos.
    promptText(["texto suelto" as unknown as ContentBlock])
  } catch (error) {
    failure = error
  }
  assert(failure instanceof AcpError)
  assertEquals(failure.code, JSON_RPC_INVALID_PARAMS)
})

Deno.test("la categoría de una tool sale de una tabla y cae en other", () => {
  assertEquals(toolKindOf("read_file"), "read")
  assertEquals(toolKindOf("write_file"), "edit")
  assertEquals(toolKindOf("edit_file"), "edit")
  assertEquals(toolKindOf("run_command"), "execute")
  assertEquals(toolKindOf("http_fetch"), "fetch")
  assertEquals(toolKindOf("list_dir"), "search")
  // Una tool nueva no rompe la presentación: el protocolo dejó `other` como default.
  assertEquals(toolKindOf("calculate"), "other")
})

Deno.test("tool_call llega en in_progress y con la ruta en el título y en locations", () => {
  const update = toolCallFor({
    id: "call-1",
    name: "read_file",
    input: { path: "/project/src/a.ts" },
  })
  assertEquals(update.sessionUpdate, "tool_call")
  assertEquals(update.toolCallId, "call-1")
  assertEquals(update.title, "read_file /project/src/a.ts")
  assertEquals(update.kind, "read")
  assertEquals(update.status, "in_progress")
  assertEquals(update.locations, [{ path: "/project/src/a.ts" }])
  assertEquals(update.rawInput, { path: "/project/src/a.ts" })
})

Deno.test("el título de un comando se acota para no ocupar la cabecera entera", () => {
  const command = `run ${"x".repeat(200)}`
  const update = toolCallFor({ id: "call-2", name: "run_command", input: { command } })
  assert(update.title.length < 90)
  assert(update.title.startsWith("run_command run x"))
  assert(update.title.endsWith("…"))
})

Deno.test("una escritura se cierra como diff con el before y el after del resultado", () => {
  const call = { id: "call-3", name: "write_file", input: { path: "/project/a.ts" } }
  const update = toolCallUpdateFor({
    role: "tool",
    name: "write_file",
    toolCallId: "call-3",
    content: JSON.stringify({
      operation: "update",
      bytes: 10,
      before: "viejo",
      after: "nuevo",
    }),
  }, call)
  assertEquals(update.toolCallId, "call-3")
  assertEquals(update.status, "completed")
  assertEquals(update.content, [{
    type: "diff",
    path: "/project/a.ts",
    oldText: "viejo",
    newText: "nuevo",
  }])
})

Deno.test("el diff de ACP sale de toolResult cuando el modelo recibe la proyección (D257)", () => {
  const call = { id: "call-5", name: "write_file", input: { path: "/project/a.ts" } }
  const update = toolCallUpdateFor({
    role: "tool",
    name: "write_file",
    toolCallId: "call-5",
    content: JSON.stringify({ path: "/project/a.ts", operation: "update", bytes: 10 }),
    toolResult: {
      operation: "update",
      bytes: 10,
      before: "viejo",
      after: "nuevo",
    },
  }, call)
  assertEquals(update.status, "completed")
  assertEquals(update.content, [{
    type: "diff",
    path: "/project/a.ts",
    oldText: "viejo",
    newText: "nuevo",
  }])
  assertEquals(
    update.rawOutput,
    JSON.stringify({
      operation: "update",
      bytes: 10,
      before: "viejo",
      after: "nuevo",
    }),
  )
})

Deno.test("sin ruta en la llamada no se inventa un diff: el resultado va como texto", () => {
  const update = toolCallUpdateFor({
    role: "tool",
    name: "write_file",
    toolCallId: "call-4",
    content: JSON.stringify({ operation: "update", bytes: 1, after: "nuevo" }),
  }, undefined)
  assertEquals(update.status, "completed")
  assertEquals(update.content, [{
    type: "content",
    content: {
      type: "text",
      text: JSON.stringify({ operation: "update", bytes: 1, after: "nuevo" }),
    },
  }])
})

Deno.test("un error de tool se marca failed y el mensaje va como contenido", () => {
  const update = toolCallUpdateFor({
    role: "tool",
    name: "run_command",
    toolCallId: "call-5",
    content: JSON.stringify({ error: "command not allowed: rm" }),
  }, { id: "call-5", name: "run_command", input: { command: "rm -rf /" } })
  assertEquals(update.status, "failed")
  assertEquals(update.content, [{
    type: "content",
    content: { type: "text", text: "command not allowed: rm" },
  }])
})

Deno.test("un resultado enorme se recorta en vez de copiarse al frame", () => {
  const big = "a".repeat(MAX_TOOL_TEXT_BYTES + 1024)
  const update = toolCallUpdateFor({
    role: "tool",
    name: "read_file",
    toolCallId: "call-6",
    content: big,
  }, { id: "call-6", name: "read_file", input: { path: "/project/big.txt" } })
  const content = update.content ?? []
  assertEquals(content.length, 1)
  const first = content[0]
  assert(first.type === "content" && first.content.type === "text")
  assert(first.content.text.length < big.length)
  assert(first.content.text.includes("characters omitted"))
})

Deno.test("el reenvío del historial proyecta usuario, modelo y tools una vez", () => {
  const updates = historyUpdates([
    { role: "system", content: "", sections: { base: "eres útil" } },
    { role: "user", content: "lista los archivos" },
    {
      role: "assistant",
      content: "voy",
      toolCalls: [{ id: "call-1", name: "run_command", input: { command: "ls" } }],
    },
    {
      role: "tool",
      name: "run_command",
      toolCallId: "call-1",
      content: JSON.stringify({ stdout: "a.txt", code: 0 }),
    },
    { role: "assistant", content: "listo" },
  ])
  assertEquals(updates.map((update) => update.sessionUpdate), [
    "user_message_chunk",
    "tool_call",
    "agent_message_chunk",
    "tool_call_update",
    "agent_message_chunk",
  ])
  const open = updates[1] as { readonly status?: string; readonly kind?: string }
  assertEquals(open.status, "completed")
  assertEquals(open.kind, "execute")
  const close = updates[3] as { readonly status?: string }
  assertEquals(close.status, "completed")
  // El mensaje `system` es el prompt: no forma parte de la conversación del editor.
  assert(updates.every((update) => update.sessionUpdate !== "agent_thought_chunk"))
})

Deno.test("el reenvío ignora el contexto durable: no pinta el bloque de entorno", () => {
  const updates = historyUpdates([
    {
      role: "user",
      content: "<environment>\nWorkspace: /project\n</environment>",
      source: "environment",
    },
    { role: "user", content: "Hola" },
    { role: "assistant", content: "hola" },
  ])
  assertEquals(updates.map((update) => update.sessionUpdate), [
    "user_message_chunk",
    "agent_message_chunk",
  ])
  const first = updates[0] as { readonly content: { readonly text: string } }
  assertEquals(first.content.text, "Hola")
})

Deno.test("sin ventana de modelo no hay usage_update", () => {
  assertEquals(usageUpdateFor({ contextTokens: 100 }, { input: 1, output: 2 }), undefined)
  assertEquals(usageUpdateFor(undefined, undefined), undefined)
})

Deno.test("con ventana declarada el uso sale del total del paso", () => {
  assertEquals(
    usageUpdateFor({ contextTokens: 100, limit: 1000 }, { input: 10, output: 5 }),
    { sessionUpdate: "usage_update", used: 15, size: 1000 },
  )
  // Un `total` explícito del proveedor gana sobre la suma.
  assertEquals(
    usageUpdateFor({ contextTokens: 100, limit: 1000 }, { input: 10, output: 5, total: 99 }),
    { sessionUpdate: "usage_update", used: 99, size: 1000 },
  )
})
