/** Error del lanzador con código estable y código de salida. */
export type LauncherErrorCode =
  | "usage"
  | "unknown_mode"
  | "missing_port"
  | "unavailable"
  | "invalid_selection"
  | "invalid_profile"
  | "unknown_composition"
  | "platform_mismatch"
  | "invalid_plan"

/**
 * Falla del lanzador.
 *
 * `usage` y `unknown_mode` son errores de línea de comandos (código 2): el host imprime el mensaje,
 * la ayuda y no monta nada. `missing_port`, `invalid_plan` y `unavailable` son fallos de composición
 * (código 1): la línea de comandos era correcta y lo que no se puede resolver es el plan.
 */
export class LauncherError extends Error {
  readonly code: LauncherErrorCode
  readonly exitCode: number

  constructor(code: LauncherErrorCode, message: string) {
    super(message)
    this.name = "LauncherError"
    this.code = code
    this.exitCode = code === "usage" || code === "unknown_mode" || code === "invalid_selection" ||
        code === "invalid_profile" || code === "unknown_composition" ||
        code === "platform_mismatch"
      ? 2
      : 1
  }
}

/** Error de uso: la línea de comandos no se puede interpretar. */
export function usageError(message: string): LauncherError {
  return new LauncherError("usage", message)
}

/** Modo desconocido: nombra los modos que el registro sí declara. */
export function unknownModeError(mode: string, known: readonly string[]): LauncherError {
  const list = known.length === 0 ? "none" : known.join(", ")
  return new LauncherError("unknown_mode", `unknown mode "${mode}"; known modes: ${list}`)
}

/** Modo que necesita un puerto que este host no entrega. */
export function missingPortError(port: string, mode: string): LauncherError {
  return new LauncherError(
    "missing_port",
    `mode "${mode}" requires the "${port}" port; this host does not provide it`,
  )
}

/** Selección inválida o de una versión que el lanzador no entiende. */
export function invalidSelectionError(message: string): LauncherError {
  return new LauncherError("invalid_selection", message)
}

/** Declaración de perfil ilegible, incompleta o con una clave desconocida. */
export function invalidProfileError(message: string): LauncherError {
  return new LauncherError("invalid_profile", message)
}

/**
 * Una composición que el registro del arnés no declara.
 *
 * `default` fue el nombre de la composición base hasta M19, cuando pasó a `minimal`. Un perfil que
 * todavía la nombre falla cerrado —no se traduce en silencio—, pero el mensaje dice la reescritura
 * en vez de dejar que la persona adivine qué desapareció.
 */
export function unknownCompositionError(
  name: string,
  known: readonly string[],
): LauncherError {
  const list = known.length === 0 ? "none" : known.join(", ")
  const hint = name === "default" && known.includes("minimal")
    ? '; "default" is now "minimal": rewrite the profile'
    : ""
  return new LauncherError(
    "unknown_composition",
    `unknown composition "${name}"; known compositions: ${list}${hint}`,
  )
}

/**
 * El cierre no se puede resolver: una clave sin proveedor, un ciclo o un nodo declarado que no está
 * instalado (D209, D225). Es un error del plan y no del montaje: no se monta nada.
 */
export function planError(message: string): LauncherError {
  return new LauncherError("invalid_plan", message)
}

/** Un perfil declarado para otro host. */
export function platformMismatchError(
  profile: string,
  platform: string,
  host: string,
): LauncherError {
  return new LauncherError(
    "platform_mismatch",
    `profile "${profile}" is for platform "${platform}", not "${host}"`,
  )
}
