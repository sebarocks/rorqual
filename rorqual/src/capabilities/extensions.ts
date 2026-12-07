/**
 * Host de extensión de perfil (M16, D156).
 *
 * La extensión es **despliegue de perfil**: la sesión no instala nada. Al montar, el host lee el
 * índice del perfil que seleccionó el lanzamiento, verifica el hash de cada artefacto, lo importa con
 * el loader de Stroma y publica `extensions` como superficie de lectura.
 *
 * Límites (D109–D114, D118, D158):
 *
 * - Un único `mod.js` por artefacto; sin imports de runtime ni globals de host (lint, no sandbox).
 * - El índice declara identidad, versión, ámbito e intent. El único ámbito vivo es `profile`;
 *   `session` queda reservado y una línea que lo declare es malformada para este índice.
 * - Sin generación, sin snapshot y sin digest: el índice vigente del perfil es la verdad y la
 *   cabecera de la sesión solo guarda el perfil como metadata informativa.
 * - El `intent` se valida contra el árbol donde se monta (D118): un `inject` que no resuelve deja el
 *   artefacto en `failed` con el servicio faltante, no esperando a que otro lo publique.
 * - Workers fuera: el puerto `ExtensionStore` queda preparado para un registro futuro (D114).
 *
 * El servicio `extensions` es solo de lectura. Instalar y retirar son operaciones de despliegue con
 * su propia aprobación (`install_extension`, `remove_extension`), que llegan en M16.2.
 */
import {
  type Component,
  type ComponentEntry,
  FiberState,
  Loader,
  type ModuleImporter,
} from "../contracts.ts"
import type {
  ArtifactTree,
  ExtensionFormat,
  ExtensionInfo,
  ExtensionIntent,
  ExtensionLink,
  ExtensionMount,
  Extensions,
  ExtensionScope,
  ExtensionState,
  ExtensionStore,
  ExtensionStoreFactory,
  HarnessEvent,
} from "../contracts.ts"
import { ARTIFACT_ENTRY, artifactEntry, artifactTreeHash } from "./artifact-tree.ts"
import type { Closure, ClosureNode } from "./closure.ts"
import { verifyApprovedClosure } from "./profile-plan.ts"
import { artifactImporter } from "./artifact-mount.ts"
import { type ExtensionIndexEntry, readExtensionIndex } from "./extension-index.ts"

/**
 * Tope de artefactos que una sesión monta de un perfil.
 *
 * Mitiga el crecimiento de la caché de módulos. El perfil puede bajar el tope con
 * `extensions.maxExtensions`; el exceso no se monta y se reporta, en vez de desaparecer en silencio.
 * La misma cifra acota las instalaciones (M16.2).
 */
export const EXTENSION_MAX_PER_PROFILE = 16

/** Estado vivo de un artefacto de perfil montado en esta sesión. */
interface Installed {
  readonly id: string
  readonly purpose: string
  readonly hash: string
  readonly format: ExtensionFormat
  readonly link: ExtensionLink
  readonly mount: ExtensionMount
  readonly scope: ExtensionScope
  readonly intent: ExtensionIntent
  path: string
  url: string
  /** La restauración no alcanzó un estado consistente. */
  failed: boolean
  readonly errors: string[]
}

export interface ExtensionHostOptions {
  /** Almacén de la plataforma. Obligatorio: el harness no conoce rutas ni filesystem. */
  readonly store: ExtensionStoreFactory
  /** Tope de artefactos montados por sesión. Por defecto 16. */
  readonly maxExtensions?: number
  /**
   * Importador del loader. Por defecto el `import()` del host.
   *
   * Es inyectable para probar el host sin ejecutar código generado; en producción la plataforma
   * construye URLs `file://` y el importador nativo las carga.
   */
  readonly importer?: ModuleImporter
}

/**
 * Monta los artefactos del perfil declarado en la sesión.
 *
 * Sin perfil no hay nada que montar: el componente publica `extensions` vacío para que la
 * composición no dependa de si hay un perfil seleccionado. El `intent` se valida contra el árbol en
 * la restauración: un artefacto que inyecta un servicio que la sesión no publica se abre en
 * `failed` con el servicio faltante (D118).
 */
