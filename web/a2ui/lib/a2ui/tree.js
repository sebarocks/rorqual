/**
 * Árbol de una superficie: recorrido, plantillas, profundidad, ciclos y proyección textual.
 *
 * Los componentes son una lista plana; el árbol se forma desde `root` siguiendo `child` o
 * `children`. Una plantilla de lista (`{ path, componentId }`) repite el componente por cada item
 * del data model y le da un scope relativo; `@index` se resuelve en el renderer con ese scope.
 */

import { isPlainObject, joinPath, readPath, resolve } from "./binding.js"

/**
 * @param {readonly Record<string, unknown>[]} components
 * @returns {Map<string, Record<string, unknown>>}
 */
export function indexById(components) {
  const index = new Map()
  for (const component of components) {
    if (typeof component?.id !== "string") throw new TypeError("componente sin id")
    if (index.has(component.id)) throw new TypeError(`id duplicado: ${component.id}`)
    index.set(component.id, component)
  }
  return index
}

/**
 * Ids de los hijos directos de un componente, con el scope y el índice de cada uno.
 *
 * El índice viaja en todos los vínculos, no solo en los de plantilla: un hijo estático de un item
 * de plantilla hereda el índice de su ancestro, y el renderer lo usa para identificar la instancia.
 *
 * @param {Record<string, unknown>} node
 * @param {unknown} data
 * @param {string} [scope]
 * @param {number} [index]
 * @returns {{ id: string, scope: string, index?: number }[]}
 */
export function childLinks(node, data, scope = "", index) {
  if (typeof node.child === "string") return [{ id: node.child, scope, index }]
  if (Array.isArray(node.children)) {
    return node.children.map((id) => ({ id: String(id), scope, index }))
  }
  if (
    isPlainObject(node.children) && typeof node.children.path === "string" &&
    typeof node.children.componentId === "string"
  ) {
    const path = joinPath(scope, node.children.path)
    const list = readPath(data, path)
    if (!Array.isArray(list)) return []
    return list.map((_, position) => ({
      id: node.children.componentId,
      scope: `${path}/${position}`,
      index: position,
    }))
  }
  return []
}

/**
 * Recorre la superficie en orden de documento (preorden) desde `root`.
 *
 * Un id repetido en la rama de ancestros es un ciclo y rechaza. Un id puede repetirse en ramas
 * distintas o por una plantilla de lista: cada instancia se distingue por su scope. Los componentes
 * no alcanzables desde `root` no se dibujan y no cuentan para el límite de profundidad; el límite de
 * nodos sí cuenta el total.
 *
 * @param {{ components: Map<string, Record<string, unknown>>, dataModel: unknown }} surface
 * @param {{ maxDepth?: number, maxNodes?: number }} [limits]
 * @returns {{ nodes: { id: string, node: Record<string, unknown>, depth: number, scope: string, index?: number }[] } | { error: { code: string, path: string, message: string } }}
 */
export function walk(surface, limits = {}) {
  const maxDepth = limits.maxDepth ?? 12
  const maxNodes = limits.maxNodes ?? 200
  const { components, dataModel } = surface
  if (!components.has("root")) {
    return {
      error: {
        code: "VALIDATION_FAILED",
        path: "/components",
        message: 'falta el componente "root"',
      },
    }
  }
  const nodes = []
  const stack = [{ id: "root", depth: 0, scope: "", index: undefined, path: [] }]
  while (stack.length > 0) {
    const frame = stack.pop()
    if (frame.path.includes(frame.id)) {
      return {
        error: { code: "VALIDATION_FAILED", path: "/components", message: `ciclo en ${frame.id}` },
      }
    }
    const node = components.get(frame.id)
    if (node === undefined) {
      return {
        error: {
          code: "VALIDATION_FAILED",
          path: "/components",
          message: `componente inexistente: ${frame.id}`,
        },
      }
    }
    if (nodes.length >= maxNodes) {
      return {
        error: { code: "VALIDATION_FAILED", path: "/components", message: "demasiados nodos" },
      }
    }
    if (frame.depth > maxDepth) {
      return {
        error: { code: "VALIDATION_FAILED", path: "/components", message: "profundidad excedida" },
      }
    }
    nodes.push({ id: frame.id, node, depth: frame.depth, scope: frame.scope, index: frame.index })
    const links = childLinks(node, dataModel, frame.scope, frame.index)
    const path = [...frame.path, frame.id]
    for (let index = links.length - 1; index >= 0; index -= 1) {
      const link = links[index]
      stack.push({ ...link, depth: frame.depth + 1, path, index: link.index ?? frame.index })
    }
  }
  return { nodes }
}

/**
 * Proyección textual de la superficie: respaldo para CLI/TUI, trayectoria y lectores.
 *
 * @param {{ components: Map<string, Record<string, unknown>>, dataModel: unknown }} surface
 * @param {{ functions?: Map<string, Function> | Record<string, Function> }} [options]
 * @returns {string}
 */
export function toText(surface, options = {}) {
  const result = walk(surface)
  if (result.error !== undefined) return ""
  /** Funciones del catálogo, si las hay; un `@call` sin ellas no puede resolver. */
  const functions = options.functions instanceof Map
    ? options.functions
    : isPlainObject(options.functions)
    ? new Map(Object.entries(options.functions))
    : undefined
  const lines = []
  for (const { node, scope, index } of result.nodes) {
    const context = { data: surface.dataModel, scope, index, functions }
    try {
      linesOf(node, context, lines)
    } catch {
      // Un `@call` que no resuelve no vacía la superficie: el nodo queda sin texto y el resto se
      // proyecta. Es el respaldo textual, no el sitio donde se valida el grafo.
    }
  }
  return lines.join("\n")
}

/**
 * Líneas del nodo en la proyección textual.
 *
 * @param {Record<string, unknown>} node
 * @param {Record<string, unknown>} context
 * @param {string[]} lines
 */
function linesOf(node, context, lines) {
  switch (node.component) {
    case "Text":
    case "Badge":
      push(lines, resolve(node.text, context))
      break
    case "TextField":
      push(lines, `${resolve(node.label, context) ?? ""}: ${resolve(node.value, context) ?? ""}`)
      break
    case "CheckBox":
      push(
        lines,
        `${resolve(node.label, context) ?? ""}: ${
          resolve(node.value, context) === true ? "sí" : "no"
        }`,
      )
      break
    case "Slider":
    case "Select":
      push(lines, `${resolve(node.label, context) ?? ""}: ${resolve(node.value, context) ?? ""}`)
      break
    case "KeyValue":
      for (const row of node.rows ?? []) {
        push(lines, `${resolve(row.label, context) ?? ""}: ${resolve(row.value, context) ?? ""}`)
      }
      break
    default:
      break
  }
}

/**
 * Snapshot canónico de una superficie congelada.
 *
 * @param {{ id: string, catalogId?: string, components: Map<string, Record<string, unknown>>, dataModel: unknown }} surface
 * @param {{ via: "event" | "functionCall", name: string, componentId: string }} frozenBy
 */
export function createSnapshot(surface, frozenBy) {
  return {
    surfaceId: surface.id,
    catalogId: surface.catalogId ?? "",
    tree: structuredClone([...surface.components.values()]),
    dataModel: structuredClone(surface.dataModel),
    frozenBy,
  }
}

/**
 * @param {string[]} lines
 * @param {unknown} value
 */
function push(lines, value) {
  const text = value === null || value === undefined ? "" : String(value)
  if (text.length > 0) lines.push(text)
}
