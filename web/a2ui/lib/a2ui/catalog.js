/**
 * Catálogo A2UI: compila el documento `catalog_definition.json` a un descriptor.
 *
 * El documento es la fuente de verdad (la especificación v1.0 lo define como un JSON Schema); el
 * cliente deriva de él los tipos, las props, los hijos y las funciones. No hay una segunda lista de
 * componentes: si el catálogo no declara un tipo, el renderer no lo conoce.
 *
 * Solo se soporta el subconjunto que el catálogo usa: `component.const`, `$ref` a los tipos de
 * `common_types.json`, `Child`/`ChildList`, `Action`, `Checkable` y `allOf` con `Checkable`.
 */

const DYNAMIC_TYPES = new Set([
  "DynamicString",
  "DynamicNumber",
  "DynamicBoolean",
  "DynamicStringList",
  "DynamicValue",
])

const CHECKABLE_REF = "common_types.json#/$defs/Checkable"

/** Error de carga del catálogo: no es un error de mensaje, es un catálogo inválido. */
export class CatalogError extends Error {
  constructor(message) {
    super(message)
    this.name = "CatalogError"
  }
}

/**
 * Clasifica una referencia del catálogo.
 *
 * @param {string} ref
 * @returns {{ kind: "dynamic" | "child" | "children" | "action" | "checks" | "literal", type?: string }}
 */
export function classifyRef(ref) {
  const name = ref.split("/").at(-1)
  if (DYNAMIC_TYPES.has(name)) return { kind: "dynamic", type: name }
  if (name === "Child") return { kind: "child" }
  if (name === "ChildList") return { kind: "children" }
  if (name === "Action") return { kind: "action" }
  if (name === "Checkable") return { kind: "checks" }
  return { kind: "literal" }
}

/**
 * Compila un documento de catálogo A2UI.
 *
 * @param {unknown} document
 * @returns {{
 *   id: string,
 *   protocolVersion: string,
 *   title: string,
 *   components: Map<string, {
 *     type: string,
 *     props: Map<string, { kind: string, type?: string, schema: unknown }>,
 *     required: Set<string>,
 *     allowedParents: readonly string[] | null,
 *     allowedChildren: readonly string[] | null,
 *   }>,
 *   functions: Map<string, {
 *     name: string,
 *     returnType: string,
 *     allowedCallers: string,
 *     requiresUserActivation: boolean,
 *   }>,
 * }}
 */
export function compileCatalog(document) {
  if (document === null || typeof document !== "object" || Array.isArray(document)) {
    throw new CatalogError("el catálogo debe ser un objeto")
  }
  if (typeof document.catalogId !== "string" || document.catalogId.length === 0) {
    throw new CatalogError("el catálogo necesita un catalogId")
  }
  if (document.protocolVersion !== "1.0") {
    throw new CatalogError('el catálogo debe declarar protocolVersion "1.0"')
  }
  if (document.$defs?.anyComponent === undefined || document.$defs?.anyFunction === undefined) {
    throw new CatalogError("el catálogo debe declarar $defs.anyComponent y $defs.anyFunction")
  }

  const components = new Map()
  for (const [name, definition] of Object.entries(document.components ?? {})) {
    components.set(name, compileComponent(name, definition))
  }
  if (components.size === 0) throw new CatalogError("el catálogo no declara componentes")

  const functions = new Map()
  for (const [name, definition] of Object.entries(document.functions ?? {})) {
    functions.set(name, compileFunction(name, definition))
  }
  if (functions.size === 0) throw new CatalogError("el catálogo no declara funciones")

  return {
    id: document.catalogId,
    protocolVersion: document.protocolVersion,
    title: document.title ?? document.catalogId,
    components,
    functions,
  }
}

/**
 * @param {string} name
 * @param {Record<string, unknown>} definition
 */
function compileComponent(name, definition) {
  if (definition === null || typeof definition !== "object") {
    throw new CatalogError(`componente ${name}: la definición no es un objeto`)
  }
  const { properties, required } = mergeSchema(name, definition)
  if (properties.component?.const !== name) {
    throw new CatalogError(`componente ${name}: falta "component": { "const": "${name}" }`)
  }

  const props = new Map()
  for (const [prop, schema] of Object.entries(properties)) {
    if (prop === "component") continue
    const kind = typeof schema?.$ref === "string" ? classifyRef(schema.$ref) : { kind: "literal" }
    props.set(prop, { ...kind, schema })
  }

  const allowedParents = Array.isArray(definition.allowedParents) ? definition.allowedParents : null
  const allowedChildren = Array.isArray(definition.allowedChildren)
    ? definition.allowedChildren
    : null
  return {
    type: name,
    props,
    required: new Set([...required].filter((prop) => prop !== "component")),
    allowedParents,
    allowedChildren,
  }
}

/**
 * Aplana `allOf` y resuelve `Checkable`; los catálogos propios no necesitan más.
 *
 * @param {string} name
 * @param {Record<string, unknown>} definition
 */
function mergeSchema(name, definition) {
  const properties = {}
  const required = new Set()
  const parts = Array.isArray(definition.allOf) ? [...definition.allOf, definition] : [definition]
  for (const part of parts) {
    if (typeof part?.$ref === "string") {
      if (part.$ref !== CHECKABLE_REF) {
        throw new CatalogError(`componente ${name}: referencia no soportada en allOf: ${part.$ref}`)
      }
      properties["@checks"] = { kind: "checks" }
      continue
    }
    for (const [prop, schema] of Object.entries(part?.properties ?? {})) properties[prop] = schema
    for (const prop of part?.required ?? []) required.add(prop)
  }
  return { properties, required }
}

/**
 * @param {string} name
 * @param {Record<string, unknown>} definition
 */
function compileFunction(name, definition) {
  if (definition === null || typeof definition !== "object") {
    throw new CatalogError(`función ${name}: la definición no es un objeto`)
  }
  const returnType = definition.returnType ?? "any"
  const allowedCallers = definition.allowedCallers ?? "rendererOnly"
  const requiresUserActivation = definition.requiresUserActivation === true
  if (
    !["string", "number", "boolean", "array", "object", "any", "void", "validationResult"].includes(
      returnType,
    )
  ) {
    throw new CatalogError(`función ${name}: returnType desconocido`)
  }
  if (!["rendererOnly", "agentOnly", "rendererOrAgent"].includes(allowedCallers)) {
    throw new CatalogError(`función ${name}: allowedCallers desconocido`)
  }
  if (requiresUserActivation && allowedCallers !== "rendererOnly") {
    throw new CatalogError(
      `función ${name}: requiresUserActivation exige allowedCallers "rendererOnly"`,
    )
  }
  return { name, returnType, allowedCallers, requiresUserActivation }
}
