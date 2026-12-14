/**
 * Backend `mxc` de contención de procesos en Windows 11 24H2+ con Microsoft Execution Containers
 * (**P37**, diseño en `dev-docs/mejoras/sandbox-windows-mxc.md`).
 *
 * A diferencia de `bwrap` —que recibe toda la política en `argv`—, `wxc-exec.exe` recibe un
 * archivo JSON en disco y necesita un directorio temporal privado por invocación. Para conservar
 * `@rorqual/sandbox` libre de I/O y de APIs de host (**D233**, `check:no-host`), el backend usa el
 * patrón de dos mitades:
 *
 * 1. Este módulo puro valida rutas Win32, construye el `argv` que invoca al `mxc-runner` del host,
 *    genera la política JSON `1.0.0` (`buildMxcRequest`), interpreta el probe (`readMxcVerdict`) y
 *    extrae denegaciones de archivo del reporte de `captureDenials`.
 * 2. Cada host (`hosts/deno`, `hosts/node`) aporta un `mxc-runner` mínimo que parsea esos flags
 *    con `parseMxcRunnerArgs`, crea el directorio temporal privado fuera del workspace, escribe el
 *    JSON de `buildMxcRequest`, ejecuta `wxc-exec.exe <request.json>` y limpia el scratch al salir.
 *
 * Decisiones del perfil:
 *
 * - **Backend concreto `processcontainer`** con contrato `1.0.0` por defecto (configurable para
 *   pruebas con `contractVersion`), sin activar backends experimentales.
 * - **Grado reportado `partial` (D236):** los *hard links* NTFS, las diferencias de tier de
 *   lectura por build de Windows 11 y la red abierta (**D235**) impiden prometer `full`.
 * - **Sin mutación de DACL (`allowDaclMutation: false`):** el sandbox no modifica ACLs NTFS del
 *   disco del usuario; si el probe detecta `appcontainer-dacl` o `needsDaclAugmentation`, falla
 *   cerrado.
 * - **UI básica permitida sin clipboard ni inyección:** `ui: { disable: false, clipboard: "none",
 *   injection: false }` evita `STATUS_DLL_INIT_FAILED` (`0xC0000142`) en PowerShell, Node y otras
 *   herramientas Windows.
 * - **Sin `timeout` en el JSON:** los plazos son propiedad de `shell.ts` vía `AbortSignal` para
 *   reportar siempre `HarnessErrorCode.TIMEOUT`.
 * - **Denegaciones deterministas:** `captureDenials` en modo `"block"` permite que el `mxc-runner`
 *   emita `[rorqual-mxc: denied] …` solo cuando el kernel registró una denegación de archivo real,
 *   independiente del idioma y de la página de códigos OEM del sistema.
 */
import type {
  ConfinedCommand,
  ContainmentEnforcement,
  ExecutionMode,
  SandboxBackend,
  SandboxCommand,
  SandboxPolicy,
  SandboxRequest,
  SandboxVerdict,
} from "@rorqual/harness"
import {
  isWin32PathInside,
  isWin32VolumeRoot,
  readBinary,
  readWin32AbsolutePath,
  readWin32ReadOnlyRoots,
  readWin32WritableRoots,
} from "./inputs.ts"
import { readBackendVerdict, REASON_LIMIT, unavailableVerdict } from "./verdict.ts"

/** Nombre del backend en el reporte de contención. */
export const MXC_BACKEND = "mxc"

/** Binario por defecto; el host puede apuntar a otro con `RORQUAL_MXC_EXEC`. */
export const DEFAULT_MXC_EXEC = "wxc-exec.exe"

/** Versión estable del contrato JSON de MXC (GA v1.0). */
export const MXC_CONTRACT_VERSION = "1.0.0"

/**
 * Prefijo canónico que emite `mxc-runner` en `stderr` únicamente cuando el proceso hijo termina
 * con error y MXC registró una denegación de archivo del kernel.
 */
export const MXC_DENIAL_PREFIX = "[rorqual-mxc: denied]"

/**
 * Dialecto de denegación de MXC.
 *
 * A diferencia de `bwrap`, en Windows los mensajes de `ERROR_ACCESS_DENIED` dependen del idioma
 * del sistema y suelen escribirse en página de códigos OEM. La firma canónica del `mxc-runner`
 * elimina traducciones, páginas de códigos y falsos positivos.
 */
export const MXC_DENIAL_SIGNATURES: readonly string[] = Object.freeze([
  MXC_DENIAL_PREFIX,
])

/** Grados que aplica MXC cuando el probe pasa (D236). */
const MXC_ENFORCEMENT: Readonly<Record<ExecutionMode, ContainmentEnforcement>> = Object.freeze({
  "read-only": "partial",
  "workspace-write": "partial",
  full: "none",
})

/** Directorio de trabajo de respaldo para el probe funcional cuando el llamador no pasa `cwd`. */
const DEFAULT_PROBE_CWD = "C:\\Windows\\System32"

/** Comando mínimo ejecutado por el probe funcional en `read-only`. */
const PROBE_COMMAND = "cmd.exe"
const PROBE_ARGS: readonly string[] = Object.freeze(["/d", "/c", "exit 0"])

/** Invocación del puente `mxc-runner` aportada por el host. */
export interface MxcRunnerCommand {
  /** Binario del runtime del host (p. ej. `deno`, `node` o `bun`). */
  readonly command: string
  /** Argumentos fijos antes de los flags del `mxc-runner` (p. ej. la ruta o URL del script). */
  readonly args: readonly string[]
}

/** Opciones comunes del perfil MXC. */
export interface MxcOptions {
  /** Binario de `wxc-exec.exe`. Por defecto `wxc-exec.exe` (en `PATH` o `RORQUAL_MXC_EXEC`). */
  readonly binary?: string
  /** Versión del esquema JSON emitida; por defecto `"1.0.0"`. */
  readonly contractVersion?: string
  /** Puente `mxc-runner` del host que materializa el `request.json` y el scratch efímero. */
  readonly runner: MxcRunnerCommand
  /** Raíces de solo lectura adicionales configuradas por el despliegue. */
  readonly readOnlyRoots?: readonly string[]
  /** Directorio de trabajo Win32 para `probeCommand()`; por defecto `C:\Windows\System32`. */
  readonly probeCwd?: string
}

