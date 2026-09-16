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
} as const

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode]

/** Error del runtime. Expone un `code` estable para que los tests no dependan del mensaje. */
export class StromaError extends Error {
  readonly code: ErrorCode

  constructor(code: ErrorCode, details?: string) {
    super(details ? `${code}: ${details}` : code)
    this.name = "StromaError"
    this.code = code
  }
}
