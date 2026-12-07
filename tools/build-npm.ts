/**
 * Construye los artefactos npm del mapa (`distribucion.md` §4, D313).
 *
 * Cada paquete del mapa declara su `tsconfig.build.json` y publica `dist/` con JavaScript y
 * declaraciones; este script los compila en orden de dependencias con el `tsc` del toolchain local.
 * El toolchain vive en `.scratch/npm-build` (fuera de git): si falta, se instala con npm al vuelo.
 *
 *   deno task build:npm            # construye todo el mapa
 *   deno task build:npm -- harness # construye un paquete, para depurar
 *
 * Los `paths` de `tsconfig.npm.json` apuntan a `dist/` de las dependencias, así que el orden no es
 * opcional: un paquete no compila si su dependencia no se construyó antes.
 */
import { NPM_PACKAGES } from "./packages.ts"

const root = new URL("../", import.meta.url).pathname
const toolchain = `${root}.scratch/npm-build`
const tsc = `${toolchain}/node_modules/typescript/bin/tsc`
const typescriptVersion = "5.9.3"
const nodeTypesVersion = "24"

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path)
    return true
  } catch {
    return false
  }
}

function run(command: string, args: readonly string[], options: Deno.CommandOptions = {}): void {
  const result = new Deno.Command(command, {
    args: [...args],
    cwd: root,
    stdout: "inherit",
    stderr: "inherit",
    ...options,
  }).outputSync()
  if (!result.success) {
    throw new Error(`${command} ${args.join(" ")} failed with ${result.code}`)
  }
}

async function ensureToolchain(): Promise<void> {
  if (await exists(tsc)) return
  console.log("install npm build toolchain in .scratch/npm-build")
  run("npm", [
    "install",
    "--no-audit",
    "--no-fund",
    "--prefix",
    toolchain,
    `typescript@${typescriptVersion}`,
    `@types/node@${nodeTypesVersion}`,
  ], { env: { ...Deno.env.toObject(), npm_config_cache: `${toolchain}/cache` } })
}

async function main(): Promise<void> {
  const requested = Deno.args.length === 0
    ? undefined
    : new Set(Deno.args.map((argument) => argument.replace(/^@/, "")))
  const packages = requested === undefined
    ? NPM_PACKAGES
    : NPM_PACKAGES.filter((spec) =>
      requested.has(spec.name) || requested.has(spec.dir) || requested.has(spec.name.split("/")[1])
    )
  if (packages.length === 0) {
    throw new Error(`no package matches ${[...(requested ?? [])].join(", ")}`)
  }
  await ensureToolchain()
  for (const spec of packages) {
    if ((spec.npmBuild ?? true) === false) {
      console.log(`skip ${spec.name}: publishes TypeScript for now`)
      continue
    }
    console.log(`build ${spec.name} (${spec.dir})`)
    run("node", [tsc, "-p", `${spec.dir}/tsconfig.build.json`])
    const entry = `${root}${spec.dir}/dist/mod.js`
    if (!(await exists(entry))) throw new Error(`${spec.name}: tsc did not emit ${entry}`)
    await rewriteDeclarationExtensions(`${root}${spec.dir}/dist`)
    // npm descarta un `bin` cuyo destino no es ejecutable; tsc emite 0644.
    for (const target of Object.values(spec.bin ?? {})) {
      await Deno.chmod(`${root}${spec.dir}/${target.replace(/^\.\//, "")}`, 0o755)
    }
  }
  console.log(`npm artifacts: ${packages.length} packages`)
}

/**
 * `rewriteRelativeImportExtensions` reescribe los especificadores `.ts` en el JavaScript, pero no en
 * las declaraciones: `tsc` emite `./src/x.ts` en el `.d.ts`. El artefacto solo publica `.js` y
 * `.d.ts`, así que se reescriben las declaraciones para que el consumidor resuelva `./src/x.js` y
 * TypeScript lo lleve al `.d.ts` vecino.
 */
async function rewriteDeclarationExtensions(directory: string): Promise<void> {
  for await (const entry of Deno.readDir(directory)) {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory) {
      await rewriteDeclarationExtensions(path)
      continue
    }
    if (!entry.name.endsWith(".d.ts")) continue
    const text = await Deno.readTextFile(path)
    const rewritten = text.replace(
      /((?:from|import)\s*\(?\s*")(\.\.?\/[^"]+)\.ts(")/g,
      (_match, prefix: string, url: string, suffix: string) => `${prefix}${url}.js${suffix}`,
    )
    if (rewritten !== text) await Deno.writeTextFile(path, rewritten)
  }
}

await main()
