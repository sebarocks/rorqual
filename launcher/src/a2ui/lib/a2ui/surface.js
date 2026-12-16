/**
 * Estado de superficies A2UI: aplica mensajes y valida el grafo resultante.
 *
 * Es un procesador puro, sin DOM. El cliente monta uno por conversación y el host usa otro (con el
 * mismo catálogo) para validar el lote antes de devolverlo al modelo: el renderer y el validador
 * comparten las mismas reglas.
 */

import { isPlainObject, writePath } from "./binding.js"
import { fail, readEnvelope, validateComponents, validateSurface } from "./protocol.js"

/**
 * @typedef {{ code: string, path: string, message: string }} A2uiError
 * @typedef {{ ok: false, error: A2uiError }} A2uiFailure
 * @typedef {{ ok: true, type: string, surface?: SurfaceState }} A2uiOk
 * @typedef {{ maxNodes: number, maxDepth: number, maxSurfaces: number, maxBytes: number }} A2uiLimits
 * @typedef {{
 *   id: string,
 *   catalogId: string,
 *   sendDataModel: boolean,
 *   components: Map<string, Record<string, unknown>>,
 *   dataModel: Record<string, unknown>,
 * }} SurfaceState
 */

/** @type {A2uiLimits} */
const DEFAULT_LIMITS = Object.freeze({
  maxNodes: 200,
  maxDepth: 12,
  maxSurfaces: 4,
  maxBytes: 65536,
})
const CREATE_KEYS = new Set([
  "surfaceId",
  "catalogId",
  "sendDataModel",
  "components",
  "dataModel",
  "metadata",
])
const UPDATE_COMPONENTS_KEYS = new Set(["surfaceId", "components"])
const UPDATE_DATA_KEYS = new Set(["surfaceId", "path", "value"])
const DELETE_KEYS = new Set(["surfaceId"])

/**
 * Crea un procesador de superficies.
 *
 * @param {{ catalog: ReturnType<typeof import("./catalog.js").compileCatalog>, limits?: Partial<A2uiLimits> }} options
 * @returns {{
 *   apply: (message: unknown) => A2uiOk | A2uiFailure,
 *   applyAll: (messages: unknown) => { ok: true } | A2uiFailure,
 *   surface: (id: string) => SurfaceState | undefined,
 *   list: () => SurfaceState[],
 *   limits: A2uiLimits,
 * }}
 */
