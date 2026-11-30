/**
 * Tool `render_ui` del host (D293) y `read_ui`, su lectura para `@ui:` (corte 5, D296).
 *
 * El canal de A2UI no es un mensaje de protocolo: es una tool. El modelo manda el wrapper oficial
 * `{ "messages": [ … ] }` y el host valida el lote contra el catálogo **antes** de devolverlo; si
 * falla, el resultado lleva el `error` estándar (código, `path` y mensaje) para que el modelo
 * corrija. El resultado completo viaja como `toolResult` (D257) y no al modelo: lo que el modelo ve
 * es la proyección `modelResult`.
 *
 * El store es del componente, no del módulo: cada sesión monta su propia instancia y su límite de
 * cuatro superficies. El núcleo puro es el mismo que sirve al renderer (`web/a2ui/lib/a2ui/`), así
 * que host y cliente no pueden validar con reglas distintas.
 */

import type { Component } from "@stroma/core"
import type { Message, ToolDefinition } from "@rorqual/harness"
import catalogDocument from "./catalog.json" with { type: "json" }
import { compileCatalog } from "../../../web/a2ui/lib/a2ui/catalog.js"
import { createSurfaceStore } from "../../../web/a2ui/lib/a2ui/surface.js"
import { surfaceOfSnapshot } from "../../../web/a2ui/lib/a2ui/snapshot.js"
import { toText, walk } from "../../../web/a2ui/lib/a2ui/tree.js"
import { catalogPrompt } from "./prompt.ts"
import type { A2uiActionRef, A2uiSnapshot, A2uiSurfaces } from "./service.ts"

type Catalog = ReturnType<typeof compileCatalog>
type SurfaceStore = ReturnType<typeof createSurfaceStore>

let cachedDescription: string | undefined

/** Descripción de la tool: el catálogo derivado del documento, calculado una vez. */
function description(): string {
  cachedDescription ??= catalogPrompt(catalogDocument)
  return cachedDescription
}

/**
 * Componente de sesión que registra `render_ui` con un store propio de la sesión.
 *
 * Va en la composición `a2ui` y no en `capabilities`: sin cliente A2UI la superficie no tiene
 * destino (D293). Como cualquier tool, `render_ui` no pide aprobación: validar y devolver mensajes
 * no toca el workspace. Las acciones de la superficie pasan por la política cuando resuelven a una
 * tool (corte 4).
 *
 * El componente publica además `a2ui` —la lectura que usa la ruta de acciones para resolver contra
 * el host y la que lee los snapshots— y reconstruye el store desde el historial al montar (D295): el
 * turno siguiente a un reinicio del proceso actualiza las mismas superficies en vez de fallar con
 * `INTEGRITY_ERROR`. En el corte 5 el historial trae además los snapshots congelados, y
 * `read_ui` los resuelve.
 */
export function renderUiComponent(): Component {
  return {
    inject: ["tools", "session"],
    provide: ["a2ui"],
    apply: async function* (ctx) {
      const catalog = compileCatalog(catalogDocument)
      const store = createSurfaceStore({ catalog })
      replaySurfaces(store, ctx.session.messages())
      const surfaces: A2uiSurfaces = {
        actionOf: (surfaceId, componentId) => surfaceAction(store, surfaceId, componentId),
        snapshot: (value) => checkedSnapshot(catalog, value),
        snapshotOf: (surfaceId) => snapshotIn(ctx.session.messages(), surfaceId),
      }
      yield ctx.tools.register(createRenderUiTool({ catalog, store }))
      yield ctx.tools.register(createReadUiTool({
        surfaces,
        messages: () => ctx.session.messages(),
      }))
      yield ctx.provide("a2ui", surfaces)
    },
  }
}

/**
 * Reaplica los `toolResult` de `render_ui` del historial sobre un store vacío.
 *
 * Es el replay del host: el cliente ya recompone sus superficies desde el mismo historial, y el host
 * necesita la misma foto para validar actualizaciones y resolver acciones. Un lote que no recompone
 * se salta —un historial viejo o editado no puede impedir que la sesión monte— y el `render_ui`
 * siguiente vuelve a validar desde cero.
 */
