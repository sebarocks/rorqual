/**
 * Controlador headless de sesión y stream SSE del harness (`@rorqual/webui`).
 *
 * Encapsula el ciclo completo de conexión a una sesión —leer `GET /sessions/:id`, sembrar estado
 * y `lastSeq`, abrir `streamEvents` desde ese punto, invalidar generaciones viejas al cambiar de
 * sesión, reducir `run.*` / `run.delta` / `approval.*` y gestionar `401`/`404`— sin asumir DOM,
 * framework ni layout de chat. Cualquier interfaz web sobre Rorqual (monitor, dashboard, panel
 * operativo, IDE o chat) puede suscribirse a su estado.
 */
import { ApiError } from "./api.js"
import { initialRunState, reduceRunState, runStateFromStatus, withSequence } from "./run-state.js"
import { streamEvents } from "./sse.js"
import { reduceStreaming } from "./streaming.js"

const TERMINAL_RUN_EVENTS = new Set(["run.completed", "run.failed", "run.cancelled"])

/**
 * Crea un controlador reactivo sin DOM sobre un cliente `createApi()`.
 *
 * @param {{
 *   readonly api: ReturnType<import("./api.js").createApi>
 *   readonly token?: string
 *   readonly streamImpl?: typeof streamEvents
 *   readonly onEvent?: (event: Record<string, unknown>, frame: { id?: string, event: string, data: string }) => void
 *   readonly onError?: (error: unknown) => void
 * }} options
 */
