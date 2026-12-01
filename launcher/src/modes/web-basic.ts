/**
 * Modo `web-basic`: API HTTP, stream SSE y cliente básico en el mismo origen (modo-serve.md,
 * §6, §8; D179, M19, D290).
 *
 * Composición hermana de `serve`: wire, fence, identidad `cookie`, acceso, cuota, observación,
 * carrier, health, superficies, SSE y el fallback con los assets. El cliente vive en `web/basic/` y
 * se sirve en `/`. No monta CORS: el cliente y la API comparten origen, así que no hay preflight ni
 * allowlist que mantener.
 *
 * La credencial no se pide en la página: el proceso imprime un enlace de lanzamiento de un solo uso
 * (`GET /auth/launch?t=…`) que deja la cookie `HttpOnly` y redirige al cliente. `--anonymous` monta
 * `identity.none` y no emite enlace. Sin `--ui`: el cliente vive en el mismo carrier.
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

export const webBasicComposition: Composition<LauncherPorts> = {
  name: "web-basic",
  description: "API HTTP, stream SSE y cliente básico en el mismo origen.",
  // El cliente básico trabaja sobre el workspace: sin perfil explícito se aplica `dev` para que las
  // sesiones nazcan con `fs`, `run_command` y `http_fetch`. `--profile minimal` recupera el árbol
  // sin herramientas.
  defaultProfile: "dev",
  flags: FLAGS,
  // El carrier publica `http`; el plan del perfil lo cuenta como disponible del ámbito `profile`
  // para que una superficie que lo inyecta se resuelva (A2.2).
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
      "ui",
      "profile-extensions",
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
    if (ports.serve === undefined) throw missingPortError("serve", "web-basic")
    if (ports.assets === undefined) throw missingPortError("assets", "web-basic")
    const hostname = String(options.hostname)
    const port = Number(options.port)
    const anonymous = options.anonymous === true
    const token = anonymous ? "" : authTokenFor(secrets)
    // El token de lanzamiento vive en memoria del proceso: reiniciar emite uno nuevo y deja muerto
    // el enlace anterior. Es la única entrada del navegador cuando no se pasa `--token`.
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
      // El carrier necesita el pipeline ya resuelto; los interceptores van antes. Sin `cors`: el
      // cliente es de mismo origen y un preflight no tendría a quién autorizar.
      carrierComponent({
        serve: ports.serve,
        hostname,
        port,
        pipeline: ["trust", "identity", "access", "limits", "observe"],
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
      // Artefactos `mount: "profile"` del perfil seleccionado, sobre el carrier ya montado
      // (M19, D182). El asiento fallback queda después: una ruta del artefacto gana al shell.
      ...profileSurfaceComponents(ports, selection, plan),
      assetsUiComponent({ serve: assetsPort }),
    ]
    if (options.noSse !== true) components.push(sseComponent())
    return components
  },
}

/**
 * Anuncia la dirección y, si hay autenticación, el enlace de lanzamiento.
 *
 * Se imprime en `onListen` y no al montar porque con `--port 0` el puerto real lo asigna el sistema.
 */
function announce(
  ports: LauncherPorts,
  address: { readonly hostname: string; readonly port: number },
  launchToken: string | undefined,
): void {
  const origin = `http://${address.hostname}:${address.port}`
  ports.output(`Rorqual web-basic on ${origin}/`)
  if (launchToken === undefined) {
    ports.output("Autenticación desactivada (--anonymous): abre la URL directamente.")
    return
  }
  ports.output(`Abre el cliente con el enlace de lanzamiento (un solo uso):`)
  ports.output(`${origin}/auth/launch?t=${launchToken}`)
}

function stringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.map(String).filter((entry) => entry.length > 0)
}

/**
 * Token del operador: el declarado con `--token` o uno nuevo por arranque.
 *
 * No se imprime: con `web` la entrada es el enlace de lanzamiento, y el token en la salida del
 * proceso es una credencial que no hace falta mostrar. Un cliente de script puede pasar `--token`.
 */
function authTokenFor(secrets: Secrets): string {
  return secrets.token ?? createToken()
}
