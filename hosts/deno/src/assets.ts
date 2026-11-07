/**
 * Assets del cliente web para el servidor de deno de `serve --ui` (M15.3).
 *
 * El cliente vive en otro origen y consume la API con la allowlist CORS de D74. Los assets se
 * importan como texto (`with { type: "text" }`), así que no hay bundler ni paso de generación y el
 * servidor no necesita `--allow-read`. El mapa es fijo: sin wildcard ni lectura por petición.
 */
import appJs from "../../../web/app.js" with { type: "text" }
import indexHtml from "../../../web/index.html" with { type: "text" }
import apiJs from "../../../web/lib/api.js" with { type: "text" }
import approvalJs from "../../../web/lib/approval.js" with { type: "text" }
import confirmJs from "../../../web/lib/confirm.js" with { type: "text" }
import runStateJs from "../../../web/lib/run-state.js" with { type: "text" }
import sseJs from "../../../web/lib/sse.js" with { type: "text" }
import transcriptJs from "../../../web/lib/transcript.js" with { type: "text" }
import stylesCss from "../../../web/styles.css" with { type: "text" }

const HTML = "text/html; charset=utf-8"
const CSS = "text/css; charset=utf-8"
const JS = "text/javascript; charset=utf-8"

interface Asset {
  readonly body: string
  readonly contentType: string
}

const ASSETS: ReadonlyMap<string, Asset> = new Map([
  ["/", { body: indexHtml, contentType: HTML }],
  ["/index.html", { body: indexHtml, contentType: HTML }],
  ["/styles.css", { body: stylesCss, contentType: CSS }],
  ["/app.js", { body: appJs, contentType: JS }],
  ["/lib/api.js", { body: apiJs, contentType: JS }],
  ["/lib/approval.js", { body: approvalJs, contentType: JS }],
  ["/lib/confirm.js", { body: confirmJs, contentType: JS }],
  ["/lib/sse.js", { body: sseJs, contentType: JS }],
  ["/lib/transcript.js", { body: transcriptJs, contentType: JS }],
  ["/lib/run-state.js", { body: runStateJs, contentType: JS }],
])

/** Handler puro de assets, sin socket. */
export function createAssetHandler(): (request: Request) => Response {
  return (request) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method not allowed", { status: 405, headers: baseHeaders("text/plain") })
    }
    const path = normalizePath(new URL(request.url).pathname)
    const asset = ASSETS.get(path)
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
