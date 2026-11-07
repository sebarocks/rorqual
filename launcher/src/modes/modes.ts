/** Modos por defecto del lanzador; un arnés puede extender el registro. */
import type { Composition, LauncherPorts } from "../contracts.ts"
import { replComposition } from "./repl.ts"
import { serveComposition } from "./serve.ts"

/** Registro con `repl` y `serve`. */
export function defaultModes(): Map<string, Composition<LauncherPorts>> {
  return new Map<string, Composition<LauncherPorts>>([
    [replComposition.name, replComposition],
    [serveComposition.name, serveComposition],
  ])
}
