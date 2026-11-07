/** Arnés de Deno: puertos del host, modos por defecto y driver por señal (M15.2). */
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import { denoServe, denoSessionFileSystem, denoStdin } from "@rorqual/platform-deno"
import { createAssetHandler } from "./assets.ts"

export interface DenoHarnessOptions {
  /** Salida de líneas; por defecto, `console.log`. */
  readonly output?: (line: string) => void
  /** Workspace de las sesiones; por defecto, el `cwd` del proceso. */
  readonly workspace?: string
}

/** Puertos y registro del arnés de Deno. */
const handler = createAssetHandler()

export function createDenoHarness(options: DenoHarnessOptions = {}): Harness<LauncherPorts> {
  return {
    name: "deno",
    ports: {
      sessionFileSystem: denoSessionFileSystem,
      workspace: options.workspace ?? Deno.cwd(),
      output: options.output ?? ((line: string) => console.log(line)),
      stdin: denoStdin,
      serve: denoServe,
      assets: (request) => Promise.resolve(handler(request)),
    },
    modes: defaultModes(),
    driver: signalDriver,
  }
}
