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
import type { Component } from "../contracts.ts"
import type {
  CapabilityReport,
  ExtensionManifest,
  ExtensionMount,
  ExtensionStoreFactory,
  ToolApproval,
  ToolDefinition,
} from "../contracts.ts"
import { canonicalJson } from "./approval-audit.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { isProfileName } from "../profiles.ts"
import { artifactEntry, artifactTreeHash } from "./artifact-tree.ts"
import { AUTHORING_BUILD_CACHE_KEY, type AuthoringBuildCache } from "./extension-build-cache.ts"
import { readExtensionIndex } from "./extension-index.ts"
import {
  manifestToCreateInput,
  manifestTree,
  readCapabilityReport,
  readExtensionManifest,
  unverifiedReport,
} from "./extension-manifest.ts"
import { contentVersion } from "./extension-source.ts"
import { EXTENSION_MAX_PER_PROFILE } from "./extensions.ts"
import type { Closure } from "./closure.ts"
import { type InstallPlanView, planChangedError, resolveInstallPlan } from "./install-plan.ts"
import { installProfileArtifact, removeProfileArtifact } from "./profile-install.ts"
import { readApprovedClosureScopeKeys, sealProfilePlan } from "./profile-plan.ts"

/** Clase de aprobación del despliegue: la composición la declara y la política puede acotarla. */
export const EXTENSION_INSTALL_KIND = "extension.install"

/**
 * Nota de superficie en la tarjeta (D333, A-1): sin contención fingida.
 *
 * La extensión corre in-process con confianza explícita del usuario; `consumes` declara intención
 * para el plan de composición, no una barrera de aislamiento.
 */
export const EXTENSION_SURFACE_NOTE =
  "runs in-process without a sandbox: approval authorizes trusted code, and consumes is declared " +
  "intent, not a security boundary"

/** Caracteres del propósito que caben en el resumen de la tarjeta. */
const SUMMARY_MAX = 120

/** Caracteres del error del plan en el resumen; el completo viaja en `details.planError`. */
const SUMMARY_PLAN_MAX = 80

/** Límites del diff de código en la tarjeta cuando se actualiza una extensión existente (D333). */
const MAX_DIFF_LINES = 36
const MAX_DIFF_CHARS = 1_800

export interface ExtensionDeployToolOptions {
  /** Store del despliegue; la tool resuelve el ámbito con `forProfile`. Obligatorio. */
  readonly store: ExtensionStoreFactory
  /** Caché explícita opcional (pruebas); si se omite se usa el servicio de sesión `authoringBuilds`. */
  readonly cache?: AuthoringBuildCache
  /** Tope de artefactos por perfil. Por defecto el del host (16). */
  readonly maxExtensions?: number
  /** Reloj de la aprobación y del rastro. Por defecto `new Date()`. */
  readonly now?: () => Date
}

/**
 * Tool `install_extension`: despliega un artefacto en un perfil con aprobación por hash.
 *
 * Acepta `buildId` (emitido por `build_extension` en la misma sesión, D332) o un manifiesto
 * completo (retrocompatible). Sin perfil en el lanzamiento no hay destino: se rechaza con un
 * mensaje que pide `--profile` (Q6). Instalar en otro perfil pide una segunda confirmación que
 * nombra el perfil destino (Q4).
 */