export function replaySurfaces(store: SurfaceStore, messages: readonly Message[]): void {
  for (const message of messages) {
    if (message.role !== "tool" || message.name !== "render_ui") continue
    if (!isRecord(message.toolResult) || !Array.isArray(message.toolResult.messages)) continue
    store.applyAll(message.toolResult.messages)
  }
}

/**
 * Acción declarada por un componente de una superficie del store.
 *
 * Es la resolución que exige el contrato: la acción sale de la superficie viva del host, no del
 * payload. Un `functionCall` se reporta como tal para que la ruta lo rechace: el renderer lo
 * resuelve sin volver al host.
 */
export function surfaceAction(
  store: SurfaceStore,
  surfaceId: string,
  componentId: string,
): A2uiActionRef | undefined {
  const surface = store.surface(surfaceId)
  if (surface === undefined) return undefined
  const component = surface.components.get(componentId)
  if (component === undefined) return undefined
  const action = isRecord(component.action) ? component.action : undefined
  if (action === undefined) return undefined
  if (isRecord(action.event) && typeof action.event.name === "string") {
    return { name: action.event.name, via: "event" }
  }
  if (isRecord(action.functionCall) && typeof action.functionCall["@call"] === "string") {
    return { name: action.functionCall["@call"], via: "functionCall" }
  }
  return undefined
}

/**
 * Definición de `render_ui`, separada del componente para poder probarla sin montar el árbol.
 *
 * @param {{ catalog: Catalog, store: SurfaceStore }} options
 * @returns {ToolDefinition}
 */
export function createRenderUiTool(
  options: { readonly catalog: Catalog; readonly store: SurfaceStore },
): ToolDefinition {
  const { catalog, store } = options
  return {
    name: "render_ui",
    description: description(),
    inputSchema: {
      type: "object",
      description:
        "Dibuja o actualiza una superficie A2UI inline en el transcript. Un createSurface por llamada.",
      properties: {
        messages: {
          type: "array",
          description: "Mensajes A2UI 1.0 del agente al renderer.",
          minItems: 1,
          items: { type: "object" },
        },
      },
      required: ["messages"],
      additionalProperties: false,
    },
    execute(input) {
      if (!isRecord(input) || !Array.isArray(input.messages) || input.messages.length === 0) {
        throw new TypeError("render_ui requires { messages: [...] }")
      }
      const result = store.applyAll(input.messages)
      if (!result.ok) return { error: result.error }
      return { messages: input.messages }
    },
    modelResult(result) {
      return project(result, store, catalog.id)
    },
  }
}

/**
 * Proyección al modelo: qué superficie quedó viva, con cuántos nodos y qué catálogo.
 *
 * El detalle de los mensajes queda en `toolResult` para el cliente y la trayectoria; el modelo
 * necesita saber si el lote entró y qué superficie tocó, no volver a leer el JSON.
 */
function project(result: unknown, store: SurfaceStore, catalogId: string): string {
  if (isRecord(result) && isRecord(result.error)) {
    const error = result.error
    return `render_ui rechazado: ${String(error.code)} en ${String(error.path)}: ${
      String(error.message)
    }`
  }
  if (!isRecord(result) || !Array.isArray(result.messages)) return "render_ui sin superficies"
  const ids: string[] = []
  for (const message of result.messages) {
    if (!isRecord(message)) continue
    const type = Object.keys(message).find((key) => key !== "version")
    if (type === undefined) continue
    const payload = message[type]
    if (!isRecord(payload) || typeof payload.surfaceId !== "string") continue
    if (!ids.includes(payload.surfaceId)) ids.push(payload.surfaceId)
  }
  const parts = ids.map((id) => {
    const surface = store.surface(id)
    if (surface === undefined) return `superficie ${id} eliminada`
    const walked = walk(surface, store.limits)
    const nodes = "error" in walked ? 0 : walked.nodes.length
    return `superficie ${id} · ${nodes} componentes · catálogo ${surface.catalogId ?? catalogId}`
  })
  return parts.length === 0 ? "render_ui sin superficies" : parts.join("; ")
}