/** Opciones del backend MXC: perfil más veredicto del probe del host. */
export interface MxcBackendOptions extends MxcOptions {
  /** Veredicto del probe funcional; obligatorio. */
  readonly verdict: SandboxVerdict
}

/** Resultado crudo de un paso del probe ejecutado por el host. */
export interface MxcProbeResult {
  readonly code?: number
  /** `stdout` decodificado del probe (usado por `wxc-exec.exe --probe`). */
  readonly stdout?: string
  /** `stderr` decodificado del probe. */
  readonly stderr?: string
  /** Motivo del host cuando el probe no se pudo ejecutar. */
  readonly error?: string
}

/** Resultado interpretado del paso 1 del probe (`wxc-exec.exe --probe`). */
export interface MxcHostProbeVerdict {
  readonly ok: boolean
  readonly tier?: string
  readonly reason?: string
}

/** Argumentos estructurados que viajan entre `mxcBackend` y `mxc-runner`. */
export interface MxcRunnerInvocation {
  readonly exec: string
  readonly mode: "workspace-write" | "read-only"
  readonly cwd: string
  readonly contractVersion: string
  readonly writableRoots: readonly string[]
  readonly readOnlyRoots: readonly string[]
  readonly command: string
  readonly args: readonly string[]
}

/** Opciones para construir la petición JSON de MXC (`buildMxcRequest`). */
export interface BuildMxcRequestOptions {
  readonly mode: "workspace-write" | "read-only"
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  readonly writableRoots?: readonly string[]
  readonly readOnlyRoots?: readonly string[]
  /** Directorio temporal privado (`tmp/`) creado por el `mxc-runner` fuera del workspace. */
  readonly tempDir?: string
  /** Archivo destino para `captureDenials` dentro del scratch privado del `mxc-runner`. */
  readonly denialsOutputPath?: string
  /** Variables de entorno del proceso hijo (`KEY=VALUE` en el JSON). */
  readonly env?: Readonly<Record<string, string>>
  /** Versión del esquema MXC; por defecto `"1.0.0"`. */
  readonly contractVersion?: string
}

/** Esquema JSON `1.0.0` aceptado por `wxc-exec.exe` para `processcontainer`. */
export interface MxcRequest {
  readonly version: string
  readonly containment: "processcontainer"
  readonly process: {
    readonly commandLine: string
    readonly cwd: string
    readonly env?: readonly string[]
  }
  readonly filesystem: {
    readonly readonlyPaths: readonly string[]
    readonly readwritePaths: readonly string[]
  }
  readonly ui: {
    readonly disable: false
    readonly clipboard: "none"
    readonly injection: false
  }
  readonly network: {
    readonly egress: {
      readonly default: "allow"
    }
    readonly ingress: {
      readonly default: "allow"
      readonly hostLoopback: "allow"
    }
  }
  readonly fallback: {
    readonly allowDaclMutation: false
  }
  readonly telemetry: {
    readonly enabled: false
  }
  readonly processContainer: {
    readonly capabilities: readonly string[]
    readonly captureDenials?: {
      readonly mode: "block"
      readonly outputPath: string
    }
  }
}

/** Resultado de leer el puntero JSON de `captureDenials` en `stderr`. */
export interface MxcDenialPointerResult {
  readonly outputPath?: string
  readonly totalDenials?: number
  /** `stderr` sin la línea interna de metadatos JSON de `captureDenials`. */
  readonly cleanStderr: string
}

/** Denegación de archivo registrada por el kernel en el reporte de `captureDenials`. */
export interface MxcFileDenial {
  readonly resource: string
  readonly accessType?: string
}

/**
 * Cita un `command` y sus `args` como línea de comandos de Windows (`CommandLineToArgvW` / CRT).
 *
 * Reglas de Win32:
 * - Un argumento vacío se cita como `""`.
 * - Un argumento sin espacios en blanco ni comillas dobles viaja sin comillas.
 * - Si necesita comillas, cada bloque de `k` barras invertidas justo antes de una comilla doble se
 *   duplica (`2k`) seguido de `\"`, y cada bloque de `k` barras invertidas al final se duplica
 *   antes de la comilla de cierre.
 */
export function quoteWin32Argv(command: string, args: readonly string[]): string {
  const argv = [
    readCommandToken(command, "command"),
    ...args.map((arg, index) => {
      if (typeof arg !== "string") {
        throw new TypeError(`command argument ${index} must be a string`)
      }
      if (arg.includes("\0")) {
        throw new TypeError(`command argument ${index} cannot contain a NUL byte`)
      }
      return arg
    }),
  ]
  return argv.map(quoteWin32Token).join(" ")
}

