/**
 * Host de extensión de superficie (M19, D182).
 *
 * Monta los artefactos que el perfil declara con `mount: "profile"` **una sola vez por proceso**, en
 * el árbol del proceso y hermano de las sesiones (S3-lite). Es el camino por el que un artefacto
 * aprobado por hash alcanza la superficie: registra rutas en el carrier y ve las keys del proceso,
 * pero no comparte servicios con las sesiones ni llega a su árbol.
 *
 * Reglas:
 *
 * - Solo monta entradas con `mount: "profile"`; las de sesión son del host de cada conversación.
 * - El `intent` se valida contra el árbol del proceso antes de montar (S2): un `inject` que no
 *   resuelve deja el artefacto fuera y se reporta nombrando la key, sin esperar a otro.
 * - El hash del módulo se verifica contra la versión del índice antes de importar: el índice es la
 *   declaración vigente y la aprobación cubrió ese hash.
 * - El efecto llega en este arranque y dura lo que el proceso: no hay HMR. Retirar el componente
 *   retira los artefactos en LIFO porque el `Loader` cuelga de este contexto.
 * - Un fallo no tumba el proceso: se informa por `logger` (la salida del modo) y la superficie
 *   arranca sin ese artefacto.
 */
import { type Component, FiberState, Loader, type ModuleImporter } from "@rorqual/stroma"
import type {
  ArtifactTree,
  ExtensionFormat,
  ExtensionIntent,
  ExtensionLink,
  ExtensionMount,
  ExtensionStore,
  ExtensionStoreFactory,
} from "../contracts.ts"
import { ARTIFACT_ENTRY, artifactEntry, artifactTreeHash } from "./artifact-tree.ts"
import type { Closure } from "./closure.ts"
import { verifyApprovedClosure } from "./profile-plan.ts"
import { artifactImporter } from "./artifact-mount.ts"
import { readExtensionIndex } from "./extension-index.ts"
import { EXTENSION_MAX_PER_PROFILE } from "./extensions.ts"

export interface ProfileExtensionHostOptions {
  /** Factory del despliegue; el perfil se resuelve con `forProfile`. Obligatorio. */
  readonly store: ExtensionStoreFactory
  /** Perfil cuyos artefactos de superficie se montan. Obligatorio. */
  readonly profile: string
  /** Tope de artefactos de superficie por proceso. Por defecto, el del host de sesión. */
  readonly maxExtensions?: number
  /**
   * Importador del loader. Por defecto el `import()` del host.
   *
   * Es inyectable para probar el montaje sin ejecutar código generado; en producción la plataforma
   * construye URLs `file://` y el importador nativo las carga.
   */
  readonly importer?: ModuleImporter
  /** Destino de los avisos de montaje y de los fallos. Por defecto, se descartan. */
  readonly logger?: (line: string) => void
  /**
   * Plan del perfil resuelto por el lanzador (A2.2). Con plan se monta el cierre aprobado y se
   * verifica su huella; sin plan, el host conserva el camino del índice de A2.1 (pruebas y hosts
   * montados a mano).
   */
  readonly plan?: Closure
}

/** Entrada de montaje común al índice y al plan. */
interface SurfaceEntry {
  readonly id: string
  readonly hash: string
  readonly mount: ExtensionMount
  readonly format: ExtensionFormat
  readonly link: ExtensionLink
  readonly intent: ExtensionIntent
  readonly purpose?: string
}

/**
 * Plugin de superficie: monta los artefactos `mount: "profile"` del perfil seleccionado.
 *
 * `http` es opcional a propósito: un modo sin carrier (`repl`) monta el host igual y reporta que el
 * artefacto no puede activarse, en vez de que el artefacto desaparezca en silencio. `events` es
 * obligatorio porque el árbol del proceso siempre lo publica.
 */
