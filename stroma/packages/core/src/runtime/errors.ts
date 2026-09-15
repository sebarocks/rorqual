/** Códigos estables de los errores que lanza el runtime de Stroma. */
export const ErrorCode = {
  /** Se pidió un efecto sobre una fiber cuyo teardown ya terminó. */
  INACTIVE_FIBER: "cannot create effect on inactive fiber",
  /** Un setup devolvió un valor que no es un efecto válido. */
  INVALID_EFFECT: "invalid effect value",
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
