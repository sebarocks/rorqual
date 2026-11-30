/**
 * Shell del cliente web de Rorqual (M19).
 *
 * Dos paneles: sesiones y conversación. Solo cablea DOM sobre la lógica pura de `lib/`: el cliente
 * observa y opera el harness por HTTP y SSE, pero no compone componentes ni ejecuta el agente.
 *
 * Es de mismo origen: la cookie `HttpOnly` que deja el enlace de lanzamiento viaja sola en cada
 * petición, así que aquí no hay token, ni base URL configurable, ni `sessionStorage`. El modelo y
 * el tema elegidos en Ajustes usan `localStorage`; no guardan credenciales. El stream se
 * consume con `fetch` y no con `EventSource` porque así el cliente conoce el estado HTTP —un 401
 * significa que falta el enlace de lanzamiento— y elige el punto de reanudación (`lastSeq`).
 */
import { ApiError, createApi } from "./lib/api.js"
import { formatApprovalDetails } from "./lib/approval.js"
import { createConfirmation } from "./lib/confirm.js"
import { markdownNodes } from "./lib/markdown.js"
import {
  catalogModel,
  filterModels,
  MODEL_CHOICE_KEY,
  modelChoice,
  parseModelChoice,
  providerModels,
  resolveModelChoice,
  serializeModelChoice,
} from "./lib/model-catalog.js"
import {
  initialRunState,
  reduceRunState,
  runStateFromStatus,
  withSequence,
} from "./lib/run-state.js"
import { streamEvents } from "./lib/sse.js"
import { reduceStreaming } from "./lib/streaming.js"
import { describeToolResult } from "./lib/tool-result.js"
import { deriveTranscript, hasPendingCalls } from "./lib/transcript.js"

const TERMINAL_RUN_EVENTS = new Set(["run.completed", "run.failed", "run.cancelled"])

const els = {
  connection: document.querySelector("#connection"),
  error: document.querySelector("#error"),
  sessions: document.querySelector("#sessions"),
  refresh: document.querySelector("#refresh"),
  newSession: document.querySelector("#new-session"),
  quarantine: document.querySelector("#quarantine"),
  title: document.querySelector("#session-title"),
  meta: document.querySelector("#session-meta"),
  runStatus: document.querySelector("#run-status"),
  details: document.querySelector("#details"),
  cancel: document.querySelector("#cancel"),
  approvals: document.querySelector("#approvals"),
  transcript: document.querySelector("#transcript"),
  composer: document.querySelector("#composer"),
  input: document.querySelector("#input"),
  send: document.querySelector("#send"),
  createDialog: document.querySelector("#new-session-dialog"),
  createMode: document.querySelector("#create-mode"),
  createModeHelp: document.querySelector("#create-mode-help"),
  createModelName: document.querySelector("#create-model-name"),
  createModelSettings: document.querySelector("#create-model-settings"),
  createCancel: document.querySelector("#create-cancel"),
  createConfirm: document.querySelector("#create-confirm"),
  settingsButton: document.querySelector("#settings"),
  settingsDialog: document.querySelector("#settings-dialog"),
  settingsClose: document.querySelector("#settings-close"),
  settingsDone: document.querySelector("#settings-done"),
  settingsTabs: document.querySelector("#settings-tabs"),
  settingsTabModels: document.querySelector("#settings-tab-models"),
  settingsTabTheme: document.querySelector("#settings-tab-theme"),
  settingsModels: document.querySelector("#settings-models"),
  settingsTheme: document.querySelector("#settings-theme"),
  settingsProvider: document.querySelector("#settings-provider"),
  settingsFilterField: document.querySelector("#settings-filter-field"),
  settingsModelFilter: document.querySelector("#settings-model-filter"),
  settingsModelsList: document.querySelector("#settings-models-list"),
  settingsModelHelp: document.querySelector("#settings-model-help"),
  settingsOpaque: document.querySelector("#settings-opaque"),
  settingsOpaqueInput: document.querySelector("#settings-opaque-input"),
  settingsOpaqueSet: document.querySelector("#settings-opaque-set"),
  settingsThemeGrid: document.querySelector("#settings-theme-grid"),
  settingsThemeCurrent: document.querySelector("#settings-theme-current"),
  settingsMode: document.querySelector("#settings-mode"),
  detailsDialog: document.querySelector("#details-dialog"),
  detailsBody: document.querySelector("#details-body"),
  detailsClose: document.querySelector("#details-close"),
}

const state = {
  /** @type {ReturnType<typeof createApi> | undefined} */
  api: undefined,
  /**
   * Sesiones agrupadas por workspace (M6). El grupo `workspace: null` es «sin agrupar» y lo forman
   * las sesiones v0–v2 y las que el entrypoint no declaró.
   *
   * @type {ReadonlyArray<{ workspace: string | null, sessions: ReadonlyArray<{ id: string, createdAt: string, status: string, workspace?: string }> }>}
   */
  groups: [],
  /** @type {ReadonlyArray<{ id: string, createdAt: string, status: string, workspace?: string }>} */
  sessions: [],
  selectedId: undefined,
  /** @type {ReadonlyArray<{ role: string, content?: string, toolCallId?: string, toolCalls?: ReadonlyArray<{ id: string, name: string, input: unknown }> }>} */
  messages: [],
  run: initialRunState(),
  /** Texto del assistant en vuelo (`run.delta`); se vacía al llegar el mensaje cerrado (M1). */
  streaming: "",
  /**
   * Solicitudes de autorización pendientes de la sesión seleccionada, en orden de llegada. Se
   * siembran y se retiran con `approval.requested`/`approval.resolved` del stream, que es el único
   * canal del ciclo: la decisión vuelve por `respondApproval`.
   *
   * @type {ReadonlyArray<{ id: string, sessionId: string, kind: string, summary: string, details?: unknown }>}
   */
  approvals: [],
  /**
   * Ámbitos de decisión que la sesión puede aplicar (`["once"]` o `["once", "workspace"]`). El
   * detalle de la sesión los trae; sin `workspace`, la tarjeta no ofrece recordar la decisión.
   *
   * @type {ReadonlyArray<"once" | "workspace">}
   */
  approvalScopes: [],
  /**
   * Modos de ejecución que el despliegue puede aplicar (`GET /execution-modes`) y default del
   * store. Se cargan una vez, al abrir el alta.
   *
   * @type {ReadonlyArray<{ mode: string, available: boolean, enforcement?: string, backend?: string }>}
   */
  modes: [],
  /** @type {string | undefined} */
  defaultMode: undefined,
  /** `GET /execution-modes` se pidió una vez; los modos de un despliegue no cambian en caliente. */
  modesLoaded: false,
  /**
   * Catálogo de modelos por ruta (`GET /models`): la ruta, su dialecto, la procedencia del snapshot
   * y los modelos que ya cargó. Ajustes lista el de la ruta elegida; no descubre nada en red.
   *
   * @type {ReadonlyArray<{ route: string, dialect: string, source?: string, models: ReadonlyArray<{ provider: string, model: string, contextWindow?: number }> }>}
   */
  providers: [],
  /** Ref que el despliegue declara como default (`GET /models` → `default`), si la hay. */
  /** @type {{ provider: string, model: string } | undefined} */
  defaultModel: undefined,
  /**
   * Modelo de las sesiones nuevas, elegido en Ajustes. `undefined` significa que el alta omite
   * `model` y el servidor aplica su predeterminado.
   *
   * @type {{ provider: string, model: string } | undefined}
   */
  modelChoice: undefined,
  /** Ruta que Ajustes está mostrando; puede no tener modelo elegido todavía. */
  modelRoute: "",
  /** Filtro de la lista de modelos; se descarta al cambiar de ruta. */
  modelFilter: "",
  /** El catálogo se pidió una vez; una sesión nueva no necesita volver a bajarlo. */
  modelsLoaded: false,
  /** Pestaña visible de Ajustes (`models` o `theme`). */
  settingsTab: "models",
  /**
   * Detalle vivo de la sesión seleccionada, para la cabecera y el diálogo de detalles.
   *
   * @type {Record<string, unknown> | undefined}
   */
  detail: undefined,
  /** @type {AbortController | undefined} */
  stream: undefined,
  connection: "conectando",
  /** @type {string} */
  connectionKind: "connecting",
}

