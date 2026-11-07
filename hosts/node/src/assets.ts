/**
 * Assets del cliente web para el servidor de Node de `serve --ui` (M15.3).
 *
 * Node no importa un `.js` como texto: el mapa se construye leyendo los archivos una vez, en la
 * primera petición, y se cachea. El conjunto de rutas es fijo —sin wildcard ni lectura por
 * petición—, así que un `..` no puede escapar de `web/`.
 */
import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const HTML = "text/html; charset=utf-8"
const CSS = "text/css; charset=utf-8"
const JS = "text/javascript; charset=utf-8"

interface Asset {
  readonly body: string
  readonly contentType: string
}

type AssetFile = readonly [route: string, file: string, contentType: string]

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../web")

const FILES: readonly AssetFile[] = [
  ["/", "index.html", HTML],
  ["/index.html", "index.html", HTML],
  ["/styles.css", "styles.css", CSS],
  ["/app.js", "app.js", JS],
  ["/lib/api.js", "lib/api.js", JS],
  ["/lib/approval.js", "lib/approval.js", JS],
  ["/lib/confirm.js", "lib/confirm.js", JS],
  ["/lib/sse.js", "lib/sse.js", JS],
  ["/lib/transcript.js", "lib/transcript.js", JS],
  ["/lib/run-state.js", "lib/run-state.js", JS],
]

let cache: Promise<ReadonlyMap<string, Asset>> | undefined

function assets(): Promise<ReadonlyMap<string, Asset>> {
  cache ??= Promise.all(FILES.map(async ([route, file, contentType]) => {
    const body = await readFile(join(ROOT, file), "utf8")
    return [route, { body, contentType }] as const
  })).then((entries) => new Map(entries))
  return cache
}

/** Handler puro de assets, sin socket; lee `web/` en la primera petición. */
export function createAssetHandler(): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: baseHeaders("text/plain") })
    }
    const path = normalizePath(new URL(request.url).pathname)
    const asset = (await assets()).get(path)
    if (!asset) {
      return new Response("Not found", { status: 404, headers: baseHeaders("text/plain") })
    }
    return new Response(request.method === "HEAD" ? null : asset.body, {
      status: 200,
      headers: baseHeaders(asset.contentType),
    })
  }
}

function baseHeaders(contentType: string): Record<string, string> {
  return {
    "content-type": contentType,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    // El cliente habla con la API en otro origen y la base es configurable en la página:
    // `connect-src *` permite ese destino arbitrario sin abrir nada más.
    "content-security-policy": "default-src 'self'; connect-src *",
  }
}

function normalizePath(pathname: string): string {
  if (!pathname || pathname === "/") return "/"
  const collapsed = pathname.replace(/\/{2,}/g, "/")
  return collapsed.endsWith("/") ? collapsed.slice(0, -1) : collapsed
}
