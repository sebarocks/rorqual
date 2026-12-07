/**
 * Smoke opt-in del transporte HTTP/SSE contra un socket real.
 *
 *   deno task smoke:http
 *
 * Escucha en `127.0.0.1` con un puerto asignado por el sistema, usa un LLM de mentira —sin red
 * externa ni credenciales— y recorre el flujo completo: health, sesión, run, stream SSE, ciclo de
 * approval (la tool exige autorización, el stream anuncia la solicitud y el cliente la contesta por
 * la ruta) y borrado. Al terminar, el teardown de la fiber cierra el servidor. Es el equivalente
 * para 5.2 de `deno task smoke:store`: complementa a los tests, que ejercitan `http.read`
 * sin sockets.
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  approvalComponent,
  approvalRoutesComponent,
  approvalRulesRoutesComponent,
  bearerIdentityComponent,
  calculateTool,
  carrierComponent,
  eventsComponent,
  healthComponent,
  jsonWireComponent,
  limitsComponent,
  modelsProvider,
  observeComponent,
  ownerAccessComponent,
  runManagerComponent,
  type SessionFileSystem,
  sessionRoutesComponent,
  sessionStoreComponent,
  sseComponent,
  staticModels,
  type ToolDefinition,
  toolsProvider,
  trustComponent,
} from "@rorqual/harness"
import { denoServe } from "@rorqual/platform-deno"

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

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:http failed: ${label}`)
  checks.push(label)
}

/** Tool que exige autorización: es la única del smoke que pasa por `approval`. */
const runCommand: ToolDefinition = {
  name: "run_command",
  description: "Smoke-only guarded tool",
  approval: () => ({ kind: "shell", summary: "Run the smoke command" }),
  execute: () => "ran",
}

const TOKEN = "smoke-token"

const MODEL = { provider: "smoke", model: "smoke" } as const

const ctx = Context.create()
await ctx.use(eventsComponent()).await()
await ctx.use(modelsProvider(staticModels([{
  ref: MODEL,
  llm: {
    complete({ messages }) {
      const input = messages.filter((message) => message.role === "user").at(-1)?.content
      const alreadyRan = messages.some((message) => message.role === "tool")
      // Solo el mensaje «guarded» pide la tool, y solo en el primer turno: así el ciclo de approval
      // es determinista y el resto del smoke sigue siendo el de siempre.
      if (input === "guarded" && !alreadyRan) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-1", name: "run_command", input: {} }],
        })
      }
      return Promise.resolve({ content: "smoke answer" })
    },
  },
}], { default: MODEL }))).await()
await ctx.use(toolsProvider([calculateTool()])).await()
// La tool se registra en el árbol raíz y viaja al registro de cada sesión con su política.
ctx.tools.register(runCommand)
await ctx.use(sessionStoreComponent({
  directory: "smoke",
  workspace: Deno.cwd(),
  fileSystem: memoryFileSystem(),
  model: MODEL,
  composition: [approvalComponent(), agentComponent()],
})).await()
await ctx.use(runManagerComponent()).await()
await ctx.use(jsonWireComponent()).await()
await ctx.use(trustComponent()).await()
await ctx.use(bearerIdentityComponent({ token: TOKEN })).await()
await ctx.use(ownerAccessComponent()).await()
await ctx.use(limitsComponent()).await()
await ctx.use(observeComponent()).await()
await ctx.use(carrierComponent({
  serve: denoServe,
  port: 0,
  pipeline: ["trust", "identity", "access", "limits", "observe"],
})).await()
await ctx.use(healthComponent()).await()
await ctx.use(sessionRoutesComponent()).await()
await ctx.use(approvalRoutesComponent()).await()
await ctx.use(approvalRulesRoutesComponent()).await()
await ctx.use(sseComponent({ heartbeatMs: false })).await()

// El puerto lo asigna el sistema; `onListen` puede llegar un tick después de activarse la fiber.
let address = ctx.http.facts
for (let attempt = 0; address.port === 0 && attempt < 100; attempt++) {
  await new Promise((resolve) => setTimeout(resolve, 10))
  address = ctx.http.facts
}
check("el servidor escucha en 127.0.0.1", address.host === "127.0.0.1" && address.port > 0)

const base = `http://127.0.0.1:${address!.port}`
const headers = { authorization: `Bearer ${TOKEN}` }

