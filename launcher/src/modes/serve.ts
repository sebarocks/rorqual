/**
 * Modo `serve`: API HTTP y stream SSE sobre el harness (modo-serve.md, §6, §8; D179).
 *
 * Composición como valor: wire, fence, CORS, identidad `bearer`, acceso, cuota,
 * observación, carrier, health, superficies de sesión y SSE. `serve` no monta
 * cliente: para eso está la composición `web` (mismo origen, cookie).
 *
 * `httpComponent` fallaba cerrado sin token: si el operador no pasa `--token` ni
 * `--anonymous`, el modo genera 32 bytes hex, los imprime y los usa como credencial
 * Bearer. `--anonymous` monta `identity.none` y exige bind loopback.
 */
import type { Component } from "@rorqual/stroma"
import {
  approvalRoutesComponent,
  approvalRulesRoutesComponent,
  bearerIdentityComponent,
  carrierComponent,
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
import { profileSurfaceComponents } from "../profile-surface.ts"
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
    description: "Puerto de la API; 0 pide uno asignado por el sistema",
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
    description: "Credencial Bearer de los clientes",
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

export const serveComposition: Composition<LauncherPorts> = {
  name: "serve",
  description: "API HTTP y stream SSE sobre el harness.",
  flags: FLAGS,
  // El carrier publica `http`; el plan del perfil lo cuenta como disponible del ámbito `profile`
  // para que una superficie que lo inyecta se resuelva (A2.2).
  provides: ["http"],
  ports: ["serve"],
  components: (options) => {
    const components = [
      "wire",
      "trust",
      "cors",
      "identity",
      "access",
      "limits",
      "observe",
      "http",
      "health",
      "sessions",
      "approvals",
      "rules",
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
  mount: (_ctx, ports, options, secrets, selection, plan) => {
    if (ports.serve === undefined) throw missingPortError("serve", "serve")
    const hostname = String(options.hostname)
    const port = Number(options.port)
    const anonymous = options.anonymous === true
    const components: Component[] = [
      jsonWireComponent(),
      trustComponent({ trustedHosts: stringList(options.trustedHost) }),
      anonymous
        ? noneIdentityComponent()
        : bearerIdentityComponent({ token: authTokenFor(ports, secrets) }),
      corsComponent({ origins: stringList(options.origins) }),
      ownerAccessComponent(),
      limitsComponent(),
      observeComponent(),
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
      // Artefactos `mount: "profile"` del perfil seleccionado: una vez por proceso y sobre el
      // carrier ya montado, que es lo que les da la superficie (M19, D182).
      ...profileSurfaceComponents(ports, selection, plan),
    ]
    if (options.noSse !== true) components.push(sseComponent())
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
  ports.output("Úsalo como Bearer en el cliente; --anonymous desactiva la autenticación.")
  return token
}
