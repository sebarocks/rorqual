/**
 * Modo `web-a2ui`: cliente A2UI en paralelo al modo `web-basic` (D289, D290).
 *
 * Comparte el carrier, la identidad y las rutas de sesión con `web-basic`, pero sirve su propio
 * cliente bajo `/a2ui/` y publica el catálogo en `/a2ui/catalog.json`. La raíz redirige al shell para
 * que el enlace de lanzamiento aterrice en el cliente correcto. El modo `web-basic` no cambia: su
 * fallback, su tabla de assets y su cliente siguen siendo los mismos.
 *
 * Es una composición de primera parte; el artefacto `mount: "mode"` queda fuera porque no puede
 * importar el carrier del arnés y A2UI lo necesita entero.
 */
import type { Component } from "@stroma/core"
import {
  approvalRoutesComponent,
  approvalRulesRoutesComponent,
  assetsUiComponent,
  authExchangeComponent,
  authLaunchComponent,
  carrierComponent,
  cookieIdentityComponent,
  healthComponent,
  isLoopbackHost,
  jsonWireComponent,
  limitsComponent,
  noneIdentityComponent,
  observeComponent,
  ownerAccessComponent,
  providerRoutesComponent,
  sessionRoutesComponent,
  sseComponent,
  trustComponent,
} from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts, Secrets } from "../contracts.ts"
import { a2uiRoutesComponent } from "../a2ui/routes.ts"
import { missingPortError, usageError } from "../errors.ts"
import { profileSurfaceComponents } from "../profile-surface.ts"
import { requireWebDefault } from "../provider-preflight.ts"
import { createToken } from "../token.ts"

const FLAGS: readonly FlagSpec[] = [
  {
    name: "hostname",
    kind: "string",
    description: "Interfaz de escucha",
    default: "127.0.0.1",
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--hostname requires a non-empty interface")
      }
    },
  },
  {
    name: "port",
    kind: "number",
    description: "Puerto de la API y del cliente; 0 pide uno asignado por el sistema",
    default: 8787,
    validate: (value) => {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 65535) {
        throw usageError("--port must be an integer between 0 and 65535")
      }
    },
  },
  {
    name: "token",
    kind: "string",
    description: "Token del operador que lleva la cookie; sin él se genera uno por arranque",
    secret: true,
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--token requires a non-empty value")
      }
    },
  },
  {
    name: "anonymous",
    kind: "boolean",
    description: "Desactiva la autenticación (solo desarrollo)",
    default: false,
  },
  {
    name: "trusted-host",
    kind: "list",
    description:
      "Autoridades aceptadas por el fence además del bind y loopback, separadas por comas",
    default: [],
  },
  {
    name: "no-sse",
    kind: "boolean",
    description: "No monta el stream SSE",
    default: false,
  },
]

export const webA2uiComposition: Composition<LauncherPorts> = {
  name: "web-a2ui",
  description: "Cliente A2UI con catálogo propio, en paralelo al modo web-basic.",
  defaultProfile: "a2ui",
  flags: FLAGS,
  provides: ["http"],
  ports: ["serve", "assets"],
  components: (options) => {
    const components = [
      "wire",
      "trust",
      "identity",
      "exchange",
      "launch",
      "access",
      "limits",
      "observe",
      "http",
      "health",
      "sessions",
      "approvals",
      "rules",
      "profile-extensions",
      "a2ui",
      "ui",
    ]
    if (options.noSse !== true) components.push("sse")
    return components
  },
  validate: (options, secrets) => {
    if (options.anonymous === true && secrets.token !== undefined) {
      throw usageError("--token and --anonymous are mutually exclusive")
    }
    if (options.anonymous === true && !isLoopbackHost(String(options.hostname))) {
      throw usageError("--anonymous requires a loopback --hostname")
    }
  },
  mount: (_ctx, ports, options, secrets, selection, plan, admin) => {
    if (ports.serve === undefined) throw missingPortError("serve", "web-a2ui")
    if (ports.assets === undefined) throw missingPortError("assets", "web-a2ui")
    const hostname = String(options.hostname)
    const port = Number(options.port)
    const anonymous = options.anonymous === true
    const token = anonymous ? "" : authTokenFor(secrets)
    const launchToken = anonymous ? undefined : createToken()
    const assetsPort = ports.assets
    const components: Component[] = [
      jsonWireComponent(),
      trustComponent({ trustedHosts: stringList(options.trustedHost) }),
      anonymous ? noneIdentityComponent() : cookieIdentityComponent({ token }),
      ...(anonymous ? [] : [authExchangeComponent({ token })]),
      ...(launchToken === undefined ? [] : [authLaunchComponent({ token, launchToken })]),
      ownerAccessComponent(),
      limitsComponent(),
      observeComponent(),
      carrierComponent({
        serve: ports.serve,
        hostname,
        port,
        pipeline: ["trust", "identity", "access", "limits", "observe"],
        // Un fallo interno se registra en la salida del lanzador en vez de perderse.
        logger: (line) => ports.output(line),
        onListen: (address) => announce(ports, address, launchToken),
      }),
      healthComponent(),
      sessionRoutesComponent(
        admin === undefined
          ? {}
          : { beforeCreate: (selection) => requireWebDefault(admin, selection.model) },
      ),
      ...(admin === undefined ? [] : [providerRoutesComponent(admin)]),
      approvalRoutesComponent(),
      approvalRulesRoutesComponent(),
      ...profileSurfaceComponents(ports, selection, plan),
      a2uiRoutesComponent(),
      assetsUiComponent({ serve: assetsPort }, { fallback: "/a2ui/" }),
    ]
    if (options.noSse !== true) components.push(sseComponent())
    return components
  },
}

/**
 * Anuncia la dirección del cliente.
 *
 * El enlace de lanzamiento redirige a `/`, y la ruta raíz del modo redirige a `/a2ui/`: el cliente
 * siempre aterriza en su shell, también cuando se abre el enlace de un solo uso.
 */
function announce(
  ports: LauncherPorts,
  address: { readonly hostname: string; readonly port: number },
  launchToken: string | undefined,
): void {
  const origin = `http://${address.hostname}:${address.port}`
  ports.output(`Rorqual web-a2ui on ${origin}/a2ui/`)
  if (launchToken === undefined) {
    ports.output("Autenticación desactivada (--anonymous): abre la URL directamente.")
    return
  }
  ports.output("Abre el cliente con el enlace de lanzamiento (un solo uso):")
  ports.output(`${origin}/auth/launch?t=${launchToken}`)
}

function stringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.map(String).filter((entry) => entry.length > 0)
}

function authTokenFor(secrets: Secrets): string {
  return secrets.token ?? createToken()
}
