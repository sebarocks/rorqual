/**
 * Servidor de assets de `serve --ui` (M15.3).
 *
 * El cliente web vive en otro origen: el arnés aporta el mapa de assets como puerto y este
 * componente abre un segundo `serve` con él. No sirve la API: eso es `httpComponent`.
 */
import type { Component } from "@stroma/core"
import type { LauncherPorts } from "../contracts.ts"
import { missingPortError } from "../errors.ts"

/** Monta el servidor de assets del host en `port`. */
export function assetsComponent(ports: LauncherPorts, hostname: string, port: number): Component {
  const serve = ports.serve
  const assets = ports.assets
  if (serve === undefined || serve === null) throw missingPortError("serve", "serve --ui")
  if (assets === undefined) throw missingPortError("assets", "serve --ui")
  return {
    inject: [],
    provide: [],
    apply: async function* () {
      const controller = new AbortController()
      const server = serve(
        {
          hostname,
          port,
          signal: controller.signal,
          onListen: (address) => {
            ports.output(`Rorqual UI on http://${address.hostname}:${address.port}`)
            ports.output(
              `Autoriza este origen en el harness con ` +
                `RORQUAL_HTTP_ORIGINS=http://${address.hostname}:${address.port}`,
            )
          },
        },
        assets,
      )
      yield () => {
        controller.abort()
        return server.shutdown()
      }
    },
  }
}