/** Cita un único token según las reglas de `CommandLineToArgvW`. */
function quoteWin32Token(token: string): string {
  if (token.length === 0) return '""'
  if (!/[\s"]/.test(token)) return token
  let result = '"'
  let backslashes = 0
  for (let index = 0; index < token.length; index++) {
    const ch = token[index]
    if (ch === "\\") {
      backslashes++
      continue
    }
    if (ch === '"') {
      result += "\\".repeat(backslashes * 2 + 1) + '"'
      backslashes = 0
      continue
    }
    if (backslashes > 0) {
      result += "\\".repeat(backslashes)
      backslashes = 0
    }
    result += ch
  }
  if (backslashes > 0) result += "\\".repeat(backslashes * 2)
  result += '"'
  return result
}

/**
 * Construye el documento JSON de política `1.0.0` que consume `wxc-exec.exe`.
 *
 * Es la única fuente de verdad de la política MXC: tanto las pruebas puras como los `mxc-runner`
 * de Deno, Node y Bun llaman a esta función.
 */
export function buildMxcRequest(options: BuildMxcRequestOptions): MxcRequest {
  if (options.mode !== "workspace-write" && options.mode !== "read-only") {
    throw new RangeError(`mxc cannot build a request for execution mode: ${String(options.mode)}`)
  }
  const version = readContractVersion(options.contractVersion)
  const cwd = readWin32AbsolutePath(options.cwd, "cwd")
  const commandLine = quoteWin32Argv(options.command, options.args)
  const readOnlyPaths = [...readWin32ReadOnlyRoots(options.readOnlyRoots, MXC_BACKEND)]

  let readwritePaths: string[] = []
  if (options.mode === "workspace-write") {
    const writable = readWin32WritableRoots(options.writableRoots ?? [], MXC_BACKEND)
    readwritePaths = [...writable]
    if (options.tempDir !== undefined) {
      const tempDir = readWin32AbsolutePath(options.tempDir, "tempDir")
      if (isWin32VolumeRoot(tempDir)) {
        throw new TypeError(`${MXC_BACKEND} tempDir cannot be a volume root: ${tempDir}`)
      }
      if (!readwritePaths.some((root) => root.toLowerCase() === tempDir.toLowerCase())) {
        readwritePaths.push(tempDir)
      }
    }
  }

  const denialsOutputPath = options.denialsOutputPath === undefined
    ? undefined
    : readWin32AbsolutePath(options.denialsOutputPath, "denialsOutputPath")
  if (denialsOutputPath !== undefined && isWin32VolumeRoot(denialsOutputPath)) {
    throw new TypeError(`${MXC_BACKEND} denialsOutputPath cannot be a volume root`)
  }

  const envList = formatEnvEntries(options.env)

  return Object.freeze({
    version,
    containment: "processcontainer",
    process: Object.freeze({
      commandLine,
      cwd,
      ...(envList === undefined ? {} : { env: Object.freeze(envList) }),
    }),
    filesystem: Object.freeze({
      readonlyPaths: Object.freeze(readOnlyPaths),
      readwritePaths: Object.freeze(readwritePaths),
    }),
    ui: Object.freeze({
      disable: false,
      clipboard: "none",
      injection: false,
    }),
    network: Object.freeze({
      egress: Object.freeze({ default: "allow" }),
      ingress: Object.freeze({ default: "allow", hostLoopback: "allow" }),
    }),
    fallback: Object.freeze({
      allowDaclMutation: false,
    }),
    telemetry: Object.freeze({
      enabled: false,
    }),
    processContainer: Object.freeze({
      capabilities: Object.freeze(["internetClient", "privateNetworkClientServer"]),
      ...(denialsOutputPath === undefined ? {} : {
        captureDenials: Object.freeze({
          mode: "block" as const,
          outputPath: denialsOutputPath,
        }),
      }),
    }),
  })
}

/**
 * Resuelve el directorio base del scratch efímero del `mxc-runner` (`%LOCALAPPDATA%\Temp`,
 * `%TEMP%` o `%TMP%`) y rechaza si apunta al workspace o vive dentro de él.
 */
export function resolveMxcScratchBase(
  env: Readonly<Record<string, string>>,
  protectedRoots: readonly string[],
): string {
  const localAppData = readEnvCaseInsensitive(env, "LOCALAPPDATA")
  const candidate = localAppData !== undefined
    ? `${readWin32AbsolutePath(localAppData, "LOCALAPPDATA")}\\Temp`
    : readEnvCaseInsensitive(env, "TEMP") ?? readEnvCaseInsensitive(env, "TMP")
  if (candidate === undefined) {
    throw new Error(
      "mxc-runner requires LOCALAPPDATA, TEMP, or TMP to create an isolated scratch directory",
    )
  }
  const base = readWin32AbsolutePath(candidate, "scratch base")
  if (isWin32VolumeRoot(base)) {
    throw new TypeError(`mxc-runner scratch base cannot be a volume root: ${base}`)
  }
  for (const root of protectedRoots) {
    const normalizedRoot = readWin32AbsolutePath(root, "protected root")
    if (isWin32PathInside(normalizedRoot, base)) {
      throw new Error(
        `mxc-runner refuses to use a scratch directory inside a workspace root: ${base}`,
      )
    }
  }
  return base
}

/** Verifica que el directorio scratch creado por el `mxc-runner` quede fuera de toda raíz protegida. */
export function validateMxcScratchDir(
  scratchDir: string,
  protectedRoots: readonly string[],
): string {
  const normalized = readWin32AbsolutePath(scratchDir, "scratchDir")
  if (isWin32VolumeRoot(normalized)) {
    throw new TypeError(`mxc-runner scratch directory cannot be a volume root: ${normalized}`)
  }
  for (const root of protectedRoots) {
    const normalizedRoot = readWin32AbsolutePath(root, "protected root")
    if (
      isWin32PathInside(normalizedRoot, normalized) || isWin32PathInside(normalized, normalizedRoot)
    ) {
      throw new Error(
        `mxc-runner refuses to use a scratch directory overlapping a workspace root: ${normalized}`,
      )
    }
  }
  return normalized
}

/**
 * Raíces mínimas de solo lectura derivadas del entorno de Windows para tiers sin lecturas
 * ambiente (`AppContainer` + BFS). Nunca incluye una raíz de volumen (`C:\`).
 */
export function defaultMxcReadOnlyRoots(env: Readonly<Record<string, string>>): readonly string[] {
  const candidates = [
    readEnvCaseInsensitive(env, "SYSTEMROOT") ?? readEnvCaseInsensitive(env, "WINDIR") ??
      "C:\\Windows",
    readEnvCaseInsensitive(env, "PROGRAMFILES"),
    readEnvCaseInsensitive(env, "PROGRAMFILES(X86)"),
  ]
  const valid: string[] = []
  const seen = new Set<string>()
  for (const raw of candidates) {
    if (raw === undefined || raw.trim().length === 0) continue
    let normalized: string
    try {
      normalized = readWin32AbsolutePath(raw, "read-only root")
    } catch {
      continue
    }
    if (isWin32VolumeRoot(normalized)) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    valid.push(normalized)
  }
  return Object.freeze(valid)
}

/** Serializa la invocación del `mxc-runner` en flags explícitos. */
export function formatMxcRunnerArgs(invocation: MxcRunnerInvocation): readonly string[] {
  const exec = readBinary(invocation.exec, DEFAULT_MXC_EXEC, "mxc exec")
  const contractVersion = readContractVersion(invocation.contractVersion)
  const cwd = readWin32AbsolutePath(invocation.cwd, "cwd")
  const command = readCommandToken(invocation.command, "command")
  const args: string[] = [
    "--exec",
    exec,
    "--mode",
    invocation.mode,
    "--cwd",
    cwd,
    "--contract",
    contractVersion,
  ]
  if (invocation.mode === "workspace-write") {
    for (const root of readWin32WritableRoots(invocation.writableRoots, MXC_BACKEND)) {
      args.push("--writable", root)
    }
  }
  for (const root of readWin32ReadOnlyRoots(invocation.readOnlyRoots, MXC_BACKEND)) {
    args.push("--readonly", root)
  }
  args.push("--", command)
  for (let index = 0; index < invocation.args.length; index++) {
    const arg = invocation.args[index]
    if (typeof arg !== "string" || arg.includes("\0")) {
      throw new TypeError(`mxc command argument ${index} must be a string without NUL`)
    }
    args.push(arg)
  }
  return Object.freeze(args)
}

/**
 * Parsea y re-valida los flags que recibe `mxc-runner` en su línea de comandos.
 *
 * Compartido por los runners de Deno, Node y Bun para que el contrato de flags tenga una sola
 * fuente de verdad.
 */
export function parseMxcRunnerArgs(argv: readonly string[]): MxcRunnerInvocation {
  let exec: string | undefined
  let mode: string | undefined
  let cwd: string | undefined
  let contractVersion: string | undefined
  const writable: string[] = []
  const readonly: string[] = []

  let separator = -1
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index]
    if (token === "--") {
      separator = index
      break
    }
    const next = argv[index + 1]
    if (next === undefined) {
      throw new TypeError(`mxc-runner flag ${token} requires a value`)
    }
    if (token === "--exec") {
      exec = next
      index++
    } else if (token === "--mode") {
      mode = next
      index++
    } else if (token === "--cwd") {
      cwd = next
      index++
    } else if (token === "--contract") {
      contractVersion = next
      index++
    } else if (token === "--writable") {
      writable.push(next)
      index++
    } else if (token === "--readonly") {
      readonly.push(next)
      index++
    } else {
      throw new TypeError(`mxc-runner unknown flag: ${token}`)
    }
  }

  if (separator < 0) {
    throw new TypeError("mxc-runner requires '--' before the target command")
  }
  const rest = argv.slice(separator + 1)
  if (rest.length === 0) {
    throw new TypeError("mxc-runner requires a target command after '--'")
  }
  if (mode !== "workspace-write" && mode !== "read-only") {
    throw new RangeError(`mxc-runner invalid mode: ${String(mode)}`)
  }
  const validatedExec = readBinary(exec, DEFAULT_MXC_EXEC, "mxc exec")
  const validatedCwd = readWin32AbsolutePath(cwd, "cwd")
  const validatedContract = readContractVersion(contractVersion)
  const validatedWritable = mode === "workspace-write"
    ? readWin32WritableRoots(writable, MXC_BACKEND)
    : Object.freeze([])
  const validatedReadOnly = readWin32ReadOnlyRoots(readonly, MXC_BACKEND)
  const command = readCommandToken(rest[0], "command")
  const commandArgs = rest.slice(1)
  for (let index = 0; index < commandArgs.length; index++) {
    if (commandArgs[index].includes("\0")) {
      throw new TypeError(`mxc-runner command argument ${index} cannot contain a NUL byte`)
    }
  }
  return Object.freeze({
    exec: validatedExec,
    mode,
    cwd: validatedCwd,
    contractVersion: validatedContract,
    writableRoots: validatedWritable,
    readOnlyRoots: validatedReadOnly,
    command,
    args: Object.freeze(commandArgs),
  })
}