/**
 * Generación del stream. Cada `closeStream` la invalida, así que los callbacks de un stream viejo
 * no pueden pisar el estado del nuevo (F5).
 */
let streamGeneration = 0

/**
 * Seguimiento del fondo del transcript. Mientras el lector está abajo, cada mensaje nuevo lo deja
 * ahí; si scrollea hacia arriba a leer historial, el stream no lo devuelve al fondo a la fuerza.
 * El margen de 32px absorbe el redondeo de `scrollTop` sin fingir que el lector se movió.
 */
const TAIL_SLACK = 32
let followTail = true

/** Confirmación de borrado en dos pasos; el estado no vive en el DOM porque se re-renderiza (F4). */
const deleteConfirmations = createConfirmation({ onExpire: () => renderSessions() })

/**
 * Resultados de tool que el lector dejó desplegados, por identidad dentro del transcript.
 *
 * El transcript se repinta entero con cada mensaje (`replaceChildren`), así que el `open` de un
 * `<details>` no puede vivir en el nodo: se pierde en el siguiente repintado, y con el stream
 * llegando eso es cada pocos segundos (F4). Se vacía al cambiar de sesión.
 */
const expandedResults = new Set()

/**
 * Presentación de los modos de ejecución.
 *
 * El texto es parte de la promesa: `read-only` no ejecuta procesos (no es «shell de solo lectura»)
 * y `full` no es «sin límites» (el fs sigue acotado al workspace y la aprobación sigue activa).
 */
const MODE_TEXT = Object.freeze({
  "read-only": {
    label: "Solo lectura",
    help: "No escribe archivos ni ejecuta procesos. La red sigue disponible: no es una jaula.",
  },
  "workspace-write": {
    label: "Escritura en el workspace",
    help: "Los procesos corren aislados y solo escriben dentro del workspace.",
  },
  "full": {
    label: "Acceso total (sin sandbox)",
    help:
      "Sin aislamiento de procesos. El fs sigue acotado al workspace y cada llamada sigue pasando por aprobación.",
  },
})

function modeLabel(mode) {
  return MODE_TEXT[mode]?.label ?? mode
}

function modeHelp(mode) {
  return MODE_TEXT[mode]?.help ?? "Modo de ejecución del despliegue."
}

els.refresh.addEventListener("click", () => void loadSessions())
els.newSession.addEventListener("click", () => void openCreateDialog())
els.details.addEventListener("click", () => void openDetails())
els.detailsClose.addEventListener("click", () => els.detailsDialog.close())
els.createCancel.addEventListener("click", () => els.createDialog.close())
els.createModelSettings.addEventListener("click", () => void openSettings("models"))
// Un clic en el fondo del diálogo (el propio `<dialog>`) lo cierra, como Escape.
els.createDialog.addEventListener("click", (event) => {
  if (event.target === els.createDialog) els.createDialog.close()
})
els.settingsButton.addEventListener("click", () => void openSettings())
els.settingsClose.addEventListener("click", () => els.settingsDialog.close())
els.settingsDone.addEventListener("click", () => els.settingsDialog.close())
els.settingsDialog.addEventListener("click", (event) => {
  if (event.target === els.settingsDialog) els.settingsDialog.close()
})
els.settingsTabModels.addEventListener("click", () => showSettingsTab("models"))
els.settingsTabTheme.addEventListener("click", () => showSettingsTab("theme"))
els.settingsTabs.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
  event.preventDefault()
  const next = state.settingsTab === "models" ? "theme" : "models"
  showSettingsTab(next)
  const target = next === "models" ? els.settingsTabModels : els.settingsTabTheme
  target.focus()
})
els.settingsProvider.addEventListener("change", () => changeSettingsRoute())
els.settingsModelFilter.addEventListener("input", () => {
  state.modelFilter = els.settingsModelFilter.value
  renderModelList()
})
els.settingsOpaqueSet.addEventListener("click", () => setOpaqueModel())
els.settingsOpaqueInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault()
    setOpaqueModel()
  }
})
els.detailsDialog.addEventListener("click", (event) => {
  if (event.target === els.detailsDialog) els.detailsDialog.close()
})
els.createConfirm.addEventListener("click", () => void createSession())
els.createMode.addEventListener("change", () => {
  els.createModeHelp.textContent = modeHelp(els.createMode.value)
})
els.cancel.addEventListener("click", () => void cancelRun())
els.composer.addEventListener("submit", (event) => {
  event.preventDefault()
  void sendMessage()
})
els.input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault()
    void sendMessage()
  }
})
// Solo el gesto del lector mueve `followTail`: el scroll programático hacia el fondo lo reactiva.
els.transcript.addEventListener("scroll", () => {
  followTail = atTail()
})
globalThis.addEventListener("beforeunload", () => closeStream())

// Mismo origen (D179): la cookie viaja sola. Sin `--anonymous`, sin cookie no hay API y la página
// lo dice; el enlace de lanzamiento es lo que se abre, no esta URL.
state.api = createApi({ baseUrl: globalThis.location.origin })
renderConnection()
renderRun()
void loadSessions()

async function loadSessions() {
  if (!state.api) return
  try {
    const payload = await state.api.listSessions()
    // El servidor devuelve grupos; `sessions` plano se conserva para las operaciones que solo
    // necesitan ids (borrar, seleccionar) y para un servidor anterior sin agrupación.
    state.groups = Array.isArray(payload.groups)
      ? payload.groups
      : [{ workspace: null, sessions: payload.sessions ?? [] }]
    state.sessions = state.groups.flatMap((group) => group.sessions)
    renderSessions()
    renderQuarantine(payload.quarantined ?? [])
    clearError()
    // La insignia describe el stream, no la lista: con uno abierto manda su estado (F5).
    if (state.stream === undefined) setConnection("conectado", "open")
  } catch (error) {
    noteError(error)
  }
}

