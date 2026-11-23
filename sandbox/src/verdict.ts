/**
 * Piezas comunes de veredicto de los backends (interno del paquete).
 *
 * Vive fuera de cada backend para que un veredicto «no disponible» tenga una sola forma: el probe
 * y las plataformas sin backend no deben inventar su propio objeto, y un backend nuevo (Seatbelt)
 * no replica la validación.
 */
import type { ContainmentEnforcement, ExecutionMode, SandboxVerdict } from "@rorqual/harness"

/** Tope del motivo que acompaña a un veredicto fallido, en caracteres. */
export const REASON_LIMIT = 300

/** Grados de un backend que el probe declaró inaplicable: ningún modo se monta. */
export const UNAVAILABLE_ENFORCEMENT: Readonly<Record<ExecutionMode, ContainmentEnforcement>> =
  Object.freeze({
    "read-only": "none",
    "workspace-write": "none",
    full: "none",
  })

/** Veredicto «no disponible»: ningún modo se monta y el motivo viaja al host. */
export function unavailableVerdict(backend: string, reason: string): SandboxVerdict {
  const detail = reason.length > REASON_LIMIT ? `${reason.slice(0, REASON_LIMIT)}…` : reason
  return Object.freeze({
    available: false,
    backend,
    enforcement: UNAVAILABLE_ENFORCEMENT,
    reason: detail,
  })
}

/**
 * Valida el veredicto que el host entrega al backend.
 *
 * Un veredicto de otro backend es un error de composición, no un modo no disponible: se comprueba en
 * el sitio donde se declara (D88). Las claves de `enforcement` no se validan una a una porque
 * `enforcement(mode)` vuelve a comprobarlas y un grado inválido degrada a «no aplicable».
 */
export function readBackendVerdict(value: unknown, backend: string): SandboxVerdict {
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`${backend} requires a probe verdict`)
  }
  const verdict = value as SandboxVerdict
  if (verdict.backend !== backend) {
    throw new TypeError(`${backend} requires a "${backend}" verdict`)
  }
  if (typeof verdict.available !== "boolean") {
    throw new TypeError(`a ${backend} verdict requires an available flag`)
  }
  if (typeof verdict.enforcement !== "object" || verdict.enforcement === null) {
    throw new TypeError(`a ${backend} verdict requires the enforcement of each mode`)
  }
  return verdict
}
