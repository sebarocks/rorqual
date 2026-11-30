/**
 * Pruebas puras del mapper de markdown (M22, D183).
 *
 * El mapper recibe la fábrica de nodos, así que aquí se usa una que construye objetos planos: no
 * hay DOM, ni navegador, ni `textContent`. Lo que se comprueba es la forma del árbol —qué etiqueta,
 * con qué atributos, con qué texto— y, sobre todo, que del modelo no pueda salir un elemento que
 * este módulo no haya decidido.
 */
import { assertEquals, assertExists } from "@std/assert"
import { lexer } from "../basic/lib/vendor/marked.esm.js"
import { markdownNodes } from "../basic/lib/markdown.js"

/** Un nodo del árbol falso: o texto, o un elemento con props y hijos. */
type Fake = { text: string } | { tag: string; props: Record<string, string>; children: Fake[] }

/** Fábrica de nodos para las pruebas; la misma forma que `el()` del shell. */
function create(tag: string, props: Record<string, string> = {}, children: Fake[] = []): Fake {
  return { tag, props, children }
}
create.text = (value: string): Fake => ({ text: value })

/** Renderiza markdown con la fábrica falsa. */
function render(markdown: string): Fake[] {
  const factory = create as unknown as Parameters<typeof markdownNodes>[1]
  return markdownNodes(markdown, factory) as unknown as Fake[]
}

/** Texto plano de un nodo. */
function plainOf(node: Fake): string {
  return "text" in node ? node.text : node.children.map(plainOf).join("")
}

/** Texto plano de una lista de nodos. */
function plain(nodes: Fake[]): string {
  return nodes.map(plainOf).join("")
}

/** Todos los elementos, en profundidad, con la etiqueta pedida. */
function findAll(nodes: Fake[], tag: string): Array<Extract<Fake, { tag: string }>> {
  const found: Array<Extract<Fake, { tag: string }>> = []
  for (const node of nodes) {
    if ("text" in node) continue
    if (node.tag === tag) found.push(node)
    found.push(...findAll(node.children, tag))
  }
  return found
}

/** Todas las etiquetas del árbol, sin repetir. */
function tags(nodes: Fake[]): string[] {
  const seen = new Set<string>()
  for (const node of nodes) {
    if ("text" in node) continue
    seen.add(node.tag)
    for (const child of tags(node.children)) seen.add(child)
  }
  return [...seen]
}

Deno.test("markdown: un texto vacío no produce nodos", () => {
  assertEquals(render(""), [])
  assertEquals(render("  \n\n  "), [])
})

Deno.test("markdown: un párrafo es un solo nodo con su texto", () => {
  const nodes = render("hola mundo")
  assertEquals(nodes.length, 1)
  const paragraph = findAll(nodes, "p")
  assertEquals(paragraph.length, 1)
  assertEquals(plain(nodes), "hola mundo")
})

Deno.test("markdown: el salto de línea simple se conserva como texto", () => {
  // El cliente de hoy preserva los saltos con `pre-wrap`; el mapper no los convierte en `<br>`.
  const nodes = render("uno\ndos")
  assertEquals(plain(nodes), "uno\ndos")
  assertEquals(findAll(nodes, "br").length, 0)
})

Deno.test("markdown: una línea en blanco separa párrafos", () => {
  const nodes = render("uno\n\ndos")
  assertEquals(findAll(nodes, "p").length, 2)
  assertEquals(plain(nodes), "unodos")
})

Deno.test("markdown: el énfasis anidado conserva la jerarquía", () => {
  const nodes = render("**fuerte y *matiz***")
  const strong = findAll(nodes, "strong")
  assertEquals(strong.length, 1)
  assertEquals(findAll(strong[0]!.children, "em").length, 1)
  assertEquals(plain(nodes), "fuerte y matiz")
})

Deno.test("markdown: el tachado de GFM y el código inline", () => {
  const nodes = render("~~viejo~~ y `code`")
  assertEquals(findAll(nodes, "del").length, 1)
  const code = findAll(nodes, "code")
  assertEquals(code.length, 1)
  assertEquals(plain(code[0]!.children), "code")
})

Deno.test("markdown: un fence con lenguaje lleva la clase", () => {
  const nodes = render("```js\nconst x = 1\n```")
  const pre = findAll(nodes, "pre")
  assertEquals(pre.length, 1)
  const code = findAll(pre[0]!.children, "code")
  assertEquals(code[0]!.props.class, "language-js")
  assertEquals(plain(code[0]!.children), "const x = 1")
})

