/**
 * Shell de la composición `web-a2ui` (cortes 3–5 y shell del corte 1).
 *
 * La página es una sola: sidebar de sesiones agrupadas por workspace, cabecera con las pestañas
 * Chat y Trayectoria, el canvas de la conversación y el composer. Las dos vistas están montadas y el
 * cambio de pestaña solo alterna su visibilidad, así que no se pierden scroll, stream, foco ni
 * borrador. El canvas es la columna de conversación y sobrevive a la recarga porque se reconstruye
 * del historial guardado, aplicando otra vez los `toolResult.messages` de `render_ui`.
 *
 * El cliente no es un segundo harness: reutiliza la capa de transporte y transcript de `web-basic`
 * (`/lib/*`) y aporta lo propio de A2UI —catálogo, store, renderer, temas y esta composición—. La
 * trayectoria se deriva del log en `lib/trajectory.js`; no hay un almacén paralelo.
 */

import { formatApprovalDetails } from "/lib/approval.js"
import { ApiError, createApi } from "/lib/api.js"
import { copyCodeText, enhanceCodeBlocks } from "/lib/code-copy.js"
import { modeHelp, modeLabel } from "/lib/execution-modes.js"
import { markdownNodes } from "/lib/markdown.js"
import { createTabs } from "/lib/tabs.js"
import {
  initialRunState,
  reduceRunState,
  runStateFromStatus,
  withSequence,
} from "/lib/run-state.js"
import { streamEvents } from "/lib/sse.js"
import { reduceStreaming } from "/lib/streaming.js"
import { compileCatalog } from "/a2ui/lib/a2ui/catalog.js"
import { createRenderer, failureBlock } from "/a2ui/lib/a2ui/renderer.js"
import { createSurfaceStore } from "/a2ui/lib/a2ui/surface.js"
import { checkSnapshotSize, MAX_ACTION_BYTES, surfaceOfSnapshot } from "/a2ui/lib/a2ui/snapshot.js"
import { createSnapshot } from "/a2ui/lib/a2ui/tree.js"
import { actionSummary, callSummary, formatInput } from "/a2ui/lib/calls.js"
import { createConfirmation } from "/a2ui/lib/confirm.js"
import { createSurfaceLifecycle } from "/a2ui/lib/surfaces.js"
import { createProviderPanel } from "/a2ui/lib/provider-panel.js"
import { renderThemePanel } from "/a2ui/lib/theme-settings.js"
import { createWebSearchApi, createWebSearchPanel } from "/a2ui/lib/web-search-panel.js"
import {
  contextValue,
  deriveTrajectory,
  filterTrajectory,
  formatDuration,
  groupByTurn,
  parseActionContent,
  TRAJECTORY_FILTERS,
  trajectoryJson,
  trajectoryText,
} from "/a2ui/lib/trajectory.js"

const SESSION_KEY = "rorqual.a2ui.session"
const DRAFTS_KEY = "rorqual.a2ui.drafts"
const TABS_KEY = "rorqual.a2ui.tabs"
const TRAJECTORY_KEY = "rorqual.a2ui.trajectory"
const TOOL_OUTPUTS_KEY = "rorqual.a2ui.outputs"
const TERMINAL_RUN_EVENTS = new Set(["run.completed", "run.failed", "run.cancelled"])
const TAIL_SLACK = 32
/** Etiqueta corta del tipo de ítem de la trayectoria; el `kind` sigue siendo el dato. */
const KIND_LABELS = Object.freeze({
  action: "acción",
  approval: "aprobación",
  assistant: "agente",
  call: "llamada",
  error: "error",
  event: "evento",
  queue: "cola",
  read: "lectura",
  reject: "rechazo",
  run: "run",
  surface: "superficie",
  tool: "resultado",
  usage: "uso",
  user: "tú",
})

const els = {
  sessions: document.querySelector("#sessions"),
  sessionsRefresh: document.querySelector("#sessions-refresh"),
  session: document.querySelector("#session"),
  quarantine: document.querySelector("#quarantine"),
  newSession: document.querySelector("#new-session"),
  sessionTitle: document.querySelector("#session-title"),
  sessionMeta: document.querySelector("#session-meta"),
  connection: document.querySelector("#connection"),
  runStatus: document.querySelector("#run-status"),
  tabChat: document.querySelector("#tab-chat"),
  tabTrajectory: document.querySelector("#tab-trajectory"),
  panelChat: document.querySelector("#panel-chat"),
  panelTrajectory: document.querySelector("#panel-trajectory"),
  chatScroll: document.querySelector("#chat-scroll"),
  transcript: document.querySelector("#transcript"),
  approvals: document.querySelector("#approvals"),
  error: document.querySelector("#error"),
  composer: document.querySelector("#composer"),
  queue: document.querySelector("#queue"),
  input: document.querySelector("#input"),
  send: document.querySelector("#send"),
  cancel: document.querySelector("#cancel"),
  providerBanner: document.querySelector("#provider-banner"),
  providerBannerAction: document.querySelector("#provider-banner-action"),
  catalogSummary: document.querySelector("#catalog-summary"),
  trajectoryFilter: document.querySelector("#trajectory-filter"),
  trajectoryFollow: document.querySelector("#trajectory-follow"),
  trajectoryRaw: document.querySelector("#trajectory-raw"),
  trajectoryCopy: document.querySelector("#trajectory-copy"),
  trajectoryStatus: document.querySelector("#trajectory-status"),
  trajectory: document.querySelector("#trajectory"),
  settings: document.querySelector("#settings"),
  settingsDialog: document.querySelector("#settings-dialog"),
  settingsClose: document.querySelector("#settings-close"),
  settingsDone: document.querySelector("#settings-done"),
  settingsTabProviders: document.querySelector("#settings-tab-providers"),
  settingsTabSearch: document.querySelector("#settings-tab-search"),
  settingsTabTheme: document.querySelector("#settings-tab-theme"),
  settingsProviders: document.querySelector("#settings-providers"),
  settingsSearch: document.querySelector("#settings-search"),
  settingsTheme: document.querySelector("#settings-theme"),
  settingsThemeGrid: document.querySelector("#settings-theme-grid"),
  settingsThemeCurrent: document.querySelector("#settings-theme-current"),
  settingsMode: document.querySelector("#settings-mode"),
  providerPanel: document.querySelector("#provider-panel"),
  webSearchPanel: document.querySelector("#web-search-panel"),
  newSessionDialog: document.querySelector("#new-session-dialog"),
  createMode: document.querySelector("#create-mode"),
  createModeHelp: document.querySelector("#create-mode-help"),
  createCancel: document.querySelector("#create-cancel"),
  createConfirm: document.querySelector("#create-confirm"),
}

const state = {
  api: undefined,
  agentReady: false,
  providersLoaded: false,
  openingSession: false,
  providerPanel: undefined,
  webSearchPanel: undefined,
  settingsTabs: undefined,
  catalog: undefined,
  renderer: undefined,
  store: undefined,
  sessionId: undefined,
  detail: undefined,
  messages: [],
  approvals: [],
  run: initialRunState(),
  streaming: "",
  stream: undefined,
  generation: 0,
  surfaces: createSurfaceLifecycle(),
  /** Tarjeta de cada llamada (`toolCallId` → nodo y piezas): el resultado la rellena en el sitio. */
  callNodes: new Map(),
  /** Sesiones con borrado HTTP en curso para evitar doble envío. */
  deleting: new Set(),
  /** Sesiones agrupadas por workspace, tal como las publica `GET /sessions`. */
  groups: [],
  sessions: [],
  /**
   * Modos de ejecución que el despliegue puede aplicar (`GET /execution-modes`) y su default. Se
   * cargan una vez, al abrir el alta: el conjunto no cambia en caliente.
   *
   * @type {ReadonlyArray<{ mode: string, available: boolean }>}
   */
  modes: [],
  /** @type {string | undefined} */
  defaultMode: undefined,
  modesLoaded: false,
  /** Pestaña activa por sesión; es estado de UI, no del agente. */
  activeTab: "chat",
  tabs: new Map(),
  /** Borrador por sesión; sobrevive a la recarga en `localStorage`. */
  drafts: new Map(),
  /** Salidas de tool expandidas, por sesión y `toolCallId`; sobrevive a la recarga. */
  expanded: new Set(),
  /** Cola de mensajes escritos mientras corre un run; vive lo que la página. */
  queues: new Map(),
  queue: [],
  /** Entrada medida de cada tool del run en curso (`toolCallId` → ms). */
  callStarted: new Map(),
  durations: new Map(),
  /** Eventos del cliente que no están en el log: envíos de acción, cola, desenlaces del run. */
  events: [],
  trajectoryFilter: "all",
  trajectoryFollow: true,
  trajectoryRaw: false,
  trajectoryItems: [],
  // Acción enviada y aún sin turno en el transcript; su JSON se pinta al llegar el mensaje.
  pendingAction: undefined,
  // Origen del run abierto por una acción, para la tarjeta de aprobación.
  origin: undefined,
}

/** El seguimiento del canvas, como en `web-basic`: solo el gesto del lector lo mueve. */
let followTail = true
let trajectoryStatusTimer
let queueSeq = 0
const deleteConfirmations = createConfirmation({ onExpire: () => renderSessions() })