export function extensionHostComponent(options: ExtensionHostOptions): Component {
  if (options.store === undefined) {
    throw new TypeError("extensionHostComponent requires an extension store factory")
  }
  const storeFactory = options.store
  const maxExtensions = readPositiveInteger(
    options.maxExtensions ?? EXTENSION_MAX_PER_PROFILE,
    "maxExtensions",
  )
  const importer = options.importer

  return {
    // El bus del ámbito de la sesión: por ahí viajan `extension.*`. `tools` se inyecta porque el
    // host lee el registro vivo para atribuir las tools publicadas.
    inject: ["events", "tools"],
    provide: ["extensions"],
    apply: async function* (ctx, config) {
      const { sessionId, profile, plan } = readHostConfig(config)
      /** Árbol de cada URL de entrada: el importador lo usa para publicar `ctx.artifact`. */
      const trees = new Map<string, ArtifactTree>()
      const loader = new Loader(ctx, { importer: artifactImporter(trees, importer) })
      /** Artefactos declarados por el perfil, en el orden del índice. */
      const records = new Map<string, Installed>()
      /** Tool publicada → artefacto que la registró. */
      const owners = new Map<string, string>()
      const errors: string[] = []

      const publish = (event: HarnessEvent): void => ctx.events.publish(event)
      const toolsNow = (): Set<string> => new Set(ctx.tools.list().map((tool) => tool.name))

      /** Estado de la fiber, sin el flag de fallo de restauración. */
      const fiberState = (id: string): ExtensionState => {
        const fiber = loader.fiber(id)
        if (!fiber) return "inactive"
        switch (fiber.state) {
          case FiberState.ACTIVE:
            return "active"
          case FiberState.PENDING:
            return "pending"
          case FiberState.LOADING:
          case FiberState.UNLOADING:
            return "loading"
          case FiberState.FAILED:
            return "failed"
          case FiberState.DISPOSED:
            return "inactive"
        }
      }

      const stateOf = (record: Installed): ExtensionState =>
        record.failed ? "failed" : fiberState(record.id)

      const fiberErrors = (id: string): readonly string[] => {
        const fiber = loader.fiber(id)
        return fiber ? fiber.errors.map(describeError) : []
      }

      const unresolvedOf = (record: Installed): readonly string[] => {
        if (stateOf(record) === "active") return []
        // `ctx.get` resuelve contra el árbol de la sesión sin montar nada: una key que no está es
        // exactamente lo que explica el fallo (D118).
        return record.intent.inject.filter((key) => ctx.get(key) === undefined)
      }

      /** Keys que el árbol no publica ahora mismo; es la lectura estricta de I7 (D118). */
      const missingIn = (keys: readonly string[]): readonly string[] =>
        keys.filter((key) => ctx.get(key) === undefined)

      /** Mensaje estable que nombra los servicios faltantes (I7). */
      const describeMissing = (keys: readonly string[]): string =>
        `the session does not publish ${keys.map((key) => `"${key}"`).join(", ")}`

      const toolsOf = (id: string): readonly string[] =>
        [...owners].filter(([, owner]) => owner === id).map(([name]) => name).sort()

      const infoOf = (record: Installed): ExtensionInfo => ({
        id: record.id,
        purpose: record.purpose,
        scope: record.scope,
        inject: [...record.intent.inject],
        provide: [...record.intent.provide],
        hash: record.hash,
        format: record.format,
        link: record.link,
        mount: record.mount,
        state: stateOf(record),
        unresolved: unresolvedOf(record),
        tools: toolsOf(record.id),
        errors: [...record.errors, ...fiberErrors(record.id)],
      })

      /**
       * Atribuye las tools que aparecieron o desaparecieron en una reconciliación.
       *
       * La primera pasada puede activar un artefacto que esperaba un servicio de otro, así que si el
       * foco no está activo se busca el artefacto que pasó a `ACTIVE`. Es una heurística de lectura
       * (`ExtensionInfo.tools`), no una fuente de verdad.
       */
      const syncTools = (
        focus: readonly string[],
        beforeTools: ReadonlySet<string>,
        beforeStates: ReadonlyMap<string, ExtensionState>,
      ): void => {
        const current = toolsNow()
        const added = [...current].filter((name) => !beforeTools.has(name) && !owners.has(name))
        if (added.length > 0) {
          const activeFocus = focus.filter((id) => fiberState(id) === "active")
          let owner = activeFocus.length === 1 ? activeFocus[0] : undefined
          if (owner === undefined) {
            // Un artefacto que esperaba un servicio de otro pudo activarse en esta pasada: las tools
            // nuevas son suyas aunque el foco sea la entrada recién montada.
            const activated = [...records.keys()].filter((id) =>
              beforeStates.get(id) !== "active" && fiberState(id) === "active"
            )
            if (activated.length === 1) owner = activated[0]
          }
          if (owner === undefined && focus.length === 1) owner = focus[0]
          if (owner !== undefined) {
            for (const name of added) owners.set(name, owner)
          }
        }
        for (const name of [...owners.keys()]) {
          if (!current.has(name)) owners.delete(name)
        }
      }

      const statesNow = (): Map<string, ExtensionState> =>
        new Map([...records].map(([id, record]) => [id, stateOf(record)]))

      const service: Extensions = {
        list: () =>
          [...records.values()].map(infoOf).sort((left, right) => left.id.localeCompare(right.id)),
      }

      // El store del perfil es la única fuente: sin perfil no hay artefactos que montar y el host
      // publica una vista vacía. Un fallo del store se reporta y la sesión arranca sin extensiones.
      let store: ExtensionStore | undefined
      if (profile !== undefined) {
        try {
          store = storeFactory.forProfile(profile)
        } catch (error) {
          errors.push(`the profile "${profile}" store is not available: ${describeError(error)}`)
        }
      }
      // Con plan, el montaje es el cierre aprobado: se verifica su forma y no se lee el índice.
      // Sin plan —un host montado a mano o una prueba— se conserva el camino del índice de A2.1.
      let blocked: string | undefined
      if (plan !== undefined) {
        if (store === undefined) {
          blocked = "the profile store is not available to verify the closure"
          errors.push(blocked)
        } else if (plan.nodes.length + plan.inactive.length > 0) {
          let text: string | undefined
          try {
            text = await store.readClosure()
          } catch (error) {
            blocked = `the approved closure could not be read: ${describeError(error)}`
            errors.push(blocked)
          }
          if (blocked === undefined) {
            blocked = verifyApprovedClosure(plan, text)
            if (blocked !== undefined) errors.push(blocked)
          }
        }
        if (blocked === undefined) {
          for (const node of plan.nodes) {
            // Un artefacto de superficie o un modo no se instancia en la sesión (S1, D208).
            if (node.mount !== "session" || node.hash === undefined) continue
            records.set(node.id, toInstalledFromPlan(node))
          }
        }
      } else if (store !== undefined) {
        let index: string | undefined
        try {
          index = await store.readIndex()
        } catch (error) {
          errors.push(`the index could not be read: ${describeError(error)}`)
        }
        if (index !== undefined) {
          // El lector es el mismo que usa la tool de despliegue: si divergieran, la tool podría
          // instalar algo que el montaje rechaza —o contar de menos y saltarse el tope—.
          const parsed = readExtensionIndex(index)
          errors.push(...parsed.errors)
          for (const entry of parsed.entries) {
            // Un artefacto de superficie corre una sola vez por proceso en el árbol del proceso
            // (S3-lite, D182): la sesión no lo instancia, o correría una vez por conversación.
            if (entry.mount === "profile") continue
            records.set(entry.id, toInstalled(entry))
          }
        }
      }

      // Preparación: el archivo debe coincidir con su hash antes de importarse. El tope acota
      // cuántos artefactos monta la sesión; el exceso se reporta y no se monta.
      const committed: Array<{ record: Installed; entry: ComponentEntry }> = []
      let declared = 0
      for (const record of [...records.values()]) {
        if (declared >= maxExtensions) {
          records.delete(record.id)
          errors.push(
            `the profile declares more than ${maxExtensions} extensions; "${record.id}" was not mounted`,
          )
          continue
        }
        declared++
        if (store === undefined) continue
        const objects = storeFactory.objects
        const tree = await objects.readTree(record.hash).catch((error) => {
          record.failed = true
          record.errors.push(`the artifact tree could not be read: ${describeError(error)}`)
          return undefined
        })
        if (tree === undefined) {
          if (!record.failed) {
            record.failed = true
            record.errors.push(`the artifact tree "${record.hash}" is missing from the store`)
          }
          continue
        }
        const actual = await artifactTreeHash(tree)
        if (actual !== record.hash) {
          record.failed = true
          record.errors.push(
            `the artifact tree does not match its root "${record.hash}" (got "${actual}")`,
          )
          continue
        }
        if (artifactEntry(tree) === undefined) {
          record.failed = true
          record.errors.push(`the artifact tree has no "${ARTIFACT_ENTRY}" entry`)
          continue
        }
        try {
          const url = objects.entryUrl(record.hash)
          trees.set(url, tree)
          record.path = url
          record.url = url
          committed.push({
            record,
            entry: {
              id: record.id,
              url,
              config: { extension: record.id, hash: record.hash },
            },
          })
        } catch (error) {
          record.failed = true
          record.errors.push(`the module could not be prepared: ${describeError(error)}`)
        }
      }

      // Una entrada a la vez y en el orden del índice: con D118 un artefacto que inyecta un servicio
      // que el árbol no publica en su turno se abre en `failed`, no espera a otro.
      for (const candidate of committed) {
        const missing = missingIn(candidate.record.intent.inject)
        if (missing.length > 0) {
          candidate.record.failed = true
          candidate.record.errors.push(describeMissing(missing))
          continue
        }
        const beforeTools = toolsNow()
        const beforeStates = statesNow()
        const nextEntries = [
          ...loader.entries.filter((entry) => entry.id !== candidate.record.id),
          candidate.entry,
        ]
        let report
        try {
          report = await loader.reconcile(nextEntries)
        } catch (error) {
          candidate.record.failed = true
          candidate.record.errors.push(describeError(error))
          continue
        }
        const failure = report.failed.find((item) => item.id === candidate.record.id)
        if (failure) {
          candidate.record.failed = true
          candidate.record.errors.push(describeError(failure.error))
        }
        if (fiberState(candidate.record.id) === "pending") {
          // Defensivo: el chequeo previo cubre el caso normal, pero una diferencia entre el
          // `inject` declarado y el que el módulo declara se detecta aquí. Se revierte la entrada
          // para que no quede esperando en silencio.
          const unresolved = [...(loader.fiber(candidate.record.id)?.unresolved ?? [])]
          await loader.reconcile(loader.entries.filter((entry) => entry.id !== candidate.record.id))
            .catch(() => undefined)
          candidate.record.failed = true
          candidate.record.errors.push(
            unresolved.length > 0
              ? describeMissing(unresolved)
              : "the component did not reach a consistent state",
          )
          continue
        }
        syncTools([candidate.record.id], beforeTools, beforeStates)
      }

      yield ctx.provide("extensions", service)

      for (const record of records.values()) {
        const info = infoOf(record)
        if (info.state === "failed") {
          publish({ type: "extension.failed", sessionId, id: info.id, errors: [...info.errors] })
        } else {
          publish({ type: "extension.installed", sessionId, extension: info })
        }
      }
      for (const error of errors) {
        publish({ type: "extension.failed", sessionId, id: "<profile>", errors: [error] })
      }
    },
  }
}

