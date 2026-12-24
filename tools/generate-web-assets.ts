/**
 * Genera el mapa de assets de los paquetes web (D317, D318, W1).
 *
 *   deno task generate:web
 *
 * Los archivos del cliente son la fuente; este generador los lee y escribe
 * `web/ui/src/assets.generated.ts`, `web/basic/src/assets.generated.ts` y
 * `web/a2ui/src/assets.generated.ts`. Cada mapa se commitea, se excluye de `deno fmt` y
 * `deno lint`, y tiene una prueba de paridad en `web/tests/assets.test.ts` que falla si un archivo
 * cambió sin regenerar.
 *
 * Desde D318 la capa compartida `/lib/*` vive una sola vez en `web/ui/` (`@rorqual/webui`): ya no
 * se copia nada entre `web/basic` y `web/a2ui`.
 *
 * El paquete publica su mapa: así el host no lee `web/` del disco ni necesita imports de texto, y
 * `deno publish`/`npm pack` incluyen los cuerpos dentro del paquete que los declara.
 */

const HTML = "text/html; charset=utf-8"
const CSS = "text/css; charset=utf-8"
const JS = "text/javascript; charset=utf-8"

/** Una entrada del paquete: ruta pública, archivo relativo al paquete y tipo. */
interface AssetSpec {
  readonly route: string
  readonly file: string
  readonly contentType: string
}

/** Capa compartida `/lib/*` en `@rorqual/webui` (D318, D320, D330). */
const UI: readonly AssetSpec[] = [
  { route: "/lib/api.js", file: "lib/api.js", contentType: JS },
  { route: "/lib/approval.js", file: "lib/approval.js", contentType: JS },
  { route: "/lib/code-copy.js", file: "lib/code-copy.js", contentType: JS },
  { route: "/lib/execution-modes.js", file: "lib/execution-modes.js", contentType: JS },
  { route: "/lib/kit.css", file: "lib/kit.css", contentType: CSS },
  { route: "/lib/markdown.css", file: "lib/markdown.css", contentType: CSS },
  { route: "/lib/markdown.js", file: "lib/markdown.js", contentType: JS },
  { route: "/lib/model-catalog.js", file: "lib/model-catalog.js", contentType: JS },
  { route: "/lib/run-state.js", file: "lib/run-state.js", contentType: JS },
  { route: "/lib/session-stream.js", file: "lib/session-stream.js", contentType: JS },
  { route: "/lib/sse.js", file: "lib/sse.js", contentType: JS },
  { route: "/lib/streaming.js", file: "lib/streaming.js", contentType: JS },
  { route: "/lib/tabs.js", file: "lib/tabs.js", contentType: JS },
  { route: "/lib/theme.js", file: "lib/theme.js", contentType: JS },
  { route: "/lib/themes.css", file: "lib/themes.css", contentType: CSS },
  { route: "/lib/themes.js", file: "lib/themes.js", contentType: JS },
  { route: "/lib/tokens.css", file: "lib/tokens.css", contentType: CSS },
  { route: "/lib/vendor/marked.esm.js", file: "lib/vendor/marked.esm.js", contentType: JS },
]

/** Assets propios de `@rorqual/web-basic`; los compartidos viven en `@rorqual/webui`. */
const BASIC: readonly AssetSpec[] = [
  { route: "/", file: "index.html", contentType: HTML },
  { route: "/index.html", file: "index.html", contentType: HTML },
  { route: "/styles.css", file: "styles.css", contentType: CSS },
  { route: "/app.js", file: "app.js", contentType: JS },
  { route: "/lib/confirm.js", file: "lib/confirm.js", contentType: JS },
  { route: "/lib/provider-panel.js", file: "lib/provider-panel.js", contentType: JS },
  { route: "/lib/provider-settings.css", file: "lib/provider-settings.css", contentType: CSS },
  { route: "/lib/settings-window.css", file: "lib/settings-window.css", contentType: CSS },
  { route: "/lib/theme-settings.css", file: "lib/theme-settings.css", contentType: CSS },
  { route: "/lib/theme-settings.js", file: "lib/theme-settings.js", contentType: JS },
  { route: "/lib/tool-result.js", file: "lib/tool-result.js", contentType: JS },
  { route: "/lib/transcript.js", file: "lib/transcript.js", contentType: JS },
]

