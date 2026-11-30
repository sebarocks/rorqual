/**
 * Cliente de la composición `web-a2ui` (corte 2).
 *
 * Monta el catálogo que sirve el host, aplica el fixture al store de superficies y lo dibuja con el
 * renderer vanilla. Los controles del lateral existen para verificar la puerta del corte: actualizar
 * sin remontar, congelar con snapshot y rechazar un tipo fuera de catálogo con el `error` estándar.
 *
 * El corte 3 sustituye el fixture por las superficies que llegan por `toolResult` y SSE; el store,
 * el renderer y el congelado ya son los definitivos.
 */

import { compileCatalog } from "/a2ui/lib/a2ui/catalog.js"
import { createRenderer, failureBlock } from "/a2ui/lib/a2ui/renderer.js"
import { createSurfaceStore } from "/a2ui/lib/a2ui/surface.js"
import { createSnapshot } from "/a2ui/lib/a2ui/tree.js"
import { agentUpdateMessages, fixtureMessages, invalidMessages, SURFACE_ID } from "/a2ui/fixture.js"

const status = document.querySelector("#status")
const surface = document.querySelector("#surface")
const frozenNote = document.querySelector("#frozen-note")
const snapshotMessage = document.querySelector("#snapshot-message")
const snapshotMessageBody = document.querySelector("#snapshot-message-body")
const snapshotJson = document.querySelector("#snapshot-json")
const rejection = document.querySelector("#rejection")
const rejectionBody = document.querySelector("#rejection-body")
const trajectory = document.querySelector("#trajectory")
const facts = document.querySelector("#facts")
const components = document.querySelector("#components")
const tema = document.querySelector("#tema")
const modo = document.querySelector("#modo")

// El fixture se prueba en claro y en oscuro con los cinco temas: el modo es explícito, no se
// adivina por la preferencia del sistema (aunque se usa como valor inicial).
modo.value = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
applyTheme()
tema.addEventListener("change", applyTheme)
modo.addEventListener("change", applyTheme)

const state = {
  catalog: undefined,
  store: undefined,
  renderer: undefined,
  live: 0,
  step: 0,
}

await boot()

/** Aplica el par `data-tema` + `data-theme` que lee `themes.css`. */
function applyTheme() {
  document.documentElement.dataset.tema = tema.value
  document.documentElement.dataset.theme = modo.value
}

async function boot() {
  try {
    const response = await fetch("/a2ui/catalog.json", { headers: { accept: "application/json" } })
    if (!response.ok) throw new Error(`catálogo: HTTP ${response.status}`)
    state.catalog = compileCatalog(await response.json())
    state.renderer = createRenderer({
      catalog: state.catalog,
      onAction,
      onDataChange,
      onError,
    })
    status.textContent = `catálogo ${state.catalog.protocolVersion}`
    status.dataset.tone = "ok"
    renderCatalog()
    wire()
    resetFixture()
  } catch (cause) {
    status.textContent = "error"
    status.dataset.tone = "bad"
    appendTrajectory("error", cause instanceof Error ? cause.message : String(cause))
  }
}

function wire() {
  document.querySelector("#update").addEventListener("click", () => {
    state.step += 1
    if (apply(agentUpdateMessages(state.step), "updateDataModel + updateComponents")) {
      appendTrajectory("update", "updateDataModel + updateComponents")
    }
  })
  document.querySelector("#freeze").addEventListener("click", () => {
    stopLive()
    state.renderer.freeze(surface)
    frozenNote.hidden = false
    appendTrajectory("freeze", "superficie en solo lectura, sin acción asociada")
  })
  document.querySelector("#reject").addEventListener("click", reject)
  document.querySelector("#reset").addEventListener("click", resetFixture)
  document.querySelector("#live").addEventListener("change", (event) => {
    if (event.target.checked) startLive()
    else stopLive()
  })
}

/** Reinicia el store y vuelve a pintar el fixture desde cero. */
function resetFixture() {
  stopLive()
  document.querySelector("#live").checked = false
  state.store = createSurfaceStore({ catalog: state.catalog })
  state.step = 0
  trajectory.replaceChildren()
  rejection.hidden = true
  rejectionBody.replaceChildren()
  snapshotMessage.hidden = true
  frozenNote.hidden = true
  if (!apply(fixtureMessages, "createSurface · fixture")) return
  appendTrajectory("create", `superficie ${SURFACE_ID} creada y dibujada`)
}

