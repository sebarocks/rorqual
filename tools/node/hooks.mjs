/**
 * Hooks de resolución y carga para correr la suite en Node.
 *
 * `resolve` traduce los especificadores desnudos con la tabla del grafo de Deno. `load` sirve los
 * módulos de la caché de Deno, que no tienen extensión y por eso Node no podría tipar: se declaran
 * `module-typescript` y se entrega su fuente tal cual.
 */
import { readFile } from "node:fs/promises"

let bare = {}
let local = {}

export function initialize(data) {
  bare = data.bare
  local = data.local
}

export function resolve(specifier, context, next) {
  const target = bare[specifier]
  if (target !== undefined) {
    return { url: target, shortCircuit: true }
  }
  return next(specifier, context)
}

export async function load(url, context, next) {
  const file = local[url]
  if (file !== undefined) {
    const source = await readFile(file, "utf8")
    // Un catálogo A2UI es un documento JSON: se sirve con su formato, no como TypeScript.
    if (file.endsWith(".json")) {
      return { format: "json", source, shortCircuit: true }
    }
    return {
      format: "module-typescript",
      source,
      shortCircuit: true,
    }
  }
  return next(url, context)
}
