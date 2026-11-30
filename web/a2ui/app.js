/**
 * Cliente de la composición `web-a2ui` (cortes 4 y 5).
 *
 * Conversación real contra el host: crea o reanuda una sesión, consume `run.message` por SSE y
 * dibuja las superficies que llegan en el `toolResult` de `render_ui`. Al recargar, reenvía los
 * mensajes guardados al mismo store y reconstruye las superficies; un mensaje `user` con
 * `uiSnapshot` se pinta congelado desde su snapshot.
 *
 * Una acción de superficie la congela el renderer; el cliente captura el snapshot, manda el mensaje
 * `action` al host y pinta el turno con el snapshot congelado. El host decide el camino —tool
 * directa con la aprobación del perfil o turno del agente— y lo que vuelve por SSE son los mismos
 * mensajes de siempre: el tool call, la aprobación y su resultado quedan en el transcript y en la
 * trayectoria.
 *
 * El cliente no es un segundo harness: reutiliza la capa de transporte y transcript de `web-basic`
 * (`/lib/*`) y aporta lo propio de A2UI —catálogo, store, renderer, temas y esta composición—.
 */

import { formatApprovalDetails } from "/lib/approval.js"
import { ApiError, createApi } from "/lib/api.js"
import { markdownNodes } from "/lib/markdown.js"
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
import { checkSnapshotSize, MAX_ACTION_BYTES } from "/a2ui/lib/a2ui/snapshot.js"
import { createSnapshot } from "/a2ui/lib/a2ui/tree.js"

const STORAGE_KEY = "rorqual.a2ui.session"
const TERMINAL_RUN_EVENTS = new Set(["run.completed", "run.failed", "run.cancelled"])
/** Mismo alfabeto que el marcado de `@ui:` del transcript: lo que se crea se vuelve a reconocer. */
const SURFACE_REF = /@ui:([A-Za-z0-9._-]+)/g

const els = {
  session: document.querySelector("#session"),
  connection: document.querySelector("#connection"),
  newSession: document.querySelector("#new-session"),
  empty: document.querySelector("#empty"),
  transcript: document.querySelector("#transcript"),
  approvals: document.querySelector("#approvals"),
  error: document.querySelector("#error"),
  composer: document.querySelector("#composer"),
  refs: document.querySelector("#refs"),
  input: document.querySelector("#input"),
  send: document.querySelector("#send"),
  cancel: document.querySelector("#cancel"),
  facts: document.querySelector("#facts"),
  catalogFacts: document.querySelector("#catalog-facts"),
  components: document.querySelector("#components"),
  trajectory: document.querySelector("#trajectory"),
  tema: document.querySelector("#tema"),
  modo: document.querySelector("#modo"),
}

const state = {
  api: undefined,
  catalog: undefined,
  renderer: undefined,
  store: undefined,
  sessionId: undefined,
  messages: [],
  approvals: [],
  run: initialRunState(),
  streaming: "",
  stream: undefined,
  generation: 0,
  surfaces: new Map(),
  calls: new Map(),
  snapshots: 0,
  // Acción enviada y aún sin turno en el transcript; su snapshot se pinta al llegar el mensaje.
  pendingAction: undefined,
  // Origen del run abierto por una acción, para la tarjeta de aprobación.
  origin: undefined,
  // Superficies congeladas cargadas como referencia en el composer (`@ui:<id>`, corte 5).
  refs: [],
}

// El modo de color es explícito: el cliente se prueba en claro y en oscuro con los cinco temas.
els.modo.value = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
applyTheme()
els.tema.addEventListener("change", applyTheme)
els.modo.addEventListener("change", applyTheme)

// `create` se declara por hoisting, pero la propiedad que usa el mapper de markdown no: se asigna
// antes del primer pintado, porque al recargar el historial se renderiza dentro de `boot()`.
create.text = (value) => document.createTextNode(value)

wire()
await boot().catch((error) => {
  showError(error)
  setConnection("error", "bad")
})

/** Aplica el par `data-tema` + `data-theme` que lee `themes.css`. */
function applyTheme() {
  document.documentElement.dataset.tema = els.tema.value
  document.documentElement.dataset.theme = els.modo.value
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
  renderCatalog()
  await openSession(await resolveSessionId())
}

