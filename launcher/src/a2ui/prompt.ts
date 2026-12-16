/**
 * Prompt del catálogo A2UI para el modelo (D293).
 *
 * El modelo compone superficies con `render_ui`; para eso necesita el catálogo, no el JSON de una
 * superficie. Este módulo lo deriva del documento (`catalog.json`) —la misma fuente que valida el
 * host—, así que añadir un componente o una función al catálogo cambia el prompt sin otra edición.
 *
 * El ejemplo es válido de verdad: la suite lo aplica al store con el catálogo real. Si el catálogo
 * cambia y el ejemplo deja de componer, la prueba falla antes de que el modelo lo copie.
 */

import catalogDocument from "./catalog.json" with { type: "json" }
import { compileCatalog } from "./lib/a2ui/catalog.js"

/** Ejemplo mínimo de `render_ui`: una tarjeta con texto, badge, valores, campo y acción. */
export const EXAMPLE_MESSAGES: readonly unknown[] = Object.freeze([
  {
    version: "1.0",
    createSurface: {
      surfaceId: "order-card",
      catalogId: "rorqual.dev:a2ui-kit@1",
      sendDataModel: true,
      dataModel: { order: { id: "A-42", note: "" } },
      components: [
        { id: "root", component: "Card", child: "body" },
        {
          id: "body",
          component: "Column",
          children: ["header", "totals", "note", "actions"],
        },
        {
          id: "header",
          component: "Row",
          children: ["title", "status"],
          justify: "spaceBetween",
          align: "center",
        },
        { id: "title", component: "Text", text: "Pedido A-42", variant: "heading" },
        { id: "status", component: "Badge", text: "Pendiente", tone: "warning" },
        {
          id: "totals",
          component: "KeyValue",
          rows: [
            { label: "Cliente", value: "Acme Studio" },
            {
              label: "Total",
              value: {
                "@call": "formatCurrency",
                args: { value: 680, currency: "EUR" },
              },
            },
          ],
        },
        {
          id: "note",
          component: "TextField",
          label: "Nota",
          value: { "@path": "/order/note" },
          placeholder: "Añade una nota",
          "@checks": [
            {
              condition: { "@call": "required", args: { value: { "@path": "/order/note" } } },
              message: "Escribe una nota",
            },
          ],
        },
        {
          id: "actions",
          component: "Row",
          children: ["cancel"],
          justify: "end",
          align: "center",
        },
        {
          id: "cancel",
          component: "Button",
          child: "cancel-label",
          variant: "danger",
          action: {
            event: {
              name: "order.cancel",
              userMessage: "Cancelar el pedido",
              context: { orderId: { "@path": "/order/id" } },
            },
          },
        },
        { id: "cancel-label", component: "Text", text: "Cancelar" },
      ],
    },
  },
])

/** Ejemplo mínimo de actualización sobre la superficie creada en `EXAMPLE_MESSAGES`. */
export const EXAMPLE_UPDATE_MESSAGES: readonly unknown[] = Object.freeze([
  {
    version: "1.0",
    updateDataModel: {
      surfaceId: "order-card",
      path: "/order/note",
      value: "Llamar antes de entregar",
    },
  },
  {
    version: "1.0",
    updateComponents: {
      surfaceId: "order-card",
      components: [
        { id: "status", component: "Badge", text: "En revisión", tone: "accent" },
      ],
    },
  },
])

/**
 * Texto del catálogo: instrucciones, componentes con sus props, funciones y ejemplos de llamada.
 *
 * @param {unknown} [document]
 * @returns {string}
 */
