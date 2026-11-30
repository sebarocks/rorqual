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
import { compileCatalog } from "../../../web/a2ui/lib/a2ui/catalog.js"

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

/**
 * Texto del catálogo: instrucciones, componentes con sus props, funciones y un ejemplo de llamada.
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
    'Dibuja una superficie llamando a la tool `render_ui` con `{ "messages": [...] }`; cada mensaje',
    "es del protocolo A2UI 1.0 (`createSurface`, `updateComponents`, `updateDataModel`,",
    '`deleteSurface`) y lleva `version: "1.0"` y una sola clave de tipo.',
    "",
    "Reglas del canal:",
    "- Un `createSurface` por llamada, con `surfaceId` nuevo y el árbol completo (incluido `root`).",
    "- Para cambiar una superficie ya creada, manda `updateComponents` o `updateDataModel` con su",
    "  `surfaceId` en una llamada posterior; no repitas `createSurface`.",
    "- El renderer es del producto: no hay HTML, CSS, scripts ni estilos. Solo tipos y props del",
    "  catálogo.",
    "- Límites: 200 nodos por superficie, profundidad 12, 4 superficies vivas, 64 KB por llamada.",
    "- Si el host rechaza el lote, devuelve el código, el `path` y el motivo; corrige y reintenta.",
    "- Una acción de botón vuelve al host con su `context` ya resuelto. Si `action.event.name` es",
    "  el nombre exacto de una tool de la sesión, el botón la ejecuta sin abrir turno y con la",
    "  aprobación del perfil; si no, la acción abre un turno con el `userMessage` y el `context` y",
    "  tú eliges la tool. Los `@path` del `context` se resuelven con el data model vivo.",
    "- Un mensaje del usuario puede traer `@ui:<surfaceId>`: es una superficie congelada de esta",
    "  sesión, reenviada como referencia. Llama a `read_ui` con ese `surfaceId` para leer su",
    "  contenido resuelto y reconstruirla o variarla con `render_ui`; sin argumentos, `read_ui`",
    "  lista las superficies congeladas. La superficie enviada no se redibuja ni se edita.",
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
    "Ejemplo de llamada a `render_ui`:",
    "```json",
    JSON.stringify({ messages: EXAMPLE_MESSAGES }, null, 2),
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
  if (descriptor.kind === "action") return `${prop}${mark} (Action)`
  if (descriptor.kind === "checks") return `${prop} (CheckRule[])`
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
  if (Array.isArray(schema.enum)) return schema.enum.map(String).join(" | ")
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