async function fetchCatalog() {
  const response = await fetch("/a2ui/catalog.json", { headers: { accept: "application/json" } })
  if (!response.ok) throw new Error(`catálogo: HTTP ${response.status}`)
  return await response.json()
}

/** Sesión guardada si el servidor aún la conoce; si no, una nueva. */
async function resolveSessionId() {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (saved !== null && saved.length > 0) {
    try {
      await state.api.getSession(saved)
      return saved
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error
    }
  }
  const created = await state.api.createSession({})
  localStorage.setItem(STORAGE_KEY, created.id)
  return created.id
}

/** Abre una sesión: historial, store de superficies y stream desde el último `seq`. */
async function openSession(id) {
  closeStream()
  resetConversation()
  state.sessionId = id
  els.session.textContent = `sesión ${shortId(id)}`
  els.session.dataset.tone = "ok"
  const detail = await state.api.getSession(id)
  state.messages = detail.messages ?? []
  state.approvals = detail.approvals ?? []
  state.run = withSequence(runStateFromStatus(detail.status), Number(detail.lastSeq ?? 0))
  renderTranscript()
  renderApprovals()
  updateRunUi()
  updateFacts()
  openStream(id, state.run.lastSeq)
}

function resetConversation() {
  state.store = createSurfaceStore({ catalog: state.catalog })
  state.messages = []
  state.approvals = []
  state.streaming = ""
  state.surfaces.clear()
  state.calls.clear()
  state.pendingAction = undefined
  state.origin = undefined
  state.refs = []
  renderRefs()
  els.transcript.replaceChildren()
  els.approvals.replaceChildren()
  els.approvals.hidden = true
  els.empty.hidden = false
  els.error.hidden = true
  els.trajectory.replaceChildren()
}

/** Reconstruye la conversación desde el historial guardado. */
function renderTranscript() {
  els.transcript.replaceChildren()
  for (const message of state.messages) {
    const node = messageNode(message)
    if (node !== undefined) els.transcript.append(node)
  }
  if (els.transcript.childElementCount > 0) els.empty.hidden = true
}

/** Agrega un mensaje nuevo del stream y lo pinta. `runId` solo viene de los mensajes en vivo. */
function appendMessage(message, runId) {
  state.messages.push(message)
  const node = messageNode(message, runId)
  if (node !== undefined) {
    els.transcript.append(node)
    els.empty.hidden = true
    stickToTail()
  }
  if (runId !== undefined) logMessage(message)
  updateFacts()
}

/** La trayectoria sigue el ciclo de las tools, que se deriva de los roles (D295). */
function logMessage(message) {
  if (!isRecord(message)) return
  if (message.role === "assistant" && Array.isArray(message.toolCalls)) {
    for (const call of message.toolCalls) {
      if (isRecord(call)) log("tool", `${String(call.name ?? "tool")} · pendiente`)
    }
    return
  }
  if (message.role !== "tool") return
  const rejected = isRecord(message.toolResult) && isRecord(message.toolResult.error)
  log("tool", `${String(message.name ?? "tool")} · ${rejected ? "rechazado" : "resultado"}`)
}

function messageNode(message, runId) {
  if (!isRecord(message)) return undefined
  if (message.role === "system") return undefined
  if (message.role === "user" && message.source !== undefined) return undefined
  if (message.role === "user") {
    // El user del turno que abrió la acción se pinta con su snapshot, no como texto del composer.
    const pending = state.pendingAction
    if (pending !== undefined && (pending.runId === undefined || pending.runId === runId)) {
      state.pendingAction = undefined
      return actionNode(pending)
    }
    // Al recargar no hay acción pendiente: el turno trae su snapshot persistido (D296).
    if (isRecord(message.uiSnapshot) && isRecord(message.uiSnapshot.frozenBy)) {
      return snapshotTurnNode(message)
    }
    return userNode(message)
  }
  if (message.role === "assistant") return assistantNode(message)
  if (message.role === "tool") return toolNode(message)
  return undefined
}

function userNode(message) {
  const article = el("article", { class: "message message--user" }, [
    el("p", { class: "message__meta", text: "Tú" }),
    messageContent(String(message.content ?? "")),
  ])
  if (isRecord(message.uiSnapshot)) article.append(snapshotBlock(message.uiSnapshot))
  return article
}

