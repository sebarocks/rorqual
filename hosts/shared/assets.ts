/**
 * Catálogo único de assets del cliente web (M19).
 *
 * Los tres arneses sirven el mismo cliente y por eso comparten una sola lista: aquí viven las rutas,
 * sus tipos de contenido y la cabecera CSP. Cada host aporta los textos —Deno y Bun los importan con
 * `type: "text"`, Node los lee del disco— y la tabla se construye validando que no falte ningún
 * archivo ni sobre ninguno. Un asset declarado y no servido es un fallo de arranque, no un 404
 * silencioso en la página: el cliente se sirve sin bundler, así que un import olvidado solo se
 * descubre en el navegador.
 *
 * El cliente es de mismo origen (D179): la CSP no abre destinos externos y `connect-src` queda en
 * `'self'`. La API y el stream viven en este mismo carrier.
 */

/** Cuerpo de un asset y su tipo de contenido. */
export interface AssetRecord {
  readonly body: string
  readonly contentType: string
}

/** Una entrada del catálogo: la ruta pública, el archivo del cliente y su tipo. */
export interface AssetEntry {
  readonly route: string
  /** Archivo del cliente, relativo a `web/`. */
  readonly file: string
  readonly contentType: string
}

const HTML = "text/html; charset=utf-8"
const CSS = "text/css; charset=utf-8"
const JS = "text/javascript; charset=utf-8"

/**
 * Lista completa, en orden de servicio.
 *
 * Añadir un archivo al cliente es añadirlo aquí; los hosts que importan textos declaran ese archivo
 * y `assetTableFromTexts` falla si no coincide. `/` y `/index.html` son la misma entrada porque el
 * carrier sirve el shell en el asiento fallback.
 */
export const ASSET_ENTRIES: readonly AssetEntry[] = Object.freeze([
  // Cliente del modo `web-basic` (D290): los archivos viven en `web/basic/` y se sirven en `/`.
  { route: "/", file: "basic/index.html", contentType: HTML },
  { route: "/index.html", file: "basic/index.html", contentType: HTML },
  { route: "/styles.css", file: "basic/styles.css", contentType: CSS },
  // Tema v2 del sistema de diseño A2UI (D297): copias fieles del contrato servido y el boot que las
  // aplica antes del primer pintado. El contrato está en `dev-docs/a2ui/kit.md`.
  { route: "/themes.css", file: "basic/themes.css", contentType: CSS },
  { route: "/themes.js", file: "basic/themes.js", contentType: JS },
  { route: "/theme.js", file: "basic/theme.js", contentType: JS },
  { route: "/app.js", file: "basic/app.js", contentType: JS },
  { route: "/lib/api.js", file: "basic/lib/api.js", contentType: JS },
  { route: "/lib/approval.js", file: "basic/lib/approval.js", contentType: JS },
  { route: "/lib/confirm.js", file: "basic/lib/confirm.js", contentType: JS },
  // Presentación de los modos de ejecución: la comparten los dos clientes, porque los dos ofrecen
  // el mismo selector (D310).
  { route: "/lib/execution-modes.js", file: "basic/lib/execution-modes.js", contentType: JS },
  { route: "/lib/markdown.js", file: "basic/lib/markdown.js", contentType: JS },
  { route: "/lib/model-catalog.js", file: "basic/lib/model-catalog.js", contentType: JS },
  // Hoja del diálogo de proveedores que monta `lib/model-catalog.js`. La comparten los dos
  // clientes, así que se sirve en un solo sitio (D305).
  {
    route: "/lib/provider-settings.css",
    file: "basic/lib/provider-settings.css",
    contentType: CSS,
  },
  // Ventana de Ajustes y sus pestañas: las comparten los dos clientes (D305).
  { route: "/lib/settings-tabs.js", file: "basic/lib/settings-tabs.js", contentType: JS },
  { route: "/lib/settings-window.css", file: "basic/lib/settings-window.css", contentType: CSS },
  { route: "/lib/run-state.js", file: "basic/lib/run-state.js", contentType: JS },
  { route: "/lib/sse.js", file: "basic/lib/sse.js", contentType: JS },
  { route: "/lib/streaming.js", file: "basic/lib/streaming.js", contentType: JS },
  { route: "/lib/tool-result.js", file: "basic/lib/tool-result.js", contentType: JS },
  { route: "/lib/transcript.js", file: "basic/lib/transcript.js", contentType: JS },
  // Tercero vendorizado (M22): solo se sirve. Su procedencia, versión y hash viven en
  // `web/basic/lib/vendor/README.md`; no se edita ni se formatea.
  { route: "/lib/vendor/marked.esm.js", file: "basic/lib/vendor/marked.esm.js", contentType: JS },
  // Cliente del modo `web-a2ui` (D290), en paralelo a `web-basic`.
  // El modo `web-basic` no lo usa; el handler normaliza `/a2ui/` a `/a2ui`.
  { route: "/a2ui", file: "a2ui/index.html", contentType: HTML },
  { route: "/a2ui/index.html", file: "a2ui/index.html", contentType: HTML },
  { route: "/a2ui/styles.css", file: "a2ui/styles.css", contentType: CSS },
  { route: "/a2ui/themes.css", file: "a2ui/themes.css", contentType: CSS },
  { route: "/a2ui/app.js", file: "a2ui/app.js", contentType: JS },
  { route: "/a2ui/fixture.js", file: "a2ui/fixture.js", contentType: JS },
  // Trayectoria del shell: se deriva del log y la comparten el cliente y su suite.
  { route: "/a2ui/lib/trajectory.js", file: "a2ui/lib/trajectory.js", contentType: JS },
  // Resumen de una llamada de tool para su tarjeta en el chat; también lo prueba la suite.
  { route: "/a2ui/lib/calls.js", file: "a2ui/lib/calls.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/catalog.js", file: "a2ui/lib/a2ui/catalog.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/binding.js", file: "a2ui/lib/a2ui/binding.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/functions.js", file: "a2ui/lib/a2ui/functions.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/tree.js", file: "a2ui/lib/a2ui/tree.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/snapshot.js", file: "a2ui/lib/a2ui/snapshot.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/protocol.js", file: "a2ui/lib/a2ui/protocol.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/renderer.js", file: "a2ui/lib/a2ui/renderer.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/surface.js", file: "a2ui/lib/a2ui/surface.js", contentType: JS },
])

