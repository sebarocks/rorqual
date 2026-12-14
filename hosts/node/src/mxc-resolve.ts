/**
 * Resolución automática de `wxc-exec.exe` desde `@microsoft/mxc-sdk` en Node y Bun (**D321**).
 *
 * Orden de resolución:
 * 1. Override explícito (`RORQUAL_MXC_EXEC`).
 * 2. Binario empaquetado en `@microsoft/mxc-sdk` (`bin/<arch>/wxc-exec.exe`), instalado por
 *    defecto vía `optionalDependencies` de `@rorqual/harness-node`.
 * 3. `undefined` (delega en `wxc-exec.exe` en el `PATH` del sistema).
 *
 * Nunca importa `koffi` ni `node-pty`: solo localiza el ejecutable standalone firmado por
 * Microsoft, así que funciona idéntico en Node y Bun incluso si los bindings nativos del SDK no
 * cargan.
 */
import { mxcSdkBinaryCandidates } from "@rorqual/sandbox"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, resolve } from "node:path"
import process from "node:process"

export interface NodeMxcResolveOptions {
  /** Override explícito (`RORQUAL_MXC_EXEC`). */
  readonly explicit?: string
  /** Arquitectura del host (`x64` / `arm64`); por defecto `process.arch`. */
  readonly arch?: string
  /** URL base para `createRequire`; por defecto `import.meta.url`. */
  readonly baseUrl?: string
  /** Raíz explícita de `@microsoft/mxc-sdk` (solo para pruebas). */
  readonly sdkRoot?: string
}

/** Resuelve la ruta de `wxc-exec.exe` en Node/Bun; devuelve `undefined` para usar `PATH`. */
export function resolveNodeMxcExec(options: NodeMxcResolveOptions = {}): string | undefined {
  if (typeof options.explicit === "string" && options.explicit.length > 0) {
    return options.explicit
  }
  const arch = options.arch ?? process.arch
  if (options.sdkRoot !== undefined) {
    return firstExisting(mxcSdkBinaryCandidates(options.sdkRoot, arch))
  }
  const pkgRoot = findMxcSdkRoot(options.baseUrl ?? import.meta.url)
  if (pkgRoot === undefined) return undefined
  return firstExisting(mxcSdkBinaryCandidates(pkgRoot, arch))
}

/** Localiza el directorio raíz de `@microsoft/mxc-sdk` sin importar sus bindings nativos. */
function findMxcSdkRoot(baseUrl: string): string | undefined {
  let req: ReturnType<typeof createRequire>
  try {
    req = createRequire(baseUrl)
  } catch {
    return undefined
  }
  try {
    return dirname(req.resolve("@microsoft/mxc-sdk/package.json"))
  } catch {
    // Fallback si un paquete más antiguo no exporta `./package.json`.
  }
  try {
    let current = dirname(req.resolve("@microsoft/mxc-sdk/v1"))
    for (let depth = 0; depth < 4; depth++) {
      if (existsSync(resolve(current, "package.json"))) return current
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
  } catch {
    // `@microsoft/mxc-sdk` no está instalado en este árbol de `node_modules`.
  }
  return undefined
}

function firstExisting(candidates: readonly string[]): string | undefined {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}
