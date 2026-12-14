/**
 * Controlador accesible de pestañas conforme al patrón WAI-ARIA Tabs (`@rorqual/webui`).
 *
 * Gestiona `aria-selected`, `tabIndex`, `hidden` y la navegación por teclado (flechas según
 * orientación, `Home` y `End`) sobre cualquier conjunto de pares `{ tab, panel }`. No asume
 * «Ajustes» ni una estructura de ventana concreta.
 *
 * @typedef {{ tab: { setAttribute(name: string, value: string): void, tabIndex: number, focus?: () => void, addEventListener(type: string, fn: (event: unknown) => void): void, removeEventListener?: (type: string, fn: (event: unknown) => void) => void }, panel: { hidden: boolean } }} TabEntry
 * @typedef {Record<string, TabEntry>} TabMap
 *
 * @param {{
 *   readonly tabs: TabMap
 *   readonly orientation?: "vertical" | "horizontal" | "both"
 *   readonly onSelect?: (name: string) => void
 * }} options
 */
export function createTabs({ tabs, orientation = "both", onSelect = () => {} }) {
  const names = Object.keys(tabs)
  let active = names[0]

  /**
   * @param {string} name
   * @param {boolean} [focus]
   */
  const select = (name, focus = false) => {
    if (!names.includes(name)) return
    for (const key of names) {
      const { tab, panel } = tabs[key]
      const selected = key === name
      tab.setAttribute("aria-selected", selected ? "true" : "false")
      tab.tabIndex = selected ? 0 : -1
      panel.hidden = !selected
    }
    active = name
    if (focus) tabs[name].tab.focus?.()
    onSelect(name)
  }

  const onKeyDown = (event) => {
    const key = event?.key
    if (key === "Home") {
      if (names.length === 0) return
      event.preventDefault?.()
      select(names[0], true)
      return
    }
    if (key === "End") {
      if (names.length === 0) return
      event.preventDefault?.()
      select(names[names.length - 1], true)
      return
    }
    const forward = (orientation !== "horizontal" && key === "ArrowDown") ||
      (orientation !== "vertical" && key === "ArrowRight")
    const backward = (orientation !== "horizontal" && key === "ArrowUp") ||
      (orientation !== "vertical" && key === "ArrowLeft")
    if (!forward && !backward) return
    event.preventDefault?.()
    const index = names.indexOf(active)
    const next = (index + (forward ? 1 : -1) + names.length) % names.length
    select(names[next], true)
  }

  const bindings = []
  for (const name of names) {
    const onClick = () => select(name)
    tabs[name].tab.addEventListener("click", onClick)
    tabs[name].tab.addEventListener("keydown", onKeyDown)
    bindings.push([tabs[name].tab, onClick])
  }

  return {
    select,
    active: () => active,
    destroy() {
      for (const [tab, onClick] of bindings) {
        tab.removeEventListener?.("click", onClick)
        tab.removeEventListener?.("keydown", onKeyDown)
      }
    },
  }
}
