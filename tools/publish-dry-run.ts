/**
 * Ensayo de publicación JSR: `deno publish --dry-run` por paquete del mapa, en orden de
 * dependencias y sin flags de slow types.
 *
 * P61 quedó cerrada: el arnés ya no usa la ampliación global de tipos, así que los nueve paquetes
 * pasan el dry-run sin `--allow-slow-types`.
 *
 *   deno task publish:dry-run
 *
 * No publica nada: solo valida manifiestos, tipos y la lista de archivos de cada artefacto.
 */
import { JSR_PACKAGES } from "./packages.ts"

const root = new URL("../", import.meta.url).pathname

for (const spec of JSR_PACKAGES) {
  console.log(`publish --dry-run ${spec.name}`)
  const result = new Deno.Command(Deno.execPath(), {
    args: [
      "publish",
      "--dry-run",
      "--no-lock",
      "--allow-dirty",
    ],
    cwd: `${root}${spec.dir}`,
    stdout: "inherit",
    stderr: "inherit",
  }).outputSync()
  if (!result.success) {
    console.error(`publish --dry-run ${spec.name}: failed with ${result.code}`)
    Deno.exit(result.code)
  }
}

console.log(`publish --dry-run: ${JSR_PACKAGES.length} JSR packages ok`)
