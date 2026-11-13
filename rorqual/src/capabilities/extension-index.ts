/**
 * Lectura tolerante del índice append-only de un perfil (M14.1, M16.2).
 *
 * El índice es la declaración vigente: una línea `install` añade un artefacto y una `remove` lo
 * retira. Se lee de una sola forma porque lo consumen dos caminos que tienen que coincidir —el host
 * que monta la sesión y la tool que despliega—: si divergieran, la tool podría instalar algo que el
 * montaje rechaza, o contar de menos y saltarse el tope.
 *
 * Una línea inválida no se interpreta: se reporta y se salta. Un índice roto no puede ocultar los
 * artefactos válidos ni hacer que el montaje adivine.
 */
import type { ExtensionIntent, ExtensionMount, ExtensionScope } from "../contracts.ts"
import { isVersion, readId } from "./extension-source.ts"

/** Declaración vigente de un artefacto, sin el estado de fiber que solo el host conoce. */
export interface ExtensionIndexEntry {
  readonly id: string
  readonly purpose: string
  readonly version: string
  readonly scope: ExtensionScope
  /**
   * Dónde corre la fiber (M19, D182). Una línea sin `mount` es de antes de M19 y monta en sesión.
   */
  readonly mount: ExtensionMount
  readonly intent: ExtensionIntent
  readonly createdAt: string
}

/** Resultado de leer el índice: lo declarado hoy y lo que no se pudo interpretar. */
export interface ExtensionIndex {
  readonly entries: readonly ExtensionIndexEntry[]
  readonly errors: readonly string[]
}

/** Ámbito de los artefactos que declara el perfil (S1, M14.3). Es el único ámbito vivo (M16). */
export const PROFILE_SCOPE: ExtensionScope = "profile"

/**
 * Reconstruye el índice del perfil con tolerancia: una línea inválida se reporta y se salta.
 *
 * Un registro sin `scope` se lee como del perfil (compatibilidad con las líneas anteriores a
 * M14.1); una línea que declare otro ámbito —`session` está reservado (M16)— es malformada aquí.
 */
export function readExtensionIndex(text: string): ExtensionIndex {
  const records = new Map<string, ExtensionIndexEntry>()
  const errors: string[] = []
  const lines = text.split("\n")
  // El índice se escribe con salto final; si alguien quitó el último, su línea sigue siendo válida.
  if (text.endsWith("\n")) lines.pop()
  for (const [position, line] of lines.entries()) {
    if (line.trim().length === 0) continue
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      errors.push(`index line ${position + 1} is not valid JSON`)
      continue
    }
    if (!isRecord(value)) {
      errors.push(`index line ${position + 1} is not an object`)
      continue
    }
    if (value.type === "remove") {
      // Un remove malformado se salta; si borrara, una línea corrupta podría ocultar un artefacto
      // válido en el montaje.
      if (
        typeof value.id !== "string" || typeof value.createdAt !== "string" ||
        !isValidId(value.id)
      ) {
        errors.push(`index line ${position + 1} has a malformed remove record`)
        continue
      }
      records.delete(value.id)
      continue
    }
    if (value.type !== "install") {
      errors.push(`index line ${position + 1} has an unknown type`)
      continue
    }
    const record = readInstallRecord(value)
    if (record === undefined) {
      errors.push(`index line ${position + 1} has a malformed install record`)
      continue
    }
    records.set(record.id, record)
  }
  return { entries: [...records.values()], errors }
}

/** ¿El id tiene la forma que el store acepta, sin lanzar? */
function isValidId(value: string): boolean {
  try {
    readId(value)
    return true
  } catch {
    return false
  }
}

/**
 * Valida un registro `install` del índice sin confiar en el disco.
 *
 * Acepta las dos formas: la actual (`scope` + `intent`) y la anterior a M14.1 (`inject`/`provide` en
 * la raíz, sin ámbito). Un registro sin `scope` toma el ámbito del índice; una línea que declare otro
 * ámbito, o uno desconocido, se descarta como malformada.
 */
function readInstallRecord(value: Record<string, unknown>): ExtensionIndexEntry | undefined {
  try {
    const id = readId(value.id)
    const purpose = typeof value.purpose === "string" ? value.purpose : ""
    // La forma actual usa `intent`; solo un registro sin él es de la forma anterior a M14.1, donde
    // las listas vivían en la raíz. Un `intent` presente pero malformado no se reinterpreta.
    const intent = value.intent === undefined ? readLegacyIntent(value) : readIntent(value.intent)
    const version = value.version
    const declared = value.scope === undefined ? PROFILE_SCOPE : readScope(value.scope)
    const mount = readMountField(value.mount)
    const createdAt = value.createdAt
    if (declared !== PROFILE_SCOPE || mount === undefined) return undefined
    if (purpose.length === 0 || intent === undefined) return undefined
    if (!isVersion(version) || typeof createdAt !== "string") return undefined
    return { id, purpose, version, scope: declared, mount, intent, createdAt }
  } catch {
    return undefined
  }
}

/**
 * Dónde corre la fiber: una línea sin `mount` es de antes de M19 y monta en sesión.
 *
 * Un valor desconocido se trata como línea malformada: adivinar el ámbito de montaje de un artefacto
 * sería justo la decisión que la aprobación tiene que ver.
 */
function readMountField(value: unknown): ExtensionMount | undefined {
  if (value === undefined) return "session"
  if (value === "session" || value === "profile") return value
  return undefined
}

/** Declaración de la forma actual: un objeto con `inject` y `provide`. */
function readIntent(value: unknown): ExtensionIntent | undefined {
  if (!isRecord(value)) return undefined
  const inject = readStringList(value.inject)
  const provide = readStringList(value.provide)
  if (inject === undefined || provide === undefined) return undefined
  return { inject, provide }
}

/** Declaración de un registro anterior a M14.1: las listas viven en la raíz del registro. */
function readLegacyIntent(value: Record<string, unknown>): ExtensionIntent | undefined {
  const inject = readStringList(value.inject)
  const provide = readStringList(value.provide)
  if (inject === undefined || provide === undefined) return undefined
  return { inject, provide }
}

/** Ámbito declarado, o `undefined` si la línea no lo declara con una forma conocida. */
function readScope(value: unknown): ExtensionScope | undefined {
  return value === "session" || value === "profile" ? value : undefined
}

function readStringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return undefined
  return value as readonly string[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
