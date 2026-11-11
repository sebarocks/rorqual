/** Arnés de Deno: puertos del host, modos por defecto y driver por señal (M15.2). */
import { homeLayout, profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  denoEnvironment,
  denoExtensionStore,
  denoPathStyle,
  denoServe,
  denoSessionFileSystem,
  denoStdin,
  denoTerminal,
} from "@rorqual/platform-deno"
import { createAssetHandler } from "./assets.ts"

export interface DenoHarnessOptions {
  /** Salida de líneas; por defecto, `console.log`. */
  readonly output?: (line: string) => void
  /** Workspace de las sesiones; por defecto, el `cwd` del proceso. */
  readonly workspace?: string
  /** Home del harness; por defecto, el que resuelve `resolveHome` sobre el entorno del host. */
  readonly home?: string
}

/** Puertos y registro del arnés de Deno. */
const handler = createAssetHandler()

/** Marcador de entrada: solo tiene sentido con un terminal interactivo en ambos extremos. */
const DENO_INTERACTIVE = Deno.stdin.isTerminal() && Deno.stdout.isTerminal()
const WRITE_ENCODER = new TextEncoder()

/** Escritura sin salto para el prompt; una salida cerrada no impide seguir leyendo. */
function writePrompt(text: string): void {
  try {
    Deno.stdout.writeSync(WRITE_ENCODER.encode(text))
  } catch {
    // Silencio deliberado: el prompt es una comodidad de la terminal, no parte del contrato.
  }
}

export function createDenoHarness(options: DenoHarnessOptions = {}): Harness<LauncherPorts> {
  const workspace = options.workspace ?? Deno.cwd()
  const home = options.home ??
    resolveHome({
      environment: readEnvironment(),
      cwd: workspace,
      pathStyle: denoPathStyle,
    })
  const profiles = home === undefined
    ? undefined
    : profileReader({ fileSystem: denoSessionFileSystem, home, pathStyle: denoPathStyle })
  // El modo `profile` instala artefactos en el perfil sin montar sesión; el store se resuelve
  // sobre el home (el perfil nunca se mueve con `--local`, D119) y no sobre el layout del lanzador.
  const layout = home === undefined ? undefined : homeLayout(home, denoPathStyle)
  const extensionStore = layout === undefined
    ? undefined
    : denoExtensionStore({ profiles: layout.profiles })
  return {
    name: "deno",
    ports: {
      sessionFileSystem: denoSessionFileSystem,
      workspace,
      pathStyle: denoPathStyle,
      ...(home === undefined ? {} : { home }),
      output: options.output ?? ((line: string) => console.log(line)),
      ...(DENO_INTERACTIVE ? { write: writePrompt } : {}),
      stdin: denoStdin,
      terminal: denoTerminal,
      serve: denoServe,
      assets: (request) => Promise.resolve(handler(request)),
      ...(extensionStore === undefined ? {} : { extensionStore }),
    },
    modes: defaultModes(),
    driver: signalDriver,
    ...(profiles === undefined ? {} : { profiles }),
  }
}

/**
 * `Deno.env.toObject()` exige `--allow-env`.
 *
 * Sin el permiso el arnés no puede resolver el home, pero el bin sigue sirviendo para `--help` y
 * `--version`: el entorno ausente se trata como un host sin convención de home y el fallo cerrado
 * aparece al arrancar, nombrando `RORQUAL_HOME`.
 */
function readEnvironment(): Readonly<Record<string, string>> {
  try {
    return denoEnvironment()
  } catch {
    return {}
  }
}