/**
 * Valida un snapshot congelado contra el catálogo de la sesión.
 *
 * El host acepta el snapshot como está o lo rechaza con el `error` estándar: no lo corrige ni lo
 * completa con lo que recuerda de la superficie. Lo que se guarda es lo que la persona vio.
 */
export function checkedSnapshot(
  catalog: Catalog,
  value: unknown,
):
  | { readonly ok: true; readonly snapshot: A2uiSnapshot }
  | { readonly ok: false; readonly error: { code: string; path: string; message: string } } {
  const checked = surfaceOfSnapshot(value, { catalog })
  if (!checked.ok) return checked
  return { ok: true, snapshot: value as A2uiSnapshot }
}

/**
 * Último snapshot persistido de una superficie, si alguno.
 *
 * Se recorre el historial del final al principio y gana el primero que aparece: un snapshot
 * posterior es el estado congelado más reciente de esa superficie. El snapshot vive en el mensaje
 * `user` que abrió el turno, así que sobrevive a la recarga y al reinicio del proceso con el
 * historial, sin una entrada nueva ni un cambio de versión de sesión.
 */
export function snapshotIn(
  messages: readonly Message[],
  surfaceId: string,
): A2uiSnapshot | undefined {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message === undefined) continue
    const snapshot = snapshotOfMessage(message)
    if (snapshot === undefined || snapshot.surfaceId !== surfaceId) continue
    return snapshot
  }
  return undefined
}

/**
 * Ids de superficie con snapshot en el historial, cada uno una vez, en orden de aparición.
 *
 * Es la lectura que usa `read_ui` sin argumentos: los turnos de esta sesión que tienen una
 * superficie congelada. La superficie viva del store puede tener snapshots que no aparecen aquí
 * —una acción que no llegó al host no se congela—, y un mensaje `user` sin snapshot no cuenta.
 */
export function snapshotIds(messages: readonly Message[]): string[] {
  const ids: string[] = []
  for (const message of messages) {
    const snapshot = snapshotOfMessage(message)
    if (snapshot === undefined) continue
    if (!ids.includes(snapshot.surfaceId)) ids.push(snapshot.surfaceId)
  }
  return ids
}

/** Snapshot legible de un mensaje `user`, si trae la forma mínima que escribe el host. */
function snapshotOfMessage(message: Message): A2uiSnapshot | undefined {
  if (message.role !== "user" || !isRecord(message.uiSnapshot)) return undefined
  const snapshot = message.uiSnapshot
  if (typeof snapshot.surfaceId !== "string" || snapshot.surfaceId.length === 0) return undefined
  if (!Array.isArray(snapshot.tree) || !isRecord(snapshot.frozenBy)) return undefined
  if (snapshot.frozenBy.via !== "event" && snapshot.frozenBy.via !== "functionCall") {
    return undefined
  }
  if (
    typeof snapshot.frozenBy.name !== "string" || snapshot.frozenBy.name.length === 0 ||
    typeof snapshot.frozenBy.componentId !== "string" ||
    snapshot.frozenBy.componentId.length === 0
  ) {
    return undefined
  }
  return snapshot as unknown as A2uiSnapshot
}

/** Qué acciones quedaron declaradas en el snapshot, para la proyección al modelo. */
function snapshottedActions(snapshot: A2uiSnapshot): string[] {
  const names: string[] = []
  for (const component of snapshot.tree) {
    if (!isRecord(component)) continue
    const action = isRecord(component.action) ? component.action : undefined
    if (action === undefined) continue
    if (isRecord(action.event) && typeof action.event.name === "string") {
      names.push(action.event.name)
    } else if (isRecord(action.functionCall) && typeof action.functionCall["@call"] === "string") {
      names.push(String(action.functionCall["@call"]))
    }
  }
  return names
}

/**
 * Proyección textual de una superficie congelada: lo que el modelo necesita para reconstruirla.
 *
 * Se resuelven los bindings contra el data model final del snapshot (con el `toText` del núcleo, el
 * mismo respaldo que usa la trayectoria), y se listan la acción que lo congeló y las acciones que
 * la superficie declaraba. No se manda el JSON: el snapshot se reenvía por id, no como definición.
 */