/**
 * Abre el alta de sesión y carga el modo y el catálogo de modelos.
 *
 * El modo se elige **una vez**: viaja en `POST /sessions` y la cabecera lo conserva. El modelo
 * también es inmutable al crear, pero se elige en Ajustes, no aquí: el alta solo lo resume.
 * No hay ruta para cambiarlos después, así que la UI no finge lo contrario.
 */
async function openCreateDialog() {
  if (!state.api) return
  clearError()
  try {
    await Promise.all([ensureModes(), ensureModels()])
    renderCreateForm()
    if (!els.createDialog.open) els.createDialog.showModal()
  } catch (error) {
    noteError(error)
  }
}

/** Carga una vez los modos que este despliegue puede aplicar. */
async function ensureModes() {
  if (!state.api || state.modesLoaded) return
  const payload = await state.api.executionModes()
  state.modes = Array.isArray(payload?.modes) ? payload.modes : []
  state.defaultMode = typeof payload?.default === "string" ? payload.default : undefined
  state.modesLoaded = true
}

/**
 * Carga una vez el catálogo de modelos y contrata la ref guardada.
 *
 * `GET /models` ya trae lo que cada ruta cargó —pinned, connected o deployment—, así que el cliente
 * no descubre modelos por su cuenta. Una ref guardada que dejó de existir se descarta en vez de
 * dejar un alta condenada al 400 del servidor.
 */
async function ensureModels() {
  if (!state.api || state.modelsLoaded) return
  const payload = await state.api.listModels()
  state.providers = Array.isArray(payload?.providers) ? payload.providers : []
  state.defaultModel = modelChoice(payload?.default)
  const stored = readModelChoice()
  state.modelChoice = resolveModelChoice(stored, state.providers)
  if (stored !== undefined && state.modelChoice === undefined) persistModelChoice()
  state.modelsLoaded = true
}

/** Pinta el alta: el modo y el modelo que Ajustes dejó elegido. */
function renderCreateForm() {
  const available = state.modes.filter((entry) => entry.available)
  const fallback = available.find((entry) => entry.mode === state.defaultMode)?.mode ??
    available[0]?.mode ?? "full"
  els.createMode.replaceChildren(
    ...state.modes.map((entry) =>
      el("option", {
        value: entry.mode,
        text: entry.available ? modeLabel(entry.mode) : `${modeLabel(entry.mode)} (no disponible)`,
        ...(entry.available ? {} : { disabled: "" }),
        ...(entry.mode === fallback ? { selected: "" } : {}),
      })
    ),
  )
  els.createMode.value = fallback
  els.createModeHelp.textContent = modeHelp(fallback)
  renderCreateModelSummary()
  els.createConfirm.disabled = false
}

/** Resume el modelo de Ajustes; el alta no lo elige. */
function renderCreateModelSummary() {
  const choice = state.modelChoice
  const name = choice !== undefined
    ? `${choice.provider} / ${choice.model}`
    : state.defaultModel === undefined
    ? "predeterminado del despliegue"
    : `predeterminado del despliegue · ${state.defaultModel.provider} / ${state.defaultModel.model}`
  els.createModelName.textContent = name
  els.createModelName.title = choice === undefined
    ? "El servidor aplica el modelo predeterminado del despliegue"
    : "Modelo elegido en Ajustes"
}

/**
 * Abre Ajustes en la pestaña pedida y refresca el catálogo.
 *
 * No cierra el alta si está abierta: los dos diálogos son modales y Ajustes queda encima, así que
 * «Cambiar» devuelve al alta al cerrar. El catálogo se pide una sola vez por página.
 */
async function openSettings(tab = "models") {
  if (!state.api) return
  clearError()
  showSettingsTab(tab)
  renderSettingsTheme()
  if (!els.settingsDialog.open) els.settingsDialog.showModal()
  try {
    await ensureModels()
    state.modelRoute = state.modelChoice?.provider ?? ""
    state.modelFilter = ""
    els.settingsModelFilter.value = ""
    renderSettingsModels()
  } catch (error) {
    // El banner vive detrás del modal: el panel también dice que el catálogo no llegó.
    els.settingsModelHelp.textContent = error instanceof Error
      ? error.message
      : "No se pudo cargar el catálogo."
    els.settingsModelHelp.classList.add("error")
    noteError(error)
  }
}

/** Cambia de pestaña: los dos paneles existen y solo se oculta uno. */
function showSettingsTab(tab) {
  state.settingsTab = tab
  const models = tab === "models"
  els.settingsTabModels.setAttribute("aria-selected", String(models))
  els.settingsTabTheme.setAttribute("aria-selected", String(!models))
  els.settingsTabModels.tabIndex = models ? 0 : -1
  els.settingsTabTheme.tabIndex = models ? -1 : 0
  els.settingsModels.hidden = !models
  els.settingsTheme.hidden = models
}

/** Rótulo de la ruta; la procedencia del snapshot dice de dónde salió el catálogo. */
function providerLabel(provider) {
  const catalog = Array.isArray(provider.models) ? provider.models : []
  const source = typeof provider.source === "string" && provider.source !== ""
    ? ` · ${providerSourceLabel(provider.source)}`
    : ""
  return `${provider.route} (${provider.dialect}${source})${
    catalog.length === 0 ? " · sin catálogo" : ` · ${catalog.length} modelo(s)`
  }`
}

function providerSourceLabel(source) {
  if (source === "pinned") return "snapshot del paquete"
  if (source === "connected") return "catálogo conectado"
  if (source === "deployment") return "tabla del despliegue"
  return "sin procedencia"
}

/** Texto de la opción sin modelo explícito; nombra el default si el despliegue lo declara. */
function defaultRouteLabel() {
  const choice = state.defaultModel
  return choice === undefined
    ? "Predeterminado del despliegue"
    : `Predeterminado del despliegue · ${choice.provider} / ${choice.model}`
}

function renderSettingsModels() {
  els.settingsProvider.replaceChildren(
    el("option", { value: "", text: defaultRouteLabel() }),
    ...state.providers.map((provider) =>
      el("option", { value: provider.route, text: providerLabel(provider) })
    ),
  )
  els.settingsProvider.value = state.modelRoute
  renderModelList()
}

/**
 * Pinta la lista de la ruta elegida, el campo de id opaco o el aviso de «sin modelo».
 *
 * El catálogo se filtra en cliente: una ruta como OpenRouter publica cientos de ids y el buscador
 * es lo que vuelve navegable la lista. El orden es el que publica el servidor.
 */
