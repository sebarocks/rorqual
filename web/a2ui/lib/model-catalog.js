/**
 * Helpers de compatibilidad del catálogo anterior y panel compartido de administración de proveedores.
 * El cliente ya no usa la selección local: el default viene del servicio de proveedores y solo se
 * eligen modelos descubiertos. `createProviderPanel` lo montan los dos clientes dentro de la pestaña
 * Proveedores de Ajustes; los helpers antiguos siguen siendo puros para sus consumidores.
 */

/** Clave de `localStorage`; la versión permite migrar el formato sin adivinar. */
export const MODEL_CHOICE_KEY = "rorqual.model.v1"

/** @typedef {{ readonly provider: string, readonly model: string }} ModelChoice */
/** @typedef {{ readonly route: string, readonly dialect: string, readonly source?: string, readonly models: readonly ModelView[] }} ProviderView */
/** @typedef {{ readonly provider: string, readonly model: string, readonly contextWindow?: number }} ModelView */

/**
 * Normaliza una ref de modelo.
 *
 * Acepta la forma que publica `GET /models` (`{ provider, model }`) y descarta cualquier otra. Los
 * ids con espacios no son válidos: el catálogo tampoco los publica y el servidor los rechazaría.
 *
 * @param {unknown} value
 * @returns {ModelChoice | undefined}
 */
export function modelChoice(value) {
  if (!isRecord(value)) return undefined
  const provider = typeof value.provider === "string" ? value.provider.trim() : ""
  const model = typeof value.model === "string" ? value.model.trim() : ""
  if (provider === "" || model === "" || /\s/.test(model)) return undefined
  return { provider, model }
}

/**
 * Lee la ref guardada en `localStorage`.
 *
 * Un valor ilegible o incompleto se descarta en vez de romper Ajustes: el almacenamiento del
 * navegador es de quien lo usa y puede venir de otra versión.
 *
 * @param {string | null | undefined} raw
 * @returns {ModelChoice | undefined}
 */
export function parseModelChoice(raw) {
  if (typeof raw !== "string" || raw.trim() === "") return undefined
  let value
  try {
    value = JSON.parse(raw)
  } catch {
    return undefined
  }
  return modelChoice(value)
}

/**
 * Serializa la ref para `localStorage`; `""` significa «sin modelo explícito».
 *
 * @param {ModelChoice | undefined} choice
 * @returns {string}
 */
export function serializeModelChoice(choice) {
  if (choice === undefined) return ""
  return JSON.stringify({ provider: choice.provider, model: choice.model })
}

/**
 * Contrata la ref guardada contra el catálogo vigente.
 *
 * Una ruta que ya no existe o un id que salió del catálogo dejan la ref en `undefined`: Ajustes cae
 * al predeterminado del despliegue en vez de mandar un alta que el servidor rechazaría.
 *
 * @param {ModelChoice | undefined} choice
 * @param {readonly ProviderView[]} providers
 * @returns {ModelChoice | undefined}
 */
export function resolveModelChoice(choice, providers) {
  if (choice === undefined) return undefined
  const route = providers.find((candidate) => candidate.route === choice.provider)
  if (route === undefined || !acceptsModel(route, choice.model)) return undefined
  return choice
}

/**
 * Catálogo de una ruta, en el orden que publica el servidor.
 *
 * @param {readonly ProviderView[]} providers
 * @param {string} route
 * @returns {readonly ModelView[]}
 */
export function providerModels(providers, route) {
  return providers.find((candidate) => candidate.route === route)?.models ?? []
}

/**
 * Filtra por id sin distinguir mayúsculas; un filtro vacío deja la lista intacta.
 *
 * @param {readonly ModelView[]} models
 * @param {string | null | undefined} query
 * @returns {readonly ModelView[]}
 */
export function filterModels(models, query) {
  const needle = typeof query === "string" ? query.trim().toLowerCase() : ""
  if (needle === "") return models
  return models.filter((entry) => entry.model.toLowerCase().includes(needle))
}

/**
 * ¿La ruta acepta este id?
 *
 * Con catálogo, el id tiene que ser una de sus entradas. Sin catálogo, la ruta resuelve el string
 * como opaco —el servidor hace lo mismo— y el cliente no puede validarlo.
 *
 * @param {ProviderView | undefined | null} route
 * @param {string} model
 * @returns {boolean}
 */
export function acceptsModel(route, model) {
  if (route === undefined || route === null) return false
  const models = route.models ?? []
  if (models.length === 0) return true
  return models.some((entry) => entry.model === model)
}

/**
 * Metadata del catálogo para un id, si la ruta la declara.
 *
 * @param {readonly ProviderView[]} providers
 * @param {string} provider
 * @param {string} id
 * @returns {ModelView | undefined}
 */
export function catalogModel(providers, provider, id) {
  const route = providers.find((candidate) => candidate.route === provider)
  return route?.models?.find((entry) => entry.model === id)
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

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

/**
 * Panel de administración de proveedores, compartido por los dos clientes.
 *
 * La vista es una lista: cada proveedor es una fila con su estado y una única acción de edición;
 * el editor se abre inline, uno por vez, con la credencial como único campo visible y el endpoint y
 * la referencia del almacén detrás de «Avanzado». El alta reutiliza ese mismo editor en su forma
 * mínima. La detección del entorno se ejecuta una vez al arrancar y deja un aviso corto; no ocupa
 * una sección propia (D305).
 *
 * El panel no abre ventanas ni conoce el shell: el cliente lo inserta en la pestaña Proveedores de
 * su ventana de Ajustes y decide cuándo refrescarlo.
 */
export function createProviderPanel({ api, onChange = () => {} }) {
  const root = document.createElement("div")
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

  const node = (tag, text, attrs = {}) => {
    const element = document.createElement(tag)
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
    } catch {
      // Los errores HTTP pueden traer cuerpos o valores sensibles: no se proyectan.
      notice = "No se pudo completar la operación."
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
    select.append(node("option", "Sin modelo predeterminado", { value: "" }))
    let current = ""
    let anyModel = false
    for (const route of routes()) {
      if (route.readiness?.state !== "ready") continue
      const models = Array.isArray(route.models) ? route.models : []
      if (!models.length) continue
      const group = node("optgroup", "", { label: route.id })
      for (const entry of models) {
        const model = modelOf(entry)
        if (typeof model !== "string") continue
        anyModel = true
        const suffix = typeof entry?.contextWindow === "number"
          ? ` · ${entry.contextWindow.toLocaleString()} tokens`
          : ""
        const value = JSON.stringify({ provider: route.id, model })
        group.append(node("option", `${model}${suffix}`, { value }))
        if (snapshot.default?.provider === route.id && snapshot.default?.model === model) {
          current = value
        }
      }
      select.append(group)
    }
    select.value = current
    if (!anyModel) {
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
        advanced: true,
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
