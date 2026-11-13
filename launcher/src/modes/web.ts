/**
 * Modo `web`: API HTTP, stream SSE y cliente web en el mismo origen (modo-serve.md,
 * §6, §8; D179).
 *
 * Composición hermana de `serve`: wire, fence, CORS, identidad `cookie`, acceso, cuota,
 * observación, carrier, health, superficies, SSE y el fallback con los assets. El token
 * se canjea por cookie en `POST /auth/exchange`; `--anonymous` monta `identity.none`
 * sin canje. Sin `--ui`: el cliente vive en el mismo carrier.
 */
import type { Component } from "@stroma/core"
import {
  approvalRoutesComponent,
  approvalRulesRoutesComponent,
  assetsUiComponent,
  authExchangeComponent,
  carrierComponent,
  cookieIdentityComponent,
  corsComponent,
  healthComponent,
  isLoopbackHost,
  jsonWireComponent,
  limitsComponent,
  noneIdentityComponent,
  observeComponent,
  ownerAccessComponent,
  sessionRoutesComponent,
  sseComponent,
  trustComponent,
} from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts, Secrets } from "../contracts.ts"
import { missingPortError, usageError } from "../errors.ts"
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
    description: "Token del operador que se canjea por la cookie de sesión",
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
    name: "origins",
    kind: "list",
    description: "Orígenes autorizados para CORS, separados por comas",
    default: [],
  },
  {
    name: "no-sse",
    kind: "boolean",
    description: "No monta el stream SSE",
    default: false,
  },
]

export const webComposition: Composition<LauncherPorts> = {
  name: "web",
  description: "API HTTP, stream SSE y cliente web en el mismo origen.",
  flags: FLAGS,
  components: (options) => {
    const components = [
      "wire",
      "trust",
      "cors",
      "identity",
      "exchange",
      "access",
      "limits",
      "observe",
      "http",
      "health",
      "sessions",
      "approvals",
      "rules",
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
  mount: (ctx, ports, options, secrets) => {
    if (ports.serve === undefined) throw missingPortError("serve", "web")
    if (ports.assets === undefined) throw missingPortError("assets", "web")
    const hostname = String(options.hostname)
    const port = Number(options.port)
    const anonymous = options.anonymous === true
    const token = anonymous ? "" : authTokenFor(ports, secrets)
    const assetsPort = ports.assets
    const components: Component[] = [
      jsonWireComponent(),
      trustComponent({ trustedHosts: stringList(options.trustedHost) }),
      corsComponent({ origins: stringList(options.origins) }),
      anonymous ? noneIdentityComponent() : cookieIdentityComponent({ token }),
      ...(anonymous ? [] : [authExchangeComponent({ token })]),
      ownerAccessComponent(),
      limitsComponent(),
      observeComponent(),
      // El carrier necesita el pipeline ya resuelto; los interceptores van antes.
      carrierComponent({
        serve: ports.serve,
        hostname,
        port,
        pipeline: ["trust", "cors", "identity", "access", "limits", "observe"],
        onListen: (address) =>
          ports.output(`Rorqual HTTP on http://${address.hostname}:${address.port}`),
      }),
      healthComponent(),
      sessionRoutesComponent(),
      approvalRoutesComponent(),
      approvalRulesRoutesComponent(),
      assetsUiComponent({ serve: assetsPort }),
    ]
    if (options.noSse !== true) components.push(sseComponent())
    void ctx
    return components
  },
}

function stringList(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.map(String).filter((entry) => entry.length > 0)
}

function authTokenFor(ports: LauncherPorts, secrets: Secrets): string {
  const provided = secrets.token
  if (provided !== undefined) return provided
  const token = createToken()
  ports.output(`Rorqual HTTP token: ${token}`)
  ports.output("Canjéalo en POST /auth/exchange para obtener la cookie de sesión.")
  return token
}
