/**
 * Ensayo de publicación JSR: `deno publish --dry-run` por paquete del mapa, en orden de
 * dependencias y con la política de slow types (D313, D314, P61).
 *
 * `@rorqual/harness` necesita `--allow-slow-types` por el módulo ambiental de `@rorqual/stroma` (P61).
 * `@rorqual/providers` ya declara sus tipos públicos y pasaría sin el flag, pero el release lo
 * publica igual con el flag por política mientras P61 siga abierta. El resto publica sin el flag.
 *
 *   deno task publish:dry-run
 *
 * No publica nada: solo valida manifiestos, tipos y la lista de archivos de cada artefacto.
 */
import { JSR_PACKAGES } from "./packages.ts"

const root = new URL("../", import.meta.url).pathname

/** Paquetes con `--allow-slow-types` en el release. */
const SLOW_TYPE_PACKAGES: ReadonlySet<string> = new Set([
  "@rorqual/harness",
  "@rorqual/providers",
])

for (const spec of JSR_PACKAGES) {
  const slowTypes = SLOW_TYPE_PACKAGES.has(spec.name)
  console.log(`publish --dry-run ${spec.name}${slowTypes ? " (--allow-slow-types)" : ""}`)
  const result = new Deno.Command(Deno.execPath(), {
    args: [
      "publish",
      "--dry-run",
      "--no-lock",
      "--allow-dirty",
      ...(slowTypes ? ["--allow-slow-types"] : []),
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
