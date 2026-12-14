/**
 * Probe funcional del sandbox (Fase 16, E16.3; P37 para Windows MXC).
 *
 * El host aporta su `CommandRunner`, su `platform` y el `cwd`; aquí vive el protocolo: aplicar el
 * perfil de verdad una vez, interpretar el código de salida, intentar el endurecimiento opcional y
 * devolver el veredicto junto con el backend ya construido. Así los tres hosts no repiten la misma
 * conversación con `bwrap` o `wxc-exec.exe` y el veredicto que publica `--show` es exactamente el
 * que decide el montaje.
 *
 * El probe corre **una vez por arranque**: lo llama la fuente de `RootOptions`, que el lanzador
 * resuelve solo cuando necesita el árbol (`--show` o montar), nunca para `--help` o `--version`.
 */
import type {
  CommandRunner,
  SandboxBackend,
  SandboxCommand,
  SandboxVerdict,
} from "@rorqual/harness"
import { BWRAP_BACKEND, bwrapBackend, bwrapProbeCommand, readBwrapVerdict } from "./bwrap.ts"
import type { BwrapProbeResult } from "./bwrap.ts"
import { readWin32AbsolutePath } from "./inputs.ts"
import {
  MXC_BACKEND,
  mxcBackend,
  mxcHostProbeCommand,
  mxcProbeCommand,
  type MxcProbeResult,
  type MxcRunnerCommand,
  readMxcHostProbeVerdict,
  readMxcVerdict,
} from "./mxc.ts"
import { unavailableVerdict } from "./verdict.ts"

/** Plazo del probe, en milisegundos: un ejecutor colgado no puede bloquear el arranque. */
const DEFAULT_PROBE_TIMEOUT_MS = 5_000

/** Decodificador tolerante: el `stdout`/`stderr` del probe es texto del sistema. */
const UTF8 = new TextDecoder("utf-8")