/** Paso 1 del probe: comprueba capacidad del host sin crear contenedor (`wxc-exec.exe --probe`). */
export function mxcHostProbeCommand(
  options: { readonly binary?: string } = {},
): SandboxCommand {
  const binary = readBinary(options.binary, DEFAULT_MXC_EXEC, "mxc binary")
  return Object.freeze({
    command: binary,
    args: Object.freeze(["--probe"]),
  })
}

/**
 * Interpreta la salida de `wxc-exec.exe --probe`.
 *
 * Rechaza cualquier fallo del binario, cualquier host que exija mutación de DACL
 * (`appcontainer-dacl` o `needsDaclAugmentation: true`) o que informe preparación administrativa
 * pendiente (`wxc-host-prep`).
 */
export function readMxcHostProbeVerdict(probe: unknown): MxcHostProbeVerdict {
  const result = readProbeResult(probe)
  if (result.error !== undefined) {
    return Object.freeze({
      ok: false,
      reason: `the wxc-exec host probe could not run: ${result.error}`,
    })
  }
  if (result.code !== 0) {
    const detail = firstLineOf(result.stderr) || firstLineOf(result.stdout)
    return Object.freeze({
      ok: false,
      reason: `the wxc-exec host probe failed (exit ${result.code})${detail}`,
    })
  }
  const stdout = result.stdout?.trim() ?? ""
  if (stdout.startsWith("{")) {
    let parsed: unknown
    try {
      parsed = JSON.parse(stdout)
    } catch {
      return Object.freeze({ ok: true })
    }
    if (typeof parsed === "object" && parsed !== null) {
      const record = parsed as {
        readonly tier?: unknown
        readonly needsDaclAugmentation?: unknown
        readonly warnings?: unknown
      }
      const tier = typeof record.tier === "string" ? record.tier : undefined
      if (tier === "appcontainer-dacl" || record.needsDaclAugmentation === true) {
        return Object.freeze({
          ok: false,
          ...(tier === undefined ? {} : { tier }),
          reason:
            "MXC reported a host tier that requires NTFS DACL mutation (disabled by default); " +
            "Windows 11 24H2+ native ProcessContainer is required",
        })
      }
      if (Array.isArray(record.warnings)) {
        for (const warning of record.warnings) {
          if (typeof warning === "string" && warning.toLowerCase().includes("wxc-host-prep")) {
            return Object.freeze({
              ok: false,
              ...(tier === undefined ? {} : { tier }),
              reason: `MXC reported that administrative host preparation is required: ${
                warning.slice(0, REASON_LIMIT)
              }`,
            })
          }
        }
      }
      return Object.freeze({ ok: true, ...(tier === undefined ? {} : { tier }) })
    }
  }
  return Object.freeze({ ok: true })
}

