/**
 * Pestañas de una ventana de Ajustes.
 *
 * Cada pestaña es un `botón` con `role="tab"` y su panel asociado. La selección mueve
 * `aria-selected`, `tabindex` y `hidden`, y las flechas recorren las pestañas con el foco, como el
 * patrón de pestañas verticales. El contenido de cada panel lo aporta el cliente.
 *
 * @typedef {{ tab: HTMLButtonElement, panel: HTMLElement }} SettingsTabEntry
 * @typedef {Record<string, SettingsTabEntry>} SettingsTabs
 *
 * @param {{ tabs: SettingsTabs, onSelect?: (name: string) => void }} options
 */
export function createSettingsTabs({ tabs, onSelect = () => {} }) {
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
    if (focus) tabs[name].tab.focus()
    onSelect(name)
  }

  const onKeyDown = (event) => {
    const forward = event.key === "ArrowDown" || event.key === "ArrowRight"
    const backward = event.key === "ArrowUp" || event.key === "ArrowLeft"
    if (!forward && !backward) return
    event.preventDefault()
    const index = names.indexOf(active)
    const next = (index + (forward ? 1 : -1) + names.length) % names.length
    select(names[next], true)
  }

  for (const name of names) {
    tabs[name].tab.addEventListener("click", () => select(name))
    tabs[name].tab.addEventListener("keydown", onKeyDown)
  }

  return {
    select,
    active: () => active,
  }
}
