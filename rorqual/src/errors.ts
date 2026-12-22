/**
 * Errores de dominio del harness.
 *
 * Expone un `code` estable para que el transporte HTTP pueda mapear a un status sin depender del
 * mensaje, y para que los tests no se acoplen a la redacción. Los códigos de transporte de la
 * superficie (`rate_limited`, `internal`) no viven aquí: los produce `http-wire.ts`.
 */
export const HarnessErrorCode = {
  /** La sesión (o el recurso) no existe. */
  NOT_FOUND: "not_found",
  /** La ruta pedida queda fuera de los roots declarados por una capacidad. */
  OUTSIDE_ROOTS: "outside_roots",
  /** El recurso supera el límite de tamaño configurado. */
  TOO_LARGE: "too_large",
  /** El sistema operativo —o la política de una capacidad— negó el acceso al recurso. */
  PERMISSION_DENIED: "permission_denied",
  /** La operación choca con el estado actual: sesión en ejecución, con lectores o en borrado. */
  CONFLICT: "conflict",
  /** La petición no cumple el contrato (cuerpo ausente, JSON inválido, campo mal tipado). */
  INVALID_INPUT: "invalid_input",
  /** El cuerpo supera el límite configurado. */
  PAYLOAD_TOO_LARGE: "payload_too_large",
  /** El cuerpo no llegó completo dentro del plazo configurado. */
  REQUEST_TIMEOUT: "request_timeout",
  /**
   * Una operación mediada no terminó dentro del plazo configurado.
   *
   * Es el plazo de la propia capacidad —un proceso externo que se mata al vencer (6.3)—, distinto
   * del `request_timeout` del transporte, que habla del cuerpo de una petición HTTP.
   */
  TIMEOUT: "timeout",
  /** El cliente ya tiene abiertos demasiados streams simultáneos. */
  TOO_MANY_STREAMS: "too_many_streams",
  /** La capacidad existe en el contrato pero todavía no tiene implementación. */
  NOT_IMPLEMENTED: "not_implemented",
  /**
   * El manifiesto de un artefacto pide un formato que esta fase no ejecuta.
   *
   * `tree` y `wasm` están reservados (D210, D223; `wasm` es P28) y `package` **no** es un formato:
   * el modo resuelto se declara con `link: "resolved"`. El esquema los nombra para que el mensaje
   * diga qué falta, no para fingir que se soportan.
   */
  UNSUPPORTED_FORMAT: "unsupported_format",
  /** El manifiesto pide un modo de enlace reservado; hoy solo existe `inline` (D223). */
  UNSUPPORTED_LINK: "unsupported_link",
  /** El manifiesto pide un ámbito retirado o reservado; hoy solo vive `profile` (D156). */
  UNSUPPORTED_SCOPE: "unsupported_scope",
  /** La credencial falta o no corresponde (401, veredicto de `http.identity`). */
  UNAUTHORIZED: "unauthorized",
  /** La cuota por credencial se agotó (429, veredicto de `http.limits`). */
  RATE_LIMITED: "rate_limited",
  /** Ningún dialecto registrado sabe hablar la ruta pedida (M0a). */
  DIALECT_UNSUPPORTED: "dialect_unsupported",
  /** Ya hay una ruta registrada con ese id; un duplicado falla, no gana el último (M0a). */
  DUPLICATE_ROUTE: "duplicate_route",
  /** Ninguna ruta registrada atiende ese `ModelRef.provider` (M0a). */
  UNKNOWN_PROVIDER: "unknown_provider",
  /** La ruta no ofrece ese modelo: el catálogo no lo tiene y no se adivina (M0a). */
  UNKNOWN_MODEL: "unknown_model",
  /** La ruta declara una credencial y ninguna de sus fuentes la tiene (M0c, D278). */
  MISSING_CREDENTIAL: "missing_credential",
  /** El modo pedido supera el techo de ejecución del despliegue (D324). */
  MODE_EXCEEDS_CEILING: "mode_exceeds_ceiling",
} as const

export type HarnessErrorCode = (typeof HarnessErrorCode)[keyof typeof HarnessErrorCode]

/** Error del harness con código estable. El mensaje conserva el detalle legible. */
export class HarnessError extends Error {
  readonly code: HarnessErrorCode

  constructor(code: HarnessErrorCode, details?: string, options?: { cause?: unknown }) {
    super(details ?? code, options)
    this.name = "HarnessError"
    this.code = code
  }
}
