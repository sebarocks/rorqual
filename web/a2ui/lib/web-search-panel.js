/**
 * Panel de configuración del buscador web para `web-a2ui` (D329).
 *
 * Construido exclusivamente sobre las primitivas `.rq-*` del kit (`/lib/kit.css`) y los tokens
 * del contrato de temas v2 (`/lib/tokens.css`, `/lib/themes.css`). Gestiona ambos niveles de
 * búsqueda web (Nivel 1: Brave Search, Tavily y SearXNG; Nivel 2: respaldo nativo del proveedor
 * LLM; y Nivel 3: desactivado). Los cambios se aplican en la próxima sesión.
 */

const BACKEND_LABELS = Object.freeze({
  brave: "Brave Search",
  tavily: "Tavily",
  searxng: "SearXNG",
})

const MODE_OPTIONS = Object.freeze([
  ["auto", "Automático (cascada: Nivel 1 → Nivel 2)"],
  ["brave", "Brave Search (Nivel 1)"],
  ["tavily", "Tavily (Nivel 1)"],
  ["searxng", "SearXNG (Nivel 1)"],
  ["provider", "Solo respaldo del proveedor LLM (Nivel 2)"],
  ["none", "Desactivado"],
])

const SOURCE_LABELS = Object.freeze({
  file: "guardado en web-search.json",
  env: "variable RORQUAL_WEB_SEARCH",
  default: "valor por defecto",
})

const CREDENTIAL_SOURCE_LABELS = Object.freeze({
  store: "credentials.json",
  file: "archivo",
  env: "entorno",
})

/** Mensajes seguros por código estable de `ApiError` (nunca expone secretos ni cuerpos externos). */
const ERROR_MESSAGES = Object.freeze({
  unauthorized: "Sin autorización para modificar el buscador.",
  forbidden: "Operación no permitida en este despliegue.",
  invalid_input: "Revisa el dato ingresado: el servidor rechazó el formato.",
  missing_credential: "Configura primero una credencial o URL antes de probar este motor.",
  permission_denied: "El motor rechazó las credenciales o devolvió una redirección no permitida.",
  rate_limited: "El motor alcanzó el límite de peticiones (HTTP 429). Intenta más tarde.",
  timeout: "La prueba tardó demasiado en responder.",
  not_found: "No se pudo conectar con el motor de búsqueda configurado.",
  too_large: "La respuesta del motor superó el límite de tamaño permitido.",
  not_implemented: "Este despliegue no tiene un home editable para guardar cambios.",
})

/**
 * Traduce un error de la API a un mensaje seguro para la UI sin proyectar secretos ni cuerpos.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function webSearchErrorMessage(error) {
  if (
    error !== null &&
    typeof error === "object" &&
    error.name === "ApiError" &&
    typeof error.code === "string" &&
    typeof ERROR_MESSAGES[error.code] === "string"
  ) {
    return ERROR_MESSAGES[error.code]
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return ERROR_MESSAGES.timeout
  }
  return "No se pudo completar la operación."
}

/**
 * Adaptador HTTP ligero sobre `api.request` para las rutas administrativas `/web-search`.
 *
 * @param {(path: string, init?: { method?: string, body?: unknown, signal?: AbortSignal }) => Promise<any>} request
 */
export function createWebSearchApi(request) {
  return {
    status: () => request("/web-search"),
    update: (payload) => request("/web-search", { method: "PUT", body: payload }),
    reset: () => request("/web-search", { method: "DELETE" }),
    saveCredential: (id, value) =>
      request(`/web-search/backends/${encodeURIComponent(id)}/credential`, {
        method: "PUT",
        body: { value },
      }),
    removeCredential: (id) =>
      request(`/web-search/backends/${encodeURIComponent(id)}/credential`, {
        method: "DELETE",
      }),
    testBackend: (id) =>
      request(`/web-search/backends/${encodeURIComponent(id)}/test`, {
        method: "POST",
      }),
  }
}

/**
 * Resume en texto y tono el estado efectivo de la cascada para la próxima sesión.
 *
 * @param {any} snapshot
 * @returns {{ label: string, detail: string, tone: "ok" | "warning" | "neutral" }}
 */