/**
 * Paso 2 del probe: ejecuta `cmd.exe /d /c exit 0` en `read-only` a través del `mxc-runner`.
 *
 * Verifica de extremo a extremo el runner, el binario `wxc-exec.exe`, la versión de contrato
 * (`1.0.0`) y la creación real del contenedor `ProcessContainer`.
 */
export function mxcProbeCommand(options: MxcOptions): SandboxCommand {
  const runner = readRunnerCommand(options.runner)
  const exec = readBinary(options.binary, DEFAULT_MXC_EXEC, "mxc binary")
  const contractVersion = readContractVersion(options.contractVersion)
  const cwd = readWin32AbsolutePath(options.probeCwd ?? DEFAULT_PROBE_CWD, "probeCwd")
  const readOnlyRoots = readWin32ReadOnlyRoots(options.readOnlyRoots, MXC_BACKEND)
  const runnerArgs = formatMxcRunnerArgs({
    exec,
    mode: "read-only",
    cwd,
    contractVersion,
    writableRoots: [],
    readOnlyRoots,
    command: PROBE_COMMAND,
    args: PROBE_ARGS,
  })
  return Object.freeze({
    command: runner.command,
    args: Object.freeze([...runner.args, ...runnerArgs]),
  })
}

/** Interpreta el resultado del probe funcional de MXC. */
export function readMxcVerdict(probe: unknown): SandboxVerdict {
  const result = readProbeResult(probe)
  if (result.error !== undefined) {
    return unavailableVerdict(MXC_BACKEND, `the mxc probe could not run: ${result.error}`)
  }
  if (result.code === 0) {
    return Object.freeze({
      available: true,
      backend: MXC_BACKEND,
      enforcement: MXC_ENFORCEMENT,
    })
  }
  const detail = firstLineOf(result.stderr) || firstLineOf(result.stdout)
  return unavailableVerdict(
    MXC_BACKEND,
    `the mxc probe failed (exit ${result.code})${detail}`,
  )
}

/**
 * Construye el backend MXC con el veredicto del probe del host.
 *
 * Misma disciplina de fallo cerrado que `bwrapBackend`: el veredicto debe ser de `"mxc"`, un
 * veredicto «no disponible» rechaza `confine` y `full` devuelve el `argv` sin envolver.
 */
export function mxcBackend(options: MxcBackendOptions): SandboxBackend {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("mxcBackend requires options with a probe verdict and runner")
  }
  const verdict = readBackendVerdict(options.verdict, MXC_BACKEND)
  const runner = readRunnerCommand(options.runner)
  const binary = readBinary(options.binary, DEFAULT_MXC_EXEC, "mxc binary")
  const contractVersion = readContractVersion(options.contractVersion)
  const readOnlyRoots = readWin32ReadOnlyRoots(options.readOnlyRoots, MXC_BACKEND)
  const probeCwd = readWin32AbsolutePath(options.probeCwd ?? DEFAULT_PROBE_CWD, "probeCwd")
  const backendOptions: MxcOptions = {
    binary,
    contractVersion,
    runner,
    readOnlyRoots,
    probeCwd,
  }
  return Object.freeze({
    name: MXC_BACKEND,
    denialSignatures: MXC_DENIAL_SIGNATURES,
    probeCommand: () => mxcProbeCommand(backendOptions),
    enforcement(mode: ExecutionMode): ContainmentEnforcement | undefined {
      if (mode === "full") return "none"
      if (!verdict.available) return undefined
      const grade = verdict.enforcement[mode]
      return grade === "full" || grade === "partial" ? grade : undefined
    },
    confine(spec: SandboxRequest, policy: SandboxPolicy): ConfinedCommand {
      if (policy.mode === "full") {
        return Object.freeze({ command: spec.command, args: Object.freeze([...spec.args]) })
      }
      if (policy.mode !== "workspace-write" && policy.mode !== "read-only") {
        throw new RangeError(`mxc cannot confine an unknown execution mode: ${policy.mode}`)
      }
      if (!verdict.available) {
        throw new Error(
          `mxc is not available: ${verdict.reason ?? "the probe did not pass"}`,
        )
      }
      const cwd = readWin32AbsolutePath(spec.cwd, "cwd")
      const writableRoots = policy.mode === "workspace-write"
        ? readWin32WritableRoots(policy.writableRoots, MXC_BACKEND)
        : Object.freeze([])
      const runnerArgs = formatMxcRunnerArgs({
        exec: binary,
        mode: policy.mode,
        cwd,
        contractVersion,
        writableRoots,
        readOnlyRoots,
        command: spec.command,
        args: spec.args,
      })
      return Object.freeze({
        command: runner.command,
        args: Object.freeze([...runner.args, ...runnerArgs]),
      })
    },
  })
}

/**
 * Busca la línea de puntero JSON de `captureDenials` emitida por `wxc-exec.exe` en `stderr` y la
 * separa de la salida real del proceso hijo.
 */
