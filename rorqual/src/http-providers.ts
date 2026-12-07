/** Rutas administrativas web. El handle de confianza permanece en el cierre del componente. */
import type { Component } from "@rorqual/stroma"
import type { HttpSurfaceRoute, HttpWire, ModelRef } from "./contracts.ts"
import { HarnessError } from "./errors.ts"
import { type ProviderRouteConfig, validateProviderConfig } from "./provider-config.ts"
import type { ProviderAdmin } from "./provider-admin.ts"

/** Resultado de una lectura de `ReadableStream`, tipado igual en Deno y Node. */
type StreamReadResult = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>["read"]>>

export interface ProviderRoutesOptions {
  readonly maxBodyBytes?: number
  readonly bodyTimeoutMs?: number
}

type Patch = import("./provider-admin.ts").ProviderRoutePatch

/**
 * Montar solo en superficies administrativas web y con identity/access en el carrier.
 * Los errores del administrador se reducen a código y mensaje fijo: ni un conector ni
 * un almacén de credenciales pueden reflejar secretos en la respuesta o el logger HTTP.
 */
export function providerRoutesComponent(
  admin: ProviderAdmin,
  options: ProviderRoutesOptions = {},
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
          // Los mensajes del dominio pueden incluir entrada o detalles de servicios externos.
          if (error instanceof HarnessError) {
            return wire.error(error.code, "Provider operation failed")
          }
          return wire.error("internal", "Provider operation failed")
        }
      }
      const ok = async (operation: () => Promise<unknown>) => {
        await operation()
        return { ok: true }
      }
      const routes: HttpSurfaceRoute[] = [
        {
          method: "GET",
          path: "/providers",
          access: "principal",
          handler: () => run(() => admin.list()),
        },
        {
          method: "GET",
          path: "/providers/detect",
          access: "principal",
          handler: () => run(async () => ({ detected: await admin.detect() })),
        },
        {
          method: "POST",
          path: "/providers",
          access: "principal",
          handler: async (request) => {
            const input = record(await body(request), ["route", "importEnv", "connect"])
            const route = readRoute(input.route)
            const importEnv = optionalEnv(input.importEnv)
            const connect = optionalBoolean(input.connect)
            return run(() => ok(() => admin.create(route, { importEnv, connect })), 201)
          },
        },
        {
          method: "PATCH",
          path: "/providers/:id",
          access: "principal",
          handler: async (request, { params }) => {
            const id = readId(params.id)
            const input = record(await body(request), ["patch", "connect"])
            const patch = readPatch(input.patch)
            const connect = optionalBoolean(input.connect)
            return run(() => ok(() => admin.update(id, patch, { connect })))
          },
        },
        {
          method: "DELETE",
          path: "/providers/:id",
          access: "principal",
          handler: (_request, { params }) => {
            const id = readId(params.id)
            return run(() => ok(() => admin.remove(id)))
          },
        },
        {
          method: "POST",
          path: "/providers/:id/connect",
          access: "principal",
          handler: (_request, { params }) => {
            const id = readId(params.id)
            return run(() => ok(() => admin.connect(id)))
          },
        },
        {
          method: "PUT",
          path: "/providers/default",
          access: "principal",
          handler: async (request) => {
            const input = record(await body(request), ["default"])
            if (!Object.hasOwn(input, "default")) invalid()
            const ref = input.default === null ? undefined : readRef(input.default)
            return run(() => ok(() => admin.setDefault(ref)))
          },
        },
        {
          method: "PUT",
          path: "/providers/:id/credential",
          access: "principal",
          handler: async (request, { params }) => {
            const id = readId(params.id)
            const input = record(await body(request), ["secret"])
            if (typeof input.secret !== "string" || !input.secret.trim()) invalid()
            const secret = input.secret as string
            return run(() => ok(() => admin.login(id, secret)))
          },
        },
        {
          method: "DELETE",
          path: "/providers/:id/credential",
          access: "principal",
          handler: (_request, { params }) => {
            const id = readId(params.id)
            return run(() => ok(() => admin.logout(id)))
          },
        },
        {
          method: "POST",
          path: "/onboarding/start",
          access: "principal",
          handler: () => run(() => admin.autoDetect()),
        },
        {
          method: "POST",
          path: "/onboarding/complete",
          access: "principal",
          handler: () => run(() => ok(() => admin.complete())),
        },
      ]
      for (const route of routes) yield ctx.http.register(route)
    },
  }
}

function invalid(): never {
  throw new HarnessError("invalid_input", "Invalid provider request")
}
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return invalid()
  const object = value as Record<string, unknown>
  if (Object.keys(object).some((key) => !keys.includes(key))) return invalid()
  return object
}
function readId(value: string): string {
  if (!/^[a-z][a-z0-9-]*$/.test(value)) return invalid()
  return value
}
function optionalBoolean(value: unknown): boolean | undefined {
  if (value !== undefined && typeof value !== "boolean") return invalid()
  return value as boolean | undefined
}
function optionalEnv(value: unknown): string | undefined {
  if (
    value !== undefined && (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value))
  ) return invalid()
  return value as string | undefined
}
function readRoute(value: unknown): ProviderRouteConfig {
  // Se usa el mismo validador estricto que el archivo persistente. Su mensaje puede
  // contener datos provistos por el cliente, por eso no se refleja al transporte.
  try {
    const checked = validateProviderConfig({ version: 1, routes: [value] })
    return checked.routes[0]!
  } catch {
    return invalid()
  }
}
function readPatch(value: unknown): Patch {
  const patch = record(value, [
    "template",
    "dialect",
    "baseUrl",
    "credential",
    "headers",
    "defaults",
  ])
  if (Object.keys(patch).length === 0 || patch.template === null) return invalid()
  // null borra overrides opcionales; se omite de la ruta sintética, pero el admin vuelve
  // a validar la ruta completa después de aplicar el patch.
  const checked = { ...patch }
  for (const field of ["dialect", "baseUrl", "credential", "headers", "defaults"] as const) {
    if (checked[field] === null) delete checked[field]
  }
  readRoute({ id: "validation", template: "openai", baseUrl: "http://localhost", ...checked })
  return patch as Patch
}
function readRef(value: unknown): ModelRef {
  const ref = record(value, ["provider", "model"])
  if (
    typeof ref.provider !== "string" || !/^[a-z][a-z0-9-]*$/.test(ref.provider) ||
    typeof ref.model !== "string" || !ref.model.trim() ||
    [...ref.model].some((character) =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127
    )
  ) return invalid()
  return { provider: ref.provider, model: ref.model }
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