export function installExtensionTool(options: ExtensionDeployToolOptions): Component {
  const store = requireStore(options.store, "installExtensionTool")
  const explicitCache = options.cache
  const maxExtensions = options.maxExtensions ?? EXTENSION_MAX_PER_PROFILE
  const now = options.now ?? (() => new Date())
  /** Huella del plan que mostró la última tarjeta de cada input, para no instalar otro plan. */
  const cards = new Map<string, string>()
  return {
    inject: ["tools", "events", "approval"],
    optional: [AUTHORING_BUILD_CACHE_KEY],
    provide: [],
    apply: async function* (ctx, rawConfig) {
      const { sessionId, profile: sessionProfile, planAvailable } = readToolConfig(
        rawConfig,
        "install_extension",
      )
      const cache = explicitCache ??
        (ctx.get(AUTHORING_BUILD_CACHE_KEY) as AuthoringBuildCache | undefined)
      const tool: ToolDefinition = {
        name: "install_extension",
        // Autoriza dos veces —el seam para la tarjeta y el servicio para un perfil ajeno—, y la
        // segunda consulta iría al `approval` del árbol que la montó: no se hereda (M11, D198).
        authority: "service",
        description: INSTALL_DESCRIPTION,
        inputSchema: INSTALL_SCHEMA,
        // La declaración se calcula sobre el input crudo (o resuelto por `buildId`): un manifiesto
        // inválido se rechaza en `execute` con `invalid_input`, no como un fallo del clasificador.
        approval: async (input) => {
          const resolved = resolveInstallCardInput(input, cache)
          const card = await describeInstall(resolved, sessionProfile, now, {
            store,
            ...(planAvailable === undefined ? {} : { planAvailable }),
          })
          const fingerprint = planFingerprintOf(card)
          if (fingerprint !== undefined) cards.set(digestOf(resolved), fingerprint)
          return card
        },
        execute: async (input) => {
          const raw = requireRecord(input, "install_extension")
          const record = resolveInstallInputForExecute(raw, cache)
          const manifest = readExtensionManifest(record)
          const target = targetProfile(record.profile, sessionProfile)
          const tree = manifestTree(manifest)
          const hash = await artifactTreeHash(tree)
          // D333 (A-1): la aprobación guarda lo declarado o `unverified`, sin escaneo regex.
          const capabilities = manifest.capabilities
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
          const expected = cards.get(digestOf(record))
          // El plan «después» se resuelve **antes** de escribir: un manifiesto que no cierra no
          // puede dejar el perfil sin arranque. Un plan «antes» roto no bloquea: el nodo nuevo
          // puede ser la reparación. Un store que falla al leer propaga su error.
          const plan = await resolveExecutionPlan({
            store,
            profileStore,
            target,
            sessionProfile,
            manifest,
            ...(planAvailable === undefined ? {} : { planAvailable }),
            now,
          })
          if (plan.view?.error !== undefined) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `the installation plan does not resolve: ${plan.view.error}. Correct the manifest ` +
                "(for example its consumes) or install the provider it needs, then try again",
            )
          }
          if (
            plan.view?.fingerprint !== undefined && expected !== undefined &&
            plan.view.fingerprint !== expected
          ) {
            throw planChangedError(expected, plan.view.fingerprint)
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
          // El cierre solo se sella si la instalación escribió la declaración: sin declaración el
          // artefacto es inerte y no hay plan que aprobar (C4). Se usan las mismas claves contra
          // las que se verificó, también cuando el destino es otro perfil (C3).
          const sealed = installed.declared && plan.available !== undefined
            ? await sealProfilePlan(profileStore, plan.available, expected)
            : undefined
          await ctx.events.serial("extension.deployed", {
            sessionId,
            action: "install",
            id: installed.id,
            hash: installed.hash,
            profile: target,
            ...(sealed === undefined ? {} : { plan: sealed.fingerprint }),
            at,
          })
          const activeInSession = target === sessionProfile && installed.mount === "session"
          return {
            id: installed.id,
            hash: installed.hash,
            profile: target,
            scope: installed.scope,
            mount: installed.mount,
            format: installed.format,
            link: installed.link,
            purpose: installed.purpose,
            capabilities,
            ...(sealed === undefined ? {} : { plan: sealed.fingerprint }),
            activeInSession,
            note: installed.mount === "mode"
              ? "Installed as a mode: it activates on the next process launch. The current " +
                "session does not change and no run is restarted."
              : installed.mount === "profile"
              ? "Installed as a profile-surface extension: it runs once per process in " +
                "serve/web, so it starts on the next launch of those modes. Sessions do not mount it."
              : activeInSession
              ? "Installed in the session's profile. It reloads when this run settles; if the " +
                "reload fails, it mounts on the next launch. Other sessions of the profile pick " +
                "it up on their next launch."
              : `Installed in "${target}". Its sessions pick it up on the next launch.`,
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
      const { sessionId, profile: sessionProfile, planAvailable } = readToolConfig(
        rawConfig,
        "remove_extension",
      )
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
          const sealed = target === sessionProfile && planAvailable !== undefined
            ? await sealProfilePlan(store.forProfile(target), planAvailable)
            : undefined
          await ctx.events.serial("extension.deployed", {
            sessionId,
            action: "remove",
            id: removed.id,
            profile: target,
            ...(sealed === undefined ? {} : { plan: sealed.fingerprint }),
            at,
          })
          return {
            id: removed.id,
            profile: target,
            scope: removed.scope,
            activeInSession: target === sessionProfile,
            ...(sealed === undefined ? {} : { plan: sealed.fingerprint }),
            note: target === sessionProfile
              ? "Removed from the session's profile. The process's plan is fixed, so it stays " +
                "mounted until the next launch."
              : `Removed from "${target}". Its sessions drop it on the next launch.`,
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
  "Install an extension in a profile. The manifest is inert data: id, purpose, format, link, " +
  "scope, mount, entry (the module text), files (the other files of the tree), " +
  "provides/consumes, effects and capabilities. Every tree root is approved with its own " +
  "card. The deployment affects every session of the profile; the current session only mounts it " +
  'after a reload. mount "profile" runs once per process on the surface (serve/web); mount ' +
  '"session" runs once per conversation; mount "mode" activates on the next process launch. ' +
  "Pass a buildId from build_extension (preferred) or a full manifest. The installation plan is " +
  "resolved before anything is written: a manifest whose consumes cannot be satisfied is rejected " +
  "and leaves no declaration, index entry or closure. Extensions run in-process without a sandbox: " +
  "use purpose and needs to explain in plain language what the extension does and requires. " +
  "Requires a session started with --profile."

const INSTALL_SCHEMA = {
  type: "object",
  properties: {
    buildId: {
      type: "string",
      description:
        "Preferred: build identifier returned by build_extension in this session (mutually exclusive with inline manifest fields like entry).",
    },
    id: { type: "string", description: "Lowercase identifier: ^[a-z][a-z0-9_-]{0,63}$." },
    purpose: { type: "string", description: "What the extension is for (at most 200 chars)." },
    needs: {
      type: "string",
      description:
        "Plain-language explanation of what the extension needs and does, shown on the approval card (at most 400 chars).",
    },
    format: {
      type: "string",
      enum: ["source", "bundle"],
      description: "source: one hand-written module. bundle: built output; requires builtWith.",
    },
    link: {
      type: "string",
      enum: ["inline"],
      description: "Link mode. Only inline is mounted until Etapa C.",
    },
    scope: { type: "string", enum: ["profile"], description: "Only profile is supported." },
    mount: {
      type: "string",
      enum: ["session", "profile", "mode"],
      description:
        "Single mount level for this extension: session (default) once per conversation; profile once per process on the HTTP surface (serve/web); mode owns the process loop and activates on the next launch. Keys are not shared across mount levels.",
    },
    entry: {
      type: "string",
      description:
        "The JavaScript module text (mod.js), or the final bundle when format is bundle.",
    },
    files: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside the tree." },
          content: { type: "string", description: "Text of the file." },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
      description:
        "Other files of the tree, read by the artifact through ctx.artifact(path). The entry is mod.js and cannot be repeated here.",
    },
    provides: { type: "array", items: { type: "string" }, description: "Services it publishes." },
    consumes: { type: "array", items: { type: "string" }, description: "Services it injects." },
    effects: {
      type: "array",
      items: { type: "string" },
      description: "Observable effects, for the approval card.",
    },
    capabilities: {
      type: "object",
      description: "Optional legacy capability declaration; prefer needs in plain language.",
    },
    version: {
      type: "string",
      description: "Author's version label; the identity is the tree root.",
    },
    builtWith: { type: "string", description: "Builder and version; required for bundles." },
    profile: {
      type: "string",
      description:
        "Target profile; defaults to the session's. Another profile asks for an extra confirmation.",
    },
  },
  additionalProperties: false,
} as const

/**
 * Resuelve `{ buildId, profile? }` para la tarjeta sin lanzar: si el `buildId` es desconocido,
 * devuelve el objeto crudo para que `execute` lo rechace con su error estable.
 */
function resolveInstallCardInput(
  input: unknown,
  cache: AuthoringBuildCache | undefined,
): unknown {
  if (!isRecord(input) || typeof input.buildId !== "string") return input
  const built = cache?.get(input.buildId.trim())
  if (built === undefined) return input
  return manifestRecordForInstall(built.manifest, input.profile)
}

/** Resuelve `{ buildId, profile? }` en `execute` con validación estricta. */
function resolveInstallInputForExecute(
  record: Record<string, unknown>,
  cache: AuthoringBuildCache | undefined,
): Record<string, unknown> {
  if (record.buildId === undefined) return record
  if (typeof record.buildId !== "string" || record.buildId.trim().length === 0) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "buildId must be a non-empty string returned by build_extension",
    )
  }
  const extraKeys = Object.keys(record).filter((key) => key !== "buildId" && key !== "profile")
  if (extraKeys.length > 0) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `when installing by buildId, do not pass inline manifest fields (${extraKeys.join(", ")})`,
    )
  }
  const id = record.buildId.trim()
  const built = cache?.get(id)
  if (built === undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `unknown buildId "${id}": run build_extension in this session first`,
    )
  }
  return manifestRecordForInstall(built.manifest, record.profile)
}