// `/lib/theme.js` ya aplicó en `<head>` el tema y modo recordados (o la preferencia del sistema).
state.drafts = readStringMap(DRAFTS_KEY)
state.tabs = readStringMap(TABS_KEY)
state.expanded = readStringSet(TOOL_OUTPUTS_KEY)
loadTrajectoryPreferences()
populateTrajectoryFilter()

// `create` se declara por hoisting, pero la propiedad que usa el mapper de markdown no: se asigna
// antes del primer pintado, porque al recargar el historial se renderiza dentro de `boot()`.
create.text = (value) => document.createTextNode(value)

wire()
await boot().catch((error) => {
  showError(error)
  setConnection("error", "bad")
})

/** Pinta las cinco paletas y el modo con el módulo compartido de `@rorqual/webui`. */
function renderSettingsTheme() {
  renderThemePanel({
    grid: els.settingsThemeGrid,
    mode: els.settingsMode,
    current: els.settingsThemeCurrent,
  })
}

async function boot() {
  state.catalog = compileCatalog(await fetchCatalog())
  state.renderer = createRenderer({
    catalog: state.catalog,
    onAction,
    onDataChange,
    onError,
  })
  state.api = createApi({ baseUrl: globalThis.location.origin })
  renderCatalogSummary()
  state.providerPanel = createProviderPanel({
    api: state.api.providers,
    onChange: ({ ready }) => {
      state.agentReady = ready
      els.newSession.disabled = !ready
      updateRunUi()
      if (ready && state.sessionId === undefined) void openInitialSession()
    },
  })
  els.providerPanel.append(state.providerPanel.element)
  state.webSearchPanel = createWebSearchPanel({
    api: createWebSearchApi((path, init) => state.api.request(path, init)),
  })
  els.webSearchPanel.append(state.webSearchPanel.element)
  state.settingsTabs = createTabs({
    tabs: {
      providers: { tab: els.settingsTabProviders, panel: els.settingsProviders },
      search: { tab: els.settingsTabSearch, panel: els.settingsSearch },
      theme: { tab: els.settingsTabTheme, panel: els.settingsTheme },
    },
    onSelect: (name) => {
      if (name === "providers") void state.providerPanel.refresh()
      if (name === "search") void state.webSearchPanel.refresh()
      if (name === "theme") renderSettingsTheme()
    },
  })
  state.settingsTabs.select("providers")
  await state.providerPanel.init()
  state.providersLoaded = true
  updateRunUi()
  await loadSessions()
  if (state.agentReady) void openInitialSession()
}

async function fetchCatalog() {
  const response = await fetch("/a2ui/catalog.json", { headers: { accept: "application/json" } })
  if (!response.ok) throw new Error(`catálogo: HTTP ${response.status}`)
  return await response.json()
}

/**
 * Carga las sesiones agrupadas por workspace y pinta la sidebar. No toca la sesión activa: el
 * refresco llega también desde los eventos del run y no puede reiniciar el canvas.
 */
async function loadSessions() {
  if (state.api === undefined) return
  try {
    const payload = await state.api.listSessions()
    state.groups = Array.isArray(payload?.groups)
      ? payload.groups
      : [{ sessions: payload?.sessions ?? [], workspace: null }]
    state.sessions = state.groups.flatMap((group) =>
      Array.isArray(group?.sessions) ? group.sessions : []
    )
    renderSessions()
    renderQuarantine(Array.isArray(payload?.quarantined) ? payload.quarantined : [])
  } catch (error) {
    noteError(error)
  }
}

/** Abre la sesión guardada, la más reciente o una nueva; el shell nunca queda en el vacío. */
async function openInitialSession() {
  if (!state.agentReady || state.openingSession || state.sessionId !== undefined) return
  state.openingSession = true
  try {
    if (state.sessions.length === 0) await loadSessions()
    if (!state.agentReady || state.sessionId !== undefined) return
    const id = await resolveSessionId()
    if (id !== undefined && state.sessionId === undefined) await selectSession(id)
  } catch (error) {
    noteError(error)
  } finally {
    state.openingSession = false
  }
}

async function resolveSessionId() {
  const saved = readSetting(SESSION_KEY)
  if (saved !== undefined && state.sessions.some((session) => session.id === saved)) return saved
  const existing = state.sessions[0]
  if (existing !== undefined) return String(existing.id)
  const created = await state.api.createSession({})
  writeSetting(SESSION_KEY, created.id)
  state.sessions = [{ createdAt: created.createdAt, id: created.id, status: "idle" }]
  state.groups = [{ sessions: state.sessions, workspace: null }]
  renderSessions()
  return created.id
}

/**
 * Abre una sesión: estado de UI por sesión, historial, store de superficies y stream desde el
 * último `seq`. Las dos vistas siguen montadas; solo se alterna su visibilidad.
 */
async function selectSession(id) {
  if (state.sessionId === id) return
  closeStream()
  resetConversation()
  state.sessionId = id
  writeSetting(SESSION_KEY, id)
  state.activeTab = state.tabs.get(id) ?? "chat"
  state.queue = state.queues.get(id) ?? []
  restoreDraft(id)
  renderSessions()
  renderTabs()
  renderQueue()
  renderTranscript()
  renderApprovals()
  renderTrajectory()
  updateRunUi()
  updateSessionMeta()
  try {
    const detail = await state.api.getSession(id)
    if (state.sessionId !== id) return
    state.detail = detail
    state.messages = Array.isArray(detail.messages) ? detail.messages : []
    state.approvals = Array.isArray(detail.approvals) ? detail.approvals : []
    state.run = withSequence(runStateFromStatus(detail.status), Number(detail.lastSeq ?? 0))
    // El historial se recorre en orden cronológico: cada `render_ui` monta o actualiza su
    // superficie y cada turno con `uiSnapshot` congela la instancia correspondiente en su sitio.
    renderTranscript()
    renderApprovals()
    renderTrajectory()
    updateRunUi()
    updateSessionMeta()
    openStream(id, state.run.lastSeq)
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      state.sessionId = undefined
      writeSetting(SESSION_KEY, "")
      renderSessions()
      updateSessionMeta()
    }
    noteError(error)
  }
}

function resetConversation() {
  state.store = createSurfaceStore({ catalog: state.catalog })
  state.detail = undefined
  state.messages = []
  state.approvals = []
  state.streaming = ""
  state.surfaces.clear()
  state.callNodes.clear()
  state.callStarted.clear()
  state.durations.clear()
  state.events = []
  state.queue = []
  state.pendingAction = undefined
  state.origin = undefined
  state.run = initialRunState()
  followTail = true
  els.transcript.replaceChildren()
  els.approvals.replaceChildren()
  els.approvals.hidden = true
  els.queue.replaceChildren()
  els.queue.hidden = true
  els.error.hidden = true
  els.chatScroll.scrollTop = 0
}

/**
 * Abre el alta de sesión y carga los modos que este despliegue puede aplicar.
 *
 * El modo se elige **una vez**: viaja en `POST /sessions` y la cabecera lo conserva. No hay ruta
 * para cambiarlo después, así que la UI no finge lo contrario.
 */
async function openCreateDialog() {
  if (state.api === undefined || !state.agentReady) return
  clearError()
  try {
    await ensureModes()
    renderCreateForm()
    if (!els.newSessionDialog.open) els.newSessionDialog.showModal()
  } catch (error) {
    noteError(error)
  }
}

/** Carga una vez los modos que este despliegue puede aplicar. */
async function ensureModes() {
  if (state.api === undefined || state.modesLoaded) return
  const payload = await state.api.executionModes()
  state.modes = Array.isArray(payload?.modes) ? payload.modes : []
  state.defaultMode = typeof payload?.default === "string" ? payload.default : undefined
  state.modesLoaded = true
}

/**
 * Pinta el alta con el default del despliegue.
 *
 * Un modo que el host no puede aplicar se lista deshabilitado en vez de omitirse: decir «este
 * despliegue no tiene sandbox» es información, y pedirlo falla cerrado en el alta.
 */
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
  els.createConfirm.disabled = false
}

/** Crea la sesión con el modo elegido; la lista se refresca antes para que la sidebar la muestre. */
async function createSessionFromDialog() {
  if (state.api === undefined || !state.agentReady) return
  try {
    clearError()
    const created = await state.api.createSession({
      mode: els.createMode.value === "" ? undefined : els.createMode.value,
    })
    els.newSessionDialog.close()
    writeSetting(SESSION_KEY, created.id)
    await loadSessions()
    await selectSession(created.id)
    els.input.focus()
  } catch (error) {
    noteError(error)
  }
}

function requestDelete(id) {
  if (state.deleting.has(id)) return
  if (deleteConfirmations.click(id)) void deleteSession(id)
  else renderSessions()
}

/**
 * Elimina una sesión desde la barra lateral.
 *
 * Si es la sesión abierta, cierra primero el stream SSE para que el servidor libere el lease de
 * lectura antes del `DELETE` (y reabre el stream si el borrado falla con `conflict`).
 */
