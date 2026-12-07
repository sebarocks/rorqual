/**
 * Arnés pre-compuesto para Node y Bun: puertos del host, modos por defecto y driver por señal
 * (M15.2, D313).
 *
 * `@rorqual/harness-node` publica el arnés de Node en la raíz y el de Bun en `./bun`; los dos
 * comparten esta factoría y solo cambian los puertos de `HostPlatform`.
 */
import { type OutputPort, profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, mergeModes, signalDriver, type WebAddon } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import { createAssetHandler } from "./assets.ts"
import { bunHostPlatform, type HostPlatform, nodeHostPlatform } from "./platform.ts"
import process from "node:process"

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
  /** Home del harness; por defecto, el que resuelve `resolveHome` sobre el entorno del host. */
  readonly home?: string
  /**
   * Addons web descubiertos por el `bin` (D312).
   *
   * Cada uno aporta su modo y su tabla de assets. Sin addons el arnés arranca sin UI y sin el
   * puerto `assets`: el CLI base no anuncia un modo cuyos assets no están instalados.
   */
  readonly addons?: readonly WebAddon[]
}

/** Marcador de entrada: solo tiene sentido con un terminal interactivo en ambos extremos. */
const INTERACTIVE = process.stdin.isTTY === true && process.stdout.isTTY === true

/** Factoría compartida: el host aporta los puertos y el paquete el resto del arnés. */
function createHarness(
  platform: HostPlatform,
  options: HarnessOptions = {},
): Harness<LauncherPorts> {
  const workspace = options.workspace ?? process.cwd()
  const home = options.home ??
    resolveHome({
      environment: platform.environment(),
      cwd: workspace,
      pathStyle: platform.pathStyle,
    })
  const profiles = home === undefined
    ? undefined
    : profileReader({ fileSystem: platform.sessionFileSystem, home, pathStyle: platform.pathStyle })
  // El modo `profile` instala artefactos en el perfil sin montar sesión; el store se resuelve
  // sobre el home (el perfil nunca se mueve con `--local`, D119) y no sobre el layout del lanzador.
  const extensionStore = home === undefined ? undefined : platform.extensionStore({ home })
  const base: OutputPort = options.output ?? ((line: string) => console.log(line))
  const chunk = base.write ?? ((text: string) => process.stdout.write(text))
  // Un terminal pinta trozos; una tubería solo líneas, así que no adjunta `write`.
  const output: OutputPort = INTERACTIVE
    ? Object.assign((line: string) => base(line), { write: chunk })
    : base
  // El registro base no incluye web; los addons descubiertos aportan su modo y sus assets. Sin
  // addons no hay puerto `assets` y un modo web no se puede seleccionar (D312).
  const addons = options.addons ?? []
  const modes = mergeModes(defaultModes(), addons)
  const assets = createAssetHandler(addons)
  return {
    name: platform.name,
    ports: {
      sessionFileSystem: platform.sessionFileSystem,
      workspace,
      pathStyle: platform.pathStyle,
      pathPort: platform.pathPort,
      ...(home === undefined ? {} : { home }),
      output,
      diagnostics: options.diagnostics ?? ((line: string) => console.error(line)),
      ...(INTERACTIVE ? { write: chunk } : {}),
      stdin: platform.stdin,
      readSecret: platform.readSecret,
      terminal: platform.terminal,
      serve: platform.serve,
      ...(assets === undefined ? {} : { assets }),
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
