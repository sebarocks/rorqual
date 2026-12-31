/**
 * Procedimiento de release de la familia (`distribucion.md` §7, invariante 5).
 *
 *   deno task release --dry-run     # ensayo completo: chequeos, build y dry-runs
 *   deno task release               # publica JSR y npm desde el tag vX.Y.Z
 *
 * El script es el único procedimiento: no se publica un paquete suelto a mano. Publica en orden de
 * dependencias y con el token del entorno cuando existe; sin token deja que Deno y npm usen su
 * autenticación interactiva u OIDC.
 *
 * En modo publicación exige un árbol limpio y el tag anotado `vX.Y.Z` sobre `HEAD`. El ensayo
 * (`--dry-run`) omite esas dos exigencias para poder correr antes del tag.
 *
 * Variables: `JSR_TOKEN` y `NPM_TOKEN`. Nunca se leen del repositorio.
 */
import { HARNESS_VERSION } from "../rorqual/mod.ts"
import { FAMILY_VERSION, JSR_PACKAGES, NPM_PACKAGES, PACKAGES } from "./packages.ts"

const root = new URL("../", import.meta.url).pathname
const tag = `v${FAMILY_VERSION}`

const args = new Set(Deno.args)
const dryRun = args.has("--dry-run")
const jsrOnly = args.has("--jsr-only")
const npmOnly = args.has("--npm-only")
const skipBuild = args.has("--skip-build")
const skipSmoke = args.has("--skip-smoke")
const skipDryRun = args.has("--skip-dry-run")

if (jsrOnly && npmOnly) throw new Error("--jsr-only and --npm-only are mutually exclusive")

/** Caché de npm dentro del repositorio: el release no escribe en el home si no hace falta. */
const npmToken = Deno.env.get("NPM_TOKEN")
const npmEnvironment = {
  ...Deno.env.toObject(),
  npm_config_cache: `${root}.scratch/npm-cache`,
  npm_config_audit: "false",
  npm_config_fund: "false",
  ...(npmToken === undefined ? {} : { NODE_AUTH_TOKEN: npmToken }),
}

function run(command: string, commandArgs: readonly string[], cwd = root): void {
  const result = new Deno.Command(command, {
    args: [...commandArgs],
    cwd,
    env: command === "npm" ? npmEnvironment : undefined,
    stdout: "inherit",
    stderr: "inherit",
  }).outputSync()
  if (!result.success) {
    throw new Error(`${command} ${commandArgs.join(" ")} failed with ${result.code}`)
  }
}

function capture(command: string, commandArgs: readonly string[], cwd = root): string {
  const result = new Deno.Command(command, {
    args: [...commandArgs],
    cwd,
    stdout: "piped",
    stderr: "piped",
  }).outputSync()
  if (!result.success) {
    throw new Error(
      `${command} ${commandArgs.join(" ")} failed: ${new TextDecoder().decode(result.stderr)}`,
    )
  }
  return new TextDecoder().decode(result.stdout).trim()
}

function assertTag(): void {
  let actual: string
  try {
    actual = capture("git", ["describe", "--tags", "--exact-match", "HEAD"])
  } catch {
    throw new Error(`HEAD is not tagged; create the annotated tag ${tag} before publishing`)
  }
  if (actual !== tag) throw new Error(`HEAD is tagged ${actual}, expected ${tag}`)
}

function assertCleanTree(): void {
  const status = capture("git", ["status", "--porcelain"])
  if (status !== "") throw new Error(`working tree is not clean:\n${status}`)
}

/** Si la versión ya está en JSR, el publish la omite. */
async function alreadyPublishedJsr(spec: (typeof JSR_PACKAGES)[number]): Promise<boolean> {
  const response = await fetch(`https://jsr.io/${spec.name}/meta.json`)
  if (response.status === 404) return false
  if (!response.ok) {
    throw new Error(`JSR ${spec.name}: metadata request failed with ${response.status}`)
  }
  const metadata = await response.json() as { versions?: Record<string, unknown> }
  return metadata.versions?.[FAMILY_VERSION] !== undefined
}

