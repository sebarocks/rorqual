#!/usr/bin/env -S deno run --allow-env --allow-net --allow-read --allow-write
/**
 * Bin de Rorqual para Deno.
 *
 *   deno run --allow-env=OPENAI_API_KEY,OPENAI_MODEL,OPENAI_BASE_URL --allow-net \
 *     --allow-read=.rorqual/sessions --allow-write=.rorqual/sessions hosts/deno/bin.ts serve
 *
 * El arnés aporta los puertos, el registro y el driver; el bin solo construye las `RootOptions` y
 * entrega la línea de comandos al lanzador.
 */
import { launch } from "@rorqual/launcher"
import { createDenoHarness, rootOptions, VERSION } from "./mod.ts"

function env(name: string): string | undefined {
  try {
    return Deno.env.get(name)
  } catch {
    // Sin `--allow-env` el bin sigue sirviendo para `--help`, `--show` y `serve`.
    return undefined
  }
}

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

const harness = createDenoHarness()
const controller = new AbortController()
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  try {
    Deno.addSignalListener(signal, () => controller.abort())
  } catch {
    // Un host sin esa señal no impide arrancar.
  }
}

Deno.exitCode = await launch({
  host: harness.name,
  argv: withServerEnvironment(Deno.args, {
    token: env("RORQUAL_HTTP_TOKEN"),
    origins: env("RORQUAL_HTTP_ORIGINS"),
    port: env("RORQUAL_HTTP_PORT"),
  }),
  version: VERSION,
  ports: harness.ports,
  root: rootOptions({
    apiKey: env("OPENAI_API_KEY"),
    model: env("OPENAI_MODEL"),
    baseUrl: env("OPENAI_BASE_URL"),
  }),
  registry: harness.modes,
  driver: harness.driver,
  signal: controller.signal,
})
