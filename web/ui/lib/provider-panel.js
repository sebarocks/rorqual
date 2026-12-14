/**
 * Panel general de administración de proveedores y modelo predeterminado (`@rorqual/webui`, D305).
 *
 * Separado de los helpers de catálogo (`model-catalog.js`) para que cualquier interfaz web sobre
 * Rorqual —no solo una ventana de Ajustes de un chat— pueda montarlo en su propio contenedor.
 * Acepta `doc` inyectable para pruebas sin mutar `globalThis.document` y traduce códigos de error
 * del dominio sin proyectar cuerpos HTTP ni secretos del proveedor.
 */
import { ApiError } from "./api.js"

/**
 * Etiqueta y tono de cada estado de disponibilidad. La proyección usa los nombres del dominio; la
 * UI los traduce y los pinta con los roles del kit en vez de mostrar el token crudo.
 *
 * @type {Readonly<Record<string, readonly [string, "ok" | "warning" | "danger" | "neutral"]>>}
 */
const READINESS = Object.freeze({
  ready: ["listo", "ok"],
  missing_credential: ["falta credencial", "warning"],
  no_endpoint: ["falta endpoint", "warning"],
  no_catalog: ["sin catálogo", "neutral"],
  connect_failed: ["conexión falló", "danger"],
  unknown: ["sin verificar", "neutral"],
})

/** Mensajes seguros por código estable de `ApiError` (nunca expone cuerpos ni secretos). */
const ERROR_MESSAGES = Object.freeze({
  unauthorized: "Sin autorización para modificar proveedores.",
  forbidden: "Operación no permitida en este despliegue.",
  conflict: "Ya existe un proveedor con ese identificador o hay un conflicto.",
  invalid_input: "Revisa los datos ingresados: el servidor rechazó el formato.",
  not_found: "El proveedor solicitado ya no existe.",
  rate_limited: "Demasiadas peticiones seguidas. Espera un momento y reintenta.",
  timeout: "La operación tardó demasiado en responder.",
})

/** Solo un default perteneciente a un catálogo listo habilita el agente. */
export function providerDefaultReady(snapshot) {
  const choice = snapshot?.default
  const route = snapshot?.routes?.find((entry) => entry.id === choice?.provider)
  return Boolean(
    choice && route?.readiness?.state === "ready" && Array.isArray(route.models) &&
      route.models.some((entry) => (entry?.ref?.model ?? entry?.model ?? entry) === choice.model),
  )
}

/**
 * Traduce un error de la API a un mensaje seguro para la UI sin proyectar secretos ni cuerpos.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function providerErrorMessage(error) {
  if (error instanceof ApiError && typeof ERROR_MESSAGES[error.code] === "string") {
    return ERROR_MESSAGES[error.code]
  }
  if (error instanceof Error && error.name === "TimeoutError") {
    return ERROR_MESSAGES.timeout
  }
  return "No se pudo completar la operación."
}

/** Id de modelo de una entrada del catálogo, venga como string o como ref. */
function modelOf(entry) {
  return entry?.ref?.model ?? entry?.model ?? (typeof entry === "string" ? entry : undefined)
}

/** Origen visible de un endpoint, sin credenciales ni ruta. */
function displayOrigin(value) {
  try {
    return new URL(value).origin
  } catch {
    return undefined
  }
}

