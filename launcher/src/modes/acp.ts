/**
 * Modo `acp`: Rorqual como agente de un editor (M21).
 *
 * Un editor —Zed y cualquier cliente ACP— arranca este proceso y habla JSON-RPC por `stdin`/`stdout`.
 * El modo no monta árbol de sesión ni conoce el host: aporta los puertos del canal y el workspace, y
 * monta el componente `acp.server`, que es donde vive el protocolo. Su `start` es el bucle de la
 * conexión: termina cuando la entrada se cierra, que es el cierre limpio que espera un editor.
 *
 * `stdout` es exclusivamente protocolo. El modo reclama `diagnostics` y deja `output` para frames; un
 * host sin `diagnostics` no pierde capacidad, solo avisos, porque un aviso en `output` rompería al
 * cliente.
 */
import { acpServerComponent } from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts } from "../contracts.ts"
import { missingPortError } from "../errors.ts"

const FLAGS: readonly FlagSpec[] = [
  {
    name: "client-mcp",
    kind: "boolean",
    description: "Monta los servidores MCP que el editor asocie a cada sesión",
    default: false,
  },
]

/**
 * Modo `acp`: Rorqual como agente de un editor (M21).
 *
 * `--client-mcp` decide si los servidores MCP que el editor manda en `session/new` se montan por
 * sesión (M23). Sin el flag se ignoran con aviso: montar uno ejecuta un proceso con el entorno que
 * el cliente elija, y eso lo autoriza el despliegue.
 */
export const acpComposition: Composition<LauncherPorts> = {
  name: "acp",
  description: "Agente ACP v1 por stdin/stdout para un editor.",
  // El editor espera un agente que edite archivos: sin `--profile` se aplica `dev`. Un despliegue
  // que quiera solo lectura pasa `--profile minimal` o su propio perfil.
  defaultProfile: "dev",
  flags: FLAGS,
  components: () => ["acp-server"],
  ports: ["stdin"],
  mount: (_ctx, ports, options, _secrets, _selection, _plan, _admin, preflightError) => {
    if (ports.stdin === undefined) throw missingPortError("stdin", "acp")
    return [
      acpServerComponent({
        stdin: ports.stdin,
        output: ports.output,
        ...(preflightError === undefined ? {} : { preflightError }),
        // Sin canal de diagnóstico el modo sigue funcionando y no avisa: es preferible perder un
        // aviso a escribirlo en el flujo del protocolo.
        ...(ports.diagnostics === undefined ? {} : { diagnostics: ports.diagnostics }),
        workspace: ports.workspace,
        pathStyle: ports.pathStyle,
        ...(ports.pathPort === undefined ? {} : { pathPort: ports.pathPort }),
        clientMcp: options.clientMcp === true,
      }),
    ]
  },
  start: (ctx) => ctx.acp.run(),
}
