/**
 * Backend Seatbelt de contención de procesos (Fase 16, E16.4).
 *
 * **Sin verificar en macOS.** Este módulo es el punto de partida de **P39**: el perfil, el probe y
 * las firmas están escritos y el contrato es el mismo que el de `bwrap`, pero no hay prueba de que
 * la frontera se aplique en un Mac real y **ningún host lo monta**. `workspace-write` en macOS
 * sigue fallando cerrado con el motivo del probe (E16.3); montarlo sin verificar sería el reporte
 * falso que D236 prohíbe.
 *
 * Perfil `workspace-write` (SBPL):
 *
 * ```text
 * (version 1)
 * (deny default)
 * (allow process-exec) (allow process-fork)
 * (allow process-info* (target same-sandbox)) (allow signal (target same-sandbox))
 * (allow sysctl-read)
 * (allow file-read*)
 * (allow file-write* (literal "/dev/null") …)
 * (allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") …)
 * (allow file-write* (subpath "<raíz>") … (subpath "/tmp") (subpath "/private/tmp"))
 * ```
 *
 * Decisiones:
 *
 * - **`(deny default)` y no `(allow default)` + deny de escrituras.** Es la forma que promete el
 *   contrato: solo lo enumerado ocurre. El precio es que cada comando necesita sus reglas de
 *   `mach-lookup`/`sysctl`, y ahí es donde P39 tiene que trabajar; la lista de aquí es un punto de
 *   partida, no una verificación.
 * - **Lecturas abiertas** (`file-read*`): la contención de lecturas es **P36**, igual que en `bwrap`.
 * - **Sin reglas de red**: la red queda fuera de la fase (D235); el proceso conserva la del host.
 * - **Escritura en las raíces del `shell` y en los temporales de macOS** (`/tmp` es un symlink a
 *   `/private/tmp`, así que entran las dos rutas). `/dev/null` y los flujos se permiten porque el
 *   proceso escribe en ellos por diseño.
 * - **Firmas de denegación**: Seatbelt devuelve `EPERM` al proceso, y el texto es el del sistema
 *   (`Operation not permitted`). A diferencia de `bwrap` no hay `--setenv` para fijar el locale de
 *   los mensajes: la clasificación depende del locale del proceso, y por eso P39 tiene que probarla
 *   también con el entorno real del despliegue.
 *
 * `full` no se envuelve. `read-only` produce el perfil sin reglas de escritura a raíces ni
 * temporales; el `shell` no lanza procesos en ese modo, así que es defensa en profundidad.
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
import { readBinary, readWritableRoots } from "./inputs.ts"
import { readBackendVerdict } from "./verdict.ts"

/** Nombre del backend en el reporte de contención. */
export const SEATBELT_BACKEND = "seatbelt"

/** Binario del sistema; Apple lo marca obsoleto pero lo envía en cada macOS. */
const DEFAULT_BINARY = "sandbox-exec"

/**
 * Dialecto de denegación de Seatbelt: el `EPERM` que el kernel devuelve al proceso.
 *
 * Es la firma que documenta el corpus (DSH) para Seatbelt. No se clasifican mensajes del propio
 * `sandbox-exec`: un perfil que no se puede aplicar es un fallo del envoltorio, no una denegación.
 */
export const SEATBELT_DENIAL_SIGNATURES: readonly string[] = Object.freeze([
  "Operation not permitted",
])

/** Reglas que no dependen del modo ni de las raíces. */
const BASE_RULES: readonly string[] = Object.freeze([
  "(version 1)",
  "(deny default)",
  "(allow process-exec)",
  "(allow process-fork)",
  "(allow process-info* (target same-sandbox))",
  "(allow signal (target same-sandbox))",
  "(allow sysctl-read)",
  // Las lecturas quedan abiertas: P36.
  "(allow file-read*)",
  // Los flujos del proceso y el sumidero: escribir ahí es parte de ejecutar, no un efecto de archivo.
  '(allow file-write* (literal "/dev/null") (literal "/dev/stdout") (literal "/dev/stderr"))',
  // Servicios mínimos que necesitan las herramientas de línea de comandos. P39 tiene que ajustar la
  // lista contra comandos reales; aquí es deliberadamente corta.
  '(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
  '(allow mach-lookup (global-name "com.apple.cfprefsd.daemon"))',
])