function renderModelList() {
  const route = state.modelRoute
  const provider = state.providers.find((candidate) => candidate.route === route)
  const models = provider === undefined ? [] : providerModels(state.providers, route)
  const hasCatalog = provider !== undefined && models.length > 0
  els.settingsFilterField.hidden = !hasCatalog
  els.settingsOpaque.hidden = provider === undefined || models.length > 0
  els.settingsModelFilter.disabled = !hasCatalog
  if (!hasCatalog) {
    state.modelFilter = ""
    els.settingsModelFilter.value = ""
  }
  els.settingsModelsList.replaceChildren()
  if (!hasCatalog) {
    els.settingsModelsList.hidden = true
    els.settingsOpaqueInput.value = state.modelChoice?.provider === route
      ? state.modelChoice.model
      : ""
  } else {
    els.settingsModelsList.hidden = false
    const visible = filterModels(models, state.modelFilter)
    if (visible.length === 0) {
      els.settingsModelsList.append(
        el("p", { class: "model-empty", text: "Ningún modelo coincide con el filtro." }),
      )
    } else {
      els.settingsModelsList.append(...visible.map((entry) => modelOption(route, entry)))
    }
  }
  renderSettingsModelHelp()
}

/** Fila de la lista: el id, su ventana de contexto y el radio que lo elige. */
function modelOption(route, entry) {
  const selected = state.modelChoice?.provider === route &&
    state.modelChoice.model === entry.model
  return el("label", { class: "model-option" }, [
    el("input", {
      type: "radio",
      name: "settings-model",
      value: entry.model,
      ...(selected ? { checked: "" } : {}),
      onchange: () => chooseModel(route, entry.model),
    }),
    el("span", { class: "model-option-name", text: entry.model }),
    ...(entry.contextWindow === undefined ? [] : [
      el("span", {
        class: "model-option-meta",
        text: `${entry.contextWindow.toLocaleString()} tokens`,
      }),
    ]),
  ])
}

/** Ayuda del panel: dice qué se enviará o qué falta para poder elegir. */
function renderSettingsModelHelp() {
  const route = state.modelRoute
  const provider = state.providers.find((candidate) => candidate.route === route)
  const models = provider === undefined ? [] : providerModels(state.providers, route)
  const choice = state.modelChoice?.provider === route ? state.modelChoice : undefined
  let text
  if (route === "") {
    text = state.defaultModel === undefined
      ? "La sesión se crea sin modelo explícito: el servidor decide el predeterminado."
      : `La sesión se crea sin modelo explícito: el servidor aplica ${state.defaultModel.provider} / ${state.defaultModel.model}.`
  } else if (provider === undefined) {
    text = "Elige una ruta de la API."
  } else if (models.length === 0) {
    text = choice === undefined
      ? `La ruta ${route} no declara catálogo: escribe el id exacto del modelo.`
      : `Se enviará ${route} / ${choice.model}; la ruta no declara catálogo.`
  } else if (choice === undefined) {
    text = `Elige un modelo del catálogo de ${route} (${models.length} disponible(s)).`
  } else {
    const info = catalogModel(state.providers, route, choice.model)
    text = info?.contextWindow === undefined
      ? `Se enviará ${route} / ${choice.model}.`
      : `Se enviará ${route} / ${choice.model} · ${info.contextWindow.toLocaleString()} tokens.`
  }
  els.settingsModelHelp.textContent = text
  els.settingsModelHelp.classList.remove("error")
}

/**
 * Cambia la ruta que Ajustes muestra.
 *
 * Explorar otra ruta no borra el modelo ya elegido: la ref guardada sigue vigente y solo cambia
 * cuando se elige un modelo de otra ruta o cuando se vuelve al predeterminado del despliegue.
 */
function changeSettingsRoute() {
  state.modelRoute = els.settingsProvider.value
  if (state.modelRoute === "" && state.modelChoice !== undefined) {
    state.modelChoice = undefined
    persistModelChoice()
    renderCreateModelSummary()
  }
  state.modelFilter = ""
  els.settingsModelFilter.value = ""
  renderModelList()
}

/** Elige un id de la ruta y lo guarda; el alta lo leerá del estado. */
function chooseModel(route, model) {
  state.modelChoice = { provider: route, model }
  persistModelChoice()
  renderCreateModelSummary()
  renderSettingsModelHelp()
}

/** Id opaco para una ruta sin catálogo; valida forma, no pertenencia. */
function setOpaqueModel() {
  const model = els.settingsOpaqueInput.value.trim()
  if (model === "" || /\s/.test(model)) {
    els.settingsModelHelp.textContent = "Escribe un id sin espacios."
    els.settingsModelHelp.classList.add("error")
    return
  }
  chooseModel(state.modelRoute, model)
}

/** Pinta las cinco paletas y el modo con el catálogo generado del contrato v2. */
function renderSettingsTheme() {
  const theme = globalThis.rorqualTheme
  if (theme === undefined) {
    els.settingsThemeGrid.replaceChildren()
    els.settingsThemeCurrent.textContent = "El tema no está disponible en este cliente."
    els.settingsMode.replaceChildren()
    return
  }
  const active = theme.actual()
  const catalogo = globalThis.RORQUAL_TEMAS
  const themes = Array.isArray(catalogo?.themes) && catalogo.themes.length > 0
    ? catalogo.themes
    : theme.temario().map((id) => ({ id, name: id, official: true }))
  els.settingsThemeGrid.replaceChildren(
    ...themes.map((entry) => themeCard(theme, entry, active.tema)),
  )
  els.settingsMode.replaceChildren(
    themeModeButton(theme, "light", "Claro", active.mode),
    themeModeButton(theme, "dark", "Oscuro", active.mode),
  )
  const nombre = themes.find((entry) => entry.id === active.tema)?.name ?? active.tema
  els.settingsThemeCurrent.textContent = `Activo: ${nombre} · ${
    active.mode === "dark" ? "oscuro" : "claro"
  }`
}

/** Tarjeta de una paleta: aplica en el acto y conserva el modo vigente. */
function themeCard(theme, entry, current) {
  const source = entry.official === true
    ? "paleta propia"
    : entry.basedOn === undefined
    ? "derivado no oficial"
    : `derivado no oficial de ${entry.basedOn.name} · ${entry.basedOn.author} · ${entry.basedOn.license}`
  return el("button", {
    type: "button",
    class: "theme-card",
    "aria-pressed": entry.id === current ? "true" : "false",
    onclick: () => {
      theme.definir(entry.id, theme.actual().mode)
      renderSettingsTheme()
    },
  }, [
    el("span", { class: "theme-card-name", text: entry.name }),
    el("span", { class: "theme-card-source", text: source }),
    el("span", { class: "theme-card-check", text: entry.id === current ? "activo" : "" }),
  ])
}

/** Botón del modo de color; la paleta es independiente y no se toca. */
function themeModeButton(theme, mode, label, current) {
  return el("button", {
    type: "button",
    class: "theme-mode-btn",
    "aria-pressed": mode === current ? "true" : "false",
    onclick: () => {
      theme.definir(theme.actual().tema, mode)
      renderSettingsTheme()
    },
  }, [el("span", { text: label })])
}

/** `localStorage` puede faltar o fallar (modo privado); Ajustes sigue funcionando sin persistir. */
function readModelChoice() {
  try {
    return parseModelChoice(globalThis.localStorage?.getItem(MODEL_CHOICE_KEY))
  } catch {
    return undefined
  }
}