export function catalogPrompt(document = catalogDocument) {
  const catalog = compileCatalog(document)
  const source: Record<string, unknown> = isRecord(document) ? document : {}
  const instructions = typeof source.instructions === "string" ? source.instructions : ""
  const lines = [
    `Catálogo A2UI \`${catalog.id}\` · protocolo ${catalog.protocolVersion}.`,
    "",
    'Dibuja o actualiza superficies llamando a `render_ui` con `{ "messages": [...] }`; cada',
    'mensaje lleva `version: "1.0"` y una sola clave de tipo:',
    "- `createSurface`: `{ surfaceId, catalogId?, sendDataModel?, components, dataModel? }`.",
    "  Un `createSurface` por llamada, con `surfaceId` nuevo y el árbol completo (incluido `root`).",
    "- `updateComponents`: `{ surfaceId, components }`. Añade o reemplaza por `id` (manda solo los",
    "  componentes que cambian; no repitas todo el árbol ni `createSurface`).",
    "- `updateDataModel`: `{ surfaceId, path?, value }`. Escribe en el JSON Pointer `path` (sin",
    '  `path` o con `"/"` reemplaza la raíz; `value: null` borra la clave). La clave es `value`,',
    "  no `dataModel`.",
    "- `deleteSurface`: `{ surfaceId }`.",
    "",
    "Reglas del canal:",
    "- El renderer es del producto: no hay HTML, CSS, scripts ni estilos. Solo tipos y props del",
    "  catálogo.",
    "- Límites: 200 nodos por superficie, profundidad 12, 4 superficies vivas, 64 KB por llamada.",
    "- Si el host rechaza el lote, devuelve código, `path` y motivo; corrige y reintenta.",
    "- Las props `DynamicString` (como `Text.text` o `KeyValue.rows[].value`) esperan un `string`",
    '  literal, `{ "@path": "/..." }` o `{ "@call": "fn", args: { ... } }` — no un número suelto.',
    "- `@checks` es un arreglo de reglas `{ condition, message? }`, donde `condition` es `@path` o",
    '  `{ "@call": "required" | "email", args: { value: { "@path": "/..." } } }`.',
    "- Una acción de botón vuelve al host con su `context` ya resuelto. Si `action.event.name` es",
    "  el nombre exacto de una tool de la sesión, el botón la ejecuta sin abrir turno y con la",
    "  aprobación del perfil; si no, la acción abre un turno con el `userMessage` y el `context` y",
    "  tú eliges la tool. Los `@path` del `context` se resuelven con el data model vivo.",
    "",
  ]
  if (instructions.length > 0) lines.push(instructions.trim(), "")
  lines.push("Componentes (los `*` son obligatorios):")
  for (const [name, spec] of catalog.components) {
    const props = [...spec.props].map(([prop, descriptor]) =>
      propLabel(prop, descriptor, spec.required.has(prop))
    )
    lines.push(`- ${name}: ${props.length === 0 ? "(sin props)" : props.join(", ")}`)
  }
  lines.push("", "Funciones del renderer:")
  for (const [name, definition] of rawFunctions(source)) {
    const argsSchema = isRecord(definition.args) ? definition.args : {}
    const properties = isRecord(argsSchema.properties) ? argsSchema.properties : {}
    const required = new Set(
      Array.isArray(argsSchema.required) ? argsSchema.required.map(String) : [],
    )
    const labels = Object.keys(properties).map((arg) => `${arg}${required.has(arg) ? "*" : ""}`)
    const returnType = typeof definition.returnType === "string" ? definition.returnType : "any"
    lines.push(`- ${name}(${labels.join(", ")}) → ${returnType}`)
  }
  lines.push(
    "",
    "Ejemplo de creación (`createSurface`):",
    "```json",
    JSON.stringify({ messages: EXAMPLE_MESSAGES }, null, 2),
    "```",
    "",
    "Ejemplo de actualización (`updateDataModel` + `updateComponents` parcial):",
    "```json",
    JSON.stringify({ messages: EXAMPLE_UPDATE_MESSAGES }, null, 2),
    "```",
  )
  return lines.join("\n")
}

function propLabel(
  prop: string,
  descriptor: { readonly kind: string; readonly type?: string; readonly schema?: unknown },
  required: boolean,
): string {
  const mark = required ? "*" : ""
  if (descriptor.kind === "dynamic") return `${prop}${mark} (${dynamicLabel(descriptor.type)})`
  if (descriptor.kind === "child") return `${prop}${mark} (Child: id de componente)`
  if (descriptor.kind === "children") return `${prop}${mark} (ChildList: ids o plantilla)`
  if (descriptor.kind === "action") {
    return `${prop}${mark} (Action: { event: { name*, userMessage?, context? } } o { functionCall })`
  }
  if (descriptor.kind === "checks") return `${prop} ({ condition*: @path|@call, message? }[])`
  return `${prop}${mark} (${literalLabel(descriptor.schema)})`
}

function dynamicLabel(type: string | undefined): string {
  switch (type) {
    case "DynamicString":
      return "string, @path o @call"
    case "DynamicNumber":
      return "number, @path o @call"
    case "DynamicBoolean":
      return "boolean, @path o @call"
    case "DynamicStringList":
      return "string[], @path o @call"
    default:
      return "valor, @path o @call"
  }
}

function literalLabel(schema: unknown): string {
  if (!isRecord(schema)) return "valor"
  if (typeof schema.$ref === "string") {
    const match = schema.$ref.match(/#\/\$defs\/(Dynamic\w+)$/)
    if (match !== null) return dynamicLabel(match[1])
    return "valor"
  }
  if (Array.isArray(schema.enum)) return schema.enum.map(String).join(" | ")
  if (schema.type === "array" && isRecord(schema.items)) {
    return `${literalLabel(schema.items)}[]`
  }
  if (schema.type === "object" && isRecord(schema.properties)) {
    const required = new Set(
      Array.isArray(schema.required) ? schema.required.map(String) : [],
    )
    const fields = Object.entries(schema.properties).map(([key, value]) =>
      `${key}${required.has(key) ? "*" : ""}: ${literalLabel(value)}`
    )
    return `{ ${fields.join(", ")} }`
  }
  if (typeof schema.type === "string") return schema.type
  return "valor"
}

function rawFunctions(
  source: Record<string, unknown>,
): readonly (readonly [string, Record<string, unknown>])[] {
  const functions = isRecord(source.functions) ? source.functions : {}
  const entries: (readonly [string, Record<string, unknown>])[] = []
  for (const [name, definition] of Object.entries(functions)) {
    if (isRecord(definition)) entries.push([name, definition])
  }
  return entries
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
