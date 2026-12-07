/**
 * MCP por sesión (M23).
 *
 * Monta un catálogo MCP **propio de la sesión** con los servidores que el cliente asoció al alta, y
 * los retira al cerrarla. Es la pieza que faltaba para que un editor pueda traer sus servidores MCP
 * sin que el proceso los conozca de antemano.
 *
 * Tres reglas que no son obvias:
 *
 * - **El montaje es opcional para la sesión.** Un servidor que no arranca se informa y no tumba el
 *   árbol: el usuario conserva el agente aunque su servidor MCP esté roto (D189).
 * - **El ciclo de vida es el de la sesión.** El catálogo se cierra al desmontar; un proceso MCP que
 *   sobrevive a la sesión es una fuga.
 * - **Los servidores no se persisten.** Llegan por `SessionConfig.mcpServers`, no por el `.jsonl`:
 *   `env` es credencial y la lista cambia por arranque (D188).
 */
import type { Component } from "@rorqual/stroma"
import type { SessionMcpServer } from "../contracts.ts"
import type { SessionConfig } from "../sessions.ts"
import { createMcpClient, type McpServerConfig } from "../mcp-client.ts"
import type { McpStdioPort } from "../mcp-transport.ts"
import { mcpToolsComponent } from "./mcp-tools.ts"

export interface McpSessionOptions {
  /** Transporte stdio del host; sin él, la composición no puede montar MCP por sesión. */
  readonly stdio: McpStdioPort
  /** Entorno del proceso que se filtra al hijo; sin él, solo el `env` de cada servidor. */
  readonly environment?: () => Readonly<Record<string, string>>
  /** Tope de línea del protocolo de cada servidor; por defecto, el del transporte. */
  readonly maxLineBytes?: number
  /** Plazo de `tools/call` de estos servidores; por defecto, el del catálogo. */
  readonly callTimeoutMs?: number
  /**
   * Canal de diagnósticos del despliegue.
   *
   * Un servidor MCP del cliente puede no arrancar, y eso tiene que verse: sin este canal, la sesión
   * simplemente no tendría sus tools y nadie sabría por qué.
   */
  readonly diagnostics?: (line: string) => void
}

/** Identidad local que acepta el catálogo MCP: `[A-Za-z0-9_-]{1,32}`. */
const SERVER_NAME = /^[A-Za-z0-9_-]{1,32}$/

export function mcpSessionComponent(options: McpSessionOptions): Component {
  if (options?.stdio === undefined) {
    throw new TypeError("mcpSessionComponent requires a stdio port")
  }
  return {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx, rawConfig) {
      const config = rawConfig as SessionConfig | undefined
      const requested = config?.mcpServers ?? []
      if (requested.length === 0) return
      const cwd = config?.workspace
      if (cwd === undefined) {
        // Sin workspace no hay `cwd` para el proceso: el harness no adivina el del padre.
        report(
          options,
          `mcp: session ${
            config?.id ?? "(unknown)"
          } has no workspace; ${requested.length} server(s) skipped`,
        )
        return
      }
      const servers = translate(requested, cwd, options)
      if (servers.length === 0) return
      const catalog = createMcpClient({
        servers,
        stdio: options.stdio,
        ...(options.environment === undefined ? {} : { environment: options.environment }),
        ...(options.maxLineBytes === undefined ? {} : { maxLineBytes: options.maxLineBytes }),
        onError: (error, serverName) => report(options, `mcp:${serverName}: ${describe(error)}`),
      })
      try {
        await catalog.start()
      } catch (error) {
        // `optional: true` ya evita este camino para un servidor caído; esto cubre un fallo del
        // propio catálogo, que no deja la sesión sin agente.
        await catalog.dispose()
        report(options, `mcp: session catalog failed: ${describe(error)}`)
        return
      }
      // Auditoría sin secretos: el `.jsonl` dice qué servidor se montó, no con qué comando.
      for (const server of catalog.servers) {
        await ctx.events.serial("capability.operation", {
          service: "mcp",
          operation: `mount:${server.serverName}`,
          reversibility: "irreversible",
        })
      }
      // Las tools entran por la puerta de siempre: el registro de la sesión, con su aprobación por
      // llamada y su contención.
      await ctx.use(mcpToolsComponent(catalog)).await()
      yield () => catalog.dispose()
    },
  }
}

/**
 * Traduce la forma neutra del contrato al catálogo MCP.
 *
 * Un nombre que el catálogo no admite o un comando vacío se descarta con aviso: montar un servidor
 * con un nombre inválido rompería el registro de tools de la sesión entera.
 */
function translate(
  requested: readonly SessionMcpServer[],
  cwd: string,
  options: McpSessionOptions,
): readonly McpServerConfig[] {
  const servers: McpServerConfig[] = []
  for (const server of requested) {
    if (typeof server?.name !== "string" || !SERVER_NAME.test(server.name)) {
      report(options, `mcp: server name ${JSON.stringify(server?.name)} is not valid; skipped`)
      continue
    }
    if (typeof server.command !== "string" || server.command.length === 0) {
      report(options, `mcp:${server.name}: empty command; skipped`)
      continue
    }
    servers.push({
      serverName: server.name,
      // Un servidor del cliente caído no puede tumbar la sesión (D189).
      optional: true,
      transport: {
        kind: "stdio",
        command: server.command,
        ...(server.args === undefined ? {} : { args: [...server.args] }),
        cwd,
        ...(server.env === undefined ? {} : { env: server.env }),
      },
      ...(options.callTimeoutMs === undefined ? {} : { callTimeoutMs: options.callTimeoutMs }),
    })
  }
  return servers
}

function report(options: McpSessionOptions, line: string): void {
  try {
    options.diagnostics?.(line)
  } catch {
    // Un diagnóstico que falla no puede tumbar el montaje de la sesión.
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
