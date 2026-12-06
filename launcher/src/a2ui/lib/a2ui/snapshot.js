/**
 * Snapshot congelado de una superficie: validación, recomposición y presupuestos de bytes.
 *
 * Vive fuera de `tree.js` porque reutiliza `validateComponents` y `validateSurface` de
 * `protocol.js`, y `protocol.js` ya importa `walk` de `tree.js`: meterlo en el árbol crearía un
 * ciclo entre los dos módulos. El snapshot es del producto (congelado del corte 5), no del
 * protocolo, así que este módulo es su sitio.
 *
 * Lo comparten el cliente y el host: el cliente captura el snapshot, el host lo valida antes de
 * escribirlo en el transcript y `read_ui` lo lee después.
 */

import { isPlainObject } from "./binding.js"
import { validateComponents, validateSurface } from "./protocol.js"
import { indexById } from "./tree.js"

/** Claves de un snapshot congelado; cualquiera otra es de un snapshot inventado. */
const SNAPSHOT_KEYS = new Set(["surfaceId", "catalogId", "tree", "dataModel", "frozenBy"])
const FROZEN_BY_KEYS = new Set(["via", "name", "componentId"])

/** Presupuesto de un snapshot: el mismo contrato de límites por superficie del store. */
const SNAPSHOT_LIMITS = Object.freeze({ maxNodes: 200, maxDepth: 12 })

/** Tope de bytes de un snapshot persistido; lo comprueban cliente, host y arnés. */
export const MAX_SNAPSHOT_BYTES = 64 * 1024

/**
 * Tope del cuerpo de una acción, que transporta el snapshot dentro de su sobre JSON.
 *
 * Es mayor que el del snapshot para que el sobre y los escapes de JSON no conviertan un snapshot
 * legal en un cuerpo rechazado. El cliente mide el cuerpo completo con este número antes de
 * mandarlo; la ruta del host corta el cuerpo con el mismo.
 */
export const MAX_ACTION_BYTES = 96 * 1024

/**
 * Convierte el snapshot de una superficie congelada en una superficie que el store puede aplicar.
 *
 * El snapshot es lo que la persona vio al enviar una acción, y el corte 5 lo persiste para que el
 * cliente lo pinte tras recargar y el host lo lea con `@ui:`. Por eso se valida aquí, en el núcleo
 * puro que comparten los dos lados, y con el **mismo validador del store**: un snapshot inválido
 * —un tipo fuera del catálogo, una prop no declarada, una acción inventada, un grafo roto o un
 * catálogo que no es el vigente— se rechaza con el `error` estándar en vez de entrar al historial.
 * Un snapshot aceptado se reaplica como `createSurface` más el `dataModel` final, así que la
 * superficie que sale del store es la misma que tenía el cliente al congelarla.
 *
 * @param {unknown} snapshot
 * @param {{ catalog: ReturnType<typeof import("./catalog.js").compileCatalog> }} options
 * @returns {{ ok: true, surface: { id: string, catalogId: string, components: Map<string, Record<string, unknown>>, dataModel: unknown } } | { ok: false, error: { code: string, path: string, message: string } }}
 */
