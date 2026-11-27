/** Arnés de Node: puertos del host, modos por defecto y driver por señal (M15.2). */
import { type OutputPort, profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  nodeEnvironment,
  nodeExtensionStore,
  nodePathPort,
  nodePathStyle,
  nodeReadSecret,
  nodeServe,
  nodeSessionFileSystem,
  nodeStdin,
  nodeTerminal,
} from "@rorqual/platform-node"
import { createAssetHandler } from "./assets.ts"
import process from "node:process"

export interface NodeHarnessOptions {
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
}

/** Puertos y registro del arnés de Node. */
const handler = createAssetHandler()

/** Marcador de entrada: solo tiene sentido con un terminal interactivo en ambos extremos. */
const NODE_INTERACTIVE = process.stdin.isTTY === true && process.stdout.isTTY === true

export function createNodeHarness(options: NodeHarnessOptions = {}): Harness<LauncherPorts> {
  const workspace = options.workspace ?? process.cwd()
  const home = options.home ??
    resolveHome({
      environment: nodeEnvironment(),
      cwd: workspace,
      pathStyle: nodePathStyle,
    })
  const profiles = home === undefined
    ? undefined
    : profileReader({ fileSystem: nodeSessionFileSystem, home, pathStyle: nodePathStyle })
  // El modo `profile` instala artefactos en el perfil sin montar sesión; el store se resuelve
  // sobre el home (el perfil nunca se mueve con `--local`, D119) y no sobre el layout del lanzador.
  const extensionStore = home === undefined ? undefined : nodeExtensionStore({ home })
  const base: OutputPort = options.output ?? ((line: string) => console.log(line))
  const chunk = base.write ?? ((text: string) => process.stdout.write(text))
  // Un terminal pinta trozos; una tubería solo líneas, así que no adjunta `write`.
  const output: OutputPort = NODE_INTERACTIVE
    ? Object.assign((line: string) => base(line), { write: chunk })
    : base
  return {
    name: "node",
    ports: {
      sessionFileSystem: nodeSessionFileSystem,
      workspace,
      pathStyle: nodePathStyle,
      pathPort: nodePathPort,
      ...(home === undefined ? {} : { home }),
      output,
      diagnostics: options.diagnostics ?? ((line: string) => console.error(line)),
      ...(NODE_INTERACTIVE ? { write: chunk } : {}),
      stdin: nodeStdin,
      readSecret: nodeReadSecret,
      terminal: nodeTerminal,
      serve: nodeServe,
      assets: (request) => handler(request),
      ...(extensionStore === undefined ? {} : { extensionStore }),
      importer: (url: string) => import(url),
      fetch: globalThis.fetch.bind(globalThis),
    },
    modes: defaultModes(),
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}
