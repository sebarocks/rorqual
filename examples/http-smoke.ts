/**
 * Smoke opt-in del transporte HTTP/SSE contra un socket real.
 *
 *   deno task smoke:http
 *
 * Escucha en `127.0.0.1` con un puerto asignado por el sistema, usa un LLM de mentira —sin red
 * externa ni credenciales— y recorre el flujo completo: health, sesión, run, stream SSE y borrado.
 * Al terminar, el teardown de la fiber cierra el servidor. Es el equivalente para 5.2 de
 * `deno task smoke:store`: complementa a los tests, que ejercitan `httpServer.fetch` sin sockets.
 */
import { Context } from "@stroma/core"
import {
  calculateTool,
  eventsComponent,
  httpComponent,
  llmProvider,
  runManagerComponent,
  type SessionFileSystem,
  sessionStoreComponent,
  sseComponent,
  toolsProvider,
} from "@rorqual/harness"

const TOKEN = "smoke-token"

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

const ctx = Context.create()
await ctx.use(eventsComponent()).await()
await ctx.use(llmProvider({ complete: () => Promise.resolve({ content: "smoke answer" }) })).await()
await ctx.use(toolsProvider([calculateTool()])).await()
await ctx.use(sessionStoreComponent({ directory: "smoke", fileSystem: memoryFileSystem() })).await()
await ctx.use(runManagerComponent()).await()
await ctx.use(httpComponent({ port: 0, authToken: TOKEN })).await()
await ctx.use(sseComponent({ heartbeatMs: false })).await()

// El puerto lo asigna el sistema; `onListen` puede llegar un tick después de activarse la fiber.
let address = ctx.httpServer.address()
for (let attempt = 0; address === undefined && attempt < 100; attempt++) {
  await new Promise((resolve) => setTimeout(resolve, 10))
  address = ctx.httpServer.address()
}
check("el servidor escucha en 127.0.0.1", address?.hostname === "127.0.0.1" && address.port > 0)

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
      body.lastSeq === 5,
  )

  const deleted = await fetch(`${base}/sessions/${session.id}`, { method: "DELETE", headers })
  check("DELETE /sessions/:id responde 204", deleted.status === 204)
  await deleted.body?.cancel()
} finally {
  await ctx.fiber.dispose()
}

console.log(`smoke:http ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)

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