export function createSessionController(options) {
  const { api, token = "", streamImpl = streamEvents, onEvent, onError } = options
  const listeners = new Set()
  let generation = 0
  let streamController

  let state = emptyState()

  function emptyState() {
    return {
      sessionId: undefined,
      detail: undefined,
      messages: [],
      approvals: [],
      approvalScopes: [],
      run: initialRunState(),
      streaming: "",
      connection: "idle",
      error: undefined,
    }
  }

  function snapshot() {
    return {
      ...state,
      messages: [...state.messages],
      approvals: [...state.approvals],
      approvalScopes: [...state.approvalScopes],
      run: { ...state.run },
    }
  }

  function emit() {
    const current = snapshot()
    for (const listener of listeners) listener(current)
  }

  function setState(patch) {
    state = { ...state, ...patch }
    emit()
  }

  function reportError(error) {
    setState({ error })
    onError?.(error)
  }

  function closeStream(nextConnection = "idle") {
    generation += 1
    if (streamController !== undefined) {
      streamController.abort()
      streamController = undefined
    }
    if (state.connection !== "error" && state.connection !== nextConnection) {
      setState({ connection: nextConnection })
    }
  }

  function openStream(id, since) {
    closeStream("connecting")
    const controller = new AbortController()
    const currentGen = ++generation
    streamController = controller
    setState({ connection: "connecting" })

    void streamImpl({
      url: api.eventsUrl(id),
      token,
      since,
      signal: controller.signal,
      onOpen: () => {
        if (currentGen === generation) setState({ connection: "open", error: undefined })
      },
      onClose: () => {
        if (currentGen === generation) setState({ connection: "reconnecting" })
      },
      onError: (error) => {
        if (currentGen !== generation) return
        if (error instanceof ApiError && (error.status === 401 || error.status === 404)) {
          controller.abort()
          setState({
            connection: "error",
            error,
            ...(error.status === 404 ? { sessionId: undefined, detail: undefined } : {}),
          })
          onError?.(error)
        } else {
          setState({ connection: "reconnecting" })
        }
      },
      onFrame: (frame) => {
        if (currentGen === generation && state.sessionId === id) handleFrame(frame)
      },
    }).finally(() => {
      if (currentGen !== generation) return
      streamController = undefined
      if (state.connection !== "error") setState({ connection: "idle" })
    })
  }

  function handleFrame(frame) {
    const seq = Number(frame.id)
    let nextRun = Number.isInteger(seq) ? withSequence(state.run, seq) : state.run

    if (frame.event === "ready") {
      setState({ run: nextRun, connection: "open" })
      return
    }
    if (frame.event === "error") {
      const payload = parseJson(frame.data)
      const message = isRecord(payload) && typeof payload.message === "string"
        ? payload.message
        : "stream error"
      const code = isRecord(payload) && typeof payload.code === "string" ? payload.code : "internal"
      reportError(new ApiError(message, { code, status: 0 }))
      return
    }

    const event = parseJson(frame.data)
    if (!isRecord(event) || typeof event.type !== "string") return

    const nextStreaming = reduceStreaming(state.streaming, event)
    if (event.type === "run.delta") {
      setState({ run: nextRun, streaming: nextStreaming })
      onEvent?.(event, frame)
      return
    }

    let nextMessages = state.messages
    if (event.type === "run.message" && isRecord(event.message)) {
      nextMessages = [...state.messages, event.message]
    }

    let nextApprovals = state.approvals
    if (event.type === "approval.requested" && isRecord(event.request)) {
      if (!state.approvals.some((pending) => pending.id === event.request.id)) {
        nextApprovals = [...state.approvals, event.request]
      }
    } else if (event.type === "approval.resolved") {
      nextApprovals = state.approvals.filter((pending) => pending.id !== event.approvalId)
    }

    nextRun = reduceRunState(nextRun, event)
    setState({
      messages: nextMessages,
      approvals: nextApprovals,
      run: nextRun,
      streaming: nextStreaming,
    })
    onEvent?.(event, frame)

    if (event.type === "session.compacted" || TERMINAL_RUN_EVENTS.has(event.type)) {
      void refresh()
    }
  }

  async function select(id) {
    closeStream("connecting")
    state = {
      ...emptyState(),
      sessionId: id,
      connection: "connecting",
    }
    emit()
    try {
      const detail = await api.getSession(id)
      if (state.sessionId !== id) return detail
      const run = withSequence(runStateFromStatus(detail.status), Number(detail.lastSeq ?? 0))
      setState({
        detail,
        messages: Array.isArray(detail.messages) ? detail.messages : [],
        approvals: Array.isArray(detail.approvals) ? detail.approvals : [],
        approvalScopes: Array.isArray(detail.approvalScopes) ? detail.approvalScopes : [],
        run,
        error: undefined,
      })
      openStream(id, run.lastSeq)
      return detail
    } catch (error) {
      if (state.sessionId === id) {
        setState({ connection: "error", error })
        onError?.(error)
      }
      throw error
    }
  }

  async function refresh() {
    const id = state.sessionId
    if (id === undefined) return undefined
    try {
      const detail = await api.getSession(id)
      if (state.sessionId !== id) return undefined
      setState({
        detail,
        messages: Array.isArray(detail.messages) ? detail.messages : state.messages,
        approvals: Array.isArray(detail.approvals) ? detail.approvals : state.approvals,
        approvalScopes: Array.isArray(detail.approvalScopes)
          ? detail.approvalScopes
          : state.approvalScopes,
      })
      return detail
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) reportError(error)
      return undefined
    }
  }

  async function send(message) {
    const id = state.sessionId
    if (id === undefined) throw new Error("No session selected")
    const result = await api.sendMessage(id, message)
    if (isRecord(result) && typeof result.runId === "string") {
      setState({ run: reduceRunState(state.run, { type: "run.started", runId: result.runId }) })
    }
    if (streamController === undefined) openStream(id, state.run.lastSeq)
    return result
  }

  async function cancel() {
    const id = state.sessionId
    if (id === undefined) return undefined
    return await api.cancelRun(id)
  }

  async function respondApproval(approvalId, decision, sessionId = state.sessionId) {
    if (sessionId === undefined) throw new Error("No session selected")
    const result = await api.respondApproval(sessionId, approvalId, decision)
    setState({ approvals: state.approvals.filter((pending) => pending.id !== approvalId) })
    return result
  }

  function disconnect() {
    closeStream("idle")
    state = emptyState()
    emit()
  }

  function subscribe(listener) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return {
    snapshot,
    subscribe,
    select,
    refresh,
    send,
    cancel,
    respondApproval,
    disconnect,
  }
}

function parseJson(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return undefined
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
