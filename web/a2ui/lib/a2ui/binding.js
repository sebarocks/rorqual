/**
 * Binding de A2UI: JSON Pointer, `@path` y `@call`.
 *
 * El evaluador es cerrado: un valor es literal, `{ "@path": "/..." }` o
 * `{ "@call": "nombre", "args": { ... } }`. No hay expresiones ni código. En una plantilla de
 * lista, un `@path` sin barra inicial es relativo al item y `@index` devuelve su posición.
 */

/** Error de evaluación: lo que el renderer reporta como `EXPRESSION_ERROR`. */
export class BindingError extends Error {
  constructor(message) {
    super(message)
    this.name = "BindingError"
    this.code = "EXPRESSION_ERROR"
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

/** @param {unknown} value @returns {value is { "@path": string }} */
export function isDataBinding(value) {
  return isPlainObject(value) && typeof value["@path"] === "string"
}

/** @param {unknown} value @returns {value is { "@call": string, args?: Record<string, unknown> } } */
export function isFunctionCall(value) {
  return isPlainObject(value) && typeof value["@call"] === "string"
}

/**
 * Decodifica un JSON Pointer en tokens.
 *
 * @param {string} pointer
 * @returns {string[]}
 */
export function parsePointer(pointer) {
  if (pointer === "" || pointer === "/") return []
  return pointer
    .split("/")
    .slice(1)
    .map((token) => token.replaceAll("~1", "/").replaceAll("~0", "~"))
}

/**
 * Lee un valor del data model.
 *
 * @param {unknown} data
 * @param {string | undefined} pointer
 * @returns {unknown}
 */
export function readPath(data, pointer) {
  if (pointer === undefined || pointer === "" || pointer === "/") return data
  let current = data
  for (const token of parsePointer(pointer)) {
    if (current === null || current === undefined) return undefined
    current = current[token]
  }
  return current
}

/**
 * Escribe un valor con semántica de upsert; `null` borra la clave.
 *
 * Si el puntero es la raíz, devuelve el valor nuevo: el data model de una superficie se reemplaza,
 * no se muta, para que el snapshot no comparta referencias.
 *
 * @param {unknown} root
 * @param {string | undefined} pointer
 * @param {unknown} value
 * @returns {unknown}
 */
export function writePath(root, pointer, value) {
  if (pointer === undefined || pointer === "" || pointer === "/") return value
  const tokens = parsePointer(pointer)
  if (!isPlainObject(root)) throw new BindingError("el data model no es un objeto")
  let current = root
  for (let index = 0; index < tokens.length - 1; index += 1) {
    const token = tokens[index]
    if (current[token] === null || current[token] === undefined) {
      current[token] = /^\d+$/.test(tokens[index + 1]) ? [] : {}
    }
    current = current[token]
  }
  const last = tokens.at(-1)
  if (value === null) delete current[last]
  else current[last] = value
  return root
}

/**
 * Resuelve un valor contra el data model.
 *
 * @param {unknown} value
 * @param {{ data?: unknown, scope?: string, index?: number, functions?: Map<string, Function> | Record<string, Function> }} [context]
 * @returns {unknown}
 */
export function resolve(value, context = {}) {
  if (isDataBinding(value)) return readPath(context.data, joinPath(context.scope, value["@path"]))
  if (isFunctionCall(value)) return callFunction(value, context)
  return value
}

/**
 * Resuelve en profundidad: arrays y objetos con bindings dentro (por ejemplo, `args` o `context`).
 *
 * @param {unknown} value
 * @param {Parameters<typeof resolve>[1]} [context]
 * @returns {unknown}
 */
export function resolveDeep(value, context = {}) {
  if (isDataBinding(value) || isFunctionCall(value)) return resolve(value, context)
  if (Array.isArray(value)) return value.map((item) => resolveDeep(item, context))
  if (isPlainObject(value)) {
    const out = {}
    for (const [key, item] of Object.entries(value)) out[key] = resolveDeep(item, context)
    return out
  }
  return value
}

/**
 * Une el scope de un item con un path relativo.
 *
 * @param {string | undefined} scope
 * @param {string} path
 */
export function joinPath(scope, path) {
  if (path === "" || path === "/") return path
  if (path.startsWith("/")) return path
  return scope ? `${scope}/${path}` : `/${path}`
}

/**
 * @param {Record<string, unknown>} value
 * @param {Parameters<typeof resolve>[1]} context
 */
function callFunction(value, context) {
  const name = value["@call"]
  const args = isPlainObject(value.args) ? value.args : {}
  if (name === "@index") {
    const offset = typeof args.offset === "number" ? args.offset : 0
    return (context.index ?? 0) + offset
  }
  const registry = context.functions
  const fn = registry instanceof Map ? registry.get(name) : registry?.[name]
  if (typeof fn !== "function") throw new BindingError(`función desconocida: ${name}`)
  // El segundo argumento es el contexto: `formatString` resuelve dentro de su plantilla `${…}` y
  // necesita el data model y el scope, no solo los argumentos ya resueltos.
  return fn(resolveDeep(args, context), context)
}
