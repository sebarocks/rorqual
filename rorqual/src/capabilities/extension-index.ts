/**
 * Lectura tolerante del índice append-only de un perfil (M14.1, M16.2; D210).
 *
 * El índice es la declaración vigente: una línea `install` añade un artefacto y una `remove` lo
 * retira. Se lee de una sola forma porque lo consumen dos caminos que tienen que coincidir —el host
 * que monta la sesión y la tool que despliega—: si divergieran, la tool podría instalar algo que el
 * montaje rechaza, o contar de menos y saltarse el tope.
 *
 * Desde A2 la línea nombra la **raíz del árbol** (`hash`) y los dos ejes de D223 (`format` y
 * `link`). Una línea sin `hash` es **malformada**: es de la identidad anterior a A2 y el montaje no
 * la reinterpreta. Una línea inválida no se interpreta: se reporta y se salta. Un índice roto no
 * puede ocultar los artefactos válidos ni hacer que el montaje adivine.
 */
import type {
  ExtensionFormat,
  ExtensionIntent,
  ExtensionLink,
  ExtensionMount,
  ExtensionScope,
} from "../contracts.ts"
import { readId } from "./extension-source.ts"

/** Declaración vigente de un artefacto, sin el estado de fiber que solo el host conoce. */
export interface ExtensionIndexEntry {
  readonly id: string
  readonly purpose: string
  /** Raíz del árbol en el store global. */
  readonly hash: string
  /** Empaquetado de la entrada (D223). */
  readonly format: ExtensionFormat
  /** Modo de enlace (D223); solo `inline`. */
  readonly link: ExtensionLink
  readonly scope: ExtensionScope
  /**
   * Dónde corre la fiber (M19, D182; D208). Una línea sin `mount` es de antes de M19 y monta en
   * sesión; `mode` es el bucle del proceso.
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

/** Raíz del árbol: la misma forma de 16 hex que el hash del perfil y de la aprobación. */
const TREE_HASH = /^[0-9a-f]{16}$/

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
 * La línea tiene que nombrar la raíz del árbol, el empaquetado y el enlace: sin `hash` es de la
 * identidad anterior a A2 y no se adivina. `format` debe ser un valor que hoy se monte y `link` solo
 * puede ser `inline`; `tree`, `wasm` y `resolved` son líneas reservadas y se tratan como
 * malformadas, no como datos que el montaje tenga que interpretar.
 */
function readInstallRecord(value: Record<string, unknown>): ExtensionIndexEntry | undefined {
  try {
    const id = readId(value.id)
    const purpose = typeof value.purpose === "string" ? value.purpose : ""
    const hash = readHash(value.hash)
    const format = readFormat(value.format)
    const link = readLink(value.link)
    const intent = readIntent(value.intent)
    const declared = value.scope === undefined ? PROFILE_SCOPE : readScope(value.scope)
    const mount = readMountField(value.mount)
    const createdAt = value.createdAt
    if (declared !== PROFILE_SCOPE || mount === undefined) return undefined
    if (purpose.length === 0 || intent === undefined) return undefined
    if (hash === undefined || format === undefined || link === undefined) return undefined
    if (typeof createdAt !== "string") return undefined
    return { id, purpose, hash, format, link, scope: declared, mount, intent, createdAt }
  } catch {
    return undefined
  }
}

/** Raíz del árbol, o `undefined` si la línea no la nombra. */
function readHash(value: unknown): string | undefined {
  return typeof value === "string" && TREE_HASH.test(value) ? value : undefined
}

/** Empaquetado montable: `source` o `bundle`; el resto son valores reservados. */
function readFormat(value: unknown): ExtensionFormat | undefined {
  return value === "source" || value === "bundle" ? value : undefined
}

/** Modo de enlace: solo `inline` hasta la Etapa C. */
function readLink(value: unknown): ExtensionLink | undefined {
  return value === "inline" ? value : undefined
}

/**
 * Dónde corre la fiber: una línea sin `mount` es de antes de M19 y monta en sesión.
 *
 * Un valor desconocido se trata como línea malformada: adivinar el ámbito de montaje de un artefacto
 * sería justo la decisión que la aprobación tiene que ver.
 */
function readMountField(value: unknown): ExtensionMount | undefined {
  if (value === undefined) return "session"
  if (value === "session" || value === "profile" || value === "mode") return value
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
