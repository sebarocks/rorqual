/**
 * Resolución automática de `wxc-exec.exe` desde `@microsoft/mxc-sdk` en Deno (**D321**).
 *
 * Orden de resolución:
 * 1. Override explícito (`RORQUAL_MXC_EXEC`).
 * 2. Copia instalada de `@microsoft/mxc-sdk` (`bin/<arch>/wxc-exec.exe`):
 *    - `node_modules/@microsoft/mxc-sdk` (proyectos locales con `nodeModulesDir` o npm), y
 *    - caché npm de Deno (`$DENO_DIR` o `%LOCALAPPDATA%\deno\npm\registry.npmjs.org\@microsoft\mxc-sdk\<ver>`),
 *      poblada automáticamente al instalar `@rorqual/harness-deno` gracias a la dependencia
 *      `npm:@microsoft/mxc-sdk@^1.2.0/package.json`.
 * 3. `undefined` (delega en `wxc-exec.exe` en el `PATH` del sistema).
 *
 * Solo importa `package.json` del paquete npm (nunca `koffi` ni `node-pty`), de modo que Deno
 * extrae el tarball con `bin/<arch>/wxc-exec.exe` sin compilar addons nativos ni requerir
 * `--allow-scripts`.
 */
import { compareSemverDescending, mxcSdkBinaryCandidates } from "@rorqual/sandbox"

export interface DenoMxcResolveOptions {
  /** Override explícito (`RORQUAL_MXC_EXEC`). */
  readonly explicit?: string
  /** Arquitectura del host (`x86_64` / `aarch64` / `x64` / `arm64`); por defecto `Deno.build.arch`. */
  readonly arch?: string
  /** Directorio de trabajo desde el que buscar `node_modules` locales. */
  readonly cwd?: string
  /** Entorno para ubicar `DENO_DIR` / `LOCALAPPDATA` (inyectable en pruebas). */
  readonly env?: Readonly<Record<string, string>>
  /** Raíces candidatas explícitas de `@microsoft/mxc-sdk` (inyectable en pruebas). */
  readonly sdkRoots?: readonly string[]
}

/** Resuelve la ruta de `wxc-exec.exe` en Deno; devuelve `undefined` para usar `PATH`. */
export async function resolveDenoMxcExec(
  options: DenoMxcResolveOptions = {},
): Promise<string | undefined> {
  if (typeof options.explicit === "string" && options.explicit.length > 0) {
    return options.explicit
  }
  const arch = options.arch ?? Deno.build.arch
  if (options.sdkRoots !== undefined) {
    for (const root of options.sdkRoots) {
      const found = await firstExistingFile(mxcSdkBinaryCandidates(root, arch))
      if (found !== undefined) return found
    }
    return undefined
  }

  const version = await loadBundledMxcSdkVersion()
  const env = options.env ?? readEnvSafe()
  const roots = await collectCandidateRoots(options.cwd, env, version)
  for (const root of roots) {
    const found = await firstExistingFile(mxcSdkBinaryCandidates(root, arch))
    if (found !== undefined) return found
  }
  return undefined
}

/**
 * Carga únicamente `package.json` de `@microsoft/mxc-sdk`.
 *
 * Esta importación estáticamente analizable registra `npm:@microsoft/mxc-sdk@^1.2.0` en el grafo
 * JSR de `@rorqual/harness-deno` (para que `deno install -g` descargue y cachee el paquete) y
 * devuelve la versión exacta instalada sin tocar `koffi` ni `node-pty`.
 */
async function loadBundledMxcSdkVersion(): Promise<string | undefined> {
  try {
    const mod = await import("@microsoft/mxc-sdk/package.json", { with: { type: "json" } })
    const version = (mod.default as { readonly version?: unknown } | undefined)?.version
    return typeof version === "string" && version.length > 0 ? version : undefined
  } catch {
    return undefined
  }
}

