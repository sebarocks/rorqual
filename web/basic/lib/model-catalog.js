/**
 * Helpers de compatibilidad del catálogo anterior y administración compartida de proveedores.
 * El cliente ya no usa la selección local: el default viene del servicio de proveedores y solo se
 * eligen modelos descubiertos. Los helpers antiguos siguen siendo puros para sus consumidores.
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

/** La administración usa únicamente esta interfaz, independiente del transporte HTTP. */
export function mountProviderSettings({ api, onChange = () => {} }) {
  const dialog = document.createElement("dialog")
  dialog.className = "provider-dialog"
  dialog.setAttribute("aria-label", "Proveedores")
  document.body.append(dialog)
  let snapshot
  let detected = []
  let report
  let busy = false
  let notice = ""

  const endpointValid = (value) => {
    try {
      const parsed = new URL(value)
      return (parsed.protocol === "https:" || parsed.protocol === "http:") && !parsed.username &&
        !parsed.password
    } catch {
      return false
    }
  }
  const node = (tag, text, attrs = {}) => {
    const element = document.createElement(tag)
    if (text) element.textContent = text
    for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value)
    return element
  }
  const button = (label, action) => {
    const element = node("button", label, { type: "button" })
    element.disabled = busy
    element.addEventListener("click", action)
    return element
  }
  const field = (label, type = "text", value = "") => {
    const wrapper = node("label", label)
    const input = node("input", "", { type, autocomplete: "off" })
    input.value = value
    wrapper.append(input)
    return [wrapper, input]
  }
  const ready = () => providerDefaultReady(snapshot)
  const refresh = async () => {
    const next = await api.list()
    if (!isRecord(next) || !Array.isArray(next.routes) || !Array.isArray(next.templates)) {
      throw new Error("Proyección de proveedores incompatible")
    }
    snapshot = next
    onChange({ ready: ready(), defaultModel: snapshot.default })
  }
  const run = async (operation, success) => {
    if (busy) return
    busy = true
    notice = ""
    render()
    try {
      await operation()
      await refresh()
      notice = success ?? "Cambios guardados."
    } catch {
      // Los errores HTTP podrían contener cuerpos o valores sensibles; no se proyectan.
      notice = "No se pudo completar la operación. Revisa la configuración y vuelve a intentar."
      try {
        await refresh()
      } catch {
        onChange({ ready: false })
      }
    } finally {
      busy = false
      render()
    }
  }
  const render = () => {
    const body = node("div", "", { class: "provider-body" })
    const heading = node("h2", "Configuración de proveedores")
    const status = node("p", notice, { role: "status" })
    body.append(heading, status)
    if (!snapshot) {
      body.append(node("p", "No se pudo cargar la administración de proveedores."))
      body.append(button("Reintentar", () => void run(refresh)))
    } else {
      body.append(
        node(
          "p",
          ready()
            ? `Modelo predeterminado: ${snapshot.default.provider} / ${snapshot.default.model}`
            : "Sin modelo predeterminado utilizable: el agente está deshabilitado.",
        ),
      )
      if (report) {
        const count = (value) => Array.isArray(value) ? value.length : 0
        body.append(
          node(
            "p",
            `Detección: ${count(report.detected)} candidatos, ${count(report.created)} creados, ${
              count(report.existing)
            } existentes, ${count(report.failed)} fallidos.`,
          ),
        )
      }
      if (detected.length) {
        body.append(node("h3", "Detección"))
        const list = node("ul", "")
        for (const item of detected) {
          const name = typeof item.template === "string" ? item.template : "Proveedor"
          const matches = (entries) =>
            Array.isArray(entries) &&
            entries.some((entry) =>
              entry === name || entry?.template === name || entry?.id === name
            )
          const status = matches(report?.failed)
            ? "falló; revisa la ruta y reintenta"
            : matches(report?.created)
            ? "creado automáticamente"
            : item.configured || matches(report?.existing)
            ? "ya configurado"
            : "detectado; pendiente de importar"
          list.append(node("li", `${name}: ${status}`))
        }
        body.append(list)
      }
      body.append(button("Detectar credenciales del entorno", () =>
        void run(async () => {
          const result = await api.detect()
          detected = Array.isArray(result) ? result : (result?.detected ?? result?.candidates ?? [])
        }, "Detección consultada.")))
      body.append(node("h3", "Rutas configuradas"))
      for (const route of snapshot.routes) {
        if (typeof route.id !== "string") continue
        const card = node("section", "", { class: "provider-card" })
        card.append(
          node("h4", route.id),
          node(
            "p",
            `${route.template ?? route.dialect ?? ""} · ${route.readiness?.state ?? "unknown"}`,
          ),
        )
        if (route.baseUrl) {
          try {
            card.append(node("p", `Endpoint: ${new URL(route.baseUrl).origin}`))
          } catch { /* no proyectar URL inválida */ }
        }
        card.append(
          node(
            "p",
            route.credential?.required
              ? `Credencial: ${route.credential.configured ? "configurada" : "ausente"}`
              : "Credencial no requerida",
          ),
        )
        if (route.readiness?.state === "connect_failed") {
          card.append(node("p", "La conexión falló; puedes reintentar."))
        }
        // La proyección puede limitarse al origen; no prellenar un valor incompleto.
        const [urlLabel, url] = field("Nuevo endpoint completo", "url")
        card.append(
          urlLabel,
          button("Guardar endpoint y conectar", () => {
            const value = url.value.trim()
            if (!endpointValid(value)) {
              notice = "El endpoint debe ser HTTP(S) y no contener credenciales."
              render()
              return
            }
            void run(() => api.update(route.id, { baseUrl: value }))
          }),
        )
        if (route.baseUrl && route.template !== "openai-compatible") {
          card.append(
            button(
              "Restablecer endpoint de plantilla",
              () => void run(() => api.update(route.id, { baseUrl: null })),
            ),
          )
        }
        const [referenceLabel, reference] = field(
          "Referencia al almacén de credenciales",
          "text",
          route.credential?.store ?? "",
        )
        card.append(
          referenceLabel,
          button("Usar referencia del almacén", () => {
            const store = reference.value.trim()
            if (store) void run(() => api.update(route.id, { credential: { store } }))
          }),
        )
        if (route.credential?.store) {
          card.append(
            button(
              "Quitar referencia de credencial",
              () => void run(() => api.update(route.id, { credential: null })),
            ),
          )
        }
        const [secretLabel, secret] = field("Nueva credencial", "password")
        card.append(
          secretLabel,
          button("Guardar credencial", () => {
            const value = secret.value
            secret.value = ""
            if (value) void run(() => api.credential(route.id, value), "Credencial guardada.")
          }),
        )
        card.append(button("Conectar", () => void run(() => api.connect(route.id))))
        card.append(button("Eliminar", () => {
          if (
            globalThis.confirm(
              `¿Eliminar la ruta ${route.id}? Si es el predeterminado se limpiará.`,
            )
          ) {
            void run(() => api.remove(route.id))
          }
        }))
        const models = Array.isArray(route.models) ? route.models : []
        if (route.readiness?.state === "ready" && models.length) {
          const select = node("select", "", {
            "aria-label": `Modelo predeterminado de ${route.id}`,
          })
          for (const entry of models) {
            const model = entry?.ref?.model ?? entry?.model ??
              (typeof entry === "string" ? entry : undefined)
            if (typeof model !== "string") continue
            // La ventana descubierta se muestra junto al id; si no hay, la opción queda solo con el id.
            const window = typeof entry?.contextWindow === "number"
              ? `${entry.contextWindow.toLocaleString()} tokens`
              : undefined
            select.append(node("option", window ? `${model} · ${window}` : model, { value: model }))
          }
          card.append(
            select,
            button(
              "Usar como predeterminado",
              () => void run(() => api.setDefault({ provider: route.id, model: select.value })),
            ),
          )
        }
        body.append(card)
      }
      if (snapshot.default) {
        body.append(button("Quitar predeterminado", () => void run(() => api.setDefault(null))))
      }
      body.append(node("h3", "Agregar proveedor"))
      const [idLabel, id] = field("Identificador")
      id.pattern = "[a-z][a-z0-9-]*"
      const templateLabel = node("label", "Plantilla")
      const template = node("select", "")
      for (const entry of snapshot.templates) {
        if (typeof entry.id === "string") {
          template.append(node("option", entry.id, { value: entry.id }))
        }
      }
      templateLabel.append(template)
      const [urlLabel, url] = field("Endpoint (obligatorio para compatible)", "url")
      const selectedTemplate = snapshot.templates.find((entry) => entry.id === template.value)
      const [storeLabel, store] = field(
        "Nombre en el almacén (opcional; déjalo vacío si no requiere credencial)",
        "text",
        selectedTemplate?.credentialStore ?? "",
      )
      let storeEdited = false
      store.addEventListener("input", () => storeEdited = true)
      template.addEventListener("change", () => {
        if (storeEdited) return
        store.value = snapshot.templates.find((entry) => entry.id === template.value)
          ?.credentialStore ?? ""
      })
      body.append(
        idLabel,
        templateLabel,
        urlLabel,
        storeLabel,
        button("Crear y conectar", () => {
          if (!id.value.match(/^[a-z][a-z0-9-]*$/)) {
            notice = "Identificador inválido."
            render()
            return
          }
          if (
            (url.value.trim() && !endpointValid(url.value.trim())) ||
            (template.value === "openai-compatible" && !url.value.trim())
          ) {
            notice =
              "Indica un endpoint HTTP(S) sin credenciales; es obligatorio para la plantilla compatible."
            render()
            return
          }
          const input = {
            id: id.value,
            template: template.value,
            ...(url.value.trim() ? { baseUrl: url.value.trim() } : {}),
            ...(store.value.trim() ? { credential: { store: store.value.trim() } } : {}),
          }
          void run(() => api.create(input))
        }),
      )
    }
    body.append(button("Cerrar", close))
    dialog.replaceChildren(body)
  }
  const close = () => {
    if (
      !ready() &&
      !globalThis.confirm("Sin modelo predeterminado el agente seguirá deshabilitado. ¿Cerrar?")
    ) return
    if (!snapshot?.onboarding?.completedAt) {
      void run(async () => {
        await api.complete()
        dialog.close()
      }, "Onboarding completado.")
    } else dialog.close()
  }
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault()
    if (!busy) close()
  })
  return {
    async init() {
      try {
        await refresh()
        if (!snapshot.onboarding?.completedAt) {
          try {
            try {
              report = await api.start()
            } catch (error) {
              // Adaptador para servidores que solo implementan los endpoints previstos.
              // Solo se recurre a él cuando start no existe, nunca tras un fallo ambiguo.
              if (error?.status !== 404 && error?.status !== 405) throw error
              const result = await api.detect()
              const candidates = Array.isArray(result) ? result : (result?.detected ?? [])
              const created = [], existing = [], failed = []
              for (const item of candidates) {
                if (item.configured) {
                  existing.push(item)
                  continue
                }
                if (typeof item.template !== "string" || typeof item.credentialEnv !== "string") {
                  failed.push(item)
                  continue
                }
                const id = item.template
                try {
                  await api.create({
                    id,
                    template: item.template,
                    credential: { store: id },
                    ...(item.baseUrl ? { baseUrl: item.baseUrl } : {}),
                  }, { importEnv: item.credentialEnv, connect: true })
                  created.push(item)
                } catch {
                  failed.push(item)
                }
              }
              report = { detected: candidates, created, existing, failed }
            }
            detected = Array.isArray(report?.detected) ? report.detected : []
            await refresh()
            const choices = snapshot.routes.filter((route) => route.readiness?.state === "ready")
              .flatMap((route) =>
                (route.models ?? []).map((entry) => ({
                  provider: route.id,
                  model: entry?.ref?.model ?? entry?.model ?? entry,
                }))
              )
              .filter((entry) => typeof entry.model === "string")
            if (!snapshot.default && choices.length === 1) {
              await api.setDefault(choices[0])
              await refresh()
              notice = "Se eligió el único modelo listo como predeterminado."
            }
          } catch {
            notice = "No se pudo iniciar la detección automática; el servidor debe implementarla."
          }
          render()
          if (!dialog.open) dialog.showModal()
        }
      } catch {
        onChange({ ready: false })
        render()
        if (!dialog.open) dialog.showModal()
      }
    },
    async open() {
      try {
        await refresh()
      } catch {
        notice = "No se pudo cargar la administración."
        onChange({ ready: false })
      }
      render()
      if (!dialog.open) dialog.showModal()
    },
  }
}
