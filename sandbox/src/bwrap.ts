/**
 * Backend `bwrap` de contención de procesos (Fase 16, E16.2).
 *
 * Envuelve el `argv` que el `shell` ya autorizó en `bubblewrap`, con `/` montado en solo lectura y
 * binds escribibles en las raíces de la sesión. No ejecuta: devuelve el `argv` y el host lo lanza
 * con su `CommandRunner`. El paquete no lee el entorno ni busca binarios; el host resuelve el
 * `binary` (por defecto `bwrap`, o `RORQUAL_BWRAP`) y ejecuta el probe con su runner.
 *
 * El backend se construye **con el veredicto** de ese probe (`readBwrapVerdict`): sin evidencia de
 * que el sandbox se puede aplicar, `enforcement` no declara los modos y el store falla cerrado. Una
 * promesa de contención sin probe es exactamente lo que el contrato prohíbe.
 *
 * Perfil `workspace-write`:
 *
 * ```text
 * bwrap --unshare-user [--disable-userns] --unshare-pid --die-with-parent --new-session
 *       --ro-bind / / --dev /dev --proc /proc --setenv LC_ALL C.UTF-8 --tmpfs /tmp
 *       --bind <raíz> <raíz> …
 *       --chdir <cwd> --cap-drop ALL -- <comando> <args…>
 * ```
 *
 * Decisiones del perfil:
 *
 * - **`/` en solo lectura y un bind por raíz escribible.** Es la promesa del modo: los efectos de
 *   archivo del proceso quedan dentro de las raíces de la sesión. Envolver no mueve el `cwd` ni
 *   toca el entorno, el plazo o el tope; el `cwd` entra como `--chdir` para que el proceso arranque
 *   donde el `shell` decidió.
 * - **`/tmp` es un `tmpfs` privado** (Q3): las herramientas que escriben temporales funcionan y lo
 *   que dejan no aparece en el host. Un socket o un archivo de `/tmp` del host no se ve desde la
 *   sesión; es el precio de que el temporal sea de verdad del proceso.
 * - **Sin `--unshare-net`**: la red queda fuera de esta fase (D235). El proceso conserva la red del
 *   host y el reporte no promete lo contrario.
 * - **`--unshare-user` y no `--unshare-user-try`**: si el kernel no permite namespaces de usuario,
 *   el probe falla y el host no monta el modo (D234). El `-try` convertiría una degradación en un
 *   sandbox que finge aplicarse.
 * - **`--die-with-parent` con `--unshare-pid`**: el puerto de procesos mata el hijo directo
 *   (`bwrap`), y el perfil garantiza que el árbol muera con él. Sin esto, un `sleep` sobreviviría al
 *   plazo.
 * - **`LC_ALL=C.UTF-8`**: el dialecto de denegación de bwrap es el texto de `EROFS`, y ese texto lo
 *   traduce el sistema. Fijar el locale de los mensajes hace que la firma sea la misma en cualquier
 *   host y conserva UTF-8 para la salida (es la misma elección que hace Codex en su exec). Cambia
 *   los mensajes, no los datos.
 * - **`.git` queda escribible como el resto de la raíz** (Q2): la v1 no monta un carveout de solo
 *   lectura porque el backend es puro y no puede saber si `<raíz>/.git` existe; inventarlo rompería
 *   el perfil en un workspace sin repositorio. Se documenta en la guía y el carveout es una
 *   decisión posterior si aparece el caso de uso.
 *
 * `read-only` produce el mismo perfil sin `--tmpfs` ni binds. El `shell` no lanza procesos en ese
 * modo, así que el perfil es defensa en profundidad y no un camino de la v1. `full` no se envuelve.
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
import { readAbsolutePath, readBinary, readWritableRoots } from "./inputs.ts"
import { readBackendVerdict, REASON_LIMIT, unavailableVerdict } from "./verdict.ts"

/** Nombre del backend en el reporte de contención. */
export const BWRAP_BACKEND = "bwrap"

/** Binario por defecto; el host puede apuntar a otro con `RORQUAL_BWRAP`. */
const DEFAULT_BINARY = "bwrap"

/** Locale de los mensajes del proceso: el dialecto de denegación tiene que ser estable. */
const MESSAGE_LOCALE = "C.UTF-8"

