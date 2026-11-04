/**
 * Harness HTTP/SSE server over the OpenAI-compatible provider.
 *
 *   OPENAI_API_KEY=... OPENAI_MODEL=... RORQUAL_HTTP_TOKEN=... deno run \
 *     --allow-env=OPENAI_API_KEY,OPENAI_MODEL,OPENAI_BASE_URL,RORQUAL_HTTP_TOKEN,RORQUAL_HTTP_PORT,RORQUAL_HTTP_ORIGINS \
 *     --allow-net --allow-read=.rorqual/sessions --allow-write=.rorqual/sessions platforms/deno/examples/http.ts
 *
 * La API key del proveedor no sale del proceso: el plugin HTTP solo inyecta sesiones y
 * ejecuciones. `RORQUAL_HTTP_TOKEN` es la credencial `Bearer` que autentica a los clientes, y el
 * servidor escucha en `127.0.0.1` salvo que se configure lo contrario. Sin `RORQUAL_HTTP_ORIGINS`
 * el servidor es de mismo origen; con una lista separada por comas, esos orígenes reciben CORS.
 */
import { Context } from "@stroma/core"
import {
  calculateTool,
  eventsComponent,
  httpComponent,
  openAiCompatibleProvider,
  runManagerComponent,
  sessionStoreComponent,
  sseComponent,
  toolsProvider,
} from "@rorqual/harness"
import { denoFileSystem, denoServe, denoSessionFileSystem } from "@rorqual/platform-deno"
import { defaultComposition } from "@rorqual/harness"

const apiKey = Deno.env.get("OPENAI_API_KEY")
const model = Deno.env.get("OPENAI_MODEL")
const authToken = Deno.env.get("RORQUAL_HTTP_TOKEN")
if (!apiKey || !model) {
  throw new Error("Set OPENAI_API_KEY and OPENAI_MODEL before starting the server")
}
if (!authToken) throw new Error("Set RORQUAL_HTTP_TOKEN to authenticate HTTP clients")

const ctx = Context.create()
const providers = [
  // Un observador que falla no interrumpe el agente, pero tampoco debe ser invisible.
  ctx.use(eventsComponent({ onError: (error) => console.error("observer error:", error) })),
  ctx.use(openAiCompatibleProvider({
    apiKey,
    model,
    baseUrl: Deno.env.get("OPENAI_BASE_URL"),
    // El cuerpo del error del proveedor se queda en este proceso: `run.failed` viaja por SSE y no
    // puede llevar detalles internos ni la credencial.
    onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
  })),
  ctx.use(toolsProvider([calculateTool()])),
]
await Promise.all(providers.map((fiber) => fiber.await()))

const sessionStore = ctx.use(sessionStoreComponent({
  composition: defaultComposition({ instructions: { fileSystem: denoFileSystem } }),
  directory: ".rorqual/sessions",
  workspace: Deno.cwd(),
  fileSystem: denoSessionFileSystem,
}))
await sessionStore.await()
const runManager = ctx.use(runManagerComponent())
await runManager.await()

const port = Number(Deno.env.get("RORQUAL_HTTP_PORT") ?? "8787")
// Sin allowlist el servidor es de mismo origen; con ella, esos orígenes reciben CORS y preflight.
const allowedOrigins = (Deno.env.get("RORQUAL_HTTP_ORIGINS") ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0)
const http = ctx.use(httpComponent({
  serve: denoServe,
  port,
  authToken,
  allowedOrigins,
  onListen: ({ hostname, port }) => console.log(`Rorqual HTTP on http://${hostname}:${port}`),
}))
await http.await()
const sse = ctx.use(sseComponent())
await sse.await()

const stop = new Promise<void>((resolve) => {
  Deno.addSignalListener("SIGINT", () => resolve())
})

try {
  await stop
} finally {
  await ctx.fiber.dispose()
}
