/**
 * Capacidad `shell` (entrega 6.3).
 *
 * `shellProvider` publica un `ShellService` que lanza procesos externos acotados por una allowlist
 * de comandos, roots de `cwd`, un plazo y un tope de salida; `shellTools` registra la tool
 * `run_command` que lo consume.
 *
 * La política, en orden, antes de lanzar nada:
 *
 * 0. **Modo de ejecución (M3).** Una sesión `read-only` no lanza procesos: sin un sandbox no se
 *    puede saber si un comando solo lee, así que la interpretación conservadora es no ejecutarlo.
 *    En `workspace-write` y `full` rige la política de abajo; la contención adicional, si existe, la
 *    aplica `containment.confine` después de autorizar y sobre el `argv` original (Fase 16).
 * 1. **Entrada validada.** Argumentos estructurados, nunca una cadena de shell: `command` y `args`
 *    viajan como argv, así que un espacio o un `;` dentro de un argumento es un carácter, no una
 *    frontera. Se rechazan bytes NUL en cualquier campo —un runtime los corta o los confunde con
 *    el final de la cadena— y un `cwd`, un `timeoutMs` o un `maxOutputBytes` mal tipados.
 * 2. **Allowlist (D93).** `command` debe estar en la lista declarada, comparado de forma **exacta**
 *    (una ruta `/usr/bin/git` no es `git`). Un comando no declarado no llega a pedir autorización.
 * 3. **`cwd` dentro de los roots.** Se resuelve con la misma política canónica que `fs` (symlinks y
 *    `..` incluidos, `paths.ts`); si falta, se usa el primer root declarado, de modo que ningún
 *    proceso herede el directorio de trabajo del harness. Un `cwd` que es un archivo se rechaza.
 * 4. **Autorización (D93).** Cada llamada pasa por `approval.authorize({ kind: "shell" })` con el
 *    comando y el `cwd` ya resueltos, así que la política de la sesión decide (`allow`/`deny`) o
 *    publica una solicitud (`ask`). Sin la capacidad `approval` montada en la sesión, sin sesión
 *    en la que pedirla, o con un desenlace que no sea `allowed`, el proceso no arranca. La
 *    autorización vive aquí, en el servicio, y no en el clasificador de la tool: así un llamador
 *    directo del servicio —no solo el seam de tools— queda cubierto por la misma puerta. Al no
 *    pasar por el seam, la llamada **no** viaja por el waterfall `tools.pre_execute`: un observador
 *    de ese hook no ve `run_command` ni puede vetarlo. La autoridad sobre el `shell` es la política
 *    de `approval` de la sesión —con el aislamiento por sesión del bus que D86 fijó—, así que quien
 *    quiera vetar comandos escribe esa política y no un observador del seam.
 * 5. **Límites.** El plazo y el tope de salida son del provider; una llamada puede acortarlos,
 *    nunca ampliarlos. Al vencer el plazo o al abortarse el run se aborta la señal del runner, que
 *    debe matar el proceso.
 *
 * La contención de procesos (Fase 16) no cambia la puerta: la allowlist y `approval` deciden sobre
 * el comando **original**, y solo después el backend envuelve el `argv`. Si el proceso termina con
 * código distinto de cero y su `stderr` trae una firma de denegación del backend, el desenlace no es
 * un resultado fallido sino `permission_denied` con la marca `[sandbox: …]`; un fallo del propio
 * envoltorio (por ejemplo, el binario del sandbox ausente) sigue siendo el error del puerto, no una
 * denegación.
 *
 * La salida se decodifica en UTF-8 **con reemplazo**, al contrario que el texto de `fs`: la salida
 * de un proceso es arbitraria, y un byte inválido no puede convertir un comando que terminó bien en
 * un error de la capacidad. El tope de bytes se aplica por flujo y protege el contexto del modelo,
 * no la memoria del proceso: el runner materializa la salida antes de devolverla (límite conocido,
 * como en `fs`).
 *
 * El proceso es de clase **irreversible** (el comando puede mutar el sistema). Desde la 6.5 cada
 * ejecución emite esa clase por el hook `capability.operation` antes de lanzar, y `update` sustituye
 * el plazo y el tope de salida de la sesión sin recargar la fiber.
 */
