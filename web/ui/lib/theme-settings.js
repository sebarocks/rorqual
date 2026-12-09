/**
 * Panel compartido de la pestaña Tema en Ajustes (`@rorqual/webui`, D297, D318).
 *
 * Pinta las cinco paletas del contrato v2 con su procedencia y los botones de modo Claro/Oscuro,
 * delegando la persistencia y aplicación en `globalThis.rorqualTheme` (`/lib/theme.js`).
 */

/**
 * Texto de procedencia de una paleta del catálogo.
 *
 * @param {{ readonly official?: boolean; readonly basedOn?: { readonly name: string; readonly author: string; readonly license: string } }} entry
 * @returns {string}
 */
export function themeSourceLabel(entry) {
  if (entry.official === true) return "paleta propia"
  if (entry.basedOn === undefined) return "derivado no oficial"
  return `derivado no oficial de ${entry.basedOn.name} · ${entry.basedOn.author} · ${entry.basedOn.license}`
}

/**
 * Etiqueta del estado activo (`Activo: <nombre> · claro|oscuro`).
 *
 * @param {readonly { readonly id: string; readonly name: string }[]} themes
 * @param {{ readonly tema: string; readonly mode: string }} active
 * @returns {string}
 */
export function activeThemeSummary(themes, active) {
  const nombre = themes.find((entry) => entry.id === active.tema)?.name ?? active.tema
  return `Activo: ${nombre} · ${active.mode === "dark" ? "oscuro" : "claro"}`
}

/**
 * Pinta las tarjetas de paleta, el selector de modo y el resumen activo en el contenedor dado.
 *
 * @param {{
 *   readonly grid: Element
 *   readonly mode: Element
 *   readonly current: Element
 *   readonly theme?: typeof globalThis.rorqualTheme
 *   readonly catalogo?: typeof globalThis.RORQUAL_TEMAS
 *   readonly createElement?: (tag: string, props?: Record<string, unknown>, children?: unknown[]) => Node
 * }} options
 */
export function renderThemePanel(options) {
  const theme = options.theme ?? globalThis.rorqualTheme
  const catalogo = options.catalogo ?? globalThis.RORQUAL_TEMAS
  const make = options.createElement ?? defaultCreateElement

  if (theme === undefined) {
    options.grid.replaceChildren()
    options.current.textContent = "El tema no está disponible en este cliente."
    options.mode.replaceChildren()
    return
  }

  const active = theme.actual()
  const themes = Array.isArray(catalogo?.themes) && catalogo.themes.length > 0
    ? catalogo.themes
    : theme.temario().map((id) => ({ id, name: id, official: true }))

  const rerender = () => renderThemePanel(options)

  options.grid.replaceChildren(
    ...themes.map((entry) =>
      make("button", {
        type: "button",
        class: "theme-card",
        "aria-pressed": entry.id === active.tema ? "true" : "false",
        onclick: () => {
          theme.definir(entry.id, theme.actual().mode)
          rerender()
        },
      }, [
        make("span", { class: "theme-card-name", text: entry.name }),
        make("span", { class: "theme-card-source", text: themeSourceLabel(entry) }),
        make("span", { class: "theme-card-check", text: entry.id === active.tema ? "activo" : "" }),
      ])
    ),
  )

  options.mode.replaceChildren(
    ...[
      { id: "light", label: "Claro" },
      { id: "dark", label: "Oscuro" },
    ].map((entry) =>
      make("button", {
        type: "button",
        class: "theme-mode-btn",
        "aria-pressed": entry.id === active.mode ? "true" : "false",
        onclick: () => {
          theme.definir(theme.actual().tema, entry.id)
          rerender()
        },
      }, [make("span", { text: entry.label })])
    ),
  )

  options.current.textContent = activeThemeSummary(themes, active)
}

function defaultCreateElement(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === "text") node.textContent = String(value)
    else if (key === "onclick" && typeof value === "function") {
      node.addEventListener("click", value)
    } else if (value !== undefined) node.setAttribute(key, String(value))
  }
  for (const child of children) {
    if (typeof child === "string") node.append(document.createTextNode(child))
    else if (child !== undefined && child !== null) node.append(child)
  }
  return node
}
