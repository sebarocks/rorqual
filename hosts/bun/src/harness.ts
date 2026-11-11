/** Arnés de Bun: puertos del host, modos por defecto y driver por señal (M15.2). */
import { homeLayout, profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  bunEnvironment,
  bunExtensionStore,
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

/** Marcador de entrada: solo tiene sentido con un terminal interactivo en ambos extremos. */
const BUN_INTERACTIVE = process.stdin.isTTY === true && process.stdout.isTTY === true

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
  // El modo `profile` instala artefactos en el perfil sin montar sesión; el store se resuelve
  // sobre el home (el perfil nunca se mueve con `--local`, D119) y no sobre el layout del lanzador.
  const layout = home === undefined ? undefined : homeLayout(home, bunPathStyle)
  const extensionStore = layout === undefined
    ? undefined
    : bunExtensionStore({ profiles: layout.profiles })
  return {
    name: "bun",
    ports: {
      sessionFileSystem: bunSessionFileSystem,
      workspace,
      pathStyle: bunPathStyle,
      ...(home === undefined ? {} : { home }),
      output: options.output ?? ((line: string) => console.log(line)),
      ...(BUN_INTERACTIVE ? { write: (text: string) => process.stdout.write(text) } : {}),
      stdin: bunStdin,
      terminal: bunTerminal,
      serve: bunServe,
      assets: (request) => Promise.resolve(handler(request)),
      ...(extensionStore === undefined ? {} : { extensionStore }),
    },
    modes: defaultModes(),
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}
