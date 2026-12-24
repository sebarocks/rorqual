/**
 * Modos web de primera parte (`web-basic` y `web-a2ui`) sobre una factoría compartida (D317).
 *
 * Ambos comparten el mismo carrier HTTP de mismo origen: wire JSON, fence de hosts, identidad por
 * cookie `HttpOnly` con enlace de lanzamiento de un solo uso (o `identity.none` con `--anonymous`),
 * acceso de dueño, límites, observación, health, rutas de sesiones/proveedores/aprobaciones,
 * superficies `mount: "profile"`, SSE opcional y fallback de assets.
 *
 * Los paquetes `@rorqual/web-basic` y `@rorqual/web-a2ui` son puros de datos (`assets`, `version`)
 * y no importan el lanzador ni el harness; el arnés CLI compone sus tablas en el puerto `assets`.
 */
import type { Component } from "../app.ts"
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
  webSearchRoutesComponent,
} from "@rorqual/harness"
import { a2uiRoutesComponent } from "../a2ui/routes.ts"
import type { Composition, FlagSpec, LauncherPorts, Secrets } from "../contracts.ts"
import { missingPortError, usageError } from "../errors.ts"
import { profileSurfaceComponents } from "../profile-surface.ts"
import { requireWebDefault } from "../provider-preflight.ts"
import { createToken } from "../token.ts"

/** Flags compartidos por las composiciones web de mismo origen. */
const WEB_FLAGS: readonly FlagSpec[] = [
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

/** Configuración de un modo web sobre el carrier compartido. */
export interface WebCompositionSpec {
  readonly name: string
  readonly description: string
  readonly defaultProfile: string
  /** Ruta pública que imprime al arrancar (por ejemplo `/` o `/a2ui/`). */
  readonly entryPath: string
  /** Fallback SPA del cliente; omitido para `/`. */
  readonly fallback?: string
  /** Si el carrier debe enviar fallos internos a `ports.output`. */
  readonly logInternalErrors?: boolean
  /** Nombres de componentes adicionales antes de `ui` (para `--show`). */
  readonly beforeUiComponentNames?: readonly string[]
  /** Nombres de componentes adicionales después de `ui` (para `--show`). */
  readonly afterUiComponentNames?: readonly string[]
  /** Componentes adicionales que se montan justo antes del fallback de assets. */
  readonly extraComponents?: () => readonly Component[]
}

/** Construye una composición de modo web reutilizando el cableado HTTP de mismo origen. */
export function createWebComposition(spec: WebCompositionSpec): Composition<LauncherPorts> {
  return {
    name: spec.name,
    description: spec.description,
    defaultProfile: spec.defaultProfile,
    flags: WEB_FLAGS,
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
        ...(spec.beforeUiComponentNames ?? []),
        "ui",
        ...(spec.afterUiComponentNames ?? []),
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
    mount: (
      _ctx,
      ports,
      options,
      secrets,
      selection,
      plan,
      admin,
      _preflightError,
      searchAdmin,
    ) => {
      if (ports.serve === undefined) throw missingPortError("serve", spec.name)
      if (ports.assets === undefined) throw missingPortError("assets", spec.name)
      const hostname = String(options.hostname)
      const port = Number(options.port)
      const anonymous = options.anonymous === true
      const token = anonymous ? "" : authTokenFor(secrets)
      // El token de lanzamiento vive en memoria del proceso: reiniciar emite uno nuevo y deja
      // muerto el enlace anterior. Es la única entrada del navegador cuando no se pasa `--token`.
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
          ...(spec.logInternalErrors === true ? { logger: (line) => ports.output(line) } : {}),
          onListen: (address) => announce(spec, ports, address, launchToken),
        }),
        healthComponent(),
        sessionRoutesComponent(
          admin === undefined
            ? {}
            : { beforeCreate: (next) => requireWebDefault(admin, next.model) },
        ),
        ...(admin === undefined ? [] : [providerRoutesComponent(admin)]),
        ...(searchAdmin === undefined ? [] : [webSearchRoutesComponent(searchAdmin)]),
        approvalRoutesComponent(),
        approvalRulesRoutesComponent(),
        // Artefactos `mount: "profile"` del perfil seleccionado, sobre el carrier ya montado
        // (M19, D182). El asiento fallback queda después: una ruta del artefacto gana al shell.
        ...profileSurfaceComponents(ports, selection, plan),
        ...(spec.extraComponents === undefined ? [] : spec.extraComponents()),
        assetsUiComponent(
          { serve: assetsPort },
          spec.fallback === undefined ? undefined : { fallback: spec.fallback },
        ),
      ]
      if (options.noSse !== true) components.push(sseComponent())
      return components
    },
  }
}

/**
 * Modo `web-basic`: API HTTP, stream SSE y cliente básico en el mismo origen (M19, D179, D317).
 */
export const webBasicComposition: Composition<LauncherPorts> = createWebComposition({
  name: "web-basic",
  description: "API HTTP, stream SSE y cliente básico en el mismo origen.",
  // El cliente básico trabaja sobre el workspace: sin perfil explícito se aplica `dev` para que
  // las sesiones nazcan con `fs`, `run_command` y `http_fetch`. `--profile minimal` recupera el
  // árbol sin herramientas.
  defaultProfile: "dev",
  entryPath: "/",
  afterUiComponentNames: ["profile-extensions"],
})

/**
 * Modo `web-a2ui`: cliente A2UI con catálogo propio, en paralelo a `web-basic` (D289, D290, D317).
 */
export const webA2uiComposition: Composition<LauncherPorts> = createWebComposition({
  name: "web-a2ui",
  description: "Cliente A2UI con catálogo propio, en paralelo al modo web-basic.",
  defaultProfile: "a2ui",
  entryPath: "/a2ui/",
  fallback: "/a2ui/",
  logInternalErrors: true,
  beforeUiComponentNames: ["profile-extensions", "a2ui"],
  extraComponents: () => [a2uiRoutesComponent()],
})

/**
 * Anuncia la dirección y, si hay autenticación, el enlace de lanzamiento.
 *
 * Se imprime en `onListen` y no al montar porque con `--port 0` el puerto real lo asigna el sistema.
 */
function announce(
  spec: WebCompositionSpec,
  ports: LauncherPorts,
  address: { readonly hostname: string; readonly port: number },
  launchToken: string | undefined,
): void {
  const origin = `http://${address.hostname}:${address.port}`
  ports.output(`Rorqual ${spec.name} on ${origin}${spec.entryPath}`)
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

/**
 * Token del operador: el declarado con `--token` o uno nuevo por arranque.
 *
 * No se imprime: con `web` la entrada es el enlace de lanzamiento, y el token en la salida del
 * proceso es una credencial que no hace falta mostrar. Un cliente de script puede pasar `--token`.
 */
function authTokenFor(secrets: Secrets): string {
  return secrets.token ?? createToken()
}