/** Lo que el host aporta al probe. */
export interface SandboxProbeOptions {
  /** Puerto de procesos del host; el probe no ejecuta nada por su cuenta. */
  readonly runner: CommandRunner
  /** SO del host (`"linux"`, `"darwin"`, `"win32"`, `"windows"`…): la selección la hace el host. */
  readonly platform: string
  /** Binario de `bwrap` en Linux; el host resuelve `RORQUAL_BWRAP` y el `PATH`. */
  readonly binary?: string
  /** Binario de `wxc-exec.exe` en Windows; el host resuelve `RORQUAL_MXC_EXEC` y el `PATH`. */
  readonly mxcExec?: string
  /** Versión del contrato JSON de MXC (por defecto `"1.0.0"`); `RORQUAL_MXC_CONTRACT`. */
  readonly mxcContract?: string
  /** Puente `mxc-runner` aportado por el host en Windows (`hosts/deno`, `hosts/node`). */
  readonly mxcRunner?: MxcRunnerCommand
  /** Raíces de solo lectura adicionales para el backend MXC en Windows. */
  readonly mxcReadOnlyRoots?: readonly string[]
  /**
   * Entorno entregado a los comandos del probe.
   *
   * En Linux `bwrap` no necesita variables y queda `{}`. En Windows `wxc-exec.exe` y `mxc-runner`
   * necesitan las variables mínimas del sistema (`SYSTEMROOT`, `LOCALAPPDATA`, `PATH`, `TEMP`,
   * `TMP`…), que aporta el host.
   */
  readonly env?: Readonly<Record<string, string>>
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
 * - En Linux ejecuta el perfil `read-only` real de `bwrap`; si pasa, intenta el endurecido con
 *   `--disable-userns` y lo activa solo si también pasa.
 * - En Windows (`"win32"` / `"windows"`) ejecuta el probe de MXC en dos pasos: primero
 *   `wxc-exec.exe --probe` (capacidad del host, sin mutación de DACL ni `wxc-host-prep`) y después
 *   una corrida funcional real en `read-only` a través del `mxc-runner` del host. Sin `mxcRunner`,
 *   falla cerrado sin lanzar procesos.
 * - En macOS y otros SO no hay backend verificado montado: el veredicto lo dice y no ejecuta nada.
 */
export async function probeSandbox(options: SandboxProbeOptions): Promise<SandboxSetup> {
  const timeoutMs = readProbeTimeout(options.timeoutMs)
  if (options.platform === "linux") {
    return await probeLinux(options, timeoutMs)
  }
  if (options.platform === "win32" || options.platform === "windows") {
    return await probeWindows(options, timeoutMs)
  }
  return {
    verdict: unavailableVerdict("none", platformReason(options.platform)),
  }
}

/** Probe en Linux con `bwrap`. */
async function probeLinux(
  options: SandboxProbeOptions,
  timeoutMs: number,
): Promise<SandboxSetup> {
  const base = readBwrapVerdict(await runBwrapProbe(options, false, timeoutMs))
  if (!base.available) {
    return { verdict: withBwrapInstallHint(base) }
  }
  const hardened = readBwrapVerdict(await runBwrapProbe(options, true, timeoutMs))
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

/** Probe en Windows con Microsoft MXC (`wxc-exec.exe` + `mxc-runner`). */
async function probeWindows(
  options: SandboxProbeOptions,
  timeoutMs: number,
): Promise<SandboxSetup> {
  if (options.mxcRunner === undefined) {
    return {
      verdict: unavailableVerdict(
        MXC_BACKEND,
        "the Windows MXC backend requires a host mxc-runner",
      ),
    }
  }
  let probeCwd: string
  try {
    probeCwd = readWin32AbsolutePath(options.cwd, "cwd")
  } catch (error) {
    return {
      verdict: unavailableVerdict(MXC_BACKEND, describe(error)),
    }
  }

  const mxcBinary = options.mxcExec
  const hostProbe = mxcHostProbeCommand(mxcBinary === undefined ? {} : { binary: mxcBinary })
  const hostResult = await runCommandWithTimeout(
    options.runner,
    hostProbe,
    probeCwd,
    options.env ?? {},
    timeoutMs,
  )
  const hostVerdict = readMxcHostProbeVerdict(hostResult)
  if (!hostVerdict.ok) {
    return {
      verdict: withMxcInstallHint(
        unavailableVerdict(MXC_BACKEND, hostVerdict.reason ?? "the wxc-exec host probe failed"),
      ),
    }
  }

  const mxcOptions = {
    ...(mxcBinary === undefined ? {} : { binary: mxcBinary }),
    ...(options.mxcContract === undefined ? {} : { contractVersion: options.mxcContract }),
    runner: options.mxcRunner,
    ...(options.mxcReadOnlyRoots === undefined ? {} : { readOnlyRoots: options.mxcReadOnlyRoots }),
    probeCwd,
  }
  const functionalProbe = mxcProbeCommand(mxcOptions)
  const functionalResult = await runCommandWithTimeout(
    options.runner,
    functionalProbe,
    probeCwd,
    options.env ?? {},
    timeoutMs,
  )
  const verdict = readMxcVerdict(functionalResult)
  if (!verdict.available) {
    return { verdict: withMxcInstallHint(verdict) }
  }
  return {
    verdict,
    backend: mxcBackend({
      verdict,
      ...mxcOptions,
    }),
  }
}

/** Valida el plazo del probe. */
function readProbeTimeout(value: number | undefined): number {
  const timeoutMs = value ?? DEFAULT_PROBE_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new TypeError("the sandbox probe timeout must be a positive integer")
  }
  return timeoutMs
}

/** Ejecuta una variante del probe de `bwrap` con el plazo del host. */
async function runBwrapProbe(
  options: SandboxProbeOptions,
  disableUserns: boolean,
  timeoutMs: number,
): Promise<BwrapProbeResult> {
  const probe = bwrapProbeCommand({
    ...(options.binary === undefined ? {} : { binary: options.binary }),
    disableUserns,
  })
  // El probe de bwrap no necesita variables: `bwrap` se resuelve por el `PATH` del host y el
  // perfil fija el locale del proceso.
  const result = await runCommandWithTimeout(
    options.runner,
    probe,
    options.cwd,
    options.env ?? {},
    timeoutMs,
  )
  return {
    ...(result.code === undefined ? {} : { code: result.code }),
    ...(result.stderr === undefined ? {} : { stderr: result.stderr }),
    ...(result.error === undefined ? {} : { error: result.error }),
  }
}

/** Ejecuta un comando de probe con `AbortController` acotado por `timeoutMs`. */
async function runCommandWithTimeout(
  runner: CommandRunner,
  probe: SandboxCommand,
  cwd: string,
  env: Readonly<Record<string, string>>,
  timeoutMs: number,
): Promise<MxcProbeResult> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const output = await runner.run({
      command: probe.command,
      args: probe.args,
      cwd,
      env,
      signal: controller.signal,
    })
    return {
      code: output.code,
      stdout: UTF8.decode(output.stdout),
      stderr: UTF8.decode(output.stderr),
    }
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
function withBwrapInstallHint(verdict: SandboxVerdict): SandboxVerdict {
  const detail = verdict.reason ?? "the bwrap probe did not pass"
  return unavailableVerdict(
    BWRAP_BACKEND,
    `${detail}. Install bubblewrap and check that the kernel allows user namespaces, ` +
      "or point RORQUAL_BWRAP at the binary",
  )
}

/** Añade al veredicto fallido la acción concreta de Windows (MXC). */
function withMxcInstallHint(verdict: SandboxVerdict): SandboxVerdict {
  const detail = verdict.reason ?? "the mxc probe did not pass"
  return unavailableVerdict(
    MXC_BACKEND,
    `${detail}. Requires Windows 11 24H2+ and @microsoft/mxc-sdk (wxc-exec.exe, contract 1.0.0) ` +
      "installed, on PATH, or pointed to by RORQUAL_MXC_EXEC",
  )
}

/** Motivo por plataforma cuando no hay backend que aplicar. */
function platformReason(platform: string): string {
  if (platform === "darwin") {
    // El perfil Seatbelt existe en `seatbelt.ts`, pero no está verificado en un Mac real y ningún
    // host lo monta: prometerlo sería el reporte falso que el contrato prohíbe (P40).
    return "the macOS Seatbelt backend is not verified yet (P40): use --execution-mode full"
  }
  return `there is no sandbox backend for platform "${platform}"`
}

/** Describe un error sin depender de su forma. */
function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
