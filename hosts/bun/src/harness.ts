/** Arnés de Bun: puertos del host, modos por defecto y driver por señal (M15.2). */
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import { bunServe, bunSessionFileSystem, bunStdin } from "@rorqual/platform-bun"
import { createAssetHandler } from "./assets.ts"
import process from "node:process"

export interface BunHarnessOptions {
  /** Salida de líneas; por defecto, `console.log`. */
  readonly output?: (line: string) => void
  /** Workspace de las sesiones; por defecto, el `cwd` del proceso. */
  readonly workspace?: string
}

/** Puertos y registro del arnés de Bun. */
const handler = createAssetHandler()

export function createBunHarness(options: BunHarnessOptions = {}): Harness<LauncherPorts> {
  return {
    name: "bun",
    ports: {
      sessionFileSystem: bunSessionFileSystem,
      workspace: options.workspace ?? process.cwd(),
      output: options.output ?? ((line: string) => console.log(line)),
      stdin: bunStdin,
      serve: bunServe,
      assets: (request) => Promise.resolve(handler(request)),
    },
    modes: defaultModes(),
    driver: signalDriver,
  }
}
