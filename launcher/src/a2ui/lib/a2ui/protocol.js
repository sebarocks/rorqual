/**
 * Protocolo A2UI v1.0: sobre, validación de componentes y de superficie.
 *
 * Solo se implementa el subconjunto del prototipo: `createSurface`, `updateComponents`,
 * `updateDataModel` y `deleteSurface`. El sobre es el de la especificación: `version: "1.0"` y una
 * sola clave de tipo, sin claves extra.
 */

import { isDataBinding, isFunctionCall, isPlainObject } from "./binding.js"
import { classifyRef } from "./catalog.js"
import { walk } from "./tree.js"

export const A2UI_VERSION = "1.0"

const AGENT_TYPES = new Set([
  "createSurface",
  "updateComponents",
  "updateDataModel",
  "deleteSurface",
])
const RENDERER_TYPES = new Set(["action", "callAgentFunction", "rendererFunctionResponse", "error"])

/**
 * @param {string} code
 * @param {string} path
 * @param {string} message
 * @returns {{ ok: false, error: { code: string, path: string, message: string } }}
 */
export function fail(code, path, message) {
  return { ok: false, error: { code, path, message } }
}

/**
 * Lee el sobre de un mensaje del agente.
 *
 * @param {unknown} message
 * @returns {{ ok: true, type: string, payload: Record<string, unknown> } | { ok: false, error: { code: string, path: string, message: string } }}
 */
export function readEnvelope(message) {
  if (!isPlainObject(message)) return fail("VALIDATION_FAILED", "", "el mensaje no es un objeto")
  if (message.version !== A2UI_VERSION) {
    return fail(
      "VALIDATION_FAILED",
      "/version",
      `version debe ser "${A2UI_VERSION}" en la raíz del mensaje`,
    )
  }
  const keys = Object.keys(message).filter((key) => key !== "version")
  if (keys.length !== 1) {
    return fail("VALIDATION_FAILED", "", "el mensaje debe tener una sola clave de tipo")
  }
  const type = keys[0]
  if (!AGENT_TYPES.has(type)) {
    if (RENDERER_TYPES.has(type)) {
      return fail("UNSUPPORTED_MESSAGE", `/${type}`, `mensaje no soportado: ${type}`)
    }
    return fail("VALIDATION_FAILED", `/${type}`, `tipo de mensaje desconocido: ${type}`)
  }
  const payload = message[type]
  if (!isPlainObject(payload)) {
    return fail("VALIDATION_FAILED", `/${type}`, "el payload debe ser un objeto")
  }
  return { ok: true, type, payload }
}

/**
 * Valida una lista de componentes contra el catálogo y el grafo resultante.
 *
 * `components` es el mapa fusionado (existentes + nuevos): las referencias se comprueban contra él,
 * porque un `updateComponents` puede apuntar a un padre de un mensaje anterior.
 *
 * @param {readonly Record<string, unknown>[]} input
 * @param {{ catalog: object, components?: Map<string, Record<string, unknown>>, basePath?: string }} options
 * @returns {{ ok: true } | { ok: false, error: { code: string, path: string, message: string } }}
 */
export function validateComponents(
  input,
  { catalog, components = new Map(), basePath = "/components" },
) {
  if (!Array.isArray(input) || input.length === 0) {
    return fail("VALIDATION_FAILED", basePath, "components debe ser un arreglo no vacío")
  }
  const ids = new Set()
  for (const [index, component] of input.entries()) {
    const path = `${basePath}/${index}`
    const checked = validateComponent(component, { catalog, path })
    if (!checked.ok) return checked
    if (ids.has(component.id)) {
      return fail("VALIDATION_FAILED", `${path}/id`, `id duplicado: ${component.id}`)
    }
    ids.add(component.id)
  }
  for (const [index, component] of input.entries()) {
    const checked = validateRefs(component, { catalog, components, path: `${basePath}/${index}` })
    if (!checked.ok) return checked
  }
  return { ok: true }
}

/**
 * Valida una superficie completa: `root`, profundidad, ciclos y límite de nodos.
 *
 * Un mensaje puede dejar la superficie incompleta —`createSurface` sin `components`, por ejemplo— y
 * el validador del lote exige `root` al final. El renderer solo dibuja cuando `root` existe.
 *
 * @param {{ components: Map<string, Record<string, unknown>>, dataModel: unknown }} surface
 * @param {{ maxDepth?: number, maxNodes?: number }} [limits]
 * @param {{ requireRoot?: boolean }} [options]
 */
