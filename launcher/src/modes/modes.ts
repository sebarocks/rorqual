/** Modos por defecto del lanzador; un arnés puede extender el registro. */
import type { Composition, LauncherPorts } from "../contracts.ts"
import { acpComposition } from "./acp.ts"
import { askComposition } from "./ask.ts"
import { profileComposition } from "./profile.ts"
import { replComposition } from "./repl.ts"
import { serveComposition } from "./serve.ts"
import { webA2uiComposition } from "./web-a2ui.ts"
import { webBasicComposition } from "./web-basic.ts"

/** Registro con `acp`, `ask`, `profile`, `repl`, `serve`, `web-a2ui` y `web-basic`. */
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
    [webA2uiComposition.name, webA2uiComposition],
    [webBasicComposition.name, webBasicComposition],
  ])
}