async function collectCandidateRoots(
  cwd: string | undefined,
  env: Readonly<Record<string, string>>,
  version: string | undefined,
): Promise<readonly string[]> {
  const roots: string[] = []
  const seen = new Set<string>()
  const push = (root: string): void => {
    const key = root.toLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    roots.push(root)
  }

  // 1. `node_modules/@microsoft/mxc-sdk` subiendo desde `cwd` (y desde el módulo si es `file://`).
  const startDirs: string[] = []
  if (cwd !== undefined && cwd.length > 0) startDirs.push(cwd)
  const moduleDir = localModuleDir(import.meta.url)
  if (moduleDir !== undefined) startDirs.push(moduleDir)
  for (const start of startDirs) {
    let current = start.replace(/[\\/]+$/, "")
    const sep = current.includes("\\") ? "\\" : "/"
    for (let depth = 0; depth < 8; depth++) {
      push(`${current}${sep}node_modules${sep}@microsoft${sep}mxc-sdk`)
      const parent = parentDir(current)
      if (parent === undefined || parent === current) break
      current = parent
    }
  }

  // 2. Caché npm de Deno (`DENO_DIR` o `%LOCALAPPDATA%\deno`).
  for (const denoDir of denoCacheDirs(env)) {
    const sep = denoDir.includes("\\") ? "\\" : "/"
    const base = [denoDir, "npm", "registry.npmjs.org", "@microsoft", "mxc-sdk"].join(sep)
    if (version !== undefined) push(`${base}${sep}${version}`)
    const discovered = await listSubdirectories(base)
    for (const dir of [...discovered].sort(compareSemverDescending)) {
      push(`${base}${sep}${dir}`)
    }
  }

  return roots
}

function denoCacheDirs(env: Readonly<Record<string, string>>): readonly string[] {
  const dirs: string[] = []
  const denoDir = readEnvCaseInsensitive(env, "DENO_DIR")
  if (denoDir !== undefined) dirs.push(denoDir.replace(/[\\/]+$/, ""))
  const localAppData = readEnvCaseInsensitive(env, "LOCALAPPDATA")
  if (localAppData !== undefined) dirs.push(`${localAppData.replace(/[\\/]+$/, "")}\\deno`)
  const xdgCache = readEnvCaseInsensitive(env, "XDG_CACHE_HOME")
  if (xdgCache !== undefined) dirs.push(`${xdgCache.replace(/[\\/]+$/, "")}/deno`)
  const home = readEnvCaseInsensitive(env, "HOME")
  if (home !== undefined) dirs.push(`${home.replace(/[\\/]+$/, "")}/.cache/deno`)
  return dirs
}

function localModuleDir(urlString: string): string | undefined {
  if (!urlString.startsWith("file:")) return undefined
  try {
    const url = new URL(".", urlString)
    let path = decodeURIComponent(url.pathname)
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1).replaceAll("/", "\\")
    return path.replace(/[\\/]+$/, "")
  } catch {
    return undefined
  }
}

function parentDir(path: string): string | undefined {
  const index = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"))
  if (index <= 0) return undefined
  if (/^[A-Za-z]:$/.test(path.slice(0, index))) return undefined
  return path.slice(0, index)
}

function readEnvSafe(): Readonly<Record<string, string>> {
  try {
    return Deno.env.toObject()
  } catch {
    return {}
  }
}

function readEnvCaseInsensitive(
  env: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const target = name.toUpperCase()
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() !== target) continue
    const value = env[key]
    if (typeof value === "string" && value.length > 0) return value
  }
  return undefined
}

async function listSubdirectories(directory: string): Promise<readonly string[]> {
  const names: string[] = []
  try {
    for await (const entry of Deno.readDir(directory)) {
      if (entry.isDirectory) names.push(entry.name)
    }
  } catch {
    return []
  }
  return names
}

async function firstExistingFile(candidates: readonly string[]): Promise<string | undefined> {
  for (const candidate of candidates) {
    try {
      if ((await Deno.stat(candidate)).isFile) return candidate
    } catch {
      // Siguiente candidato.
    }
  }
  return undefined
}
