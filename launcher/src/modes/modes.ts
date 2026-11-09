/** Modos por defecto del lanzador; un arnés puede extender el registro. */
import type { Composition, LauncherPorts } from "../contracts.ts"
import { askComposition } from "./ask.ts"
import { replComposition } from "./repl.ts"
import { serveComposition } from "./serve.ts"

/** Registro con `ask`, `repl` y `serve`. */
export function defaultModes(): Map<string, Composition<LauncherPorts>> {
  return new Map<string, Composition<LauncherPorts>>([
    [askComposition.name, askComposition],
    [replComposition.name, replComposition],
    [serveComposition.name, serveComposition],
  ])
}