async function deleteSession(id) {
  if (state.api === undefined || state.deleting.has(id)) return
  deleteConfirmations.clear(id)
  state.deleting.add(id)
  renderSessions()
  const selected = state.sessionId === id
  if (selected) closeStream()
  try {
    clearError()
    await state.api.deleteSession(id)
    forgetSessionLocalState(id)
    if (selected) {
      state.sessionId = undefined
      writeSetting(SESSION_KEY, "")
      resetConversation()
      els.input.value = ""
      autoGrow()
      setConnection("desconectado", "idle")
      renderTrajectory()
      updateRunUi()
      updateSessionMeta()
    }
    await loadSessions()
  } catch (error) {
    if (
      selected && state.sessionId === id && error instanceof ApiError && error.code === "conflict"
    ) {
      openStream(id, state.run.lastSeq)
    }
    noteError(error)
  } finally {
    state.deleting.delete(id)
    renderSessions()
  }
}

function forgetSessionLocalState(id) {
  if (state.drafts.delete(id)) persistDrafts()
  if (state.tabs.delete(id)) persistTabs()
  state.queues.delete(id)
  const prefix = `${id}:`
  let expandedChanged = false
  for (const key of [...state.expanded]) {
    if (key.startsWith(prefix)) {
      state.expanded.delete(key)
      expandedChanged = true
    }
  }
  if (expandedChanged) persistExpanded()
}

/** Reconstruye la conversación desde el historial guardado. */
function renderTranscript() {
  const previousTop = els.chatScroll.scrollTop
  els.transcript.replaceChildren()
  if (state.catalog !== undefined) state.store = createSurfaceStore({ catalog: state.catalog })
  state.surfaces.clear()
  // Las tarjetas se recrean en el recorrido: una que apunte a un nodo retirado no se podría rellenar.
  state.callNodes.clear()
  for (const message of state.messages) {
    for (const node of messageNodes(message)) els.transcript.append(node)
  }
  settleScroll(previousTop)
}

/** Agrega un mensaje nuevo del stream y lo pinta. `runId` solo viene de los mensajes en vivo. */
function appendMessage(message, runId) {
  state.messages.push(message)
  if (runId !== undefined) recordCallStarts(message)
  recordCallEnd(message)
  const nodes = messageNodes(message, runId)
  if (nodes.length > 0) els.transcript.append(...nodes)
  // Una tarjeta rellenada crece sin añadir nodos: el seguimiento del canvas también cuenta.
  stickToTail()
  renderTrajectory()
  updateSessionMeta()
}

function recordCallStarts(message) {
  if (!isRecord(message) || message.role !== "assistant") return
  for (const call of toolCallsOf(message)) {
    if (isRecord(call) && typeof call.id === "string") {
      state.callStarted.set(call.id, globalThis.performance?.now() ?? Date.now())
    }
  }
}

function recordCallEnd(message) {
  if (!isRecord(message) || message.role !== "tool") return
  if (typeof message.toolCallId !== "string") return
  const started = state.callStarted.get(message.toolCallId)
  if (started === undefined) return
  const now = globalThis.performance?.now() ?? Date.now()
  state.durations.set(message.toolCallId, now - started)
  state.callStarted.delete(message.toolCallId)
}

/**
 * Nodos de un mensaje, en el orden en que se pintan.
 *
 * Una llamada de tool produce **una sola** tarjeta: la abre el mensaje `assistant` que la declara y
 * la rellena el `tool` que trae su resultado, sin añadir un nodo propio. Un `assistant` sin texto no
 * deja burbuja vacía: lo que se ve de ese paso son sus llamadas.
 *
 * @param {unknown} message
 * @param {string} [runId]
 * @returns {readonly Node[]}
 */
function messageNodes(message, runId) {
  if (!isRecord(message)) return []
  if (message.role === "system") return []
  if (message.role === "user" && message.source !== undefined) return []
  if (message.role === "user") {
    // El user del turno que abrió la acción se pinta como recibo, no como texto del composer.
    const pending = state.pendingAction
    if (pending !== undefined && (pending.runId === undefined || pending.runId === runId)) {
      state.pendingAction = undefined
      return [actionNode(pending)]
    }
    // Al recargar no hay acción pendiente: el recibo se reconstruye del `uiSnapshot` persistido.
    if (isRecord(message.uiSnapshot) && isRecord(message.uiSnapshot.frozenBy)) {
      return [snapshotTurnNode(message)]
    }
    return [userNode(message)]
  }
  if (message.role === "assistant") return assistantNodes(message)
  if (message.role === "tool") {
    const node = toolNode(message)
    return node === undefined ? [] : [node]
  }
  return []
}

function userNode(message) {
  return el("article", { class: "message message--user" }, [
    el("p", { class: "message__meta", text: "Tú" }),
    messageContent(String(message.content ?? "")),
  ])
}

/** Texto del agente y, debajo, una tarjeta por llamada; sin texto no hay burbuja. */
function assistantNodes(message) {
  const nodes = []
  const content = typeof message.content === "string" ? message.content : ""
  if (content.trim() !== "") {
    nodes.push(el("article", { class: "message message--agent" }, [
      el("p", { class: "message__meta", text: "Rorqual" }),
      messageContent(content),
    ]))
  }
  for (const call of toolCallsOf(message)) {
    const node = callNode(call)
    if (node !== undefined) nodes.push(node)
  }
  return nodes
}

/**
 * Tarjeta de una llamada recién anunciada: fila cerrada con el nombre, el resumen y el estado.
 *
 * El cuerpo —entrada y salida— se construye aquí y lo rellena el resultado, así que la llamada y su
 * resultado comparten nodo y el lector no ve dos entradas del mismo tool.
 *
 * @param {unknown} call
 * @returns {HTMLElement | undefined}
 */
function callNode(call) {
  if (!isRecord(call) || typeof call.id !== "string" || call.id === "") return undefined
  const card = buildCallCard({ id: call.id, input: call.input, name: String(call.name ?? "tool") })
  state.callNodes.set(call.id, card)
  return card.node
}

/**
 * Tarjeta de una llamada: la fila y su cuerpo plegable.
 *
 * `input` ausente es el caso del resultado sin llamada en el log —un historial compactado a
 * medias—: esa tarjeta nace con la salida y no tiene sección de entrada.
 *
 * @param {{ id: string, name: string, input?: unknown }} call
 */
function buildCallCard({ id, name, input }) {
  // Todas las tarjetas de tool —incluida `render_ui`— comparten fila compacta de una línea con
  // resumen truncado y botón `Expandir`/`Contraer` (D323). Las superficies vivas se abren al
  // llegar su resultado y se contraen automáticamente al congelarse o al actualizarse más abajo.
  const surface = name === "render_ui"
  const key = callKey(id)
  const inputText = formatInput(input)
  const summaryEl = el("span", { class: "call__summary", text: callSummary(name, input) })
  const stateLabel = el("span", { class: "call__state", "data-state": "pending", text: "en curso" })
  const toggle = el("button", {
    type: "button",
    class: "shell-btn shell-btn--sm call__toggle",
    "aria-expanded": "false",
    text: "Expandir",
  })
  const head = el("div", { class: "call__head" }, [
    el("span", { class: "call__name", text: name }),
    summaryEl,
    stateLabel,
    toggle,
  ])
  const body = el("div", { class: "call__body", hidden: true })
  const node = el("article", { class: "message message--call", "data-tool": name }, [head, body])
  const card = {
    body,
    expanded: false,
    key,
    node,
    output: undefined,
    stateLabel,
    summary: summaryEl,
    surface,
    toggle,
  }

  toggle.addEventListener("click", () => toggleCallExpanded(card))

  if (surface) {
    applyCallExpanded(card, false)
    card.toggle.disabled = true
    return card
  }

  const io = el("div", { class: "call__io" })
  if (inputText !== "") {
    io.append(el("div", { class: "call__section" }, [
      el("span", { class: "call__label", text: "Entrada" }),
      el("pre", { class: "call__text", text: inputText }),
    ]))
  }
  const outputText = el("pre", { class: "call__text call__text--output" })
  card.output = outputText
  card.outputSection = el("div", { class: "call__section", hidden: true }, [
    el("span", { class: "call__label", text: "Salida" }),
    outputText,
  ])
  io.append(card.outputSection)
  body.append(io)
  // Lo plegado se recuerda por sesión y `toolCallId`: recargar no reabre lo que el lector cerró.
  card.expanded = key !== undefined && state.expanded.has(key)
  applyCallExpanded(card, card.expanded)
  card.toggle.disabled = inputText === ""
  return card
}

/**
 * Rellena la tarjeta con el resultado: estado, superficie o el par entrada/salida.
 *
 * @param {ReturnType<typeof buildCallCard>} card
 * @param {Record<string, unknown>} message
 */
function fillCall(card, message) {
  const rejected = isRecord(message.toolResult) && isRecord(message.toolResult.error)
  card.stateLabel.dataset.state = rejected ? "rejected" : "done"
  card.stateLabel.textContent = rejected ? "rechazado" : "resultado"
  if (rejected) card.node.classList.add("message--call--failed")
  if (card.surface) {
    const rendered = renderUiBlock(message, card)
    card.body.append(rendered.block)
    if (rendered.summary !== "") card.summary.textContent = rendered.summary
    if (rendered.rejected) {
      card.stateLabel.dataset.state = "rejected"
      card.stateLabel.textContent = "rechazado"
      card.node.classList.add("message--call--failed")
    }
    card.toggle.disabled = false
    // La superficie viva o recién actualizada queda maximizada; rechazos y borrados nacen en 1 línea.
    applyCallExpanded(card, rendered.activeSurface)
    return
  }
  const text = outputOf(message)
  card.output.textContent = text === "" ? "(sin salida)" : text
  if (rejected) card.output.dataset.error = "true"
  card.outputSection.hidden = false
  card.toggle.disabled = false
  // Si la tarjeta estaba abierta, el cuerpo sigue abierto con la entrada y la salida ya juntas.
  applyCallExpanded(card, card.expanded)
}

