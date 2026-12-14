/**
 * Smoke del artefacto npm: empaqueta, instala en un directorio limpio y ejecuta lo publicado.
 *
 *   deno task smoke:artifacts
 *
 * No toca el workspace salvo `.scratch/artifact-smoke`. Requiere `build:npm` previo. Comprueba lo
 * que un dry-run no ve: que el tarball se instale, que los paquetes web importen en Node como datos
 * puros (Node no procesa TypeScript dentro de `node_modules`), que el CLI anuncie `web-basic` y
 * `web-a2ui` sin pasos extra (D317), que el SDK `@rorqual/harness` no arrastre UI y que un
 * consumidor TypeScript resuelva las declaraciones sin `skipLibCheck`.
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
  const sdk = files.filter((file) =>
    file.includes("rorqual-stroma-") || file.includes("rorqual-harness-") &&
      !file.includes("rorqual-harness-node-")
  )
  assert(sdk.length === 2, "expected stroma and harness tarballs for SDK check")

  console.log("artifact smoke: install CLI with web built in")
  const full = `${smokeRoot}/app`
  await install(full, files)
  run("node", [
    "--input-type=module",
    "-e",
    'const u = await import("@rorqual/webui");' +
    'const b = await import("@rorqual/web-basic");' +
    'const a = await import("@rorqual/web-a2ui");' +
    `if (u.version !== "${FAMILY_VERSION}" || b.version !== "${FAMILY_VERSION}" || a.version !== "${FAMILY_VERSION}") ` +
    'throw new Error("bad web package version");' +
    'if (!Array.isArray(u.assets) || u.assets.length === 0) throw new Error("missing webui assets");' +
    'if (!Array.isArray(b.assets) || b.assets.length === 0) throw new Error("missing basic assets");' +
    'if (!Array.isArray(a.assets) || a.assets.length === 0) throw new Error("missing a2ui assets");' +
    'if ("mode" in u || "mode" in b || "mode" in a) throw new Error("web packages must not export mode (D317)");' +
    'console.log("web asset packages ok")',
  ], { cwd: full })
  const fullModes = cli(full, ["--list-modes"])
  assert(fullModes.includes("web-basic"), "web-basic missing from --list-modes")
  assert(fullModes.includes("web-a2ui"), "web-a2ui missing from --list-modes")
  assert(!fullModes.includes("no instalado"), "--list-modes must not report missing addons")
  const fullHelp = cli(full, ["--help"])
  assert(fullHelp.includes("web-basic"), "web-basic missing from --help")
  assert(fullHelp.includes("web-a2ui"), "web-a2ui missing from --help")
  const version = cli(full, ["--version"]).trim()
  assert(version.endsWith(FAMILY_VERSION), `unexpected --version: ${version}`)

  console.log("artifact smoke: SDK without UI")
  const bare = `${smokeRoot}/sdk-only`
  await install(bare, sdk)
  run("node", [
    "--input-type=module",
    "-e",
    'const h = await import("@rorqual/harness");' +
    `if (h.HARNESS_VERSION !== "${FAMILY_VERSION}") throw new Error("bad harness version");` +
    'console.log("sdk without ui ok")',
  ], { cwd: bare })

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
      'import { createApi, createSessionController, SseParser } from "@rorqual/webui/client"',
      'import { activeThemeSummary, THEME_IDS, THEME_ROLES } from "@rorqual/webui/themes"',
      'import { extractCodeLanguage, markdownNodes } from "@rorqual/webui/markdown"',
      'import { createProviderPanel, createTabs, renderThemePanel } from "@rorqual/webui/widgets"',
      "",
      "console.log(HARNESS_VERSION, NODE_VERSION, BUN_VERSION, createNodeHarness, createBunHarness)",
      "console.log(providerDeployment, openAiProvider, openRouterChatDialect, anthropicMessagesDialect, connectGoogle)",
      "console.log(createApi, createSessionController, SseParser, activeThemeSummary, THEME_IDS, THEME_ROLES)",
      "console.log(extractCodeLanguage, markdownNodes, createProviderPanel, createTabs, renderThemePanel)",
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