/** Declaración del índice → estado vivo del host, sin tocar el disco. */
function toInstalled(entry: ExtensionIndexEntry): Installed {
  return {
    id: entry.id,
    purpose: entry.purpose,
    hash: entry.hash,
    format: entry.format,
    link: entry.link,
    mount: entry.mount,
    scope: entry.scope,
    intent: entry.intent,
    path: "",
    url: "",
    failed: false,
    errors: [],
  }
}

/** Nodo del plan aprobado → estado vivo del host, sin tocar el disco. */
function toInstalledFromPlan(entry: ClosureNode): Installed {
  return {
    id: entry.id,
    purpose: entry.purpose ?? "",
    hash: entry.hash!,
    format: entry.format ?? "source",
    link: entry.link,
    mount: entry.mount,
    scope: "profile",
    intent: { inject: [...entry.consumes], provide: [...entry.provides] },
    path: "",
    url: "",
    failed: false,
    errors: [],
  }
}

/** Normaliza el input de `apply`: la sesión, el perfil y el plan con el que se monta (S1, A2.2). */
function readHostConfig(
  config: unknown,
): {
  readonly sessionId: string
  readonly profile?: string
  readonly plan?: Closure
} {
  if (!isRecord(config) || typeof config.id !== "string" || config.id.length === 0) {
    throw new TypeError("extensionHostComponent requires a session config with an id")
  }
  if (
    config.profile !== undefined &&
    (typeof config.profile !== "string" || config.profile.length === 0)
  ) {
    throw new TypeError("extensionHostComponent requires config.profile to be a non-empty string")
  }
  if (config.plan !== undefined && !isClosure(config.plan)) {
    throw new TypeError("extensionHostComponent requires config.plan to be a resolved closure")
  }
  return {
    sessionId: config.id,
    ...(config.profile === undefined ? {} : { profile: config.profile }),
    ...(config.plan === undefined ? {} : { plan: config.plan }),
  }
}

/** Forma mínima de un plan: nodos, inactivos y huella. El lanzador lo construye completo. */
function isClosure(value: unknown): value is Closure {
  return isRecord(value) && Array.isArray(value.nodes) && Array.isArray(value.inactive) &&
    typeof value.fingerprint === "string"
}

function readPositiveInteger(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${field} must be a positive integer`)
  }
  return value
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    // Un error de importación envuelve el fallo real como `cause`: sin él, el modelo solo vería la
    // URL y no tendría nada que corregir.
    const cause = (error as { readonly cause?: unknown }).cause
    if (
      cause instanceof Error && cause.message.length > 0 && !error.message.includes(cause.message)
    ) {
      return `${error.message}: ${cause.message}`
    }
    return error.message
  }
  return String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
