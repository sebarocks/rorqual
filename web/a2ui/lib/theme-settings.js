/**
 * Selector general de temas del contrato v2 (`@rorqual/webui`, D297, D318).
 *
 * Pinta las paletas del contrato v2 con su procedencia, muestras de color compatibles con
 * CSP (`data-tema` + `data-theme`, sin estilos inline) y selector de modo Sistema / Claro / Oscuro,
 * delegando la persistencia y aplicación en `globalThis.rorqualTheme` (`/lib/theme.js`).
 */

/**
 * Texto de procedencia de una paleta del catálogo.
 *
 * @param {{ readonly official?: boolean; readonly attribution?: string; readonly basedOn?: { readonly name: string; readonly author: string; readonly license: string } }} entry
 * @returns {string}
 */
export function themeSourceLabel(entry) {
  if (typeof entry.attribution === "string" && entry.attribution !== "") return entry.attribution
  if (entry.official === true) return "paleta propia"
  if (entry.basedOn === undefined) return "derivado no oficial"
  return `derivado no oficial de ${entry.basedOn.name} · ${entry.basedOn.author} · ${entry.basedOn.license}`
}

/**
 * Etiqueta del estado activo (`Activo: <nombre> · claro|oscuro[ (sistema)]`).
 *
 * @param {readonly { readonly id: string; readonly name: string }[]} themes
 * @param {{ readonly tema: string; readonly mode: string; readonly preference?: string }} active
 * @returns {string}
 */
export function activeThemeSummary(themes, active) {
  const nombre = themes.find((entry) => entry.id === active.tema)?.name ?? active.tema
  const modeLabel = active.mode === "dark" ? "oscuro" : "claro"
  const suffix = active.preference === "system" ? " (sistema)" : ""
  return `Activo: ${nombre} · ${modeLabel}${suffix}`
}

/**
 * Pinta las tarjetas de paleta (con swatches), el selector de modo y el resumen activo.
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
  const activePreference = active.preference ?? active.mode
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
          const current = theme.actual()
          theme.definir(entry.id, current.preference ?? current.mode)
          rerender()
        },
      }, [
        make("span", { class: "theme-card-head" }, [
          make("span", { class: "theme-card-name", text: entry.name }),
          make("span", {
            class: "theme-swatches",
            "data-tema": entry.id,
            "data-theme": active.mode,
            "aria-hidden": "true",
          }, [
            make("span", { class: "theme-swatch theme-swatch--canvas" }),
            make("span", { class: "theme-swatch theme-swatch--surface" }),
            make("span", { class: "theme-swatch theme-swatch--accent" }),
            make("span", { class: "theme-swatch theme-swatch--ink" }),
          ]),
        ]),
        make("span", { class: "theme-card-source", text: themeSourceLabel(entry) }),
        make("span", { class: "theme-card-check", text: entry.id === active.tema ? "activo" : "" }),
      ])
    ),
  )

  options.mode.replaceChildren(
    ...[
      { id: "system", label: "Sistema" },
      { id: "light", label: "Claro" },
      { id: "dark", label: "Oscuro" },
    ].map((entry) =>
      make("button", {
        type: "button",
        class: "theme-mode-btn",
        "aria-pressed": entry.id === activePreference ? "true" : "false",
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
