/**
 * Smoke del artefacto npm: empaqueta, instala en un directorio limpio y ejecuta lo publicado.
 *
 *   deno task smoke:artifacts
 *
 * No toca el workspace salvo `.scratch/artifact-smoke`. Requiere `build:npm` previo. Comprueba lo
 * que un dry-run no ve: que el tarball se instale, que los addons web importen en Node (Node no
 * procesa TypeScript dentro de `node_modules`), que el CLI base no anuncie modos que no tiene y que
 * un consumidor TypeScript resuelva las declaraciones sin `skipLibCheck`.
 */
import { FAMILY_VERSION, NPM_PACKAGES } from "./packages.ts"

const root = new URL("../", import.meta.url).pathname
const smokeRoot = `${root}.scratch/artifact-smoke`
const tarballs = `${smokeRoot}/tarballs`
const npmEnvironment = {
  ...Deno.env.toObject(),
  npm_config_cache: `${root}.scratch/npm-cache`,
  npm_config_audit: "false",
  npm_config_fund: "false",
}

function run(
  command: string,
  args: readonly string[],
  options: { cwd?: string; capture?: boolean } = {},
): string {
  const result = new Deno.Command(command, {
    args: [...args],
    cwd: options.cwd ?? root,
    env: command === "npm" ? npmEnvironment : undefined,
    stdout: options.capture ? "piped" : "inherit",
    stderr: options.capture ? "piped" : "inherit",
  }).outputSync()
  if (!result.success) {
    const detail = options.capture ? new TextDecoder().decode(result.stderr) : ""
    throw new Error(`${command} ${args.join(" ")} failed with ${result.code}\n${detail}`)
  }
  return options.capture ? new TextDecoder().decode(result.stdout) : ""
}

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(message)
}

async function writePackage(path: string, content: unknown): Promise<void> {
  await Deno.writeTextFile(path, `${JSON.stringify(content, null, 2)}\n`)
}

async function pack(): Promise<readonly string[]> {
  await Deno.mkdir(tarballs, { recursive: true })
  const paths: string[] = []
  for (const spec of NPM_PACKAGES) {
    run("npm", ["pack", "--silent", "--pack-destination", tarballs], {
      cwd: `${root}${spec.dir}`,
    })
  }
  for await (const entry of Deno.readDir(tarballs)) {
    if (entry.isFile && entry.name.endsWith(".tgz")) paths.push(`${tarballs}/${entry.name}`)
  }
  return paths.sort()
}

async function install(directory: string, files: readonly string[]): Promise<void> {
  await Deno.mkdir(directory, { recursive: true })
  await writePackage(`${directory}/package.json`, { private: true, type: "module" })
  run("npm", ["install", "--no-audit", "--no-fund", ...files], { cwd: directory })
}

function cli(directory: string, args: readonly string[]): string {
  return run("./node_modules/.bin/rorqual", args, { cwd: directory, capture: true })
}

async function main(): Promise<void> {
  try {
    await Deno.remove(smokeRoot, { recursive: true })
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error
  }
  await Deno.mkdir(smokeRoot, { recursive: true })

  console.log("artifact smoke: pack")
  const files = await pack()
  assert(files.length === NPM_PACKAGES.length, `expected ${NPM_PACKAGES.length} tarballs`)
  const web = files.filter((file) => file.includes("rorqual-web-"))
  const base = files.filter((file) => !file.includes("rorqual-web-"))
  assert(web.length === 2, "expected the two web tarballs")

  console.log("artifact smoke: install with web")
  const full = `${smokeRoot}/app`
  await install(full, files)
  run("node", [
    "--input-type=module",
    "-e",
    'const b = await import("@rorqual/web-basic");' +
    'const a = await import("@rorqual/web-a2ui");' +
    `if (b.version !== "${FAMILY_VERSION}" || a.version !== "${FAMILY_VERSION}") ` +
    'throw new Error("bad addon version");' +
    'if (b.mode.name !== "web-basic" || a.mode.name !== "web-a2ui") throw new Error("bad mode");' +
    'console.log("addons ok")',
  ], { cwd: full })
  const fullModes = cli(full, ["--list-modes"])
  assert(fullModes.includes("web-basic"), "web-basic missing from --list-modes")
  assert(fullModes.includes("web-a2ui"), "web-a2ui missing from --list-modes")
  assert(!fullModes.includes("no instalado"), "--list-modes reports a missing addon")
  const version = cli(full, ["--version"]).trim()
  assert(version.endsWith(FAMILY_VERSION), `unexpected --version: ${version}`)

  console.log("artifact smoke: install without web")
  const bare = `${smokeRoot}/app-base`
  await install(bare, base)
  const bareModes = cli(bare, ["--list-modes"])
  assert(
    bareModes.includes("no instalado") && bareModes.includes("web-basic"),
    "--list-modes must show the installation hint for missing addons",
  )
  assert(!cli(bare, ["--help"]).includes("web-basic"), "--help announces an addon that is missing")

  console.log("artifact smoke: TypeScript consumer")
  const tsc = `${root}.scratch/npm-build/node_modules/typescript/bin/tsc`
  try {
    await Deno.stat(tsc)
  } catch {
    throw new Error("typescript toolchain missing; run build:npm first")
  }
  await Deno.writeTextFile(
    `${full}/consumer.ts`,
    [
      'import { HARNESS_VERSION } from "@rorqual/harness"',
      'import { createNodeHarness, VERSION as NODE_VERSION } from "@rorqual/harness-node"',
      'import { createBunHarness, VERSION as BUN_VERSION } from "@rorqual/harness-node/bun"',
      'import { providerDeployment } from "@rorqual/providers"',
      'import { openAiProvider } from "@rorqual/providers/openai"',
      'import { openRouterChatDialect } from "@rorqual/providers/openrouter"',
      'import { anthropicMessagesDialect } from "@rorqual/providers/anthropic"',
      'import { connectGoogle } from "@rorqual/providers/google"',
      "",
      "console.log(HARNESS_VERSION, NODE_VERSION, BUN_VERSION, createNodeHarness, createBunHarness)",
      "console.log(providerDeployment, openAiProvider, openRouterChatDialect, anthropicMessagesDialect, connectGoogle)",
      "",
    ].join("\n"),
  )
  await writePackage(`${full}/tsconfig.json`, {
    compilerOptions: {
      target: "ES2022",
      module: "NodeNext",
      moduleResolution: "NodeNext",
      strict: true,
      skipLibCheck: false,
      noEmit: true,
    },
    files: ["consumer.ts"],
  })
  run("node", [tsc, "-p", "tsconfig.json"], { cwd: full })

  if (Deno.env.get("SKIP_BUN") !== "1") {
    console.log("artifact smoke: Bun subpath")
    run("bun", [
      "-e",
      'import { createBunHarness, VERSION } from "@rorqual/harness-node/bun";' +
      `if (VERSION !== "${FAMILY_VERSION}" || typeof createBunHarness !== "function") ` +
      'throw new Error("bad bun");',
    ], { cwd: full })
  }

  console.log("artifact smoke: ok")
}

await main()