export function effectiveSummary(snapshot) {
  const eff = snapshot?.effective
  if (!eff) {
    return {
      label: "Sin estado",
      detail: "Aún no se cargó la configuración del buscador.",
      tone: "neutral",
    }
  }
  if (eff.level === 1) {
    const name = BACKEND_LABELS[eff.backend] ?? eff.backend ?? "motor propio"
    return {
      label: `Activo · Nivel 1 (${name})`,
      detail: `Registrará la tool web_search usando ${name}.`,
      tone: "ok",
    }
  }
  if (eff.level === 2) {
    const provider = eff.provider ?? "proveedor activo"
    return {
      label: `Activo · Nivel 2 (${provider})`,
      detail: `Delegará en la búsqueda nativa del proveedor LLM (${provider}).`,
      tone: "ok",
    }
  }
  if (eff.reason === "disabled") {
    return {
      label: "Desactivado",
      detail: "Las próximas sesiones arrancarán sin tool web_search ni búsqueda nativa.",
      tone: "neutral",
    }
  }
  if (eff.reason === "no_default_model") {
    return {
      label: "Sin buscador activo",
      detail:
        "No hay motor de Nivel 1 configurado y todavía no hay un modelo predeterminado para Nivel 2.",
      tone: "warning",
    }
  }
  if (eff.reason === "unsupported_model") {
    return {
      label: "Sin buscador activo",
      detail:
        "No hay motor de Nivel 1 configurado y el modelo actual no soporta búsqueda nativa de Nivel 2.",
      tone: "warning",
    }
  }
  return {
    label: "Sin buscador activo",
    detail:
      "El modo elegido requiere un motor de Nivel 1 configurado o activar el respaldo de Nivel 2.",
    tone: "warning",
  }
}

/**
 * Panel composable de administración de búsqueda web (Nivel 1 y Nivel 2).
 *
 * @param {{
 *   readonly api: ReturnType<typeof createWebSearchApi>
 *   readonly doc?: Document
 * }} options
 */