function manifestRecordForInstall(
  manifest: ReturnType<typeof readExtensionManifest>,
  profile: unknown,
): Record<string, unknown> {
  return {
    ...manifest,
    ...(profile === undefined ? {} : { profile }),
  }
}

/**
 * Declaración de la tarjeta de instalación (D333, A-1).
 *
 * Se calcula sobre el input crudo (o resuelto por `buildId`) a propósito: el clasificador no
 * valida —un manifiesto inválido se rechaza en `execute` con `invalid_input`—, pero fija `id@hash`,
 * la explicación legible (`purpose` y `needs`), el diff contra la versión previa si se está
 * actualizando el mismo `id`, la nota de superficie y el plan del cierre.
 */
async function describeInstall(
  input: unknown,
  sessionProfile: string | undefined,
  now: () => Date,
  options: {
    readonly store: ExtensionStoreFactory
    readonly planAvailable?: Readonly<Partial<Record<string, readonly string[]>>>
  },
): Promise<ToolApproval> {
  const record = isRecord(input) ? input : {}
  const id = typeof record.id === "string" ? record.id : "(invalid)"
  const purpose = typeof record.purpose === "string" ? record.purpose : "(no purpose)"
  const needs = typeof record.needs === "string" && record.needs.trim().length > 0
    ? record.needs.trim()
    : undefined
  const entry = typeof record.entry === "string" ? record.entry : ""
  const target = typeof record.profile === "string" ? record.profile : sessionProfile
  const profileName = target ?? "(none)"
  const capabilities = declaredCapabilities(record.capabilities) ?? unverifiedReport()
  const card = await describeTree(record)
  const previous = target !== undefined && id !== "(invalid)"
    ? await readPreviousDiff(options.store, target, id, card.hash, entry)
    : undefined
  // La tarjeta de grafo solo se calcula para el perfil de esta sesión: las claves base del otro
  // perfil no se conocen aquí, y una tarjeta de plan inventada sería peor que ninguna.
  const manifest = readManifestForCard(record)
  const planView = manifest !== undefined && target !== undefined && target === sessionProfile &&
      options.planAvailable !== undefined
    ? await resolveInstallPlan({
      store: options.store,
      profile: target,
      manifest,
      available: options.planAvailable,
      now,
    }).catch(() => undefined)
    : undefined
  const plan = planView?.after === undefined ? undefined : summarizePlan(planView.after)
  const planError = planView?.error
  const errorSuffix = planError === undefined
    ? ""
    : ` — plan does not resolve: ${truncate(planError, SUMMARY_PLAN_MAX)}`
  return {
    kind: EXTENSION_INSTALL_KIND,
    summary:
      (target === undefined
        ? `Install extension "${id}": ${
          truncate(purpose, SUMMARY_MAX)
        } (this session has no profile)`
        : `Install extension "${id}" in profile "${profileName}": ${
          truncate(purpose, SUMMARY_MAX)
        }`) + errorSuffix,
    details: {
      action: "install",
      profile: profileName,
      artifact: `${id}@${card.hash}`,
      purpose,
      ...(needs === undefined ? {} : { needs }),
      format: card.format,
      link: card.link,
      scope: "profile",
      mount: card.mount,
      files: card.files,
      ...(card.entryHash === undefined ? {} : { entryHash: card.entryHash }),
      ...(previous === undefined ? {} : {
        previousHash: previous.previousHash,
        sourceDiff: previous.diff,
      }),
      provides: stringList(record.provides),
      consumes: stringList(record.consumes),
      effects: stringList(record.effects),
      capabilities,
      surface: EXTENSION_SURFACE_NOTE,
      provenance: describeProvenance(record),
      at: now().toISOString(),
      effect: effectOf(card.mount),
      ...(planError === undefined ? {} : { planError }),
      ...(plan === undefined || planView === undefined ? {} : {
        plan,
        privilege: planView.privilege,
        ...(planView.before === undefined ? {} : { before: planView.before.fingerprint }),
        ...(planView.diff === undefined ? {} : { diff: planView.diff }),
      }),
    },
    ...(id === "(invalid)" ? {} : {
      artifact: {
        id,
        hash: card.hash,
        scope: "profile" as const,
        ...(planView?.after === undefined ? {} : { plan: planView.after.fingerprint }),
      },
    }),
  }
}

