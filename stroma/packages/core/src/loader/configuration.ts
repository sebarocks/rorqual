import { ErrorCode, StromaError } from "../runtime/errors.ts"
import { isObject } from "../runtime/utils.ts"

/**
 * Una entrada de la configuración declarativa: la unidad de reconciliación del loader.
 *
 * `id` es la identidad de reconciliación, no la identidad del componente: dos entradas con el
 * mismo `id` describen el mismo componente a lo largo del tiempo, y un cambio de `id` reconstruye
 * la entrada. `url` es el módulo del componente, `config` se entrega a `apply` y `disabled`
 * mantiene la entrada en la configuración sin activarla.
 *
 * `isolate` e `intercept` (el namespace lógico y la metadata de acceso del paper) no forman parte
 * de la superficie de la Fase 4: el runtime todavía no los implementa (Fase 8).
 */
export interface ComponentEntry {
  readonly id: string
  readonly url: string
  readonly config?: unknown
  readonly disabled?: boolean
}

/** Versión del formato de configuración. */
export const CONFIGURATION_VERSION = 1

/** Configuración declarativa versionada: la composición deseada que el loader reconcilia. */
export interface Configuration {
  readonly version: number
  readonly entries: readonly ComponentEntry[]
}

/**
 * Valida y normaliza una lista de entradas.
 *
 * La validación es estructural y ocurre antes de tocar el runtime: un `id` duplicado o una
 * entrada malformada falla sin haber importado ni activado nada. Los campos desconocidos se
 * conservan, para que una configuración escrita para una fase posterior sobreviva a un ciclo de
 * reconciliación aunque esta fase los ignore.
 */
export function normalizeEntries(input: readonly ComponentEntry[]): ComponentEntry[] {
  if (!Array.isArray(input)) {
    throw new StromaError(ErrorCode.INVALID_ENTRY, "entries must be an array")
  }
  const seen = new Set<string>()
  return input.map((entry) => {
    if (!isObject(entry)) {
      throw new StromaError(ErrorCode.INVALID_ENTRY, "an entry must be an object")
    }
    const { id, url, disabled } = entry as ComponentEntry
    if (typeof id !== "string" || id.length === 0) {
      throw new StromaError(ErrorCode.INVALID_ENTRY, "`id` must be a non-empty string")
    }
    if (seen.has(id)) throw new StromaError(ErrorCode.DUPLICATE_ENTRY, id)
    seen.add(id)
    if (typeof url !== "string" || url.length === 0) {
      throw new StromaError(
        ErrorCode.INVALID_ENTRY,
        `\`url\` of \`${id}\` must be a non-empty string`,
      )
    }
    if (disabled !== undefined && typeof disabled !== "boolean") {
      throw new StromaError(ErrorCode.INVALID_ENTRY, `\`disabled\` of \`${id}\` must be a boolean`)
    }
    return { ...entry, id, url, disabled }
  })
}

/** Parsea una configuración versionada. */
export function parseConfiguration(input: unknown): Configuration {
  if (!isObject(input)) {
    throw new StromaError(ErrorCode.INVALID_ENTRY, "configuration must be an object")
  }
  const { version, entries } = input as { version?: unknown; entries?: unknown }
  if (version !== CONFIGURATION_VERSION) {
    throw new StromaError(
      ErrorCode.INVALID_ENTRY,
      `unsupported configuration version: ${String(version)}`,
    )
  }
  return { version: CONFIGURATION_VERSION, entries: normalizeEntries(entries as ComponentEntry[]) }
}

/** Serializa una configuración al formato versionado. */
export function serializeConfiguration(configuration: Configuration): string {
  return JSON.stringify(
    { version: configuration.version, entries: configuration.entries },
    null,
    2,
  )
}