function assistantNode(message) {
  const article = el("article", { class: "message message--agent" }, [
    el("p", { class: "message__meta", text: "Rorqual" }),
  ])
  const content = typeof message.content === "string" ? message.content : ""
  if (content.length > 0) article.append(messageContent(content))
  const calls = Array.isArray(message.toolCalls) ? message.toolCalls : []
  if (calls.length > 0) {
    const list = el("div", { class: "tool-calls" })
    for (const call of calls) {
      if (!isRecord(call) || typeof call.id !== "string") continue
      const status = el("span", {
        class: "tool-call__state",
        text: "pendiente",
        "data-state": "pending",
      })
      list.append(el("div", { class: "tool-call" }, [
        el("span", { class: "tool-call__name", text: String(call.name ?? "tool") }),
        status,
      ]))
      state.calls.set(call.id, status)
    }
    article.append(list)
  }
  return article
}

function toolNode(message) {
  if (typeof message.toolCallId === "string") {
    const status = state.calls.get(message.toolCallId)
    if (status !== undefined) {
      const rejected = isRecord(message.toolResult) && isRecord(message.toolResult.error)
      status.textContent = rejected ? "rechazado" : "resultado"
      status.dataset.state = rejected ? "rejected" : "done"
    }
  }
  const article = el("article", { class: "message message--tool" }, [
    el("p", { class: "message__meta", text: `Tool · ${String(message.name ?? "?")}` }),
  ])
  if (message.name === "render_ui") {
    article.append(renderUiBlock(message))
  } else if (message.name === "read_ui") {
    // `read_ui` lee una superficie congelada: lo leído es texto para el modelo y se pinta como
    // proyección legible, con sus referencias `@ui:` marcadas, no como un volcado JSON.
    const text = typeof message.content === "string" ? message.content : resultText(message)
    article.append(messageContent(text))
  } else {
    article.append(el("pre", { class: "tool-output", text: resultText(message) }))
  }
  return article
}

/**
 * Bloque de una llamada `render_ui`: aplica el lote al store y dibuja o actualiza sus superficies.
 *
 * La superficie se dibuja inline en el bloque que la creó. Una llamada posterior que la actualiza
 * deja una nota en su bloque y vuelve a renderizar el bloque original, que es el que conserva el
 * foco y el estado de los inputs.
 */
function renderUiBlock(message) {
  const block = el("div", { class: "render-ui" })
  const result = message.toolResult
  if (isRecord(result) && isRecord(result.error)) {
    block.append(failureBlock(result.error))
    log("reject", `render_ui · ${String(result.error.code)} · ${String(result.error.path)}`)
    return block
  }
  const messages = isRecord(result) && Array.isArray(result.messages) ? result.messages : undefined
  if (messages === undefined) {
    block.append(el("p", { class: "hint", text: resultText(message) }))
    return block
  }
  const projection = typeof message.content === "string" ? message.content : ""
  if (projection.length > 0) {
    block.append(el("p", { class: "render-ui__caption", text: projection }))
  }
  const applied = state.store.applyAll(messages)
  if (!applied.ok) {
    block.append(failureBlock(applied.error))
    log("reject", `render_ui local · ${applied.error.code} · ${applied.error.path}`)
    return block
  }
  for (const id of surfaceIdsOf(messages)) {
    const surface = state.store.surface(id)
    if (surface === undefined) {
      unmountSurface(id)
      continue
    }
    let entry = state.surfaces.get(id)
    if (entry === undefined) {
      const figure = el("figure", { class: "surface" })
      const container = el("div", { class: "a2ui-surface" })
      // El pie es lo que permite reenviar la superficie por el composer (corte 5): el chip
      // `@ui:<id>` se crea desde aquí, no escribiendo el id a mano.
      const refer = el("button", {
        type: "button",
        class: "surface__refer shell-btn shell-btn--sm",
        text: `Reenviar @ui:${id}`,
        title: "Adjunta esta superficie al mensaje como referencia",
        onclick: () => referSurface(id),
      })
      figure.append(container, el("figcaption", { class: "surface__foot" }, [refer]))
      block.append(figure)
      entry = { figure, container }
      state.surfaces.set(id, entry)
      log("surface", `superficie ${id} dibujada`)
    } else {
      block.append(el("p", { class: "hint", text: `Actualizó la superficie ${id}.` }))
      log("surface", `superficie ${id} actualizada`)
    }
    state.renderer.render(entry.container, surface)
  }
  updateFacts()
  return block
}

