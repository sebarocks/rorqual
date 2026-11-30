/**
 * Assets del cliente web para el arnés de Bun (M15.3, M19).
 *
 * Los textos se importan con `type: "text"`: no hay bundler ni lectura en tiempo de petición, y el
 * catálogo de rutas, tipos y cabeceras vive en `hosts/shared/assets.ts`, compartido con los otros dos
 * arneses. Un archivo nuevo del cliente se declara en el catálogo y aquí; si falta en alguno de los
 * dos, la tabla falla al construirse en vez de servir un 404 en la página.
 */
import { assetHandler, type AssetTable, assetTableFromTexts } from "../../shared/assets.ts"
import appJs from "../../../web/app.js" with { type: "text" }
import indexHtml from "../../../web/index.html" with { type: "text" }
import apiJs from "../../../web/lib/api.js" with { type: "text" }
import approvalJs from "../../../web/lib/approval.js" with { type: "text" }
import confirmJs from "../../../web/lib/confirm.js" with { type: "text" }
import markdownJs from "../../../web/lib/markdown.js" with { type: "text" }
import modelCatalogJs from "../../../web/lib/model-catalog.js" with { type: "text" }
import runStateJs from "../../../web/lib/run-state.js" with { type: "text" }
import sseJs from "../../../web/lib/sse.js" with { type: "text" }
import streamingJs from "../../../web/lib/streaming.js" with { type: "text" }
import toolResultJs from "../../../web/lib/tool-result.js" with { type: "text" }
import transcriptJs from "../../../web/lib/transcript.js" with { type: "text" }
import markedEsm from "../../../web/lib/vendor/marked.esm.js" with { type: "text" }
import stylesCss from "../../../web/styles.css" with { type: "text" }

const TABLE: AssetTable = assetTableFromTexts({
  "index.html": indexHtml,
  "styles.css": stylesCss,
  "app.js": appJs,
  "lib/api.js": apiJs,
  "lib/approval.js": approvalJs,
  "lib/confirm.js": confirmJs,
  "lib/markdown.js": markdownJs,
  "lib/model-catalog.js": modelCatalogJs,
  "lib/run-state.js": runStateJs,
  "lib/sse.js": sseJs,
  "lib/streaming.js": streamingJs,
  "lib/tool-result.js": toolResultJs,
  "lib/transcript.js": transcriptJs,
  "lib/vendor/marked.esm.js": markedEsm,
})

/** Handler puro de assets, sin socket: la tabla ya está en memoria. */
export function createAssetHandler(): (request: Request) => Promise<Response> {
  return assetHandler(() => TABLE)
}
