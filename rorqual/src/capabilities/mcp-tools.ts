/**
 * Tools MCP por sesión (M12.3).
 *
 * `mcpToolsComponent(catalog)` registra en el `ToolSet` de la sesión las tools que el catálogo del
 * cliente ya descubrió. Es la puerta de la sesión: filtra por el modo de ejecución, declara la
 * autorización por llamada y proyecta el resultado MCP a texto acotado. El cliente de la raíz no
 * decide nada de esto; solo mantiene conexiones y catálogo.
 *
 * En `read-only` solo se registran las tools que el operador declaró en `readOnlyTools`; una tool no
 * registrada no se puede llamar. En `workspace-write` y `full` se registran todas y la aprobación
 * por llamada es la puerta. La ausencia de `containment` equivale a `full`, como en `fs` y `shell`.
 */
import type { Component } from "@rorqual/stroma"
import type {
  ContainmentService,
  McpCallResult,
  McpToolDescriptor,
  ToolApproval,
  ToolDefinition,
} from "../contracts.ts"
import { UNSERIALIZABLE } from "../contracts.ts"
import type { McpCatalog } from "../mcp-client.ts"

/** Tope del resultado proyectado: 64 KiB, el mismo presupuesto que declara el plan. */
export const MCP_MAX_RESULT_BYTES = 64 * 1024
/** Tope de los argumentos que viajan en el detalle de una solicitud de aprobación. */
export const MCP_MAX_DETAILS_CHARS = 4 * 1024
const SUMMARY_LIMIT = 200
const ELLIPSIS = "\u2026"
const UTF8 = new TextDecoder("utf-8")
const ENCODER = new TextEncoder()

export interface McpToolsOptions {
  /** Tope del texto que se devuelve al modelo; por defecto 64 KiB. */
  readonly maxResultBytes?: number
}

/**
 * Registra las tools del catálogo en la sesión y las mantiene sincronizadas.
 *
 * Un catálogo sin servidores `ready` es un error de composición: el componente no registra tools
 * que siempre fallan. Las tools de un servidor `failed`/`closed` simplemente no se registran.
 */
export function mcpToolsComponent(
  catalog: McpCatalog,
  options: McpToolsOptions = {},
): Component {
  if (catalog === undefined || typeof catalog.tools !== "function") {
    throw new TypeError("mcpToolsComponent requires an MCP catalog")
  }
  const maxResultBytes = positiveInteger(
    options.maxResultBytes ?? MCP_MAX_RESULT_BYTES,
    "maxResultBytes",
  )
  return {
    inject: ["tools"],
    optional: ["containment"],
    provide: [],
    apply: async function* (ctx) {
      const containment = ctx.get("containment") as ContainmentService | undefined
      const allowed = (descriptor: McpToolDescriptor): boolean =>
        containment?.mode !== "read-only" || descriptor.readOnly
      /** Retirada por nombre público de la generación vigente. */
      const registered = new Map<string, () => void>()
      /** Nombres públicos que este componente registró por servidor. */
      const generation = new Map<string, string[]>()

      const registerServer = (serverName: string): void => {
        const previous = generation.get(serverName) ?? []
        for (const name of previous) {
          registered.get(name)?.()
          registered.delete(name)
        }
        const descriptors = catalog.tools(serverName).filter(allowed)
        const names: string[] = []
        try {
          for (const descriptor of descriptors) {
            const remove = ctx.tools.register(definitionFor(catalog, descriptor, maxResultBytes))
            registered.set(descriptor.publicName, remove)
            names.push(descriptor.publicName)
          }
        } catch (error) {
          // Rollback: la generación parcial no deja tools a medias. Se intenta restaurar la
          // anterior; si el nombre lo ocupa ahora una tool ajena, esa tool no vuelve.
          for (const name of names) {
            registered.get(name)?.()
            registered.delete(name)
          }
          for (const descriptor of catalog.tools(serverName)) {
            if (!previous.includes(descriptor.publicName) || !allowed(descriptor)) continue
            try {
              const remove = ctx.tools.register(definitionFor(catalog, descriptor, maxResultBytes))
              registered.set(descriptor.publicName, remove)
              names.push(descriptor.publicName)
            } catch {
              // La restauración es best-effort; el error original es el que se propaga.
            }
          }
          generation.set(serverName, names)
          throw error
        }
        generation.set(serverName, names)
      }

      const servers = catalog.servers
      if (servers.length === 0) {
        throw new Error("mcpToolsComponent requires a started MCP catalog")
      }
      if (servers.every((server) => server.status === "idle")) {
        throw new Error("mcpToolsComponent requires mcpClientComponent to be mounted")
      }
      for (const server of servers) {
        if (server.status === "ready") registerServer(server.serverName)
      }
      const unsubscribe = catalog.onToolsChanged((serverName) => {
        // Un fallo de registro lo reporta el cliente: `notifyChanged` captura los errores de los
        // observadores y los pasa a su `onError`.
        registerServer(serverName)
      })
      yield () => {
        unsubscribe()
        for (const remove of registered.values()) remove()
        registered.clear()
        generation.clear()
      }
    },
  }
}