export function parseMxcDenialPointer(stderr: string): MxcDenialPointerResult {
  let outputPath: string | undefined
  let totalDenials: number | undefined
  const kept: string[] = []
  const lines = stderr.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith("{") && trimmed.includes('"captureDenials"')) {
      try {
        const parsed = JSON.parse(trimmed) as {
          readonly type?: unknown
          readonly outputPath?: unknown
          readonly totalDenials?: unknown
        }
        if (parsed.type === "captureDenials") {
          if (typeof parsed.outputPath === "string" && parsed.outputPath.length > 0) {
            outputPath = parsed.outputPath
          }
          if (typeof parsed.totalDenials === "number" && Number.isInteger(parsed.totalDenials)) {
            totalDenials = parsed.totalDenials
          }
          continue
        }
      } catch {
        // No era JSON válido: se conserva como salida normal del proceso.
      }
    }
    kept.push(line)
  }
  return Object.freeze({
    ...(outputPath === undefined ? {} : { outputPath }),
    ...(totalDenials === undefined ? {} : { totalDenials }),
    cleanStderr: kept.join("\n"),
  })
}

/** Tipos de acceso en `captureDenials` que corresponden a una escritura denegada (D236). */
const WRITE_ACCESS_TYPES = new Set(["write", "delete", "modify", "create"])

/**
 * Extrae las denegaciones de **escritura** de archivo registradas por el kernel en el JSON de
 * `captureDenials`.
 *
 * Filtra únicamente `resourceType: "file"` con `accessType` de escritura (`"write"`, etc.): los
 * procesos Windows (`cmd.exe`, `git.exe`, `node.exe`) suelen sondear directorios padre (`read C:\`)
 * al arrancar, y clasificar esas lecturas incidentales convertiría un fallo normal (`exit 7`) en
 * una falsa denegación del sandbox. Coincide con la frontera de `bwrap` (`EROFS`, solo escrituras).
 */
export function extractMxcFileDenials(reportJson: string): readonly MxcFileDenial[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(reportJson)
  } catch {
    return Object.freeze([])
  }
  if (typeof parsed !== "object" || parsed === null) return Object.freeze([])
  const list = (parsed as { readonly denials?: unknown }).denials
  if (!Array.isArray(list)) return Object.freeze([])
  const result: MxcFileDenial[] = []
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue
    const record = entry as {
      readonly resource?: unknown
      readonly path?: unknown
      readonly resourceType?: unknown
      readonly type?: unknown
      readonly accessType?: unknown
      readonly operation?: unknown
    }
    const kind = typeof record.resourceType === "string"
      ? record.resourceType
      : typeof record.type === "string"
      ? record.type
      : undefined
    if (kind === undefined || kind.toLowerCase() !== "file") continue
    const accessType = typeof record.accessType === "string"
      ? record.accessType
      : typeof record.operation === "string"
      ? record.operation
      : undefined
    if (accessType === undefined || !WRITE_ACCESS_TYPES.has(accessType.toLowerCase())) continue
    const resource = typeof record.resource === "string"
      ? record.resource
      : typeof record.path === "string"
      ? record.path
      : undefined
    if (resource === undefined || resource.length === 0) continue
    // Las aperturas de manejador sobre directorios con barra final (p. ej. `C:\` o
    // `...\WindowsApps\Microsoft.PowerShell_...\` por sondeo AppX/ConPTY) no son escrituras de
    // archivo: una escritura o creación real (`echo > x.txt`, `mkdir sub`) apunta a un nombre sin
    // barra final. Ignorarlas evita falsos positivos sin relajar la contención del kernel.
    if (resource.endsWith("\\") || resource.endsWith("/")) continue
    result.push(
      Object.freeze({
        resource,
        accessType,
      }),
    )
  }
  return Object.freeze(result)
}

/** Formatea una denegación de archivo con la firma canónica que busca `shell.ts`. */
export function formatMxcDenialLine(denial: MxcFileDenial): string {
  return denial.accessType === undefined
    ? `${MXC_DENIAL_PREFIX} ${denial.resource}`
    : `${MXC_DENIAL_PREFIX} ${denial.accessType} ${denial.resource}`
}

/** Resultado de ejecutar `wxc-exec.exe` desde el puerto de I/O del `mxc-runner`. */
export interface MxcExecOutput {
  readonly code: number
  readonly stderr: string
}

/**
 * Puerto mínimo de I/O que cada host (`hosts/deno`, `hosts/node`) implementa para su `mxc-runner`.
 *
 * Mantener la orquestación aquí —y no duplicada en cada host— permite probar todo el ciclo del
 * runner (scratch aislado, `request.json`, `captureDenials` y limpieza) desde Linux sin APIs de
 * host.
 */
export interface MxcRunnerIo {
  /** Entorno actual del proceso runner. */
  env(): Readonly<Record<string, string>>
  /** Identificador único para el directorio scratch efímero. */
  randomId(): string
  /** Crea un directorio (y sus padres si faltan). */
  mkdir(path: string): Promise<void>
  /** Escribe un archivo UTF-8. */
  writeTextFile(path: string, content: string): Promise<void>
  /** Lee un archivo UTF-8; devuelve `undefined` si no existe. */
  readTextFile(path: string): Promise<string | undefined>
  /** Lista nombres de archivo dentro de un directorio; devuelve `[]` si falla. */
  listFiles(directory: string): Promise<readonly string[]>
  /** Elimina un árbol de directorios (best-effort). */
  removeTree(path: string): Promise<void>
  /** Ejecuta `wxc-exec.exe <request.json>` heredando `stdout` y capturando `stderr`. */
  exec(
    command: string,
    args: readonly string[],
    options: {
      readonly cwd: string
      readonly env: Readonly<Record<string, string>>
    },
  ): Promise<MxcExecOutput>
  /** Escribe texto en el `stderr` del runner. */
  writeStderr(text: string): void
}

