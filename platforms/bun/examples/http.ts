/**
 * Harness HTTP/SSE server over the OpenAI-compatible provider, on the Bun platform.
 *
 *   bun run --tsconfig-override ./tools/bun/tsconfig.json platforms/bun/examples/http.ts
 *
 * La API key del proveedor no sale del proceso: el plugin HTTP solo inyecta sesiones y
 * ejecuciones. `RORQUAL_HTTP_TOKEN` es la credencial `Bearer` que autentica a los clientes, y el
 * servidor escucha en `127.0.0.1` salvo que se configure lo contrario. Sin `RORQUAL_HTTP_ORIGINS`
 * el servidor es de mismo origen; con una lista separada por comas, esos orígenes reciben CORS.
 *
 * Bun carga `.env` por su cuenta.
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
import { bunFileSystem, bunServe, bunSessionFileSystem } from "@rorqual/platform-bun"
import { defaultComposition } from "@rorqual/harness"

const apiKey = process.env.OPENAI_API_KEY
const model = process.env.OPENAI_MODEL
const authToken = process.env.RORQUAL_HTTP_TOKEN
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
    baseUrl: process.env.OPENAI_BASE_URL,
    // El cuerpo del error del proveedor se queda en este proceso: `run.failed` viaja por SSE y no
    // puede llevar detalles internos ni la credencial.
    onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
  })),
  ctx.use(toolsProvider([calculateTool()])),
]
await Promise.all(providers.map((fiber) => fiber.await()))

const sessionStore = ctx.use(sessionStoreComponent({
  composition: defaultComposition({ instructions: { fileSystem: bunFileSystem } }),
  directory: ".rorqual/sessions",
  workspace: process.cwd(),
  fileSystem: bunSessionFileSystem,
}))
await sessionStore.await()
const runManager = ctx.use(runManagerComponent())
await runManager.await()

const port = Number(process.env.RORQUAL_HTTP_PORT ?? "8787")
// Sin allowlist el servidor es de mismo origen; con ella, esos orígenes reciben CORS y preflight.
const allowedOrigins = (process.env.RORQUAL_HTTP_ORIGINS ?? "")
  .split(",")
  .map((origin) => origin.trim())
  .filter((origin) => origin.length > 0)
const http = ctx.use(httpComponent({
  serve: bunServe,
  port,
  authToken,
  allowedOrigins,
  onListen: ({ hostname, port }) => console.log(`Rorqual HTTP on http://${hostname}:${port}`),
}))
await http.await()
const sse = ctx.use(sseComponent())
await sse.await()

const stop = new Promise<void>((resolve) => {
  process.on("SIGINT", () => resolve())
})

try {
  await stop
} finally {
  await ctx.fiber.dispose()
}