function persistModelChoice() {
  try {
    const text = serializeModelChoice(state.modelChoice)
    if (text === "") globalThis.localStorage?.removeItem(MODEL_CHOICE_KEY)
    else globalThis.localStorage?.setItem(MODEL_CHOICE_KEY, text)
  } catch {
    // Sin persistencia la elección vale para esta página; no es un error de la UI.
  }
}

/**
 * Alta con el modo elegido. Sin modelo en Ajustes se omite `model`: el servidor aplica el default
 * del despliegue, que es una opción explícita de la pestaña Modelos.
 */
async function createSession() {
  if (!state.api) return
  try {
    const created = await state.api.createSession({
      mode: els.createMode.value === "" ? undefined : els.createMode.value,
      ...(state.modelChoice === undefined ? {} : { model: state.modelChoice }),
    })
    els.createDialog.close()
    clearError()
    await loadSessions()
    await selectSession(created.id)
  } catch (error) {
    noteError(error)
  }
}

async function deleteSession(id) {
  if (!state.api) return
  deleteConfirmations.clear(id)
  const selected = state.selectedId === id
  // El stream SSE retiene un lease de lectura del servidor (P8.7): si la sesión es la
  // seleccionada hay que cortarlo antes del DELETE. El cliente reintenta el `409` que aparece
  // mientras el servidor termina de soltar el lease.
  if (selected) closeStream()
  try {
    await state.api.deleteSession(id)
    if (selected) {
      state.selectedId = undefined
      state.messages = []
      state.approvals = []
      state.approvalScopes = []
      state.detail = undefined
      state.run = initialRunState()
      state.streaming = ""
      expandedResults.clear()
      renderTitle()
      renderApprovals()
      renderTranscript()
      renderRun()
    }
    await loadSessions()
  } catch (error) {
    // El borrado pudo fallar porque la sesión seguía ocupada: se reabre el stream para no dejar
    // la vista sin actualizaciones.
    if (
      selected && state.selectedId === id && error instanceof ApiError && error.code === "conflict"
    ) {
      openStream(id, state.run.lastSeq)
    }
    noteError(error)
  }
}

async function selectSession(id) {
  if (!state.api) return
  closeStream()
  // Cambiar de sesión siempre abre por el final del historial, aunque la anterior quedara a medio
  // leer.
  followTail = true
  state.selectedId = id
  state.messages = []
  state.approvals = []
  state.approvalScopes = []
  state.detail = undefined
  state.run = initialRunState()
  state.streaming = ""
  expandedResults.clear()
  renderTitle()
  renderSessions()
  renderApprovals()
  renderTranscript()
  renderRun()
  try {
    const detail = await state.api.getSession(id)
    if (state.selectedId !== id) return
    state.detail = detail
    state.messages = detail.messages ?? []
    // El detalle trae lo que espera decisión: el stream reanudado desde `lastSeq` no reproduce una
    // solicitud publicada antes de la suscripción, así que un cliente que llega tarde (o recarga)
    // la ve por aquí y puede contestarla.
    state.approvals = detail.approvals ?? []
    state.approvalScopes = detail.approvalScopes ?? []
    state.usage = detail.usage
    state.compaction = detail.compaction
    renderTitle()
    renderApprovals()
    // El detalle dice si la sesión corre; el estado del run debe nacer de ahí y no de `idle`, o
    // una sesión viva se ve parada y sin cancelación hasta el próximo evento (F3).
    state.run = withSequence(runStateFromStatus(detail.status), detail.lastSeq)
    renderTranscript()
    renderRun()
    // El detalle trae `lastSeq`: abrir el stream desde ahí es lo que impide perder los eventos
    // publicados entre la lectura y la suscripción (D69).
    openStream(id, detail.lastSeq)
  } catch (error) {
    noteError(error)
  }
}

/** Refresca el detalle de la sesión activa sin cerrar el stream (uso y compactación). */
async function refreshDetail() {
  if (!state.api || state.selectedId === undefined) return
  const id = state.selectedId
  try {
    const detail = await state.api.getSession(id)
    if (state.selectedId !== id) return
    state.detail = detail
    state.messages = detail.messages ?? []
    state.usage = detail.usage
    state.compaction = detail.compaction
    renderTitle()
    renderTranscript()
    renderRun()
  } catch (error) {
    noteError(error)
  }
}

function openStream(id, since) {
  if (!state.api) return
  closeStream()
  const controller = new AbortController()
  const generation = ++streamGeneration
  state.stream = controller
  setConnection("conectando", "connecting")
  void streamEvents({
    url: state.api.eventsUrl(id),
    since,
    signal: controller.signal,
    onOpen: () => {
      if (generation === streamGeneration) setConnection("en vivo", "open")
    },
    // El stream terminó sin abort: el bucle interno va a reintentar. Sin este aviso la insignia
    // se quedaba en "en vivo" durante la reconexión (F5).
    onClose: () => {
      if (generation === streamGeneration) setConnection("reconectando", "reconnecting")
    },
    onError: (error) => {
      if (generation !== streamGeneration) return
      if (error instanceof ApiError && error.status === 401) {
        // Sin cookie no se reintenta: el enlace de lanzamiento es la entrada.
        controller.abort()
        setConnection("sin credencial", "error")
        noteError(error)
      } else if (error instanceof ApiError && error.status === 404) {
        controller.abort()
        state.selectedId = undefined
        renderTitle()
        setConnection("sesión ausente", "error")
        showError(error)
        void loadSessions()
      } else {
        setConnection("reconectando", "reconnecting")
      }
    },
    onFrame: (frame) => {
      if (state.selectedId === id) handleFrame(frame)
    },
  }).finally(() => {
    if (generation !== streamGeneration) return
    state.stream = undefined
    // Un estado terminal fijado por `onError` no se pisa con el cierre genérico.
    if (state.connectionKind !== "error") setConnection("desconectado", "idle")
  })
}

function closeStream() {
  // Invalida los callbacks del stream que se cierra antes de abortarlo: su `.finally` no puede
  // tocar el estado del stream siguiente (F5).
  streamGeneration += 1
  if (!state.stream) return
  state.stream.abort()
  state.stream = undefined
  if (state.connectionKind !== "error") setConnection("desconectado", "idle")
}