/** Opciones común del binario. */
export interface SeatbeltOptions {
  /** Binario de `sandbox-exec`; por defecto se busca en el `PATH` del host. */
  readonly binary?: string
}

/** Opciones del backend: el binario más el veredicto del probe del host. */
export interface SeatbeltBackendOptions extends SeatbeltOptions {
  /** Veredicto del probe funcional; obligatorio, como en `bwrap`. */
  readonly verdict: SandboxVerdict
}

/**
 * Comando de prueba, puro: aplica el perfil `read-only` a `/bin/sh -c "exit 0"`.
 *
 * Si `sandbox-exec` no acepta el perfil, sale distinto de cero y el host tiene un veredicto cerrado.
 * P39 es quien lo conecta al probe del host y al smoke de macOS.
 */
export function seatbeltProbeCommand(options: SeatbeltOptions = {}): SandboxCommand {
  const binary = readBinary(options.binary, DEFAULT_BINARY, "seatbelt binary")
  return Object.freeze({
    command: binary,
    args: Object.freeze([
      "-p",
      profileFor({ mode: "read-only", writableRoots: [] }),
      "--",
      "/bin/sh",
      "-c",
      "exit 0",
    ]),
  })
}

/**
 * Construye el backend con el veredicto del host.
 *
 * Misma forma que `bwrap`: el veredicto es de este backend, un veredicto «no disponible» no envuelve
 * y `full` devuelve el `argv` sin tocar. **Sin verificar en macOS** (P39): mientras no se pruebe, el
 * probe del host no lo selecciona.
 */
export function seatbeltBackend(options: SeatbeltBackendOptions): SandboxBackend {
  if (typeof options !== "object" || options === null) {
    throw new TypeError("seatbeltBackend requires options with a probe verdict")
  }
  const verdict = readBackendVerdict(options.verdict, SEATBELT_BACKEND)
  const binary = readBinary(options.binary, DEFAULT_BINARY, "seatbelt binary")
  return Object.freeze({
    name: SEATBELT_BACKEND,
    denialSignatures: SEATBELT_DENIAL_SIGNATURES,
    probeCommand: () => seatbeltProbeCommand({ binary }),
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
        throw new RangeError(`seatbelt cannot confine an unknown execution mode: ${policy.mode}`)
      }
      if (!verdict.available) {
        throw new Error(
          `seatbelt is not available: ${verdict.reason ?? "the probe did not pass"}`,
        )
      }
      // El `cwd` no entra en el perfil: el proceso arranca donde el puerto de procesos lo pone.
      return Object.freeze({
        command: binary,
        args: Object.freeze([
          "-p",
          profileFor(policy),
          "--",
          spec.command,
          ...spec.args,
        ]),
      })
    },
  })
}

/** Perfil SBPL del modo, con las raíces escribibles de la sesión. */
function profileFor(policy: SandboxPolicy): string {
  const rules = [...BASE_RULES]
  if (policy.mode === "workspace-write") {
    const roots = readWritableRoots(policy.writableRoots, SEATBELT_BACKEND)
    rules.push(
      `(allow file-write* ${roots.map((root) => `(subpath ${sbplString(root)})`).join(" ")})`,
      '(allow file-write* (subpath "/tmp") (subpath "/private/tmp"))',
    )
  }
  return rules.join("\n")
}

/** Cita una ruta como cadena de SBPL, con barras y comillas escapadas. */
function sbplString(path: string): string {
  return `"${path.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`
}
