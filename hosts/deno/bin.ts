#!/usr/bin/env -S deno run --allow-env --allow-net --allow-read --allow-write --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc
/**
 * Bin de Rorqual para Deno.
 *
 *   deno run --allow-env --allow-net --allow-read="$HOME/.rorqual" --allow-write="$HOME/.rorqual" \
 *     --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
 *     hosts/deno/bin.ts serve
 *
 * Los proveedores salen de `providers.json`; el entorno solo se consulta en el modo `config` y en
 * el onboarding web para detectar e importar credenciales. `RORQUAL_HOME`, `RORQUAL_HTTP_TOKEN` y
 * las demás variables del despliegue no son configuración de proveedores.
 *
 * Las sesiones y las extensiones viven en el home (D117): `RORQUAL_HOME` o `~/.rorqual`. `--local`
 * las mueve a `<workspace>/.rorqual` y `--sessions` fija la raíz de sesiones. `--allow-run` solo
 * hace falta para el perfil `dev`, que monta `run_command` con la allowlist del despliegue, y
 * `bwrap` para el probe y los procesos del sandbox (Fase 16).
 *
 * El arnés aporta los puertos, el registro y el driver; el bin solo construye las `RootOptions` y
 * entrega la línea de comandos al lanzador.
 */
import { discoverAddons, launch, WEB_ADDON_SPECS } from "@rorqual/launcher"
import { containmentProbe, createDenoHarness, rootOptions, VERSION } from "./mod.ts"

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

/**
 * Descubre los addons web antes de lanzar (D312).
 *
 * Un paquete ausente deja su modo fuera y una pista para `--list-modes`; un paquete instalado con
 * otra versión o roto aborta el arranque con un mensaje, no se ignora. El `bin` es el único que
 * intenta el import: el arnés base no depende de los clientes.
 */
function fail(error: unknown): never {
  console.error(`rorqual: ${error instanceof Error ? error.message : String(error)}`)
  Deno.exit(1)
}

const discovered = await discoverAddons(
  WEB_ADDON_SPECS.map((spec) => ({ ...spec, hint: `deno add jsr:${spec.specifier}` })),
  { version: VERSION, importer: (specifier) => import(specifier) },
).catch(fail)

let harness: ReturnType<typeof createDenoHarness>
try {
  harness = createDenoHarness({ addons: discovered.addons })
} catch (error) {
  fail(error)
}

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
  // El root se construye con el layout resuelto: `--local` y `--sessions` deciden dónde
  // caen las sesiones, las extensiones y las instrucciones globales.
  // El probe de contención corre aquí y no en el arranque: `--help`, `--version` y `--list-modes`
  // no resuelven el root, así que no pagan la prueba del sandbox.
  root: async (layout) =>
    rootOptions({
      layout,
      containment: await containmentProbe({
        binary: env("RORQUAL_BWRAP"),
        cwd: layout.workspace,
      }),
    }),
  registry: harness.modes,
  modeHints: discovered.missing,
  driver: harness.driver,
  ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
  signal: controller.signal,
})
