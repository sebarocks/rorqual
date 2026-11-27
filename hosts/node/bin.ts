#!/usr/bin/env node
/**
 * Bin de Rorqual para Node.
 *
 *   node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts serve
 *
 * Hasta que exista el build npm (P10.6), el bin corre desde el repo con el loader estático de
 * `tools/node/examples.mjs`; el arnés aporta puertos, registro y driver.
 */
import process from "node:process"
import { launch } from "@rorqual/launcher"
import { containmentProbe, createNodeHarness, rootOptions, VERSION } from "./mod.ts"

/**
 * El entorno del host completa `serve` como en los ejemplos anteriores: `RORQUAL_HTTP_TOKEN`,
 * `RORQUAL_HTTP_ORIGINS` y `RORQUAL_HTTP_PORT` se traducen a flags si no se pasaron. Un flag
 * explícito (o `--anonymous`) siempre gana.
 */
function withServerEnvironment(
  argv: readonly string[],
  environment: {
    readonly token?: string
    readonly origins?: string
    readonly port?: string
  },
): string[] {
  if (argv[0] !== "serve") return [...argv]
  const result = [...argv]
  const given = (flag: string) => result.some((arg) => arg === flag || arg.startsWith(`${flag}=`))
  if (!given("--token") && !result.includes("--anonymous") && environment.token) {
    result.push("--token", environment.token)
  }
  if (!given("--origins") && environment.origins) result.push("--origins", environment.origins)
  if (!given("--port") && environment.port) result.push("--port", environment.port)
  return result
}

const harness = createNodeHarness()
const controller = new AbortController()
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  try {
    process.on(signal, () => controller.abort())
  } catch {
    // Un host sin esa señal no impide arrancar.
  }
}

process.exitCode = await launch({
  host: harness.name,
  argv: withServerEnvironment(process.argv.slice(2), {
    token: process.env.RORQUAL_HTTP_TOKEN,
    origins: process.env.RORQUAL_HTTP_ORIGINS,
    port: process.env.RORQUAL_HTTP_PORT,
  }),
  version: VERSION,
  ports: harness.ports,
  // El root se construye con el layout resuelto: `--local` y `--sessions` deciden dónde
  // caen las sesiones, las extensiones y las instrucciones globales.
  // El probe de contención corre aquí y no en el arranque: `--help`, `--version` y `--list-modes`
  // no resuelven el root, así que no pagan la prueba del sandbox.
  root: async (layout) =>
    rootOptions({
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL,
      contextWindow: process.env.RORQUAL_CONTEXT_WINDOW,
      baseUrl: process.env.OPENAI_BASE_URL,
      openRouterApiKey: process.env.OPENROUTER_API_KEY,
      openRouterModel: process.env.OPENROUTER_MODEL,
      openRouterBaseUrl: process.env.OPENROUTER_BASE_URL,
      anthropicApiKey: process.env.ANTHROPIC_API_KEY,
      anthropicModel: process.env.ANTHROPIC_MODEL,
      anthropicBaseUrl: process.env.ANTHROPIC_BASE_URL,
      googleApiKey: process.env.GOOGLE_API_KEY ?? process.env.GEMINI_API_KEY,
      googleModel: process.env.GOOGLE_MODEL,
      googleBaseUrl: process.env.GOOGLE_BASE_URL,
      layout,
      containment: await containmentProbe({
        binary: process.env.RORQUAL_BWRAP,
        cwd: layout.workspace,
      }),
    }),
  registry: harness.modes,
  driver: harness.driver,
  ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
  signal: controller.signal,
})