/** Aplica el plegado de una tarjeta: la fila y el `aria-expanded` del botón. */
function applyCallExpanded(card, value) {
  card.expanded = value === true
  card.toggle.textContent = card.expanded ? "Contraer" : "Expandir"
  card.toggle.setAttribute("aria-expanded", card.expanded ? "true" : "false")
  card.body.hidden = !card.expanded
}

/** Contrae una tarjeta `render_ui` al congelarse o ser reemplazada por una versión posterior. */
function collapseSurfaceCard(card, label, stateName, summary) {
  if (card === undefined) return
  card.stateLabel.dataset.state = stateName
  card.stateLabel.textContent = label
  if (typeof summary === "string" && summary.trim() !== "") {
    card.summary.textContent = summary.trim()
  }
  applyCallExpanded(card, false)
}

/** Plegado del lector: lo aplica y lo persiste para tools normales, por sesión y `toolCallId`. */
function toggleCallExpanded(card) {
  applyCallExpanded(card, !card.expanded)
  if (card.surface || card.key === undefined) return
  state.expanded.delete(card.key)
  if (card.expanded) state.expanded.add(card.key)
  persistExpanded()
}

/**
 * Resultado de una tool: rellena su tarjeta y no añade un nodo propio.
 *
 * Solo un resultado sin llamada en el log —un historial compactado a medias— abre su tarjeta.
 */
function toolNode(message) {
  const id = typeof message.toolCallId === "string" ? message.toolCallId : undefined
  const card = id === undefined ? undefined : state.callNodes.get(id)
  if (card !== undefined) {
    fillCall(card, message)
    return undefined
  }
  const orphan = buildCallCard({
    id: id ?? "",
    input: undefined,
    name: String(message.name ?? "tool"),
  })
  fillCall(orphan, message)
  return orphan.node
}

/** Clave estable del plegado; sin `toolCallId` no se persiste. */
function callKey(id) {
  if (typeof id !== "string" || id === "") return undefined
  return `${state.sessionId ?? "?"}:${id}`
}

function persistExpanded() {
  writeJson(TOOL_OUTPUTS_KEY, [...state.expanded].slice(-200))
}

/**
 * Bloque de una llamada `render_ui`: aplica el lote al store y dibuja o reubica sus superficies.
 *
 * La superficie más reciente aparece siempre expandida en la tarjeta del turno actual (D322, D323):
 * - Si la anterior estaba congelada, se queda arriba dentro de su tarjeta colapsada y aquí se monta
 *   una instancia viva nueva.
 * - Si la anterior seguía viva, su `figure` se reubica y re-renderiza aquí y la tarjeta previa se
 *   contrae a una línea para que el lector no tenga que scrollear hacia arriba.
 */
function renderUiBlock(message, card) {
  const block = el("div", { class: "render-ui" })
  const result = message.toolResult
  if (isRecord(result) && isRecord(result.error)) {
    block.append(failureBlock(result.error))
    return {
      block,
      activeSurface: false,
      rejected: true,
      summary: `${String(result.error.code ?? "error")} · ${String(result.error.path ?? "")}: ${
        String(result.error.message ?? "")
      }`,
    }
  }
  const messages = isRecord(result) && Array.isArray(result.messages) ? result.messages : undefined
  if (messages === undefined) {
    const text = resultText(message)
    block.append(el("p", { class: "hint", text }))
    return { block, activeSurface: false, rejected: false, summary: text }
  }
  const projection = typeof message.content === "string" ? message.content : ""
  const applied = state.store.applyAll(messages)
  if (!applied.ok) {
    block.append(failureBlock(applied.error))
    noteEvent("reject", `render_ui local · ${applied.error.code}`, applied.error.path)
    return {
      block,
      activeSurface: false,
      rejected: true,
      summary: `${applied.error.code} · ${applied.error.path}: ${applied.error.message}`,
    }
  }
  let activeSurface = false
  for (const step of state.surfaces.planBatch(state.store, messages)) {
    if (step.kind === "unmount") {
      step.ref.figure.remove()
      collapseSurfaceCard(step.ref.card, "eliminada", "superseded")
      continue
    }
    if (step.kind === "detach") {
      // Una superficie congelada es historial del turno: `deleteSurface` la desconecta como activa
      // sin retirar del DOM el registro congelado.
      collapseSurfaceCard(step.ref.card, "congelada", "frozen")
      continue
    }
    if (step.kind === "mount") {
      if (step.reopened) collapseSurfaceCard(step.previousRef.card, "congelada", "frozen")
      const figure = el("figure", { class: "surface" })
      const container = el("div", { class: "a2ui-surface" })
      figure.append(container)
      block.append(figure)
      state.surfaces.bind(step.surfaceId, { block, card, container, figure })
      state.renderer.render(container, step.surface)
      activeSurface = true
      continue
    }
    // `relocate`: mueve el bloque vivo a la tarjeta actual y contrae la tarjeta previa a una línea.
    block.append(step.previousRef.figure)
    step.previousRef.block.append(
      el("p", { class: "hint", text: `Actualizada más abajo (${step.surfaceId}).` }),
    )
    collapseSurfaceCard(step.previousRef.card, "actualizada", "superseded")
    state.surfaces.bind(step.surfaceId, {
      block,
      card,
      container: step.previousRef.container,
      figure: step.previousRef.figure,
    })
    state.renderer.render(step.previousRef.container, step.surface)
    activeSurface = true
  }
  if (!activeSurface && projection.length > 0) {
    block.append(el("p", { class: "render-ui__caption", text: projection }))
  }
  updateSessionMeta()
  return { block, activeSurface, rejected: false, summary: projection }
}

/**
 * Congela la instancia activa de una superficie aplicando el snapshot persistido del turno y
 * contrae su tarjeta a una línea.
 *
 * Se ejecuta en orden cronológico al reconstruir el transcript (o al recibir un turno con snapshot
 * sin acción local pendiente): así cada acción congela y minimiza la instancia que la disparó, y
 * una actualización posterior del mismo `surfaceId` puede montar una instancia viva nueva abajo.
 */
function freezeSurfaceWithSnapshot(snapshot, label) {
  if (!isRecord(snapshot) || typeof snapshot.surfaceId !== "string") return
  const ref = state.surfaces.freeze(snapshot.surfaceId)
  if (ref === undefined) return
  const checked = surfaceOfSnapshot(snapshot, { catalog: state.catalog })
  if (!checked.ok) {
    noteEvent(
      "reject",
      `snapshot de ${snapshot.surfaceId} · ${checked.error.code}`,
      checked.error.path,
    )
    return
  }
  state.renderer.render(ref.container, checked.surface, { frozen: true })
  const summary = typeof label === "string" && label.trim() !== ""
    ? `${snapshot.surfaceId} · ${label.trim()}`
    : undefined
  collapseSurfaceCard(ref.card, "congelada", "frozen", summary)
}

/**
 * Acción de una superficie: el renderer ya la congeló. Se captura el snapshot, se manda al host con
 * la acción y el turno se pinta cuando llegan sus mensajes por SSE (D295, D296).
 *
 * El snapshot viaja dentro de `action.uiSnapshot`: es la extensión del corte 5, y es lo que permite
 * que el host lo guarde en el mensaje `user` que abre el turno. Con eso el congelado sobrevive a la
 * recarga. Un snapshot que no cabe en el tope del protocolo no se manda: la acción se envía sin él
 * y la superficie sigue congelada en pantalla.
 */
