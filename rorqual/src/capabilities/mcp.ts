/**
 * Componente de composición del cliente MCP (M12.2).
 *
 * Monta el handle en el árbol raíz: `start` abre las conexiones y descubre tools, y la retirada de
 * la fiber las cierra. No publica un servicio: el handle se pasa en código a
 * `mcpToolsComponent`, que es la puerta de las tools de la sesión. Así una extensión no puede
 * llamar a `catalog.call` saltándose la aprobación.
 *
 * Si `start` falla, el componente retira el cliente antes de propagar el error: un servidor
 * obligatorio caído no deja procesos vivos a medio arrancar.
 */
import type { Component } from "@rorqual/stroma"
import type { McpCatalog } from "../mcp-client.ts"

export function mcpClientComponent(catalog: McpCatalog): Component {
  if (typeof catalog?.start !== "function" || typeof catalog.dispose !== "function") {
    throw new TypeError("mcpClientComponent requires an MCP catalog")
  }
  return {
    inject: [],
    provide: [],
    apply: async function* () {
      try {
        await catalog.start()
      } catch (error) {
        await catalog.dispose()
        throw error
      }
      yield () => catalog.dispose()
    },
  }
}
