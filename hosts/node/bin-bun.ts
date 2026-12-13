#!/usr/bin/env bun
/**
 * Bin de Rorqual para Bun.
 *
 *   bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts serve
 *
 * Comparte paquete con el bin de Node: `@rorqual/harness-node` publica los dos (`rorqual` y
 * `rorqual-bun`) y cada uno importa el subpath de su runtime. Las rutas viven en
 * `<home>/providers.json`.
 */
import process from "node:process"
import { launch } from "@rorqual/launcher"
import { bunContainmentProbe, bunRootOptions, createBunHarness, VERSION } from "./mod-bun.ts"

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

const harness = createBunHarness()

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
    bunRootOptions({
      layout,
      containment: await bunContainmentProbe({
        binary: process.env.RORQUAL_BWRAP,
        mxcExec: process.env.RORQUAL_MXC_EXEC,
        mxcContract: process.env.RORQUAL_MXC_CONTRACT,
        cwd: layout.workspace,
      }),
    }),
  registry: harness.modes,
  driver: harness.driver,
  ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
  signal: controller.signal,
})