async function onAction(message, detail) {
  if (state.api === undefined || !state.agentReady || state.sessionId === undefined) return
  const surface = state.store.surface(detail.surfaceId)
  if (surface === undefined) return
  const snapshot = createSnapshot(surface, {
    via: detail.via,
    name: detail.name,
    componentId: detail.componentId,
  })
  const action = isRecord(message) && isRecord(message.action) ? message.action : {}
  const name = typeof action.name === "string" ? action.name : detail.name
  const userMessage = typeof action.userMessage === "string" ? action.userMessage : `Acción ${name}`
  const context = isRecord(action.context) ? action.context : {}
  const pending = {
    name,
    userMessage,
    context,
    surfaceId: detail.surfaceId,
    componentId: detail.componentId,
    snapshot,
    runId: undefined,
  }
  state.pendingAction = pending
  // El renderer ya congeló la superficie; el gestor la marca congelada y contrae su tarjeta a una
  // línea para dejar foco a la respuesta siguiente (D322, D323).
  const frozenRef = state.surfaces.freeze(detail.surfaceId)
  if (frozenRef !== undefined) {
    collapseSurfaceCard(
      frozenRef.card,
      "congelada",
      "frozen",
      `${detail.surfaceId} · ${userMessage}`,
    )
  }
  // Origen provisional: si la aprobación llega antes de que responda el POST, la tarjeta ya lo
  // muestra; el runId se completa con la respuesta.
  state.origin = {
    runId: undefined,
    name,
    surfaceId: detail.surfaceId,
    componentId: detail.componentId,
    via: undefined,
  }
  renderApprovals()
  // El snapshot y el cuerpo entero tienen presupuesto: el sobre y los escapes de JSON también
  // cuentan. Si no cabe, la acción se manda sin snapshot y la superficie sigue congelada.
  const snapshotOk = checkSnapshotSize(snapshot).ok
  const body = isRecord(message)
    ? { ...message, action: { ...action, uiSnapshot: snapshot } }
    : message
  const fits = snapshotOk && actionFits(body)
  noteEvent(
    "action",
    `${name} · ${detail.surfaceId}/${detail.componentId} · enviando${
      fits ? " con snapshot" : " sin snapshot"
    }`,
  )
  if (!fits) {
    noteEvent(
      "reject",
      snapshotOk
        ? `acción de ${detail.surfaceId} · excede el tope del canal`
        : `snapshot de ${detail.surfaceId} · excede el tope del protocolo`,
    )
  }
  try {
    const sent = await state.api.request(
      `/a2ui/sessions/${encodeURIComponent(state.sessionId)}/actions`,
      { method: "POST", body: fits ? body : message },
    )
    // El user del turno puede haber llegado antes que la respuesta y consumido la acción: el
    // origen se completa igual, y la acción pendiente solo si sigue siéndolo.
    if (
      state.origin !== undefined && state.origin.name === name && state.origin.runId === undefined
    ) {
      state.origin = { ...state.origin, runId: sent.runId, via: sent.via }
    }
    if (state.pendingAction === pending) pending.runId = sent.runId
    // El run.started del SSE puede llegar después: el estado ya lo refleja.
    state.run = reduceRunState(state.run, { type: "run.started", runId: sent.runId })
    updateRunUi()
    updateSessionMeta()
    renderApprovals()
    noteEvent("action", `${name} · ${sent.via === "tool" ? "tool directa" : "turno del agente"}`)
  } catch (error) {
    if (state.pendingAction === pending) state.pendingAction = undefined
    state.origin = undefined
    renderApprovals()
    appendFailedAction(pending, error)
    showError(error)
  }
  stickToTail()
}

/** El host no aceptó la acción: la superficie sigue congelada y el motivo queda visible. */
function appendFailedAction(pending, error) {
  const message = error instanceof Error ? error.message : String(error)
  els.transcript.append(actionReceipt({
    ...pending,
    failed: true,
    error: `El host no aceptó la acción: ${message}`,
  }))
  noteEvent("reject", `acción ${pending.name}`, message)
  renderTrajectory()
}

/**
 * Recibo compacto de una acción de superficie, plegable a una línea por defecto (D323).
 *
 * Cerrada, la fila muestra `Acción`, el resumen truncado con puntos suspensivos y el estado; al
 * expandir muestra el mensaje completo, el contexto resuelto y el puntero a la superficie original.
 * Solo un envío fallido nace expandido para que el motivo quede visible de inmediato.
 */
function actionReceipt(action) {
  const failed = action.failed === true
  const entries = contextEntries(action.context)
  const summaryText = actionSummary({
    name: action.name,
    userMessage: action.userMessage,
    entries,
    error: action.error,
  })
  const toggle = el("button", {
    type: "button",
    class: "shell-btn shell-btn--sm call__toggle",
    "aria-expanded": failed ? "true" : "false",
    text: failed ? "Contraer" : "Expandir",
  })
  const head = el("div", { class: "call__head" }, [
    el("span", { class: "call__name", text: failed ? "Acción fallida" : "Acción" }),
    el("span", { class: "call__summary", text: summaryText }),
    el("span", {
      class: "call__state",
      "data-state": failed ? "rejected" : "done",
      text: failed ? "error" : "enviada",
    }),
    toggle,
  ])
  const body = el("div", { class: "call__body" })
  body.hidden = !failed
  if (typeof action.userMessage === "string" && action.userMessage.length > 0) {
    body.append(el("p", { class: "message__body", text: action.userMessage }))
  }
  if (entries.length > 0) body.append(contextList(entries))
  if (typeof action.error === "string") {
    body.append(el("p", { class: "hint", text: action.error }))
  }
  body.append(el("p", {
    class: "hint",
    text: `La superficie original «${action.surfaceId}» está arriba.`,
  }))
  const article = el("article", {
    class: failed ? "message message--action message--call--failed" : "message message--action",
  }, [head, body])
  let expanded = failed
  toggle.addEventListener("click", () => {
    expanded = !expanded
    toggle.textContent = expanded ? "Contraer" : "Expandir"
    toggle.setAttribute("aria-expanded", expanded ? "true" : "false")
    body.hidden = !expanded
  })
  return article
}

/** Turno que abrió una acción: el recibo de lo que se envió. */
function actionNode(pending) {
  return actionReceipt(pending)
}

/**
 * Turno de acción reconstruido del historial. El `uiSnapshot` congela y contrae la instancia activa
 * de la superficie original; aquí queda el recibo colapsable, reconstruido del texto compuesto y
 * del `frozenBy`.
 */
function snapshotTurnNode(message) {
  const snapshot = message.uiSnapshot
  const frozenBy = snapshot.frozenBy
  const parsed = parseActionContent(message.content)
  freezeSurfaceWithSnapshot(
    snapshot,
    parsed.userMessage !== "" ? parsed.userMessage : String(frozenBy.name),
  )
  return actionReceipt({
    name: String(frozenBy.name),
    userMessage: parsed.userMessage,
    context: parsed.context,
    surfaceId: String(snapshot.surfaceId),
  })
}

/** Pares del contexto de la acción, con valores simples y recortados. */
function contextEntries(context) {
  if (!isRecord(context)) return []
  return Object.entries(context).map(([key, value]) => [key, contextValue(value)])
}

function contextList(entries) {
  const list = el("dl", { class: "action-context" })
  for (const [key, value] of entries) {
    list.append(el("dt", { text: key }), el("dd", { text: value }))
  }
  return list
}

/** Si el cuerpo completo de la acción cabe en el canal; un fallo de serialización cuenta como que no. */
function actionFits(body) {
  try {
    return new TextEncoder().encode(JSON.stringify(body)).byteLength <= MAX_ACTION_BYTES
  } catch {
    return false
  }
}

/** Data model local: el renderer escribe y el cliente lo persiste en el store del turno. */
function onDataChange(change) {
  const result = state.store.apply({
    version: "1.0",
    updateDataModel: {
      surfaceId: change.surfaceId,
      path: change.path,
      value: change.value,
    },
  })
  if (!result.ok) {
    noteEvent("reject", `updateDataModel local · ${result.error.code}`, result.error.path)
    return
  }
  const ref = state.surfaces.liveRef(change.surfaceId)
  const surface = state.store.surface(change.surfaceId)
  if (ref !== undefined && surface !== undefined) {
    state.renderer.render(ref.container, surface)
  }
}

function onError(error) {
  noteEvent("error", `${error.code} · ${error.path}`, error.message)
}

function openStream(id, since) {
  if (state.api === undefined) return
  closeStream()
  const controller = new AbortController()
  const generation = ++state.generation
  state.stream = controller
  setConnection("conectando", "connecting")
  void streamEvents({
    url: state.api.eventsUrl(id),
    since,
    signal: controller.signal,
    onOpen: () => {
      if (generation !== state.generation) return
      setConnection("en vivo", "ok")
    },
    onClose: () => {
      if (generation === state.generation) setConnection("reconectando", "connecting")
    },
    onError: (error) => {
      if (generation !== state.generation) return
      if (error instanceof ApiError && error.status === 401) {
        controller.abort()
        setConnection("sin credencial", "bad")
        showError(error)
      } else if (error instanceof ApiError && error.status === 404) {
        controller.abort()
        setConnection("sesión ausente", "bad")
        showError(error)
      } else {
        setConnection("reconectando", "connecting")
      }
    },
    onFrame: (frame) => {
      if (state.sessionId === id) handleFrame(frame)
    },
  }).finally(() => {
    if (generation !== state.generation) return
    state.stream = undefined
  })
}

function closeStream() {
  state.generation += 1
  if (state.stream === undefined) return
  state.stream.abort()
  state.stream = undefined
}

