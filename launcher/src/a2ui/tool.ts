/**
 * Tool `render_ui` del host (D293).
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
import type { ToolDefinition } from "@rorqual/harness"
import catalogDocument from "./catalog.json" with { type: "json" }
import { compileCatalog } from "../../../web/a2ui/lib/a2ui/catalog.js"
import { createSurfaceStore } from "../../../web/a2ui/lib/a2ui/surface.js"
import { walk } from "../../../web/a2ui/lib/a2ui/tree.js"
import { catalogPrompt } from "./prompt.ts"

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
 * no toca el workspace. Las acciones de la superficie pasarán por la política cuando resuelvan a
 * una tool (corte 4).
 */
export function renderUiComponent(): Component {
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      const catalog = compileCatalog(catalogDocument)
      const store = createSurfaceStore({ catalog })
      yield ctx.tools.register(createRenderUiTool({ catalog, store }))
    },
  }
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}