/**
 * Orquesta una invocación completa de `mxc-runner` sobre un puerto de I/O inyectado.
 *
 * 1. Re-valida los flags recibidos (`parseMxcRunnerArgs`).
 * 2. Verifica `SYSTEMROOT` y `LOCALAPPDATA`, obligatorias para `ProcessContainer`.
 * 3. Crea un scratch efímero fuera del workspace (`%LOCALAPPDATA%\Temp\rorqual-mxc-<id>`),
 *    escribe `request.json` con `buildMxcRequest` y crea `tmp/` en `workspace-write`.
 * 4. Ejecuta `wxc-exec.exe <request.json>`, filtra la línea interna de `captureDenials` y, solo
 *    si el comando terminó con código distinto de 0 y el kernel registró denegaciones de archivo,
 *    emite `[rorqual-mxc: denied] …` en `stderr`.
 * 5. Elimina el scratch en `finally`.
 */
export async function executeMxcRunner(
  argv: readonly string[],
  io: MxcRunnerIo,
): Promise<number> {
  const invocation = parseMxcRunnerArgs(argv)
  const runnerEnv = io.env()
  const systemRoot = readEnvCaseInsensitive(runnerEnv, "SYSTEMROOT")
  if (systemRoot === undefined) {
    io.writeStderr(
      "mxc-runner: SYSTEMROOT is missing from the environment (required by MXC ProcessContainer)\n",
    )
    return 1
  }
  const localAppData = readEnvCaseInsensitive(runnerEnv, "LOCALAPPDATA")
  if (localAppData === undefined) {
    io.writeStderr(
      "mxc-runner: LOCALAPPDATA is missing from the environment (required by MXC ProcessContainer)\n",
    )
    return 1
  }

  const protectedRoots = [invocation.cwd, ...invocation.writableRoots]
  const scratchBase = resolveMxcScratchBase(runnerEnv, protectedRoots)
  const scratchId = io.randomId().replace(/[^A-Za-z0-9_-]/g, "")
  if (scratchId.length === 0) {
    throw new Error("mxc-runner randomId produced an empty identifier")
  }
  const scratchDir = validateMxcScratchDir(
    `${scratchBase}\\rorqual-mxc-${scratchId}`,
    protectedRoots,
  )
  const requestPath = `${scratchDir}\\request.json`
  const denialsPath = `${scratchDir}\\denials.json`
  const tempDir = invocation.mode === "workspace-write" ? `${scratchDir}\\tmp` : undefined

  await io.mkdir(scratchDir)
  try {
    if (tempDir !== undefined) await io.mkdir(tempDir)
    const childEnv = buildChildEnv(runnerEnv, tempDir)
    const readOnlyRoots = [
      ...defaultMxcReadOnlyRoots(runnerEnv),
      ...invocation.readOnlyRoots,
      ...(invocation.mode === "read-only" && !isWin32VolumeRoot(invocation.cwd)
        ? [invocation.cwd]
        : []),
    ]
    const request = buildMxcRequest({
      mode: invocation.mode,
      command: invocation.command,
      args: invocation.args,
      cwd: invocation.cwd,
      writableRoots: invocation.writableRoots,
      readOnlyRoots,
      ...(tempDir === undefined ? {} : { tempDir }),
      denialsOutputPath: denialsPath,
      env: childEnv,
      contractVersion: invocation.contractVersion,
    })
    await io.writeTextFile(requestPath, JSON.stringify(request, null, 2))
    const result = await io.exec(invocation.exec, [requestPath], {
      cwd: invocation.cwd,
      env: runnerEnv,
    })
    const pointer = parseMxcDenialPointer(result.stderr)
    if (pointer.cleanStderr.length > 0) {
      io.writeStderr(pointer.cleanStderr)
      if (!pointer.cleanStderr.endsWith("\n")) io.writeStderr("\n")
    }
    if (result.code !== 0) {
      const reportText = await readDenialsReport(io, scratchDir, pointer.outputPath, denialsPath)
      if (reportText !== undefined) {
        const denials = extractMxcFileDenials(reportText)
        for (const denial of denials) {
          io.writeStderr(`${formatMxcDenialLine(denial)}\n`)
        }
      }
    }
    return result.code
  } finally {
    await io.removeTree(scratchDir)
  }
}

/** Construye el entorno del proceso hijo sustituyendo `TEMP`/`TMP` por el temporal aislado. */
function buildChildEnv(
  runnerEnv: Readonly<Record<string, string>>,
  tempDir: string | undefined,
): Readonly<Record<string, string>> {
  const entries: [string, string][] = []
  for (const key of Object.keys(runnerEnv)) {
    const upper = key.toUpperCase()
    if (upper === "TEMP" || upper === "TMP") continue
    const value = runnerEnv[key]
    if (typeof value === "string") entries.push([key, value])
  }
  if (tempDir !== undefined) {
    entries.push(["TEMP", tempDir], ["TMP", tempDir])
  }
  return Object.fromEntries(entries)
}

/** Lee el archivo JSON de denegaciones desde el puntero de MXC o buscando `denials*.json`. */
async function readDenialsReport(
  io: MxcRunnerIo,
  scratchDir: string,
  pointerPath: string | undefined,
  fallbackPath: string,
): Promise<string | undefined> {
  if (pointerPath !== undefined) {
    const content = await io.readTextFile(pointerPath)
    if (content !== undefined) return content
  }
  const direct = await io.readTextFile(fallbackPath)
  if (direct !== undefined) return direct
  const files = await io.listFiles(scratchDir)
  for (const name of files) {
    if (!/^denials.*\.json$/i.test(name)) continue
    const content = await io.readTextFile(`${scratchDir}\\${name}`)
    if (content !== undefined) return content
  }
  return undefined
}

/**
 * Normaliza nombres de arquitectura entre Deno (`x86_64`/`aarch64`) y Node/Bun (`x64`/`arm64`)
 * al nombre de subdirectorio que empaca `@microsoft/mxc-sdk` (`bin/<arch>/wxc-exec.exe`).
 */
export function normalizeMxcArch(arch: string): string {
  if (arch === "x86_64" || arch === "x64") return "x64"
  if (arch === "aarch64" || arch === "arm64") return "arm64"
  return arch
}