Deno.test("markdown: un fence sin lenguaje no lleva clase", () => {
  const nodes = render("```\nsin lenguaje\n```")
  const code = findAll(findAll(nodes, "pre")[0]!.children, "code")
  assertEquals(code[0]!.props.class, undefined)
})

Deno.test("markdown: un fence sin cerrar no pierde el contenido", () => {
  const nodes = render("```js\nconst x = 1")
  assertEquals(findAll(nodes, "pre").length, 1)
  assertEquals(plain(nodes), "const x = 1")
})

Deno.test("markdown: el código sangrado también es un bloque de código", () => {
  const nodes = render("    sangrado")
  assertEquals(findAll(nodes, "pre").length, 1)
  assertEquals(plain(nodes), "sangrado")
})

Deno.test("markdown: listas no ordenadas, anidadas y ordenadas con start", () => {
  const nested = render("- uno\n  - dos")
  const outer = findAll(nested, "ul")[0]!
  assertEquals(findAll(outer.children, "ul").length, 1)
  assertEquals(findAll(nested, "li").length, 2)

  assertEquals(findAll(render("1. uno"), "ol")[0]!.props.start, undefined)
  assertEquals(findAll(render("3. tres"), "ol")[0]!.props.start, "3")
})

Deno.test("markdown: la cita y la regla horizontal", () => {
  const nodes = render("> cita")
  assertEquals(findAll(nodes, "blockquote").length, 1)
  assertEquals(findAll(nodes, "p").length, 1)
  assertEquals(plain(nodes), "cita")
  assertEquals(findAll(render("---"), "hr").length, 1)
})

Deno.test("markdown: la tabla GFM alinea por clase, no por style", () => {
  const nodes = render("| a | b |\n| :- | -: |\n| 1 | 2 |")
  const table = findAll(nodes, "table")[0]!
  assertExists(table)
  const header = findAll(table.children, "th")
  assertEquals(header[0]!.props.class, "md-align-left")
  assertEquals(header[1]!.props.class, "md-align-right")
  const cells = findAll(table.children, "td")
  assertEquals(cells.length, 2)
  assertEquals(findAll(nodes, "div")[0]!.props.class, "md-table")
})

Deno.test("markdown: un enlace seguro lleva href, target y rel", () => {
  const nodes = render('[ejemplo](https://e.com "título")')
  const anchor = findAll(nodes, "a")[0]!
  assertEquals(anchor.props.href, "https://e.com")
  assertEquals(anchor.props.target, "_blank")
  assertEquals(anchor.props.rel, "noopener noreferrer")
  assertEquals(anchor.props.title, "título")
  assertEquals(plain(nodes), "ejemplo")
})

Deno.test("markdown: los esquemas fuera de la lista blanca pierden el ancla", () => {
  for (const href of ["javascript:alert(1)", "data:text/html,x", "vbscript:x", "//e.com"]) {
    const nodes = render(`[x](${href})`)
    assertEquals(findAll(nodes, "a").length, 0, href)
    assertEquals(plain(nodes), "x", href)
  }
  assertEquals(findAll(render("[ancla](#seccion)"), "a").length, 1)
  assertEquals(findAll(render("[correo](mailto:a@b.c)"), "a").length, 1)
})

Deno.test("markdown: el HTML crudo del modelo se pinta como texto", () => {
  const nodes = render("<b>no</b> <img src=x onerror=alert(1)>")
  assertEquals(findAll(nodes, "b").length, 0)
  assertEquals(findAll(nodes, "img").length, 0)
  assertEquals(plain(nodes), "<b>no</b> <img src=x onerror=alert(1)>")
})

Deno.test("markdown: el escape de markdown no se interpreta", () => {
  const nodes = render("\\*no es énfasis\\*")
  assertEquals(findAll(nodes, "em").length, 0)
  assertEquals(plain(nodes), "*no es énfasis*")
})

Deno.test("markdown: la task list pinta un checkbox inerte", () => {
  const nodes = render("- [x] hecha\n- [ ] pendiente")
  const boxes = findAll(nodes, "input")
  assertEquals(boxes.length, 2)
  assertEquals(boxes[0]!.props.type, "checkbox")
  assertEquals(boxes[0]!.props.disabled, "")
  assertEquals(boxes[0]!.props.checked, "")
  assertEquals(boxes[1]!.props.checked, undefined)
  assertEquals(boxes[0]!.props.name, undefined)
  assertEquals(plain(nodes), "hechapendiente")
})

