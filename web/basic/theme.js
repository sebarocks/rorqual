/**
 * Tema del cliente `web-basic` (D297).
 *
 * El cliente se sirve con CSP `script-src 'self'`: no hay scripts en línea, así que este archivo
 * clásico se carga en el `<head>` y aplica la paleta guardada **antes del primer pintado**. `app.js`
 * usa `globalThis.rorqualTheme` para pintar la pestaña Tema; el estado no viaja al servidor.
 *
 * La paleta y el modo son independientes, como el contrato v2: `data-tema` elige la paleta —los
 * colores viven en `themes.css`, copia generada del contrato— y `data-theme` el modo. Las claves de
 * `localStorage` son las del kit (`rorqual-tema` para la paleta) y una propia para el modo.
 */
;(function (global) {
  const TEMA_KEY = "rorqual-tema"
  const MODO_KEY = "rorqual-tema-modo"
  const FALLBACK_TEMAS = ["classic", "zenbones", "nord", "catppuccin", "rosepine"]
  const MODOS = ["light", "dark"]

  /**
   * Ids del catálogo generado; antes de que `themes.js` cargue queda la lista del contrato v2.
   *
   * No se rechaza una paleta futura guardada por no estar en la lista: en el arranque el catálogo
   * todavía no está y el CSS decide si el tema existe.
   */
  function temario() {
    const catalogo = global.RORQUAL_TEMAS
    const themes = catalogo && Array.isArray(catalogo.themes) ? catalogo.themes : []
    const ids = themes
      .map((tema) => tema && tema.id)
      .filter((id) => typeof id === "string" && id !== "")
    return ids.length > 0 ? ids : FALLBACK_TEMAS
  }

  function leer(key) {
    try {
      return global.localStorage?.getItem(key)
    } catch {
      return undefined
    }
  }

  function guardar(key, value) {
    try {
      global.localStorage?.setItem(key, value)
    } catch {
      // En modo privado no hay persistencia: el tema vale para esta página.
    }
  }

  function prefiereOscuro() {
    try {
      return global.matchMedia?.("(prefers-color-scheme: dark)").matches === true
    } catch {
      return false
    }
  }

  function normalizarTema(value) {
    if (typeof value !== "string" || value === "") return "classic"
    if (temario().includes(value)) return value
    if (global.RORQUAL_TEMAS === undefined && /^[a-z][a-z0-9-]*$/.test(value)) return value
    return "classic"
  }

  function normalizarModo(value) {
    return MODOS.includes(value) ? value : prefiereOscuro() ? "dark" : "light"
  }

  function aplicar(tema, modo) {
    const root = global.document.documentElement
    root.dataset.tema = normalizarTema(tema)
    root.dataset.theme = normalizarModo(modo)
  }

  /** Par vigente, leído del DOM: es la fuente de verdad después de aplicar. */
  function actual() {
    const root = global.document.documentElement
    return { tema: normalizarTema(root.dataset.tema), mode: normalizarModo(root.dataset.theme) }
  }

  function definir(tema, modo) {
    aplicar(tema, modo)
    const next = actual()
    guardar(TEMA_KEY, next.tema)
    guardar(MODO_KEY, next.mode)
  }

  aplicar(leer(TEMA_KEY), leer(MODO_KEY))

  global.rorqualTheme = Object.freeze({
    TEMA_KEY,
    MODO_KEY,
    temario,
    normalizarTema,
    normalizarModo,
    actual,
    definir,
  })
})(globalThis)