/** "1 proveedor" / "2 proveedores"; evita frases con el plural pegado a mano. */
function counted(count, one, many) {
  return `${count} ${count === 1 ? one : many}`
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Panel composable de administración de proveedores.
 *
 * La vista es una lista: cada proveedor es una fila con su estado y una única acción de edición;
 * el editor se abre inline, uno por vez, con la credencial como único campo visible y el endpoint y
 * la referencia del almacén detrás de «Avanzado». El alta reutiliza ese mismo editor en su forma
 * mínima. Cuando los catálogos superan `filterThreshold` modelos, el selector de modelo
 * predeterminado ofrece un campo de búsqueda en vivo.
 *
 * @param {{
 *   readonly api: ReturnType<import("./api.js").createApi>["providers"]
 *   readonly onChange?: (state: { ready: boolean, defaultModel?: { provider: string, model: string } }) => void
 *   readonly doc?: Document
 *   readonly filterThreshold?: number
 * }} options
 */
export function createProviderPanel({
  api,
  onChange = () => {},
  doc = globalThis.document,
  filterThreshold = 8,
}) {
  const root = doc.createElement("div")
  root.className = "provider-panel"
  let snapshot
  let notice = ""
  let noticeTone = "ok"
  let busy = false
  let loadFailed = false
  let view = { kind: "list" }
  let draft = {}
  let confirmDelete
  let onboardingCompleted = false
  let modelQuery = ""

  const node = (tag, text, attrs = {}) => {
    const element = doc.createElement(tag)
    if (text) element.textContent = text
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
    return element
  }
  const button = (label, action, variant = "") => {
    const element = node("button", label, {
      type: "button",
      class: variant === "" ? "provider-btn" : `provider-btn provider-btn--${variant}`,
    })
    element.disabled = busy
    element.addEventListener("click", action)
    return element
  }
  const inputField = (label, type = "text", value = "") => {
    const wrapper = node("label", "", { class: "provider-field" })
    const input = node("input", "", { type, autocomplete: "off", class: "provider-input" })
    input.value = value
    wrapper.append(node("span", label), input)
    return [wrapper, input]
  }
  const selectField = (label) => {
    const wrapper = node("label", "", { class: "provider-field" })
    const select = node("select", "", { class: "provider-input" })
    wrapper.append(node("span", label), select)
    return [wrapper, select]
  }
  const badge = (text, tone) => node("span", text, { class: "provider-badge", "data-tone": tone })
  const readiness = (state) => READINESS[state] ?? ["sin verificar", "neutral"]
  const routes = () => (snapshot?.routes ?? []).filter((route) => typeof route.id === "string")
  const ready = () => providerDefaultReady(snapshot)

  const load = async () => {
    const next = await api.list()
    if (!isRecord(next) || !Array.isArray(next.routes) || !Array.isArray(next.templates)) {
      throw new Error("Proyección de proveedores incompatible")
    }
    snapshot = next
    loadFailed = false
    onChange({ ready: ready(), defaultModel: snapshot.default })
    return snapshot
  }

  const setNotice = (text, tone = "ok") => {
    notice = text
    noticeTone = tone
  }

  /**
   * Ejecuta una operación, recarga la proyección y deja un aviso. En éxito vuelve a la lista; en
   * fallo conserva la vista y el borrador para que el usuario pueda corregir y reintentar.
   */
  const apply = async (operation, success) => {
    if (busy) return
    busy = true
    notice = ""
    render()
    try {
      const result = await operation()
      await load()
      const value = typeof success === "function" ? success(result, snapshot) : success
      if (Array.isArray(value)) {
        notice = value[0]
        noticeTone = value[1] ?? "ok"
      } else {
        notice = value ?? "Cambios guardados."
        noticeTone = "ok"
      }
      view = { kind: "list" }
      draft = {}
      confirmDelete = undefined
    } catch (error) {
      // Solo proyecta mensajes seguros derivados del código de dominio, nunca cuerpos ni secretos.
      notice = providerErrorMessage(error)
      noticeTone = "error"
      try {
        await load()
      } catch {
        onChange({ ready: false })
      }
    } finally {
      busy = false
      render()
    }
  }

  /** Prueba la conexión sin cerrar el editor: el resultado se ve en el aviso y en la insignia. */
  const probe = async (id) => {
    if (busy) return
    busy = true
    notice = ""
    render()
    try {
      await api.connect(id)
      await load()
      const route = snapshot.routes.find((entry) => entry.id === id)
      const ok = route?.readiness?.state === "ready"
      setNotice(ok ? "Conexión correcta." : "No se pudo conectar.", ok ? "ok" : "warning")
    } catch {
      setNotice("No se pudo conectar.", "error")
    } finally {
      busy = false
      render()
    }
  }

  const detectAdapter = async () => {
    const result = await api.detect()
    const candidates = Array.isArray(result) ? result : (result?.detected ?? [])
    const created = []
    const existing = []
    const failed = []
    for (const item of candidates) {
      if (item.configured) {
        existing.push(item)
        continue
      }
      if (typeof item.template !== "string" || typeof item.credentialEnv !== "string") {
        failed.push(item)
        continue
      }
      try {
        await api.create({
          id: item.template,
          template: item.template,
          credential: { store: item.template },
          ...(item.baseUrl ? { baseUrl: item.baseUrl } : {}),
        }, { importEnv: item.credentialEnv, connect: true })
        created.push(item)
      } catch {
        failed.push(item)
      }
    }
    return { detected: candidates, created, existing, failed }
  }

  const detectCredentials = () => {
    void apply(async () => {
      try {
        return await api.start()
      } catch (error) {
        // Adaptador para servidores que solo implementan los endpoints previstos.
        if (error?.status !== 404 && error?.status !== 405) throw error
        return await detectAdapter()
      }
    }, (report) => {
      const failed = Array.isArray(report?.failed) ? report.failed : []
      const created = Array.isArray(report?.created) ? report.created.length : 0
      const existing = Array.isArray(report?.existing) ? report.existing.length : 0
      if (failed.length) {
        return [
          `No se pudo agregar: ${failed.map((item) => item?.template ?? item).join(", ")}.`,
          "warning",
        ]
      }
      if (created > 0) {
        return [`${counted(created, "proveedor detectado", "proveedores detectados")}.`, "ok"]
      }
      if (existing > 0) return ["Los proveedores detectados ya estaban configurados.", "ok"]
      return ["No se detectaron credenciales en el entorno.", "warning"]
    })
  }

  const autoDefault = async () => {
    if (snapshot.default) return
    const choices = []
    for (const route of routes()) {
      if (route.readiness?.state !== "ready") continue
      for (const entry of route.models ?? []) {
        const model = modelOf(entry)
        if (typeof model === "string") choices.push({ provider: route.id, model })
      }
    }
    if (choices.length !== 1) return
    await api.setDefault(choices[0])
    await load()
    setNotice("Se eligió el único modelo listo como predeterminado.", "ok")
  }

  const completeIfReady = async () => {
    if (onboardingCompleted || !snapshot || snapshot.onboarding?.completedAt || !ready()) return
    try {
      await api.complete()
      onboardingCompleted = true
    } catch {
      // El marcador no es imprescindible para operar: el siguiente arranque vuelve a detectar.
    }
  }

  const defaultModel = () => {
    const [wrapper, select] = selectField("Modelo predeterminado")
    select.setAttribute("aria-label", "Modelo predeterminado")

    const readyGroups = []
    let totalModels = 0
    for (const route of routes()) {
      if (route.readiness?.state !== "ready") continue
      const models = (Array.isArray(route.models) ? route.models : [])
        .map((entry) => ({
          model: modelOf(entry),
          contextWindow: typeof entry?.contextWindow === "number" ? entry.contextWindow : undefined,
        }))
        .filter((entry) => typeof entry.model === "string")
      if (models.length === 0) continue
      totalModels += models.length
      readyGroups.push({ routeId: route.id, models })
    }

    const populateOptions = (query) => {
      const needle = query.trim().toLowerCase()
      const options = [node("option", "Sin modelo predeterminado", { value: "" })]
      let current = ""
      for (const groupData of readyGroups) {
        const matched = needle === "" ? groupData.models : groupData.models.filter((entry) => {
          const isDefault = snapshot.default?.provider === groupData.routeId &&
            snapshot.default?.model === entry.model
          return isDefault ||
            entry.model.toLowerCase().includes(needle) ||
            groupData.routeId.toLowerCase().includes(needle)
        })
        if (matched.length === 0) continue
        const group = node("optgroup", "", { label: groupData.routeId })
        for (const entry of matched) {
          const suffix = entry.contextWindow !== undefined
            ? ` · ${entry.contextWindow.toLocaleString()} tokens`
            : ""
          const value = JSON.stringify({ provider: groupData.routeId, model: entry.model })
          group.append(node("option", `${entry.model}${suffix}`, { value }))
          if (
            snapshot.default?.provider === groupData.routeId &&
            snapshot.default?.model === entry.model
          ) {
            current = value
          }
        }
        options.push(group)
      }
      select.replaceChildren(...options)
      select.value = current
    }

    if (totalModels > filterThreshold) {
      const search = node("input", "", {
        type: "search",
        class: "provider-input provider-search",
        placeholder: "Filtrar modelos…",
        "aria-label": "Filtrar modelos",
        autocomplete: "off",
      })
      search.value = modelQuery
      search.disabled = busy
      search.addEventListener("input", () => {
        modelQuery = search.value
        populateOptions(modelQuery)
      })
      wrapper.append(search)
    }

    populateOptions(totalModels > filterThreshold ? modelQuery : "")

    if (totalModels === 0) {
      select.disabled = true
      wrapper.append(
        node("p", "Conecta un proveedor para elegir un modelo.", { class: "provider-empty" }),
      )
    } else {
      select.disabled = busy
      select.addEventListener("change", () => {
        if (select.value === "") {
          void apply(() => api.setDefault(null), "Modelo predeterminado eliminado.")
          return
        }
        const ref = JSON.parse(select.value)
        void apply(() => api.setDefault(ref), "Modelo predeterminado actualizado.")
      })
    }
    return wrapper
  }

  const editor = (route) => {
    const element = node("div", "", { class: "provider-editor" })
    const secret = route.credential?.required === false ? undefined : inputField(
      "API key",
      "password",
      draft.secret ?? "",
    )
    if (secret === undefined) {
      element.append(node("p", "No requiere credencial.", { class: "provider-empty" }))
    } else {
      secret[1].setAttribute("autocomplete", "new-password")
      secret[1].setAttribute(
        "placeholder",
        route.credential?.store ? "•••••••• (configurada; vacío para conservar)" : "Pega la clave",
      )
      element.append(secret[0])
    }

    const advanced = node("details", "", { class: "provider-advanced" })
    advanced.append(node("summary", "Avanzado"))
    const advancedBody = node("div", "", { class: "provider-advanced__body" })
    const endpoint = inputField("Nuevo endpoint", "url", draft.endpoint ?? "")
    endpoint[1].setAttribute(
      "placeholder",
      displayOrigin(route.baseUrl) ?? "https://api.ejemplo.com/v1",
    )
    advancedBody.append(endpoint[0])
    if (route.baseUrl && route.template !== "openai-compatible") {
      advancedBody.append(
        button(
          "Restablecer endpoint",
          () => void apply(() => api.update(route.id, { baseUrl: null }), "Endpoint restablecido."),
          "ghost",
        ),
      )
    }
    const store = inputField(
      "Referencia del almacén",
      "text",
      draft.store ?? route.credential?.store ?? "",
    )
    advancedBody.append(store[0])
    if (route.credential?.store) {
      advancedBody.append(
        button(
          "Quitar referencia",
          () =>
            void apply(
              () => api.update(route.id, { credential: null }),
              "Referencia eliminada.",
            ),
          "ghost",
        ),
      )
    }
    advanced.append(advancedBody)
    advanced.open = draft.advanced === true
    element.append(advanced)

    const save = () => {
      const values = {
        secret: secret?.[1].value ?? "",
        endpoint: endpoint[1].value,
        store: store[1].value,
        advanced: Boolean(advanced.open),
      }
      draft = values
      const patch = {}
      const endpointValue = values.endpoint.trim()
      if (endpointValue && !endpointValid(endpointValue)) {
        setNotice("El endpoint debe ser HTTP(S) y no contener credenciales.", "error")
        render()
        return
      }
      if (endpointValue) patch.baseUrl = endpointValue
      const storeValue = values.store.trim()
      if (storeValue && storeValue !== (route.credential?.store ?? "")) {
        patch.credential = { store: storeValue }
      }
      const hasPatch = Object.keys(patch).length > 0
      if (!hasPatch && !values.secret) {
        view = { kind: "list" }
        draft = {}
        render()
        return
      }
      void apply(async () => {
        if (hasPatch) await api.update(route.id, patch, { connect: false })
        if (values.secret) {
          if (!route.credential?.store && !patch.credential) {
            await api.update(
              route.id,
              { credential: { store: route.id } },
              { connect: false },
            )
          }
          await api.credential(route.id, values.secret)
        }
        return await api.connect(route.id)
      }, (_result, current) => {
        const updated = current.routes.find((entry) => entry.id === route.id)
        return updated?.readiness?.state === "ready"
          ? ["Cambios guardados.", "ok"]
          : ["Guardado, pero la conexión falló.", "warning"]
      })
    }

    const actions = node("div", "", { class: "provider-actions" })
    actions.append(button("Eliminar", () => {
      confirmDelete = route.id
      render()
    }, "danger"))
    const end = node("div", "", { class: "provider-actions__end" })
    end.append(button("Probar conexión", () => void probe(route.id), "secondary"))
    end.append(button("Guardar", save, "primary"))
    actions.append(end)
    element.append(actions)

    if (confirmDelete === route.id) {
      const confirm = node("div", "", { class: "provider-confirm", role: "alert" })
      confirm.append(node("span", `¿Eliminar ${route.id}?`))
      const confirmActions = node("div", "", { class: "provider-actions__end" })
      confirmActions.append(button("Cancelar", () => {
        confirmDelete = undefined
        render()
      }, "secondary"))
      confirmActions.append(button(
        "Eliminar",
        () => void apply(() => api.remove(route.id), "Proveedor eliminado."),
        "danger",
      ))
      confirm.append(confirmActions)
      element.append(confirm)
    }
    return element
  }

  const routeRow = (route) => {
    const item = node("li", "", { class: "provider-row" })
    const head = node("div", "", { class: "provider-row__head" })
    const identity = node("div", "", { class: "provider-row__identity" })
    const [label, tone] = readiness(route.readiness?.state)
    identity.append(
      node("span", route.id, { class: "provider-row__name" }),
      badge(label, tone),
    )
    if (snapshot.default?.provider === route.id) {
      identity.append(node("span", "predeterminado", { class: "provider-tag" }))
    }
    head.append(identity)
    const editing = view.kind === "edit" && view.id === route.id
    const actions = node("div", "", { class: "provider-row__actions" })
    actions.append(button(editing ? "Cancelar" : "Editar", () => {
      confirmDelete = undefined
      view = editing ? { kind: "list" } : { kind: "edit", id: route.id }
      draft = {}
      render()
    }, "ghost"))
    head.append(actions)
    item.append(head)

    const meta = []
    if (route.template ?? route.dialect) meta.push(route.template ?? route.dialect)
    const origin = displayOrigin(route.baseUrl)
    if (origin) meta.push(origin)
    const models = Array.isArray(route.models) ? route.models.length : 0
    if (models > 0) meta.push(counted(models, "modelo", "modelos"))
    if (meta.length) item.append(node("p", meta.join(" · "), { class: "provider-row__meta" }))
    if (editing) item.append(editor(route))
    return item
  }

  const addCard = () => {
    const card = node("div", "", { class: "provider-add" })
    const templates = Array.isArray(snapshot.templates) ? snapshot.templates : []
    if (!templates.length) {
      card.append(
        node("p", "No hay plantillas disponibles.", { class: "provider-empty" }),
        button("Cancelar", () => {
          view = { kind: "list" }
          draft = {}
          render()
        }, "secondary"),
      )
      return card
    }
    const form = node("div", "", { class: "provider-form" })
    const templateField = selectField("Plantilla")
    const template = templateField[1]
    for (const entry of templates) {
      if (typeof entry.id === "string") {
        template.append(node("option", entry.id, { value: entry.id }))
      }
    }
    const id = inputField("Identificador", "text", draft.id ?? "")
    id[1].setAttribute("pattern", "[a-z][a-z0-9-]*")
    id[1].setAttribute("placeholder", "mi-proveedor")
    const secret = inputField("API key", "password", draft.secret ?? "")
    secret[1].setAttribute("autocomplete", "new-password")
    const endpoint = inputField("Endpoint", "url", draft.endpoint ?? "")
    endpoint[1].setAttribute("placeholder", "https://api.ejemplo.com/v1")
    template.value = draft.template ?? templates[0].id
    const syncTemplate = () => {
      endpoint[0].hidden = template.value !== "openai-compatible"
    }
    syncTemplate()
    // La identidad arranca con el id de la plantilla; el usuario puede cambiarla.
    if (draft.id === undefined) {
      id[1].value = template.value === "openai-compatible" ? "" : template.value
    }
    template.addEventListener("change", () => {
      syncTemplate()
      const known = templates.some((entry) => entry.id === id[1].value.trim())
      if (id[1].value.trim() === "" || known) {
        id[1].value = template.value === "openai-compatible" ? "" : template.value
      }
      secret[1].setAttribute(
        "placeholder",
        template.value === "openai-compatible"
          ? "Opcional para endpoints locales"
          : "Pega la clave",
      )
    })
    form.append(templateField[0], id[0], secret[0], endpoint[0])
    card.append(form)

    const submit = () => {
      const values = {
        template: template.value,
        id: id[1].value.trim(),
        secret: secret[1].value,
        endpoint: endpoint[1].value.trim(),
      }
      draft = values
      if (!/^[a-z][a-z0-9-]*$/.test(values.id)) {
        setNotice("Identificador inválido.", "error")
        render()
        return
      }
      if (values.template === "openai-compatible" && !values.endpoint) {
        setNotice("El endpoint es obligatorio para la plantilla compatible.", "error")
        render()
        return
      }
      if (values.endpoint && !endpointValid(values.endpoint)) {
        setNotice("El endpoint debe ser HTTP(S) y no contener credenciales.", "error")
        render()
        return
      }
      const needsStore = values.template !== "openai-compatible" || values.secret.trim() !== ""
      const route = {
        id: values.id,
        template: values.template,
        ...(values.endpoint ? { baseUrl: values.endpoint } : {}),
        ...(needsStore ? { credential: { store: values.id } } : {}),
      }
      void apply(async () => {
        let created = false
        try {
          await api.create(route, { connect: false })
          created = true
          if (values.secret) await api.credential(values.id, values.secret)
          return await api.connect(values.id)
        } catch (error) {
          // La ruta ya existe: cerrar el alta e informar el estado real en vez de dejar un
          // formulario que al reintentar chocaría con el identificador duplicado.
          if (!created) throw error
          return await api.connect(values.id).catch(() => undefined)
        }
      }, (_result, current) => {
        const created = current.routes.find((entry) => entry.id === values.id)
        return created?.readiness?.state === "ready"
          ? ["Proveedor agregado.", "ok"]
          : ["Proveedor agregado, pero la conexión falló.", "warning"]
      })
    }

    const actions = node("div", "", { class: "provider-actions" })
    actions.append(button("Cancelar", () => {
      view = { kind: "list" }
      draft = {}
      render()
    }, "secondary"))
    const end = node("div", "", { class: "provider-actions__end" })
    end.append(button("Agregar y conectar", submit, "primary"))
    actions.append(end)
    card.append(actions)
    return card
  }

  const toolbar = () => {
    if (view.kind === "add") return undefined
    const bar = node("div", "", { class: "provider-toolbar" })
    bar.append(button("Agregar proveedor", () => {
      view = { kind: "add" }
      draft = {}
      confirmDelete = undefined
      render()
    }, "primary"))
    bar.append(button("Detectar credenciales", () => detectCredentials(), "ghost"))
    return bar
  }

  const render = () => {
    const nodes = []
    if (notice) {
      nodes.push(
        node("p", notice, { class: "provider-status", role: "status", "data-tone": noticeTone }),
      )
    }
    if (loadFailed || !snapshot) {
      nodes.push(
        node("p", loadFailed ? "No se pudo cargar la configuración." : "Cargando proveedores…", {
          class: "provider-empty",
        }),
      )
      if (loadFailed) nodes.push(button("Reintentar", () => void init(), "primary"))
      root.replaceChildren(...nodes)
      return
    }
    nodes.push(defaultModel())
    if (routes().length === 0) {
      nodes.push(node("p", "No hay proveedores configurados.", { class: "provider-empty" }))
    } else {
      const list = node("ul", "", { class: "provider-list" })
      for (const route of routes()) list.append(routeRow(route))
      nodes.push(list)
    }
    if (view.kind === "add") nodes.push(addCard())
    const bar = toolbar()
    if (bar) nodes.push(bar)
    root.replaceChildren(...nodes)
  }

  async function init() {
    render()
    try {
      await load()
    } catch {
      loadFailed = true
      onChange({ ready: false })
      render()
      return
    }
    if (snapshot.onboarding?.completedAt) {
      render()
      return
    }
    try {
      let report
      try {
        report = await api.start()
      } catch (error) {
        if (error?.status !== 404 && error?.status !== 405) throw error
        report = await detectAdapter()
      }
      await load()
      const failed = Array.isArray(report?.failed) ? report.failed : []
      const created = Array.isArray(report?.created) ? report.created.length : 0
      if (failed.length) {
        setNotice(
          `No se pudo agregar: ${failed.map((item) => item?.template ?? item).join(", ")}.`,
          "warning",
        )
      } else if (created > 0) {
        setNotice(`${counted(created, "proveedor detectado", "proveedores detectados")}.`, "ok")
      }
      await autoDefault()
      await completeIfReady()
    } catch {
      setNotice("No se pudo iniciar la detección automática.", "warning")
    }
    render()
  }

  const endpointValid = (value) => {
    try {
      const parsed = new URL(value)
      return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username &&
        !parsed.password
    } catch {
      return false
    }
  }

  render()

  return {
    element: root,
    init,
    async refresh() {
      try {
        await load()
      } catch {
        loadFailed = true
        onChange({ ready: false })
      }
      render()
    },
    ready,
    completeOnboarding: completeIfReady,
  }
}
