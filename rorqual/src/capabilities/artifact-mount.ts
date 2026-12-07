/**
 * Montaje de un artefacto desde su árbol (D210).
 *
 * El módulo importado se envuelve en un componente que publica `artifact`: la función con la que el
 * artefacto lee sus archivos por ruta relativa. El envoltorio es **por artefacto**, así que dos nodos
 * no comparten espacio de claves y una ruta nunca es una ruta del home (D210).
 *
 * El importador es la costura que permite probar el montaje sin ejecutar código generado: recibe el
 * módulo que el host resolvió y devuelve el componente envuelto. El loader lo normaliza después; un
 * componente ya normalizado se devuelve tal cual.
 */
import {
  type Component,
  type Context,
  type ModuleImporter,
  normalizeComponent,
} from "../contracts.ts"
import type { ArtifactTree } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { readArtifactFile } from "./artifact-tree.ts"

/** Lee un archivo del árbol por su ruta relativa; falla cerrado si la clave no existe. */
export function artifactReader(tree: ArtifactTree): (key: string) => string {
  return (key: string) => {
    if (typeof key !== "string" || key.length === 0) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "ctx.artifact requires a non-empty relative path",
      )
    }
    const content = readArtifactFile(tree, key)
    if (content === undefined) {
      throw new HarnessError(
        HarnessErrorCode.NOT_FOUND,
        `the artifact does not contain "${key}"`,
      )
    }
    return content
  }
}

/**
 * Envuelve un componente para que `ctx.artifact(ruta)` lea el árbol del artefacto.
 *
 * `artifact` no es una key del registro: si lo fuera, dos artefactos del mismo árbol de sesión
 * chocarían al publicarla. El envoltorio entrega al artefacto un **contexto derivado** que resuelve
 * `artifact` a su lector y delega todo lo demás en el contexto real, así que cada artefacto tiene su
 * propio espacio de rutas sin tocar el registro compartido.
 */
export function withArtifactKey(component: Component, tree: ArtifactTree): Component {
  const read = artifactReader(tree)
  return {
    ...component,
    apply: (ctx, config) => component.apply(artifactContext(ctx, read), config),
  }
}

/** Contexto del artefacto: `artifact` es una propiedad del proxy, no una key publicada. */
function artifactContext(ctx: Context, read: (key: string) => string): Context {
  return new Proxy(ctx, {
    get(target, property, receiver) {
      if (property === "artifact") return read
      return Reflect.get(target, property, receiver)
    },
  })
}

/**
 * Importador que envuelve cada módulo con el árbol de su entrada.
 *
 * `trees` va de la URL del módulo a su árbol; el host la rellena antes de reconciliar. Una URL sin
 * árbol se importa sin envolver: es lo que permite montar componentes que no son artefactos con el
 * mismo loader.
 */
export function artifactImporter(
  trees: ReadonlyMap<string, ArtifactTree>,
  base?: ModuleImporter,
): ModuleImporter {
  const load = base ?? ((url: string) => import(url))
  return async (url) => {
    const module = await load(url)
    const tree = trees.get(url)
    if (tree === undefined) return module
    return withArtifactKey(await normalizeComponent(module) as unknown as Component, tree)
  }
}
