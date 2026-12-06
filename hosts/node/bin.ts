#!/usr/bin/env node
/**
 * Bin de Rorqual para Node.
 *
 *   node --import ./tools/node/examples.mjs hosts/node/bin.ts serve
 *
 * `--env-file=.env` solo hace falta si se quiere que `config` o el onboarding web detecten
 * credenciales desde el entorno; las rutas viven en `<home>/providers.json`.
 *
 * Hasta que exista el build npm (P10.6), el bin corre desde el repo con el loader estático de
 * `tools/node/examples.mjs`; el arnés aporta puertos, registro y driver.
 */
import process from "node:process"
import { discoverAddons, launch, WEB_ADDON_SPECS } from "@rorqual/launcher"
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

/**
 * Descubre los addons web antes de lanzar (D312).
 *
 * Un paquete ausente deja su modo fuera y una pista para `--list-modes`; un paquete instalado con
 * otra versión o roto aborta el arranque con un mensaje, no se ignora. El `bin` es el único que
 * intenta el import: el arnés base no depende de los clientes.
 */
function fail(error: unknown): never {
  console.error(`rorqual: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}

const discovered = await discoverAddons(
  WEB_ADDON_SPECS.map((spec) => ({ ...spec, hint: `npm install ${spec.specifier}` })),
  { version: VERSION, importer: (specifier) => import(specifier) },
).catch(fail)

let harness: ReturnType<typeof createNodeHarness>
try {
  harness = createNodeHarness({ addons: discovered.addons })
} catch (error) {
  fail(error)
}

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
      layout,
      containment: await containmentProbe({
        binary: process.env.RORQUAL_BWRAP,
        cwd: layout.workspace,
      }),
    }),
  registry: harness.modes,
  modeHints: discovered.missing,
  driver: harness.driver,
  ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
  signal: controller.signal,
})
