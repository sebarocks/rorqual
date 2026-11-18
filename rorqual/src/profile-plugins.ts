/**
 * Los `plugins` de una declaración de perfil (D212): validación y edición (A2.2).
 *
 * El esquema del perfil vive en el lanzador, pero la instalación de un artefacto ocurre en el
 * harness —la tool `install_extension` y el modo `profile`— y necesita editar `profile.json` sin
 * duplicar las reglas. Este módulo es la pieza compartida: lee y valida la lista de plugins y
 * escribe la declaración conservando el resto de las claves, que el lanzador vuelve a validar al
 * arrancar.
 *
 * La declaración es **dato inerte**: editarla no monta ni ejecuta nada. La escritura la hace el
 * store del perfil, que la escribe de forma atómica; aquí solo se produce el texto.
 */
import { HarnessError, HarnessErrorCode } from "./errors.ts"

/** Id de un plugin: el del componente, que admite `_` además de `-`. */
const PLUGIN_ID = /^[a-z][a-z0-9_-]{0,63}$/

/** Hash de contenido de un artefacto: 16 hex, el de la raíz del árbol. */
const CONTENT_HASH = /^[0-9a-f]{16}$/

/** Claves admitidas en una entrada de `plugins`. */
const PLUGIN_KEYS = new Set(["id", "hash", "disabled"])

/** Un plugin declarado por el perfil: qué es, qué hash lo fija y si está activo (D212). */
export interface ProfilePlugin {
  /** Identidad del nodo: el nombre registrado del incorporado o el id de un artefacto. */
  readonly id: string
  /**
   * Hash del árbol del artefacto.
   *
   * Ausente en el **nodo incorporado**: su identidad es el binario, y fijar un hash en el perfil lo
   * dejaría obsoleto en cada actualización del producto. Declarar uno pide un artefacto instalado.
   */
  readonly hash?: string
  /** Instalado y no activo: se conserva en el cierre y no se monta. */
  readonly disabled?: boolean
}

/**
 * Lee la lista de plugins de un perfil: no vacía, sin ids repetidos y con una sola entrada sin
 * `hash` —el incorporado—, que no puede estar deshabilitada.
 *
 * Lanza `HarnessError` de entrada inválida. El lanzador envuelve el error en su propio código; el
 * harness lo deja con el código estable para que la tool y el modo `profile` no dependan del
 * lanzador.
 */
export function readProfilePlugins(
  value: unknown,
  field = "profile",
): readonly ProfilePlugin[] {
  if (value === undefined) {
    throw invalid(`${field}: "plugins" is required`)
  }
  if (!Array.isArray(value)) {
    throw invalid(`${field}.plugins must be an array`)
  }
  if (value.length === 0) {
    throw invalid(`${field}.plugins must declare at least one plugin`)
  }
  const seen = new Set<string>()
  const plugins = value.map((entry, index) => {
    const where = `${field}.plugins[${index}]`
    const record = plainObject(entry, where)
    rejectUnknownKeys(record, PLUGIN_KEYS, where)
    const id = readKey(record.id, `${where}.id`)
    if (seen.has(id)) {
      throw invalid(`${field}.plugins declares "${id}" twice`)
    }
    seen.add(id)
    const hash = readHash(record.hash, `${where}.hash`)
    const disabled = readDisabled(record.disabled, `${where}.disabled`)
    return {
      id,
      ...(hash === undefined ? {} : { hash }),
      ...(disabled === undefined ? {} : { disabled }),
    }
  })
  builtinPluginId(plugins, field)
  return plugins
}

/**
 * El nodo incorporado: el único plugin sin `hash`.
 *
 * Es la regla que separa las dos clases de nodo sin duplicar el ámbito en el perfil (D212): un
 * artefacto siempre fija su hash, y el incorporado nunca, porque su identidad es el binario.
 */
