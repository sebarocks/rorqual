/**
 * Modo `repl`: sesión interactiva por entrada estándar.
 *
 * Monta `coreCommandsComponent` y `cliComponent` con los puertos `stdin`, `output` y `terminal` del
 * host y expone `start`, que ejecuta el bucle de la CLI. El registro `commands` lo provee el árbol
 * raíz del lanzador; aquí solo se añaden los built-ins, porque no son de `serve`. El driver decide
 * cuándo arrancar el bucle y cuándo cerrar.
 */
import { cliComponent, coreCommandsComponent } from "@rorqual/harness"
import type { Composition, LauncherPorts } from "../contracts.ts"
import { missingPortError } from "../errors.ts"

export const replComposition: Composition<LauncherPorts> = {
  name: "repl",
  description: "Sesión interactiva por entrada estándar.",
  // El REPL es el agente de trabajo: sin `--profile`, arranca con la composición `dev` para tener
  // `fs` y `run_command` con aprobación por llamada. `--profile minimal` deja el contexto solo.
  defaultProfile: "dev",
  flags: [],
  components: () => ["core-commands", "cli"],
  ports: ["stdin"],
  mount: (_ctx, ports) => {
    if (ports.stdin === undefined) throw missingPortError("stdin", "repl")
    // Los built-ins son de la CLI, no del árbol raíz: `serve` no los monta.
    return [
      coreCommandsComponent(),
      cliComponent({
        stdin: ports.stdin,
        output: ports.output,
        ...(ports.write === undefined ? {} : { write: ports.write }),
        // Opcional: la CLI pinta color solo si el terminal es interactivo; sin él, texto plano.
        ...(ports.terminal === undefined ? {} : { terminal: ports.terminal }),
      }),
    ]
  },
  start: (ctx) => ctx.cli.run(),
}