export function validateSurface(surface, limits = {}, options = {}) {
  const maxNodes = limits.maxNodes ?? 200
  if (surface.components.size > maxNodes) {
    return fail("VALIDATION_FAILED", "/components", "demasiados componentes")
  }
  if (!surface.components.has("root")) {
    if (options.requireRoot === true) {
      return fail("VALIDATION_FAILED", "/components", 'falta el componente "root"')
    }
    return { ok: true, nodes: [] }
  }
  const result = walk({ components: surface.components, dataModel: surface.dataModel }, {
    ...limits,
    maxNodes,
  })
  if (result.error !== undefined) return { ok: false, error: result.error }
  return { ok: true, nodes: result.nodes }
}

/**
 * @param {unknown} component
 * @param {{ catalog: object, path: string }} options
 */
function validateComponent(component, { catalog, path }) {
  if (!isPlainObject(component)) {
    return fail("VALIDATION_FAILED", path, "el componente no es un objeto")
  }
  if (typeof component.id !== "string" || component.id.length === 0) {
    return fail("VALIDATION_FAILED", `${path}/id`, "el componente necesita un id")
  }
  if (typeof component.component !== "string" || component.component.length === 0) {
    return fail("VALIDATION_FAILED", `${path}/component`, "el componente necesita un tipo")
  }
  const spec = catalog.components.get(component.component)
  if (spec === undefined) {
    const available = [...catalog.components.keys()].join(", ")
    return fail(
      "VALIDATION_FAILED",
      `${path}/component`,
      `tipo no declarado: ${component.component} (disponibles: ${available})`,
    )
  }
  const envelope = new Set([
    "id",
    "component",
    "@catalogId",
    "@accessibility",
    "@metadata",
    "@checks",
  ])
  for (const [prop, value] of Object.entries(component)) {
    if (envelope.has(prop)) continue
    const descriptor = spec.props.get(prop)
    if (descriptor === undefined) {
      const allowed = [...spec.props.keys()].join(", ")
      return fail(
        "VALIDATION_FAILED",
        `${path}/${prop}`,
        `prop no declarada: ${prop} en ${component.component} (permitidas: ${allowed})`,
      )
    }
    const checked = validateProp(value, descriptor, { catalog, path: `${path}/${prop}` })
    if (!checked.ok) return checked
  }
  for (const prop of spec.required) {
    if (!Object.hasOwn(component, prop)) {
      return fail(
        "VALIDATION_FAILED",
        `${path}/${prop}`,
        `falta la prop obligatoria: ${prop} en ${component.component}`,
      )
    }
  }
  if (component["@catalogId"] !== undefined && component["@catalogId"] !== catalog.id) {
    return fail("VALIDATION_FAILED", `${path}/@catalogId`, "catálogo desconocido")
  }
  if (component["@metadata"] !== undefined && !isPlainObject(component["@metadata"])) {
    return fail("VALIDATION_FAILED", `${path}/@metadata`, "@metadata debe ser un objeto")
  }
  if (component["@accessibility"] !== undefined) {
    const checked = validateAccessibility(component["@accessibility"], {
      catalog,
      path: `${path}/@accessibility`,
    })
    if (!checked.ok) return checked
  }
  if (component["@checks"] !== undefined) {
    if (!spec.props.has("@checks")) {
      return fail("VALIDATION_FAILED", `${path}/@checks`, "el componente no admite @checks")
    }
    const checked = validateChecks(component["@checks"], { catalog, path: `${path}/@checks` })
    if (!checked.ok) return checked
  }
  return { ok: true }
}

/**
 * @param {unknown} value
 * @param {{ kind: string, type?: string, schema?: unknown }} descriptor
 * @param {{ catalog: object, path: string }} options
 */
function validateProp(value, descriptor, { catalog, path }) {
  switch (descriptor.kind) {
    case "dynamic":
      return validateDynamic(value, { catalog, path, type: descriptor.type })
    case "child":
      return typeof value === "string" && value.length > 0
        ? { ok: true }
        : fail("VALIDATION_FAILED", path, "child debe ser un id de componente")
    case "children":
      return validateChildren(value, path)
    case "action":
      return validateAction(value, { catalog, path })
    case "checks":
      return validateChecks(value, { catalog, path })
    default:
      return validateLiteral(value, descriptor.schema, { catalog, path })
  }
}

/**
 * @param {unknown} value
 * @param {{ catalog: object, path: string, type?: string }} options
 */