export function createSurfaceStore({ catalog, limits = {} } = {}) {
  if (catalog?.components?.get === undefined) {
    throw new TypeError("createSurfaceStore necesita un catálogo compilado")
  }
  const config = { ...DEFAULT_LIMITS, ...limits }
  const surfaces = new Map()

  /**
   * Aplica un mensaje A2UI.
   *
   * @param {unknown} message
   * @returns {A2uiOk | A2uiFailure}
   */
  function apply(message) {
    const envelope = readEnvelope(message)
    if (!envelope.ok) return envelope
    switch (envelope.type) {
      case "createSurface":
        return create(envelope.payload)
      case "updateComponents":
        return updateComponents(envelope.payload)
      case "updateDataModel":
        return updateDataModel(envelope.payload)
      case "deleteSurface":
        return deleteSurface(envelope.payload)
      default:
        return fail("UNSUPPORTED_MESSAGE", "", `mensaje no soportado: ${envelope.type}`)
    }
  }

  /**
   * Aplica un lote de forma atómica: o entra entero o el store queda como estaba.
   *
   * La atomicidad es del contrato, no una comodidad: un lote rechazado no puede dejar una superficie
   * a medias, porque el mismo lote se reenvía al recargar (replay) y el host valida con este store
   * antes de devolverlo al modelo. La copia de seguridad preserva la identidad de las superficies
   * existentes —solo restaura sus campos— para que el renderer no las remonte al descartar un lote.
   *
   * @param {unknown} messages
   * @returns {{ ok: true } | A2uiFailure}
   */
  function applyAll(messages) {
    if (!Array.isArray(messages) || messages.length === 0) {
      return fail("VALIDATION_FAILED", "", "messages debe ser un arreglo no vacío")
    }
    let bytes
    try {
      bytes = new TextEncoder().encode(JSON.stringify(messages)).byteLength
    } catch {
      return fail("VALIDATION_FAILED", "", "el lote no es serializable")
    }
    if (bytes > config.maxBytes) {
      return fail("VALIDATION_FAILED", "", "el lote excede el límite de bytes")
    }
    const saved = new Map()
    for (const [id, surface] of surfaces) {
      saved.set(id, {
        surface,
        components: new Map(surface.components),
        dataModel: clone(surface.dataModel),
      })
    }
    /** @param {{ ok: false, error: A2uiError }} failure */
    const rollback = (failure) => {
      for (const id of [...surfaces.keys()]) {
        if (!saved.has(id)) surfaces.delete(id)
      }
      for (const [id, entry] of saved) {
        entry.surface.components = entry.components
        entry.surface.dataModel = entry.dataModel
        surfaces.set(id, entry.surface)
      }
      return failure
    }
    for (const message of messages) {
      const result = apply(message)
      if (!result.ok) return rollback(result)
    }
    for (const surface of surfaces.values()) {
      const valid = validateSurface(surface, config, { requireRoot: true })
      if (!valid.ok) return rollback(valid)
    }
    return { ok: true }
  }

  /** @param {Record<string, unknown>} payload */
  function create(payload) {
    const keys = rejectKeys(payload, CREATE_KEYS, "/")
    if (!keys.ok) return keys
    if (typeof payload.surfaceId !== "string" || payload.surfaceId.length === 0) {
      return fail("VALIDATION_FAILED", "/surfaceId", "surfaceId debe ser un string no vacío")
    }
    if (surfaces.has(payload.surfaceId)) {
      return fail("INTEGRITY_ERROR", "/surfaceId", `la superficie ya existe: ${payload.surfaceId}`)
    }
    if (surfaces.size >= config.maxSurfaces) {
      return fail("INTEGRITY_ERROR", "/surfaceId", "demasiadas superficies vivas")
    }
    if (payload.catalogId !== undefined && payload.catalogId !== catalog.id) {
      return fail("VALIDATION_FAILED", "/catalogId", "catálogo desconocido")
    }
    if (payload.sendDataModel !== undefined && typeof payload.sendDataModel !== "boolean") {
      return fail("VALIDATION_FAILED", "/sendDataModel", "sendDataModel debe ser booleano")
    }
    if (
      payload.components !== undefined &&
      (!Array.isArray(payload.components) || payload.components.length === 0)
    ) {
      return fail("VALIDATION_FAILED", "/components", "components debe ser un arreglo no vacío")
    }
    if (payload.dataModel !== undefined && !isPlainObject(payload.dataModel)) {
      return fail("VALIDATION_FAILED", "/dataModel", "dataModel debe ser un objeto")
    }
    if (payload.metadata !== undefined) {
      if (
        !isPlainObject(payload.metadata) ||
        Object.keys(payload.metadata).some((key) => key !== "extensions")
      ) {
        return fail("VALIDATION_FAILED", "/metadata", "metadata solo admite extensions")
      }
    }

    const components = new Map()
    for (const component of payload.components ?? []) {
      if (isPlainObject(component) && typeof component.id === "string") {
        // Copia propia: el store no comparte referencias con los mensajes que lo alimentan, así que
        // reenviar el mismo `createSurface` (recarga, fork, snapshot) da la misma superficie.
        components.set(component.id, clone(component))
      }
    }
    if (payload.components !== undefined) {
      const checked = validateComponents(payload.components, { catalog, components })
      if (!checked.ok) return checked
    }

    const surface = {
      id: payload.surfaceId,
      catalogId: payload.catalogId ?? catalog.id,
      sendDataModel: payload.sendDataModel === true,
      components,
      dataModel: clone(payload.dataModel ?? {}),
    }
    const valid = validateSurface(surface, config)
    if (!valid.ok) return valid
    surfaces.set(surface.id, surface)
    return { ok: true, type: "createSurface", surface }
  }

  /** @param {Record<string, unknown>} payload */
  function updateComponents(payload) {
    const keys = rejectKeys(payload, UPDATE_COMPONENTS_KEYS, "/")
    if (!keys.ok) return keys
    const surface = surfaces.get(payload.surfaceId)
    if (surface === undefined) {
      return fail("INTEGRITY_ERROR", "/surfaceId", "la superficie no existe")
    }
    if (!Array.isArray(payload.components) || payload.components.length === 0) {
      return fail("VALIDATION_FAILED", "/components", "components debe ser un arreglo no vacío")
    }
    const merged = new Map(surface.components)
    for (const component of payload.components) {
      if (isPlainObject(component) && typeof component.id === "string") {
        merged.set(component.id, clone(component))
      }
    }
    const checked = validateComponents(payload.components, { catalog, components: merged })
    if (!checked.ok) return checked
    const previous = surface.components
    surface.components = merged
    const valid = validateSurface(surface, config)
    if (!valid.ok) {
      surface.components = previous
      return valid
    }
    return { ok: true, type: "updateComponents", surface }
  }

  /** @param {Record<string, unknown>} payload */
  function updateDataModel(payload) {
    const keys = rejectKeys(payload, UPDATE_DATA_KEYS, "/")
    if (!keys.ok) return keys
    const surface = surfaces.get(payload.surfaceId)
    if (surface === undefined) {
      return fail("INTEGRITY_ERROR", "/surfaceId", "la superficie no existe")
    }
    if (!Object.hasOwn(payload, "value")) return fail("VALIDATION_FAILED", "/value", "falta value")
    if (payload.path !== undefined && typeof payload.path !== "string") {
      return fail("VALIDATION_FAILED", "/path", "path debe ser un string")
    }
    if (payload.path === undefined || payload.path === "" || payload.path === "/") {
      if (!isPlainObject(payload.value)) {
        return fail("VALIDATION_FAILED", "/value", "la raíz del data model debe ser un objeto")
      }
      surface.dataModel = clone(payload.value)
      return { ok: true, type: "updateDataModel", surface }
    }
    try {
      surface.dataModel = writePath(surface.dataModel, payload.path, clone(payload.value))
    } catch (error) {
      return fail(
        "EXPRESSION_ERROR",
        "/path",
        error instanceof Error ? error.message : "no se pudo escribir el path",
      )
    }
    return { ok: true, type: "updateDataModel", surface }
  }

  /** @param {Record<string, unknown>} payload */
  function deleteSurface(payload) {
    const keys = rejectKeys(payload, DELETE_KEYS, "/")
    if (!keys.ok) return keys
    const surface = surfaces.get(payload.surfaceId)
    if (surface === undefined) {
      return fail("INTEGRITY_ERROR", "/surfaceId", "la superficie no existe")
    }
    surfaces.delete(payload.surfaceId)
    return { ok: true, type: "deleteSurface", surface }
  }

  return {
    apply,
    applyAll,
    surface: (id) => surfaces.get(id),
    list: () => [...surfaces.values()],
    limits: config,
  }
}

/** Copia profunda de un valor JSON; el store nunca aliasa la entrada. @param {unknown} value */
function clone(value) {
  return value === undefined ? undefined : structuredClone(value)
}

/**
 * @param {Record<string, unknown>} payload
 * @param {Set<string>} allowed
 * @param {string} basePath
 */
function rejectKeys(payload, allowed, basePath) {
  const expected = [...allowed].join(", ")
  for (const key of Object.keys(payload)) {
    if (!allowed.has(key)) {
      return fail(
        "VALIDATION_FAILED",
        `${basePath}${key}`,
        `clave no permitida: ${key} (permitidas: ${expected})`,
      )
    }
  }
  return { ok: true }
}