/**
 * Núcleo A2UI que el lanzador comparte con el cliente.
 *
 * El lanzador monta la composición de sesión `a2ui` y su tool, y necesita el mismo árbol, catálogo,
 * superficie y snapshot que el renderer. Se copian a `launcher/src/a2ui/lib/` y una prueba de
 * paridad comprueba que siguen siendo idénticos hasta que exista un paquete de protocolo compartido.
 */
const LAUNCHER_CORE: readonly string[] = [
  "lib/a2ui/binding.js",
  "lib/a2ui/catalog.js",
  "lib/a2ui/protocol.js",
  "lib/a2ui/surface.js",
  "lib/a2ui/snapshot.js",
  "lib/a2ui/tree.js",
]

/** Assets propios de `@rorqual/web-a2ui`; los compartidos viven en `@rorqual/webui`. */
const A2UI: readonly AssetSpec[] = [
  { route: "/a2ui", file: "index.html", contentType: HTML },
  { route: "/a2ui/index.html", file: "index.html", contentType: HTML },
  { route: "/a2ui/styles.css", file: "styles.css", contentType: CSS },
  { route: "/a2ui/app.js", file: "app.js", contentType: JS },
  { route: "/a2ui/fixture.js", file: "fixture.js", contentType: JS },
  { route: "/a2ui/lib/trajectory.js", file: "lib/trajectory.js", contentType: JS },
  { route: "/a2ui/lib/calls.js", file: "lib/calls.js", contentType: JS },
  { route: "/a2ui/lib/confirm.js", file: "lib/confirm.js", contentType: JS },
  { route: "/a2ui/lib/surfaces.js", file: "lib/surfaces.js", contentType: JS },
  { route: "/a2ui/lib/provider-panel.js", file: "lib/provider-panel.js", contentType: JS },
  { route: "/a2ui/lib/provider-settings.css", file: "lib/provider-settings.css", contentType: CSS },
  { route: "/a2ui/lib/settings-window.css", file: "lib/settings-window.css", contentType: CSS },
  { route: "/a2ui/lib/theme-settings.css", file: "lib/theme-settings.css", contentType: CSS },
  { route: "/a2ui/lib/theme-settings.js", file: "lib/theme-settings.js", contentType: JS },
  { route: "/a2ui/lib/web-search-panel.js", file: "lib/web-search-panel.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/catalog.js", file: "lib/a2ui/catalog.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/binding.js", file: "lib/a2ui/binding.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/functions.js", file: "lib/a2ui/functions.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/tree.js", file: "lib/a2ui/tree.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/snapshot.js", file: "lib/a2ui/snapshot.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/protocol.js", file: "lib/a2ui/protocol.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/renderer.js", file: "lib/a2ui/renderer.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/surface.js", file: "lib/a2ui/surface.js", contentType: JS },
]

const ROOT = new URL("../", import.meta.url)

async function main(): Promise<void> {
  // El lanzador recibe una copia del núcleo A2UI hasta que exista un paquete de protocolo.
  for (const file of LAUNCHER_CORE) {
    await copy(`web/a2ui/${file}`, `launcher/src/a2ui/${file}`)
  }
  await generate("ui", UI)
  await generate("basic", BASIC)
  await generate("a2ui", A2UI)
}

async function copy(source: string, target: string): Promise<void> {
  const body = await Deno.readTextFile(new URL(source, ROOT))
  const url = new URL(target, ROOT)
  await Deno.mkdir(new URL("./", url), { recursive: true })
  await Deno.writeTextFile(url, body)
}

async function generate(
  directory: "ui" | "basic" | "a2ui",
  specs: readonly AssetSpec[],
): Promise<void> {
  const entries: Array<AssetSpec & { readonly body: string }> = []
  for (const spec of specs) {
    const body = await Deno.readTextFile(new URL(`web/${directory}/${spec.file}`, ROOT))
    entries.push({ ...spec, body })
  }
  const lines = [
    "// Generado por tools/generate-web-assets.ts; no editar a mano.",
    "// Regenera con `deno task generate:web`.",
    "",
    "export const ASSETS = [",
  ]
  for (const entry of entries) {
    lines.push(
      "  {",
      `    route: ${JSON.stringify(entry.route)},`,
      `    file: ${JSON.stringify(entry.file)},`,
      `    contentType: ${JSON.stringify(entry.contentType)},`,
      `    body: ${JSON.stringify(entry.body)},`,
      "  },",
    )
  }
  lines.push("] as const", "")
  await Deno.writeTextFile(
    new URL(`web/${directory}/src/assets.generated.ts`, ROOT),
    lines.join("\n"),
  )
  console.log(`web/${directory}: ${entries.length} assets`)
}

await main()
