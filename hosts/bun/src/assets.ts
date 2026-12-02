/**
 * Assets de los clientes `web-basic` y `web-a2ui` para el arnés de Bun (M15.3, M19, D290).
 *
 * Los textos se importan con `type: "text"`: no hay bundler ni lectura en tiempo de petición, y el
 * catálogo de rutas, tipos y cabeceras vive en `hosts/shared/assets.ts`, compartido con los otros dos
 * arneses. Un archivo nuevo de un cliente se declara en el catálogo y aquí; si falta en alguno de
 * los dos, la tabla falla al construirse en vez de servir un 404 en la página.
 */
import { assetHandler, type AssetTable, assetTableFromTexts } from "../../shared/assets.ts"
import appJs from "../../../web/basic/app.js" with { type: "text" }
import indexHtml from "../../../web/basic/index.html" with { type: "text" }
import apiJs from "../../../web/basic/lib/api.js" with { type: "text" }
import approvalJs from "../../../web/basic/lib/approval.js" with { type: "text" }
import confirmJs from "../../../web/basic/lib/confirm.js" with { type: "text" }
import executionModesJs from "../../../web/basic/lib/execution-modes.js" with { type: "text" }
import markdownJs from "../../../web/basic/lib/markdown.js" with { type: "text" }
import modelCatalogJs from "../../../web/basic/lib/model-catalog.js" with { type: "text" }
import providerSettingsCss from "../../../web/basic/lib/provider-settings.css" with { type: "text" }
import settingsTabsJs from "../../../web/basic/lib/settings-tabs.js" with { type: "text" }
import settingsWindowCss from "../../../web/basic/lib/settings-window.css" with { type: "text" }
import runStateJs from "../../../web/basic/lib/run-state.js" with { type: "text" }
import sseJs from "../../../web/basic/lib/sse.js" with { type: "text" }
import streamingJs from "../../../web/basic/lib/streaming.js" with { type: "text" }
import toolResultJs from "../../../web/basic/lib/tool-result.js" with { type: "text" }
import transcriptJs from "../../../web/basic/lib/transcript.js" with { type: "text" }
import markedEsm from "../../../web/basic/lib/vendor/marked.esm.js" with { type: "text" }
import stylesCss from "../../../web/basic/styles.css" with { type: "text" }
import themesCss from "../../../web/basic/themes.css" with { type: "text" }
import themesJs from "../../../web/basic/themes.js" with { type: "text" }
import themeJs from "../../../web/basic/theme.js" with { type: "text" }
import a2uiApp from "../../../web/a2ui/app.js" with { type: "text" }
import a2uiCalls from "../../../web/a2ui/lib/calls.js" with { type: "text" }
import a2uiBinding from "../../../web/a2ui/lib/a2ui/binding.js" with { type: "text" }
import a2uiCatalog from "../../../web/a2ui/lib/a2ui/catalog.js" with { type: "text" }
import a2uiFixture from "../../../web/a2ui/fixture.js" with { type: "text" }
import a2uiFunctions from "../../../web/a2ui/lib/a2ui/functions.js" with { type: "text" }
import a2uiIndex from "../../../web/a2ui/index.html" with { type: "text" }
import a2uiProtocol from "../../../web/a2ui/lib/a2ui/protocol.js" with { type: "text" }
import a2uiRenderer from "../../../web/a2ui/lib/a2ui/renderer.js" with { type: "text" }
import a2uiStyles from "../../../web/a2ui/styles.css" with { type: "text" }
import a2uiThemes from "../../../web/a2ui/themes.css" with { type: "text" }
import a2uiTrajectory from "../../../web/a2ui/lib/trajectory.js" with { type: "text" }
import a2uiSurface from "../../../web/a2ui/lib/a2ui/surface.js" with { type: "text" }
import a2uiSnapshot from "../../../web/a2ui/lib/a2ui/snapshot.js" with { type: "text" }
import a2uiTree from "../../../web/a2ui/lib/a2ui/tree.js" with { type: "text" }

const TABLE: AssetTable = assetTableFromTexts({
  "basic/index.html": indexHtml,
  "basic/styles.css": stylesCss,
  "basic/themes.css": themesCss,
  "basic/themes.js": themesJs,
  "basic/theme.js": themeJs,
  "basic/app.js": appJs,
  "basic/lib/api.js": apiJs,
  "basic/lib/approval.js": approvalJs,
  "basic/lib/confirm.js": confirmJs,
  "basic/lib/execution-modes.js": executionModesJs,
  "basic/lib/markdown.js": markdownJs,
  "basic/lib/model-catalog.js": modelCatalogJs,
  "basic/lib/provider-settings.css": providerSettingsCss,
  "basic/lib/settings-tabs.js": settingsTabsJs,
  "basic/lib/settings-window.css": settingsWindowCss,
  "basic/lib/run-state.js": runStateJs,
  "basic/lib/sse.js": sseJs,
  "basic/lib/streaming.js": streamingJs,
  "basic/lib/tool-result.js": toolResultJs,
  "basic/lib/transcript.js": transcriptJs,
  "basic/lib/vendor/marked.esm.js": markedEsm,
  "a2ui/index.html": a2uiIndex,
  "a2ui/styles.css": a2uiStyles,
  "a2ui/themes.css": a2uiThemes,
  "a2ui/app.js": a2uiApp,
  "a2ui/fixture.js": a2uiFixture,
  "a2ui/lib/trajectory.js": a2uiTrajectory,
  "a2ui/lib/calls.js": a2uiCalls,
  "a2ui/lib/a2ui/catalog.js": a2uiCatalog,
  "a2ui/lib/a2ui/functions.js": a2uiFunctions,
  "a2ui/lib/a2ui/binding.js": a2uiBinding,
  "a2ui/lib/a2ui/tree.js": a2uiTree,
  "a2ui/lib/a2ui/snapshot.js": a2uiSnapshot,
  "a2ui/lib/a2ui/protocol.js": a2uiProtocol,
  "a2ui/lib/a2ui/renderer.js": a2uiRenderer,
  "a2ui/lib/a2ui/surface.js": a2uiSurface,
})

/** Handler puro de assets, sin socket: la tabla ya está en memoria. */
export function createAssetHandler(): (request: Request) => Promise<Response> {
  return assetHandler(() => TABLE)
}