function handleFrame(frame) {
  const seq = Number(frame.id)
  if (Number.isInteger(seq)) state.run = withSequence(state.run, seq)

  if (frame.event === "ready") {
    renderRun()
    return
  }
  if (frame.event === "error") {
    const payload = parseData(frame.data)
    const code = typeof payload?.code === "string" ? ` [${payload.code}]` : ""
    showError(new Error(`${payload?.message ?? "stream error"}${code}`))
    return
  }

  const event = parseData(frame.data)
  if (!event || typeof event.type !== "string") return

  // El delta solo cambia el texto en vuelo: no toca `state.messages` ni el estado del run, y se
  // repinta el transcript porque el nodo del assistant en curso todavía no existe.
  if (event.type === "run.delta") {
    state.streaming = reduceStreaming(state.streaming, event)
    // Se actualiza solo el nodo en vuelo: reconstruir todo el transcript por cada token haría que
    // la latencia percibida dependiera del tamaño de la conversación.
    updateStreaming()
    return
  }

  // El resto de eventos también ajusta el buffer: el assistant cerrado lo vacía y un desenlace
  // —fallo o cancelación— no puede dejar texto en vuelo colgado. Solo se repinta si cambió.
  const streamingBefore = state.streaming
  state.streaming = reduceStreaming(state.streaming, event)

  if (event.type === "session.compacted") {
    // La frontera cambia el contexto del modelo, no el historial: se refresca la vista para
    // actualizar la marca y el uso sin cerrar el stream.
    void refreshDetail()
  }
  if (event.type === "run.message") {
    state.messages = [...state.messages, event.message]
    renderTranscript()
  } else if (state.streaming !== streamingBefore) {
    updateStreaming()
  }
  if (event.type === "approval.requested") {
    // La reanudación del stream puede reenviar el backlog: la solicitud se siembra una sola vez.
    if (!state.approvals.some((pending) => pending.id === event.request.id)) {
      state.approvals = [...state.approvals, event.request]
      renderApprovals()
    }
  } else if (event.type === "approval.resolved") {
    // La solicitud se resuelve una sola vez: se retira la tarjeta aunque la haya contestado otro
    // cliente o el plazo.
    state.approvals = state.approvals.filter((request) => request.id !== event.approvalId)
    renderApprovals()
  }
  state.run = reduceRunState(state.run, event)
  renderRun()

  // El estado de la sesión cambió en el servidor: refrescar la lista sin polling. `run.message`
  // queda fuera a propósito: es contenido, no un cambio de estado, y refrescar por cada mensaje
  // gastaría el límite de peticiones por credencial.
  if (TERMINAL_RUN_EVENTS.has(event.type)) void refreshDetail()
  if (
    event.type === "run.started" || TERMINAL_RUN_EVENTS.has(event.type) ||
    event.type.startsWith("session.")
  ) {
    void loadSessions()
  }
}

async function sendMessage() {
  const text = els.input.value.trim()
  if (!state.api || !state.selectedId || !text) return
  // El envío por Enter no pasa por el botón deshabilitado: el guardia es el estado del run.
  if (state.run.status === "running") return
  try {
    await state.api.sendMessage(state.selectedId, text)
    els.input.value = ""
    if (!state.stream) openStream(state.selectedId, state.run.lastSeq)
  } catch (error) {
    noteError(error)
  }
}

async function cancelRun() {
  if (!state.api || !state.selectedId) return
  try {
    await state.api.cancelRun(state.selectedId)
  } catch (error) {
    noteError(error)
  }
}

/**
 * Contesta una solicitud y retira su tarjeta.
 *
 * La tarjeta también desaparece con el evento `approval.resolved`, pero se retira en el acto para
 * que un segundo clic no mande una decisión que ya no existe.
 *
 * @param {{ id: string, sessionId: string }} request
 * @param {"allowed" | "denied"} outcome
 * @param {"once" | "workspace"} scope
 */
async function resolveApproval(request, outcome, scope) {
  if (!state.api) return
  try {
    // La sesión viaja en la propia solicitud: no depende de cuál esté seleccionada al pulsar.
    await state.api.respondApproval(request.sessionId, request.id, {
      outcome,
      ...(scope === "workspace" ? { scope } : {}),
    })
    state.approvals = state.approvals.filter((pending) => pending.id !== request.id)
    renderApprovals()
  } catch (error) {
    noteError(error)
  }
}

function renderApprovals() {
  els.approvals.replaceChildren()
  if (state.approvals.length === 0) {
    els.approvals.hidden = true
    renderRun()
    return
  }
  els.approvals.hidden = false
  for (const request of state.approvals) {
    // El detalle es opcional y puede ser largo: se pinta en su propio bloque, ya serializado y
    // acotado por la lógica pura (y como texto, no como HTML).
    const details = formatApprovalDetails(request.details)
    // «Recordar» solo aparece si la sesión tiene almacén de reglas y la solicitud trae la huella
    // que ata la regla a esta operación exacta (M4b).
    const remember = state.approvalScopes.includes("workspace") &&
        request.inputDigest !== undefined
      ? el("input", { type: "checkbox", class: "approval-remember-input" })
      : undefined
    els.approvals.append(
      el("div", { class: "approval" }, [
        el("p", { class: "approval-summary" }, [
          el("span", { class: "approval-kind", text: request.kind }),
          el("span", { text: request.summary }),
        ]),
        ...(details ? [el("pre", { class: "approval-details", text: details })] : []),
        ...(remember === undefined ? [] : [
          el("label", { class: "approval-remember" }, [
            remember,
            el("span", { text: "Recordar para este workspace" }),
          ]),
        ]),
        el("div", { class: "approval-actions" }, [
          el("button", {
            type: "button",
            class: "allow",
            text: "Permitir",
            onclick: () =>
              void resolveApproval(
                request,
                "allowed",
                remember?.checked === true ? "workspace" : "once",
              ),
          }),
          el("button", {
            type: "button",
            class: "deny",
            text: "Denegar",
            onclick: () =>
              void resolveApproval(
                request,
                "denied",
                remember?.checked === true ? "workspace" : "once",
              ),
          }),
        ]),
      ]),
    )
  }
  renderRun()
}

function renderSessions() {
  els.sessions.replaceChildren()
  if (state.sessions.length === 0) {
    els.sessions.append(el("li", { class: "empty", text: "Sin sesiones" }))
    return
  }
  // Una única sesión sin workspace mantiene la lista plana; con más grupos, cada workspace —o
  // «sin agrupar»— lleva su encabezado. El grupo es una proyección de la cabecera (D119), no una
  // jerarquía del almacenamiento.
  const showGroups = state.groups.length > 1 || (state.groups[0]?.workspace ?? null) !== null
  for (const group of state.groups) {
    if (showGroups) {
      els.sessions.append(
        el("li", {
          class: "session-group",
          text: group.workspace ?? "sin agrupar",
          title: group.workspace ?? "Sesiones sin workspace declarado",
        }),
      )
    }
    for (const session of group.sessions) {
      const selected = session.id === state.selectedId
      const armed = deleteConfirmations.isArmed(session.id)
      const li = el("li", { class: selected ? "session selected" : "session" })
      li.append(
        el("button", {
          type: "button",
          class: "session-main",
          onclick: () => void selectSession(session.id),
        }, [
          el("span", { class: "session-id", text: session.id }),
          el("span", { class: `badge badge-${session.status}`, text: session.status }),
        ]),
        el("button", {
          type: "button",
          class: armed ? "session-delete danger" : "session-delete",
          text: armed ? "¿Seguro?" : "Borrar",
          onclick: () => requestDelete(session.id),
        }),
      )
      els.sessions.append(li)
    }
  }
}

function renderQuarantine(quarantined) {
  if (!quarantined.length) {
    els.quarantine.hidden = true
    els.quarantine.textContent = ""
    return
  }
  const ids = quarantined.map((session) => session.id).join(", ")
  els.quarantine.hidden = false
  els.quarantine.textContent =
    `${quarantined.length} archivo(s) en cuarentena: ${ids}. Revisa los .corrupt del directorio de sesiones.`
}