import type { Component } from "../contracts.ts"
import type {
  ApprovalService,
  ContainmentService,
  Reversibility,
  ShellPolicyUpdate,
  ShellResult,
  ShellRunRequest,
  ShellService,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { createRootResolver, mapPortError, type PathPort } from "./paths.ts"
import { positiveInteger, readPolicyPatch, stringList } from "./policy.ts"
import { sessionIdOf } from "./session.ts"

/** Plazo por defecto de un proceso: treinta segundos. */
const DEFAULT_TIMEOUT_MS = 30_000
/** Tope por defecto de cada flujo de salida: 64 KiB. */
const DEFAULT_MAX_OUTPUT_BYTES = 64 * 1024
/**
 * Plazo máximo admitido, por la misma razón que en `approval`: `setTimeout` guarda el retardo en un
 * entero de 32 bits con signo y por encima de este valor la plataforma lo recorta a 1 ms.
 */
const MAX_TIMEOUT_MS = 2 ** 31 - 1
/** Longitud máxima del resumen que lee quien decide. */
const SUMMARY_LIMIT = 200
/**
 * Caracteres de `argv` que el detalle de una solicitud muestra antes de marcar el resto.
 *
 * El frame de `approval.requested` compite por el presupuesto de bytes del stream de transporte (1
 * MiB por defecto en `sse.ts`): un argumento gigante —el modelo puede pedirlo— cerraría el stream
 * con `stream_overflow` justo antes de que nadie pudiera aprobar. Lo omitido se marca, así que
 * quien decide sabe que hay más de lo que ve.
 */
const ARGS_PREVIEW_CHARS = 4096
/** Marcador que sustituye a un resumen recortado. */
const ELLIPSIS = "\u2026"
/**
 * Caracteres de `stderr` que el mensaje de una denegación del sandbox reproduce.
 *
 * El mensaje viaja al contexto del modelo como error de la tool: la línea que identifica la
 * denegación basta para actuar, y volcar el flujo completo gastaría el presupuesto de la llamada.
 */
const DENIAL_DETAIL_LIMIT = 300
/** Decodificador tolerante: la salida de un proceso es arbitraria y no puede fallar la llamada. */
const UTF8 = new TextDecoder("utf-8")

/**
 * Orden de ejecución que la capacidad entrega al runner.
 *
 * `cwd` y `env` son **obligatorios y completos**: el runner no hereda el directorio ni el entorno
 * del harness, así que un puerto falso y el puerto real de la plataforma ejecutan exactamente lo
 * que la capacidad decidió.
 */
export interface CommandRunSpec {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
  /** Entorno completo del proceso; vacío significa un proceso sin variables. */
  readonly env: Readonly<Record<string, string>>
  /**
   * Señal que el runner debe observar: al abortarse, el proceso se mata.
   *
   * La capacidad la aborta al vencer el plazo y al cancelarse el run. Un puerto que ignore la señal
   * deja un proceso vivo, que es el fallo que la capacidad no puede arreglar por sí sola.
   */
  readonly signal: AbortSignal
}

/** Salida cruda de un proceso: bytes, sin política de texto ni de tamaño. */
export interface CommandRunOutput {
  readonly code: number
  readonly stdout: Uint8Array
  readonly stderr: Uint8Array
}

/**
 * Puerto de procesos que consume la capacidad.
 *
 * Los errores que lance se traducen por nombre (`NotFound`, `PermissionDenied`, `NotCapable`), así
 * que un puerto falso puede producirlos con cualquier error cuyo `name` sea el esperado, como el
 * puerto de `fs`.
 */
export interface CommandRunner {
  run(spec: CommandRunSpec): Promise<CommandRunOutput>
}

export interface ShellProviderOptions {
  /**
   * Allowlist de comandos. Obligatoria y no vacía.
   *
   * La comparación es exacta contra `request.command`: declarar `git` no autoriza `/usr/bin/git` ni
   * `git-upload-pack`. Un comando con espacios no es una cadena de shell, es un nombre que no
   * existirá; la lista no interpreta nada.
   *
   * La lista acota **el binario**, no lo que el binario hace: permitir un intérprete (`sh`,
   * `python`, `deno`) equivale a permitir cualquier cosa que ese intérprete sepa ejecutar, y el
   * proceso corre con los permisos del harness. Por eso la autorización es obligatoria y por eso la
   * clase de efecto es irreversible.
   */
  readonly commands: readonly string[]
  /**
   * Roots dentro de los que puede caer el `cwd`. **Obligatorio y no vacío.**
   *
   * No hay default: el harness no lee el directorio de trabajo del proceso. Quien compone declara
   * el root —el host pasa el suyo y un test el directorio de su puerto falso—.
   */
  readonly cwdRoots: readonly string[]
  /** Plazo máximo por proceso, en milisegundos. Por defecto 30 000. */
  readonly timeoutMs?: number
  /**
   * Tope de bytes por flujo (`stdout` y `stderr`). Por defecto 64 KiB.
   *
   * Un tope por encima del presupuesto del stream de transporte (`maxBufferedBytes`, 1 MiB por
   * defecto) hace que el frame del resultado no quepa: el transporte lo descarta para no cerrar el
   * stream (A1 de la revisión), así que el cliente pierde ese mensaje en vivo —el historial completo
   * sigue en `GET /sessions/:id`—. Los dos topes deberían ir juntos.
   */
  readonly maxOutputBytes?: number
  /**
   * Nombres de las variables de entorno que el proceso recibe. Por defecto **ninguna**: el proceso
   * arranca con un entorno vacío, no con el del harness.
   */
  readonly envAllowlist?: readonly string[]
  /**
   * Entorno del que se copian las variables permitidas. Obligatorio cuando `envAllowlist` no está
   * vacío: el harness no lee el entorno del proceso por su cuenta, lo aporta la plataforma.
   */
  readonly environment?: () => Readonly<Record<string, string>>
  /**
   * Puerto de rutas para resolver el `cwd` y aplicar la política de roots. **Obligatorio**: sin él
   * no hay forma de garantizar que el proceso arranca dentro de un root declarado.
   */
  readonly fileSystem: PathPort
  /**
   * Puerto de procesos. **Obligatorio**: el provider no aporta un default, porque un default ataría
   * el harness al host. La plataforma lo entrega desde fuera.
   */
  readonly runner: CommandRunner
}

/**
 * Publica un `ShellService` acotado por la configuración.
 *
 * Las opciones se validan al construir el componente, no al montarlo, para que una composición mal
 * configurada falle donde se declara (D88). `approval` es una dependencia **opcional**: sin ella la
 * capacidad se monta y toda ejecución se deniega con `permission_denied`, que es el fallo cerrado
 * que la 6.2 eligió para una tool sin bus.
 *
 * El plazo y el tope de salida son **política viva** (6.5): el estado mutable nace en cada `apply`
 * —el store reutiliza el mismo `Component` para todas las sesiones— y `update` lo sustituye. La
 * allowlist y los roots del `cwd` son ámbito del montaje.
 */
export function shellProvider(options: ShellProviderOptions): Component {
  const commands = stringList(options.commands, "commands")
  if (commands.length === 0) throw new Error("shell requires at least one allowed command")
  const allowed = new Set(commands)
  const cwdRoots = stringList(options.cwdRoots, "cwdRoots")
  if (cwdRoots.length === 0) throw new Error("shell requires at least one cwd root")
  const initialTimeoutMs = readTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, "timeoutMs")
  const initialMaxOutputBytes = positiveInteger(
    options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES,
    "maxOutputBytes",
  )
  const envAllowlist = stringList(options.envAllowlist ?? [], "envAllowlist")
  if (options.environment !== undefined && typeof options.environment !== "function") {
    throw new TypeError("environment must be a function")
  }
  // Sin puerto de entorno no hay de dónde copiar: falla al construir en vez de arrancar el proceso
  // con un entorno vacío que la composición creía poblado.
  if (envAllowlist.length > 0 && options.environment === undefined) {
    throw new TypeError("shell requires an environment port when envAllowlist is not empty")
  }
  const environment = options.environment ?? (() => ({}))
  if (options.runner === undefined || typeof options.runner.run !== "function") {
    throw new TypeError("runner must implement run(spec)")
  }
  const runner = options.runner
  if (options.fileSystem === undefined) {
    throw new TypeError("shell requires a fileSystem port")
  }
  const pathPort = options.fileSystem
  // La misma política de roots que `fs`: canonicalización perezosa, symlinks y contención por
  // segmento (6.1/6.3). Los roots son ámbito del montaje y no se actualizan.
  const { roots, locate } = createRootResolver(cwdRoots, pathPort)

  const resolveCwd = async (requested: string | undefined): Promise<string> => {
    if (requested === undefined) return (await roots())[0]
    const canonical = await locate(requested)
    let info: { readonly isDirectory: boolean }
    try {
      info = await pathPort.stat(canonical)
    } catch (error) {
      throw mapPortError(error, requested)
    }
    if (!info.isDirectory) {
      throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `cwd is not a directory: ${requested}`)
    }
    return canonical
  }

  /** Entorno del proceso: solo los nombres declarados, y solo si existen en el origen. */
  const environmentFor = (): Readonly<Record<string, string>> => {
    if (envAllowlist.length === 0) return {}
    let source: Readonly<Record<string, string>>
    try {
      source = environment()
    } catch (error) {
      // Sin permiso para leer el entorno no se inventa uno vacío: el proceso no arranca y el motivo
      // llega con el código estable de un permiso denegado.
      throw mapPortError(error, "environment")
    }
    // `hasOwn` / `Object.keys` y no una lectura a secas: el origen es un objeto que la aplicación
    // entrega, y una variable «permitida» que solo exista en su cadena de prototipos no forma parte
    // del entorno. `Object.fromEntries` construye el resultado con propiedades propias, así que un
    // nombre `__proto__` real (POSIX lo admite) viaja como variable y no toca el prototipo.
    // En Windows las claves del entorno no distinguen mayúsculas (`Path`, `SystemRoot`), así que la
    // coincidencia es case-insensitive y se emite con el nombre canónico de `envAllowlist`.
    const entries: [string, string][] = []
    if (pathPort.pathStyle === "win32") {
      const byUpper = new Map<string, string>()
      for (const key of Object.keys(source)) {
        const value = source[key]
        if (typeof value !== "string") continue
        const upper = key.toUpperCase()
        if (!byUpper.has(upper)) byUpper.set(upper, value)
      }
      for (const name of envAllowlist) {
        const value = byUpper.get(name.toUpperCase())
        if (value !== undefined) entries.push([name, value])
      }
    } else {
      for (const name of envAllowlist) {
        if (!Object.hasOwn(source, name)) continue
        const value = source[name]
        if (typeof value === "string") entries.push([name, value])
      }
    }
    return Object.fromEntries(entries)
  }

  return {
    // El bus del ámbito de la sesión: por ahí se emite la metadata de cada ejecución (6.5).
    inject: ["events"],
    optional: ["approval", "containment"],
    provide: ["shell"],
    apply: async function* (ctx, config) {
      // La sesión se lee del config que el store entrega a cada componente de la composición (D88).
      // Montada fuera de una sesión no hay a quién pedirle autorización, y sin autorización no se
      // lanza nada: `run` lo deniega.
      const sessionId = sessionIdOf(config)
      // Reporte de contención de la sesión (M3): sin él, el comportamiento es el histórico.
      const containment = ctx.get("containment") as ContainmentService | undefined
      // Límites vivos de esta sesión (6.5): se leen en cada ejecución.
      let timeoutMs = initialTimeoutMs
      let maxOutputBytes = initialMaxOutputBytes
      const report = (operation: string, reversibility: Reversibility): Promise<void> =>
        ctx.events.serial("capability.operation", { service: "shell", operation, reversibility })

      const shell: ShellService = {
        commands,
        cwdRoots,
        get limits() {
          return { timeoutMs, maxOutputBytes }
        },
        async run(request, signal) {
          signal?.throwIfAborted()
          // Una sesión `read-only` no lanza procesos: sin un sandbox no se puede saber si un comando
          // solo lee, así que la interpretación conservadora es no ejecutarlo (M3).
          if (containment?.mode === "read-only") {
            throw new HarnessError(
              HarnessErrorCode.PERMISSION_DENIED,
              "The session is read-only: run_command is not available",
            )
          }
          const parsed = parseRunRequest(request, "shell.run")
          // La allowlist se comprueba antes de pedir autorización: no se molesta a nadie con un
          // comando que no puede ejecutarse.
          if (!allowed.has(parsed.command)) {
            throw new HarnessError(
              HarnessErrorCode.PERMISSION_DENIED,
              `Command is not allowed: ${parsed.command}`,
            )
          }
          const cwd = await resolveCwd(parsed.cwd)
          const args = parsed.args ?? []
          // El entorno se resuelve antes de pedir autorización: si la composición declara variables
          // que el proceso no puede leer (falta `--allow-env`), la llamada falla sin molestar a quien
          // decide.
          const env = environmentFor()
          await authorize(ctx, sessionId, parsed, cwd, signal)
          // Entre la autorización y el lanzamiento pudo abortarse el run: un permiso concedido a
          // destiempo no puede arrancar un proceso.
          signal?.throwIfAborted()
          // Envoltura del backend (Fase 16). Va **después** de autorizar: el backend no ve un
          // comando que la allowlist o `approval` no aceptaron, y la allowlist sigue comparando el
          // comando original, no el `bwrap`/`sandbox-exec` que lo envuelve. Las raíces escribibles
          // son los roots del `shell` ya canonicalizados, que es la misma frontera que acota el
          // `cwd`.
          const confinedBy = containment !== undefined && containment.enforcement !== "none"
            ? containment
            : undefined
          let command = parsed.command
          let argv = args
          if (confinedBy !== undefined) {
            const confined = confinedBy.confine({ command, args, cwd }, await roots())
            command = confined.command
            argv = confined.args
          }
          // Auditoría antes del efecto: el proceso se registra como irreversible antes de existir, y
          // una llamada denegada por la allowlist o por la autorización no llega hasta aquí.
          await report("run", "irreversible")
          return await spawn(runner, {
            command,
            args: argv,
            cwd,
            env,
            timeoutMs: Math.min(parsed.timeoutMs ?? timeoutMs, timeoutMs),
            maxOutputBytes: Math.min(parsed.maxOutputBytes ?? maxOutputBytes, maxOutputBytes),
            ...(confinedBy === undefined ? {} : {
              sandbox: {
                backend: confinedBy.backend,
                denialSignatures: confinedBy.denialSignatures,
              },
            }),
            ...(signal === undefined ? {} : { signal }),
          })
        },
        update(patch) {
          // `commands` y `cwdRoots` no están en la lista: son ámbito del montaje.
          const checked = readPolicyPatch<ShellPolicyUpdate>("shell", patch, [
            "timeoutMs",
            "maxOutputBytes",
          ])
          if (checked.timeoutMs !== undefined) {
            timeoutMs = readTimeout(checked.timeoutMs, "timeoutMs")
          }
          if (checked.maxOutputBytes !== undefined) {
            maxOutputBytes = positiveInteger(checked.maxOutputBytes, "maxOutputBytes")
          }
        },
      }
      yield ctx.provide("shell", shell)
    },
  }
}