function handleFrame(frame) {
  const seq = Number(frame.id)
  if (Number.isInteger(seq)) state.run = withSequence(state.run, seq)
  if (frame.event === "ready") {
    setConnection("en vivo", "ok")
    return
  }
  if (frame.event === "error") {
    const payload = parseData(frame.data)
    const code = isRecord(payload) && typeof payload.code === "string" ? ` [${payload.code}]` : ""
    showError(new Error(`${isRecord(payload) ? payload.message : "stream error"}${code}`))
    return
  }
  const event = parseData(frame.data)
  if (!isRecord(event) || typeof event.type !== "string") return
  if (event.type === "run.delta") {
    state.streaming = reduceStreaming(state.streaming, event)
    updateStreaming()
    return
  }
  const streamingBefore = state.streaming
  state.streaming = reduceStreaming(state.streaming, event)
  if (event.type === "run.message" && isRecord(event.message)) {
    appendMessage(event.message, event.runId)
  }
  if (state.streaming !== streamingBefore) updateStreaming()
  if (event.type === "approval.requested" && isRecord(event.request)) {
    if (!state.approvals.some((pending) => pending.id === event.request.id)) {
      state.approvals = [...state.approvals, event.request]
      renderApprovals()
    }
  } else if (event.type === "approval.resolved") {
    state.approvals = state.approvals.filter((pending) => pending.id !== event.approvalId)
    renderApprovals()
  } else if (event.type === "session.compacted") {
    noteEvent("run", "compactación de la sesión")
    void refreshDetail()
  }
  state.run = reduceRunState(state.run, event)
  // `run.started` es cuando el runId del origen se puede comparar con el del run: se repinta la
  // tarjeta para que la aprobación muestre el origen aunque haya llegado antes que el POST.
  if (event.type === "run.started" && state.approvals.length > 0) renderApprovals()
  updateRunUi()
  updateSessionMeta()
  if (TERMINAL_RUN_EVENTS.has(event.type)) {
    // El origen y la acción pendiente viven lo que vive su run.
    if (
      state.origin !== undefined &&
      (state.origin.runId === undefined || state.origin.runId === event.runId)
    ) {
      state.origin = undefined
      renderApprovals()
    }
    if (
      state.pendingAction !== undefined &&
      (state.pendingAction.runId === undefined || state.pendingAction.runId === event.runId)
    ) {
      state.pendingAction = undefined
    }
    const detail = typeof event.error === "string" ? ` · ${event.error}` : ""
    if (event.type === "run.failed") noteEvent("error", "run.failed", detail)
    else noteEvent("run", event.type, detail)
    void refreshDetail()
    void loadSessions()
    // Cancelar o fallar no debe disparar el siguiente mensaje de la cola: parar es parar. La cola
    // queda visible y el lector decide si la envía o la quita.
    if (event.type === "run.completed") void sendQueuedNext()
    else if (state.queue.length > 0) {
      noteEvent("queue", "La cola queda en espera", `el run terminó como ${event.type}`)
    }
  }
}

/** Sincroniza historial y aprobaciones sin volver a pintar lo ya pintado. */
async function refreshDetail() {
  if (state.sessionId === undefined) return
  const id = state.sessionId
  try {
    const detail = await state.api.getSession(id)
    if (state.sessionId !== id) return
    state.detail = detail
    for (const message of (detail.messages ?? []).slice(state.messages.length)) {
      appendMessage(message, undefined)
    }
    state.approvals = Array.isArray(detail.approvals) ? detail.approvals : state.approvals
    renderApprovals()
    updateSessionMeta()
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return
    noteEvent("error", "no se pudo refrescar la sesión", messageOf(error))
  }
}

function updateStreaming() {
  const current = els.transcript.querySelector(".message--streaming")
  if (state.streaming === "") {
    current?.remove()
    return
  }
  if (current !== null) {
    const content = current.querySelector(".message-content")
    if (content !== null) content.textContent = state.streaming
  } else {
    els.transcript.append(
      el("article", { class: "message message--agent message--streaming" }, [
        el("p", { class: "message__meta", text: "Rorqual" }),
        el("div", { class: "message-content", text: state.streaming }),
      ]),
    )
  }
  stickToTail()
}

async function submit() {
  const text = els.input.value.trim()
  if (
    state.api === undefined || !state.agentReady || state.sessionId === undefined || text === ""
  ) return
  if (state.run.status === "running") {
    enqueue(text)
    return
  }
  try {
    const sent = await state.api.sendMessage(state.sessionId, text)
    clearInput()
    clearError()
    // El run.started del SSE puede llegar después; adelantarlo evita un envío duplicado.
    if (isRecord(sent) && typeof sent.runId === "string") {
      state.run = reduceRunState(state.run, { type: "run.started", runId: sent.runId })
    }
    updateRunUi()
    if (state.stream === undefined) openStream(state.sessionId, state.run.lastSeq)
    els.input.focus()
  } catch (error) {
    noteError(error)
  }
}

async function cancel() {
  if (state.api === undefined || state.sessionId === undefined) return
  try {
    await state.api.cancelRun(state.sessionId)
  } catch (error) {
    noteError(error)
  }
}

/** Encola un mensaje escrito mientras corre el run; se envía al terminar, no se pierde. */
function enqueue(text) {
  const id = `q-${++queueSeq}`
  state.queue = [...state.queue, { id, text }]
  state.queues.set(state.sessionId, state.queue)
  clearInput()
  renderQueue()
  noteEvent("queue", `En cola · ${previewText(text)}`)
}

/** Envía el siguiente mensaje de la cola cuando el run anterior terminó. */
async function sendQueuedNext() {
  if (state.sessionId === undefined || state.api === undefined || !state.agentReady) return
  if (state.queue.length === 0 || state.run.status === "running") return
  const [next, ...rest] = state.queue
  state.queue = rest
  state.queues.set(state.sessionId, state.queue)
  renderQueue()
  try {
    const sent = await state.api.sendMessage(state.sessionId, next.text)
    // Igual que en el envío manual: adelantar el run evita que otro mensaje se cuele como si el
    // primer run de la cola no hubiera arrancado.
    if (isRecord(sent) && typeof sent.runId === "string") {
      state.run = reduceRunState(state.run, { type: "run.started", runId: sent.runId })
    }
    noteEvent("queue", `Enviado de la cola · ${previewText(next.text)}`)
    if (state.stream === undefined) openStream(state.sessionId, state.run.lastSeq)
  } catch (error) {
    state.queue = [next, ...state.queue]
    state.queues.set(state.sessionId, state.queue)
    renderQueue()
    noteError(error)
  }
  updateRunUi()
}

function clearInput() {
  els.input.value = ""
  if (state.sessionId !== undefined) {
    state.drafts.set(state.sessionId, "")
    persistDrafts()
  }
  autoGrow()
  updateRunUi()
}

function renderQueue() {
  if (state.queue.length === 0) {
    els.queue.replaceChildren()
    els.queue.hidden = true
    return
  }
  els.queue.hidden = false
  els.queue.replaceChildren(
    ...state.queue.map((item) =>
      el("div", { class: "queue-item" }, [
        el("span", { class: "queue-item__text", text: previewText(item.text, 90) }),
        el("button", {
          type: "button",
          class: "queue-item__remove",
          title: "Quitar de la cola",
          onclick: () => removeQueued(item.id),
        }, [document.createTextNode("×")]),
      ])
    ),
  )
}

function removeQueued(id) {
  state.queue = state.queue.filter((item) => item.id !== id)
  if (state.sessionId !== undefined) state.queues.set(state.sessionId, state.queue)
  renderQueue()
}

/* ---- Pestañas ------------------------------------------------------- */

function renderTabs() {
  const chat = state.activeTab !== "trajectory"
  els.tabChat.setAttribute("aria-selected", chat ? "true" : "false")
  els.tabChat.tabIndex = chat ? 0 : -1
  els.tabTrajectory.setAttribute("aria-selected", chat ? "false" : "true")
  els.tabTrajectory.tabIndex = chat ? -1 : 0
  els.panelChat.hidden = !chat
  els.panelTrajectory.hidden = chat
}

function setTab(tab) {
  if (tab !== "chat" && tab !== "trajectory") return
  state.activeTab = tab
  if (state.sessionId !== undefined) {
    state.tabs.set(state.sessionId, tab)
    persistTabs()
  }
  renderTabs()
  if (tab === "trajectory") renderTrajectory()
  else if (followTail) stickToTail()
}

/* ---- Trayectoria ---------------------------------------------------- */

function populateTrajectoryFilter() {
  els.trajectoryFilter.replaceChildren(
    ...TRAJECTORY_FILTERS.map((filter) => el("option", { value: filter.id, text: filter.label })),
  )
  els.trajectoryFilter.value = state.trajectoryFilter
  els.trajectoryFollow.checked = state.trajectoryFollow
  els.trajectoryRaw.checked = state.trajectoryRaw
}

function loadTrajectoryPreferences() {
  const saved = readJson(TRAJECTORY_KEY)
  if (!isRecord(saved)) return
  if (TRAJECTORY_FILTERS.some((filter) => filter.id === saved.filter)) {
    state.trajectoryFilter = saved.filter
  }
  if (typeof saved.follow === "boolean") state.trajectoryFollow = saved.follow
  if (typeof saved.raw === "boolean") state.trajectoryRaw = saved.raw
}

function persistTrajectoryPreferences() {
  writeJson(TRAJECTORY_KEY, {
    filter: state.trajectoryFilter,
    follow: state.trajectoryFollow,
    raw: state.trajectoryRaw,
  })
}

/**
 * Pinta la trayectoria derivada del log. Los filtros y el JSON crudo se aplican aquí; el panel
 * sigue montado mientras el chat está visible, así que cambiar de pestaña no pierde la posición.
 */
