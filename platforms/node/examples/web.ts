/**
 * Servidor de desarrollo del cliente web, en un origen distinto al del harness.
 *
 *   node --experimental-transform-types --import ./tools/node/register.mjs \
 *     platforms/node/examples/web.ts
 *
 * El cliente es estático y no tiene build: este servidor solo entrega los archivos de `web/`. El
 * harness debe autorizar este origen con `RORQUAL_HTTP_ORIGINS` (por ejemplo
 * `RORQUAL_HTTP_ORIGINS=http://127.0.0.1:8788`) para que el navegador pueda llamar a la API y
 * abrir el stream SSE. La autenticación sigue siendo `Bearer`: el token se pega en la página y se
 * guarda en `sessionStorage`.
 */
import process from "node:process"
import { nodeServe } from "@rorqual/platform-node"
import { ASSET_PATHS, createAssetHandler } from "./web-assets.ts"

const port = Number(process.env.RORQUAL_WEB_PORT ?? "8788")
const handler = createAssetHandler()

const server = nodeServe({
  hostname: "127.0.0.1",
  port,
  signal: new AbortController().signal,
  onListen: ({ hostname, port }) => {
    console.log(`Rorqual web on http://${hostname}:${port}`)
    console.log(`Rutas servidas: ${ASSET_PATHS.join(", ")}`)
    console.log("Autoriza este origen en el harness con RORQUAL_HTTP_ORIGINS.")
  },
}, (request) => Promise.resolve(handler(request)))

process.on("SIGINT", () => {
  void server.shutdown()
})
