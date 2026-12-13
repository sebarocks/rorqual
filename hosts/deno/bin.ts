#!/usr/bin/env -S deno run --allow-env --allow-net --allow-read --allow-write --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc
/**
 * Bin de Rorqual para Deno.
 *
 *   deno run --allow-env --allow-net \
 *     --allow-read="$HOME/.config/rorqual,$HOME/.local/share/rorqual,$HOME/.cache/rorqual,$HOME/.rorqual,$HOME/.agents,." \
 *     --allow-write="$HOME/.config/rorqual,$HOME/.local/share/rorqual,$HOME/.cache/rorqual,$HOME/.rorqual,." \
 *     --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
 *     hosts/deno/bin.ts serve
 *
 * Los proveedores salen de `providers.json`; el entorno solo se consulta en el modo `config` y en
 * el onboarding web para detectar e importar credenciales. `RORQUAL_HOME`, `RORQUAL_HTTP_TOKEN` y
 * las demás variables del despliegue no son configuración de proveedores.
 *
 * Las raíces por función siguen XDG (D319): configuración en `$XDG_CONFIG_HOME/rorqual`
 * (`~/.config/rorqual`), datos en `$XDG_DATA_HOME/rorqual` (`~/.local/share/rorqual`) y caché en
 * `$XDG_CACHE_HOME/rorqual` (`~/.cache/rorqual`). `RORQUAL_HOME` unifica todo en un directorio y
 * un `~/.rorqual` heredado se adopta con aviso hasta ejecutar `rorqual migrate-home`. `--local`
 * mueve sesiones, extensiones y reglas a `<workspace>/.rorqual` y `--sessions` fija la raíz de
 * sesiones. `--allow-run` solo hace falta para el perfil `dev`, que monta `run_command` con la
 * allowlist del despliegue, y `bwrap` para el probe y los procesos del sandbox (Fase 16).
 *
 * El arnés aporta los puertos, el registro y el driver; el bin solo construye las `RootOptions` y
 * entrega la línea de comandos al lanzador.
 */
import { launch } from "@rorqual/launcher"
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
  // El root se construye con el layout resuelto: `--local` y `--sessions` deciden dónde
  // caen las sesiones, las extensiones y las instrucciones globales.
  // El probe de contención corre aquí y no en el arranque: `--help`, `--version` y `--list-modes`
  // no resuelven el root, así que no pagan la prueba del sandbox.
  root: async (layout) =>
    rootOptions({
      layout,
      containment: await containmentProbe({
        binary: env("RORQUAL_BWRAP"),
        mxcExec: env("RORQUAL_MXC_EXEC"),
        mxcContract: env("RORQUAL_MXC_CONTRACT"),
        cwd: layout.workspace,
      }),
    }),
  registry: harness.modes,
  driver: harness.driver,
  ...(harness.profiles === undefined ? {} : { profiles: harness.profiles }),
  signal: controller.signal,
})
