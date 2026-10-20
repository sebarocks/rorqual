/**
 * Mapa de especificadores para correr la suite bajo Node.
 *
 * Deno resuelve `@std/assert` y los paquetes del workspace con su propio import map; Node no.
 * En vez de duplicar ese mapa a mano, se lee el grafo real de Deno (`deno info --json`) sobre un
 * entrypoint sintético que importa todo lo que la suite toca, y se traduce a dos tablas:
 *
 * - `bare`: especificador desnudo → URL resuelta (http para JSR, file para el workspace).
 * - `local`: URL → archivo en disco. Los módulos JSR viven en la caché de Deno sin extensión, así
 *   que el loader los sirve él mismo con formato `module-typescript`.
 *
 * Solo se registran especificadores **desnudos**: un `./errors.ts` de un módulo de la caché tiene
 * que resolver contra su propia URL https, no contra el `./errors.ts` de otro paquete.
 */
import { execFileSync } from "node:child_process"
import { writeFileSync } from "node:fs"
import { pathToFileURL } from "node:url"

/** ¿El especificador lo resuelve el import map y no la ruta relativa del padre? */
function isBare(specifier) {
  return !(
    specifier.startsWith(".") ||
    specifier.startsWith("/") ||
    specifier.startsWith("file:") ||
    specifier.startsWith("http:") ||
    specifier.startsWith("https:") ||
    specifier.startsWith("node:") ||
    specifier.startsWith("data:")
  )
}

/**
 * Construye las tablas a partir de un entrypoint que importa todo lo que la suite necesita.
 * El archivo sintético se escribe en `scratch` (ignorado por git) para no ensuciar el árbol.
 */
export function buildMap({ entry, imports, cwd }) {
  writeFileSync(
    entry,
    imports.map((path) => `import ${JSON.stringify(pathToFileURL(path).href)}\n`).join(""),
  )
  const json = execFileSync("deno", ["info", "--json", entry], {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  })
  const graph = JSON.parse(json)
  const bare = {}
  const local = {}
  for (const mod of graph.modules ?? []) {
    if (mod.local) local[mod.specifier] = mod.local
    for (const dep of mod.dependencies ?? []) {
      const resolved = dep.code?.specifier ?? dep.type?.specifier
      if (resolved && isBare(dep.specifier)) bare[dep.specifier] = resolved
    }
  }
  for (const [from, to] of Object.entries(graph.redirects ?? {})) {
    if (isBare(from)) bare[from] = to
  }
  // Un especificador `jsr:` puede apuntar a otro: se sigue la cadena hasta la URL final.
  for (const key of Object.keys(bare)) {
    let value = bare[key]
    for (let hops = 0; hops < 5 && bare[value] && bare[value] !== value; hops++) value = bare[value]
    bare[key] = value
  }
  return { bare, local }
}
