/**
 * Estado de ejecución del cliente.
 *
 * Es una reducción pura sobre los eventos del harness: `run.*` mueve el estado y `lastSeq` avanza
 * con el `id` de cada frame, que es el valor autoritativo para reanudar (D73). No hay estado del
 * agente aquí: solo lo que el transporte ya publicó.
 *
 * @typedef {{ status: "idle" | "running", runId?: string, lastError?: string, lastSeq: number }} RunState
 */

/** @returns {RunState} */
export function initialRunState() {
  return runStateFromStatus(undefined)
}

/**
 * Estado inicial del run al seleccionar una sesión.
 *
 * `GET /sessions/:id` ya dice si la sesión está corriendo, aunque el cliente no haya visto ningún
 * `run.*` —al recargar la página, al abrir una segunda pestaña o al volver a una sesión que sigue
 * viva—. Sembrar el estado desde ahí es lo que evita mostrar `idle` y deshabilitar la cancelación
 * con un run en curso.
 *
 * @param {string} [status] estado de la sesión que devuelve el detalle
 * @returns {RunState}
 */
export function runStateFromStatus(status) {
  return {
    status: status === "running" ? "running" : "idle",
    runId: undefined,
    lastError: undefined,
    lastSeq: 0,
  }
}

/**
 * Aplica un evento del harness al estado. Los eventos terminales solo cierran el run que el
 * cliente sigue; un run ajeno (no debería pasar con un stream por sesión) no lo altera.
 *
 * @param {RunState} state
 * @param {{ type: string, runId?: string, error?: string }} event
 * @returns {RunState}
 */
export function reduceRunState(state, event) {
  switch (event.type) {
    case "run.started":
      return starting(state, event.runId)
    case "run.completed":
    case "run.cancelled":
      return isCurrentRun(state, event) ? finishing(state, undefined) : state
    case "run.failed":
      return isCurrentRun(state, event) ? finishing(state, event.error ?? "run failed") : state
    default:
      return state
  }
}

/**
 * Avanza la marca de secuencia; nunca retrocede.
 *
 * @param {RunState} state
 * @param {number} seq
 * @returns {RunState}
 */
export function withSequence(state, seq) {
  return Number.isInteger(seq) && seq > state.lastSeq ? { ...state, lastSeq: seq } : state
}

/**
 * @param {RunState} state
 * @param {string} [runId]
 * @returns {RunState}
 */
function starting(state, runId) {
  return { ...state, status: "running", runId, lastError: undefined }
}

/**
 * @param {RunState} state
 * @param {string} [lastError]
 * @returns {RunState}
 */
function finishing(state, lastError) {
  return { ...state, status: "idle", runId: undefined, lastError }
}

/**
 * @param {RunState} state
 * @param {{ type: string, runId?: string }} event
 */
function isCurrentRun(state, event) {
  return state.runId === undefined || event.runId === undefined || state.runId === event.runId
}