/** ¿El transcript está enseñando su última línea (con el margen de `TAIL_SLACK`)? */
function atTail() {
  const t = els.transcript
  return t.scrollHeight - t.scrollTop - t.clientHeight <= TAIL_SLACK
}

/** Baja al último mensaje solo si el lector no se fue a mirar el historial. */
function stickToTail() {
  if (!followTail) return
  els.transcript.scrollTop = els.transcript.scrollHeight
}

/**
 * Deja el scroll donde corresponde tras repintar el transcript: al fondo si el lector lo seguía, o
 * en su posición anterior —acotada al alto nuevo— si estaba leyendo historial.
 */
function settleScroll(previousTop) {
  const bottom = els.transcript.scrollHeight - els.transcript.clientHeight
  els.transcript.scrollTop = followTail ? bottom : Math.min(previousTop, bottom)
}

function renderTranscript() {
  // `replaceChildren` reinicia el scroll: la posición del lector se mide antes de vaciar el nodo y
  // se restaura después, porque el stream sigue llegando mientras alguien lee hacia arriba.
  const previousTop = els.transcript.scrollTop
  els.transcript.replaceChildren()
  const items = deriveTranscript(state.messages)
  if (items.length === 0 && state.streaming === "") {
    els.transcript.append(
      el("p", {
        class: "empty",
        text: state.selectedId ? "Sin mensajes." : "Selecciona una sesión.",
      }),
    )
    settleScroll(previousTop)
    renderRun()
    return
  }
  for (const [index, item] of items.entries()) {
    if (item.kind === "assistant") {
      const node = el("article", { class: "message message-assistant" }, [
        el("span", { class: "message-role", text: "assistant" }),
      ])
      if (item.content) node.append(messageContent(item.content))
      for (const call of item.toolCalls) node.append(toolCallNode(call))
      els.transcript.append(node)
    } else if (item.kind === "tool") {
      els.transcript.append(
        el("article", { class: "message message-tool" }, [
          el("span", { class: "message-role", text: `tool${item.name ? `:${item.name}` : ""}` }),
          // Un resultado huérfano es el mismo contenido que el de una llamada —y puede ser enorme—
          // y no es markdown: se pliega igual. El índice lo identifica mientras el historial solo
          // crezca por el final.
          toolResultNode(`tool-${index}`, item.name, item.content),
        ]),
      )
    } else {
      els.transcript.append(
        el("article", { class: "message message-user" }, [
          el("span", { class: "message-role", text: "user" }),
          messageContent(item.content),
        ]),
      )
    }
  }
  // Texto en vuelo (M1): se pinta como un assistant más, pero no forma parte de la lista de
  // mensajes. Al llegar el mensaje cerrado, el buffer se vacía y el nodo desaparece.
  if (state.streaming !== "") els.transcript.append(streamingNode())
  settleScroll(previousTop)
  renderRun()
}

/** Nodo del assistant en vuelo; solo lo usa `renderTranscript` y `updateStreaming`. */
function streamingNode() {
  return el("article", { class: "message message-assistant message-streaming" }, [
    el("span", { class: "message-role", text: "assistant" }),
    el("p", { class: "message-content", text: state.streaming }),
  ])
}

/**
 * Actualiza el texto en vuelo sin reconstruir el transcript.
 *
 * Si el buffer queda vacío, retira el nodo; si el nodo existe, cambia su texto; si no existe, lo
 * añade al final. Mantener el scroll al fondo —cuando el lector lo sigue— es parte de la misma
 * operación.
 */
function updateStreaming() {
  const current = els.transcript.querySelector(".message-streaming")
  if (state.streaming === "") {
    current?.remove()
    return
  }
  if (current) {
    const content = current.querySelector(".message-content")
    if (content) content.textContent = state.streaming
  } else {
    els.transcript.append(streamingNode())
  }
  stickToTail()
}

function toolCallNode(call) {
  const node = el("div", { class: "tool-call" }, [
    el("div", { class: "tool-call-head" }, [
      el("strong", { text: call.name }),
      el("span", {
        class: call.state === "done" ? "badge badge-open" : "badge badge-running",
        text: call.state === "done" ? "resultado" : "pendiente",
      }),
    ]),
    el("pre", { text: JSON.stringify(call.input, null, 2) ?? String(call.input) }),
  ])
  if (call.state === "done") node.append(toolResultNode(call.id, call.name, call.result ?? ""))
  return node
}

/**
 * Resultado de una tool, plegado por defecto.
 *
 * `read_file` devuelve el archivo leído, `write_file` su confirmación con el contenido escrito y
 * `run_command` la salida del proceso: cualquiera de los tres llena el transcript. El cuerpo va en
 * un `<details>` que nace cerrado y el `summary` lleva el resumen de `lib/tool-result.js` —líneas,
 * bytes, código de salida o el fallo—, así que lo plegado sigue diciendo lo que importa. El estado
 * de apertura vive en `expandedResults` porque el transcript se repinta entero.
 *
 * @param {string} key Identidad del resultado dentro del transcript.
 * @param {string | undefined} name Nombre de la tool que produjo el resultado.
 * @param {string} content Resultado tal como lo ve el modelo.
 */
function toolResultNode(key, name, content) {
  const { failed, summary } = describeToolResult(name, content)
  const details = el("details", { class: failed ? "tool-result failed" : "tool-result" }, [
    el("summary", { text: summary }),
    el("pre", { text: content }),
  ])
  details.open = expandedResults.has(key)
  details.addEventListener("toggle", () => {
    if (details.open) expandedResults.add(key)
    else expandedResults.delete(key)
  })
  return details
}

function renderRun() {
  const hasSession = state.selectedId !== undefined
  const items = deriveTranscript(state.messages)
  // Una solicitud pendiente es el estado más informativo: el run está vivo pero no avanza sin
  // decisión.
  els.runStatus.textContent = state.approvals.length
    ? "approval"
    : hasPendingCalls(items)
    ? "tools"
    : state.run.status
  els.runStatus.className = state.approvals.length
    ? "badge badge-approval"
    : `badge badge-${state.run.status === "running" ? "running" : "idle"}`
  if (state.run.lastError) els.runStatus.title = state.run.lastError
  else if (state.usage !== undefined) {
    const limit = state.usage.limit === undefined ? "" : ` / ${state.usage.limit}`
    els.runStatus.title =
      `Tokens: contexto ~${state.usage.contextTokens}${limit}; input ${state.usage.inputTokens}; output ${state.usage.outputTokens}${
        state.compaction === undefined
          ? ""
          : `; compactado en ${state.compaction.tokensBefore} tokens`
      }`
  } else els.runStatus.removeAttribute("title")
  // Un run a la vez por sesión: el servidor rechaza el segundo con `conflict`, así que se deshabilita
  // el envío mientras corre y se deja el compositor para escribir el siguiente mensaje.
  const running = state.run.status === "running"
  els.cancel.disabled = !hasSession || !running
  els.details.disabled = !hasSession
  els.input.disabled = !hasSession
  els.send.disabled = !hasSession || running
  els.send.title = running ? "Espera a que termine el run o cancélalo" : ""
}

