/**
 * Capacidades que la plataforma Bun declara (M5).
 *
 * La declaración es parte de la frontera: el contrato de plataforma comprueba que coincide con los
 * puertos que este paquete entrega. Una capacidad que Bun no puede ofrecer se declara `false` y la
 * composición que la necesite falla cerrado; no hay default.
 *
 * Se importa el **tipo** y no el validador del harness a propósito: el contrato de plataforma corre
 * también bajo `bun:test` y bajo `node --test` sin el loader del workspace, así que un paquete de
 * plataforma no puede depender de código del harness en runtime. La forma la comprueba el contrato.
 *
 * `sandbox` se declara no disponible a propósito (D233): el sandbox de procesos lo aporta el host
 * como backend (`@rorqual/sandbox`), no esta plataforma como puerto. Declararla disponible sin
 * puerto sería fingir una frontera que este paquete no entrega.
 */
import type { PlatformCapabilities } from "@rorqual/harness"

export const bunCapabilities: PlatformCapabilities = {
  fs: true,
  sessions: true,
  shell: true,
  http: true,
  extensions: true,
  mcp: true,
  sandbox: false,
}
