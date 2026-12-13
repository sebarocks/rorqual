/**
 * Comprueba que la familia publica una sola versión y que los manifiestos del mapa coinciden
 * (M14.10, D313, `distribucion.md` §6).
 *
 * El mapa vive en [`packages.ts`](packages.ts): es la misma fuente que usa el build npm. Cada
 * paquete declara la versión de `HARNESS_VERSION`; los `deno.json` y los `package.json` dicen a qué
 * registros va, qué subpaths exportan y qué dependencias exactas arrastran. Un paquete cuya ausencia
 * es deliberada (`distribucion.md` §5) declara `"publish": false` y el chequeo lo exige.
 *
 * Vive fuera de la suite compartida a propósito: la suite corre también bajo Node, y este chequeo
 * solo tiene sentido en Deno, que es donde se publica a JSR.
 */
import { HARNESS_VERSION } from "../rorqual/mod.ts"
import { FAMILY_REPOSITORY, FAMILY_VERSION, PACKAGES } from "./packages.ts"

interface DenoManifest {
  readonly name?: string
  readonly version?: string
  readonly license?: string
  readonly exports?: string | Readonly<Record<string, string>>
  readonly publish?: false | { readonly exclude?: readonly string[] }
}

interface NpmManifest {
  readonly name?: string
  readonly version?: string
  readonly description?: string
  readonly license?: string
  readonly type?: string
  readonly repository?: { readonly url?: string }
  readonly exports?: Readonly<Record<string, unknown>>
  readonly dependencies?: Readonly<Record<string, string>>
  readonly optionalDependencies?: Readonly<Record<string, string>>
  readonly peerDependencies?: Readonly<Record<string, string>>
  readonly peerDependenciesMeta?: Readonly<Record<string, { readonly optional?: boolean }>>
  readonly files?: readonly string[]
  readonly engines?: { readonly node?: string }
  readonly bin?: Readonly<Record<string, string>>
  readonly publishConfig?: { readonly access?: string }
}

const failures: string[] = []

function fail(message: string): void {
  failures.push(message)
}

function assertEqual(file: string, field: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) fail(`${file}: ${field} is ${a}, expected ${e}`)
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await Deno.readTextFile(path)) as T
}

function exportKeys(exports: DenoManifest["exports"]): string[] {
  if (exports === undefined) return []
  return typeof exports === "string" ? ["."] : Object.keys(exports)
}

/** Los destinos de `exports`, para comprobar que el fuente publicado no apunta a la nada. */
function exportTargets(exports: DenoManifest["exports"]): string[] {
  if (exports === undefined) return []
  return typeof exports === "string" ? [exports] : Object.values(exports)
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await Deno.stat(path)).isFile
  } catch {
    return false
  }
}

/** Los subpaths que el paquete declara, siempre con `"."`. */
function expectedSubpaths(spec: (typeof PACKAGES)[number]): string[] {
  return [".", ...(spec.subpaths ?? [])]
}

if (HARNESS_VERSION !== FAMILY_VERSION) {
  fail(`HARNESS_VERSION ${HARNESS_VERSION} does not match the map version ${FAMILY_VERSION}`)
}

for (const spec of PACKAGES) {
  const denoFile = `${spec.dir}/deno.json`
  const deno = await readJson<DenoManifest>(denoFile)
  assertEqual(denoFile, "name", deno.name, spec.name)
  assertEqual(denoFile, "version", deno.version, HARNESS_VERSION)
  assertEqual(denoFile, "license", deno.license, "MIT")
  assertEqual(denoFile, "exports", exportKeys(deno.exports), expectedSubpaths(spec))
  for (const target of exportTargets(deno.exports)) {
    const path = `${spec.dir}/${target.replace(/^\.\//, "")}`
    if (!(await isFile(path))) fail(`${denoFile}: export target ${target} does not exist`)
  }
  if (spec.jsr && !(await isFile(`${spec.dir}/README.md`))) {
    fail(`${spec.dir}: published to JSR, so it needs a README.md`)
  }

  // La ausencia deliberada de un registro no es un olvido: se declara y se verifica.
  if (spec.jsr) {
    if (deno.publish === false) fail(`${denoFile}: publishes to JSR but declares publish: false`)
    if (
      deno.publish !== false &&
      deno.publish?.exclude?.some((pattern) => pattern.includes("tests")) !== true
    ) {
      fail(`${denoFile}: publish.exclude must keep tests out of the JSR artifact`)
    }
  } else if (deno.publish !== false) {
    fail(`${denoFile}: not published to JSR, so it must declare "publish": false`)
  }

  if (!spec.npm) continue

  const npmFile = `${spec.dir}/package.json`
  const npm = await readJson<NpmManifest>(npmFile)
  assertEqual(npmFile, "name", npm.name, spec.name)
  assertEqual(npmFile, "version", npm.version, HARNESS_VERSION)
  assertEqual(npmFile, "license", npm.license, "MIT")
  assertEqual(npmFile, "type", npm.type, "module")
  if (typeof npm.description !== "string" || npm.description.length === 0) {
    fail(`${npmFile}: missing description`)
  }
  if (typeof npm.repository?.url !== "string" || npm.repository.url.length === 0) {
    fail(`${npmFile}: missing repository.url`)
  } else if (npm.repository.url !== FAMILY_REPOSITORY) {
    fail(`${npmFile}: repository.url is ${npm.repository.url}, expected ${FAMILY_REPOSITORY}`)
  }
  assertEqual(npmFile, "exports", Object.keys(npm.exports ?? {}), expectedSubpaths(spec))
  assertEqual(npmFile, "dependencies", npm.dependencies ?? {}, spec.npmDependencies ?? {})
  assertEqual(
    npmFile,
    "optionalDependencies",
    npm.optionalDependencies ?? {},
    spec.npmOptionalDependencies ?? {},
  )
  assertEqual(npmFile, "peerDependencies", npm.peerDependencies ?? {}, {})
  assertEqual(npmFile, "peerDependenciesMeta", npm.peerDependenciesMeta ?? {}, {})
  assertEqual(npmFile, "bin", npm.bin ?? {}, spec.bin ?? {})
  assertEqual(npmFile, "engines", npm.engines?.node, ">=24")
  assertEqual(npmFile, "publishConfig.access", npm.publishConfig?.access, "public")
  const expectedFile = "dist/"
  if (npm.files?.includes(expectedFile) !== true) {
    fail(`${npmFile}: files must include ${expectedFile}`)
  }
  if (npm.files?.includes("README.md") !== true) {
    fail(`${npmFile}: files must include README.md`)
  }
  if (npm.files?.includes("LICENSE") !== true) {
    fail(`${npmFile}: files must include LICENSE`)
  }
}

if (failures.length > 0) {
  for (const message of failures) console.error(message)
  Deno.exit(1)
}

console.log(
  `HARNESS_VERSION ${HARNESS_VERSION}: ${PACKAGES.length} packages ok ` +
    `(${PACKAGES.filter((spec) => spec.jsr).length} JSR, ` +
    `${PACKAGES.filter((spec) => spec.npm).length} npm)`,
)