/** Si la versión ya está en npm, el publish la omite. */
async function alreadyPublishedNpm(spec: (typeof NPM_PACKAGES)[number]): Promise<boolean> {
  const url = `https://registry.npmjs.org/${encodeURIComponent(spec.name)}/${FAMILY_VERSION}`
  const response = await fetch(url)
  if (response.status === 404) return false
  if (!response.ok) {
    throw new Error(`npm ${spec.name}: metadata request failed with ${response.status}`)
  }
  return true
}

async function publishJsr(): Promise<void> {
  const token = Deno.env.get("JSR_TOKEN")
  for (const spec of JSR_PACKAGES) {
    if (await alreadyPublishedJsr(spec)) {
      console.log(`JSR publish ${spec.name}: ${FAMILY_VERSION} already published, skip`)
      continue
    }
    console.log(`JSR publish ${spec.name}`)
    run(Deno.execPath(), [
      "publish",
      "--no-lock",
      ...(token === undefined ? [] : ["--token", token]),
    ], `${root}${spec.dir}`)
  }
}

async function publishNpm(): Promise<void> {
  for (const spec of NPM_PACKAGES) {
    if (await alreadyPublishedNpm(spec)) {
      console.log(`npm publish ${spec.name}: ${FAMILY_VERSION} already published, skip`)
      continue
    }
    console.log(`npm publish ${spec.name}`)
    run("npm", ["publish", "--access", "public"], `${root}${spec.dir}`)
  }
}

async function dryRunJsr(): Promise<void> {
  const token = Deno.env.get("JSR_TOKEN")
  for (const spec of JSR_PACKAGES) {
    if (await alreadyPublishedJsr(spec)) {
      console.log(`JSR dry-run ${spec.name}: ${FAMILY_VERSION} already published, skip`)
      continue
    }
    console.log(`JSR dry-run ${spec.name}`)
    run(Deno.execPath(), [
      "publish",
      "--dry-run",
      "--no-lock",
      "--allow-dirty",
      ...(token === undefined ? [] : ["--token", token]),
    ], `${root}${spec.dir}`)
  }
}

async function dryRunNpm(): Promise<void> {
  for (const spec of NPM_PACKAGES) {
    if (await alreadyPublishedNpm(spec)) {
      console.log(`npm dry-run ${spec.name}: ${FAMILY_VERSION} already published, skip`)
      continue
    }
    console.log(`npm dry-run ${spec.name}`)
    run("npm", ["publish", "--dry-run", "--access", "public"], `${root}${spec.dir}`)
  }
}

if (HARNESS_VERSION !== FAMILY_VERSION) {
  throw new Error(`HARNESS_VERSION ${HARNESS_VERSION} does not match the family ${FAMILY_VERSION}`)
}
console.log(
  `release ${tag}: ${PACKAGES.length} packages (${JSR_PACKAGES.length} JSR, ` +
    `${NPM_PACKAGES.length} npm)${dryRun ? " — dry run" : ""}`,
)

if (dryRun) {
  console.log("dry run: skipping tag and clean-tree checks")
} else {
  assertCleanTree()
  assertTag()
}

if (!skipBuild) run(Deno.execPath(), ["task", "build:npm"])
if (!skipSmoke) run(Deno.execPath(), ["task", "smoke:artifacts"])
if (!skipDryRun) {
  if (!npmOnly) await dryRunJsr()
  if (!jsrOnly) await dryRunNpm()
}

if (dryRun) {
  console.log(`release ${tag}: dry run complete; nothing was published`)
  Deno.exit(0)
}

if (!npmOnly) await publishJsr()
if (!jsrOnly) await publishNpm()

console.log(`release ${tag}: publish pass complete`)
