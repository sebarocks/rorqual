/**
 * Recolección de los objetos que ninguna raíz referencia (D224, P29).
 *
 * El store es global y content-addressed, así que un objeto puede sobrevivir a la retirada de un
 * perfil. La recolección borra los objetos que **ninguna raíz** nombra:
 *
 * - el índice de cada perfil, que es la declaración instalada;
 * - el cierre aprobado de cada perfil, por si el índice cambió y el cierre todavía lo referencia;
 * - los planes de las sesiones vivas del proceso, que pueden usar un árbol que el perfil ya retiró.
 *
 * Si una raíz no se puede leer, **no se borra nada**: una recolección con raíces incompletas
 * rompería una sesión viva (C3). Otro proceso con sesiones vivas no es una raíz conocida desde aquí;
 * es el límite que D224 documenta y que `profile --gc` avisa.
 */
import type { ExtensionStoreFactory } from "../contracts.ts"
import type { Closure } from "./closure.ts"
import { readExtensionIndex } from "./extension-index.ts"
import { readApprovedClosureHashes } from "./profile-plan.ts"

/** Lo que la recolección retiró y lo que conservó, para el rastro. */
export interface GcResult {
  readonly removed: readonly string[]
  readonly kept: readonly string[]
}

/** Opciones de la recolección. */
export interface GcOptions {
  /** Factory del despliegue; el store global es `objects`. */
  readonly store: ExtensionStoreFactory
  /** Planes de las sesiones vivas de este proceso. */
  readonly live?: readonly Closure[]
}

/**
 * Recolecta los objetos no referenciados.
 *
 * Un fallo al leer un índice o un cierre aborta la recolección con el error, antes de borrar nada.
 */
export async function collectArtifacts(options: GcOptions): Promise<GcResult> {
  const roots = new Set<string>()
  const profiles = await options.store.profiles()
  for (const name of profiles) {
    const profile = options.store.forProfile(name)
    const index = await profile.readIndex()
    if (index !== undefined) {
      for (const entry of readExtensionIndex(index).entries) roots.add(entry.hash)
    }
    const closure = await profile.readClosure()
    if (closure !== undefined) {
      for (const hash of readApprovedClosureHashes(closure)) roots.add(hash)
    }
  }
  for (const plan of options.live ?? []) {
    for (const node of [...plan.nodes, ...plan.inactive]) {
      if (node.hash !== undefined) roots.add(node.hash)
    }
  }
  const objects = await options.store.objects.list()
  const removed: string[] = []
  const kept: string[] = []
  for (const hash of objects) {
    if (roots.has(hash)) {
      kept.push(hash)
      continue
    }
    await options.store.objects.removeTree(hash)
    removed.push(hash)
  }
  return { removed, kept }
}
