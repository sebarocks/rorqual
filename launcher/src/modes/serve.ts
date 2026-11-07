/**
 * Modo `serve`: API HTTP y stream SSE sobre el harness.
 *
 * `httpComponent` falla cerrado sin token: si el operador no pasa `--token` ni `--anonymous`, el
 * modo genera 32 bytes hex, los imprime y los usa como credencial. `--ui` añade el servidor de
 * assets del host en otro puerto (M15.3).
 */
import type { Component } from "@stroma/core"
import { httpComponent, sseComponent } from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts, Secrets } from "../contracts.ts"
import { missingPortError, usageError } from "../errors.ts"
import { assetsComponent } from "./assets.ts"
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
  {
    name: "ui",
    kind: "boolean",
    description: "Sirve el cliente web en otro puerto",
    default: false,
  },
  {
    name: "ui-port",
    kind: "number",
    description: "Puerto del cliente web cuando se usa --ui; 0 pide uno asignado por el sistema",
    default: 8788,
    validate: (value) => {
      if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 65535) {
        throw usageError("--ui-port must be an integer between 0 and 65535")
      }
    },
  },
]

export const serveComposition: Composition<LauncherPorts> = {
  name: "serve",
  description: "API HTTP y stream SSE sobre el harness.",
  flags: FLAGS,
  components: (options) => {
    const components = ["http"]
    if (options.noSse !== true) components.push("sse")
    if (options.ui === true) components.push("assets")
    return components
  },
  validate: (options, secrets) => {
    if (options.anonymous === true && secrets.token !== undefined) {
      throw usageError("--token and --anonymous are mutually exclusive")
    }
  },
  mount: (_ctx, ports, options, secrets) => {
    if (ports.serve === undefined) throw missingPortError("serve", "serve")
    const hostname = String(options.hostname)
    const port = Number(options.port)
    const anonymous = options.anonymous === true
    const components: Component[] = [
      httpComponent({
        serve: ports.serve,
        hostname,
        port,
        allowedOrigins: origins(options.origins),
        onListen: (address) =>
          ports.output(`Rorqual HTTP on http://${address.hostname}:${address.port}`),
        ...(anonymous ? { allowAnonymous: true } : { authToken: authTokenFor(ports, secrets) }),
      }),
    ]
    if (options.noSse !== true) components.push(sseComponent())
    if (options.ui === true) {
      components.push(assetsComponent(ports, hostname, Number(options.uiPort)))
    }
    return components
  },
}

function origins(value: unknown): readonly string[] {
  if (!Array.isArray(value)) return []
  return value.map(String).filter((origin) => origin.length > 0)
}

function authTokenFor(ports: LauncherPorts, secrets: Secrets): string {
  const provided = secrets.token
  if (provided !== undefined) return provided
  const token = createToken()
  ports.output(`Rorqual HTTP token: ${token}`)
  ports.output("Úsalo como Bearer en el cliente; --anonymous desactiva la autenticación.")
  return token
}