/**
 * Si `id` ya está instalado en `target` con otra huella, calcula un diff compacto de `mod.js` para
 * que la persona apruebe el cambio concreto y no solo un hash opaco (D333, A-1).
 */
async function readPreviousDiff(
  store: ExtensionStoreFactory,
  target: string,
  id: string,
  nextHash: string,
  nextEntry: string,
): Promise<{ readonly previousHash: string; readonly diff: string } | undefined> {
  try {
    const profileStore = store.forProfile(target)
    const index = await profileStore.readIndex()
    if (index === undefined) return undefined
    const current = readExtensionIndex(index).entries.find((entry) => entry.id === id)
    if (current === undefined || current.hash === nextHash) return undefined
    const tree = await store.objects.readTree(current.hash)
    if (tree === undefined) return undefined
    const prevEntry = artifactEntry(tree)
    if (prevEntry === undefined || prevEntry.content === nextEntry) return undefined
    const diff = computeSourceDiff(prevEntry.content, nextEntry)
    if (diff.length === 0) return undefined
    return { previousHash: current.hash, diff }
  } catch {
    return undefined
  }
}

/**
 * Diff compacto de líneas entre el módulo anterior y el candidato, acotado en líneas y caracteres.
 */
function computeSourceDiff(previous: string, next: string): string {
  const oldLines = previous.replace(/\r\n/g, "\n").split("\n")
  const newLines = next.replace(/\r\n/g, "\n").split("\n")

  // Recorta prefijo y sufijo idénticos para acotar la matriz LCS en archivos grandes.
  let prefix = 0
  while (
    prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]
  ) {
    prefix++
  }
  let suffix = 0
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++
  }

  const a = oldLines.slice(prefix, oldLines.length - suffix)
  const b = newLines.slice(prefix, newLines.length - suffix)
  const ops: string[] = []
  if (prefix > 0) ops.push(`  ${oldLines[prefix - 1]}`)

  if (a.length * b.length <= 40_000) {
    const rows = a.length + 1
    const cols = b.length + 1
    const dp = new Uint32Array(rows * cols)
    for (let i = a.length - 1; i >= 0; i--) {
      for (let j = b.length - 1; j >= 0; j--) {
        dp[i * cols + j] = a[i] === b[j]
          ? dp[(i + 1) * cols + (j + 1)] + 1
          : Math.max(dp[(i + 1) * cols + j], dp[i * cols + (j + 1)])
      }
    }
    let i = 0
    let j = 0
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        ops.push(`  ${a[i]}`)
        i++
        j++
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
        ops.push(`- ${a[i]}`)
        i++
      } else {
        ops.push(`+ ${b[j]}`)
        j++
      }
    }
    while (i < a.length) ops.push(`- ${a[i++]}`)
    while (j < b.length) ops.push(`+ ${b[j++]}`)
  } else {
    for (const line of a) ops.push(`- ${line}`)
    for (const line of b) ops.push(`+ ${line}`)
  }

  if (suffix > 0) ops.push(`  ${oldLines[oldLines.length - suffix]}`)
  const out: string[] = []
  let chars = 0
  for (let idx = 0; idx < ops.length; idx++) {
    const line = ops[idx]
    if (out.length >= MAX_DIFF_LINES || chars + line.length + 1 > MAX_DIFF_CHARS) {
      out.push(`… (+${ops.length - idx} lines)`)
      break
    }
    out.push(line)
    chars += line.length + 1
  }
  return out.join("\n")
}