function definitionFor(
  catalog: McpCatalog,
  descriptor: McpToolDescriptor,
  maxResultBytes: number,
): ToolDefinition {
  return {
    name: descriptor.publicName,
    description: descriptor.description ??
      `MCP tool "${descriptor.rawName}" on "${descriptor.serverName}"`,
    inputSchema: descriptor.inputSchema,
    exposure: descriptor.exposure,
    // `readOnly` es una declaración del operador, no una anotación del servidor: solo esas tools se
    // saltan la aprobación y solo ellas se registran en `read-only`.
    ...(descriptor.readOnly
      ? {}
      : { approval: (input: unknown) => approvalFor(descriptor, input) }),
    execute: async (input, signal) => {
      const result = await catalog.call(
        descriptor.serverName,
        descriptor.rawName,
        input,
        signal,
      )
      return projectResult(result, descriptor, maxResultBytes)
    },
  }
}

function approvalFor(descriptor: McpToolDescriptor, input: unknown): ToolApproval {
  return {
    kind: "mcp.call",
    summary: clip(`${descriptor.serverName}:${descriptor.rawName}`, SUMMARY_LIMIT),
    details: detailsFor(descriptor, input),
  }
}

function detailsFor(descriptor: McpToolDescriptor, input: unknown): unknown {
  const args = input ?? {}
  let serialized: string | undefined
  try {
    serialized = JSON.stringify(args)
  } catch {
    return { server: descriptor.serverName, tool: descriptor.rawName, arguments: UNSERIALIZABLE }
  }
  if (serialized === undefined) {
    return { server: descriptor.serverName, tool: descriptor.rawName, arguments: null }
  }
  if (serialized.length <= MCP_MAX_DETAILS_CHARS) {
    return { server: descriptor.serverName, tool: descriptor.rawName, arguments: args }
  }
  return {
    server: descriptor.serverName,
    tool: descriptor.rawName,
    argumentsPreview: `${serialized.slice(0, MCP_MAX_DETAILS_CHARS)}${ELLIPSIS}`,
    truncated: true,
  }
}

/**
 * Proyecta un resultado MCP a texto acotado.
 *
 * El transcript no guarda binarios: una imagen, un audio o un blob de recurso se sustituyen por un
 * diagnóstico con tipo y tamaño. `structuredContent` se añade como JSON cuando se puede serializar.
 * `isError` lanza, que es lo que el agent loop convierte en mensaje `tool` de error.
 */
function projectResult(
  result: McpCallResult,
  descriptor: McpToolDescriptor,
  maxResultBytes: number,
): string {
  const parts: string[] = []
  for (const block of result.content) {
    if (!isRecord(block)) {
      parts.push("[unsupported content block]")
      continue
    }
    const type = typeof block.type === "string" ? block.type : "unknown"
    if (type === "text") {
      parts.push(typeof block.text === "string" ? block.text : "[invalid text block]")
      continue
    }
    if (type === "image" || type === "audio") {
      parts.push(describeBinary(block, type))
      continue
    }
    if (type === "resource") {
      const resource = isRecord(block.resource) ? block.resource : undefined
      if (resource !== undefined && typeof resource.text === "string") {
        parts.push(resource.text)
      } else if (resource !== undefined && typeof resource.uri === "string") {
        parts.push(`[resource: ${resource.uri}]`)
      } else {
        parts.push("[resource omitted]")
      }
      continue
    }
    if (type === "resource_link") {
      const name = typeof block.name === "string" ? block.name : ""
      const uri = typeof block.uri === "string" ? block.uri : ""
      parts.push(`[resource: ${name} ${uri}]`.trim())
      continue
    }
    parts.push(`[unsupported content: ${type}]`)
  }
  if (result.structuredContent !== undefined) {
    try {
      const json = JSON.stringify(result.structuredContent)
      if (json !== undefined) parts.push(json)
    } catch {
      parts.push("[structured content omitted]")
    }
  }
  const text = truncate(parts.join("\n"), maxResultBytes)
  if (result.isError === true) {
    throw new Error(text.length > 0 ? text : `MCP tool "${descriptor.rawName}" failed`)
  }
  return text
}

function describeBinary(block: Record<string, unknown>, kind: string): string {
  const mime = typeof block.mimeType === "string" ? block.mimeType : "unknown"
  const data = typeof block.data === "string" ? block.data : ""
  // Base64: cuatro caracteres por tres bytes, con relleno.
  const bytes = Math.floor((data.length * 3) / 4)
  return `[${kind} omitted: ${mime}, ${bytes} bytes]`
}

function truncate(text: string, maxBytes: number): string {
  const bytes = ENCODER.encode(text)
  if (bytes.length <= maxBytes) return text
  const kept = UTF8.decode(bytes.subarray(0, maxBytes))
  return `${kept}\n[truncated: ${bytes.length - maxBytes} bytes omitted]`
}

function clip(text: string, limit: number): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}${ELLIPSIS}`
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${name} must be a positive integer`)
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
