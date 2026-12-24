/**
 * Rutas administrativas HTTP de búsqueda web (D329).
 *
 * Montar solo en superficies administrativas web con identity/access en el carrier. El handle
 * `WebSearchAdmin` permanece en el cierre del componente (nunca en el árbol de Stroma), y los
 * errores se reducen a código estable y mensaje fijo para impedir fugas de secretos o cuerpos
 * crudos de terceros por HTTP.
 */
import type { Component, HttpSurfaceRoute, HttpWire } from "./contracts.ts"
import { HarnessError } from "./errors.ts"
import type { WebSearchBackendId } from "./capabilities/web-search-backends.ts"
import type { WebSearchAdmin, WebSearchModePreference } from "./web-search-admin.ts"

/** Resultado de una lectura de `ReadableStream`, tipado igual en Deno y Node. */
type StreamReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>

export interface WebSearchRoutesOptions {
  readonly maxBodyBytes?: number
  readonly bodyTimeoutMs?: number
}

const VALID_MODES: ReadonlySet<string> = new Set([
  "auto",
  "brave",
  "tavily",
  "searxng",
  "provider",
  "none",
])

const VALID_BACKENDS: ReadonlySet<string> = new Set(["brave", "tavily", "searxng"])

export function webSearchRoutesComponent(
  admin: WebSearchAdmin,
  options: WebSearchRoutesOptions = {},
): Component {
  const maxBytes = options.maxBodyBytes ?? 64 * 1024
  const timeoutMs = options.bodyTimeoutMs ?? 30_000
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError("maxBodyBytes must be a positive integer")
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) {
    throw new RangeError("bodyTimeoutMs must be a positive integer")
  }
  return {
    inject: ["http", "http.wire"],
    provide: [],
    apply: async function* (ctx) {
      const wire = ctx.get("http.wire") as HttpWire
      const body = (request: Request) => readBody(request, maxBytes, timeoutMs)
      const run = async (operation: () => Promise<unknown>, status = 200): Promise<Response> => {
        try {
          return wire.json(status, await operation(), { "cache-control": "no-store" })
        } catch (error) {
          if (error instanceof HarnessError) {
            return wire.error(error.code, "Web search operation failed")
          }
          return wire.error("internal", "Web search operation failed")
        }
      }
      const routes: HttpSurfaceRoute[] = [
        {
          method: "GET",
          path: "/web-search",
          access: "principal",
          handler: () => run(() => admin.status()),
        },
        {
          method: "PUT",
          path: "/web-search",
          access: "principal",
          handler: async (request) => {
            const input = record(await body(request), ["mode", "providerFallback"])
            const mode = readMode(input.mode)
            const providerFallback = optionalBoolean(input.providerFallback)
            return run(() =>
              admin.update({
                mode,
                ...(providerFallback === undefined ? {} : { providerFallback }),
              })
            )
          },
        },
        {
          method: "DELETE",
          path: "/web-search",
          access: "principal",
          handler: () => run(() => admin.reset()),
        },
        {
          method: "PUT",
          path: "/web-search/backends/:id/credential",
          access: "principal",
          handler: async (request, { params }) => {
            const id = readBackendId(params.id)
            const input = record(await body(request), ["value"])
            if (typeof input.value !== "string" || !input.value.trim()) invalid()
            const value = input.value as string
            return run(() => admin.saveCredential(id, value))
          },
        },
        {
          method: "DELETE",
          path: "/web-search/backends/:id/credential",
          access: "principal",
          handler: (_request, { params }) => {
            const id = readBackendId(params.id)
            return run(() => admin.removeCredential(id))
          },
        },
        {
          method: "POST",
          path: "/web-search/backends/:id/test",
          access: "principal",
          handler: (request, { params }) => {
            const id = readBackendId(params.id)
            return run(() => admin.testBackend(id, request.signal))
          },
        },
      ]
      for (const route of routes) yield ctx.http.register(route)
    },
  }
}

function invalid(): never {
  throw new HarnessError("invalid_input", "Invalid web search request")
}

function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return invalid()
  const object = value as Record<string, unknown>
  if (Object.keys(object).some((key) => !keys.includes(key))) return invalid()
  return object
}

function readMode(value: unknown): WebSearchModePreference {
  if (typeof value !== "string" || !VALID_MODES.has(value)) return invalid()
  return value as WebSearchModePreference
}

function readBackendId(value: string): WebSearchBackendId {
  if (!VALID_BACKENDS.has(value)) return invalid()
  return value as WebSearchBackendId
}

function optionalBoolean(value: unknown): boolean | undefined {
  if (value !== undefined && typeof value !== "boolean") return invalid()
  return value as boolean | undefined
}

async function readBody(request: Request, maxBytes: number, timeoutMs: number): Promise<unknown> {
  const declared = request.headers.get("content-length")
  if (declared !== null && Number(declared) > maxBytes) {
    throw new HarnessError("payload_too_large", "Request body too large")
  }
  const type = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase()
  if (type !== "application/json") return invalid()
  if (!request.body) return invalid()
  const reader = request.body.getReader()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let size = 0
  let text = ""
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => undefined)
  }, timeoutMs)
  try {
    while (true) {
      let chunk: StreamReadResult
      try {
        chunk = await reader.read()
      } catch {
        if (timedOut) throw new HarnessError("request_timeout", "Request body timed out")
        return invalid()
      }
      const { value, done } = chunk
      if (timedOut) throw new HarnessError("request_timeout", "Request body timed out")
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        void reader.cancel().catch(() => undefined)
        throw new HarnessError("payload_too_large", "Request body too large")
      }
      try {
        text += decoder.decode(value, { stream: true })
      } catch {
        return invalid()
      }
    }
    try {
      return JSON.parse(text + decoder.decode())
    } catch {
      return invalid()
    }
  } finally {
    clearTimeout(timer)
    reader.releaseLock()
  }
}