Deno.test("markdown: la imagen se queda en su texto alternativo", () => {
  const nodes = render("![el alt](https://e.com/i.png)")
  assertEquals(findAll(nodes, "img").length, 0)
  const span = findAll(nodes, "span")[0]!
  assertEquals(span.props.class, "md-image")
  assertEquals(plain(nodes), "el alt")
})

Deno.test("markdown: las definiciones de referencia no se pintan y el enlace resuelve", () => {
  const nodes = render("[ref]: https://e.com\n\nTexto con [ref].")
  assertEquals(plain(nodes), "Texto con ref.")
  assertEquals(findAll(nodes, "a")[0]!.props.href, "https://e.com")
})

Deno.test("markdown: CRLF no rompe los bloques", () => {
  const nodes = render("uno\r\n\r\ndos")
  assertEquals(findAll(nodes, "p").length, 2)
  assertEquals(plain(nodes), "unodos")
})

Deno.test("markdown: del modelo no sale ningún elemento que el mapper no decida", () => {
  const nodes = render(
    "# t\n\n**f** *e* ~~d~~ `c`\n\n- [x] tarea\n\n> cita\n\n| a |\n| - |\n| 1 |\n\n" +
      "```js\nx\n```\n\n[enlace](https://e.com) ![alt](https://e.com/i.png) <script>x</script>",
  )
  const allowed = new Set([
    "p",
    "h1",
    "strong",
    "em",
    "del",
    "code",
    "pre",
    "ul",
    "ol",
    "li",
    "input",
    "blockquote",
    "table",
    "thead",
    "tbody",
    "tr",
    "th",
    "td",
    "div",
    "a",
    "span",
  ])
  for (const tag of tags(nodes)) {
    assertEquals(allowed.has(tag), true, `etiqueta inesperada: ${tag}`)
  }
})

Deno.test("markdown: el contrato de tokens de marked no cambió", () => {
  // Si un bump de marked cambia la forma de los tokens, esta prueba falla antes que el mapper.
  const tokens = lexer([
    "```ts",
    "x",
    "```",
    "",
    "| a |",
    "| :- |",
    "| 1 |",
    "",
    "- [x] hecha",
    "",
    "~~d~~ ![alt](https://e.com/i.png) [x](https://e.com)",
  ].join("\n")) as Array<Record<string, unknown>>

  const code = tokens.find((token) => token.type === "code")!
  assertEquals(typeof code.lang, "string")
  assertEquals(typeof code.text, "string")

  const table = tokens.find((token) => token.type === "table")!
  const header = (table.header as Array<Record<string, unknown>>)[0]!
  assertEquals(header.align, "left")

  const list = tokens.find((token) => token.type === "list")!
  const item = (list.items as Array<Record<string, unknown>>)[0]!
  assertEquals(item.task, true)
  const checkbox = (item.tokens as Array<Record<string, unknown>>).find(
    (token) => token.type === "checkbox",
  )!
  assertEquals(checkbox.checked, true)

  const paragraph = tokens.find((token) => token.type === "paragraph")!
  const inline = paragraph.tokens as Array<Record<string, unknown>>
  assertEquals(inline.find((token) => token.type === "del") !== undefined, true)
  assertEquals(typeof inline.find((token) => token.type === "image")!.text, "string")
  assertEquals(typeof inline.find((token) => token.type === "link")!.href, "string")
})

Deno.test("markdown: una referencia @ui: se pinta como marca, no como HTML", () => {
  const nodes = render("Repite «@ui:order-card» pero compacta")
  const marks = findAll(nodes, "span")
  assertEquals(marks.length, 1)
  assertEquals(marks[0]?.props.class, "md-surface-ref")
  assertEquals(plain(marks[0]?.children ?? []), "@ui:order-card")
  // El resto del texto queda intacto alrededor de la marca.
  assertEquals(plain(nodes), "Repite «@ui:order-card» pero compacta")
})

Deno.test("markdown: un @ui: sin id o dentro de código sigue siendo texto", () => {
  assertEquals(findAll(render("el prefijo @ui: suelto"), "span").length, 0)
  const coded = render("`@ui:order-card`")
  assertEquals(findAll(coded, "span").length, 0)
  assertEquals(plain(coded), "@ui:order-card")
  // Un id con caracteres fuera del alfabeto de superficies no se marca.
  assertEquals(findAll(render("@ui:<script>"), "span").length, 0)
})
