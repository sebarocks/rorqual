/**
 * Modo `repl`: sesión interactiva por entrada estándar.
 *
 * Monta `cliComponent` con los puertos `stdin` y `output` del host y expone `start`, que ejecuta el
 * bucle de la CLI. El driver decide cuándo arrancarlo y cuándo cerrar.
 */
import { cliComponent } from "@rorqual/harness"
import type { Composition, LauncherPorts } from "../contracts.ts"
import { missingPortError } from "../errors.ts"

export const replComposition: Composition<LauncherPorts> = {
  name: "repl",
  description: "Sesión interactiva por entrada estándar.",
  flags: [],
  components: () => ["cli"],
  mount: (_ctx, ports) => {
    if (ports.stdin === undefined) throw missingPortError("stdin", "repl")
    return [cliComponent({ stdin: ports.stdin, output: ports.output })]
  },
  start: (ctx) => ctx.cli.run(),
}
