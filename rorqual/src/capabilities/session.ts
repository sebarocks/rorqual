/**
 * Lectura compartida del config que el store entrega a cada componente de la composición (D88).
 *
 * Varias capacidades necesitan la sesión para autorizar una operación —`shell` (6.3), `web` (6.4) y
 * `fs` en su parte de escritura (M10)—: sin sesión no hay a quién pedir autorización, así que la
 * operación falla cerrada. Vivía duplicada en cada capacidad; aquí hay una sola definición para que
 * las tres interpreten igual un config ausente o mal formado.
 */
import type { SessionConfig } from "../sessions.ts"

/** Sesión del config de la composición; `undefined` si el componente se monta fuera de una sesión. */
export function sessionIdOf(config: unknown): string | undefined {
  const id = (config as SessionConfig | undefined)?.id
  return typeof id === "string" && id.length > 0 ? id : undefined
}