export function builtinPluginId(
  plugins: readonly ProfilePlugin[],
  field = "profile",
): string {
  const builtin = plugins.filter((plugin) => plugin.hash === undefined)
  const declared = builtin.map((plugin) => plugin.id)
  if (declared.length === 0) {
    throw invalid(
      `${field} declares no builtin composition: exactly one plugin must omit "hash"`,
    )
  }
  if (declared.length > 1) {
    throw invalid(
      `${field} declares more than one builtin composition: ${declared.join(", ")}`,
    )
  }
  const only = builtin[0]!
  if (only.disabled === true) {
    throw invalid(`${field}: the builtin composition "${only.id}" cannot be disabled`)
  }
  return only.id
}

/**
 * Añade o reemplaza un plugin de artefacto en el texto de una declaración v2.
 *
 * Conserva el resto de la declaración (`mode`, `platform`, `capabilities`, `approval`) y la
 * formato legible con dos espacios. Un id que hoy es el incorporado no se puede reemplazar: dos
 * nodos con el mismo id serían dos fuentes de verdad para la composición.
 */
export function addProfilePlugin(declaration: string, plugin: ProfilePlugin): string {
  if (plugin.hash === undefined) {
    throw invalid(`the artifact "${plugin.id}" must declare its tree hash`)
  }
  return editDeclaration(declaration, (plugins) => {
    const existing = plugins.find((entry) => entry.id === plugin.id)
    if (existing !== undefined && existing.hash === undefined) {
      throw invalid(`the profile's builtin composition "${plugin.id}" cannot be replaced`)
    }
    const next = plugins.filter((entry) => entry.id !== plugin.id)
    next.push({ id: plugin.id, hash: plugin.hash })
    return next
  })
}

/** Retira un plugin de artefacto del texto de una declaración v2. */
export function removeProfilePlugin(declaration: string, id: string): string {
  return editDeclaration(declaration, (plugins) => {
    const existing = plugins.find((entry) => entry.id === id)
    if (existing === undefined) return plugins
    if (existing.hash === undefined) {
      throw invalid(`the profile's builtin composition "${id}" cannot be removed`)
    }
    return plugins.filter((entry) => entry.id !== id)
  })
}

/**
 * Aplica una edición a la declaración y devuelve el texto canónico.
 *
 * El resultado se valida con la misma lista que leerá el lanzador, así que una edición no puede
 * dejar un archivo que el siguiente arranque rechace por la forma de los plugins. Las demás claves
 * se conservan tal cual: el lanzador las valida al leer el perfil.
 */
function editDeclaration(
  declaration: string,
  edit: (plugins: readonly ProfilePlugin[]) => readonly ProfilePlugin[],
): string {
  let raw: unknown
  try {
    raw = JSON.parse(declaration)
  } catch (error) {
    throw invalid(
      `the profile declaration is not valid JSON: ${
        error instanceof Error ? error.message : error
      }`,
    )
  }
  const record = plainObject(raw, "profile declaration")
  if (record.v !== 2) {
    throw invalid(`the profile declaration must be v2, got ${String(record.v)}`)
  }
  const plugins = readProfilePlugins(record.plugins)
  const next = edit(plugins)
  readProfilePlugins(next)
  return `${JSON.stringify({ ...record, plugins: next }, null, 2)}\n`
}

function readKey(value: unknown, field: string): string {
  if (typeof value !== "string" || !PLUGIN_ID.test(value)) {
    throw invalid(`${field} must be a lowercase id (a-z, 0-9, _, -), got ${show(value)}`)
  }
  return value
}

function readHash(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || !CONTENT_HASH.test(value)) {
    throw invalid(
      `${field} must be a content hash (16 lowercase hex digits), got ${show(value)}`,
    )
  }
  return value
}

function readDisabled(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "boolean") throw invalid(`${field} must be a boolean`)
  return value
}

function plainObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid(`${field} must be a JSON object`)
  }
  return value as Record<string, unknown>
}

function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  field: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw invalid(`${field} does not accept "${key}"`)
  }
}

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, message)
}

function show(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
