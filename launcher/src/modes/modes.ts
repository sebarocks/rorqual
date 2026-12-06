/** Modos por defecto del lanzador; un arnés puede extender el registro. */
import type { Composition, LauncherPorts } from "../contracts.ts"
import { acpComposition } from "./acp.ts"
import { askComposition } from "./ask.ts"
import { profileComposition } from "./profile.ts"
import { replComposition } from "./repl.ts"
import { serveComposition } from "./serve.ts"

/**
 * Registro base: `acp`, `ask`, `config`, `profile`, `repl` y `serve`.
 *
 * Los modos web no viven aquí: son addons que el arnés descubre al arrancar (D312). El lanzador no
 * los importa, así que el CLI base no anuncia un modo cuyos assets no están instalados.
 */
export function defaultModes(): Map<string, Composition<LauncherPorts>> {
  return new Map<string, Composition<LauncherPorts>>([
    [acpComposition.name, acpComposition],
    [askComposition.name, askComposition],
    ["config", {
      name: "config",
      description: "Configura proveedores y el modelo por defecto.",
      flags: [],
      components: () => [],
      mount: () => [],
    }],
    [profileComposition.name, profileComposition],
    [replComposition.name, replComposition],
    [serveComposition.name, serveComposition],
  ])
}
