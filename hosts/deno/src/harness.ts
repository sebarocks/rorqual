/** Arnés de Deno: puertos del host, modos por defecto y driver por señal (M15.2, D319). */
import {
  type HomeRoots,
  migrateHome,
  type OutputPort,
  profileReader,
  resolveHomeRoots,
  singleHomeRoots,
} from "@rorqual/harness"
import { defaultModes, signalDriver } from "@rorqual/launcher"
import type { Harness, LauncherPorts } from "@rorqual/launcher"
import {
  denoEnvironment,
  denoExtensionStore,
  denoHomeMigrationFs,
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
  /**
   * Home único del harness; equivale a fijar `RORQUAL_HOME`. Si falta, se resuelven las raíces XDG
   * (o el home heredado `~/.rorqual` cuando ya existe con datos, D319).
   */
  readonly home?: string
  /** Raíces explícitas por función (D319); prevalece sobre `home` y el entorno. */
  readonly homeRoots?: HomeRoots
  /** Entorno opcional para resolver raíces sin leer `Deno.env`; útil en pruebas. */
  readonly environment?: Readonly<Record<string, string>>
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

/** Comprueba si un directorio existe y contiene al menos una entrada; falla cerrado como `false`. */
function hasEntriesSync(directory: string): boolean {
  try {
    for (const _entry of Deno.readDirSync(directory)) {
      return true
    }
    return false
  } catch {
    return false
  }
}

export function createDenoHarness(options: DenoHarnessOptions = {}): Harness<LauncherPorts> {
  const workspace = options.workspace ?? Deno.cwd()
  const resolved = options.homeRoots ??
    (options.home !== undefined ? singleHomeRoots(options.home, "override") : resolveHomeRoots({
      environment: options.environment ?? readEnvironment(),
      cwd: workspace,
      pathStyle: denoPathStyle,
    }))
  const adoptLegacy = options.home === undefined &&
    options.homeRoots === undefined &&
    resolved?.source === "xdg" &&
    resolved.legacy !== undefined &&
    hasEntriesSync(resolved.legacy) &&
    !hasEntriesSync(resolved.config) &&
    !hasEntriesSync(resolved.data)
  const homeRoots = adoptLegacy && resolved?.legacy !== undefined
    ? singleHomeRoots(resolved.legacy, "legacy", resolved.legacy)
    : resolved
  const legacyHomeNotice = adoptLegacy && resolved?.legacy !== undefined
    ? `usando el home heredado ${resolved.legacy}; ejecuta "rorqual migrate-home" para migrar a ${resolved.config} y ${resolved.data}`
    : undefined
  const profiles = homeRoots === undefined ? undefined : profileReader({
    fileSystem: denoSessionFileSystem,
    home: homeRoots,
    pathStyle: denoPathStyle,
  })
  // El modo `profile` instala artefactos en el perfil sin montar sesión; el store se resuelve
  // sobre el home (el perfil nunca se mueve con `--local`, D119) y no sobre el layout del lanzador.
  const extensionStore = homeRoots === undefined ? undefined : denoExtensionStore({
    configHome: homeRoots.config,
    dataHome: homeRoots.data,
  })
  const migrateHomePort: LauncherPorts["migrateHome"] = resolved === undefined
    ? undefined
    : ({ dryRun }) => {
      if (resolved.source === "override") {
        return Promise.reject(
          new Error(
            "migrate-home no aplica cuando RORQUAL_HOME (o home explícito) está fijado; quita la variable y vuelve a intentarlo",
          ),
        )
      }
      if (resolved.legacy === undefined) {
        return Promise.reject(
          new Error("no se pudo resolver la ruta heredada (~/.rorqual) en este entorno"),
        )
      }
      return migrateHome({
        source: resolved.legacy,
        target: resolved,
        fileSystem: denoHomeMigrationFs,
        pathStyle: denoPathStyle,
        dryRun,
      })
    }
  const base: OutputPort = options.output ?? ((line: string) => console.log(line))
  const chunk = base.write ?? writeChunk
  // Un terminal pinta trozos; una tubería solo líneas, así que no adjunta `write`.
  const output: OutputPort = DENO_INTERACTIVE
    ? Object.assign((line: string) => base(line), { write: chunk })
    : base
  const modes = defaultModes()
  const assets = createAssetHandler()
  return {
    name: "deno",
    ports: {
      sessionFileSystem: denoSessionFileSystem,
      workspace,
      pathStyle: denoPathStyle,
      pathPort: denoPathPort,
      ...(homeRoots === undefined ? {} : { home: homeRoots.data, homeRoots }),
      ...(legacyHomeNotice === undefined ? {} : { legacyHomeNotice }),
      ...(migrateHomePort === undefined ? {} : { migrateHome: migrateHomePort }),
      output,
      diagnostics: options.diagnostics ?? ((line: string) => console.error(line)),
      ...(DENO_INTERACTIVE ? { write: chunk } : {}),
      stdin: denoStdin,
      readSecret: denoReadSecret,
      terminal: denoTerminal,
      serve: denoServe,
      assets,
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
