/**
 * Comprueba que la familia publica una sola versión (M14.10, D312, distribucion.md §6).
 *
 * Cada manifiesto del mapa declara la misma versión que `HARNESS_VERSION`. Los paquetes web son
 * opcionales para el arnés, pero no para el invariante: un cliente de otra versión puede romper el
 * protocolo de assets, y el descubrimiento falla cerrado cuando no coincide.
 *
 * Vive fuera de la suite compartida a propósito: la suite corre también bajo Node, y el runner de
 * Node no soporta la importación JSON con atributos que sí usa este chequeo de Deno. `verify` lo
 * ejecuta antes de las pruebas.
 */
import { HARNESS_VERSION } from "../rorqual/mod.ts"
import core from "../stroma/packages/core/deno.json" with { type: "json" }
import harness from "../rorqual/deno.json" with { type: "json" }
import launcher from "../launcher/deno.json" with { type: "json" }
import sandbox from "../sandbox/deno.json" with { type: "json" }
import deno from "../hosts/deno/deno.json" with { type: "json" }
import node from "../hosts/node/deno.json" with { type: "json" }
import bun from "../hosts/bun/deno.json" with { type: "json" }
import platformDeno from "../platforms/deno/deno.json" with { type: "json" }
import platformNode from "../platforms/node/deno.json" with { type: "json" }
import platformBun from "../platforms/bun/deno.json" with { type: "json" }
import llmOpenai from "../plugins/llm-openai/deno.json" with { type: "json" }
import llmOpenrouter from "../plugins/llm-openrouter/deno.json" with { type: "json" }
import llmAnthropic from "../plugins/llm-anthropic/deno.json" with { type: "json" }
import llmGoogle from "../plugins/llm-google/deno.json" with { type: "json" }
import webBasic from "../web/basic/deno.json" with { type: "json" }
import webA2ui from "../web/a2ui/deno.json" with { type: "json" }
import { version as webBasicVersion } from "../web/basic/mod.ts"
import { version as webA2uiVersion } from "../web/a2ui/mod.ts"

// Los `package.json` se leen como texto: un import JSON haría que Deno tratara sus `dependencies`
// como paquetes npm del workspace y fallara antes de publicar nada.
const webBasicPackage = JSON.parse(
  await Deno.readTextFile(new URL("../web/basic/package.json", import.meta.url)),
) as PackageManifest
const webA2uiPackage = JSON.parse(
  await Deno.readTextFile(new URL("../web/a2ui/package.json", import.meta.url)),
) as PackageManifest

interface PackageManifest {
  readonly version?: string
  readonly dependencies?: Readonly<Record<string, string>>
}

const manifests: ReadonlyArray<readonly [string, { readonly version?: string }]> = [
  ["stroma/packages/core/deno.json", core],
  ["rorqual/deno.json", harness],
  ["launcher/deno.json", launcher],
  ["sandbox/deno.json", sandbox],
  ["hosts/deno/deno.json", deno],
  ["hosts/node/deno.json", node],
  ["hosts/bun/deno.json", bun],
  ["platforms/deno/deno.json", platformDeno],
  ["platforms/node/deno.json", platformNode],
  ["platforms/bun/deno.json", platformBun],
  ["plugins/llm-openai/deno.json", llmOpenai],
  ["plugins/llm-openrouter/deno.json", llmOpenrouter],
  ["plugins/llm-anthropic/deno.json", llmAnthropic],
  ["plugins/llm-google/deno.json", llmGoogle],
  ["web/basic/deno.json", webBasic],
  ["web/a2ui/deno.json", webA2ui],
  ["web/basic/package.json", webBasicPackage],
  ["web/a2ui/package.json", webA2uiPackage],
]

const mismatched = manifests.filter(([, manifest]) => manifest.version !== HARNESS_VERSION)
for (const [file, manifest] of mismatched) {
  console.error(
    `${file}: version ${
      String(manifest.version)
    } does not match HARNESS_VERSION ${HARNESS_VERSION}`,
  )
}
if (mismatched.length > 0) Deno.exit(1)

// El `version` exportado es el que el descubrimiento compara; el manifiesto no basta.
const exported = [
  ["web/basic/mod.ts", webBasicVersion],
  ["web/a2ui/mod.ts", webA2uiVersion],
] as const
for (const [file, version] of exported) {
  if (version !== HARNESS_VERSION) {
    console.error(`${file}: version ${version} does not match HARNESS_VERSION ${HARNESS_VERSION}`)
    Deno.exit(1)
  }
}

// Los `imports` `jsr:` y las `dependencies` npm de los paquetes web fijan la versión de la familia;
// si uno sube sin el otro, el paquete publicado resolvería una versión distinta a la que el
// descubrimiento exige.
for (
  const [file, manifest] of [
    ["web/basic/deno.json", webBasic],
    ["web/a2ui/deno.json", webA2ui],
  ] as const
) {
  for (const [name, specifier] of Object.entries(manifest.imports ?? {})) {
    if (!specifier.endsWith(`@${HARNESS_VERSION}`)) {
      console.error(`${file}: import "${name}" is ${specifier}, not @${HARNESS_VERSION}`)
      Deno.exit(1)
    }
  }
}
for (
  const [file, manifest] of [
    ["web/basic/package.json", webBasicPackage],
    ["web/a2ui/package.json", webA2uiPackage],
  ] as const
) {
  for (const [name, version] of Object.entries(manifest.dependencies ?? {})) {
    if (version !== HARNESS_VERSION) {
      console.error(`${file}: dependency "${name}" is ${version}, not ${HARNESS_VERSION}`)
      Deno.exit(1)
    }
  }
}

console.log(`HARNESS_VERSION ${HARNESS_VERSION}: ${manifests.length} manifests ok`)