/**
 * Aplica mensajes al store y vuelve a dibujar la superficie.
 *
 * @param {readonly unknown[]} messages
 * @param {string} label
 */
function apply(messages, label) {
  const result = state.store.applyAll(messages)
  if (!result.ok) {
    appendFailure(result.error, label)
    return false
  }
  const current = state.store.surface(SURFACE_ID)
  if (current === undefined) return false
  state.renderer.render(surface, current)
  return true
}

/** Data model local: el renderer escribe y el cliente persiste el upsert en el store. */
function onDataChange(change) {
  const result = state.store.apply({
    version: "1.0",
    updateDataModel: { surfaceId: change.surfaceId, path: change.path, value: change.value },
  })
  if (!result.ok) {
    appendFailure(result.error, `updateDataModel ${change.path}`)
    return
  }
  const current = state.store.surface(change.surfaceId)
  if (current !== undefined) state.renderer.render(surface, current)
}

/** Acción de la superficie: el renderer ya congeló; aquí se captura el snapshot del turno. */
function onAction(message, detail) {
  stopLive()
  document.querySelector("#live").checked = false
  const current = state.store.surface(detail.surfaceId)
  if (current === undefined) return
  const snapshot = createSnapshot(current, {
    via: detail.via,
    name: detail.name,
    componentId: detail.componentId,
  })
  frozenNote.hidden = true
  snapshotMessage.hidden = false
  snapshotMessageBody.textContent = message.action.userMessage ??
    `Acción ${message.action.name} desde ${message.action.sourceComponentId}.`
  snapshotJson.textContent = JSON.stringify({ message, uiSnapshot: snapshot }, null, 2)
  appendTrajectory(
    "action",
    `${message.action.name} · ${message.action.sourceComponentId}`,
    JSON.stringify(message.action.context ?? {}),
  )
}

/** Error del renderer (binding o función): el bloque ya está en la superficie. */
function onError(error) {
  appendTrajectory("error", `${error.code} · ${error.path}: ${error.message}`)
}

/** Prueba el rechazo con un store desechable: la superficie buena no se toca. */
function reject() {
  const probe = createSurfaceStore({ catalog: state.catalog })
  const result = probe.applyAll(invalidMessages)
  rejection.hidden = false
  rejectionBody.replaceChildren()
  if (result.ok) {
    const paragraph = document.createElement("p")
    paragraph.className = "message__body"
    paragraph.textContent = "El lote inválido pasó la validación: revisa el fixture."
    rejectionBody.append(paragraph)
    return
  }
  rejectionBody.append(failureBlock(result.error))
  appendTrajectory("reject", `${result.error.code} · ${result.error.path}`)
}

function startLive() {
  stopLive()
  state.live = setInterval(() => {
    state.step += 1
    if (apply(agentUpdateMessages(state.step), "actualización periódica")) {
      appendTrajectory("update", `actualización periódica ${state.step}`)
    }
  }, 2000)
  appendTrajectory("update", "actualizaciones periódicas activadas")
}

function stopLive() {
  if (state.live === 0) return
  clearInterval(state.live)
  state.live = 0
}

/** @param {unknown} result @param {string} label */
function appendFailure(error, label) {
  appendTrajectory("reject", `${label}: ${error.code} · ${error.path}`, error.message)
}

/**
 * @param {string} kind
 * @param {string} title
 * @param {string} [detail]
 */
function appendTrajectory(kind, title, detail) {
  const item = document.createElement("li")
  item.className = `trajectory__item trajectory__item--${kind}`
  const heading = document.createElement("p")
  heading.className = "trajectory__title"
  heading.textContent = title
  item.append(heading)
  if (detail !== undefined && detail.length > 0) {
    const body = document.createElement("p")
    body.className = "trajectory__detail"
    body.textContent = detail
    item.append(body)
  }
  trajectory.append(item)
  trajectory.scrollTop = trajectory.scrollHeight
}

function renderCatalog() {
  facts.replaceChildren(
    ...[
      ["catálogo", state.catalog.id],
      ["protocolo", state.catalog.protocolVersion],
      ["componentes", String(state.catalog.components.size)],
      ["funciones", String(state.catalog.functions.size)],
    ].flatMap(([label, value]) => {
      const dt = document.createElement("dt")
      dt.textContent = label
      const dd = document.createElement("dd")
      dd.textContent = value
      return [dt, dd]
    }),
  )
  components.replaceChildren(
    ...[...state.catalog.components.keys()].map((name) => {
      const item = document.createElement("li")
      item.textContent = name
      return item
    }),
  )
}