function validateDynamic(value, { catalog, path, type }) {
  if (isPlainObject(value) && (Object.hasOwn(value, "@path") || Object.hasOwn(value, "@call"))) {
    return validateBindingOrCall(value, { catalog, path })
  }
  switch (type) {
    case "DynamicString":
      return typeof value === "string"
        ? { ok: true }
        : fail("VALIDATION_FAILED", path, "se esperaba un string, @path o @call")
    case "DynamicNumber":
      return typeof value === "number"
        ? { ok: true }
        : fail("VALIDATION_FAILED", path, "se esperaba un número, @path o @call")
    case "DynamicBoolean":
      return typeof value === "boolean"
        ? { ok: true }
        : fail("VALIDATION_FAILED", path, "se esperaba un booleano, @path o @call")
    case "DynamicStringList":
      return Array.isArray(value) && value.every((item) => typeof item === "string")
        ? { ok: true }
        : fail("VALIDATION_FAILED", path, "se esperaba un arreglo de strings, @path o @call")
    default:
      return { ok: true }
  }
}

/**
 * @param {Record<string, unknown>} value
 * @param {{ catalog: object, path: string }} options
 */
function validateBindingOrCall(value, { catalog, path }) {
  const hasPath = Object.hasOwn(value, "@path")
  const hasCall = Object.hasOwn(value, "@call")
  if (hasPath && hasCall) return fail("VALIDATION_FAILED", path, "@path y @call son excluyentes")
  if (hasPath) {
    if (Object.keys(value).length !== 1 || typeof value["@path"] !== "string") {
      return fail("VALIDATION_FAILED", path, "@path debe ser un JSON Pointer")
    }
    return { ok: true }
  }
  return validateFunctionCall(value, { catalog, path })
}

/**
 * @param {Record<string, unknown>} value
 * @param {{ catalog: object, path: string }} options
 */
function validateFunctionCall(value, { catalog, path }) {
  if (typeof value["@call"] !== "string") {
    return fail("VALIDATION_FAILED", `${path}/@call`, "@call debe ser un string")
  }
  for (const key of Object.keys(value)) {
    if (!["@call", "catalogId", "args"].includes(key)) {
      return fail(
        "VALIDATION_FAILED",
        `${path}/${key}`,
        `clave no permitida en una llamada: ${key} (permitidas: @call, catalogId, args)`,
      )
    }
  }
  if (value.catalogId !== undefined && value.catalogId !== catalog.id) {
    return fail("VALIDATION_FAILED", `${path}/catalogId`, "catálogo desconocido")
  }
  const name = value["@call"]
  if (name !== "@index" && !catalog.functions.has(name)) {
    const available = [...catalog.functions.keys()].join(", ")
    return fail(
      "VALIDATION_FAILED",
      `${path}/@call`,
      `función no declarada: ${name} (disponibles: ${available})`,
    )
  }
  if (value.args !== undefined) {
    if (!isPlainObject(value.args)) {
      return fail("VALIDATION_FAILED", `${path}/args`, "args debe ser un objeto")
    }
    for (const [key, arg] of Object.entries(value.args)) {
      const checked = validateDynamic(arg, {
        catalog,
        path: `${path}/args/${key}`,
        type: "DynamicValue",
      })
      if (!checked.ok) return checked
    }
  }
  if (
    name === "@index" && value.args?.offset !== undefined && typeof value.args.offset !== "number"
  ) {
    return fail("VALIDATION_FAILED", `${path}/args/offset`, "offset debe ser un número")
  }
  return { ok: true }
}

/**
 * @param {unknown} value
 * @param {{ catalog: object, path: string }} options
 */
function validateAction(value, { catalog, path }) {
  if (!isPlainObject(value)) return fail("VALIDATION_FAILED", path, "action debe ser un objeto")
  const hasEvent = Object.hasOwn(value, "event")
  const hasFunction = Object.hasOwn(value, "functionCall")
  if (hasEvent === hasFunction) {
    return fail("VALIDATION_FAILED", path, "action exige event o functionCall, no ambos")
  }
  if (hasFunction) {
    return validateFunctionCall(value.functionCall, { catalog, path: `${path}/functionCall` })
  }
  const event = value.event
  if (!isPlainObject(event)) {
    return fail("VALIDATION_FAILED", `${path}/event`, "event debe ser un objeto")
  }
  for (const key of Object.keys(event)) {
    if (!["name", "userMessage", "context"].includes(key)) {
      return fail(
        "VALIDATION_FAILED",
        `${path}/event/${key}`,
        `clave no permitida: ${key} (permitidas: name, userMessage, context)`,
      )
    }
  }
  if (typeof event.name !== "string" || event.name.length === 0) {
    return fail("VALIDATION_FAILED", `${path}/event/name`, "event necesita un nombre")
  }
  if (event.userMessage !== undefined) {
    const checked = validateDynamic(event.userMessage, {
      catalog,
      path: `${path}/event/userMessage`,
      type: "DynamicString",
    })
    if (!checked.ok) return checked
  }
  if (event.context !== undefined) {
    if (!isPlainObject(event.context)) {
      return fail("VALIDATION_FAILED", `${path}/event/context`, "context debe ser un objeto")
    }
    for (const [key, item] of Object.entries(event.context)) {
      const checked = validateDynamic(item, {
        catalog,
        path: `${path}/event/context/${key}`,
        type: "DynamicValue",
      })
      if (!checked.ok) return checked
    }
  }
  return { ok: true }
}