export function describeSnapshot(snapshot: A2uiSnapshot): string {
  const components = new Map<string, Record<string, unknown>>()
  for (const component of snapshot.tree) {
    if (isRecord(component) && typeof component.id === "string") {
      components.set(component.id, component)
    }
  }
  const text = toText({ components, dataModel: snapshot.dataModel })
  const actions = snapshottedActions(snapshot)
  const head =
    `superficie «${snapshot.surfaceId}» · ${components.size} componentes · catálogo ${snapshot.catalogId} · congelada por ${snapshot.frozenBy.name} (${snapshot.frozenBy.componentId})`
  const lines = [head]
  if (text.length > 0) lines.push("", text)
  if (actions.length > 0) lines.push("", `Acciones declaradas: ${actions.join(", ")}`)
  return lines.join("\n")
}

/**
 * Definición de `read_ui`: la otra mitad de `@ui:<surfaceId>` (corte 5).
 *
 * El composer reenvía una superficie congelada como **referencia**, no como definición: `@ui:<id>`
 * viaja en el texto del mensaje y esta tool convierte el id en lo que el modelo necesita para
 * reproducirla. Leer no cuesta aprobación ni toca el workspace. Un id sin snapshot devuelve
 * `{ error }` —no lanza—: el modelo corrige o pide otra cosa, como con un lote inválido.
 */
export function createReadUiTool(
  options: { readonly surfaces: A2uiSurfaces; readonly messages: () => readonly Message[] },
): ToolDefinition {
  const { surfaces, messages } = options
  return {
    name: "read_ui",
    description:
      "Lee una superficie A2UI congelada de esta sesión por su id (el de `@ui:<surfaceId>`). Devuelve su contenido resuelto —textos, campos y botones—, la acción que la congeló y las acciones que declaraba, para reenviarla, repetirla con otro dato o pedir una variante. Sin `surfaceId`, lista las superficies congeladas de la sesión. No dibuja nada: para una superficie nueva, `render_ui`.",
    inputSchema: {
      type: "object",
      properties: {
        surfaceId: {
          type: "string",
          description: "Id de la superficie congelada, sin el prefijo `@ui:`.",
        },
      },
      additionalProperties: false,
    },
    execute(input) {
      const asked = readSurfaceId(input)
      if (asked === undefined) {
        return { available: snapshotIds(messages()) }
      }
      const snapshot = surfaces.snapshotOf(asked)
      if (snapshot === undefined) {
        return {
          error: {
            code: "INTEGRITY_ERROR",
            path: `/ui/${asked}`,
            message: `no hay ninguna superficie congelada «${asked}» en esta sesión`,
          },
        }
      }
      return { snapshot }
    },
    modelResult(result) {
      if (isRecord(result) && isRecord(result.error)) {
        return `read_ui rechazado: ${String(result.error.code)} en ${String(result.error.path)}: ${
          String(result.error.message)
        }`
      }
      if (isRecord(result) && Array.isArray(result.available)) {
        return result.available.length === 0
          ? "read_ui: esta sesión no tiene superficies congeladas"
          : `read_ui: superficies congeladas: ${result.available.join(", ")}`
      }
      if (isRecord(result) && isRecord(result.snapshot)) {
        return describeSnapshot(result.snapshot as unknown as A2uiSnapshot)
      }
      return "read_ui sin resultado"
    },
  }
}

/**
 * Id pedido a `read_ui`, o `undefined` para listar las superficies congeladas.
 *
 * El esquema declara `additionalProperties: false`: se aplica también aquí, para que un id en
 * blanco no se convierta en «lista todo» y una prop extra no pase en silencio.
 */
function readSurfaceId(input: unknown): string | undefined {
  if (input === undefined) return undefined
  if (!isRecord(input)) throw new TypeError("read_ui requires {} or { surfaceId }")
  const keys = Object.keys(input)
  if (keys.length === 0) return undefined
  if (keys.length !== 1 || keys[0] !== "surfaceId") {
    throw new TypeError("read_ui only accepts { surfaceId }")
  }
  const value = input.surfaceId
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError("read_ui surfaceId must be a non-empty string")
  }
  return value.trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