/** Tabla lista para servir: ruta pública → cuerpo y tipo. */
export type AssetTable = ReadonlyMap<string, AssetRecord>

/** Archivos distintos del catálogo, para un lector que carga por archivo. */
export function assetFiles(): readonly string[] {
  return [...new Set(ASSET_ENTRIES.map((entry) => entry.file))]
}

/**
 * Construye la tabla desde los textos que el host ya tiene en memoria.
 *
 * Falla cerrado en las dos direcciones: un archivo del catálogo sin texto —un import olvidado— y un
 * texto que el catálogo no declara —un archivo que no se sirve—. Es lo que evita que el cliente se
 * rompa en el navegador por un módulo que nadie declaró.
 */
export function assetTableFromTexts(texts: Readonly<Record<string, string>>): AssetTable {
  const declared = new Set(assetFiles())
  for (const file of declared) {
    const body = texts[file]
    if (typeof body !== "string") {
      throw new TypeError(`assets: the host serves no text for "${file}"`)
    }
  }
  for (const file of Object.keys(texts)) {
    if (!declared.has(file)) {
      throw new TypeError(`assets: "${file}" is not declared in ASSET_ENTRIES`)
    }
  }
  return new Map(
    ASSET_ENTRIES.map((entry) => [
      entry.route,
      { body: texts[entry.file], contentType: entry.contentType },
    ]),
  )
}

/** Construye la tabla leyendo cada archivo del catálogo una vez. */
export async function assetTableFromReader(
  read: (file: string) => Promise<string>,
): Promise<AssetTable> {
  const files = assetFiles()
  const texts: Record<string, string> = {}
  for (const file of files) texts[file] = await read(file)
  return assetTableFromTexts(texts)
}

/**
 * Handler puro de assets, sin socket.
 *
 * Solo `GET` y `HEAD`; una ruta desconocida es 404 con las mismas cabeceras, para que el fallback del
 * carrier pueda decidir si sirve el shell. `load` se llama por petición: Node lo memoiza y Deno/Bun
 * devuelven la tabla ya construida.
 */
export function assetHandler(
  load: () => AssetTable | Promise<AssetTable>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", {
        status: 405,
        headers: assetHeaders("text/plain; charset=utf-8"),
      })
    }
    const path = normalizePath(new URL(request.url).pathname)
    const asset = (await load()).get(path)
    if (asset === undefined) {
      return new Response("Not found", {
        status: 404,
        headers: assetHeaders("text/plain; charset=utf-8"),
      })
    }
    return new Response(request.method === "HEAD" ? null : asset.body, {
      status: 200,
      headers: assetHeaders(asset.contentType),
    })
  }
}

/**
 * Cabeceras de toda respuesta de assets.
 *
 * `no-store` y `nosniff` son de la entrega anterior; la CSP cambia: el cliente ya es de mismo origen,
 * así que no hay `connect-src *` que abrir. Sin destinos externos, un script que acabara en la página
 * no tiene a dónde mandar la sesión.
 */
function assetHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy":
      "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  }
}

function normalizePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/"
  const collapsed = pathname.replace(/\/{2,}/g, "/")
  return collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed
}