/**
 * @param {unknown} value
 * @param {{ catalog: object, path: string }} options
 */
function validateChecks(value, { catalog, path }) {
  if (!Array.isArray(value)) {
    return fail(
      "VALIDATION_FAILED",
      path,
      "@checks debe ser un arreglo de { condition: @path | @call, message? }",
    )
  }
  for (const [index, check] of value.entries()) {
    const checkPath = `${path}/${index}`
    if (!isPlainObject(check)) {
      return fail("VALIDATION_FAILED", checkPath, "la comprobación no es un objeto")
    }
    for (const key of Object.keys(check)) {
      if (!["condition", "message"].includes(key)) {
        return fail(
          "VALIDATION_FAILED",
          `${checkPath}/${key}`,
          `clave no permitida: ${key} (permitidas: condition, message)`,
        )
      }
    }
    if (!isDataBinding(check.condition) && !isFunctionCall(check.condition)) {
      return fail(
        "VALIDATION_FAILED",
        `${checkPath}/condition`,
        'condition debe ser { "@path": "..." } o { "@call": "required" | "email", args: { value: ... } }',
      )
    }
    const checked = validateBindingOrCall(check.condition, {
      catalog,
      path: `${checkPath}/condition`,
    })
    if (!checked.ok) return checked
    if (check.message !== undefined && typeof check.message !== "string") {
      return fail("VALIDATION_FAILED", `${checkPath}/message`, "message debe ser un string")
    }
  }
  return { ok: true }
}

/**
 * @param {unknown} value
 * @param {{ catalog: object, path: string }} options
 */
function validateAccessibility(value, { catalog, path }) {
  if (!isPlainObject(value)) {
    return fail("VALIDATION_FAILED", path, "@accessibility debe ser un objeto")
  }
  for (const key of Object.keys(value)) {
    if (!["label", "description", "live", "hidden"].includes(key)) {
      return fail(
        "VALIDATION_FAILED",
        `${path}/${key}`,
        `clave no permitida: ${key} (permitidas: label, description, live, hidden)`,
      )
    }
  }
  for (const key of ["label", "description"]) {
    if (value[key] !== undefined) {
      const checked = validateDynamic(value[key], {
        catalog,
        path: `${path}/${key}`,
        type: "DynamicString",
      })
      if (!checked.ok) return checked
    }
  }
  if (value.live !== undefined && !["off", "polite", "assertive"].includes(value.live)) {
    return fail("VALIDATION_FAILED", `${path}/live`, "live debe ser off, polite o assertive")
  }
  if (value.hidden !== undefined) {
    const checked = validateDynamic(value.hidden, {
      catalog,
      path: `${path}/hidden`,
      type: "DynamicBoolean",
    })
    if (!checked.ok) return checked
  }
  return { ok: true }
}

/**
 * @param {unknown} value
 * @param {unknown} schema
 * @param {{ catalog: object, path: string }} options
 */
