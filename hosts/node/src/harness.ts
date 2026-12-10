/**
 * Arnés pre-compuesto para Node y Bun: puertos del host, modos por defecto y driver por señal
 * (M15.2, D313, D319).
 *
 * `@rorqual/harness-node` publica el arnés de Node en la raíz y el de Bun en `./bun`; los dos
 * comparten esta factoría y solo cambian los puertos de `HostPlatform`.
 */
import { readdirSync } from "node:fs"
import process from "node:process"
import {
  type HomeRoots,
  migrateHome,
  type OutputPort,
  profileReader,
  resolveHomeRoots,
  singleHomeRoots,
} from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import { createAssetHandler } from "./assets.ts"
import { bunHostPlatform, type HostPlatform, nodeHostPlatform } from "./platform.ts"

export interface HarnessOptions {
  /**
   * Salida del host; por defecto, `console.log`.
   *
   * Un terminal interactivo recibe además `write` para los trozos sin salto de línea; si el
   * llamador aporta su propia salida, se respeta su `write` y se usa el del host si falta.
   */
  readonly output?: OutputPort
  /**
   * Canal de diagnóstico; por defecto, `console.error`.
   *
   * El lanzador lo usa para informar un problema y deja `output` para lo que el usuario pidió
   * (`--help`, `--show`) o para el protocolo del modo (`acp`). Un host que no lo aporte se comporta
   * como siempre: `output` recibe también los avisos.
   */
  readonly diagnostics?: (line: string) => void
  /** Workspace de las sesiones; por defecto, el `cwd` del proceso. */
  readonly workspace?: string
  /**
   * Home único del harness; equivale a fijar `RORQUAL_HOME`. Si falta, se resuelven las raíces XDG
   * (o el home heredado `~/.rorqual` cuando ya existe con datos, D319).
   */
  readonly home?: string
  /** Raíces explícitas por función (D319); prevalece sobre `home` y el entorno. */
  readonly homeRoots?: HomeRoots
  /** Entorno opcional para resolver raíces sin leer `process.env`; útil en pruebas. */
  readonly environment?: Readonly<Record<string, string>>
}

/** Marcador de entrada: solo tiene sentido con un terminal interactivo en ambos extremos. */
const INTERACTIVE = process.stdin.isTTY === true && process.stdout.isTTY === true

/** Comprueba si un directorio existe y contiene al menos una entrada; falla cerrado como `false`. */
function hasEntriesSync(directory: string): boolean {
  try {
    return readdirSync(directory).length > 0
  } catch {
    return false
  }
}

/** Factoría compartida: el host aporta los puertos y el paquete el resto del arnés. */
function createHarness(
  platform: HostPlatform,
  options: HarnessOptions = {},
): Harness<LauncherPorts> {
  const workspace = options.workspace ?? process.cwd()
  const resolved = options.homeRoots ??
    (options.home !== undefined ? singleHomeRoots(options.home, "override") : resolveHomeRoots({
      environment: options.environment ?? platform.environment(),
      cwd: workspace,
      pathStyle: platform.pathStyle,
    }))
  const adoptLegacy = options.home === undefined &&
    options.homeRoots === undefined &&
    resolved?.source === "xdg" &&
    resolved.legacy !== undefined &&
    hasEntriesSync(resolved.legacy) &&
    !hasEntriesSync(resolved.config) &&
    !hasEntriesSync(resolved.data)
  const homeRoots = adoptLegacy && resolved?.legacy !== undefined
    ? singleHomeRoots(resolved.legacy, "legacy", resolved.legacy)
    : resolved
  const legacyHomeNotice = adoptLegacy && resolved?.legacy !== undefined
    ? `usando el home heredado ${resolved.legacy}; ejecuta "rorqual migrate-home" para migrar a ${resolved.config} y ${resolved.data}`
    : undefined
  const profiles = homeRoots === undefined ? undefined : profileReader({
    fileSystem: platform.sessionFileSystem,
    home: homeRoots,
    pathStyle: platform.pathStyle,
  })
  // El modo `profile` instala artefactos en el perfil sin montar sesión; el store se resuelve
  // sobre el home (el perfil nunca se mueve con `--local`, D119) y no sobre el layout del lanzador.
  const extensionStore = homeRoots === undefined ? undefined : platform.extensionStore({
    configHome: homeRoots.config,
    dataHome: homeRoots.data,
  })
  const migrateHomePort: LauncherPorts["migrateHome"] = resolved === undefined
    ? undefined
    : ({ dryRun }) => {
      if (resolved.source === "override") {
        return Promise.reject(
          new Error(
            "migrate-home no aplica cuando RORQUAL_HOME (o home explícito) está fijado; quita la variable y vuelve a intentarlo",
          ),
        )
      }
      if (resolved.legacy === undefined) {
        return Promise.reject(
          new Error("no se pudo resolver la ruta heredada (~/.rorqual) en este entorno"),
        )
      }
      return migrateHome({
        source: resolved.legacy,
        target: resolved,
        fileSystem: platform.homeMigrationFs,
        pathStyle: platform.pathStyle,
        dryRun,
      })
    }
  const base: OutputPort = options.output ?? ((line: string) => console.log(line))
  const chunk = base.write ?? ((text: string) => process.stdout.write(text))
  // Un terminal pinta trozos; una tubería solo líneas, así que no adjunta `write`.
  const output: OutputPort = INTERACTIVE
    ? Object.assign((line: string) => base(line), { write: chunk })
    : base
  const modes = defaultModes()
  const assets = createAssetHandler()
  return {
    name: platform.name,
    ports: {
      sessionFileSystem: platform.sessionFileSystem,
      workspace,
      pathStyle: platform.pathStyle,
      pathPort: platform.pathPort,
      ...(homeRoots === undefined ? {} : { home: homeRoots.data, homeRoots }),
      ...(legacyHomeNotice === undefined ? {} : { legacyHomeNotice }),
      ...(migrateHomePort === undefined ? {} : { migrateHome: migrateHomePort }),
      output,
      diagnostics: options.diagnostics ?? ((line: string) => console.error(line)),
      ...(INTERACTIVE ? { write: chunk } : {}),
      stdin: platform.stdin,
      readSecret: platform.readSecret,
      terminal: platform.terminal,
      serve: platform.serve,
      assets,
      ...(extensionStore === undefined ? {} : { extensionStore }),
      importer: (url: string) => import(url),
      fetch: globalThis.fetch.bind(globalThis),
    },
    modes,
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}

/** Opciones del arnés de Node; alias histórico del paquete. */
export type NodeHarnessOptions = HarnessOptions

/** Opciones del arnés de Bun. */
export type BunHarnessOptions = HarnessOptions

/** Arnés de Node. */
export function createNodeHarness(options: HarnessOptions = {}): Harness<LauncherPorts> {
  return createHarness(nodeHostPlatform, options)
}

/** Arnés de Bun. */
export function createBunHarness(options: HarnessOptions = {}): Harness<LauncherPorts> {
  return createHarness(bunHostPlatform, options)
}
