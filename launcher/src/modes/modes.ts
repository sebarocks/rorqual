/** Modos por defecto del lanzador; un arnés puede extender el registro. */
import type { Composition, LauncherPorts } from "../contracts.ts"
import { acpComposition } from "./acp.ts"
import { askComposition } from "./ask.ts"
import { profileComposition } from "./profile.ts"
import { replComposition } from "./repl.ts"
import { serveComposition } from "./serve.ts"
import { webA2uiComposition, webBasicComposition } from "./web.ts"

/**
 * Registro base: `acp`, `ask`, `config`, `profile`, `repl`, `serve`, `web-a2ui` y `web-basic`.
 *
 * Los modos web viven aquí desde D317: comparten el cableado HTTP en `web.ts` y sirven las tablas
 * de assets que el arnés CLI compone desde `@rorqual/web-basic` y `@rorqual/web-a2ui`.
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
    [webBasicComposition.name, webBasicComposition],
    [webA2uiComposition.name, webA2uiComposition],
  ])
}
