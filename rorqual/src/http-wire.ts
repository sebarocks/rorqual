/**
 * Plugin de protocolo: el sobre de error y el JSON de la respuesta (modo-serve.md, §5.3; D179).
 *
 * No es un interceptor: es el renderizador que el carrier usa para todo veredicto y todo
 * error. Es obligatorio en toda composición (§7, regla 5), porque el formato de la respuesta
 * es contrato. El mapa código→estado y el sobre `{ error: { code, message } }` se conservan
 * de la implementación anterior; los paths y el JSON del contrato HTTP no cambian (§11).
 */
import type { Component } from "./contracts.ts"
import type { HttpHeaders, HttpWire } from "./contracts.ts"
import { HarnessError, type HarnessErrorCode } from "./errors.ts"

/** Códigos de transporte que no viven en `HarnessErrorCode`: los produce la superficie. */
export const TRANSPORT_ERROR_CODES = {
  UNAUTHORIZED: "unauthorized",
  RATE_LIMITED: "rate_limited",
  INTERNAL: "internal",
} as const

const STATUS_BY_CODE: Readonly<Record<string, number>> = {
  not_found: 404,
  conflict: 409,
  invalid_input: 400,
  payload_too_large: 413,
  request_timeout: 408,
  too_many_streams: 429,
  not_implemented: 501,
  // Errores de capacidad: ninguna ruta HTTP los produce hoy, pero el mapa es exhaustivo.
  outside_roots: 403,
  too_large: 413,
  permission_denied: 403,
  timeout: 504,
  unsupported_format: 400,
  unsupported_scope: 400,
  // Modelo o ruta que el despliegue no conoce: es una entrada inválida del alta, no un fallo
  // interno. Sin esta fila, `POST /sessions` con una ref desconocida respondía `500`.
  unknown_provider: 400,
  unknown_model: 400,
  dialect_unsupported: 400,
  // El techo de ejecución del despliegue es una política del host, no una entrada inválida.
  mode_exceeds_ceiling: 403,
  // Transporte de la superficie (antes en el runtime HTTP, D68).
  unauthorized: 401,
  rate_limited: 429,
  internal: 500,
}

/** Estado HTTP para un código estable; un código desconocido es un error interno. */
export function statusForCode(code: HarnessErrorCode | string): number {
  return STATUS_BY_CODE[code] ?? 500
}

function jsonResponse(status: number, body: unknown, headers?: HttpHeaders): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  })
}

function errorResponse(
  status: number,
  code: string,
  message: string,
  headers?: HttpHeaders,
): Response {
  return jsonResponse(status, { error: { code, message } }, headers)
}

/** El renderizador de la superficie: error y JSON con el sobre del contrato. */
export const httpWire: HttpWire = {
  error(code, message, status, headers) {
    return errorResponse(status ?? statusForCode(code), code, message, headers)
  },
  json(status, body, headers) {
    return jsonResponse(status, body, headers)
  },
}

/**
 * Plugin `http.wire`: publica el renderizador. Sin él el carrier queda `PENDING` y la
 * composición no arranca (§7, regla 5).
 */
export function jsonWireComponent(): Component {
  return {
    inject: [],
    provide: ["http.wire"],
    apply: async function* (ctx) {
      yield ctx.provide("http.wire", httpWire)
    },
  }
}

/**
 * Traduce un fallo del handler a la respuesta del contrato.
 *
 * Un `HarnessError` conserva su código y estado; cualquier otro fallo se registra en el
 * `logger` (si lo hay) y responde `internal` sin filtrar el detalle al cliente.
 */
export function failureResponse(
  error: unknown,
  logger?: (line: string) => void,
): Response {
  if (error instanceof HarnessError) {
    return httpWire.error(error.code, error.message)
  }
  logger?.(
    `http: ${error instanceof Error ? error.stack ?? error.message : String(error)}`,
  )
  return httpWire.error(TRANSPORT_ERROR_CODES.INTERNAL, "Internal error")
}
