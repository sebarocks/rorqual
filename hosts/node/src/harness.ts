/** Arnés de Node: puertos del host, modos por defecto y driver por señal (M15.2). */
import { homeLayout, profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  nodeEnvironment,
  nodeExtensionStore,
  nodePathStyle,
  nodeServe,
  nodeSessionFileSystem,
  nodeStdin,
  nodeTerminal,
} from "@rorqual/platform-node"
import { createAssetHandler } from "./assets.ts"
import process from "node:process"

export interface NodeHarnessOptions {
  /** Salida de líneas; por defecto, `console.log`. */
  readonly output?: (line: string) => void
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
  const layout = home === undefined ? undefined : homeLayout(home, nodePathStyle)
  const extensionStore = layout === undefined
    ? undefined
    : nodeExtensionStore({ profiles: layout.profiles })
  return {
    name: "node",
    ports: {
      sessionFileSystem: nodeSessionFileSystem,
      workspace,
      pathStyle: nodePathStyle,
      ...(home === undefined ? {} : { home }),
      output: options.output ?? ((line: string) => console.log(line)),
      ...(NODE_INTERACTIVE ? { write: (text: string) => process.stdout.write(text) } : {}),
      stdin: nodeStdin,
      terminal: nodeTerminal,
      serve: nodeServe,
      assets: (request) => handler(request),
      ...(extensionStore === undefined ? {} : { extensionStore }),
    },
    modes: defaultModes(),
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}