/**
 * Título y metadatos de la sesión activa.
 *
 * El modo y el modelo salen del detalle: son la frontera y el motor de esta sesión, y no cambian
 * después del alta. El título del nodo conserva la ruta completa cuando hay `workspace`.
 */
function renderTitle() {
  els.title.textContent = state.selectedId ?? "Sin sesión"
  els.title.title = state.detail?.workspace ?? state.selectedId ?? ""
  els.meta.replaceChildren()
  if (state.selectedId === undefined) {
    els.details.disabled = true
    return
  }
  const detail = state.detail
  if (detail?.mode !== undefined) {
    els.meta.append(
      el("span", {
        class: "badge badge-mode",
        text: modeLabel(detail.mode),
        title: modeHelp(detail.mode),
      }),
    )
  }
  const model = formatModel(detail?.model)
  if (model !== undefined) {
    els.meta.append(
      el("span", { class: "session-model", text: model, title: "Modelo de la sesión" }),
    )
  }
  els.details.disabled = false
}

/** `provider / modelo` de una ref, o `undefined` si la sesión no declara ninguna. */
function formatModel(model) {
  if (typeof model !== "object" || model === null) return undefined
  const provider = typeof model.provider === "string" ? model.provider : ""
  const name = typeof model.model === "string" ? model.model : ""
  if (provider === "" && name === "") return undefined
  return `${provider} / ${name}`
}

/**
 * Abre el detalle de la sesión activa.
 *
 * Se relee la vista para que el diálogo no muestre un estado viejo: el stream solo trae eventos, y
 * el uso, la compactación o el modo registrado no viajan en cada frame.
 */
async function openDetails() {
  if (!state.api || state.selectedId === undefined) return
  const id = state.selectedId
  try {
    const detail = await state.api.getSession(id)
    if (state.selectedId !== id) return
    state.detail = detail
    renderTitle()
    renderDetails(detail)
    if (!els.detailsDialog.open) els.detailsDialog.showModal()
  } catch (error) {
    noteError(error)
  }
}

/** Cuerpo del diálogo de detalles; todo es texto, no HTML del modelo. */
function renderDetails(detail) {
  const usage = detail.usage
  const containment = detail.containment
  const rows = [
    ["Sesión", detail.id],
    ["Creada", formatDate(detail.createdAt)],
    ["Workspace", detail.workspace ?? "sin declarar"],
    ["Perfil", detail.profile ?? "el del lanzamiento"],
    ["Modelo", formatModel(detail.model) ?? "predeterminado del despliegue"],
    ["Modo", `${modeLabel(detail.mode)} (${detail.mode})`],
    [
      "Enforcement",
      containment === undefined
        ? "no disponible en este binario"
        : `${containment.enforcement} · backend ${containment.backend}`,
    ],
    ["Estado", `${detail.status} · ${detail.lastSeq ?? 0} evento(s)`],
    [
      "Aprobaciones",
      `${Array.isArray(detail.approvals) ? detail.approvals.length : 0} pendiente(s) · ámbitos ${
        (detail.approvalScopes ?? []).join(", ") || "—"
      }`,
    ],
    [
      "Uso",
      usage === undefined
        ? "sin medición"
        : `contexto ~${usage.contextTokens}${
          usage.limit === undefined ? "" : ` / ${usage.limit}`
        } · input ${usage.inputTokens} · output ${usage.outputTokens}`,
    ],
    [
      "Compactación",
      detail.compaction === undefined
        ? "sin compactaciones"
        : `corte en ${detail.compaction.tokensBefore} tokens`,
    ],
    [
      "Prompt",
      Array.isArray(detail.prompt?.sections) && detail.prompt.sections.length > 0
        ? detail.prompt.sections.map((section) => section.name).join(", ")
        : "sin prompt",
    ],
    ["Mensajes", String(Array.isArray(detail.messages) ? detail.messages.length : 0)],
  ]
  els.detailsBody.replaceChildren(
    el(
      "dl",
      { class: "details-list" },
      rows.flatMap(([term, value]) => [
        el("dt", { text: term }),
        el("dd", { text: String(value) }),
      ]),
    ),
    el("p", {
      class: "details-note",
      text:
        "El modo y el modelo se fijan al crear la sesión: no se cambian en caliente. Para cambiar el modelo de las próximas sesiones, usa Ajustes.",
    }),
  )
}

function formatDate(value) {
  if (typeof value !== "string") return "—"
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

function setConnection(text, kind) {
  state.connection = text
  state.connectionKind = kind
  els.connection.textContent = text
  els.connection.className = `badge badge-${kind}`
}

function renderConnection() {
  els.connection.textContent = state.connection
  els.connection.className = `badge badge-${state.connectionKind}`
}

/**
 * Clic en "Borrar": el primero arma la confirmación y el segundo, dentro de la ventana, borra.
 * El estado de la confirmación vive en `lib/confirm.js` y se repinta al re-render (F4).
 *
 * @param {string} id
 */
function requestDelete(id) {
  if (deleteConfirmations.click(id)) void deleteSession(id)
  else renderSessions()
}

/**
 * Muestra un error; un 401 no es un fallo cualquiera: falta la cookie de sesión.
 *
 * La entrada del navegador es el enlace de lanzamiento que imprime el proceso, así que el mensaje
 * dice qué abrir en vez de dejar el `unauthorized` del sobre.
 */
function noteError(error) {
  if (error instanceof ApiError && error.status === 401) {
    setConnection("sin credencial", "error")
    showError(
      new Error(
        "Sin cookie de sesión. Abre el enlace de lanzamiento que imprime el proceso «web».",
      ),
    )
    return
  }
  showError(error)
}

function showError(error) {
  const suffix = error instanceof ApiError && error.code !== "internal" ? ` [${error.code}]` : ""
  els.error.textContent = `${error instanceof Error ? error.message : String(error)}${suffix}`
  els.error.hidden = false
}

function clearError() {
  els.error.hidden = true
  els.error.textContent = ""
}

function parseData(data) {
  try {
    return JSON.parse(data)
  } catch {
    return undefined
  }
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) {
    if (key === "class") node.className = value
    else if (key === "text") node.textContent = value
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value)
    else if (value !== undefined && value !== null) node.setAttribute(key, String(value))
  }
  for (const child of children) node.append(child)
  return node
}

/**
 * Fábrica para el mapper de markdown (M22): `el()` construye elementos y `create.text` los nodos de
 * texto, que `el()` no sabe crear.
 */
function create(tag, props, children) {
  return el(tag, props, children)
}
create.text = (value) => document.createTextNode(value)

/**
 * Contenido de un mensaje: markdown para el modelo (assistant y user) y texto literal para el
 * resto. El escape es por construcción: el mapper solo produce nodos y atributos que él decide.
 */
function messageContent(text) {
  return el("div", { class: "message-content" }, markdownNodes(text, create))
}
