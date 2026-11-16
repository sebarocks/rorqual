/**
 * Tools de despliegue de extensiones (M16.2, D157).
 *
 * La extensión es **despliegue de perfil**: `install_extension` escribe el artefacto y su
 * declaración en el perfil, no en la sesión. La tarjeta de aprobación se ata a `(perfil, id@hash)` y
 * lo dice: afecta a todas las sesiones de ese perfil y las vivas no cambian hasta recargarse.
 *
 * Estas tools las monta la composición **Creator** (M16.4), la más privilegiada; la composición
 * ordinaria solo monta `list_extensions` en modo lectura (Q3 del plan). El despliegue no lleva un
 * sandbox detrás: la barrera es la aprobación y, para el artefacto, el lint de portabilidad y el
 * hash de contenido que la aprobación fija (D111, D113).
 *
 * Orden de la instalación (plan §3.3): hash y tarjeta, decisión, escritura del artefacto, índice y
 * aprobación durable, y por último el rastro `extension.deployed` en el log de la sesión. Un fallo
 * de aprobación no escribe nada; un fallo del despliegue se propaga y el índice del perfil no queda
 * a medias, porque `installProfileArtifact` escribe el índice después del módulo.
 */
import type { Component } from "@stroma/core"
import type {
  CapabilityReport,
  ExtensionStoreFactory,
  ToolApproval,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { isProfileName } from "../profiles.ts"
import { capabilityReportFor } from "./extension-build.ts"
import { readExtensionIndex } from "./extension-index.ts"
import {
  manifestToCreateInput,
  readCapabilityReport,
  readExtensionManifest,
} from "./extension-manifest.ts"
import { contentVersion } from "./extension-source.ts"
import { EXTENSION_MAX_PER_PROFILE } from "./extensions.ts"
import { installProfileArtifact, removeProfileArtifact } from "./profile-install.ts"

/** Clase de aprobación del despliegue: la composición la declara y la política puede acotarla. */
export const EXTENSION_INSTALL_KIND = "extension.install"

/** Caracteres del propósito que caben en el resumen de la tarjeta. */
const SUMMARY_MAX = 120

export interface ExtensionDeployToolOptions {
  /** Store del despliegue; la tool resuelve el ámbito con `forProfile`. Obligatorio. */
  readonly store: ExtensionStoreFactory
  /** Tope de artefactos por perfil. Por defecto el del host (16). */
  readonly maxExtensions?: number
  /** Reloj de la aprobación y del rastro. Por defecto `new Date()`. */
  readonly now?: () => Date
}

/**
 * Tool `install_extension`: despliega un artefacto en un perfil con aprobación por hash.
 *
 * Sin perfil en el lanzamiento no hay destino: se rechaza con un mensaje que pide `--profile` (Q6).
 * Instalar en otro perfil pide una segunda confirmación que nombra el perfil destino (Q4): no basta
 * con la tarjeta del artefacto, porque el alcance es más amplio que la sesión.
 */
export function installExtensionTool(options: ExtensionDeployToolOptions): Component {
  const store = requireStore(options.store, "installExtensionTool")
  const maxExtensions = options.maxExtensions ?? EXTENSION_MAX_PER_PROFILE
  const now = options.now ?? (() => new Date())
  return {
    inject: ["tools", "events", "approval"],
    provide: [],
    apply: async function* (ctx, rawConfig) {
      const { sessionId, profile: sessionProfile } = readToolConfig(rawConfig, "install_extension")
      const tool: ToolDefinition = {
        name: "install_extension",
        // Autoriza dos veces —el seam para la tarjeta y el servicio para un perfil ajeno—, y la
        // segunda consulta iría al `approval` del árbol que la montó: no se hereda (M11, D198).
        authority: "service",
        description: INSTALL_DESCRIPTION,
        inputSchema: INSTALL_SCHEMA,
        // La declaración se calcula sobre el input crudo: un manifiesto inválido se rechaza en
        // `execute` con `invalid_input`, no como un fallo del clasificador.
        approval: (input) => describeInstall(input, sessionProfile, now),
        execute: async (input) => {
          const record = requireRecord(input, "install_extension")
          const manifest = readExtensionManifest(record)
          const target = targetProfile(record.profile, sessionProfile)
          const hash = await contentVersion(manifest.entry)
          // Lo que el escaneo observó se suma a lo que el autor declaró: la aprobación guarda el
          // informe que la tarjeta mostró, no una promesa del artefacto (D160).
          const capabilities = capabilityReportFor(manifest.entry, manifest.capabilities)
          const profileStore = storeFactoryFor(store, target)
          await assertRoomFor(profileStore, manifest.id, maxExtensions, target)
          if (target !== sessionProfile) {
            // La tarjeta del artefacto ya la resolvió el seam. Esta segunda confirmación existe
            // porque el alcance cambia: el despliegue afecta a otro perfil, no al de la sesión.
            const decision = await ctx.approval.request({
              sessionId,
              kind: EXTENSION_INSTALL_KIND,
              tool: "install_extension",
              summary:
                `Confirm deploying "${manifest.id}@${hash}" to another profile: "${target}". ` +
                `This session belongs to "${sessionProfile ?? "no profile"}". The deployment ` +
                `affects every session of "${target}".`,
              details: { profile: target, artifact: `${manifest.id}@${hash}`, action: "install" },
              artifact: { id: manifest.id, hash, scope: "profile" },
            })
            if (decision.outcome !== "allowed") {
              throw new HarnessError(
                HarnessErrorCode.PERMISSION_DENIED,
                `Deploying to the profile "${target}" was not confirmed: ${decision.outcome}`,
              )
            }
          }
          const at = now().toISOString()
          const installed = await installProfileArtifact({
            store,
            profile: target,
            input: manifestToCreateInput(manifest),
            capabilities,
            ...(manifest.descriptor === undefined ? {} : { descriptor: manifest.descriptor }),
            now: () => new Date(at),
          })
          await ctx.events.serial("extension.deployed", {
            sessionId,
            action: "install",
            id: installed.id,
            hash,
            profile: target,
            at,
          })
          const activeInSession = target === sessionProfile && installed.mount === "session"
          return {
            id: installed.id,
            hash,
            profile: target,
            scope: installed.scope,
            mount: installed.mount,
            format: manifest.format,
            purpose: installed.purpose,
            capabilities,
            activeInSession,
            note: installed.mount === "profile"
              ? "Installed as a profile-surface extension: it runs once per process in " +
                "serve/web, so it starts on the next launch of those modes. Sessions do not mount it."
              : activeInSession
              ? "Installed in the session's profile. The session reloads when this run finishes, " +
                "so the extension mounts then; other sessions of the profile pick it up on reload."
              : `Installed in "${target}". Other sessions of that profile pick it up on reload.`,
          }
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

/**
 * Tool `remove_extension`: retira un artefacto del perfil.
 *
 * Quitar reduce privilegios, así que no pide la aprobación de instalación (P1/P2): la confirmación
 * es del canal, y el humano sigue viendo el rastro en el log. El artefacto no se borra en el acto
 * (§5.2): la declaración es la que manda y la recolección es deuda (P19).
 */
export function removeExtensionTool(options: ExtensionDeployToolOptions): Component {
  const store = requireStore(options.store, "removeExtensionTool")
  const now = options.now ?? (() => new Date())
  return {
    inject: ["tools", "events"],
    provide: [],
    apply: async function* (ctx, rawConfig) {
      const { sessionId, profile: sessionProfile } = readToolConfig(rawConfig, "remove_extension")
      const tool: ToolDefinition = {
        name: "remove_extension",
        // El almacén de perfiles es compartido y la retirada afecta a todas sus sesiones: no se
        // hereda a un subárbol (M11, D198).
        authority: "service",
        description:
          "Remove an extension from a profile. The declaration takes effect when a session of that profile is reloaded; the module is kept until nothing references it.",
        inputSchema: {
          type: "object",
          properties: {
            id: { type: "string", description: "Extension identifier to remove." },
            profile: {
              type: "string",
              description:
                "Target profile; defaults to the session's profile. Another profile asks for an extra confirmation.",
            },
          },
          required: ["id"],
          additionalProperties: false,
        },
        execute: async (input) => {
          const record = requireRecord(input, "remove_extension")
          const id = record.id
          if (typeof id !== "string" || !/^[a-z][a-z0-9_-]{0,63}$/.test(id)) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              "id must match ^[a-z][a-z0-9_-]{0,63}$",
            )
          }
          const target = targetProfile(record.profile, sessionProfile)
          const at = now().toISOString()
          const removed = await removeProfileArtifact({
            store,
            profile: target,
            id,
            now: () => new Date(at),
          })
          await ctx.events.serial("extension.deployed", {
            sessionId,
            action: "remove",
            id: removed.id,
            profile: target,
            at,
          })
          return {
            id: removed.id,
            profile: target,
            scope: removed.scope,
            activeInSession: target === sessionProfile,
            note: target === sessionProfile
              ? "Removed from the session's profile. Reload the session to unmount it."
              : `Removed from "${target}". Other sessions of that profile drop it on reload.`,
          }
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

/**
 * Tool `list_extensions`: vista de lo que el perfil declara y la sesión montó.
 *
 * Es de solo lectura y no pide aprobación: informa sin cambiar nada. La monta también la composición
 * ordinaria (Q3), porque consultar no concede privilegios.
 */
export function listExtensionsTool(): Component {
  return {
    inject: ["tools", "extensions"],
    provide: [],
    apply: async function* (ctx, rawConfig) {
      const { profile } = readToolConfig(rawConfig, "list_extensions")
      const tool: ToolDefinition = {
        name: "list_extensions",
        // Lee el almacén de perfiles del árbol que la montó, no el del hijo (M11).
        authority: "service",
        description:
          "List the extensions of the session's profile with their scope, state, published tools, unresolved dependencies and errors.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        execute: () => ({
          profile: profile ?? null,
          extensions: ctx.extensions.list(),
        }),
      }
      yield ctx.tools.register(tool)
    },
  }
}

const INSTALL_DESCRIPTION =
  "Install an extension in a profile. The manifest is inert data: id, purpose, format, scope, " +
  "mount, entry (the module text), provides/consumes, effects, deps and capabilities. Every hash " +
  "is approved with its own card, the deployment affects every session of the profile, and the " +
  'current session only mounts it after a reload. mount "profile" runs once per process on the ' +
  'surface (serve/web); mount "session" runs once per conversation. Requires a session started ' +
  "with --profile."

const INSTALL_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "Lowercase identifier: ^[a-z][a-z0-9_-]{0,63}$." },
    purpose: { type: "string", description: "What the extension is for (at most 200 chars)." },
    format: {
      type: "string",
      enum: ["source", "bundle"],
      description: "source: one hand-written module. bundle: built output; requires builtWith.",
    },
    scope: { type: "string", enum: ["profile"], description: "Only profile is supported." },
    mount: {
      type: "string",
      enum: ["session", "profile"],
      description:
        "Where the fiber runs: session (default) once per conversation; profile once per process on the HTTP surface (serve/web).",
    },
    entry: {
      type: "string",
      description:
        "The JavaScript module text (mod.js), or the final bundle when format is bundle.",
    },
    provides: { type: "array", items: { type: "string" }, description: "Services it publishes." },
    consumes: { type: "array", items: { type: "string" }, description: "Services it injects." },
    effects: {
      type: "array",
      items: { type: "string" },
      description: "Observable effects, for the approval card.",
    },
    deps: {
      type: "array",
      items: { type: "string" },
      description: "Authoring dependencies; the runtime does not resolve them.",
    },
    capabilities: {
      type: "object",
      description:
        "Declared capability report; omit it and every capability stays unverified instead of pretending none was seen.",
    },
    version: { type: "string", description: "Author's version label; the identity is the hash." },
    builtWith: { type: "string", description: "Builder and version; required for bundles." },
    profile: {
      type: "string",
      description:
        "Target profile; defaults to the session's. Another profile asks for an extra confirmation.",
    },
  },
  required: ["id", "purpose", "format", "scope", "entry"],
  additionalProperties: false,
} as const

/**
 * Declaración de la tarjeta de instalación.
 *
 * Se calcula sobre el input crudo a propósito: el clasificador no valida —un manifiesto inválido se
 * rechaza en `execute` con `invalid_input`—, pero sí calcula el hash que se va a aprobar, para que
 * la tarjeta fije `id@hash` exacto y no una versión que después cambie.
 */
async function describeInstall(
  input: unknown,
  sessionProfile: string | undefined,
  now: () => Date,
): Promise<ToolApproval> {
  const record = isRecord(input) ? input : {}
  const id = typeof record.id === "string" ? record.id : "(invalid)"
  const purpose = typeof record.purpose === "string" ? record.purpose : "(no purpose)"
  const entry = typeof record.entry === "string" ? record.entry : ""
  const hash = await contentVersion(entry)
  const target = typeof record.profile === "string" ? record.profile : sessionProfile
  const profileName = target ?? "(none)"
  const declared = declaredCapabilities(record.capabilities)
  const capabilities = capabilityReportFor(entry, declared)
  return {
    kind: EXTENSION_INSTALL_KIND,
    summary: target === undefined
      ? `Install extension "${id}": ${truncate(purpose, SUMMARY_MAX)} (this session has no profile)`
      : `Install extension "${id}" in profile "${profileName}": ${truncate(purpose, SUMMARY_MAX)}`,
    details: {
      action: "install",
      profile: profileName,
      artifact: `${id}@${hash}`,
      format: typeof record.format === "string" ? record.format : "(invalid)",
      scope: "profile",
      mount: typeof record.mount === "string" ? record.mount : "session",
      provides: stringList(record.provides),
      consumes: stringList(record.consumes),
      deps: stringList(record.deps),
      effects: stringList(record.effects),
      capabilities,
      provenance: describeProvenance(record),
      at: now().toISOString(),
      effect:
        "Affects every session of this profile; live sessions do not change until they are reloaded.",
    },
    ...(id === "(invalid)" ? {} : { artifact: { id, hash, scope: "profile" as const } }),
  }
}

/** Informe declarado en la tarjeta: una forma inválida no se muestra como si fuera un informe. */
function declaredCapabilities(value: unknown): CapabilityReport | undefined {
  if (value === undefined) return undefined
  try {
    return readCapabilityReport(value)
  } catch {
    return undefined
  }
}

/**
 * Procedencia que muestra la tarjeta: escrita a mano o construida, con su builder y sus fuentes.
 *
 * Es la lectura del input crudo, no del manifiesto validado: la tarjeta se dibuja antes de decidir y
 * no puede fallar por un campo que `execute` rechazará con su motivo.
 */
function describeProvenance(record: Record<string, unknown>): Record<string, unknown> {
  const declared = isRecord(record.provenance) ? record.provenance : undefined
  const kind = declared?.kind ?? (record.format === "bundle" ? "built" : "authored")
  return {
    kind,
    ...(typeof record.builtWith === "string" ? { builtWith: record.builtWith } : {}),
    ...(typeof record.sourceHash === "string" ? { sourceHash: record.sourceHash } : {}),
    ...(Array.isArray(declared?.inputs)
      ? { inputs: declared.inputs.filter((item): item is string => typeof item === "string") }
      : {}),
  }
}

/** Store del perfil destino; un nombre imposible falla cerrado en vez de construir una ruta. */
function storeFactoryFor(store: ExtensionStoreFactory, profile: string) {
  if (!isProfileName(profile)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `Invalid profile name: ${JSON.stringify(profile)}`,
    )
  }
  return store.forProfile(profile)
}

/**
 * Comprueba que el perfil admite un artefacto más.
 *
 * El tope es el mismo que aplica el montaje: instalar el que el host no va a montar sería un
 * despliegue que el humano aprueba y que no se ejecuta. Reinstalar un id ya declarado es una
 * versión nueva y no suma.
 */
async function assertRoomFor(
  store: ReturnType<ExtensionStoreFactory["forProfile"]>,
  id: string,
  maxExtensions: number,
  profile: string,
): Promise<void> {
  const index = await store.readIndex()
  const declared = index === undefined ? [] : readExtensionIndex(index).entries
  if (declared.some((entry) => entry.id === id)) return
  if (declared.length >= maxExtensions) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `The profile "${profile}" already declares ${declared.length} extensions; ` +
        `the limit is ${maxExtensions}`,
    )
  }
}

/**
 * Perfil destino: el de la sesión por defecto, o el que declare la llamada.
 *
 * Sin perfil de sesión no hay destino natural; se pide uno explícito en vez de inventar un perfil
 * por defecto (Q6).
 */
function targetProfile(value: unknown, sessionProfile: string | undefined): string {
  if (value !== undefined) {
    if (!isProfileName(value)) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `Invalid profile name: ${JSON.stringify(value)}`,
      )
    }
    return value
  }
  if (sessionProfile === undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "This session has no profile to deploy into: start it with --profile <name>, or name the " +
        "target profile explicitly",
    )
  }
  return sessionProfile
}

/** Normaliza el input de `apply`: la sesión y su perfil (S1). */
function readToolConfig(
  config: unknown,
  tool: string,
): { readonly sessionId: string; readonly profile?: string } {
  if (!isRecord(config) || typeof config.id !== "string" || config.id.length === 0) {
    throw new TypeError(`${tool} requires a session config with an id`)
  }
  if (
    config.profile !== undefined &&
    (typeof config.profile !== "string" || config.profile.length === 0)
  ) {
    throw new TypeError(`${tool} requires config.profile to be a non-empty string`)
  }
  return {
    sessionId: config.id,
    ...(config.profile === undefined ? {} : { profile: config.profile }),
  }
}

function requireStore(
  store: ExtensionStoreFactory | undefined,
  tool: string,
): ExtensionStoreFactory {
  if (store === undefined) throw new TypeError(`${tool} requires an extension store factory`)
  return store
}

function requireRecord(input: unknown, tool: string): Record<string, unknown> {
  if (!isRecord(input)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `${tool} requires an object input`,
    )
  }
  return input
}

function stringList(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []
}

function truncate(value: string, max: number): string {
  const trimmed = value.trim()
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