function validateLiteral(value, schema, { catalog, path }) {
  if (schema === undefined || schema === null) return { ok: true }
  if (typeof schema.$ref === "string") {
    const reference = classifyRef(schema.$ref)
    if (reference.kind === "dynamic") {
      return validateDynamic(value, { catalog, path, type: reference.type })
    }
    return { ok: true }
  }
  if (schema.const !== undefined && value !== schema.const) {
    return fail("VALIDATION_FAILED", path, `se esperaba ${JSON.stringify(schema.const)}`)
  }
  if (Array.isArray(schema.enum) && !schema.enum.includes(value)) {
    return fail("VALIDATION_FAILED", path, `valor no permitido: ${JSON.stringify(value)}`)
  }
  if (schema.type === "string" && typeof value !== "string") {
    return fail("VALIDATION_FAILED", path, "se esperaba un string")
  }
  if (schema.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) {
    return fail("VALIDATION_FAILED", path, "se esperaba un número")
  }
  if (schema.type === "integer" && !Number.isInteger(value)) {
    return fail("VALIDATION_FAILED", path, "se esperaba un entero")
  }
  if (schema.type === "boolean" && typeof value !== "boolean") {
    return fail("VALIDATION_FAILED", path, "se esperaba un booleano")
  }
  if (schema.type === "array") {
    if (!Array.isArray(value)) return fail("VALIDATION_FAILED", path, "se esperaba un arreglo")
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      return fail("VALIDATION_FAILED", path, `se esperaban al menos ${schema.minItems} elementos`)
    }
    if (schema.items !== undefined) {
      for (const [index, item] of value.entries()) {
        const checked = validateLiteral(item, schema.items, { catalog, path: `${path}/${index}` })
        if (!checked.ok) return checked
      }
    }
  }
  if (schema.type === "object" || schema.properties !== undefined) {
    if (!isPlainObject(value)) return fail("VALIDATION_FAILED", path, "se esperaba un objeto")
    for (const required of schema.required ?? []) {
      if (!Object.hasOwn(value, required)) {
        return fail("VALIDATION_FAILED", `${path}/${required}`, `falta ${required}`)
      }
    }
    for (const [key, item] of Object.entries(value)) {
      const child = schema.properties?.[key]
      if (child === undefined) {
        if (schema.additionalProperties === false) {
          const allowed = Object.keys(schema.properties ?? {}).join(", ")
          const suffix = allowed.length > 0 ? ` (permitidas: ${allowed})` : ""
          return fail("VALIDATION_FAILED", `${path}/${key}`, `prop no permitida: ${key}${suffix}`)
        }
        continue
      }
      const checked = validateLiteral(item, child, { catalog, path: `${path}/${key}` })
      if (!checked.ok) return checked
    }
  }
  return { ok: true }
}

/**
 * @param {unknown} value
 * @param {string} path
 */
function validateChildren(value, path) {
  if (Array.isArray(value)) {
    if (new Set(value).size !== value.length) {
      return fail("VALIDATION_FAILED", path, "children no puede repetir ids")
    }
    return value.every((id) => typeof id === "string" && id.length > 0)
      ? { ok: true }
      : fail("VALIDATION_FAILED", path, "children debe ser una lista de ids")
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
    if (keys.length !== 2 || !keys.includes("path") || !keys.includes("componentId")) {
      return fail("VALIDATION_FAILED", path, "la plantilla debe tener path y componentId")
    }
    return typeof value.path === "string" && value.path.length > 0 &&
        typeof value.componentId === "string" && value.componentId.length > 0
      ? { ok: true }
      : fail("VALIDATION_FAILED", path, "path y componentId deben ser strings no vacíos")
  }
  return fail("VALIDATION_FAILED", path, "children debe ser una lista o una plantilla")
}

/**
 * @param {Record<string, unknown>} component
 * @param {{ catalog: object, components: Map<string, Record<string, unknown>>, path: string }} options
 */
function validateRefs(component, { catalog, components, path }) {
  const links = []
  if (typeof component.child === "string") links.push({ id: component.child, prop: "child" })
  if (Array.isArray(component.children)) {
    for (const id of component.children) links.push({ id: String(id), prop: "children" })
  } else if (
    isPlainObject(component.children) && typeof component.children.componentId === "string"
  ) {
    links.push({ id: component.children.componentId, prop: "children" })
  }
  const parentSpec = catalog.components.get(component.component)
  for (const link of links) {
    const target = components.get(link.id)
    if (target === undefined) {
      return fail("VALIDATION_FAILED", `${path}/${link.prop}`, `hijo inexistente: ${link.id}`)
    }
    const childSpec = catalog.components.get(target.component)
    if (
      parentSpec?.allowedChildren !== null && !parentSpec.allowedChildren.includes(target.component)
    ) {
      return fail(
        "UNALLOWED_CHILD",
        `${path}/${link.prop}`,
        `${target.component} no se admite dentro de ${component.component}`,
      )
    }
    if (
      childSpec?.allowedParents !== null && !childSpec.allowedParents.includes(component.component)
    ) {
      return fail(
        "UNALLOWED_PARENT",
        `${path}/${link.prop}`,
        `${component.component} no admite a ${target.component}`,
      )
    }
  }
  return { ok: true }
}
