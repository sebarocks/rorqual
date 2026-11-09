/** Arnés de Bun: puertos del host, modos por defecto y driver por señal (M15.2). */
import { profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  bunEnvironment,
  bunPathStyle,
  bunServe,
  bunSessionFileSystem,
  bunStdin,
  bunTerminal,
} from "@rorqual/platform-bun"
import { createAssetHandler } from "./assets.ts"
import process from "node:process"

export interface BunHarnessOptions {
  /** Salida de líneas; por defecto, `console.log`. */
  readonly output?: (line: string) => void
  /** Workspace de las sesiones; por defecto, el `cwd` del proceso. */
  readonly workspace?: string
  /** Home del harness; por defecto, el que resuelve `resolveHome` sobre el entorno del host. */
  readonly home?: string
}

/** Puertos y registro del arnés de Bun. */
const handler = createAssetHandler()

export function createBunHarness(options: BunHarnessOptions = {}): Harness<LauncherPorts> {
  const workspace = options.workspace ?? process.cwd()
  const home = options.home ??
    resolveHome({
      environment: bunEnvironment(),
      cwd: workspace,
      pathStyle: bunPathStyle,
    })
  const profiles = home === undefined
    ? undefined
    : profileReader({ fileSystem: bunSessionFileSystem, home, pathStyle: bunPathStyle })
  return {
    name: "bun",
    ports: {
      sessionFileSystem: bunSessionFileSystem,
      workspace,
      pathStyle: bunPathStyle,
      ...(home === undefined ? {} : { home }),
      output: options.output ?? ((line: string) => console.log(line)),
      stdin: bunStdin,
      terminal: bunTerminal,
      serve: bunServe,
      assets: (request) => Promise.resolve(handler(request)),
    },
    modes: defaultModes(),
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}