/** Superficie congelada de un mensaje `user` con `uiSnapshot` (congelado de producto). */
function snapshotBlock(snapshot) {
  const figure = el("figure", { class: "surface surface--snapshot" })
  const container = el("div", { class: "a2ui-surface" })
  figure.append(
    el("figcaption", {
      class: "surface__caption",
      text: `Superficie enviada · ${String(snapshot.frozenBy?.name ?? "acción")}`,
    }),
    container,
  )
  const tree = Array.isArray(snapshot.tree) ? snapshot.tree : []
  const components = new Map()
  for (const component of tree) {
    if (isRecord(component) && typeof component.id === "string") {
      components.set(component.id, component)
    }
  }
  state.snapshots += 1
  state.renderer.render(
    container,
    {
      id: `${String(snapshot.surfaceId)}-snapshot-${state.snapshots}`,
      catalogId: typeof snapshot.catalogId === "string" ? snapshot.catalogId : state.catalog.id,
      components,
      dataModel: snapshot.dataModel,
    },
    { frozen: true },
  )
  return figure
}

function unmountSurface(id) {
  const entry = state.surfaces.get(id)
  if (entry === undefined) return
  entry.figure.remove()
  state.surfaces.delete(id)
  log("surface", `superficie ${id} eliminada`)
}

/**
 * Acción de una superficie: el renderer ya la congeló. Se captura el snapshot, se manda al host con
 * la acción y el turno se pinta cuando llegan sus mensajes por SSE (D295, D296).
 *
 * El snapshot viaja dentro de `action.uiSnapshot`: es la extensión del corte 5, y es lo que permite
 * que el host lo guarde en el mensaje `user` que abre el turno. Con eso el bloque congelado
 * sobrevive a la recarga y `@ui:` tiene algo que leer. Un snapshot que no cabe en el tope del
 * protocolo no se manda: la acción se envía sin él y la superficie sigue congelada en pantalla.
 */
async function onAction(message, detail) {
  if (state.api === undefined || state.sessionId === undefined) return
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
  const pending = {
    name,
    userMessage,
    surfaceId: detail.surfaceId,
    componentId: detail.componentId,
    snapshot,
    runId: undefined,
  }
  state.pendingAction = pending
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
  log(
    "action",
    `${name} · ${detail.surfaceId}/${detail.componentId} · enviando${
      fits ? " con snapshot" : " sin snapshot"
    }`,
  )
  if (!fits) {
    log(
      "reject",
      snapshotOk
        ? `acción de ${detail.surfaceId} · excede el tope del canal`
        : `snapshot de ${detail.surfaceId} · excede el tope del protocolo`,
    )
  }
  try {
    const sent = await state.api.sendAction(state.sessionId, fits ? body : message)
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
    updateFacts()
    renderApprovals()
    log("action", `${name} · ${sent.via === "tool" ? "tool directa" : "turno del agente"}`)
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
  els.transcript.append(el("article", { class: "message message--action" }, [
    el("p", { class: "message__meta", text: `Acción no enviada · ${pending.name}` }),
    el("p", { class: "message__body", text: pending.userMessage }),
    el("p", { class: "hint", text: `El host no aceptó la acción: ${message}` }),
    snapshotBlock(pending.snapshot),
  ]))
  els.empty.hidden = true
  log("reject", `acción ${pending.name} · ${message}`)
}

/** Turno que abrió una acción: lo que la persona vio, con la superficie congelada. */
function actionNode(pending) {
  return el("article", { class: "message message--action" }, [
    el("p", { class: "message__meta", text: `Acción de superficie · ${pending.name}` }),
    el("p", { class: "message__body", text: pending.userMessage }),
    snapshotBlock(pending.snapshot),
  ])
}

/**
 * Turno de acción reconstruido del historial: su superficie congelada viene del `uiSnapshot`
 * persistido, no de una acción pendiente en memoria. Es lo que hace reproducible el congelado tras
 * recargar (corte 5): el mismo bloque, con el data model que la persona dejó escrito.
 */
function snapshotTurnNode(message) {
  const snapshot = message.uiSnapshot
  const name = String(snapshot.frozenBy.name)
  return el("article", { class: "message message--action" }, [
    el("p", { class: "message__meta", text: `Acción de superficie · ${name}` }),
    el("p", { class: "message__body", text: actionBody(message.content, name) }),
    snapshotBlock(snapshot),
  ])
}

/**
 * Cuerpo legible del turno compuesto por el host: la cabecera de la acción y, si existe, el
 * `userMessage`; el `Contexto:` es la última línea y no se pinta. Se conservan los saltos internos
 * del mensaje y, sin mensaje, se cae a `Acción <name>` —igual que la acción en vivo—.
 */
function actionBody(content, name) {
  const lines = String(content ?? "").split("\n")
  const last = lines.at(-1)
  const body = last !== undefined && last.startsWith("Contexto: ")
    ? lines.slice(1, -1)
    : lines.slice(1)
  const text = body.join("\n").trim()
  return text.length > 0 ? text : `Acción ${name}`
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
    log("reject", `updateDataModel local · ${result.error.code} · ${result.error.path}`)
    return
  }
  const entry = state.surfaces.get(change.surfaceId)
  const surface = state.store.surface(change.surfaceId)
  if (entry !== undefined && surface !== undefined) {
    state.renderer.render(entry.container, surface)
  }
}