/**
 * Registra la tool `run_command` sobre el `shell` de la sesión.
 *
 * La tool no declara `approval`: la autorización la pide el servicio, que es la frontera que lanza
 * el proceso, así que declararla aquí también abriría una segunda solicitud por la misma llamada.
 * La retirada se cede como etapa del efecto y descargar el componente retira la tool (D87).
 */
export function shellTools(): Component {
  return {
    inject: ["tools", "shell"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register(runCommandTool(ctx.shell))
    },
  }
}

function runCommandTool(shell: ShellService): ToolDefinition {
  return {
    name: "run_command",
    // Autoriza el servicio `shell`, así que heredar esta definición saltaría la política del
    // subárbol y le pediría la decisión al padre (M11, D198).
    authority: "service",
    // Se computa al leerla: un `update` de los límites no puede dejar al modelo con los anteriores.
    get description() {
      return `Run one of the allowed commands (${
        shell.commands.join(", ")
      }) with structured arguments; a shell string is never interpreted. The working directory must be inside the configured roots. Every call needs an allowed authorization decision before the process starts, output is capped at ${shell.limits.maxOutputBytes} bytes per stream and the process is killed after ${shell.limits.timeoutMs} ms.`
    },
    inputSchema: {
      type: "object",
      properties: {
        command: {
          type: "string",
          description: `Command to run; one of: ${shell.commands.join(", ")}.`,
        },
        args: {
          type: "array",
          items: { type: "string" },
          description: "Arguments passed as argv, one array item per argument.",
        },
        cwd: {
          type: "string",
          description:
            "Working directory, relative to a configured root or absolute inside one; defaults to the first root.",
        },
      },
      required: ["command"],
      additionalProperties: false,
    },
    execute(input, signal) {
      // La señal viaja hasta `shell.run`: es lo que ata la autorización pendiente al run y hace que
      // cancelarlo (`/quit`, Ctrl-C) cierre la solicitud en vez de esperar el plazo entero.
      return shell.run(parseRunRequest(input, "run_command"), signal)
    },
  }
}

