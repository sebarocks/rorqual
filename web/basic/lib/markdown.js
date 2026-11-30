/**
 * Markdown del cliente web: tokens de marked a nodos, sin HTML (M22, D183).
 *
 * El tokenizador es de marked (`web/lib/vendor/`); el render es propio y usa la fábrica de nodos
 * inyectada, así que este módulo no toca el DOM y se prueba en Deno. La regla es la del resto del
 * cliente: lo que viene del modelo solo acaba en nodos de texto o en atributos que este módulo
 * decide; nunca se construye HTML. Los tokens `html` se degradan a texto y los enlaces con un
 * esquema que no está en la lista blanca pierden el ancla.
 */

import { lexer } from "./vendor/marked.esm.js"

/** @typedef {(tag: string, props?: Record<string, string>, children?: Node[]) => Node} CreateElement */
/** @typedef {CreateElement & { text: (value: string) => Node }} Create */

/** Esquemas que un enlace del transcript puede usar. `#` cubre los anclajes locales. */
const SAFE_HREF = /^(?:https?:\/\/|mailto:|#)/i

/**
 * Referencia a una superficie A2UI congelada dentro del texto: `@ui:<surfaceId>` (corte 5, D296).
 *
 * Es la otra mitad del chip del composer de la composición `web-a2ui`: allí se crea, y aquí se pinta
 * el mismo token como una marca legible en el transcript. El id lo acota la expresión —un prefijo
 * sin id sigue siendo texto— y el marcado es del cliente, no HTML del modelo.
 */
const SURFACE_REF = /@ui:([A-Za-z0-9._-]+)/g

/** Un lenguaje de fence se usa como clase: solo se admite lo que no puede escapar del atributo. */
const UNSAFE_LANG = /[^A-Za-z0-9_+-]/g
const MAX_LANG = 24

/**
 * Convierte un texto en markdown a una lista de nodos.
 *
 * Un texto vacío o solo con espacios no produce nodos; el transcript no necesita un párrafo hueco.
 *
 * @param {string} text
 * @param {Create} create
 * @returns {Node[]}
 */
export function markdownNodes(text, create) {
  const source = typeof text === "string" ? text : ""
  if (source.trim() === "") return []
  return blocks(lexer(source), create)
}

/**
 * Recorre una lista de tokens de bloque y devuelve sus nodos.
 *
 * @param {readonly unknown[] | undefined} tokens
 * @param {Create} create
 * @returns {Node[]}
 */
function blocks(tokens, create) {
  const nodes = []
  for (const token of tokens ?? []) nodes.push(...blockNode(token, create))
  return nodes
}

/**
 * Un token de bloque. Lo que no se reconoce se degrada a texto con su `raw`: se pierde el formato,
 * nunca el contenido. `space` y `def` no pintan nada: son separadores y definiciones de referencia
 * que marked ya resolvió en los tokens de enlace.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node[]}
 */
function blockNode(token, create) {
  switch (token.type) {
    case "space":
    case "def":
      return []
    case "paragraph":
      return [create("p", {}, inline(token.tokens, create))]
    // Un `text` de bloque aparece dentro de los ítems de lista y lleva los nodos inline.
    case "text":
      return hasTokens(token.tokens)
        ? inline(token.tokens, create)
        : [create.text(textValue(token))]
    case "heading":
      return [create(`h${headingDepth(token.depth)}`, {}, inline(token.tokens, create))]
    case "blockquote":
      return [create("blockquote", {}, blocks(token.tokens, create))]
    case "list":
      return [listNode(token, create)]
    case "list_item":
      return [listItemNode(token, create)]
    case "checkbox":
      return [checkboxNode(token, create)]
    case "code":
    case "fences":
      return [codeNode(token, create)]
    case "hr":
      return [create("hr")]
    case "table":
      return [tableNode(token, create)]
    default:
      return [create.text(textValue(token))]
  }
}

/**
 * Recorre una lista de tokens inline y devuelve sus nodos.
 *
 * @param {readonly unknown[] | undefined} tokens
 * @param {Create} create
 * @returns {Node[]}
 */
function inline(tokens, create) {
  const nodes = []
  for (const token of tokens ?? []) nodes.push(...inlineNode(token, create))
  return nodes
}

/**
 * Un token inline. Igual que en bloque: lo desconocido es texto, y `html` jamás se parsea.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node[]}
 */
function inlineNode(token, create) {
  switch (token.type) {
    case "text":
    case "escape":
    // El HTML crudo del modelo no entra en el pipeline: se pinta literal, como texto.
    case "html":
      return surfaceRefNodes(textValue(token), create)
    case "strong":
      return [create("strong", {}, inline(token.tokens, create))]
    case "em":
      return [create("em", {}, inline(token.tokens, create))]
    case "del":
      return [create("del", {}, inline(token.tokens, create))]
    case "codespan":
      return [create("code", {}, [create.text(textValue(token))])]
    case "br":
      return [create("br")]
    case "link":
      return linkNode(token, create)
    // Las imágenes quedan fuera de este corte: se pinta el texto alternativo, nunca un `<img>`.
    case "image":
      return [create("span", { class: "md-image" }, [create.text(textValue(token))])]
    case "checkbox":
      return [checkboxNode(token, create)]
    default:
      return [create.text(textValue(token))]
  }
}

/**
 * Enlace: el `href` solo pasa la lista blanca de esquemas. Si no la pasa, el enlace se degrada a
 * sus hijos para no perder el texto visible, y sin ancla.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node[]}
 */
function linkNode(token, create) {
  const children = inline(token.tokens, create)
  const href = typeof token.href === "string" ? token.href : ""
  if (!SAFE_HREF.test(href)) {
    return children.length > 0 ? children : [create.text(textValue(token))]
  }
  const props = { href, target: "_blank", rel: "noopener noreferrer" }
  if (typeof token.title === "string" && token.title !== "") props.title = token.title
  return [create("a", props, children)]
}

/**
 * Un ítem de lista; el checkbox de una task list llega como token propio y se pinta inerte.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node}
 */
function listItemNode(token, create) {
  return create("li", {}, blocks(token.tokens, create))
}

/**
 * Checkbox de task list: deshabilitado y sin `name`, así que no entra en ningún formulario.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node}
 */
function checkboxNode(token, create) {
  const props = { type: "checkbox", class: "md-task", disabled: "" }
  if (token.checked === true) props.checked = ""
  return create("input", props)
}

/**
 * Lista ordenada o no. `start` solo se emite cuando es distinto de 1, que es el valor por defecto
 * del navegador.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node}
 */
function listNode(token, create) {
  const ordered = token.ordered === true
  const props = {}
  if (ordered && typeof token.start === "number" && token.start !== 1) {
    props.start = String(token.start)
  }
  return create(ordered ? "ol" : "ul", props, blocks(token.items, create))
}

/**
 * Bloque de código con su lenguaje como clase (`language-js`), sin resaltado. El lenguaje se
 * sanea porque acaba en un atributo; el cuerpo va como nodo de texto.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node}
 */
function codeNode(token, create) {
  const raw = typeof token.lang === "string" ? token.lang : ""
  const language = raw.replace(UNSAFE_LANG, "").slice(0, MAX_LANG)
  const props = language === "" ? {} : { class: `language-${language}` }
  return create("pre", {}, [create("code", props, [create.text(textValue(token))])])
}

/**
 * Tabla GFM dentro de un contenedor que permite scroll horizontal. La alineación va como clase
 * porque la CSP bloquea `style` en línea.
 *
 * @param {Record<string, unknown>} token
 * @param {Create} create
 * @returns {Node}
 */
function tableNode(token, create) {
  const header = Array.isArray(token.header) ? token.header : []
  const rows = Array.isArray(token.rows) ? token.rows : []
  const head = create(
    "thead",
    {},
    [
      create(
        "tr",
        {},
        header.map((cell, index) => cellNode(cell, "th", token.align, index, create)),
      ),
    ],
  )
  const body = rows.length === 0 ? [] : [
    create(
      "tbody",
      {},
      rows.map((row) =>
        create(
          "tr",
          {},
          (Array.isArray(row) ? row : []).map((cell, index) =>
            cellNode(cell, "td", token.align, index, create)
          ),
        )
      ),
    ),
  ]
  return create("div", { class: "md-table" }, [create("table", {}, [head, ...body])])
}

/**
 * Una celda: la alineación declarada por la celda manda sobre la de la tabla.
 *
 * @param {Record<string, unknown>} cell
 * @param {"th" | "td"} tag
 * @param {unknown} align
 * @param {number} index
 * @param {Create} create
 * @returns {Node}
 */
function cellNode(cell, tag, align, index, create) {
  const value = cell.align ?? (Array.isArray(align) ? align[index] : undefined)
  const props = value === "left" || value === "center" || value === "right"
    ? { class: `md-align-${value}` }
    : {}
  return create(tag, props, inline(cell.tokens, create))
}

/**
 * Profundidad de título acotada a la que admiten `h1`–`h6`.
 *
 * @param {unknown} depth
 * @returns {number}
 */
function headingDepth(depth) {
  const value = typeof depth === "number" ? Math.trunc(depth) : 1
  return Math.min(6, Math.max(1, value))
}

/**
 * ¿El token trae tokens inline? Un `text` de bloque los trae; si no, su `text` ya está resuelto.
 *
 * @param {unknown} tokens
 * @returns {boolean}
 */
function hasTokens(tokens) {
  return Array.isArray(tokens) && tokens.length > 0
}

/**
 * Texto de un token, con las referencias `@ui:` convertidas en marcas.
 *
 * Solo se parte el texto: el resto de tokens (código, enlaces, HTML en crudo) se pinta tal cual, así
 * que un `@ui:` dentro de un fragmento de código no se convierte en marca.
 *
 * @param {string} text
 * @param {Create} create
 * @returns {Node[]}
 */
function surfaceRefNodes(text, create) {
  if (!text.includes("@ui:")) return [create.text(text)]
  const nodes = []
  let last = 0
  for (const match of text.matchAll(SURFACE_REF)) {
    const index = match.index ?? 0
    if (index > last) nodes.push(create.text(text.slice(last, index)))
    nodes.push(create("span", { class: "md-surface-ref", title: "superficie congelada" }, [
      create.text(match[0]),
    ]))
    last = index + match[0].length
  }
  if (last < text.length) nodes.push(create.text(text.slice(last)))
  return nodes
}

/**
 * Texto plano de un token: `text` cuando existe y, si no, el `raw` original.
 *
 * @param {Record<string, unknown>} token
 * @returns {string}
 */
function textValue(token) {
  if (typeof token.text === "string") return token.text
  if (typeof token.raw === "string") return token.raw
  return ""
}
