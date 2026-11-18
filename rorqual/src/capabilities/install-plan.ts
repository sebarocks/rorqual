/**
 * El plan de una instalación: antes, después y diff (B.3, D202, D217).
 *
 * La tarjeta de despliegue no aprueba un archivo: aprueba un **plan**. Este módulo calcula el cierre
 * vigente del perfil, le añade el nodo que se va a instalar y devuelve el plan resultante con el
 * diff y el privilegio. No escribe nada: la tarjeta y el `execute` lo recalculan para comprobar que
 * el conjunto aprobado no cambió entre la decisión y la escritura.
 *
 * La fuente es el estado durable —la declaración y el índice del store—, no el plan del proceso: el
 * proceso tiene su plan fijo (D225), pero la instalación tiene que ver lo que hay en disco ahora.
 */
import type {
  ExtensionIntent,
  ExtensionManifest,
  ExtensionMount,
  ExtensionStoreFactory,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { addProfilePlugin, readProfilePlugins } from "../profile-plugins.ts"
import { artifactTreeHash } from "./artifact-tree.ts"
import { type Closure, type ClosureDiff, diffClosures } from "./closure.ts"
import { type ExtensionIndexEntry, readExtensionIndex } from "./extension-index.ts"
import { manifestTree } from "./extension-manifest.ts"
import { resolveProfilePlan } from "./profile-plan.ts"

/** Lo que la tarjeta puede decir del plan de una instalación. */
export interface InstallPlanView {
  /** Cierre vigente; ausente si el perfil no tenía un plan resoluble. */
  readonly before?: Closure
  /** Cierre después de añadir el nodo; ausente si no se pudo resolver. */
  readonly after?: Closure
  /** Diff entre antes y después; ausente sin `before`/`after`. */
  readonly diff?: ClosureDiff
  /** `process` si el nodo (o el plan) corre en el proceso; `session` si es de conversación. */
  readonly privilege: "process" | "session"
  /** Motivo por el que el plan no se pudo resolver; la tarjeta sigue siendo decidible. */
  readonly error?: string
  /** Motivo por el que el plan **antes** no se pudo resolver; el después puede ser válido. */
  readonly beforeError?: string
  /** Huella que el `execute` tiene que ver para no instalar algo distinto de lo aprobado. */
  readonly fingerprint?: string
}

export interface InstallPlanOptions {
  readonly store: ExtensionStoreFactory
  readonly profile: string
  readonly manifest: ExtensionManifest
  readonly available: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
  /** Reloj de la entrada sintética del índice; no entra en la huella. */
  readonly now?: () => Date
}

/**
 * Resuelve el plan de la instalación.
 *
 * `undefined` significa que no hay declaración o no hay claves base: sin plan no se inventa una
 * tarjeta de grafo; el despliegue conserva su tarjeta por artefacto.
 */
export async function resolveInstallPlan(
  options: InstallPlanOptions,
): Promise<InstallPlanView | undefined> {
  const store = options.store.forProfile(options.profile)
  const declaration = await store.readDeclaration()
  if (declaration === undefined) return undefined
  let plugins: readonly { readonly id: string; readonly hash?: string }[]
  try {
    const parsed = JSON.parse(declaration)
    plugins = readProfilePlugins(
      typeof parsed === "object" && parsed !== null ? parsed.plugins : undefined,
    )
  } catch (error) {
    return {
      privilege: privilegeOf(options.manifest.mount),
      error: error instanceof Error ? error.message : String(error),
    }
  }
  const indexText = await store.readIndex()
  const index = indexText === undefined ? [] : readExtensionIndex(indexText).entries
  const tree = manifestTree(options.manifest)
  const hash = await artifactTreeHash(tree)
  const createdAt = (options.now ?? (() => new Date()))().toISOString()
  const entry: ExtensionIndexEntry = {
    id: options.manifest.id,
    purpose: options.manifest.purpose,
    hash,
    format: options.manifest.format,
    link: options.manifest.link,
    scope: "profile",
    mount: options.manifest.mount,
    intent: {
      inject: [...options.manifest.consumes],
      provide: [...options.manifest.provides],
    } satisfies ExtensionIntent,
    createdAt,
  }
  let afterPlugins: readonly { readonly id: string; readonly hash?: string }[]
  try {
    const edited = addProfilePlugin(declaration, { id: options.manifest.id, hash })
    afterPlugins = readProfilePlugins(JSON.parse(edited).plugins)
  } catch (error) {
    return {
      privilege: privilegeOf(options.manifest.mount),
      error: error instanceof Error ? error.message : String(error),
    }
  }
  const afterIndex = [...index.filter((item) => item.id !== entry.id), entry]
  let before: Closure | undefined
  let beforeError: string | undefined
  try {
    before = await resolveProfilePlan({
      plugins,
      index,
      available: options.available,
    })
  } catch (error) {
    beforeError = error instanceof Error ? error.message : String(error)
  }
  let after: Closure
  try {
    after = await resolveProfilePlan({
      plugins: afterPlugins,
      index: afterIndex,
      available: options.available,
    })
  } catch (error) {
    return {
      ...(before === undefined ? {} : { before }),
      privilege: privilegeOf(options.manifest.mount),
      error: error instanceof Error ? error.message : String(error),
      ...(beforeError === undefined ? {} : { beforeError }),
    }
  }
  return {
    ...(before === undefined ? {} : { before }),
    after,
    ...(before === undefined ? {} : { diff: diffClosures(before, after) }),
    privilege: privilegeOf(options.manifest.mount, after),
    fingerprint: after.fingerprint,
    ...(beforeError === undefined ? {} : { beforeError }),
  }
}

/** El plan cambió entre la tarjeta y la escritura: no se instala lo que nadie aprobó. */
export function planChangedError(expected: string, actual: string): HarnessError {
  return new HarnessError(
    HarnessErrorCode.CONFLICT,
    `the plan changed since the card was shown (approved ${expected}, resolved ${actual}); ` +
      "ask again before installing",
  )
}

/** `process` para un modo o una superficie; `session` para el árbol de cada conversación. */
function privilegeOf(
  mount: ExtensionMount,
  plan?: Closure,
): "process" | "session" {
  if (mount !== "session") return "process"
  const nodes = plan === undefined ? [] : [...plan.nodes, ...plan.inactive]
  return nodes.some((node) => node.mount !== "session") ? "process" : "session"
}
