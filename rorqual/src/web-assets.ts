/**
 * Assets de los clientes web como dato, servidos por el arnés (D312).
 *
 * Un cliente web publicado es un paquete que exporta su tabla de assets: ruta pública, archivo de
 * procedencia, tipo de contenido y cuerpo. El paquete no monta nada por su cuenta; el arnés compone
 * las tablas de los addons instalados y sirve una sola. Así el host no lee `web/` del disco ni
 * depende estáticamente de un cliente, y `deno publish`/`npm pack` incluyen los assets dentro del
 * paquete que los declara.
 *
 * La composición falla cerrado: dos addons que declaran la misma ruta con cuerpos distintos son un
 * error de configuración, no una preferencia silenciosa. La duplicación de `/lib/*` entre los dos
 * clientes es deuda hasta que exista `@rorqual/webui`; mientras dure, la igualdad de cuerpos es la
 * comprobación que mantiene los dos clientes en el mismo protocolo.
 */

/** Un asset declarado por un paquete web: su ruta, su archivo, su tipo y su cuerpo. */
export interface WebAsset {
  /** Ruta pública, normalizada y con `/` inicial. */
  readonly route: string
  /** Archivo de procedencia dentro del paquete; sirve para diagnosticar, no para servir. */
  readonly file: string
  readonly contentType: string
  readonly body: string
}

/** La tabla de assets de un paquete, con el nombre que aparece en los mensajes de conflicto. */
export interface WebAssetSet {
  readonly name: string
  readonly assets: readonly WebAsset[]
}

/**
 * Compone las tablas de varios paquetes en una sola.
 *
 * - Una ruta declarada una vez se sirve tal cual.
 * - Una ruta declarada por dos paquetes con el mismo cuerpo se sirve una sola vez.
 * - Una ruta declarada por dos paquetes con cuerpos distintos falla cerrado: es una divergencia de
 *   versión o de copia, y elegir una en silencio serviría un cliente roto.
 * - Una ruta repetida dentro del mismo paquete también falla: es un error de generación.
 */
export function mergeWebAssets(sets: readonly WebAssetSet[]): readonly WebAsset[] {
  const merged = new Map<string, { readonly asset: WebAsset; readonly source: string }>()
  for (const set of sets) {
    const local = new Set<string>()
    for (const asset of set.assets) {
      assertAsset(asset, set.name)
      if (local.has(asset.route)) {
        throw new TypeError(
          `assets: "${set.name}" declares route "${asset.route}" more than once`,
        )
      }
      local.add(asset.route)
      const previous = merged.get(asset.route)
      if (previous === undefined) {
        merged.set(asset.route, { asset, source: set.name })
        continue
      }
      if (previous.asset.body !== asset.body) {
        throw new TypeError(
          `assets: "${previous.source}" and "${set.name}" declare route "${asset.route}" ` +
            "with different bodies; until @rorqual/webui exists, install the same version of both",
        )
      }
    }
  }
  return [...merged.values()].map((entry) => entry.asset)
}

/**
 * Handler puro de assets, sin socket.
 *
 * Solo `GET` y `HEAD`; una ruta desconocida es 404 con las mismas cabeceras, para que el fallback
 * del carrier decida si sirve el shell. La tabla se construye una vez y se comparte entre
 * peticiones; `.txt` no se sirve porque ningún cliente lo usa.
 */
export function createWebAssetHandler(
  assets: readonly WebAsset[],
): (request: Request) => Promise<Response> {
  const table = new Map<string, WebAsset>()
  for (const asset of assets) {
    assertAsset(asset, "assets")
    if (table.has(asset.route)) {
      throw new TypeError(`assets: route "${asset.route}" is declared more than once`)
    }
    table.set(asset.route, asset)
  }
  return (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return Promise.resolve(
        new Response("Method not allowed", {
          status: 405,
          headers: assetHeaders("text/plain; charset=utf-8"),
        }),
      )
    }
    const path = normalizePath(new URL(request.url).pathname)
    const asset = table.get(path)
    if (asset === undefined) {
      return Promise.resolve(
        new Response("Not found", {
          status: 404,
          headers: assetHeaders("text/plain; charset=utf-8"),
        }),
      )
    }
    return Promise.resolve(
      new Response(request.method === "HEAD" ? null : asset.body, {
        status: 200,
        headers: assetHeaders(asset.contentType),
      }),
    )
  }
}

function assertAsset(asset: WebAsset, source: string): void {
  if (typeof asset.route !== "string" || !asset.route.startsWith("/")) {
    throw new TypeError(`assets: "${source}" declares a route without a leading "/"`)
  }
  if (typeof asset.contentType !== "string" || asset.contentType.length === 0) {
    throw new TypeError(`assets: "${source}" declares route "${asset.route}" without a type`)
  }
  if (typeof asset.body !== "string") {
    throw new TypeError(`assets: "${source}" declares route "${asset.route}" without a body`)
  }
}

/**
 * Cabeceras de toda respuesta de assets.
 *
 * `no-store` y `nosniff` son de la entrega anterior; la CSP es la de D179: el cliente es de mismo
 * origen, así que `connect-src 'self'` y ningún destino externo.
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
