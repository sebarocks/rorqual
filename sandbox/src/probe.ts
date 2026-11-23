/**
 * Probe funcional del sandbox (Fase 16, E16.3).
 *
 * El host aporta su `CommandRunner`, su `platform` y el `cwd`; aquí vive el protocolo: aplicar el
 * perfil de verdad una vez, interpretar el código de salida, intentar el endurecimiento opcional y
 * devolver el veredicto junto con el backend ya construido. Así los tres hosts no repiten la misma
 * conversación con `bwrap` y el veredicto que publica `--show` es exactamente el que decide el
 * montaje.
 *
 * El probe corre **una vez por arranque**: lo llama la fuente de `RootOptions`, que el lanzador
 * resuelve solo cuando necesita el árbol (`--show` o montar), nunca para `--help` o `--version`.
 */
import type { CommandRunner, SandboxBackend, SandboxVerdict } from "@rorqual/harness"
import { BWRAP_BACKEND, bwrapBackend, bwrapProbeCommand, readBwrapVerdict } from "./bwrap.ts"
import type { BwrapProbeResult } from "./bwrap.ts"
import { unavailableVerdict } from "./verdict.ts"

/** Plazo del probe, en milisegundos: un `bwrap` colgado no puede bloquear el arranque. */
const DEFAULT_PROBE_TIMEOUT_MS = 5_000

/** Decodificador tolerante: el `stderr` de `bwrap` es texto del sistema. */
const UTF8 = new TextDecoder("utf-8")

/** Lo que el host aporta al probe. */
export interface SandboxProbeOptions {
  /** Puerto de procesos del host; el probe no ejecuta nada por su cuenta. */
  readonly runner: CommandRunner
  /** SO del host (`"linux"`, `"darwin"`, `"win32"`…): la selección la hace el host, no el paquete. */
  readonly platform: string
  /** Binario de `bwrap`; el host resuelve `RORQUAL_BWRAP` y el `PATH`. */
  readonly binary?: string
  /** Directorio de trabajo del probe; tiene que existir en el host. */
  readonly cwd: string
  /** Plazo del probe. Por defecto 5 s. */
  readonly timeoutMs?: number
}

/** Resultado del probe: el veredicto que se publica y el backend si el modo se puede aplicar. */
export interface SandboxSetup {
  readonly verdict: SandboxVerdict
  /**
   * Backend construido con el veredicto; ausente cuando no hay backend que aplicar.
   *
   * Sin backend el store falla cerrado para `read-only` y `workspace-write`, que es lo que el
   * veredicto `available: false` anuncia.
   */
  readonly backend?: SandboxBackend
}

/**
 * Prueba el sandbox del host y devuelve el veredicto con el backend ya construido.
 *
 * En Linux ejecuta el perfil `read-only` real; si pasa, intenta el endurecido con
 * `--disable-userns` y lo activa solo si también pasa (una versión vieja de `bwrap` no conoce la
 * opción, y eso no invalida el sandbox base). En macOS y Windows no hay backend montado en este
 * build: el veredicto lo dice con el motivo y no se ejecuta nada.
 */
export async function probeSandbox(options: SandboxProbeOptions): Promise<SandboxSetup> {
  if (options.platform !== "linux") {
    return {
      verdict: unavailableVerdict("none", platformReason(options.platform)),
    }
  }
  const base = readBwrapVerdict(await runProbe(options, false))
  if (!base.available) {
    return { verdict: withInstallHint(base) }
  }
  const hardened = readBwrapVerdict(await runProbe(options, true))
  const disableUserns = hardened.available
  return {
    verdict: base,
    backend: bwrapBackend({
      verdict: base,
      ...(options.binary === undefined ? {} : { binary: options.binary }),
      disableUserns,
    }),
  }
}

/** Ejecuta una variante del probe con el plazo del host. */
async function runProbe(
  options: SandboxProbeOptions,
  disableUserns: boolean,
): Promise<BwrapProbeResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError("the sandbox probe timeout must be a positive integer")
  }
  const probe = bwrapProbeCommand({
    ...(options.binary === undefined ? {} : { binary: options.binary }),
    disableUserns,
  })
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const output = await options.runner.run({
      command: probe.command,
      args: probe.args,
      cwd: options.cwd,
      // El probe no necesita variables: `bwrap` se resuelve por el `PATH` del host, que el puerto
      // de procesos conoce, y el perfil fija el locale del proceso.
      env: {},
      signal: controller.signal,
    })
    return { code: output.code, stderr: UTF8.decode(output.stderr) }
  } catch (error) {
    return { error: timedOut ? `the probe timed out after ${timeoutMs} ms` : describe(error) }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Añade al veredicto fallido la acción concreta de Linux.
 *
 * El texto de `bwrap` dice qué falló, no qué hacer: instalar el paquete, habilitar los namespaces de
 * usuario o apuntar `RORQUAL_BWRAP` a un binario fuera del `PATH`. El lanzador añade la salida
 * `--execution-mode full`; aquí no se nombra un flag que este paquete no conoce.
 */
function withInstallHint(verdict: SandboxVerdict): SandboxVerdict {
  const detail = verdict.reason ?? "the bwrap probe did not pass"
  return unavailableVerdict(
    BWRAP_BACKEND,
    `${detail}. Install bubblewrap and check that the kernel allows user namespaces, ` +
      "or point RORQUAL_BWRAP at the binary",
  )
}

/** Motivo por plataforma cuando no hay backend que aplicar. */
function platformReason(platform: string): string {
  if (platform === "darwin") {
    // El perfil Seatbelt existe en `seatbelt.ts`, pero no está verificado en un Mac real y ningún
    // host lo monta: prometerlo sería el reporte falso que el contrato prohíbe (P39).
    return "the macOS Seatbelt backend is not verified yet (P39): use --execution-mode full"
  }
  if (platform === "win32" || platform === "windows") {
    return "this build has no Windows sandbox: the native backend is P37"
  }
  return `there is no sandbox backend for platform "${platform}"`
}

/** Describe un error sin depender de su forma. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
