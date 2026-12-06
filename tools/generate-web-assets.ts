/**
 * Genera el mapa de assets de los paquetes web (D312, W1).
 *
 *   deno task generate:web
 *
 * Los archivos del cliente son la fuente; este generador los lee y escribe
 * `web/basic/src/assets.generated.ts` y `web/a2ui/src/assets.generated.ts`. El mapa se commitea, se
 * excluye de `deno fmt` y `deno lint`, y tiene una prueba de paridad en `web/tests/assets.test.ts`
 * que falla si el archivo cambió sin regenerar.
 *
 * Además copia la porción compartida de `/lib/*` dentro de `web/a2ui/lib/`. La duplicación es deuda
 * hasta que exista `@rorqual/webui`; mientras dure, la copia tiene que ser idéntica y el arnés
 * comprueba la igualdad de cuerpos al componer las dos tablas.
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

const BASIC: readonly AssetSpec[] = [
  { route: "/", file: "index.html", contentType: HTML },
  { route: "/index.html", file: "index.html", contentType: HTML },
  { route: "/styles.css", file: "styles.css", contentType: CSS },
  { route: "/themes.css", file: "themes.css", contentType: CSS },
  { route: "/themes.js", file: "themes.js", contentType: JS },
  { route: "/theme.js", file: "theme.js", contentType: JS },
  { route: "/app.js", file: "app.js", contentType: JS },
  { route: "/lib/api.js", file: "lib/api.js", contentType: JS },
  { route: "/lib/approval.js", file: "lib/approval.js", contentType: JS },
  { route: "/lib/confirm.js", file: "lib/confirm.js", contentType: JS },
  { route: "/lib/execution-modes.js", file: "lib/execution-modes.js", contentType: JS },
  { route: "/lib/markdown.js", file: "lib/markdown.js", contentType: JS },
  { route: "/lib/model-catalog.js", file: "lib/model-catalog.js", contentType: JS },
  { route: "/lib/provider-settings.css", file: "lib/provider-settings.css", contentType: CSS },
  { route: "/lib/settings-tabs.js", file: "lib/settings-tabs.js", contentType: JS },
  { route: "/lib/settings-window.css", file: "lib/settings-window.css", contentType: CSS },
  { route: "/lib/run-state.js", file: "lib/run-state.js", contentType: JS },
  { route: "/lib/sse.js", file: "lib/sse.js", contentType: JS },
  { route: "/lib/streaming.js", file: "lib/streaming.js", contentType: JS },
  { route: "/lib/tool-result.js", file: "lib/tool-result.js", contentType: JS },
  { route: "/lib/transcript.js", file: "lib/transcript.js", contentType: JS },
  { route: "/lib/vendor/marked.esm.js", file: "lib/vendor/marked.esm.js", contentType: JS },
]

/**
 * Porción de `/lib/*` que el cliente A2UI importa.
 *
 * No es todo `web/basic/lib`: `confirm`, `tool-result` y `transcript` no se usan en su shell. La
 * copia se limita a lo que el cliente carga; el arnés comprueba que cada ruta compartida tiene el
 * mismo cuerpo en las dos tablas.
 */
const SHARED: readonly string[] = [
  "lib/api.js",
  "lib/approval.js",
  "lib/execution-modes.js",
  "lib/markdown.js",
  "lib/model-catalog.js",
  "lib/provider-settings.css",
  "lib/settings-tabs.js",
  "lib/settings-window.css",
  "lib/run-state.js",
  "lib/sse.js",
  "lib/streaming.js",
  "lib/vendor/marked.esm.js",
]

/**
 * Procedencia de la copia vendorizada: viaja con el paquete aunque no se sirva.
 *
 * El cliente A2UI no la usa, pero la licencia de `marked` y su procedencia tienen que acompañar al
 * archivo que se distribuye, igual que en `web/basic`.
 */
const COPY_ONLY: readonly string[] = [
  "lib/vendor/marked.LICENSE",
  "lib/vendor/README.md",
]

/**
 * Núcleo A2UI que el lanzador comparte con el cliente.
 *
 * El lanzador monta la composición de sesión `a2ui` y su tool, y necesita el mismo árbol, catálogo,
 * superficie y snapshot que el renderer. No puede importarlos desde `@rorqual/web-a2ui` porque el
 * CLI base no depende del addon; se copian a `launcher/src/a2ui/lib/` y una prueba de paridad
 * comprueba que siguen siendo idénticos. Es duplicación temporal, como la de `/lib/*`.
 */
const LAUNCHER_CORE: readonly string[] = [
  "lib/a2ui/binding.js",
  "lib/a2ui/catalog.js",
  "lib/a2ui/protocol.js",
  "lib/a2ui/surface.js",
  "lib/a2ui/snapshot.js",
  "lib/a2ui/tree.js",
]

function sharedSpec(file: string): AssetSpec {
  return { route: `/${file}`, file, contentType: typeOf(file) }
}

function typeOf(file: string): string {
  if (file.endsWith(".html")) return HTML
  if (file.endsWith(".css")) return CSS
  return JS
}

const A2UI: readonly AssetSpec[] = [
  { route: "/a2ui", file: "index.html", contentType: HTML },
  { route: "/a2ui/index.html", file: "index.html", contentType: HTML },
  { route: "/a2ui/styles.css", file: "styles.css", contentType: CSS },
  { route: "/a2ui/themes.css", file: "themes.css", contentType: CSS },
  { route: "/a2ui/app.js", file: "app.js", contentType: JS },
  { route: "/a2ui/fixture.js", file: "fixture.js", contentType: JS },
  { route: "/a2ui/lib/trajectory.js", file: "lib/trajectory.js", contentType: JS },
  { route: "/a2ui/lib/calls.js", file: "lib/calls.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/catalog.js", file: "lib/a2ui/catalog.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/binding.js", file: "lib/a2ui/binding.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/functions.js", file: "lib/a2ui/functions.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/tree.js", file: "lib/a2ui/tree.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/snapshot.js", file: "lib/a2ui/snapshot.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/protocol.js", file: "lib/a2ui/protocol.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/renderer.js", file: "lib/a2ui/renderer.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/surface.js", file: "lib/a2ui/surface.js", contentType: JS },
  ...SHARED.map(sharedSpec),
]

const ROOT = new URL("../", import.meta.url)

async function main(): Promise<void> {
  // La copia va primero: el mapa de A2UI lee los archivos del paquete, no los de basic.
  for (const file of [...SHARED, ...COPY_ONLY]) {
    await copy(`web/basic/${file}`, `web/a2ui/${file}`)
  }
  // El lanzador no puede importar el addon; recibe una copia del núcleo A2UI.
  for (const file of LAUNCHER_CORE) {
    await copy(`web/a2ui/${file}`, `launcher/src/a2ui/${file}`)
  }
  await generate("basic", BASIC)
  await generate("a2ui", A2UI)
}

async function copy(source: string, target: string): Promise<void> {
  const body = await Deno.readTextFile(new URL(source, ROOT))
  const url = new URL(target, ROOT)
  await Deno.mkdir(new URL("./", url), { recursive: true })
  await Deno.writeTextFile(url, body)
}

async function generate(directory: "basic" | "a2ui", specs: readonly AssetSpec[]): Promise<void> {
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
