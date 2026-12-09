/**
 * Pruebas unitarias de los módulos compartidos de `@rorqual/webui`: panel de temas y botón de
 * copia para bloques de código en markdown (D318).
 */
import { assert, assertEquals } from "@std/assert"
import { copyCodeText, enhanceCodeBlocks, extractCodeLanguage } from "../ui/lib/code-copy.js"
import { activeThemeSummary, renderThemePanel, themeSourceLabel } from "../ui/lib/theme-settings.js"

/** Nodo DOM mínimo para probar sin navegador ni JSDOM. */
interface FakeNode {
  readonly tag: string
  className: string
  type?: string
  textContent: string
  parentNode: FakeNode | null
  readonly parentElement: FakeNode | null
  readonly children: FakeNode[]
  readonly attrs: Record<string, string>
  readonly listeners: Record<string, Array<() => unknown>>
  readonly classList: { contains(name: string): boolean }
  readonly ownerDocument?: FakeDocument
  setAttribute(name: string, value: string): void
  getAttribute(name: string): string | null
  removeAttribute(name: string): void
  addEventListener(event: string, fn: () => unknown): void
  append(...items: Array<FakeNode | string>): void
  replaceChildren(...items: FakeNode[]): void
  insertBefore(node: FakeNode, ref: FakeNode): void
  querySelector(selector: string): FakeNode | null
  querySelectorAll(selector: string): FakeNode[]
}

interface FakeDocument {
  createElement(tag: string): FakeNode
}

function makeFakeDoc(): FakeDocument {
  const doc: FakeDocument = {
    createElement(tag: string): FakeNode {
      const node: FakeNode = {
        tag,
        className: "",
        textContent: "",
        parentNode: null,
        get parentElement() {
          return this.parentNode
        },
        children: [],
        attrs: {},
        listeners: {},
        classList: {
          contains(name: string) {
            return node.className.split(/\s+/).includes(name)
          },
        },
        ownerDocument: doc,
        setAttribute(name, value) {
          this.attrs[name] = value
          if (name === "class") this.className = value
        },
        getAttribute(name) {
          if (name === "class") return this.attrs.class ?? (this.className || null)
          return this.attrs[name] ?? null
        },
        removeAttribute(name) {
          delete this.attrs[name]
        },
        addEventListener(event, fn) {
          this.listeners[event] ??= []
          this.listeners[event]!.push(fn)
        },
        append(...items) {
          for (const item of items) {
            if (typeof item === "string") {
              this.textContent += item
              continue
            }
            if (item.parentNode !== null) {
              const idx = item.parentNode.children.indexOf(item)
              if (idx >= 0) item.parentNode.children.splice(idx, 1)
            }
            item.parentNode = this
            this.children.push(item)
          }
        },
        replaceChildren(...items) {
          this.children.length = 0
          this.append(...items)
        },
        insertBefore(child, ref) {
          const idx = this.children.indexOf(ref)
          if (idx < 0) throw new Error("ref not found")
          child.parentNode = this
          this.children.splice(idx, 0, child)
        },
        querySelector(selector) {
          return this.querySelectorAll(selector)[0] ?? null
        },
        querySelectorAll(selector) {
          const found: FakeNode[] = []
          const walk = (parent: FakeNode) => {
            for (const child of parent.children) {
              if (child.tag === selector) found.push(child)
              walk(child)
            }
          }
          walk(this)
          return found
        },
      }
      return node
    },
  }
  return doc
}

Deno.test("webui theme-settings: etiquetas de procedencia y resumen activo", () => {
  assertEquals(themeSourceLabel({ official: true }), "paleta propia")
  assertEquals(themeSourceLabel({ official: false }), "derivado no oficial")
  assertEquals(
    themeSourceLabel({
      official: false,
      basedOn: { name: "Nord", author: "Arctic Ice Studio", license: "MIT" },
    }),
    "derivado no oficial de Nord · Arctic Ice Studio · MIT",
  )
  const themes = [
    { id: "classic", name: "Classic" },
    { id: "nord", name: "Nord" },
  ]
  assertEquals(activeThemeSummary(themes, { tema: "nord", mode: "dark" }), "Activo: Nord · oscuro")
  assertEquals(
    activeThemeSummary(themes, { tema: "classic", mode: "light" }),
    "Activo: Classic · claro",
  )
})