try {
  const health = await fetch(`${base}/health`)
  check("GET /health responde 200", health.status === 200)
  await health.body?.cancel()

  const unauthorized = await fetch(`${base}/sessions`)
  check("sin credencial responde 401", unauthorized.status === 401)
  await unauthorized.body?.cancel()

  const created = await fetch(`${base}/sessions`, { method: "POST", headers })
  check("POST /sessions responde 201", created.status === 201)
  const session = await created.json() as { id: string }

  // El stream se abre antes de lanzar el run: así recibe el ciclo completo en vivo.
  const stream = await fetch(`${base}/sessions/${session.id}/events`, { headers })
  check(
    "GET /sessions/:id/events es text/event-stream",
    stream.headers.get("content-type")?.startsWith("text/event-stream") === true,
  )
  const reader = stream.body!.getReader()

  const started = await fetch(`${base}/sessions/${session.id}/messages`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ message: "hola" }),
  })
  check("POST /sessions/:id/messages responde 202", started.status === 202)
  await started.body?.cancel()

  const frames = await readUntil(reader, "run.completed")
  check(
    "el stream entrega ready y el run completo",
    frames.includes("event: ready") && frames.includes("event: run.message") &&
      frames.includes("event: run.completed"),
  )
  await reader.cancel()

  const detail = await fetch(`${base}/sessions/${session.id}`, { headers })
  const body = await detail.json() as { messages: Array<{ content: string }>; lastSeq: number }
  check(
    "GET /sessions/:id devuelve el transcript y la marca de secuencia",
    body.messages.map((message) => message.content).join("|") === "hola|smoke answer" &&
      body.lastSeq === 6,
  )

  // Ciclo de approval contra el socket real: la tool exige autorización, el stream anuncia la
  // solicitud y el cliente la contesta por la ruta.
  const guarded = await fetch(`${base}/sessions`, { method: "POST", headers })
  check("POST /sessions responde 201 para la sesión con approval", guarded.status === 201)
  const guardedSession = await guarded.json() as { id: string }
  const guardedStream = await fetch(`${base}/sessions/${guardedSession.id}/events`, { headers })
  const guardedReader = guardedStream.body!.getReader()

  const guardedRun = await fetch(`${base}/sessions/${guardedSession.id}/messages`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ message: "guarded" }),
  })
  check("el run que pide autorización arranca con 202", guardedRun.status === 202)
  await guardedRun.body?.cancel()

  const pending = await readUntil(guardedReader, "approval.requested")
  const approval = approvalFrom(pending)
  check(
    "el stream publica la solicitud con su clase y su resumen",
    approval?.kind === "shell" && approval.summary === "Run the smoke command",
  )

  const decision = await fetch(
    `${base}/sessions/${guardedSession.id}/approvals/${approval!.id}`,
    {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ outcome: "allowed", reason: "smoke" }),
    },
  )
  check("POST /sessions/:id/approvals/:approvalId responde 200", decision.status === 200)
  check(
    "la respuesta confirma el desenlace",
    (await decision.json() as { outcome: string }).outcome === "allowed",
  )

  const settled = await readUntil(guardedReader, "run.completed")
  check(
    "el stream publica el desenlace y el run completo",
    settled.includes("event: approval.resolved") && settled.includes("event: run.completed"),
  )
  await guardedReader.cancel()

  const guardedDetail = await fetch(`${base}/sessions/${guardedSession.id}`, { headers })
  const guardedBody = await guardedDetail.json() as {
    messages: Array<{ role: string; content: string }>
  }
  check(
    "el run aprobado ejecutó la tool",
    guardedBody.messages.some((message) => message.role === "tool" && message.content === "ran"),
  )

  const unknown = await fetch(`${base}/sessions/${guardedSession.id}/approvals/nope`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ outcome: "allowed" }),
  })
  check("una solicitud desconocida responde 404", unknown.status === 404)
  await unknown.body?.cancel()

  const deleted = await fetch(`${base}/sessions/${session.id}`, { method: "DELETE", headers })
  check("DELETE /sessions/:id responde 204", deleted.status === 204)
  await deleted.body?.cancel()
} finally {
  await ctx.fiber.dispose()
}

console.log(`smoke:http ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)

/** Solicitud de approval del buffer SSE, para contestarla por id. */
function approvalFrom(buffer: string): { id: string; kind: string; summary: string } | undefined {
  for (const block of buffer.split("\n\n")) {
    if (!block.includes("event: approval.requested")) continue
    const line = block.split("\n").find((candidate) => candidate.startsWith("data: "))
    if (!line) continue
    const event = JSON.parse(line.slice("data: ".length)) as {
      request: { id: string; kind: string; summary: string }
    }
    return event.request
  }
  return undefined
}

async function readUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  event: string,
): Promise<string> {
  const decoder = new TextDecoder()
  let buffer = ""
  const deadline = Date.now() + 5000
  while (!buffer.includes(`event: ${event}`)) {
    if (Date.now() > deadline) throw new Error(`smoke:http timed out waiting for ${event}`)
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
  }
  return buffer
}