/**
 * Dialecto de denegación de bwrap: el `EROFS` de los binds de solo lectura.
 *
 * El proceso no habla con `bwrap` cuando se le niega una escritura: el kernel le devuelve `EROFS` y
 * el propio comando lo imprime. Por eso la firma es el texto del error y no un mensaje del
 * envoltorio. Los límites de capacidades (`EPERM`) no forman parte de la promesa de efectos de
 * archivo y no se clasifican: una firma genérica convertiría fallos normales en denegaciones.
 */
export const BWRAP_DENIAL_SIGNATURES: readonly string[] = Object.freeze([
  "Read-only file system",
])

/** Grados que aplica el perfil cuando el probe pasa. */
const BWRAP_ENFORCEMENT: Readonly<Record<ExecutionMode, ContainmentEnforcement>> = Object.freeze({
  "read-only": "full",
  "workspace-write": "full",
  full: "none",
})

/** Opciones comunes del binario y del perfil. */
export interface BwrapOptions {
  /**
   * Binario de `bwrap`.
   *
   * Por defecto `bwrap` (se busca en el `PATH` del host). El host resuelve `RORQUAL_BWRAP` y pasa
   * aquí la ruta ya decidida; el paquete no lee el entorno.
   */
  readonly binary?: string
  /**
   * Añade `--disable-userns`, que impide crear más namespaces de usuario dentro del sandbox.
   *
   * Es endurecimiento opcional: el host lo activa solo si su probe endurecido también pasa, porque
   * una versión vieja de `bwrap` no conoce la opción.
   */
  readonly disableUserns?: boolean
}

/** Opciones del backend: el perfil más el veredicto que resolvió el probe del host. */
export interface BwrapBackendOptions extends BwrapOptions {
  /** Veredicto del probe funcional; obligatorio. */
  readonly verdict: SandboxVerdict
}

/**
 * Resultado del probe que el host ejecuta.
 *
 * `error` describe un probe que no llegó a ejecutarse (binario ausente, plazo del runner); `code` y
 * `stderr`, uno que sí corrió. Se admiten las dos formas para que el host no tenga que inventar un
 * veredicto cuando el puerto de procesos falla antes de arrancar nada.
 */
export interface BwrapProbeResult {
  readonly code?: number
  /** `stderr` decodificado del probe. */
  readonly stderr?: string
  /** Motivo del host cuando el probe no se pudo ejecutar. */
  readonly error?: string
}

/**
 * Comando de prueba, puro.
 *
 * Aplica el perfil `read-only` (el más estricto: sin binds ni temporales) a `/bin/sh -c "exit 0"`.
 * Si el kernel no permite el namespace de usuario, `bwrap` sale distinto de cero y el veredicto es
 * «no disponible»; si sale cero, el sandbox se aplicó de verdad. `/bin/sh` está en cualquier Linux
 * que tenga `bwrap`, al contrario que `/bin/true`.
 */
export function bwrapProbeCommand(options: BwrapOptions = {}): SandboxCommand {
  const binary = readBinary(options.binary, DEFAULT_BINARY, "bwrap binary")
  return Object.freeze({
    command: binary,
    args: Object.freeze([
      ...baseArgs(options),
      "--cap-drop",
      "ALL",
      "--",
      "/bin/sh",
      "-c",
      "exit 0",
    ]),
  })
}

/**
 * Interpreta el resultado del probe.
 *
 * Solo el código 0 de un probe que sí se ejecutó habilita los modos; cualquier otra cosa produce un
 * veredicto «no disponible» con el motivo, que el host convierte en mensaje accionable. El
 * veredicto no se cachea aquí: eso es del host, que corre el probe una vez al arrancar.
 */
export function readBwrapVerdict(probe: unknown): SandboxVerdict {
  const result = readProbeResult(probe)
  if (result.error !== undefined) {
    return unavailableVerdict(BWRAP_BACKEND, `the bwrap probe could not run: ${result.error}`)
  }
  if (result.code === 0) {
    return Object.freeze({
      available: true,
      backend: BWRAP_BACKEND,
      enforcement: BWRAP_ENFORCEMENT,
    })
  }
  return unavailableVerdict(
    BWRAP_BACKEND,
    `the bwrap probe failed (exit ${result.code})${firstLineOf(result.stderr)}`,
  )
}

/**
 * Construye el backend con el veredicto del host.
 *
 * El veredicto es del mismo backend —un nombre distinto es un error de composición, no un modo no
 * disponible— y un backend «no disponible» no envuelve: `confine` falla en vez de devolver el
 * `argv` sin sandbox, que sería la degradación silenciosa que D234 prohíbe.
 */
