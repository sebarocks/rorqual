/** Códigos estables de los errores que lanza el runtime de Stroma. */
export const ErrorCode = {
  /** Se pidió un efecto sobre una fiber cuyo teardown ya terminó. */
  INACTIVE_FIBER: "cannot create effect on inactive fiber",
  /** Un setup devolvió un valor que no es un efecto válido. */
  INVALID_EFFECT: "invalid effect value",
  /** El componente no cumple el contrato (`inject`, `optional`, `provide`, `apply`). */
  INVALID_COMPONENT: "invalid component",
  /** Acceso mediado a una key que el componente no declara. */
  UNDECLARED_ACCESS: "cannot access undeclared key",
  /** Acceso mediado a una key declarada que todavía no está resuelta. */
  INACTIVE_ACCESS: "cannot access inactive dependency",
  /** `provide` sobre una key que el componente no declara en `provide`. */
  UNDECLARED_PROVIDE: "cannot provide a key not declared in `provide`",
  /** `set` sobre una key que esta fiber no publica. */
  UNPROVIDED_SET: "cannot set a key this fiber does not provide",
  /** Ya existe un proveedor para la key. */
  PROVIDER_CONFLICT: "key is already provided",
  /** Una entrada de la configuración declarativa no cumple el contrato. */
  INVALID_ENTRY: "invalid component entry",
  /** Dos entradas de la configuración comparten `id`. */
  DUPLICATE_ENTRY: "duplicate component entry id",
  /** El módulo de un componente no pudo importarse. */
  IMPORT_FAILED: "cannot import component module",
  /** El reemplazo de configuración fue vetado por `internal/update`. */
  UPDATE_VETOED: "configuration update was vetoed",
  /** Se operó sobre un loader ya retirado. */
  LOADER_DISPOSED: "loader is disposed",
  /** Una reconciliación no convergió a un estado quiescente. */
  RECONCILE_DIVERGED: "reconciliation did not converge",
} as const

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode]

/** Error del runtime. Expone un `code` estable para que los tests no dependan del mensaje. */
export class StromaError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, details?: string, options?: { cause?: unknown }) {
    super(details ? `${code}: ${details}` : code, options)
    this.name = "StromaError"
    this.code = code
  }
}