function onError(error) {
  log("error", `${error.code} · ${error.path}: ${error.message}`)
}

function openStream(id, since) {
  if (state.api === undefined) return
  closeStream()
  const controller = new AbortController()
  const generation = ++state.generation
  state.stream = controller
  setConnection("conectando", "connecting")
  updateFacts()
  void streamEvents({
    url: state.api.eventsUrl(id),
    since,
    signal: controller.signal,
    onOpen: () => {
      if (generation !== state.generation) return
      setConnection("en vivo", "ok")
      updateFacts()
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
    updateFacts()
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
  }
  state.run = reduceRunState(state.run, event)
  // `run.started` es cuando el runId del origen se puede comparar con el del run: se repinta la
  // tarjeta para que la aprobación muestre el origen aunque haya llegado antes que el POST.
  if (event.type === "run.started" && state.approvals.length > 0) renderApprovals()
  updateRunUi()
  updateFacts()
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
    const detail = event.type === "run.failed" && typeof event.error === "string"
      ? ` · ${event.error}`
      : ""
    log("run", `${event.type}${detail}`)
    void refreshDetail()
  }
}

/** Sincroniza historial y aprobaciones sin volver a pintar lo ya pintado. */
async function refreshDetail() {
  if (state.sessionId === undefined) return
  const id = state.sessionId
  try {
    const detail = await state.api.getSession(id)
    if (state.sessionId !== id) return
    for (const message of (detail.messages ?? []).slice(state.messages.length)) {
      appendMessage(message, state.run.runId)
    }
    state.approvals = detail.approvals ?? state.approvals
    renderApprovals()
    updateFacts()
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return
    log("error", error instanceof Error ? error.message : String(error))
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
  if (state.api === undefined || state.sessionId === undefined || text === "") return
  if (state.run.status === "running") return
  els.error.hidden = true
  try {
    await state.api.sendMessage(state.sessionId, text)
    els.input.value = ""
    // Los chips ya viajaron en el texto (`@ui:<id>`): el composer queda limpio, como al enviar.
    state.refs = []
    renderRefs()
    autoGrow()
    updateRunUi()
    if (state.stream === undefined) openStream(state.sessionId, state.run.lastSeq)
    els.input.focus()
  } catch (error) {
    showError(error)
  }
}

/**
 * Carga una superficie congelada como referencia del composer (corte 5).
 *
 * El reenvío referencia el snapshot, no la receta: el chip es el id —`@ui:<id>`, lo que `read_ui`
 * lee— y el texto del mensaje no arrastra la definición. Un id aparece una sola vez: repetirlo no
 * añade nada y ensucia el turno. La referencia necesita un snapshot persistido —el de una acción ya
 * enviada—, así que una superficie viva que no ha disparado nada se rechaza con un motivo visible.
 */
function referSurface(surfaceId) {
  const snapshot = latestSnapshotOf(surfaceId)
  const text = els.input.value
  if (snapshot === undefined) {
    showError(
      new Error(
        `La superficie «${surfaceId}» no está congelada en esta sesión: cuando una acción la envía, se congela y se puede reenviar.`,
      ),
    )
    return
  }
  if (state.refs.some((ref) => ref.surfaceId === surfaceId)) {
    log("refer", `@ui:${surfaceId} · ya estaba en el composer`)
    return
  }
  const name = isRecord(snapshot.frozenBy) ? String(snapshot.frozenBy.name) : "acción"
  state.refs = [...state.refs, { surfaceId, name }]
  els.input.value = `${text}${text === "" || text.endsWith(" ") ? "" : " "}@ui:${surfaceId} `
  renderRefs()
  autoGrow()
  updateRunUi()
  els.input.focus()
  log("refer", `@ui:${surfaceId} · cargada como referencia`)
}

/** Quita la referencia del composer y su chip del texto; la superficie no cambia. */
function dropRef(surfaceId) {
  state.refs = state.refs.filter((ref) => ref.surfaceId !== surfaceId)
  els.input.value = els.input.value
    // El límite evita que `@ui:card` borre el prefijo de `@ui:card-2`.
    .replace(new RegExp(`@ui:${escapeRegExp(surfaceId)}(?![A-Za-z0-9._-])\\s?`, "g"), "")
    .trimStart()
  renderRefs()
  autoGrow()
  updateRunUi()
  els.input.focus()
}

/**
 * Pinta los chips del composer desde el texto: lo que se escribe a mano y lo que se carga con el
 * botón se ven igual, y borrar el `@ui:` del texto retira el chip.
 */
function renderRefs() {
  const found = new Set()
  for (const match of els.input.value.matchAll(SURFACE_REF)) found.add(match[1])
  state.refs = state.refs.filter((ref) => found.has(ref.surfaceId))
  for (const id of found) {
    if (!state.refs.some((ref) => ref.surfaceId === id)) {
      state.refs.push({ surfaceId: id, name: "" })
    }
  }
  if (state.refs.length === 0) {
    els.refs.replaceChildren()
    els.refs.hidden = true
    return
  }
  els.refs.hidden = false
  els.refs.replaceChildren(...state.refs.map(refChip))
}

/** Chip de una referencia: el id, la acción que la congeló y su retirada. */
function refChip(ref) {
  const snapshot = latestSnapshotOf(ref.surfaceId)
  const frozenBy = isRecord(snapshot) && isRecord(snapshot.frozenBy)
    ? String(snapshot.frozenBy.name)
    : ""
  const label = frozenBy.length > 0 ? `@ui:${ref.surfaceId} · ${frozenBy}` : `@ui:${ref.surfaceId}`
  const chip = el("span", { class: "composer__chip" }, [
    el("span", { class: "composer__chip-label", text: label }),
    el("button", {
      type: "button",
      class: "composer__chip-drop",
      "aria-label": `Quitar @ui:${ref.surfaceId}`,
      text: "×",
      onclick: () => dropRef(ref.surfaceId),
    }),
  ])
  // Una referencia escrita a mano que no resuelve se ve distinta: el host la leerá como texto.
  if (snapshot === undefined) chip.dataset.state = "unknown"
  return chip
}

/** Último snapshot persistido de una superficie, del final del historial al principio. */
function latestSnapshotOf(surfaceId) {
  for (let index = state.messages.length - 1; index >= 0; index -= 1) {
    const message = state.messages[index]
    if (!isRecord(message) || message.role !== "user") continue
    const snapshot = message.uiSnapshot
    if (isRecord(snapshot) && snapshot.surfaceId === surfaceId) return snapshot
  }
  return undefined
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

async function cancel() {
  if (state.api === undefined || state.sessionId === undefined) return
  try {
    await state.api.cancelRun(state.sessionId)
  } catch (error) {
    showError(error)
  }
}

async function newSession() {
  if (state.api === undefined) return
  try {
    closeStream()
    const created = await state.api.createSession({})
    localStorage.setItem(STORAGE_KEY, created.id)
    await openSession(created.id)
    els.input.focus()
  } catch (error) {
    showError(error)
  }
}

function renderApprovals() {
  if (state.approvals.length === 0) {
    els.approvals.replaceChildren()
    els.approvals.hidden = true
    return
  }
  els.approvals.hidden = false
  els.approvals.replaceChildren(...state.approvals.map(approvalCard))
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
    log("approval", `${String(request.tool ?? request.kind)} · ${outcome}`)
  } catch (error) {
    showError(error)
  }
}

function updateRunUi() {
  const running = state.run.status === "running"
  els.send.disabled = running || els.input.value.trim() === ""
  els.cancel.hidden = !running
  els.input.placeholder = running
    ? "El agente está trabajando…"
    : "Pide una superficie: «muéstrame la ficha del pedido A-42»"
}

function updateFacts() {
  const facts = [
    ["sesión", state.sessionId === undefined ? "—" : shortId(state.sessionId)],
    ["estado", state.run.status],
    ["mensajes", String(state.messages.length)],
    ["superficies", String(state.surfaces.size)],
    ["stream", state.stream === undefined ? "cerrado" : "abierto"],
  ]
  els.facts.replaceChildren(...facts.flatMap(([label, value]) => factNodes(label, value)))
}

function renderCatalog() {
  els.catalogFacts.replaceChildren(
    ...[
      ["catálogo", state.catalog.id],
      ["protocolo", state.catalog.protocolVersion],
      ["componentes", String(state.catalog.components.size)],
      ["funciones", String(state.catalog.functions.size)],
    ].flatMap(([label, value]) => factNodes(label, value)),
  )
  els.components.replaceChildren(
    ...[...state.catalog.components.keys()].map((name) => el("li", { text: name })),
  )
}

function setConnection(text, kind) {
  els.connection.textContent = text
  els.connection.dataset.tone = kind
}

function showError(error) {
  els.error.hidden = false
  els.error.textContent = error instanceof Error ? error.message : String(error)
  log("error", error instanceof Error ? error.message : String(error))
}

function log(kind, title, detail) {
  const item = el("li", { class: `trajectory__item trajectory__item--${kind}` }, [
    el("p", { class: "trajectory__title", text: title }),
  ])
  if (typeof detail === "string" && detail.length > 0) {
    item.append(el("p", { class: "trajectory__detail", text: detail }))
  }
  els.trajectory.append(item)
  while (els.trajectory.childElementCount > 40) els.trajectory.firstElementChild?.remove()
  els.trajectory.scrollTop = els.trajectory.scrollHeight
}

function wire() {
  els.composer.addEventListener("submit", (event) => {
    event.preventDefault()
    void submit()
  })
  els.input.addEventListener("input", () => {
    autoGrow()
    renderRefs()
    updateRunUi()
  })
  els.input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && event.shiftKey === false) {
      event.preventDefault()
      void submit()
    }
  })
  els.cancel.addEventListener("click", () => void cancel())
  els.newSession.addEventListener("click", () => void newSession())
}

function autoGrow() {
  els.input.style.height = "auto"
  els.input.style.height = `${Math.min(els.input.scrollHeight, 180)}px`
}

function stickToTail() {
  els.transcript.lastElementChild?.scrollIntoView({ block: "end", behavior: "smooth" })
}

function factNodes(label, value) {
  return [el("dt", { text: label }), el("dd", { text: value })]
}

function shortId(id) {
  return id.length <= 12 ? id : `${id.slice(0, 8)}…`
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

function surfaceIdsOf(messages) {
  const ids = []
  for (const message of messages) {
    if (!isRecord(message)) continue
    const type = Object.keys(message).find((key) => key !== "version")
    if (type === undefined) continue
    const payload = message[type]
    if (
      isRecord(payload) && typeof payload.surfaceId === "string" && !ids.includes(payload.surfaceId)
    ) {
      ids.push(payload.surfaceId)
    }
  }
  return ids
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
  return el("div", { class: "message-content" }, markdownNodes(text, create))
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