/** Manifiesto para la tarjeta: un input inválido no impide mostrarla, solo la deja sin plan. */
function readManifestForCard(record: Record<string, unknown>):
  | ReturnType<
    typeof readExtensionManifest
  >
  | undefined {
  try {
    return readExtensionManifest({ ...record, scope: "profile" })
  } catch {
    return undefined
  }
}

/** Resumen serializable del plan para la tarjeta; el objeto completo viaja en `details`. */
function summarizePlan(plan: Closure): Record<string, unknown> {
  return {
    fingerprint: plan.fingerprint,
    keys: plan.keys,
    scopeKeys: plan.scopeKeys,
    nodes: [...plan.nodes, ...plan.inactive].map((node) => ({
      id: node.id,
      ...(node.hash === undefined ? {} : { hash: node.hash }),
      mount: node.mount,
      ...(node.format === undefined ? {} : { format: node.format }),
      link: node.link,
      provides: [...node.provides],
      consumes: [...node.consumes],
      disabled: node.disabled,
      power: node.mount !== "session",
    })),
  }
}

/** La huella del plan que muestra una tarjeta, si la tiene. */
function planFingerprintOf(card: ToolApproval): string | undefined {
  const details = card.details
  if (!isRecord(details) || !isRecord(details.plan)) return undefined
  return typeof details.plan.fingerprint === "string" ? details.plan.fingerprint : undefined
}