export function surfaceOfSnapshot(snapshot, { catalog } = /** @type {any} */ ({})) {
  if (catalog?.components?.get === undefined) {
    throw new TypeError("surfaceOfSnapshot necesita un catálogo compilado")
  }
  const invalid = (message, path = "/uiSnapshot") => ({
    ok: false,
    error: { code: "VALIDATION_FAILED", path, message },
  })
  if (!isPlainObject(snapshot)) return invalid("uiSnapshot debe ser un objeto")
  for (const key of Object.keys(snapshot)) {
    if (!SNAPSHOT_KEYS.has(key)) return invalid(`clave no permitida: ${key}`, `/uiSnapshot/${key}`)
  }
  const { surfaceId, catalogId, tree, dataModel, frozenBy } = snapshot
  if (typeof surfaceId !== "string" || surfaceId.length === 0) {
    return invalid("surfaceId debe ser un string no vacío", "/uiSnapshot/surfaceId")
  }
  if (catalogId !== catalog.id) {
    return invalid(`catálogo desconocido: ${String(catalogId)}`, "/uiSnapshot/catalogId")
  }
  if (!Array.isArray(tree) || tree.length === 0) {
    return invalid("tree debe ser un arreglo no vacío de componentes", "/uiSnapshot/tree")
  }
  if (!isPlainObject(dataModel)) {
    return invalid("dataModel debe ser un objeto", "/uiSnapshot/dataModel")
  }
  const frozen = readFrozenBy(frozenBy)
  if (frozen === undefined) {
    return invalid(
      'frozenBy debe ser { via: "event" | "functionCall", name, componentId }',
      "/uiSnapshot/frozenBy",
    )
  }
  let components
  try {
    components = indexById(tree)
  } catch (error) {
    return invalid(error instanceof Error ? error.message : "árbol inválido", "/uiSnapshot/tree")
  }
  const surface = {
    id: surfaceId,
    catalogId,
    components,
    dataModel: structuredClone(dataModel),
  }
  // Las mismas reglas que el store: props y acciones declaradas, referencias, `@catalogId`, `@checks`
  // y presupuesto de nodos/profundidad. Un snapshot no entra al historial si no sería un
  // `createSurface` válido.
  const checked = validateComponents(tree, { catalog, components })
  if (!checked.ok) {
    return { ok: false, error: { ...checked.error, path: snapshotPath(checked.error.path, tree) } }
  }
  const valid = validateSurface(surface, SNAPSHOT_LIMITS, { requireRoot: true })
  if (!valid.ok) {
    return { ok: false, error: { ...valid.error, path: snapshotPath(valid.error.path, tree) } }
  }
  return { ok: true, surface }
}

/**
 * Traduce un `path` de `/components/...` al del snapshot, que usa el id del componente.
 *
 * El validador del protocolo numera por índice; el snapshot se lee con ids de componente, así que
 * un rechazo sigue siendo accionable sin contar posiciones en el arreglo.
 *
 * @param {string} path
 * @param {readonly unknown[]} tree
 * @returns {string}
 */
function snapshotPath(path, tree) {
  if (path === "/components") return "/uiSnapshot/tree"
  if (!path.startsWith("/components/")) return path
  const parts = path.slice("/components/".length).split("/")
  const index = Number(parts.shift())
  const component = Number.isInteger(index) ? tree[index] : undefined
  const id = isPlainObject(component) && typeof component.id === "string"
    ? component.id
    : String(index)
  const rest = parts.filter((part) => part.length > 0)
  return ["", "uiSnapshot", "tree", id, ...rest].join("/")
}

/**
 * Comprueba que un snapshot cabe en el presupuesto de bytes del mensaje.
 *
 * @param {unknown} snapshot
 * @param {number} [maxBytes]
 * @returns {{ ok: true } | { ok: false, error: { code: string, path: string, message: string } }}
 */
export function checkSnapshotSize(snapshot, maxBytes = MAX_SNAPSHOT_BYTES) {
  let bytes
  try {
    bytes = new TextEncoder().encode(JSON.stringify(snapshot)).byteLength
  } catch {
    return {
      ok: false,
      error: { code: "VALIDATION_FAILED", path: "/uiSnapshot", message: "no es serializable" },
    }
  }
  if (bytes > maxBytes) {
    return {
      ok: false,
      error: {
        code: "VALIDATION_FAILED",
        path: "/uiSnapshot",
        message: `el snapshot excede el límite de ${maxBytes} bytes`,
      },
    }
  }
  return { ok: true }
}

/** @param {unknown} value */
function readFrozenBy(value) {
  if (!isPlainObject(value)) return undefined
  for (const key of Object.keys(value)) {
    if (!FROZEN_BY_KEYS.has(key)) return undefined
  }
  if (value.via !== "event" && value.via !== "functionCall") return undefined
  if (typeof value.name !== "string" || value.name.length === 0) return undefined
  if (typeof value.componentId !== "string" || value.componentId.length === 0) return undefined
  return { via: value.via, name: value.name, componentId: value.componentId }
}