function renderTrajectory() {
  const trajectory = deriveTrajectory({
    approvals: state.approvals,
    durations: state.durations,
    events: state.events,
    messages: state.messages,
  })
  for (const filter of TRAJECTORY_FILTERS) {
    const option = els.trajectoryFilter.querySelector(`option[value="${filter.id}"]`)
    if (option !== null) {
      option.textContent = `${filter.label} (${trajectory.counts[filter.id] ?? 0})`
    }
  }
  const items = filterTrajectory(trajectory.items, state.trajectoryFilter)
  state.trajectoryItems = items
  const previousTop = els.trajectory.scrollTop
  els.trajectory.replaceChildren()
  if (state.trajectoryRaw) {
    els.trajectory.append(
      el("pre", {
        class: "trajectory-raw",
        text: trajectoryJson({
          approvals: state.approvals,
          events: state.events,
          messages: state.messages,
        }),
      }),
    )
  } else if (items.length === 0) {
    els.trajectory.append(
      el("p", {
        class: "hint",
        text: state.sessionId === undefined
          ? "Selecciona una sesión para ver su trayectoria."
          : "La sesión no tiene actividad para este filtro.",
      }),
    )
  } else {
    for (const group of groupByTurn(items)) {
      const section = el("section", { class: "trajectory-turn" }, [
        el("h3", { class: "trajectory-turn__title", text: `Turno ${group.turn}` }),
      ])
      for (const item of group.items) section.append(trajectoryItemNode(item))
      els.trajectory.append(section)
    }
  }
  if (state.trajectoryFollow) els.trajectory.scrollTop = els.trajectory.scrollHeight
  else els.trajectory.scrollTop = previousTop
}

function trajectoryItemNode(item) {
  const head = el("p", { class: "trajectory-item__head" }, [
    el("span", { class: "trajectory-item__kind", text: KIND_LABELS[item.kind] ?? item.kind }),
    el("span", { class: "trajectory-item__title", text: item.title }),
  ])
  if (item.durationMs !== undefined) {
    head.append(
      el("span", {
        class: "trajectory-item__duration",
        text: formatDuration(item.durationMs),
      }),
    )
  }
  const node = el("article", {
    class: item.failed === true ? "trajectory-item trajectory-item--failed" : "trajectory-item",
    "data-kind": item.kind,
  }, [head])
  if (typeof item.detail === "string" && item.detail.length > 0) {
    node.append(el("p", { class: "trajectory-item__detail", text: item.detail }))
  }
  return node
}

async function copyTrajectory() {
  const text = state.trajectoryRaw
    ? trajectoryJson({
      approvals: state.approvals,
      events: state.events,
      messages: state.messages,
    })
    : trajectoryText(state.trajectoryItems)
  const copied = await copyCodeText(text)
  setTrajectoryStatus(copied ? "Copiado" : "No se pudo copiar")
}

function setTrajectoryStatus(text) {
  els.trajectoryStatus.textContent = text
  clearTimeout(trajectoryStatusTimer)
  trajectoryStatusTimer = setTimeout(() => {
    els.trajectoryStatus.textContent = ""
  }, 2000)
}

/* ---- Aprobaciones --------------------------------------------------- */

function openSettings(tab = "providers") {
  state.settingsTabs?.select(tab)
  if (!els.settingsDialog.open) els.settingsDialog.showModal()
}

function renderApprovals() {
  if (state.approvals.length === 0) {
    els.approvals.replaceChildren()
    els.approvals.hidden = true
    renderTrajectory()
    return
  }
  els.approvals.hidden = false
  els.approvals.replaceChildren(...state.approvals.map(approvalCard))
  renderTrajectory()
}

function approvalCard(request) {
  const details = formatApprovalDetails(request.details)
  const card = el("div", { class: "approval-card" }, [
    el("div", { class: "approval-card__head" }, [
      el("strong", { text: String(request.tool ?? request.kind) }),
      el("span", { class: "badge badge--warning", text: String(request.kind) }),
    ]),
    el("p", { class: "approval-card__summary", text: String(request.summary) }),
  ])
  // El origen es de la acción que abrió este run, no del payload de la tool. La respuesta del POST
  // y el run.started del SSE pueden llegar en cualquier orden, así que un runId sin fijar también
  // cuenta: la tarjeta se vuelve a pintar cuando el origen se completa.
  if (
    state.origin !== undefined &&
    (state.origin.runId === undefined || state.run.runId === undefined ||
      state.origin.runId === state.run.runId)
  ) {
    card.append(el("p", {
      class: "approval-card__origin",
      text:
        `Origen: superficie ${state.origin.surfaceId} · componente ${state.origin.componentId} · acción ${state.origin.name}`,
    }))
  }
  if (details.length > 0) card.append(el("pre", { class: "approval-card__details", text: details }))
  card.append(
    el("div", { class: "approval-card__actions" }, [
      el("button", {
        type: "button",
        class: "shell-btn shell-btn--sm",
        text: "Permitir una vez",
        onclick: () => respondApproval(request, "allowed"),
      }),
      el("button", {
        type: "button",
        class: "shell-btn shell-btn--sm",
        text: "Denegar",
        onclick: () => respondApproval(request, "denied"),
      }),
    ]),
  )
  return card
}

async function respondApproval(request, outcome) {
  if (state.api === undefined) return
  try {
    await state.api.respondApproval(request.sessionId, request.id, { outcome })
    state.approvals = state.approvals.filter((pending) => pending.id !== request.id)
    renderApprovals()
    noteEvent("approval", `${String(request.tool ?? request.kind)} · ${outcome}`)
  } catch (error) {
    noteError(error)
  }
}

/* ---- Estado del shell ----------------------------------------------- */

function updateRunUi() {
  const running = state.run.status === "running"
  const blocked = !state.agentReady || state.sessionId === undefined
  els.providerBanner.hidden = !state.providersLoaded || state.agentReady
  els.input.disabled = blocked
  els.send.disabled = blocked || els.input.value.trim() === ""
  els.cancel.hidden = !running
  els.input.placeholder = !state.agentReady
    ? "Configura un proveedor para usar el agente"
    : running
    ? "El agente trabaja: Enter encola el mensaje para el turno siguiente"
    : "Escribe un mensaje…"
  const approval = state.approvals.length > 0
  els.runStatus.textContent = approval ? "approval" : state.run.status
  els.runStatus.dataset.tone = approval ? "warn" : running ? "busy" : "idle"
  if (typeof state.run.lastError === "string") els.runStatus.title = state.run.lastError
  else els.runStatus.removeAttribute("title")
  els.newSession.disabled = !state.agentReady
  renderQueue()
}

function updateSessionMeta() {
  const id = state.sessionId
  els.sessionTitle.textContent = id === undefined ? "Sin sesión" : shortId(id)
  els.sessionTitle.title = id ?? ""
  const parts = []
  if (state.detail?.workspace !== undefined) parts.push(String(state.detail.workspace))
  if (state.detail?.mode !== undefined) parts.push(modeLabel(String(state.detail.mode)))
  // El modo automático no se adivina por la ausencia de tarjetas: la vista de la sesión lo dice y
  // la cabecera lo repite, así que quien lee sabe por qué el agente no le pidió permiso.
  if (state.detail?.approvalMode === "auto") parts.push("sin aprobaciones")
  const model = formatModel(state.detail?.model)
  if (model !== undefined) parts.push(model)
  parts.push(`${conversationCount()} mensaje(s)`)
  parts.push(`${state.surfaces.size} superficie(s)`)
  els.sessionMeta.textContent = parts.join(" · ")
  els.session.textContent = id === undefined ? "sin sesión" : `sesión ${shortId(id)}`
  els.session.dataset.tone = id === undefined ? "idle" : "ok"
}

function conversationCount() {
  return state.messages.filter((message) =>
    isRecord(message) && message.role !== "system" && message.source === undefined
  ).length
}

function formatModel(model) {
  if (!isRecord(model)) return undefined
  const provider = typeof model.provider === "string" ? model.provider : ""
  const name = typeof model.model === "string" ? model.model : ""
  if (provider === "" && name === "") return undefined
  return `${provider} / ${name}`
}

function renderCatalogSummary() {
  if (state.catalog === undefined) {
    els.catalogSummary.textContent = "Catálogo no disponible."
    return
  }
  els.catalogSummary.textContent =
    `${state.catalog.id} · ${state.catalog.components.size} componentes · ${state.catalog.functions.size} funciones`
}

function setConnection(text, kind) {
  els.connection.textContent = text
  els.connection.dataset.tone = kind
}

function showError(error) {
  els.error.hidden = false
  els.error.textContent = messageOf(error)
  noteEvent("error", messageOf(error))
}

function clearError() {
  els.error.hidden = true
  els.error.textContent = ""
}

function noteError(error) {
  if (error instanceof ApiError && error.status === 401) {
    setConnection("sin credencial", "bad")
    showError(
      new Error(
        "Sin cookie de sesión. Abre el enlace de lanzamiento que imprime el proceso «web-a2ui».",
      ),
    )
    return
  }
  showError(error)
}

/** Registra un evento del cliente para la trayectoria; los del log se derivan por su cuenta. */
function noteEvent(kind, title, detail) {
  state.events = [...state.events, { at: Date.now(), detail, kind, title }]
  if (state.events.length > 200) state.events = state.events.slice(-200)
  renderTrajectory()
}

/* ---- Sesiones ------------------------------------------------------- */