export function createWebSearchPanel({ api, doc = globalThis.document }) {
  const root = doc.createElement("div")
  root.className = "search-panel"
  let snapshot
  let busy = false
  let testingId
  let editingId
  let draftValue = ""
  let notice = ""
  let noticeTone = "ok"
  let loadFailed = false
  /** @type {Record<string, { ok: boolean, text: string }>} */
  const testResults = Object.create(null)

  const node = (tag, text, attrs = {}) => {
    const element = doc.createElement(tag)
    if (text) element.textContent = text
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
    return element
  }

  const button = (label, onClick, variant = "", extra = {}) => {
    const classes = ["rq-btn"]
    if (variant) classes.push(`rq-btn--${variant}`)
    if (extra.sm) classes.push("rq-btn--sm")
    const element = node("button", label, { type: "button", class: classes.join(" ") })
    element.disabled = busy || extra.disabled === true
    element.addEventListener("click", onClick)
    return element
  }

  const badge = (text, tone = "") => {
    const attrs = { class: "rq-badge" }
    if (tone) attrs["data-tone"] = tone
    return node("span", text, attrs)
  }

  const runAction = async (work, successMessage) => {
    if (busy) return
    busy = true
    notice = ""
    render()
    try {
      const next = await work()
      if (next !== undefined) snapshot = next
      loadFailed = false
      if (successMessage) {
        notice = successMessage
        noticeTone = "ok"
      }
    } catch (error) {
      notice = webSearchErrorMessage(error)
      noticeTone = "danger"
    } finally {
      busy = false
      render()
    }
  }

  const refresh = async () => {
    if (busy) return
    busy = true
    loadFailed = false
    render()
    try {
      snapshot = await api.status()
    } catch (error) {
      loadFailed = true
      notice = webSearchErrorMessage(error)
      noticeTone = "danger"
    } finally {
      busy = false
      render()
    }
  }

  const updateConfig = (mode, providerFallback) =>
    runAction(
      () => api.update({ mode, providerFallback }),
      "Configuración guardada. Se aplicará en la próxima sesión.",
    )

  const resetConfig = () =>
    runAction(
      () => api.reset(),
      "Preferencia restablecida al entorno o valor por defecto. Se aplicará en la próxima sesión.",
    )

  const saveBackendCredential = (backend) => {
    const value = draftValue.trim()
    if (!value) {
      notice = backend.kind === "url"
        ? "Ingresa la URL de tu instancia SearXNG."
        : `Ingresa la clave de API de ${backend.label}.`
      noticeTone = "warning"
      render()
      return
    }
    void runAction(async () => {
      const next = await api.saveCredential(backend.id, value)
      editingId = undefined
      draftValue = ""
      delete testResults[backend.id]
      return next
    }, `${backend.label} guardado en credentials.json. Se aplicará en la próxima sesión.`)
  }

  const removeBackendCredential = (backend) =>
    runAction(async () => {
      const next = await api.removeCredential(backend.id)
      editingId = undefined
      draftValue = ""
      delete testResults[backend.id]
      return next
    }, `Credencial guardada de ${backend.label} eliminada.`)

  const testBackend = async (backend) => {
    if (busy) return
    busy = true
    testingId = backend.id
    notice = ""
    render()
    try {
      const result = await api.testBackend(backend.id)
      const count = result?.resultCount ?? 0
      const ms = result?.latencyMs ?? 0
      const label = count === 1 ? "1 resultado" : `${count} resultados`
      testResults[backend.id] = { ok: true, text: `OK · ${label} (${ms} ms)` }
      notice = `${backend.label} respondió correctamente (${label}, ${ms} ms).`
      noticeTone = "ok"
    } catch (error) {
      const message = webSearchErrorMessage(error)
      testResults[backend.id] = { ok: false, text: message }
      notice = message
      noticeTone = "danger"
    } finally {
      busy = false
      testingId = undefined
      render()
    }
  }

  const renderStrategy = (cfg) => {
    const card = node("section", "", { class: "rq-card search-card" })
    const head = node("div", "", { class: "search-card__head" })
    head.append(
      node("h4", "Estrategia", { class: "search-card__title" }),
      badge(SOURCE_LABELS[cfg.source] ?? cfg.source),
    )
    card.append(head)

    const field = node("label", "", { class: "rq-field" })
    const select = node("select", "", { class: "rq-select", "aria-label": "Modo del buscador" })
    for (const [value, label] of MODE_OPTIONS) {
      const opt = node("option", label, { value })
      if (value === cfg.mode) opt.selected = true
      select.append(opt)
    }
    select.value = cfg.mode
    select.disabled = busy || !cfg.writable
    select.addEventListener("change", () => {
      const nextMode = select.value
      const nextFallback = nextMode === "none"
        ? false
        : nextMode === "provider"
        ? true
        : cfg.providerFallback
      void updateConfig(nextMode, nextFallback)
    })
    field.append(node("span", "Modo de búsqueda"), select)
    card.append(field)

    // El interruptor de respaldo Nivel 2 aplica a `auto` y a motores de Nivel 1 concretos.
    const showFallbackSwitch = cfg.mode !== "none" && cfg.mode !== "provider"
    if (showFallbackSwitch) {
      const toggleRow = node("div", "", { class: "search-switch-row" })
      const label = node("label", "", { class: "rq-switch" })
      const checkbox = node("input", "", {
        type: "checkbox",
        role: "switch",
        "aria-label": "Usar respaldo del proveedor LLM (Nivel 2)",
      })
      checkbox.checked = cfg.providerFallback === true
      checkbox.disabled = busy || !cfg.writable
      checkbox.addEventListener("change", () => {
        void updateConfig(cfg.mode, checkbox.checked)
      })
      label.append(
        checkbox,
        node("span", "Usar respaldo del proveedor LLM (Nivel 2) si no hay motor propio"),
      )
      toggleRow.append(label)
      card.append(toggleRow)
    }

    if (cfg.envInvalid === true && cfg.source !== "file") {
      const warn = node("p", "", { class: "rq-banner", "data-tone": "warning" })
      warn.textContent = `La variable RORQUAL_WEB_SEARCH="${
        cfg.envSelector ?? ""
      }" no es válida; guarda un modo aquí para reemplazarla.`
      card.append(warn)
    }

    const foot = node("div", "", { class: "search-strategy__foot" })
    const note = node(
      "p",
      "Los cambios se aplican en la próxima sesión. La sesión actual conserva sus herramientas.",
      { class: "search-meta" },
    )
    foot.append(note)
    if (cfg.source === "file" && cfg.writable) {
      foot.append(button("Restablecer", () => void resetConfig(), "ghost", { sm: true }))
    }
    card.append(foot)
    return card
  }

  const renderBackendRow = (backend) => {
    const item = node("li", "", { class: "search-row", "data-backend": backend.id })
    const head = node("div", "", { class: "search-row__head" })
    const identity = node("div", "", { class: "search-row__identity" })
    identity.append(
      node("span", backend.label, { class: "search-row__name" }),
      backend.configured ? badge("configurado", "success") : badge("sin configurar"),
    )
    const actions = node("div", "", { class: "search-row__actions" })
    const isEditing = editingId === backend.id
    if (backend.configured) {
      actions.append(
        button(
          testingId === backend.id ? "Probando…" : "Probar",
          () => void testBackend(backend),
          "",
          { sm: true },
        ),
      )
    }
    actions.append(
      button(
        isEditing ? "Cerrar" : backend.configured ? "Editar" : "Configurar",
        () => {
          if (isEditing) {
            editingId = undefined
            draftValue = ""
          } else {
            editingId = backend.id
            draftValue = backend.kind === "url" ? (backend.endpoint ?? "") : ""
          }
          render()
        },
        isEditing ? "ghost" : "",
        { sm: true, disabled: !backend.writable && !isEditing },
      ),
    )
    head.append(identity, actions)
    item.append(head)

    const metaParts = []
    if (backend.configured && backend.source) {
      metaParts.push(`Origen: ${CREDENTIAL_SOURCE_LABELS[backend.source] ?? backend.source}`)
    }
    if (backend.kind === "url" && backend.endpoint) {
      metaParts.push(backend.endpoint)
    } else if (!backend.configured) {
      metaParts.push(
        backend.kind === "url"
          ? `Variable ${backend.env.join(", ")} o clave ${backend.store}`
          : `Variable ${backend.env.join(", ")} o clave ${backend.store}`,
      )
    }
    if (metaParts.length > 0) {
      item.append(node("p", metaParts.join(" · "), { class: "search-meta" }))
    }

    const lastTest = testResults[backend.id]
    if (lastTest) {
      item.append(
        node("p", lastTest.text, {
          class: "search-test-result",
          "data-tone": lastTest.ok ? "ok" : "danger",
        }),
      )
    }

    if (isEditing) {
      const editor = node("div", "", { class: "search-editor" })
      const field = node("label", "", { class: "rq-field" })
      const isUrl = backend.kind === "url"
      const input = node("input", "", {
        type: isUrl ? "url" : "password",
        autocomplete: "off",
        class: "rq-input",
        placeholder: isUrl ? "http://127.0.0.1:8888" : "Pega la clave de API",
      })
      input.value = draftValue
      input.disabled = busy
      input.addEventListener("input", () => {
        draftValue = input.value
      })
      input.addEventListener("keydown", (event) => {
        if (event?.key === "Enter") {
          event.preventDefault?.()
          saveBackendCredential(backend)
        }
      })
      field.append(node("span", isUrl ? "URL base de SearXNG" : "Clave de API"), input)
      editor.append(field)

      if (isUrl) {
        editor.append(
          node(
            "p",
            "Tu instancia de SearXNG debe tener format: json habilitado. Nunca incluyas usuario ni contraseña en la URL.",
            { class: "search-meta" },
          ),
        )
      } else if (backend.configured) {
        editor.append(
          node(
            "p",
            "Por seguridad la clave actual no se muestra. Escribe una nueva para reemplazarla.",
            { class: "search-meta" },
          ),
        )
      }

      const editorActions = node("div", "", { class: "search-editor__actions" })
      editorActions.append(
        button("Guardar", () => saveBackendCredential(backend), "primary", { sm: true }),
      )
      if (backend.source === "store" && backend.writable) {
        editorActions.append(
          button("Quitar guardada", () => void removeBackendCredential(backend), "danger", {
            sm: true,
          }),
        )
      }
      editorActions.append(
        button(
          "Cancelar",
          () => {
            editingId = undefined
            draftValue = ""
            render()
          },
          "ghost",
          { sm: true },
        ),
      )
      editor.append(editorActions)
      item.append(editor)
    }

    return item
  }

  const renderLevel1 = (backends) => {
    const card = node("section", "", { class: "rq-card search-card" })
    const head = node("div", "", { class: "search-card__head" })
    head.append(
      node("h4", "Nivel 1 · Motores propios", { class: "search-card__title" }),
      badge("tool web_search"),
    )
    card.append(head)
    card.append(
      node(
        "p",
        "En modo automático se elige el primero configurado en orden Brave → Tavily → SearXNG. Las claves se guardan en credentials.json (0600).",
        { class: "search-meta" },
      ),
    )
    const list = node("ul", "", { class: "search-list" })
    for (const backend of backends) list.append(renderBackendRow(backend))
    card.append(list)
    return card
  }

  const renderLevel2 = (fallback) => {
    const card = node("section", "", { class: "rq-card search-card" })
    const head = node("div", "", { class: "search-card__head" })
    head.append(
      node("h4", "Nivel 2 · Respaldo del proveedor LLM", { class: "search-card__title" }),
      fallback.supported
        ? badge("disponible", "success")
        : fallback.reason === "no_default_model"
        ? badge("sin modelo")
        : badge("no soportado", "warning"),
    )
    card.append(head)

    if (fallback.supported) {
      card.append(
        node(
          "p",
          `El modelo predeterminado actual (${fallback.provider}/${fallback.model}) declara búsqueda nativa. Se usará automáticamente cuando no haya un motor de Nivel 1 activo y el respaldo esté habilitado.`,
          { class: "search-meta" },
        ),
      )
    } else if (fallback.reason === "no_default_model") {
      card.append(
        node(
          "p",
          "No hay un modelo predeterminado configurado todavía. Elige uno en la pestaña Proveedores para evaluar el respaldo nativo.",
          { class: "search-meta" },
        ),
      )
    } else {
      card.append(
        node(
          "p",
          `El modelo predeterminado (${fallback.provider}/${fallback.model}) no declara búsqueda nativa. Solo los endpoints oficiales de OpenRouter, OpenAI Responses, Google y Anthropic soportan Nivel 2; las rutas compatibles o proxies necesitan un motor de Nivel 1.`,
          { class: "search-meta" },
        ),
      )
    }
    return card
  }

  const render = () => {
    const children = []
    children.push(node("h3", "Buscador"))

    if (notice) {
      const banner = node("p", notice, {
        class: "rq-banner",
        role: noticeTone === "danger" ? "alert" : "status",
        "data-tone": noticeTone,
      })
      children.push(banner)
    }

    if (loadFailed && !snapshot) {
      const box = node("div", "", { class: "search-empty" })
      box.append(
        node("p", "No se pudo cargar la configuración del buscador.", { class: "search-meta" }),
        button("Reintentar", () => void refresh(), "primary", { sm: true }),
      )
      children.push(box)
      root.replaceChildren(...children)
      return
    }

    if (!snapshot) {
      children.push(node("p", "Cargando configuración del buscador…", { class: "search-meta" }))
      root.replaceChildren(...children)
      return
    }

    const summary = effectiveSummary(snapshot)
    const statusBanner = node("div", "", {
      class: "rq-banner search-effective",
      ...(summary.tone === "neutral" ? {} : { "data-tone": summary.tone }),
    })
    const statusBody = node("div", "", { class: "search-effective__body" })
    statusBody.append(
      node("strong", summary.label, { class: "search-effective__title" }),
      node("span", summary.detail, { class: "search-effective__detail" }),
    )
    statusBanner.append(statusBody)
    children.push(statusBanner)

    children.push(
      renderStrategy(snapshot.config),
      renderLevel1(snapshot.backends),
      renderLevel2(snapshot.providerFallback),
    )

    root.replaceChildren(...children)
  }

  render()

  return {
    element: root,
    refresh,
    snapshot: () => snapshot,
  }
}