/**
 * Rutas candidatas para `wxc-exec.exe` dentro de una copia instalada de `@microsoft/mxc-sdk`.
 *
 * El layout verificado de `@microsoft/mxc-sdk` (>=1.0.0) es `bin/<arch>/wxc-exec.exe` (`x64` o
 * `arm64`); se incluyen variantes de respaldo por si cambia a `bin/win32-<arch>/` o `bin/`.
 */
export function mxcSdkBinaryCandidates(packageRoot: string, arch: string): readonly string[] {
  const trimmed = packageRoot.replace(/[\\/]+$/, "")
  const sep = trimmed.includes("\\") ? "\\" : "/"
  const normalizedArch = normalizeMxcArch(arch)
  return Object.freeze([
    `${trimmed}${sep}bin${sep}${normalizedArch}${sep}${DEFAULT_MXC_EXEC}`,
    `${trimmed}${sep}bin${sep}win32-${normalizedArch}${sep}${DEFAULT_MXC_EXEC}`,
    `${trimmed}${sep}bin${sep}${DEFAULT_MXC_EXEC}`,
  ])
}

/**
 * Compara dos versiones semver simples (`1.2.0` vs `1.10.0`) para elegir la más reciente en un
 * directorio de caché de npm (como `DENO_DIR/npm/registry.npmjs.org/@microsoft/mxc-sdk/`).
 */
export function compareSemverDescending(a: string, b: string): number {
  const parse = (value: string): readonly number[] => {
    const core = value.split("-")[0] ?? ""
    return core.split(".").map((part) => {
      const n = Number(part)
      return Number.isInteger(n) && n >= 0 ? n : -1
    })
  }
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0
    const db = pb[i] ?? 0
    if (da !== db) return db - da
  }
  // Una versión estable (`1.2.0`) ordena antes que una pre-release (`1.2.0-alpha`).
  const aPre = a.includes("-")
  const bPre = b.includes("-")
  if (aPre !== bPre) return aPre ? 1 : -1
  return b.localeCompare(a)
}

/** Valida la especificación del runner de host (`command` + `args`). */
function readRunnerCommand(value: unknown): MxcRunnerCommand {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("mxc requires a host runner command ({ command, args })")
  }
  const { command, args } = value as { readonly command?: unknown; readonly args?: unknown }
  const validatedCommand = readCommandToken(command, "mxc runner command")
  if (!Array.isArray(args)) {
    throw new TypeError("mxc runner args must be an array of strings")
  }
  const validatedArgs: string[] = []
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (typeof arg !== "string") {
      throw new TypeError(`mxc runner arg ${index} must be a string`)
    }
    if (arg.includes("\0")) {
      throw new TypeError(`mxc runner arg ${index} cannot contain a NUL byte`)
    }
    validatedArgs.push(arg)
  }
  return Object.freeze({ command: validatedCommand, args: Object.freeze(validatedArgs) })
}

/** Valida el contrato MXC (semver con posible sufijo pre-release, sin NUL ni espacios). */
function readContractVersion(value: unknown): string {
  if (value === undefined) return MXC_CONTRACT_VERSION
  if (typeof value !== "string" || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value)) {
    throw new TypeError(`mxc contractVersion must be a semver string: ${String(value)}`)
  }
  return value
}

/** Valida un comando no vacío sin byte NUL. */
function readCommandToken(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${label} must be a non-empty string`)
  }
  if (value.includes("\0")) throw new TypeError(`${label} cannot contain a NUL byte`)
  return value
}

/** Convierte un mapa de entorno a entradas `"KEY=VALUE"`, omitiendo claves vacías o con NUL. */
function formatEnvEntries(
  env: Readonly<Record<string, string>> | undefined,
): readonly string[] | undefined {
  if (env === undefined) return undefined
  const entries: string[] = []
  for (const key of Object.keys(env)) {
    if (key.length === 0 || key.includes("=") || key.includes("\0")) {
      throw new TypeError(`invalid environment variable name: ${key}`)
    }
    const value = env[key]
    if (typeof value !== "string") continue
    if (value.includes("\0")) {
      throw new TypeError(`environment variable ${key} cannot contain a NUL byte`)
    }
    entries.push(`${key}=${value}`)
  }
  return entries.length === 0 ? undefined : entries
}

/** Busca una clave en un mapa de entorno sin distinguir mayúsculas/minúsculas. */
function readEnvCaseInsensitive(
  env: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  const target = name.toUpperCase()
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() !== target) continue
    const value = env[key]
    if (typeof value === "string" && value.length > 0) return value
  }
  return undefined
}

/** Valida el resultado del probe en el borde. */
function readProbeResult(value: unknown): MxcProbeResult {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("an mxc probe result must be an object")
  }
  const { code, stdout, stderr, error } = value as {
    readonly code?: unknown
    readonly stdout?: unknown
    readonly stderr?: unknown
    readonly error?: unknown
  }
  if (code !== undefined && (typeof code !== "number" || !Number.isInteger(code))) {
    throw new TypeError("an mxc probe result requires an integer exit code")
  }
  if (stdout !== undefined && typeof stdout !== "string") {
    throw new TypeError("an mxc probe result requires stdout to be a string")
  }
  if (stderr !== undefined && typeof stderr !== "string") {
    throw new TypeError("an mxc probe result requires stderr to be a string")
  }
  if (error !== undefined && (typeof error !== "string" || error.length === 0)) {
    throw new TypeError("an mxc probe result requires a non-empty error message")
  }
  if (code === undefined && error === undefined) {
    throw new TypeError("an mxc probe result requires an exit code or an error")
  }
  return {
    ...(code === undefined ? {} : { code }),
    ...(stdout === undefined ? {} : { stdout }),
    ...(stderr === undefined ? {} : { stderr }),
    ...(error === undefined ? {} : { error }),
  }
}

/** Primera línea no vacía de un flujo, recortada y precedida de `: ` para el motivo. */
function firstLineOf(text: string | undefined): string {
  if (text === undefined) return ""
  for (const line of text.split(/\r?\n/)) {
    const detail = line.trim()
    if (detail.length > 0) return `: ${detail.slice(0, REASON_LIMIT)}`
  }
  return ""
}
