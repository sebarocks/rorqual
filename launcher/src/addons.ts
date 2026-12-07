/**
 * Addons de modo: los paquetes web que el arnés descubre al arrancar (D312).
 *
 * Un addon no es una dependencia estática del arnés: el `bin` intenta importarlo y, si está,
 * registra su modo y su tabla de assets. El paquete es dueño de los dos, así que instalar es decidir
 * y el CLI base no anuncia un modo cuyos assets no existen.
 *
 * El descubrimiento distingue tres casos, y solo uno es silencioso:
 *
 * - el paquete no está instalado: se apunta una pista de instalación y el CLI sigue sin ese modo;
 * - el paquete está y no se puede importar: el arranque falla, porque ocultarlo escondería un
 *   despliegue roto;
 * - el paquete está con otra versión: falla nombrando las dos versiones, porque un cliente de otra
 *   versión puede romper el protocolo de assets.
 */
import type { WebAsset } from "@rorqual/harness"
import type { Composition, LauncherPorts, ModeRegistry } from "./contracts.ts"

/** Un paquete web descubierto: su nombre, su versión, su modo y sus assets. */
export interface WebAddon {
  readonly name: string
  readonly version: string
  readonly mode: Composition<LauncherPorts>
  readonly assets: readonly WebAsset[]
}

/** Lo que el `bin` sabe de un addon antes de importarlo: el nombre, el especificador y la pista. */
export interface AddonSpec {
  /** Nombre del modo y del paquete, sin scope: `web-basic`. */
  readonly name: string
  /** Especificador que el host intenta importar: `@rorqual/web-basic`. */
  readonly specifier: string
  /** Instrucción de instalación que `--list-modes` muestra cuando falta. */
  readonly hint: string
}

/** Opciones del descubrimiento: la versión esperada y cómo resolver e importar. */
export interface AddonDiscoveryOptions {
  /** Versión de la familia; un addon con otra versión falla cerrado. */
  readonly version: string
  /** Importador del host. Se exige: el paquete no importa módulos por su cuenta. */
  readonly importer: (specifier: string) => Promise<unknown>
  /**
   * Resolución del especificador. Distingue «no instalado» de «instalado y roto»: si la resolución
   * falla, el paquete no está; si resuelve y el import falla, el paquete está y el arranque falla.
   * Por defecto, `import.meta.resolve`.
   */
  readonly resolver?: (specifier: string) => string | Promise<string>
}

/** Resultado del descubrimiento: los addons disponibles y las pistas de los que faltan. */
export interface AddonDiscovery {
  readonly addons: readonly WebAddon[]
  /** Nombre del modo → instrucción de instalación, solo para los paquetes ausentes. */
  readonly missing: Readonly<Record<string, string>>
}

/**
 * Addons de primera parte que un `bin` intenta descubrir, sin la pista de instalación.
 *
 * La pista es del host (`deno add`, `npm install`, `bun add`), así que cada `bin` la añade. La
 * lista vive aquí para que los tres runtimes no se desincronicen al añadir un cliente.
 */
export const WEB_ADDON_SPECS: readonly Omit<AddonSpec, "hint">[] = Object.freeze([
  { name: "web-basic", specifier: "@rorqual/web-basic" },
  { name: "web-a2ui", specifier: "@rorqual/web-a2ui" },
])

/** Descubre los addons instalados sin ocultar un paquete roto ni una versión distinta. */
export async function discoverAddons(
  specs: readonly AddonSpec[],
  options: AddonDiscoveryOptions,
): Promise<AddonDiscovery> {
  const resolver = options.resolver ?? ((specifier: string) => import.meta.resolve(specifier))
  const addons: WebAddon[] = []
  const missing: Record<string, string> = {}
  for (const spec of specs) {
    try {
      await resolver(spec.specifier)
    } catch (error) {
      if (isMissingModule(error)) {
        missing[spec.name] = spec.hint
        continue
      }
      throw new Error(
        `addon "${spec.name}" (${spec.specifier}) cannot be resolved: ${describe(error)}`,
        { cause: error },
      )
    }
    let loaded: unknown
    try {
      loaded = await options.importer(spec.specifier)
    } catch (error) {
      throw new Error(
        `addon "${spec.name}" (${spec.specifier}) is installed but failed to import: ${
          describe(error)
        }`,
        { cause: error },
      )
    }
    addons.push(readAddon(loaded, spec, options.version))
  }
  return { addons, missing }
}

/** Fusiona el registro base con los modos descubiertos; un nombre repetido es un error. */
export function mergeModes<P extends LauncherPorts>(
  base: ModeRegistry<P>,
  addons: readonly WebAddon[],
): Map<string, Composition<P>> {
  const modes = new Map(base)
  for (const addon of addons) {
    const name = addon.mode.name
    if (modes.has(name)) {
      throw new TypeError(`mode "${name}" is declared by the harness and by an addon`)
    }
    modes.set(name, addon.mode as Composition<P>)
  }
  return modes
}

function readAddon(loaded: unknown, spec: AddonSpec, version: string): WebAddon {
  if (typeof loaded !== "object" || loaded === null) {
    throw new Error(`addon "${spec.name}" (${spec.specifier}) does not export an object`)
  }
  const record = loaded as Record<string, unknown>
  const exported = record.version
  if (typeof exported !== "string") {
    throw new Error(`addon "${spec.name}" (${spec.specifier}) does not export a version`)
  }
  if (exported !== version) {
    throw new Error(
      `addon "${spec.name}" is version ${exported}, but the harness is ${version}; ` +
        "install the same version of both",
    )
  }
  const mode = record.mode
  if (!isComposition(mode)) {
    throw new Error(`addon "${spec.name}" (${spec.specifier}) does not export a mode`)
  }
  if (mode.name !== spec.name) {
    throw new Error(
      `addon "${spec.name}" exports mode "${mode.name}"; the name must match the package`,
    )
  }
  if (!Array.isArray(record.assets)) {
    throw new Error(`addon "${spec.name}" (${spec.specifier}) does not export its assets`)
  }
  return { name: spec.name, version: exported, mode, assets: record.assets as readonly WebAsset[] }
}

function isComposition(value: unknown): value is Composition<LauncherPorts> {
  if (typeof value !== "object" || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record.name === "string" && typeof record.description === "string" &&
    Array.isArray(record.flags) && typeof record.components === "function" &&
    typeof record.mount === "function"
}

/** Un especificador que no resuelve es «no instalado»; cualquier otro fallo no. */
function isMissingModule(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false
  const code = (error as { readonly code?: unknown }).code
  if (code === "ERR_MODULE_NOT_FOUND" || code === "MODULE_NOT_FOUND") return true
  return /Cannot find (module|package)|Module not found|Could not resolve|Cannot resolve|not a dependency and not in import map/i
    .test(describe(error))
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