Deno.test("webui theme-settings: renderThemePanel pinta paletas, cambia estado y persiste", () => {
  const doc = makeFakeDoc()
  const grid = doc.createElement("div")
  const mode = doc.createElement("div")
  const current = doc.createElement("p")

  let state = { tema: "classic", mode: "light" }
  const calls: Array<{ tema: string; mode: string }> = []
  const fakeTheme = {
    temario: () => ["classic", "nord"],
    actual: () => ({ ...state }),
    definir: (tema: string, nextMode: string) => {
      state = { tema, mode: nextMode }
      calls.push({ tema, mode: nextMode })
    },
  }
  const catalogo = {
    themes: [
      { id: "classic", name: "Classic", official: true },
      {
        id: "nord",
        name: "Nord",
        official: false,
        basedOn: { name: "Nord", author: "Arctic Ice Studio", license: "MIT" },
      },
    ],
  }
  const createElement = (
    tag: string,
    props: Record<string, unknown> = {},
    children: unknown[] = [],
  ) => {
    const node = doc.createElement(tag)
    for (const [key, value] of Object.entries(props)) {
      if (key === "text") node.textContent = String(value)
      else if (key === "onclick" && typeof value === "function") {
        node.addEventListener("click", value as () => unknown)
      } else if (value !== undefined) node.setAttribute(key, String(value))
    }
    for (const child of children) {
      if (typeof child === "string") node.append(child)
      else if (child !== undefined && child !== null) node.append(child as FakeNode)
    }
    return node
  }

  type ThemePanelOptions = Parameters<typeof renderThemePanel>[0]
  renderThemePanel({
    grid: grid as unknown as ThemePanelOptions["grid"],
    mode: mode as unknown as ThemePanelOptions["mode"],
    current: current as unknown as ThemePanelOptions["current"],
    theme: fakeTheme as unknown as ThemePanelOptions["theme"],
    catalogo: catalogo as unknown as ThemePanelOptions["catalogo"],
    createElement: createElement as unknown as ThemePanelOptions["createElement"],
  })

  assertEquals(grid.children.length, 2)
  assertEquals(grid.children[0]!.getAttribute("aria-pressed"), "true")
  assertEquals(grid.children[1]!.getAttribute("aria-pressed"), "false")
  assertEquals(mode.children.length, 2)
  assertEquals(current.textContent, "Activo: Classic · claro")

  // Al elegir Nord conserva el modo claro.
  grid.children[1]!.listeners.click![0]!()
  assertEquals(calls[0], { tema: "nord", mode: "light" })
  assertEquals(grid.children[1]!.getAttribute("aria-pressed"), "true")
  assertEquals(current.textContent, "Activo: Nord · claro")

  // Al elegir Oscuro conserva la paleta Nord.
  mode.children[1]!.listeners.click![0]!()
  assertEquals(calls[1], { tema: "nord", mode: "dark" })
  assertEquals(mode.children[1]!.getAttribute("aria-pressed"), "true")
  assertEquals(current.textContent, "Activo: Nord · oscuro")
})

Deno.test("webui code-copy: extrae el lenguaje y copia con manejo de errores", async () => {
  assertEquals(extractCodeLanguage("language-ts"), "ts")
  assertEquals(extractCodeLanguage("foo language-c++ bar"), "c++")
  assertEquals(extractCodeLanguage(""), "")
  assertEquals(extractCodeLanguage(null), "")

  const copied: string[] = []
  assertEquals(
    await copyCodeText("const x = 1", {
      writeText: (value) => {
        copied.push(value)
        return Promise.resolve()
      },
    }),
    true,
  )
  assertEquals(copied, ["const x = 1"])
  assertEquals(
    await copyCodeText("x", { writeText: () => Promise.reject(new Error("denied")) }),
    false,
  )
  assertEquals(await copyCodeText("x", {}), false)
})

Deno.test("webui code-copy: envuelve <pre><code>, es idempotente y restaura la etiqueta", async () => {
  const doc = makeFakeDoc()
  const root = doc.createElement("div")
  const pre = doc.createElement("pre")
  const code = doc.createElement("code")
  code.setAttribute("class", "language-js")
  code.textContent = "console.log(42)"
  pre.append(code)
  root.append(pre)

  const copied: string[] = []
  let scheduled: (() => void) | undefined
  const opts = {
    clipboard: {
      writeText: (value: string) => {
        copied.push(value)
        return Promise.resolve()
      },
    },
    schedule: (fn: () => void) => {
      scheduled = fn
      return 1
    },
    cancel: () => {},
  }

  type CodeContainer = Parameters<typeof enhanceCodeBlocks>[0]
  enhanceCodeBlocks(root as unknown as CodeContainer, opts)
  // Segunda llamada: idempotente, no vuelve a envolver.
  enhanceCodeBlocks(root as unknown as CodeContainer, opts)

  assertEquals(root.children.length, 1)
  const wrapper = root.children[0]!
  assertEquals(wrapper.className, "md-code")
  assertEquals(wrapper.children.length, 2)
  const head = wrapper.children[0]!
  assertEquals(head.className, "md-code__head")
  assertEquals(head.children[0]!.textContent, "js")
  const button = head.children[1]!
  assertEquals(button.textContent, "Copiar")
  assertEquals(button.getAttribute("aria-label"), "Copiar código js")

  await button.listeners.click![0]!()
  assertEquals(copied, ["console.log(42)"])
  assertEquals(button.textContent, "Copiado")
  assertEquals(button.getAttribute("data-copied"), "true")
  assert(scheduled !== undefined)
  scheduled!()
  assertEquals(button.textContent, "Copiar")
  assertEquals(button.getAttribute("data-copied"), null)
})
