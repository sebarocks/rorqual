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
  { route: "/", file: "index.html", contentType: HTML },
  { route: "/index.html", file: "index.html", contentType: HTML },
  { route: "/styles.css", file: "styles.css", contentType: CSS },
  { route: "/app.js", file: "app.js", contentType: JS },
  { route: "/lib/api.js", file: "lib/api.js", contentType: JS },
  { route: "/lib/approval.js", file: "lib/approval.js", contentType: JS },
  { route: "/lib/confirm.js", file: "lib/confirm.js", contentType: JS },
  { route: "/lib/markdown.js", file: "lib/markdown.js", contentType: JS },
  { route: "/lib/model-catalog.js", file: "lib/model-catalog.js", contentType: JS },
  { route: "/lib/run-state.js", file: "lib/run-state.js", contentType: JS },
  { route: "/lib/sse.js", file: "lib/sse.js", contentType: JS },
  { route: "/lib/streaming.js", file: "lib/streaming.js", contentType: JS },
  { route: "/lib/tool-result.js", file: "lib/tool-result.js", contentType: JS },
  { route: "/lib/transcript.js", file: "lib/transcript.js", contentType: JS },
  // Tercero vendorizado (M22): solo se sirve. Su procedencia, versión y hash viven en
  // `web/lib/vendor/README.md`; no se edita ni se formatea.
  { route: "/lib/vendor/marked.esm.js", file: "lib/vendor/marked.esm.js", contentType: JS },
  // Cliente de la composición `a2ui` (D289): modo propio, en paralelo al modo `web`.
  // El modo `web` no lo usa; el handler normaliza `/a2ui/` a `/a2ui`.
  { route: "/a2ui", file: "a2ui/index.html", contentType: HTML },
  { route: "/a2ui/index.html", file: "a2ui/index.html", contentType: HTML },
  { route: "/a2ui/styles.css", file: "a2ui/styles.css", contentType: CSS },
  { route: "/a2ui/app.js", file: "a2ui/app.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/catalog.js", file: "a2ui/lib/a2ui/catalog.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/binding.js", file: "a2ui/lib/a2ui/binding.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/tree.js", file: "a2ui/lib/a2ui/tree.js", contentType: JS },
  { route: "/a2ui/lib/a2ui/protocol.js", file: "a2ui/lib/a2ui/protocol.js", contentType: JS },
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
