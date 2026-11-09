/** Arnés de Node: puertos del host, modos por defecto y driver por señal (M15.2). */
import { profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  nodeEnvironment,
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
  return {
    name: "node",
    ports: {
      sessionFileSystem: nodeSessionFileSystem,
      workspace,
      pathStyle: nodePathStyle,
      ...(home === undefined ? {} : { home }),
      output: options.output ?? ((line: string) => console.log(line)),
      stdin: nodeStdin,
      terminal: nodeTerminal,
      serve: nodeServe,
      assets: (request) => handler(request),
    },
    modes: defaultModes(),
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}