/** Huella estable del input para recordar la tarjeta que se mostró. */
function digestOf(input: unknown): string {
  try {
    return canonicalJson(input) ?? JSON.stringify(input) ?? String(input)
  } catch {
    return String(input)
  }
}

/** Lo que la tarjeta puede decir del árbol antes de que el manifiesto se acepte. */
interface CardTree {
  readonly hash: string
  readonly format: string
  readonly link: string
  readonly mount: string
  readonly files: readonly string[]
  readonly entryHash?: string
}

/**
 * Identidad del árbol para la tarjeta, sin fallar por un campo que `execute` rechazará.
 *
 * Con un manifiesto válido la huella es la que se aprobará; con uno inválido se cae al hash del
 * módulo y la tarjeta sigue siendo decidible. La tarjeta no es un validador: su trabajo es que la
 * persona vea lo que se va a aprobar, no adivinar.
 */
async function describeTree(record: Record<string, unknown>): Promise<CardTree> {
  const entry = typeof record.entry === "string" ? record.entry : ""
  try {
    const manifest = readExtensionManifest({ ...record, scope: "profile" })
    return {
      hash: await artifactTreeHash(manifestTree(manifest)),
      format: manifest.format,
      link: manifest.link,
      mount: manifest.mount,
      files: manifest.files.map((file) => file.path),
      entryHash: await contentVersion(manifest.entry),
    }
  } catch {
    return {
      hash: await contentVersion(entry),
      format: typeof record.format === "string" ? record.format : "(invalid)",
      link: typeof record.link === "string" ? record.link : "inline",
      mount: typeof record.mount === "string" ? record.mount : "session",
      files: Array.isArray(record.files)
        ? record.files
          .map((file) => isRecord(file) ? file.path : undefined)
          .filter((path): path is string => typeof path === "string")
        : [],
    }
  }
}