export function profileExtensionHostComponent(options: ProfileExtensionHostOptions): Component {
  if (options.store === undefined) {
    throw new TypeError("profileExtensionHostComponent requires an extension store factory")
  }
  if (typeof options.profile !== "string" || options.profile.length === 0) {
    throw new TypeError("profileExtensionHostComponent requires a non-empty profile")
  }
  const storeFactory = options.store
  const profile = options.profile
  const maxExtensions = readPositiveInteger(
    options.maxExtensions ?? EXTENSION_MAX_PER_PROFILE,
    "maxExtensions",
  )
  const importer = options.importer
  const logger = options.logger ?? (() => {})

  return {
    inject: ["events"],
    optional: ["http"],
    provide: [],
    apply: async function* (ctx) {
      /** Árbol de cada URL de entrada: el importador lo usa para publicar `ctx.artifact`. */
      const trees = new Map<string, ArtifactTree>()
      const loader = new Loader(ctx, { importer: artifactImporter(trees, importer) })
      const report = (line: string): void => logger(`profile "${profile}": ${line}`)

      let store: ExtensionStore | undefined
      try {
        store = storeFactory.forProfile(profile)
      } catch (error) {
        report(`the store is not available: ${describeError(error)}`)
      }

      const plan = options.plan
      let entries: readonly SurfaceEntry[] | undefined
      if (plan !== undefined) {
        let blocked: string | undefined
        if (store === undefined) {
          blocked = "the store is not available to verify the closure"
        } else if (plan.nodes.length + plan.inactive.length > 0) {
          let text: string | undefined
          try {
            text = await store.readClosure()
          } catch (error) {
            blocked = `the approved closure could not be read: ${describeError(error)}`
          }
          if (blocked === undefined) blocked = verifyApprovedClosure(plan, text)
        }
        if (blocked !== undefined) {
          report(blocked)
        } else {
          entries = plan.nodes
            .filter((node) => node.mount === "profile" && node.hash !== undefined)
            .map((node) => ({
              id: node.id,
              hash: node.hash!,
              mount: node.mount,
              format: node.format ?? "source",
              link: node.link,
              intent: { inject: [...node.consumes], provide: [...node.provides] },
              purpose: node.purpose,
            }))
        }
      } else if (store !== undefined) {
        let text: string | undefined
        try {
          text = await store.readIndex()
        } catch (error) {
          report(`the index could not be read: ${describeError(error)}`)
        }
        if (text !== undefined) {
          const parsed = readExtensionIndex(text)
          for (const error of parsed.errors) report(error)
          entries = parsed.entries.filter((entry) => entry.mount === "profile")
        }
      }

      if (entries !== undefined) {
        let mounted = 0
        for (const entry of entries) {
          if (mounted >= maxExtensions) {
            report(
              `the profile declares more than ${maxExtensions} surface extensions; ` +
                `"${entry.id}" was not mounted`,
            )
            continue
          }
          const objects = storeFactory.objects
          const tree = await objects.readTree(entry.hash).catch((error) => {
            report(`"${entry.id}": the artifact tree could not be read: ${describeError(error)}`)
            return undefined
          })
          if (tree === undefined) {
            report(`"${entry.id}": the artifact tree "${entry.hash}" is missing`)
            continue
          }
          const actual = await artifactTreeHash(tree)
          if (actual !== entry.hash) {
            report(
              `"${entry.id}": the artifact tree does not match its root "${entry.hash}" ` +
                `(got "${actual}")`,
            )
            continue
          }
          if (artifactEntry(tree) === undefined) {
            report(`"${entry.id}": the artifact tree has no "${ARTIFACT_ENTRY}" entry`)
            continue
          }
          const missing = entry.intent.inject.filter((key) => ctx.get(key) === undefined)
          if (missing.length > 0) {
            report(
              `"${entry.id}" was not mounted: the process does not publish ${
                missing.map((key) => `"${key}"`).join(", ")
              }`,
            )
            continue
          }
          const url = objects.entryUrl(entry.hash)
          trees.set(url, tree)
          const nextEntries = [
            ...loader.entries.filter((candidate) => candidate.id !== entry.id),
            {
              id: entry.id,
              url,
              config: { extension: entry.id, hash: entry.hash },
            },
          ]
          let failure: unknown
          try {
            const result = await loader.reconcile(nextEntries)
            failure = result.failed.find((item) => item.id === entry.id)?.error
          } catch (error) {
            failure = error
          }
          // Una fiber `pending` es una diferencia entre el `inject` declarado y el del módulo: se
          // revierte para no dejar un artefacto esperando en silencio (§6.3, D118).
          if (failure === undefined && loader.fiber(entry.id)?.state === FiberState.PENDING) {
            const unresolved = [...(loader.fiber(entry.id)?.unresolved ?? [])]
            await loader.reconcile(
              loader.entries.filter((candidate) => candidate.id !== entry.id),
            ).catch(() => undefined)
            failure = new Error(
              unresolved.length > 0
                ? `the process does not publish ${unresolved.map((key) => `"${key}"`).join(", ")}`
                : "the component did not reach a consistent state",
            )
          }
          if (failure !== undefined) {
            report(`"${entry.id}" failed: ${describeError(failure)}`)
            continue
          }
          mounted++
          report(`mounted "${entry.id}"@${entry.hash} in the profile surface`)
        }
      }

      // Inverso del montaje: retirar el host retira los artefactos antes que el contexto del
      // proceso. El `Loader` también cuelga del padre, así que esto es idempotente.
      yield async () => {
        await loader.reconcile([]).catch(() => undefined)
      }
    },
  }
}

function readPositiveInteger(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${field} must be a positive integer`)
  }
  return value
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    // Un error de importación envuelve el fallo real como `cause`: sin él, el aviso no dice nada.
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
