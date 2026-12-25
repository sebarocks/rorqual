/**
 * Gestión de tema del contrato v2 (`@rorqual/webui`, D297, D318).
 *
 * Los clientes se sirven con CSP `script-src 'self'`: no hay scripts en línea, así que este archivo
 * clásico se carga en el `<head>` y aplica la paleta y el modo guardados **antes del primer
 * pintado**. Expone `globalThis.rorqualTheme` para cualquier interfaz web; el estado vive solo en
 * el navegador.
 *
 * La paleta y el modo son independientes: `data-tema` elige la paleta (`themes.css`), `data-theme`
 * el modo resuelto (`light` | `dark`) y `rorqual-tema-modo` recuerda la preferencia (`system` |
 * `light` | `dark`). Con `system` sigue en vivo a `prefers-color-scheme`.
 */
;(function (global) {
  const TEMA_KEY = "rorqual-tema"
  const MODO_KEY = "rorqual-tema-modo"
  const FALLBACK_TEMAS = ["classic", "zenbones", "nord", "catppuccin", "rosepine", "radiocity"]
  const MODOS = ["light", "dark"]
  const PREFERENCIAS = ["system", "light", "dark"]
  const listeners = new Set()

  /**
   * Ids del catálogo; antes de que `themes.js` cargue queda la lista del contrato v2.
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

  function mediaOscuro() {
    try {
      return global.matchMedia?.("(prefers-color-scheme: dark)")
    } catch {
      return undefined
    }
  }

  function prefiereOscuro() {
    return mediaOscuro()?.matches === true
  }

  function normalizarTema(value) {
    if (typeof value !== "string" || value === "") return "classic"
    if (temario().includes(value)) return value
    if (global.RORQUAL_TEMAS === undefined && /^[a-z][a-z0-9-]*$/.test(value)) return value
    return "classic"
  }

  function normalizarPreferencia(value) {
    return PREFERENCIAS.includes(value) ? value : "system"
  }

  function normalizarModo(value) {
    return MODOS.includes(value) ? value : prefiereOscuro() ? "dark" : "light"
  }

  let preferenciaActual = normalizarPreferencia(leer(MODO_KEY))

  function aplicar(tema, preferencia) {
    const root = global.document?.documentElement
    if (!root) return
    const pref = normalizarPreferencia(preferencia)
    preferenciaActual = pref
    root.dataset.tema = normalizarTema(tema)
    root.dataset.theme = normalizarModo(pref)
  }

  /** Estado vigente: paleta, modo resuelto (`light` | `dark`) y preferencia (`system` | `light` | `dark`). */
  function actual() {
    const root = global.document?.documentElement
    const tema = normalizarTema(root?.dataset?.tema)
    const mode = normalizarModo(preferenciaActual === "system" ? undefined : root?.dataset?.theme)
    return { tema, mode, preference: preferenciaActual }
  }

  function notificar() {
    const state = actual()
    for (const listener of listeners) {
      try {
        listener(state)
      } catch {
        // Un suscriptor roto no impide actualizar el resto.
      }
    }
  }

  function definir(tema, preferencia) {
    aplicar(tema, preferencia)
    const next = actual()
    guardar(TEMA_KEY, next.tema)
    guardar(MODO_KEY, next.preference)
    notificar()
  }

  function suscribir(listener) {
    if (typeof listener !== "function") return () => {}
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  aplicar(leer(TEMA_KEY), preferenciaActual)

  // Si la preferencia es `system`, sigue cambios del SO en vivo sin recargar la página.
  const media = mediaOscuro()
  if (media && typeof media.addEventListener === "function") {
    media.addEventListener("change", () => {
      if (preferenciaActual !== "system") return
      aplicar(actual().tema, "system")
      notificar()
    })
  }

  global.rorqualTheme = Object.freeze({
    TEMA_KEY,
    MODO_KEY,
    temario,
    normalizarTema,
    normalizarPreferencia,
    normalizarModo,
    actual,
    definir,
    suscribir,
  })
})(globalThis)
