/** Modos por defecto del lanzador; un arnés puede extender el registro. */
import type { Composition, LauncherPorts } from "../contracts.ts"
import { askComposition } from "./ask.ts"
import { profileComposition } from "./profile.ts"
import { replComposition } from "./repl.ts"
import { serveComposition } from "./serve.ts"
import { webComposition } from "./web.ts"

/** Registro con `ask`, `profile`, `repl`, `serve` y `web`. */
export function defaultModes(): Map<string, Composition<LauncherPorts>> {
  return new Map<string, Composition<LauncherPorts>>([
    [askComposition.name, askComposition],
    [profileComposition.name, profileComposition],
    [replComposition.name, replComposition],
    [serveComposition.name, serveComposition],
    [webComposition.name, webComposition],
  ])
}