/**
 * Pide autorización para una llamada ya validada y permite solo con `allowed`.
 *
 * Falla cerrado en los tres bordes: sin capacidad `approval` montada, sin sesión en la que pedirla
 * o con un desenlace que no autoriza.
 */
async function authorize(
  ctx: Parameters<NonNullable<Component["apply"]>>[0],
  sessionId: string | undefined,
  request: ShellRunRequest,
  cwd: string,
  signal: AbortSignal | undefined,
): Promise<void> {
  const approval = ctx.get("approval") as ApprovalService | undefined
  if (approval === undefined) {
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Command was not authorized: the session does not mount the approval capability: ${request.command}`,
    )
  }
  if (sessionId === undefined) {
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Command was not authorized: shell is not mounted in a session: ${request.command}`,
    )
  }
  // `authorize` y no `request`: la consulta al cliente es el último paso de la **política** de la
  // sesión, así que una política `allow`/`deny` de la composición decide sin publicar nada y solo
  // `ask` abre una solicitud. Es la misma puerta que usa el seam de tools (6.2).
  const decision = await approval.authorize({
    sessionId,
    kind: "shell",
    tool: "run_command",
    input: request,
    summary: summarize(request.command, request.args ?? [], cwd),
    details: detailsFor(request.command, request.args ?? [], cwd),
  }, signal)
  if (decision?.outcome !== "allowed") {
    const outcome = decision?.outcome ?? "no decision"
    const reason = typeof decision?.reason === "string" ? `: ${decision.reason}` : ""
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Command was not authorized: ${outcome}${reason}`,
    )
  }
}

/** Lanza el proceso con su plazo y traduce el desenlace de la señal y del puerto. */
async function spawn(
  runner: CommandRunner,
  options: {
    readonly command: string
    readonly args: readonly string[]
    readonly cwd: string
    readonly env: Readonly<Record<string, string>>
    readonly timeoutMs: number
    readonly maxOutputBytes: number
    /**
     * Envoltorio aplicado al comando (Fase 16): el backend que lo puso y sus firmas de denegación.
     *
     * Ausente cuando la sesión no tiene contención que aplicar: no hay backend al que atribuir una
     * denegación ni firma que buscar.
     */
    readonly sandbox?: {
      readonly backend: string
      readonly denialSignatures: readonly string[]
    }
    readonly signal?: AbortSignal
  },
): Promise<ShellResult> {
  const { command, args, cwd, env, timeoutMs, maxOutputBytes, signal } = options
  const sandbox = options.sandbox
  // La señal que ve el runner combina la cancelación del run con el plazo de la capacidad: una sola
  // señal que mata el proceso, con el motivo distinguido por la bandera.
  const controller = new AbortController()
  let timedOut = false
  const onAbort = () => controller.abort(signal?.reason)
  signal?.addEventListener("abort", onAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)

  let output: CommandRunOutput
  try {
    output = await runner.run({ command, args, cwd, env, signal: controller.signal })
  } catch (error) {
    // La cancelación del run manda sobre cualquier error del puerto: el proceso se mató porque el
    // run se canceló, no porque el comando fallara.
    signal?.throwIfAborted()
    if (timedOut) throw timedOutError(command, timeoutMs)
    throw mapPortError(error, command)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
  // Un runner que resuelve después de la señal no convierte una cancelación ni un vencimiento en un
  // resultado normal: el proceso pudo terminar en la carrera, pero la llamada no está autorizada a
  // presentarlo como éxito.
  signal?.throwIfAborted()
  if (timedOut) throw timedOutError(command, timeoutMs)
  // La denegación del sandbox no es un fallo del comando: el proceso sí arrancó y el backend le
  // negó un efecto. Solo se clasifica con un código distinto de cero —un comando que imprime el
  // texto del dialecto y termina bien está informando, no denegando— y sobre el `stderr` completo,
  // no sobre el recortado, para que una firma al final de un flujo largo no se pierda.
  if (sandbox !== undefined && output.code !== 0) {
    const denial = denialDetail(output.stderr, sandbox.denialSignatures)
    if (denial !== undefined) throw sandboxDeniedError(sandbox.backend, denial)
  }

  const stdout = truncate(output.stdout, maxOutputBytes)
  const stderr = truncate(output.stderr, maxOutputBytes)
  return {
    code: output.code,
    stdout: decode(stdout.bytes),
    stderr: decode(stderr.bytes),
    truncated: stdout.cut || stderr.cut,
  }
}

/**
 * Línea del `stderr` que contiene una firma de denegación del sandbox.
 *
 * Se busca **por línea** y no en el flujo entero para que el mensaje lleve la línea útil y no el
 * volcado completo, y se recorta porque el `stderr` ya está acotado pero un solo mensaje puede ser
 * enorme y acabaría en el contexto del modelo. Las firmas son del envoltorio, no del comando: una
 * firma genérica convertiría la salida normal en una denegación.
 */
function denialDetail(stderr: Uint8Array, signatures: readonly string[]): string | undefined {
  if (signatures.length === 0) return undefined
  for (const line of decode(stderr).split(/\r?\n/)) {
    const detail = line.trim()
    if (detail.length === 0) continue
    if (!signatures.some((signature) => detail.includes(signature))) continue
    return detail.length > DENIAL_DETAIL_LIMIT
      ? `${detail.slice(0, DENIAL_DETAIL_LIMIT)}${ELLIPSIS}`
      : detail
  }
  return undefined
}

/**
 * Error estable de una denegación del sandbox.
 *
 * La marca `[sandbox: …]` es la parte que no se puede perder: distingue «el backend negó el efecto»
 * de «el comando falló», y es lo que la guía enseña a leer. El código es `permission_denied` porque
 * la operación no se autorizó, no porque el proceso estuviera mal escrito.
 */
function sandboxDeniedError(backend: string, detail: string): HarnessError {
  return new HarnessError(
    HarnessErrorCode.PERMISSION_DENIED,
    `Sandbox denied the command [sandbox: ${backend}]: ${detail}`,
  )
}

/** Error estable de un proceso que no terminó dentro del plazo. */
function timedOutError(command: string, timeoutMs: number): HarnessError {
  return new HarnessError(
    HarnessErrorCode.TIMEOUT,
    `Command timed out after ${timeoutMs} ms: ${command}`,
  )
}

/**
 * Decodifica la salida con reemplazo.
 *
 * Al contrario que el texto de `fs` (F9), aquí no se falla cerrado: la salida de un proceso es
 * arbitraria y un byte que no sea UTF-8 válido no puede convertir un comando que terminó bien en un
 * error de la capacidad. Un recorte a mitad de secuencia se ve como el mismo carácter de reemplazo.
 */
function decode(bytes: Uint8Array): string {
  return UTF8.decode(bytes)
}

/** Recorta un flujo al tope de bytes y dice si hubo recorte. */
function truncate(
  bytes: Uint8Array,
  maxBytes: number,
): { readonly bytes: Uint8Array; readonly cut: boolean } {
  if (bytes.length <= maxBytes) return { bytes, cut: false }
  return { bytes: bytes.subarray(0, maxBytes), cut: true }
}

/**
 * Resumen legible para quien decide.
 *
 * Se acota porque lo construye la capacidad a partir de argumentos que llegan del modelo: el
 * comando completo sigue en `details`, que el transporte acota al pintarlo.
 */
function summarize(command: string, args: readonly string[], cwd: string): string {
  const text = `Run ${[command, ...args].join(" ")} in ${cwd}`
  // El corte es por puntos de código y no por unidades UTF-16: partir un par suplente dejaría un
  // medio carácter que el transporte escapa y el cliente pinta como reemplazo.
  const points = Array.from(text)
  if (points.length <= SUMMARY_LIMIT) return text
  return `${points.slice(0, SUMMARY_LIMIT - 1).join("")}${ELLIPSIS}`
}

/**
 * Detalle que acompaña a la solicitud de autorización.
 *
 * `command` y `cwd` viajan completos —son lo que la persona necesita para decidir y su tamaño lo
 * fija la configuración, no el modelo—, y el `argv` se recorta al preajuste con una marca de lo que
 * queda fuera (ver `ARGS_PREVIEW_CHARS`).
 */
function detailsFor(
  command: string,
  args: readonly string[],
  cwd: string,
): Record<string, unknown> {
  let characters = 0
  let shown = 0
  for (const arg of args) {
    if (characters + arg.length > ARGS_PREVIEW_CHARS) break
    characters += arg.length
    shown += 1
  }
  if (shown === args.length) return { command, args: [...args], cwd }
  let omitted = 0
  for (const arg of args.slice(shown)) omitted += arg.length
  return {
    command,
    args: args.slice(0, shown),
    cwd,
    argsOmitted: { arguments: args.length - shown, characters: omitted },
  }
}

/**
 * Valida el input de la tool y la petición del servicio con la misma puerta.
 *
 * El tipo describe la petición, pero en ejecución puede llegar cualquier cosa: un llamador directo
 * del servicio no pasa por la tool, y la tool recibe el input del modelo. Un byte NUL se rechaza
 * aquí aunque el host lo rechace después: el error de la plataforma habla de una ruta o de datos
 * internos y no del campo que lo trae.
 */
function parseRunRequest(value: unknown, label: string): ShellRunRequest {
  const source = isRecord(value) ? value : {}
  if (typeof source.command !== "string" || source.command.length === 0) {
    throw new TypeError(`${label} requires a command string`)
  }
  assertNoNul(source.command, label, "command")
  const rawArgs = source.args === undefined ? [] : source.args
  if (!Array.isArray(rawArgs) || rawArgs.some((arg) => typeof arg !== "string")) {
    throw new TypeError(`${label} requires args to be an array of strings`)
  }
  const args = rawArgs as readonly string[]
  for (const arg of args) assertNoNul(arg, label, "args")
  if (source.cwd !== undefined && typeof source.cwd !== "string") {
    throw new TypeError(`${label} requires cwd to be a string`)
  }
  if (typeof source.cwd === "string") assertNoNul(source.cwd, label, "cwd")
  return {
    command: source.command,
    args,
    ...(source.cwd === undefined ? {} : { cwd: source.cwd }),
    ...(source.timeoutMs === undefined
      ? {}
      : { timeoutMs: positiveInteger(source.timeoutMs, `${label} timeoutMs`) }),
    ...(source.maxOutputBytes === undefined
      ? {}
      : { maxOutputBytes: positiveInteger(source.maxOutputBytes, `${label} maxOutputBytes`) }),
  }
}

function assertNoNul(value: string, label: string, field: string): void {
  if (value.includes("\0")) throw new TypeError(`${label} does not accept NUL bytes in ${field}`)
}

/** Plazo del provider o de una llamada, con el tope que `setTimeout` admite. */
function readTimeout(value: unknown, field: string): number {
  const timeoutMs = positiveInteger(value, field)
  if (timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError(`${field} must be an integer between 1 and ${MAX_TIMEOUT_MS}`)
  }
  return timeoutMs
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
