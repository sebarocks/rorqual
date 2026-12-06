/** Arnés de Deno: puertos del host, modos por defecto y driver por señal (M15.2). */
import { type OutputPort, profileReader, resolveHome } from "@rorqual/harness"
import { defaultModes, mergeModes, signalDriver, type WebAddon } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  denoEnvironment,
  denoExtensionStore,
  denoPathPort,
  denoPathStyle,
  denoReadSecret,
  denoServe,
  denoSessionFileSystem,
  denoStdin,
  denoTerminal,
} from "@rorqual/platform-deno"
import { createAssetHandler } from "./assets.ts"

export interface DenoHarnessOptions {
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
const DENO_INTERACTIVE = Deno.stdin.isTerminal() && Deno.stdout.isTerminal()
const WRITE_ENCODER = new TextEncoder()

/**
 * Escritura sin salto de línea: marcador de entrada y texto en vuelo.
 *
 * Una salida cerrada no impide seguir leyendo: ni el prompt ni el streaming son parte del
 * contrato, son comodidades de la terminal.
 */
function writeChunk(text: string): void {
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
  const extensionStore = home === undefined ? undefined : denoExtensionStore({ home })
  const base: OutputPort = options.output ?? ((line: string) => console.log(line))
  const chunk = base.write ?? writeChunk
  // Un terminal pinta trozos; una tubería solo líneas, así que no adjunta `write`.
  const output: OutputPort = DENO_INTERACTIVE
    ? Object.assign((line: string) => base(line), { write: chunk })
    : base
  // El registro base no incluye web; los addons descubiertos aportan su modo y sus assets. Sin
  // addons no hay puerto `assets` y un modo web no se puede seleccionar (D312).
  const addons = options.addons ?? []
  const modes = mergeModes(defaultModes(), addons)
  const assets = createAssetHandler(addons)
  return {
    name: "deno",
    ports: {
      sessionFileSystem: denoSessionFileSystem,
      workspace,
      pathStyle: denoPathStyle,
      pathPort: denoPathPort,
      ...(home === undefined ? {} : { home }),
      output,
      diagnostics: options.diagnostics ?? ((line: string) => console.error(line)),
      ...(DENO_INTERACTIVE ? { write: chunk } : {}),
      stdin: denoStdin,
      readSecret: denoReadSecret,
      terminal: denoTerminal,
      serve: denoServe,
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
