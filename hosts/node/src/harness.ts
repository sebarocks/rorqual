/** Arnés de Node: puertos del host, modos por defecto y driver por señal (M15.2). */
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import { nodeServe, nodeSessionFileSystem, nodeStdin } from "@rorqual/platform-node"
import { createAssetHandler } from "./assets.ts"
import process from "node:process"

export interface NodeHarnessOptions {
  /** Salida de líneas; por defecto, `console.log`. */
  readonly output?: (line: string) => void
  /** Workspace de las sesiones; por defecto, el `cwd` del proceso. */
  readonly workspace?: string
}

/** Puertos y registro del arnés de Node. */
const handler = createAssetHandler()

export function createNodeHarness(options: NodeHarnessOptions = {}): Harness<LauncherPorts> {
  return {
    name: "node",
    ports: {
      sessionFileSystem: nodeSessionFileSystem,
      workspace: options.workspace ?? process.cwd(),
      output: options.output ?? ((line: string) => console.log(line)),
      stdin: nodeStdin,
      serve: nodeServe,
      assets: (request) => handler(request),
    },
    modes: defaultModes(),
    driver: signalDriver,
  }
}