export function bwrapBackend(options: BwrapBackendOptions): SandboxBackend {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("bwrapBackend requires options with a probe verdict")
  }
  const verdict = readBackendVerdict(options.verdict, BWRAP_BACKEND)
  const binary = readBinary(options.binary, DEFAULT_BINARY, "bwrap binary")
  const disableUserns = options.disableUserns === true
  const backendOptions: BwrapOptions = { binary, disableUserns }
  return Object.freeze({
    name: BWRAP_BACKEND,
    denialSignatures: BWRAP_DENIAL_SIGNATURES,
    probeCommand: () => bwrapProbeCommand(backendOptions),
    enforcement(mode: ExecutionMode): ContainmentEnforcement | undefined {
      // `full` no se envuelve y no depende del probe; el núcleo, además, no lo consulta.
      if (mode === "full") return "none"
      if (!verdict.available) return undefined
      const grade = verdict.enforcement[mode]
      return grade === "full" || grade === "partial" ? grade : undefined
    },
    confine(spec: SandboxRequest, policy: SandboxPolicy): ConfinedCommand {
      // `full` no necesita sandbox, y una sesión `full` no puede depender de que el probe haya
      // pasado: la identidad se decide primero.
      if (policy.mode === "full") {
        return Object.freeze({ command: spec.command, args: Object.freeze([...spec.args]) })
      }
      if (policy.mode !== "workspace-write" && policy.mode !== "read-only") {
        throw new RangeError(`bwrap cannot confine an unknown execution mode: ${policy.mode}`)
      }
      if (!verdict.available) {
        throw new Error(
          `bwrap is not available: ${verdict.reason ?? "the probe did not pass"}`,
        )
      }
      const cwd = readAbsolutePath(spec.cwd, "cwd")
      const args = [...baseArgs(backendOptions)]
      if (policy.mode === "workspace-write") {
        const roots = readWritableRoots(policy.writableRoots, BWRAP_BACKEND)
        args.push("--tmpfs", "/tmp")
        for (const root of roots) args.push("--bind", root, root)
      }
      args.push("--chdir", cwd, "--cap-drop", "ALL", "--", spec.command, ...spec.args)
      return Object.freeze({ command: binary, args: Object.freeze(args) })
    },
  })
}

/** Argumentos comunes a todos los perfiles: namespaces, `/` en solo lectura y mensajes estables. */
function baseArgs(options: BwrapOptions): readonly string[] {
  const args = [
    "--unshare-user",
    ...(options.disableUserns === true ? ["--disable-userns"] : []),
    "--unshare-pid",
    "--die-with-parent",
    "--new-session",
    "--ro-bind",
    "/",
    "/",
    "--dev",
    "/dev",
    "--proc",
    "/proc",
    "--setenv",
    "LC_ALL",
    MESSAGE_LOCALE,
  ]
  return args
}

/** Valida el resultado del probe en el borde: es dato del host, no una apuesta. */
function readProbeResult(value: unknown): BwrapProbeResult {
  if (typeof value !== "object" || value === null) {
    throw new TypeError("a bwrap probe result must be an object")
  }
  const { code, stderr, error } = value as {
    readonly code?: unknown
    readonly stderr?: unknown
    readonly error?: unknown
  }
  if (code !== undefined && (typeof code !== "number" || !Number.isInteger(code))) {
    throw new TypeError("a bwrap probe result requires an integer exit code")
  }
  if (stderr !== undefined && typeof stderr !== "string") {
    throw new TypeError("a bwrap probe result requires stderr to be a string")
  }
  if (error !== undefined && (typeof error !== "string" || error.length === 0)) {
    throw new TypeError("a bwrap probe result requires a non-empty error message")
  }
  if (code === undefined && error === undefined) {
    throw new TypeError("a bwrap probe result requires an exit code or an error")
  }
  return {
    ...(code === undefined ? {} : { code }),
    ...(stderr === undefined ? {} : { stderr }),
    ...(error === undefined ? {} : { error }),
  }
}

/** Primera línea no vacía del `stderr`, recortada y precedida de `: ` para el motivo. */
function firstLineOf(stderr: string | undefined): string {
  if (stderr === undefined) return ""
  for (const line of stderr.split(/\r?\n/)) {
    const detail = line.trim()
    if (detail.length > 0) return `: ${detail.slice(0, REASON_LIMIT)}`
  }
  return ""
}