/** Efecto del nodo según dónde corre; la tarjeta no promete una activación que no ocurre. */
function effectOf(mount: string): string {
  if (mount === "mode") {
    return "Installing a mode does not change this run: no run is restarted; it starts on the next launch."
  }
  if (mount === "profile") {
    return "Runs once per process in serve/web; the current run does not change until it is restarted."
  }
  return "Affects every session of this profile; live sessions do not change until they are reloaded."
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

/** Lo que el `execute` sabe del plan antes de escribir: las claves base y la vista resuelta. */
interface ExecutionPlan {
  /** Claves contra las que se resolvió; ausentes si el perfil no tiene declaración (inerte). */
  readonly available?: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
  /** Vista del plan «después»; ausente si el perfil no tiene declaración. */
  readonly view?: InstallPlanView
}

/**
 * Resuelve el plan «después» contra el estado durable **antes** de que el `execute` escriba.
 *
 * Para el perfil de la sesión usa las claves del lanzamiento, que son las mismas con las que la
 * tarjeta calculó la huella. Para otro perfil —o para la sesión sin plan de proceso— usa las claves
 * del último cierre aprobado del destino: son las únicas que existen fuera de este proceso y con
 * ellas se sella después. Un destino que declara extensiones y no tiene cierre no se puede verificar
 * y se rechaza en vez de escribir una declaración sin plan; uno sin declaración es inerte.
 */
async function resolveExecutionPlan(options: {
  readonly store: ExtensionStoreFactory
  readonly profileStore: ReturnType<ExtensionStoreFactory["forProfile"]>
  readonly target: string
  readonly sessionProfile: string | undefined
  readonly manifest: ExtensionManifest
  readonly planAvailable?: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
  readonly now: () => Date
}): Promise<ExecutionPlan> {
  if (options.target === options.sessionProfile && options.planAvailable !== undefined) {
    return {
      available: options.planAvailable,
      view: await resolveInstallPlan({
        store: options.store,
        profile: options.target,
        manifest: options.manifest,
        available: options.planAvailable,
        now: options.now,
      }),
    }
  }
  const declaration = await options.profileStore.readDeclaration()
  if (declaration === undefined) return {}
  const closure = await options.profileStore.readClosure()
  if (closure === undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `the profile "${options.target}" declares extensions but has no approved closure; ` +
        "launch that profile once (or install from it) before deploying into it, so the plan " +
        "can be verified",
    )
  }
  const available = readApprovedClosureScopeKeys(closure)
  if (available === undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `the profile "${options.target}" closes with a file that is not a v1 closure; launch it ` +
        "once to approve its plan again before deploying into it",
    )
  }
  return {
    available,
    view: await resolveInstallPlan({
      store: options.store,
      profile: options.target,
      manifest: options.manifest,
      available,
      now: options.now,
    }),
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
): {
  readonly sessionId: string
  readonly profile?: string
  readonly planAvailable?: Readonly<Partial<Record<string, readonly string[]>>>
} {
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
    ...(isRecord(config.planAvailable)
      ? {
        planAvailable: config.planAvailable as Readonly<Partial<Record<string, readonly string[]>>>,
      }
      : {}),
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