function renderSessions() {
  els.sessions.replaceChildren()
  if (state.sessions.length === 0) {
    els.sessions.append(el("li", { class: "sessions-empty", text: "Sin sesiones" }))
    return
  }
  // Una única sesión sin workspace mantiene la lista plana; con más grupos —o un workspace— cada
  // grupo lleva su encabezado. El grupo es una proyección de la cabecera, no un árbol nuevo.
  const showGroups = state.groups.length > 1 ||
    (state.groups[0]?.workspace ?? null) !== null
  for (const group of state.groups) {
    if (showGroups) {
      els.sessions.append(
        el("li", {
          class: "session-group",
          text: String(group.workspace ?? "sin agrupar"),
          title: group.workspace ?? "Sesiones sin workspace declarado",
        }),
      )
    }
    for (const session of Array.isArray(group.sessions) ? group.sessions : []) {
      if (!isRecord(session) || typeof session.id !== "string") continue
      const selected = session.id === state.sessionId
      const armed = deleteConfirmations.isArmed(session.id)
      const deleting = state.deleting.has(session.id)
      const li = el("li", { class: selected ? "session session--selected" : "session" })
      li.append(
        el("button", {
          type: "button",
          class: "session-main",
          title: session.id,
          "aria-current": selected ? "true" : undefined,
          onclick: () => {
            if (session.id !== state.sessionId && !state.deleting.has(session.id)) {
              void selectSession(session.id)
            }
          },
        }, [
          el("span", { class: "session-id", text: shortId(session.id) }),
          el("span", {
            class: "session-state",
            text: String(session.status ?? "idle"),
            "data-status": String(session.status ?? "idle"),
          }),
        ]),
        el("button", {
          type: "button",
          class: armed ? "session-delete session-delete--armed" : "session-delete",
          text: deleting ? "…" : armed ? "¿Seguro?" : "Borrar",
          title: armed ? `Confirmar borrado de ${session.id}` : `Borrar sesión ${session.id}`,
          "aria-label": armed
            ? `Confirmar borrado de sesión ${session.id}`
            : `Borrar sesión ${session.id}`,
          disabled: deleting ? "" : undefined,
          onclick: () => requestDelete(session.id),
        }),
      )
      els.sessions.append(li)
    }
  }
}

function renderQuarantine(quarantined) {
  if (!Array.isArray(quarantined) || quarantined.length === 0) {
    els.quarantine.hidden = true
    els.quarantine.textContent = ""
    return
  }
  const ids = quarantined.map((session) => String(session.id ?? "?")).join(", ")
  els.quarantine.hidden = false
  els.quarantine.textContent =
    `${quarantined.length} archivo(s) en cuarentena: ${ids}. Revisa los .corrupt del directorio de sesiones.`
}

/* ---- Borradores y almacenamiento ------------------------------------ */

function restoreDraft(id) {
  els.input.value = state.drafts.get(id) ?? ""
  autoGrow()
  updateRunUi()
}

function saveDraft() {
  if (state.sessionId === undefined) return
  state.drafts.set(state.sessionId, els.input.value)
  persistDrafts()
}

function persistDrafts() {
  const entries = [...state.drafts]
    .filter(([, value]) => typeof value === "string" && value.trim() !== "")
    .slice(-40)
  writeJson(DRAFTS_KEY, Object.fromEntries(entries))
}

function persistTabs() {
  writeJson(TABS_KEY, Object.fromEntries([...state.tabs].slice(-40)))
}

function readStringMap(key) {
  const value = readJson(key)
  if (!isRecord(value)) return new Map()
  const entries = Object.entries(value).filter(([, entry]) => typeof entry === "string")
  return new Map(entries)
}

function readStringSet(key) {
  const value = readJson(key)
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter((entry) => typeof entry === "string"))
}

function readSetting(key) {
  try {
    const value = globalThis.localStorage?.getItem(key)
    return typeof value === "string" && value !== "" ? value : undefined
  } catch {
    return undefined
  }
}

function writeSetting(key, value) {
  try {
    if (value === "") globalThis.localStorage?.removeItem(key)
    else globalThis.localStorage?.setItem(key, value)
  } catch { /* almacenamiento no disponible */ }
}

function readJson(key) {
  const raw = readSetting(key)
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function writeJson(key, value) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value))
  } catch { /* almacenamiento no disponible o lleno */ }
}

/* ---- Scroll y utilidades -------------------------------------------- */

function atTail() {
  const element = els.chatScroll
  return element.scrollHeight - element.scrollTop - element.clientHeight <= TAIL_SLACK
}

function stickToTail() {
  if (!followTail) return
  els.chatScroll.scrollTop = els.chatScroll.scrollHeight
}

function settleScroll(previousTop) {
  const bottom = els.chatScroll.scrollHeight - els.chatScroll.clientHeight
  els.chatScroll.scrollTop = followTail ? bottom : Math.min(previousTop, bottom)
}

function autoGrow() {
  els.input.style.height = "auto"
  els.input.style.height = `${Math.min(els.input.scrollHeight, 180)}px`
}

function wire() {
  els.composer.addEventListener("submit", (event) => {
    event.preventDefault()
    void submit()
  })
  els.input.addEventListener("input", () => {
    autoGrow()
    saveDraft()
    updateRunUi()
  })
  els.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.shiftKey === false) {
      event.preventDefault()
      void submit()
    }
  })
  els.cancel.addEventListener("click", () => void cancel())
  els.newSession.addEventListener("click", () => void openCreateDialog())
  els.createMode.addEventListener("change", () => {
    els.createModeHelp.textContent = modeHelp(els.createMode.value)
  })
  els.createCancel.addEventListener("click", () => els.newSessionDialog.close())
  els.createConfirm.addEventListener("click", () => void createSessionFromDialog())
  // Un clic en el fondo del diálogo (el propio `<dialog>`) lo cierra, como Escape.
  els.newSessionDialog.addEventListener("click", (event) => {
    if (event.target === els.newSessionDialog) els.newSessionDialog.close()
  })
  els.sessionsRefresh.addEventListener("click", () => {
    clearError()
    void loadSessions()
  })
  els.settings.addEventListener("click", () => openSettings())
  els.settingsClose.addEventListener("click", () => els.settingsDialog.close())
  els.settingsDone.addEventListener("click", () => els.settingsDialog.close())
  els.providerBannerAction.addEventListener("click", () => openSettings("providers"))
  // Cualquier cierre de Ajustes, también Escape o el fondo, completa el onboarding si hay default.
  els.settingsDialog.addEventListener("close", () => void state.providerPanel?.completeOnboarding())
  els.settingsDialog.addEventListener("click", (event) => {
    if (event.target === els.settingsDialog) els.settingsDialog.close()
  })
  // Solo el gesto del lector mueve `followTail`: el scroll programático hacia el fondo lo reactiva.
  els.chatScroll.addEventListener("scroll", () => {
    followTail = atTail()
  })
  els.tabChat.addEventListener("click", () => setTab("chat"))
  els.tabTrajectory.addEventListener("click", () => setTab("trajectory"))
  // Las pestañas se recorren con las flechas, como manda el patrón `tablist`.
  for (const tab of [els.tabChat, els.tabTrajectory]) {
    tab.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
      event.preventDefault()
      const next = state.activeTab === "chat" ? "trajectory" : "chat"
      setTab(next)
      const target = next === "chat" ? els.tabChat : els.tabTrajectory
      target.focus()
    })
  }
  els.trajectoryFilter.addEventListener("change", () => {
    state.trajectoryFilter = els.trajectoryFilter.value
    persistTrajectoryPreferences()
    renderTrajectory()
  })
  els.trajectoryFollow.addEventListener("change", () => {
    state.trajectoryFollow = els.trajectoryFollow.checked
    persistTrajectoryPreferences()
    if (state.trajectoryFollow) els.trajectory.scrollTop = els.trajectory.scrollHeight
  })
  els.trajectoryRaw.addEventListener("change", () => {
    state.trajectoryRaw = els.trajectoryRaw.checked
    persistTrajectoryPreferences()
    renderTrajectory()
  })
  els.trajectoryCopy.addEventListener("click", () => void copyTrajectory())
  globalThis.addEventListener("beforeunload", () => {
    closeStream()
    persistDrafts()
  })
}

function shortId(id) {
  const text = String(id)
  return text.length <= 12 ? text : `${text.slice(0, 8)}…`
}

function previewText(text, limit = 120) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim()
  return value.length > limit ? `${value.slice(0, limit - 1)}…` : value
}

function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

function resultText(message) {
  if (message.toolResult === undefined) return String(message.content ?? "")
  if (typeof message.toolResult === "string") return message.toolResult
  try {
    return JSON.stringify(message.toolResult, null, 2) ?? ""
  } catch {
    return String(message.toolResult)
  }
}

/** Salida legible de una tool: la proyección que vio el modelo o, si falta, el resultado completo. */
function outputOf(message) {
  if (typeof message.content === "string" && message.content !== "") return message.content
  return resultText(message)
}

/** Llamadas que declara un mensaje `assistant`. */
function toolCallsOf(message) {
  return isRecord(message) && Array.isArray(message.toolCalls) ? message.toolCalls : []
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
    else if (key === "onclick") node.addEventListener("click", value)
    else if (value !== undefined && value !== null) node.setAttribute(key, String(value))
  }
  for (const child of children) node.append(child)
  return node
}

/** Fábrica para el mapper de markdown: `el()` construye elementos y `create.text` los nodos. */
function create(tag, props, children) {
  return el(tag, props, children)
}

/** Markdown para el modelo; el resto de roles es texto literal. */
function messageContent(text) {
  const container = el("div", { class: "message-content rq-prose" }, markdownNodes(text, create))
  enhanceCodeBlocks(container)
  return container
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
