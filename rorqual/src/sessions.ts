import { type Component, Context, type Services } from "@stroma/core"
import type {
  Agent,
  ApprovalAudit,
  ApprovalRuleStore,
  CompactionAudit,
  CompactionInfo,
  ContainmentService,
  ExecutionMode,
  HarnessEvents,
  ManagedSession,
  Message,
  OperationMetadata,
  QuarantinedSession,
  Reversibility,
  SandboxBackend,
  Session,
  SessionCreateOptions,
  SessionEntryInfo,
  SessionInfo,
  SessionLease,
  SessionRuns,
  SessionStatus,
  SessionStore,
  SessionSummary,
  SessionView,
  TokenUsage,
  ToolDefinition,
  ToolSet,
  WorkspaceGroup,
} from "./contracts.ts"
import { agentComponent } from "./agent.ts"
import { readExecutionMode, resolveContainment } from "./capabilities/containment.ts"
import { HarnessError } from "./errors.ts"
import { isSectionName, renderPrompt, replayPrompt } from "./prompt.ts"
import { sessionUsage } from "./tokens.ts"
import { llmProvider, toolsProvider } from "./providers.ts"

export interface SessionStoreOptions {
  readonly directory?: string
  readonly createId?: () => string
  /**
   * Generador de identificadores de entrada del árbol (v2). Por defecto `crypto.randomUUID()`.
   *
   * Se inyecta para que el store sea determinista en las pruebas y en el replay, igual que
   * `createId`. Un id repetido dentro de una sesión es un defecto del generador y falla cerrado: no
   * se sobrescribe una entrada.
   */
  readonly createEntryId?: () => string
  readonly now?: () => Date
  /**
   * Puerto de almacenamiento de sesiones. **Obligatorio**: el harness no escribe en el filesystem
   * del proceso por su cuenta. La plataforma lo entrega desde fuera.
   */
  readonly fileSystem: SessionFileSystem
  /**
   * Almacén de reglas de aprobación del workspace (M4b). Opcional: sin él, las sesiones solo
   * ofrecen `scope: "once"`.
   *
   * El entrypoint crea el almacén y lo pasa **también** a `approvalRulesComponent` del árbol raíz,
   * para que el transporte pueda listar y revocar las mismas reglas sin abrir una sesión. Es el
   * mismo objeto en los dos sitios; el store de sesiones solo lo publica en cada árbol de sesión
   * para que `approval` lo consulte.
   */
  readonly approvalRules?: ApprovalRuleStore
  /**
   * Modo de ejecución por defecto de las sesiones que crea este store (M3). Por defecto `full`.
   *
   * `create({ mode })` lo sobrescribe para una sesión concreta. El modo se valida contra
   * `containment` al construir el store y en cada alta: sin un backend que aplique un modo que
   * promete contención, la creación falla cerrada. El modo efectivo se escribe en la cabecera v3 y
   * se vuelve a validar al abrir, así que reabrir una sesión no la degrada a este default.
   */
  readonly mode?: ExecutionMode
  /**
   * Workspace con el que nacen las sesiones que crea este store (M2 v3, D119).
   *
   * El entrypoint lo conoce —su `cwd`, una ruta absoluta— y el store lo escribe en la cabecera.
   * `create({ workspace })` lo sobrescribe. Sin él, la sesión queda **sin agrupar** y se lee igual:
   * el workspace no es una clave de almacenamiento, solo un registro durable.
   */
  readonly workspace?: string
  /**
   * Perfil de despliegue cuya declaración de extensiones se monta en cada sesión (S1, M14.3).
   *
   * El entrypoint pasa el nombre ya validado por su lector; el store no lee el perfil ni conoce el
   * home, solo lo lleva al `SessionConfig` para que el host de extensiones resuelva el índice de
   * perfil y lo instancie en el árbol de cada sesión. Sin perfil, cada sesión monta solo sus
   * declaraciones.
   */
  readonly profile?: string
  /**
   * Digest canónico de la declaración del perfil (D142), para calcular la generación (M14.4).
   *
   * Solo tiene sentido junto con `profile`: el host lo incluye en el hash de la generación que la
   * sesión escribe en su cabecera. Sin digest no hay generación que registrar.
   */
  readonly profileDigest?: string
  /**
   * Backend que declara qué modos de contención aplica (M3). Opcional: sin él, solo `full`/`none`.
   *
   * El backend declara; el entrypoint pasa además los puertos que aplican la contención (un
   * `CommandRunner` que envuelve el comando, un filesystem acotado). Un backend que declara
   * `full`/`partial` sin esos puertos sería una promesa vacía.
   */
  readonly containment?: SandboxBackend
  /**
   * Lo que una sesión **es**: los componentes que se montan en su árbol.
   *
   * Debe publicar `agent`. Por defecto, `[agentComponent()]`. Es el punto de extensión de las
   * capacidades por sesión (`fs`, `approval`, …) sin tocar este módulo.
   */
  readonly composition?: Component | readonly Component[]
}

/** Configuración que recibe cada componente de la composición de sesión. */
export interface SessionConfig {
  readonly id: string
  readonly createdAt: string
  /** Modo y grado de contención de esta sesión (M3); el store ya lo validó. */
  readonly containment: ContainmentService
  /** Workspace de la cabecera (v3); `undefined` si la sesión no lo declara. */
  readonly workspace?: string
  /** Perfil cuya declaración de extensiones se monta en el árbol (S1); ausente sin perfil. */
  readonly profile?: string
  /** Digest canónico de la declaración del perfil (D142); entra en la generación (M14.4). */
  readonly profileDigest?: string
  /**
   * Generación grabada que la sesión debe reproducir al abrir (I6, M14.12).
   *
   * Con este valor el host monta el conjunto archivado y **no** el índice vigente. Ausente en una
   * sesión nueva (el host calcula y archiva la vigente) y en una recarga (que vuelve a calcular).
   */
  readonly generation?: string
}

export interface SessionFileSystem {
  ensureDirectory(path: string): Promise<void>
  /** Nombres de los archivos directos del directorio; vacío si no existe. */
  listFiles(path: string): Promise<readonly string[]>
  /**
   * Nombres de los subdirectorios directos, ordenados; vacío si el directorio no existe.
   *
   * Lo usa el lector de perfiles (M13.2): `profiles/<name>/` es un directorio y `listFiles` no lo
   * distingue de un archivo. El store de sesiones no lo necesita, pero comparte el puerto con quien
   * sí, en vez de abrir un segundo filesystem en cada plataforma.
   */
  listDirectories(path: string): Promise<readonly string[]>
  /** Devuelve `undefined` si el archivo no existe, en vez de lanzar. */
  readTextFile(path: string): Promise<string | undefined>
  appendTextFile(path: string, content: string): Promise<void>
  /** Mueve un archivo. Devuelve `false` si el origen no existe. */
  rename(from: string, to: string): Promise<boolean>
  remove(path: string): Promise<void>
}

/**
 * Directorio de sesiones por defecto cuando la composición no declara uno.
 *
 * Es el valor del modo local (D119) y el respaldo de una composición montada a mano. El lanzador
 * ya no lo usa: resuelve la raíz con el home del arnés o con `--local` (`resolveLayout`), y el
 * store recibe siempre un `directory` explícito.
 */
export const DEFAULT_SESSION_DIRECTORY = ".rorqual/sessions"
const SESSION_ID = /^[a-zA-Z0-9_-]+$/

/**
 * Versión del formato de sesión que escribe este harness.
 *
 * - **v0** es el formato anterior a M2: la cabecera no declara versión y cada registro no tiene
 *   identidad propia.
 * - **v1** añade `v` a la cabecera; los registros siguen sin identidad.
 * - **v2** añade `id`/`parentId` a cada registro y convierte el `.jsonl` en un árbol. La última
 *   entrada es la hoja: el transcript es el camino de la hoja a la raíz, y dos entradas con el mismo
 *   `parentId` son dos ramas.
 * - **v3** añade `workspace` y `mode` a la cabecera: el workspace con el que nació la sesión y el
 *   modo de ejecución que el store validó (D119, D123). Los registros no cambian.
 * - **v4** añade `generation` a la cabecera: la identidad del conjunto de artefactos del perfil con
 *   el que la sesión cargó (I5, I6; M14.4). Falta cuando la sesión no se abrió con un perfil.
 * - **v5** añade `profile` y `profileDigest` a la cabecera: el perfil que la sesión cargó, para
 *   poder reproducir su conjunto archivado sin depender del perfil del lanzamiento (I6, M14.12).
 *   Añade además el registro `generation`, que anexa cada recarga explícita; la última generación
 *   registrada —o la de la cabecera— es la vigente (M14.13).
 *
 * Un archivo **conserva la versión con la que nació**: abrirlo no lo reescribe, y los registros que
 * se le añaden son válidos para esa versión. Una sesión v0/v1 sigue escribiendo registros sin ids;
 * al bifurcarla nace una versión actual con el árbol reconstruido. Abrir un archivo v2 no reescribe
 * nada y sus registros nuevos siguen siendo v2; el modo y el workspace que no declara se resuelven
 * con el default del store y con el estado «sin agrupar». Una sesión v4 no se puede recargar: su
 * cabecera no grabó el perfil ni admite el registro `generation`.
 */
export const SESSION_FORMAT_VERSION = 5

/** Primera versión con árbol: a partir de aquí cada registro lleva `id`/`parentId`. */
const TREE_VERSION = 2

/** Primera versión con metadata en la cabecera: `workspace` y `mode`. */
const HEADER_METADATA_VERSION = 3

/** Primera versión con generación de artefactos en la cabecera (M14.4). */
const GENERATION_VERSION = 4

/**
 * Primera versión con el perfil grabado y con el registro `generation` (M14.12, M14.13).
 *
 * Una sesión anterior se lee y se abre, pero no se reproduce desde el snapshot ni se recarga: su
 * cabecera no declara con qué perfil cargó y el archivo no admite el registro nuevo.
 */
const PROFILE_VERSION = 5

interface SessionRecord {
  readonly type: "session"
  readonly v: number
  readonly id: string
  readonly createdAt: string
  /** Presentes desde v3. `workspace` falta cuando el store no lo declara. */
  readonly workspace?: string
  readonly mode?: ExecutionMode
  /** Presente desde v4; falta si la sesión no cargó un perfil. */
  readonly generation?: string
  /** Presente desde v5: perfil del que se montaron los artefactos (S1, I6). */
  readonly profile?: string
  /** Presente desde v5: digest canónico de la declaración que produjo la generación (D142). */
  readonly profileDigest?: string
}

/**
 * Generación con la que la sesión volvió a cargar tras una recarga explícita (M14.13).
 *
 * No es transcript: `readSessionFile` lo acepta y lo salta. La cabecera no se reescribe —el archivo
 * es append-only—, así que la generación vigente es la del último registro de este tipo, o la de la
 * cabecera si no hay ninguno. Ese historial es lo que hace auditable una recarga y lo que permite
 * que reabrir reproduzca el conjunto que la sesión cargó de verdad.
 */
interface GenerationRecord {
  readonly type: "generation"
  readonly generation: string
  /** Digest de la declaración que produjo esta generación; ausente en un registro antiguo. */
  readonly profileDigest?: string
  readonly createdAt: string
}

interface MessageRecord {
  readonly type: "message"
  /** Presentes desde v2; en versiones anteriores el registro no tiene identidad propia. */
  readonly id?: string
  readonly parentId?: string | null
  readonly message: Message
}

/**
 * Registro de auditoría de una operación mediada (6.5).
 *
 * No es transcript: `readSessionFile` lo acepta y lo salta, así que la sesión se relee con los
 * mismos mensajes. Es un cambio de formato **no compatible hacia atrás**: un binario anterior a la
 * 6.5 encuentra un tipo que no conoce y pone el `.jsonl` en cuarentena, que es no destructiva.
 */
interface OperationRecord {
  readonly type: "operation"
  /** Presentes desde v2; en versiones anteriores el registro no tiene identidad propia. */
  readonly id?: string
  readonly parentId?: string | null
  readonly service: string
  readonly operation: string
  readonly reversibility: Reversibility
}

/**
 * Registro durable de una aprobación resuelta (M4a).
 *
 * No es transcript: `readSessionFile` lo acepta y lo salta, así que la sesión se relee con los
 * mismos mensajes. Comparte con `operation` el precedente de un tipo nuevo que un binario anterior
 * pone en cuarentena, no destructiva. No sube la versión del formato: v3 está reservada al
 * workspace (D119).
 */
interface ApprovalRecord {
  readonly type: "approval"
  /** Presentes desde v2; en versiones anteriores el registro no tiene identidad propia. */
  readonly id?: string
  readonly parentId?: string | null
  readonly approval: ApprovalAudit
}

/**
 * Frontera de compactación durable (M9).
 *
 * No es transcript: el lector lo acepta y lo salta como mensaje, y `contextOf` lo usa para cortar el
 * contexto del modelo. `firstKeptEntryId` apunta a una entrada de mensaje **anterior** —o es `null`
 * para conservar solo el resumen—, y el reader valida que el corte exista. Comparte el precedente de
 * `operation`/`approval`: un binario anterior aparta el archivo en cuarentena, no destructiva.
 */
interface CompactionRecord {
  readonly type: "compaction"
  /** Presentes desde v2; en versiones anteriores el registro no tiene identidad propia. */
  readonly id?: string
  readonly parentId?: string | null
  readonly summary: string
  readonly firstKeptEntryId: string | null
  readonly tokensBefore: number
  readonly usage?: TokenUsage
}

/** Todo lo que puede aparecer en el `.jsonl` de una sesión. */
type SessionLogRecord =
  | SessionRecord
  | MessageRecord
  | OperationRecord
  | ApprovalRecord
  | CompactionRecord
  | GenerationRecord

/**
 * Registro leído y su lugar en el árbol.
 *
 * Antes de migrar, `id`/`parentId` pueden faltar: así se leen v0 y v1. Después de la cadena de
 * migradores toda entrada tiene ambos, y `ChainedEntry` es esa garantía.
 */
interface SessionLogEntry {
  readonly id?: string
  readonly parentId?: string | null
  readonly record: MessageRecord | OperationRecord | ApprovalRecord | CompactionRecord
}

/** Entrada ya migrada: pertenece al árbol y su `parentId` apunta a una entrada anterior. */
interface ChainedEntry {
  readonly id: string
  readonly parentId: string | null
  readonly record: MessageRecord | OperationRecord | ApprovalRecord | CompactionRecord
}

/** Lo que `readSessionFile` devuelve: versión de archivo, cabecera y árbol migrado. */
interface ParsedSession {
  readonly version: number
  readonly createdAt: string
  /** Workspace de la cabecera v3; `undefined` en versiones anteriores o si no se declaró. */
  readonly workspace?: string
  /** Modo registrado en la cabecera v3; `undefined` en versiones anteriores. */
  readonly mode?: ExecutionMode
  /** Perfil grabado en la cabecera v5; `undefined` en versiones anteriores o sin perfil. */
  readonly profile?: string
  /** Digest canónico del perfil grabado en la cabecera v5 (D142). */
  readonly profileDigest?: string
  /**
   * Generación vigente: la del último registro `generation`, o la de la cabecera v4+ si no hay
   * ninguno. `undefined` sin perfil o en versiones anteriores.
   */
  readonly generation?: string
  readonly entries: readonly ChainedEntry[]
}

export function sessionStoreComponent(options: SessionStoreOptions): Component {
  const directory = options.directory ?? DEFAULT_SESSION_DIRECTORY
  const createId = options.createId ?? (() => crypto.randomUUID())
  const createEntryId = options.createEntryId ?? (() => crypto.randomUUID())
  const now = options.now ?? (() => new Date())
  if (options.fileSystem === undefined) {
    throw new TypeError("sessionStoreComponent requires a fileSystem port")
  }
  const fileSystem = options.fileSystem
  const composition = toComposition(options.composition)
  const approvalRules = options.approvalRules
  const sandbox = options.containment
  const defaultWorkspace = readOptionalName(options.workspace, "workspace")
  const defaultProfile = readOptionalName(options.profile, "profile")
  const defaultProfileDigest = readOptionalName(options.profileDigest, "profileDigest")
  const defaultContainment = resolveContainment(options.mode ?? "full", sandbox)
  // D88: la composición falla donde se declara, no en la primera ejecución.
  if (defaultContainment === undefined) {
    throw new HarnessError(
      "not_implemented",
      `Execution mode "${options.mode ?? "full"}" is not available: no sandbox backend applies it`,
    )
  }

  return {
    inject: ["llm", "tools", "events"],
    provide: ["sessionStore", "sessionRuns"],
    apply: async function* (ctx) {
      const store = new SessionStoreRuntime(
        directory,
        ctx.llm,
        ctx.tools,
        ctx.events,
        composition,
        createId,
        createEntryId,
        now,
        fileSystem,
        approvalRules,
        defaultContainment,
        sandbox,
        defaultWorkspace,
        defaultProfile,
        defaultProfileDigest,
      )
      await store.restore()
      yield () => store.dispose()
      yield ctx.provide("sessionStore", store)
      yield ctx.provide("sessionRuns", store)
    },
  }
}

/** Normaliza la composición: un componente suelto, una lista, o el agente por defecto. */
function toComposition(
  composition: Component | readonly Component[] | undefined,
): readonly Component[] {
  if (!composition) return [agentComponent()]
  return Array.isArray(composition) ? composition : [composition as Component]
}

/** Entrada del store: metadata siempre disponible, árbol montado solo si se abrió. */
interface SessionEntry {
  readonly id: string
  readonly createdAt: string
  /** Versión del archivo en disco: gobierna qué forma tienen los registros que se le añaden. */
  readonly version: number
  /** Workspace de la cabecera v3; `undefined` en versiones anteriores o sin declarar. */
  workspace?: string
  /** Modo registrado en la cabecera v3; `undefined` en versiones anteriores. */
  mode?: ExecutionMode
  /** Perfil grabado en la cabecera v5; `undefined` en versiones anteriores o sin perfil. */
  profile?: string
  /** Digest canónico del perfil grabado en la cabecera v5. */
  profileDigest?: string
  /** Generación vigente: la grabada al crear o la del último registro de recarga (M14.13). */
  generation?: string
  /** Árbol validado pendiente de montar; se libera al abrir la sesión. */
  log?: readonly ChainedEntry[]
  managed?: ManagedSession
  /** Montaje en vuelo, para que dos aperturas simultáneas no construyan dos árboles. */
  opening?: Promise<ManagedSession>
  status: "idle" | "running" | "removing"
  leases: number
  /** Lectores largos vivos (streams). No cambian el estado, pero bloquean el borrado. */
  readers: number
}

class SessionStoreRuntime implements SessionStore, SessionRuns {
  readonly #directory: string
  readonly #llm: Parameters<typeof llmProvider>[0]
  readonly #tools: ToolSet
  readonly #events: HarnessEvents
  readonly #composition: readonly Component[]
  readonly #createId: () => string
  readonly #createEntryId: () => string
  readonly #now: () => Date
  readonly #fileSystem: SessionFileSystem
  readonly #approvalRules: ApprovalRuleStore | undefined
  readonly #defaultContainment: ContainmentService
  readonly #sandbox: SandboxBackend | undefined
  readonly #defaultWorkspace: string | undefined
  /** Perfil cuyas extensiones se montan en cada sesión (S1, M14.3). */
  readonly #profile: string | undefined
  /** Digest canónico de la declaración del perfil (M14.4). */
  readonly #profileDigest: string | undefined
  readonly #sessions = new Map<string, SessionEntry>()
  readonly #quarantined = new Map<string, QuarantinedSession>()
  #disposed = false

  constructor(
    directory: string,
    llm: Parameters<typeof llmProvider>[0],
    tools: ToolSet,
    events: HarnessEvents,
    composition: readonly Component[],
    createId: () => string,
    createEntryId: () => string,
    now: () => Date,
    fileSystem: SessionFileSystem,
    approvalRules: ApprovalRuleStore | undefined,
    defaultContainment: ContainmentService,
    sandbox: SandboxBackend | undefined,
    defaultWorkspace: string | undefined,
    profile: string | undefined,
    profileDigest: string | undefined,
  ) {
    const normalized = directory.replace(/\/{2,}/g, "/").replace(/\/+$/, "")
    this.#directory = normalized || (directory.startsWith("/") ? "/" : ".")
    this.#llm = llm
    this.#tools = tools
    this.#events = events
    this.#composition = composition
    this.#createId = createId
    this.#createEntryId = createEntryId
    this.#now = now
    this.#fileSystem = fileSystem
    this.#approvalRules = approvalRules
    this.#defaultContainment = defaultContainment
    this.#sandbox = sandbox
    this.#defaultWorkspace = defaultWorkspace
    this.#profile = profile
    this.#profileDigest = profileDigest
  }

  async restore(): Promise<void> {
    await this.#fileSystem.ensureDirectory(this.#directory)
    const records: Array<{
      id: string
      createdAt: string
      version: number
      workspace?: string
      mode?: ExecutionMode
      profile?: string
      profileDigest?: string
      generation?: string
      entries: readonly ChainedEntry[]
    }> = []
    for (const name of await this.#fileSystem.listFiles(this.#directory)) {
      if (name.endsWith(".deleting")) {
        // Tumba de un borrado interrumpido: se completa la intención original. Best-effort, porque
        // el arranque no debe depender de poder limpiar un archivo.
        await this.#fileSystem.remove(this.#file(name)).catch(() => undefined)
        continue
      }
      if (!name.endsWith(".jsonl")) continue
      const id = name.slice(0, -".jsonl".length)
      if (!SESSION_ID.test(id)) continue
      try {
        const parsed = await readSessionFile(this.#fileSystem, this.#path(id), id)
        // `undefined` significa que el archivo desapareció entre listar y leer: no hay transcript
        // que recuperar ni archivo que apartar.
        if (parsed) records.push({ id, ...parsed })
      } catch (error) {
        // Un archivo ilegible se aparta y el arranque continúa: los datos de una sesión nunca
        // deben impedir abrir el harness.
        await this.#quarantine(id, error)
      }
    }
    records.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    for (const record of records) {
      // El arranque solo lee y valida transcripts: el árbol se monta en el primer `open()`. Así,
      // abrir el harness con N sesiones no construye N árboles.
      this.#sessions.set(record.id, {
        id: record.id,
        createdAt: record.createdAt,
        version: record.version,
        ...(record.workspace === undefined ? {} : { workspace: record.workspace }),
        ...(record.mode === undefined ? {} : { mode: record.mode }),
        ...(record.profile === undefined ? {} : { profile: record.profile }),
        ...(record.profileDigest === undefined ? {} : { profileDigest: record.profileDigest }),
        ...(record.generation === undefined ? {} : { generation: record.generation }),
        log: record.entries,
        status: "idle",
        leases: 0,
        readers: 0,
      })
      this.#events.publish({ type: "session.restored", sessionId: record.id })
    }
  }

  /**
   * Aparta un `.jsonl` ilegible para que no impida arrancar.
   *
   * La cuarentena es no destructiva y best-effort: el archivo se mueve a `<id>.jsonl.corrupt` y
   * queda disponible para inspección o borrado manual. Si el movimiento falla, la sesión se omite
   * igualmente y el motivo queda registrado.
   */
  async #quarantine(id: string, error: unknown): Promise<void> {
    const path = this.#path(id)
    const message = error instanceof Error ? error.message : String(error)
    let moved = false
    let failure: string | undefined
    try {
      moved = await this.#fileSystem.rename(path, `${path}.corrupt`)
    } catch (renameError) {
      failure = renameError instanceof Error ? renameError.message : String(renameError)
    }
    // Si el origen ya no existe, no hay nada que apartar. Si el movimiento falló, la sesión se omite
    // igualmente: el arranque no depende de la cuarentena.
    if (!moved && failure === undefined) return
    const detail = failure === undefined ? message : `${message} | cuarentena fallida: ${failure}`
    this.#quarantined.set(id, { id, file: `${id}.jsonl.corrupt`, error: detail })
    this.#events.publish({ type: "session.corrupt", sessionId: id, error: detail })
  }

  async create(options: SessionCreateOptions = {}): Promise<ManagedSession> {
    this.#assertLive()
    const id = this.#newSessionId()
    const createdAt = this.#now().toISOString()
    const workspace = options.workspace === undefined
      ? this.#defaultWorkspace
      : readOptionalName(options.workspace, "workspace")
    const containment = options.mode === undefined
      ? this.#defaultContainment
      : resolveContainment(readExecutionMode(options.mode), this.#sandbox)
    // Un modo pedido para una sesión que ningún backend aplica no se degrada: falla el alta.
    if (containment === undefined) {
      throw new HarnessError(
        "not_implemented",
        `Execution mode "${String(options.mode)}" is not available: no sandbox backend applies it`,
      )
    }
    const entry: SessionEntry = {
      id,
      createdAt,
      version: SESSION_FORMAT_VERSION,
      ...(workspace === undefined ? {} : { workspace }),
      mode: containment.mode,
      // El perfil es una propiedad de la sesión desde v5 (I6, M14.12): se graba al crear y manda
      // sobre el `--profile` del lanzamiento cuando la sesión se reabre.
      ...(this.#profile === undefined ? {} : { profile: this.#profile }),
      ...(this.#profileDigest === undefined ? {} : { profileDigest: this.#profileDigest }),
      log: [],
      status: "idle",
      leases: 0,
      readers: 0,
    }
    const managed = await this.#build(entry, containment)
    try {
      await appendRecord(this.#fileSystem, this.#path(id), {
        type: "session",
        v: SESSION_FORMAT_VERSION,
        id,
        createdAt,
        ...(workspace === undefined ? {} : { workspace }),
        mode: containment.mode,
        ...(entry.profile === undefined ? {} : { profile: entry.profile }),
        ...(entry.profileDigest === undefined ? {} : { profileDigest: entry.profileDigest }),
        ...(entry.generation === undefined ? {} : { generation: entry.generation }),
      })
    } catch (error) {
      await managed.dispose()
      throw error
    }
    entry.managed = managed
    entry.log = undefined
    this.#sessions.set(id, entry)
    this.#events.publish({ type: "session.created", sessionId: id })
    return managed
  }

  /**
   * Abre una sesión: monta su árbol la primera vez y devuelve la misma instancia después.
   *
   * Es la operación que materializa una sesión recuperada del disco; `list()` no la necesita.
   */
  async open(id: string): Promise<ManagedSession | undefined> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) return undefined
    if (entry.managed) return entry.managed
    if (entry.opening) return await entry.opening
    if (entry.status !== "idle") return undefined

    const opening = this.#open(entry)
    entry.opening = opening
    try {
      return await opening
    } finally {
      entry.opening = undefined
    }
  }

  /**
   * Recarga explícita de una sesión contra la generación vigente del perfil (M14.13).
   *
   * Desmonta el árbol y lo vuelve a montar leyendo de nuevo el perfil; el transcript no se toca.
   * Solo procede en una sesión sin ejecución en curso (Q7) y con el perfil de la sesión seleccionado
   * en el lanzamiento, porque el digest vigente es lo que permite calcular la generación nueva. Si
   * la generación cambia, se anexa un registro `generation`: la cabecera no se reescribe y el
   * historial de lo que la sesión cargó queda en el archivo. No hay vuelta a una generación anterior
   * (Q6): volver es restaurar el perfil y recargar. La recarga no desaloja ni propaga a otras
   * sesiones (I8).
   */
  async reload(id: string): Promise<ManagedSession> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) throw new HarnessError("not_found", `Unknown session: ${id}`)
    if (entry.version < PROFILE_VERSION) {
      throw new HarnessError(
        "invalid_input",
        `Session ${id} predates the profile record; reload requires a v${PROFILE_VERSION} file`,
      )
    }
    if (entry.profile === undefined) {
      throw new HarnessError("invalid_input", `Session ${id} has no profile to reload`)
    }
    if (entry.opening !== undefined) {
      throw new HarnessError("conflict", `Session is opening: ${id}`)
    }
    if (entry.status !== "idle") {
      throw new HarnessError("conflict", `Session is ${entry.status}: ${id}`)
    }
    // El perfil grabado manda (I6), pero para calcular la generación vigente hace falta el digest
    // que solo trae el lanzamiento cuando selecciona ese mismo perfil.
    const launchProfile = this.#profile
    const launchDigest = this.#profileDigest
    if (launchProfile !== entry.profile || launchDigest === undefined) {
      throw new HarnessError(
        "invalid_input",
        `Reloading session ${id} requires a launch with --profile ${entry.profile}`,
      )
    }
    entry.status = "running"
    const reloading = (async (): Promise<ManagedSession> => {
      const parsed = await readSessionFile(this.#fileSystem, this.#path(id), id)
      if (parsed === undefined) throw new HarnessError("not_found", `Unknown session: ${id}`)
      if (parsed.version < PROFILE_VERSION || parsed.profile !== entry.profile) {
        throw new HarnessError(
          "invalid_input",
          `Session ${id} changed on disk in a way this reload cannot reproduce`,
        )
      }
      if (entry.managed) {
        const current = entry.managed
        entry.managed = undefined
        await current.dispose()
      }
      // El archivo es la fuente de verdad de lo que la sesión cargó: se relee para no reconstruir
      // el árbol desde una copia en memoria que puede haber quedado libre al abrir.
      entry.log = parsed.entries
      const previous = parsed.generation
      const previousDigest = entry.profileDigest
      entry.generation = undefined
      let managed: ManagedSession
      try {
        managed = await this.#build(entry, this.#containmentFor(entry))
      } catch (error) {
        entry.generation = previous
        throw error
      }
      const next = entry.generation
      if (next === undefined) {
        await managed.dispose().catch(() => undefined)
        entry.generation = previous
        throw new HarnessError("invalid_input", `Reloading session ${id} produced no generation`)
      }
      if (next !== previous) {
        try {
          await appendRecord(this.#fileSystem, this.#path(id), {
            type: "generation",
            generation: next,
            profileDigest: launchDigest,
            createdAt: this.#now().toISOString(),
          })
        } catch (error) {
          await managed.dispose().catch(() => undefined)
          entry.generation = previous
          entry.profileDigest = previousDigest
          throw error
        }
      }
      entry.profileDigest = launchDigest
      entry.managed = managed
      entry.log = undefined
      this.#events.publish({ type: "session.reloaded", sessionId: id, generation: next })
      return managed
    })()
    entry.opening = reloading
    try {
      return await reloading
    } finally {
      entry.opening = undefined
      if (entry.status === "running") entry.status = "idle"
    }
  }

  async #open(entry: SessionEntry): Promise<ManagedSession> {
    // El modo de la cabecera se vuelve a validar al abrir: una sesión `read-only` reabierta bajo una
    // composición sin backend no se degrada a `full`, falla cerrada (D123).
    const managed = await this.#build(entry, this.#containmentFor(entry), {
      computeGeneration: false,
    })
    // El borrado pudo empezar mientras se montaba el árbol: se desmonta y no se publica. Es
    // conflicto de estado, no fallo interno: el transporte responde 409 con código estable.
    if (entry.status !== "idle") {
      await managed.dispose()
      throw new HarnessError("conflict", `Session is ${entry.status}: ${entry.id}`)
    }
    entry.managed = managed
    entry.log = undefined
    return managed
  }

  /**
   * Reporte de contención de una sesión recuperada.
   *
   * v3 registra el modo; v0–v2 usan el default del store. Un modo que ya no tiene backend no se
   * reinterpreta: abrir falla con `not_implemented` y la sesión sigue listada.
   */
  #containmentFor(entry: SessionEntry): ContainmentService {
    const mode = entry.mode ?? this.#defaultContainment.mode
    const containment = resolveContainment(mode, this.#sandbox)
    if (containment === undefined) {
      throw new HarnessError(
        "not_implemented",
        `Execution mode "${mode}" is not available: no sandbox backend applies it`,
      )
    }
    return containment
  }

  list(): readonly SessionInfo[] {
    return [...this.#sessions.values()]
      .map(({ id, createdAt, workspace, profile, generation }) => ({
        id,
        createdAt,
        ...(workspace === undefined ? {} : { workspace }),
        ...(profile === undefined ? {} : { profile }),
        ...(generation === undefined ? {} : { generation }),
      }))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
  }

  /**
   * Vista de una sesión para los transportes (M6), sin montarla.
   *
   * Es la proyección que sustituye a leer el árbol por `service(key)`: el transporte deja de
   * depender de la composición interna. Si la sesión está montada, las aprobaciones y el historial
   * son los vivos; si no, las aprobaciones están vacías porque no hay servicio al que preguntar y
   * una lectura no debe materializar la sesión (D61).
   */
  view(id: string): SessionView | undefined {
    const entry = this.#sessions.get(id)
    if (entry === undefined) return undefined
    const mounted = entry.managed
    const approval = mounted?.service("approval")
    const mode = entry.mode ?? this.#defaultContainment.mode
    // El reporte se deriva del modo registrado, no del árbol montado: una sesión cerrada también
    // dice bajo qué frontera se creó. Si este binario no tiene backend para ese modo, se omite y
    // abrirla fallará cerrado.
    const containment = resolveContainment(mode, this.#sandbox)
    const history = mounted ? mounted.session.messages() : messagesOf(entry.log ?? [])
    const context = mounted ? mounted.session.context?.() ?? history : contextOf(entry.log ?? [])
    const tools = mounted?.tools.list() ?? this.#tools.list()
    const compaction = mounted ? mounted.session.compaction?.() : latestCompaction(entry.log ?? [])
    const promptState = replayPrompt(history)
    return {
      id: entry.id,
      createdAt: entry.createdAt,
      ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
      ...(entry.profile === undefined ? {} : { profile: entry.profile }),
      ...(entry.generation === undefined ? {} : { generation: entry.generation }),
      mode,
      status: entry.status,
      messages: history,
      // La medición es una proyección: el store no guarda contadores y no monta la sesión para
      // calcularla. La ventana no se conoce aquí, así que se omite `limit`.
      usage: sessionUsage(context, history, { tools }),
      ...(compaction === undefined ? {} : { compaction }),
      ...(promptState.sections.length === 0 && promptState.content.length === 0 ? {} : {
        prompt: {
          sections: promptState.sections,
          text: renderPrompt(promptState),
        },
      }),
      lastSeq: this.#events.lastSeqFor(id),
      approvals: approval?.pending() ?? [],
      approvalScopes: approval?.scopes() ?? [],
      ...(containment === undefined ? {} : { containment }),
    }
  }

  /**
   * Sesiones agrupadas por workspace (M6), sin montar ningún árbol.
   *
   * `list()` ya viene ordenado por alta; agrupar conserva ese orden dentro de cada grupo. El grupo
   * «sin agrupar» va al final para que los workspaces declarados queden a la vista.
   */
  groups(): readonly WorkspaceGroup[] {
    const byWorkspace = new Map<string | null, SessionSummary[]>()
    for (const session of this.list()) {
      const workspace = session.workspace ?? null
      const group = byWorkspace.get(workspace) ?? []
      group.push({ ...session, status: this.status(session.id) })
      byWorkspace.set(workspace, group)
    }
    const named = [...byWorkspace.keys()]
      .filter((workspace): workspace is string => workspace !== null)
      .sort((a, b) => a.localeCompare(b))
    const order: Array<string | null> = [...named]
    if (byWorkspace.has(null)) order.push(null)
    return order.map((workspace) => ({ workspace, sessions: byWorkspace.get(workspace) ?? [] }))
  }

  mounted(id: string): ManagedSession | undefined {
    return this.#sessions.get(id)?.managed
  }

  /**
   * Transcript de una sesión sin montar su árbol.
   *
   * Si la sesión ya está abierta, el transcript vivo es la fuente de verdad; si no, se devuelve el
   * que se validó al recuperar del disco. Así un transporte puede servir historial sin materializar
   * la sesión, que es la garantía que D61 dio a `list()`.
   */
  history(id: string): readonly Message[] | undefined {
    const entry = this.#sessions.get(id)
    if (!entry) return undefined
    if (entry.managed) return entry.managed.session.messages()
    return messagesOf(entry.log ?? [])
  }

  /**
   * Árbol de entradas de una sesión sin montarla.
   *
   * Montada, la vista viva es la fuente de verdad; si no, sale del archivo validado al recuperar.
   */
  entries(id: string): readonly SessionEntryInfo[] | undefined {
    const entry = this.#sessions.get(id)
    if (!entry) return undefined
    if (entry.managed) return entry.managed.entries()
    return (entry.log ?? []).map(toEntryInfo)
  }

  /**
   * Bifurca una sesión en el punto `entryId` (o en la hoja actual).
   *
   * Se lee el archivo en vez de la copia montada: con la sesión inactiva —lo garantiza la reserva—
   * disco y memoria coinciden, y así el fork funciona igual para una sesión que nunca se abrió. El
   * prefijo conserva los ids de entrada, de modo que una rama bifurcada se puede reconocer.
   */
  async fork(id: string, entryId?: string): Promise<ManagedSession> {
    this.#assertLive()
    if (!this.#sessions.has(id)) throw new HarnessError("not_found", `Unknown session: ${id}`)
    // Una sesión en ejecución tiene el árbol a medias; el conflicto es la respuesta correcta.
    const lease = this.acquire(id)
    try {
      const parsed = await readSessionFile(this.#fileSystem, this.#path(id), id)
      if (parsed === undefined) throw new HarnessError("not_found", `Unknown session: ${id}`)
      const leafId = parsed.entries.at(-1)?.id
      const cut = entryId ?? leafId
      const prefix = cut === undefined ? [] : pathTo(parsed.entries, cut)
      if (entryId !== undefined && prefix.length === 0) {
        throw new HarnessError("invalid_input", `Unknown entry: ${entryId}`)
      }
      const newId = this.#newSessionId()

      const createdAt = this.#now().toISOString()
      // La bifurcación hereda workspace, modo, perfil y generación de la cabecera de origen: es una
      // copia de esa conversación y de su conjunto de artefactos, no una sesión nueva del entrypoint
      // actual (I6). Una sesión v0–v4 sin metadata produce una v5 con el modo por defecto, el perfil
      // del lanzamiento y sin workspace.
      const workspace = parsed.workspace
      const mode = parsed.mode ?? this.#defaultContainment.mode
      const profile = parsed.version >= PROFILE_VERSION ? parsed.profile : this.#profile
      // Con generación heredada, el digest grabado es el del snapshot que se reproduce. Sin ella,
      // el digest vigente del lanzamiento es el que producirá la generación nueva.
      const profileDigest = parsed.version >= PROFILE_VERSION
        ? (parsed.generation === undefined && this.#profile === profile
          ? this.#profileDigest
          : parsed.profileDigest)
        : this.#profileDigest
      const entry: SessionEntry = {
        id: newId,
        createdAt,
        version: SESSION_FORMAT_VERSION,
        ...(workspace === undefined ? {} : { workspace }),
        mode,
        ...(profile === undefined ? {} : { profile }),
        ...(profileDigest === undefined ? {} : { profileDigest }),
        // Una generación sin perfil no se puede reproducir: la bifurcación no la graba.
        ...(profile === undefined || parsed.generation === undefined
          ? {}
          : { generation: parsed.generation }),
        log: prefix,
        status: "idle",
        leases: 0,
        readers: 0,
      }
      // El árbol se monta antes de escribir la cabecera: así la bifurcación registra la generación
      // con la que realmente carga (I6), igual que `create`.
      let managed: ManagedSession
      try {
        managed = await this.#build(entry, this.#containmentFor(entry))
      } catch (error) {
        await this.#fileSystem.remove(this.#path(newId)).catch(() => undefined)
        throw error
      }
      try {
        await this.#writeSession(
          newId,
          createdAt,
          prefix,
          workspace,
          mode,
          entry.profile,
          entry.profileDigest,
          entry.generation,
        )
      } catch (error) {
        await managed.dispose().catch(() => undefined)
        await this.#fileSystem.remove(this.#path(newId)).catch(() => undefined)
        throw error
      }
      entry.managed = managed
      entry.log = undefined
      this.#sessions.set(newId, entry)
      this.#events.publish({ type: "session.created", sessionId: newId })
      return managed
    } finally {
      lease.release()
    }
  }

  /** Copia de la rama actual: un fork en la hoja. */
  clone(id: string): Promise<ManagedSession> {
    return this.fork(id)
  }

  quarantined(): readonly QuarantinedSession[] {
    return [...this.#quarantined.values()].sort((a, b) => a.id.localeCompare(b.id))
  }

  status(id: string): SessionStatus {
    return this.#sessions.get(id)?.status ?? "missing"
  }

  /**
   * Adquiere el derecho exclusivo de ejecución de una sesión.
   *
   * Es sincrónico a propósito: la comprobación y la transición ocurren en el mismo tick, así que no
   * hay ventana entre “está libre” y “queda ocupada”.
   */
  acquire(id: string): SessionLease {
    const entry = this.#sessions.get(id)
    if (!entry) throw new HarnessError("not_found", `Unknown session: ${id}`)
    if (entry.status !== "idle") {
      throw new HarnessError("conflict", `Session is ${entry.status}: ${id}`)
    }
    entry.leases += 1
    entry.status = "running"
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        entry.leases -= 1
        if (entry.status === "running" && entry.leases === 0) entry.status = "idle"
      },
    }
  }

  /**
   * Adquiere un derecho de lectura para un observador largo.
   *
   * Comparte la comprobación sincrónica de `acquire`, pero no toca el estado de ejecución: leer una
   * sesión que corre es legítimo. A cambio, mientras haya lectores vivos, `remove` falla con
   * conflicto, así que un stream abierto no puede quedarse transmitiendo una sesión borrada (P8.7).
   */
  acquireRead(id: string): SessionLease {
    const entry = this.#sessions.get(id)
    if (!entry) throw new HarnessError("not_found", `Unknown session: ${id}`)
    if (entry.status === "removing") {
      throw new HarnessError("conflict", `Session is ${entry.status}: ${id}`)
    }
    entry.readers += 1
    let released = false
    return {
      release: () => {
        if (released) return
        released = true
        entry.readers -= 1
      },
    }
  }

  /**
   * Borra una sesión y su transcript.
   *
   * El estado pasa a `removing` de forma sincrónica, así que no se puede adquirir ni volver a borrar
   * mientras dura. El transcript se mueve primero a una tumba (`<id>.jsonl.deleting`): si el árbol
   * no se puede desmontar, el archivo vuelve a su nombre y la sesión queda como estaba. Si el
   * proceso muere en medio, el arranque encuentra la tumba y completa el borrado.
   */
  async remove(id: string): Promise<boolean> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) return false
    if (entry.status !== "idle") {
      throw new HarnessError("conflict", `Cannot delete a ${entry.status} session: ${id}`)
    }
    if (entry.readers > 0) {
      throw new HarnessError("conflict", `Cannot delete a session with active readers: ${id}`)
    }

    entry.status = "removing"
    const path = this.#path(id)
    const tombstone = `${path}.deleting`
    let moved: boolean
    try {
      moved = await this.#fileSystem.rename(path, tombstone)
    } catch (error) {
      entry.status = "idle"
      throw error
    }

    try {
      await entry.managed?.dispose()
    } catch (error) {
      let detail = error instanceof Error ? error.message : String(error)
      if (moved) {
        try {
          await this.#fileSystem.rename(tombstone, path)
        } catch (rollbackError) {
          const reason = rollbackError instanceof Error
            ? rollbackError.message
            : String(rollbackError)
          detail += ` | no se pudo restaurar el transcript: ${reason}`
        }
      }
      entry.status = "idle"
      throw new Error(`Cannot delete session ${id}: ${detail}`, { cause: error })
    }

    this.#sessions.delete(id)
    if (moved) {
      // Best-effort: la sesión ya no está en memoria y un arranque posterior limpia la tumba, así
      // que el borrado se considera completo aunque el archivo no se pueda eliminar ahora.
      await this.#fileSystem.remove(tombstone).catch(() => undefined)
    }
    this.#events.publish({ type: "session.deleted", sessionId: id })
    return true
  }

  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    const entries = [...this.#sessions.values()]
    this.#sessions.clear()
    // Una sesión que nunca se abrió no tiene árbol que desmontar.
    await Promise.all(entries.flatMap((entry) => entry.managed ? [entry.managed.dispose()] : []))
  }

  #assertLive(): void {
    if (this.#disposed) throw new Error("Session store is disposed")
  }

  #file(name: string): string {
    return `${this.#directory}${this.#directory.endsWith("/") ? "" : "/"}${name}`
  }

  #path(id: string): string {
    return this.#file(`${id}.jsonl`)
  }

  /** Id de sesión nuevo y válido: el generador no puede devolver uno repetido ni escaparse del directorio. */
  #newSessionId(): string {
    const id = this.#createId()
    if (!SESSION_ID.test(id) || this.#sessions.has(id)) {
      throw new HarnessError("invalid_input", `Invalid or duplicate session id: ${id}`)
    }
    return id
  }

  /**
   * Escribe una sesión completa de una vez: cabecera en la versión actual y el prefijo del árbol.
   *
   * Se usa solo al bifurcar, donde el archivo nace entero. Si ya existiera un archivo con ese id se
   * falla en vez de anexar: un id repetido no puede fusionar dos historias.
   */
  async #writeSession(
    id: string,
    createdAt: string,
    entries: readonly ChainedEntry[],
    workspace: string | undefined,
    mode: ExecutionMode,
    profile: string | undefined,
    profileDigest: string | undefined,
    generation: string | undefined,
  ): Promise<void> {
    if (await this.#fileSystem.readTextFile(this.#path(id)) !== undefined) {
      throw new HarnessError("invalid_input", `Session file already exists: ${id}`)
    }
    const header: SessionRecord = {
      type: "session",
      v: SESSION_FORMAT_VERSION,
      id,
      createdAt,
      ...(workspace === undefined ? {} : { workspace }),
      mode,
      ...(profile === undefined ? {} : { profile }),
      ...(profileDigest === undefined ? {} : { profileDigest }),
      ...(generation === undefined ? {} : { generation }),
    }
    const lines = [JSON.stringify(header)]
    for (const entry of entries) {
      lines.push(JSON.stringify(
        wireRecord(entry.record, entry.id, entry.parentId, SESSION_FORMAT_VERSION),
      ))
    }
    await this.#fileSystem.appendTextFile(this.#path(id), `${lines.join("\n")}\n`)
  }

  async #build(
    entry: SessionEntry,
    containment: ContainmentService = this.#defaultContainment,
    options: { readonly computeGeneration?: boolean } = {},
  ): Promise<ManagedSession> {
    const { id, createdAt, version } = entry
    const ctx = Context.create()
    // Árbol vivo: la copia validada más las entradas que se añadan. La última entrada es la hoja
    // sobre la que se escribe, y `entryIds` impide que un generador defectuoso pise una entrada.
    const log: ChainedEntry[] = [...entry.log ?? []]
    let leafId = log.at(-1)?.id ?? null
    const entryIds = new Set(log.map((record) => record.id))
    const messages = messagesOf(log)
    const messageListeners = new Set<(message: Message) => void>()
    // Ámbito de hooks de la sesión: el waterfall `tools.pre_execute` de una sesión no despierta a
    // los observadores de otra, mientras que publicar sigue publicando en el bus del harness, que
    // es el que alimenta el stream de transporte (D86).
    const events = this.#events.scope()
    // Las escrituras del transcript y de la auditoría se serializan en una cola: dos `append`
    // concurrentes al mismo archivo podrían intercalar registros. Un fallo no rompe la cadena —la
    // escritura siguiente espera al cierre de esta, no a su éxito—, pero sí se propaga a su llamador.
    let writes: Promise<void> = Promise.resolve()
    /**
     * Identificador de la entrada siguiente.
     *
     * En un archivo v0/v1 los registros no llevan id, pero el árbol en memoria sí lo necesita para
     * que `entries()` y un fork sean posibles. El id sintético es por posición (`legacy-N`), así que
     * una relectura del archivo produce exactamente los mismos: es estable sin escribirlo.
     */
    const nextEntryId = (): string => {
      const candidate = version >= TREE_VERSION ? this.#createEntryId() : `legacy-${log.length + 1}`
      if (typeof candidate !== "string" || candidate.length === 0) {
        throw new TypeError("createEntryId must return a non-empty string")
      }
      if (entryIds.has(candidate)) {
        throw new HarnessError("invalid_input", `Duplicate session entry id: ${candidate}`)
      }
      return candidate
    }
    /**
     * Escribe una entrada y la cuelga de la hoja.
     *
     * El id y el padre se calculan **dentro** de la cola: dos apéndices concurrentes encadenan uno
     * detrás del otro en vez de compartir el mismo `parentId`.
     */
    const write = (
      record: MessageRecord | OperationRecord | ApprovalRecord | CompactionRecord,
    ): Promise<void> => {
      const next = writes.then(async () => {
        const entryId = nextEntryId()
        const parentId = leafId
        await appendRecord(
          this.#fileSystem,
          this.#path(id),
          wireRecord(record, entryId, parentId, version),
        )
        log.push({ id: entryId, parentId, record })
        entryIds.add(entryId)
        leafId = entryId
      })
      writes = next.catch(() => {})
      return next
    }
    /**
     * Valida que el corte de una compactación sea una entrada de mensaje de la rama actual.
     *
     * El componente elige el corte sobre `Session.entries()`; el store, que es dueño del log, lo
     * vuelve a comprobar antes de escribir. Un corte de otra rama o de una entrada que no es un
     * mensaje haría el contexto irreconstruible, así que falla cerrado.
     */
    const assertCut = (cut: string | null): void => {
      if (cut === null) return
      const byId = new Map(log.map((entry) => [entry.id, entry]))
      let current: ChainedEntry | undefined = leafId === null ? undefined : byId.get(leafId)
      let found = false
      while (current !== undefined) {
        if (current.id === cut) {
          found = true
          break
        }
        current = current.parentId === null ? undefined : byId.get(current.parentId)
      }
      const entry = byId.get(cut)
      if (!found || entry === undefined || entry.record.type !== "message") {
        throw new HarnessError(
          "invalid_input",
          `Compaction cut is not a message entry of the current branch: ${cut}`,
        )
      }
    }
    const session: Session = {
      messages: () => messages.slice(),
      // El contexto del modelo se deriva del árbol: system prompt replegado por el proveedor,
      // última contribución de cada contexto durable y, desde E4.4, el corte de la compactación.
      context: () => contextOf(log),
      entries: () => log.map(toEntryInfo),
      compaction: () => latestCompaction(log),
      append: async (message) => {
        await write({ type: "message", message })
        messages.push(message)
        for (const listener of [...messageListeners]) listener(message)
      },
    }
    // El store es dueño del transcript: lo publica en el árbol y la composición lo consume.
    // El perfil es de la sesión desde v5 (M14.12): reabrir con otro `--profile` no cambia el
    // conjunto. Una sesión anterior conserva el comportamiento de M14.3 —el del lanzamiento— porque
    // su cabecera no lo declaró. El digest solo viaja cuando el lanzamiento trae el mismo perfil:
    // es el **vigente**, el que sirve para calcular una generación nueva, no el grabado.
    const profile = entry.version >= PROFILE_VERSION ? entry.profile : this.#profile
    const launchMatches = profile !== undefined && this.#profile === profile
    const currentDigest = entry.version >= PROFILE_VERSION
      ? (launchMatches ? this.#profileDigest : undefined)
      : this.#profileDigest
    // Solo se calcula una generación cuando la sesión va a poder grabarla: al crear, al bifurcar y
    // al recargar. Abrir no reescribe la cabecera, así que una sesión sin generación se monta con el
    // índice vigente pero no finge una generación que no quedará registrada.
    const profileDigest = options.computeGeneration === false ? undefined : currentDigest
    const config: SessionConfig = {
      id,
      createdAt,
      containment,
      ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
      ...(profile === undefined ? {} : { profile }),
      ...(profileDigest === undefined ? {} : { profileDigest }),
      // Solo una sesión v5 puede reproducir: una v4 conserva el montaje del índice vigente.
      ...(entry.version >= PROFILE_VERSION && entry.generation !== undefined
        ? { generation: entry.generation }
        : {}),
    }
    const sessionProvider: Component = {
      inject: [],
      provide: ["session"],
      apply: async function* (scope) {
        yield scope.provide("session", session)
      },
    }
    // El ámbito también se publica: una capacidad de la composición (approval) observa y publica
    // por `ctx.events` sin conocer al store.
    const eventsProvider: Component = {
      inject: [],
      provide: ["events"],
      apply: async function* (scope) {
        yield scope.provide("events", events)
      },
    }
    // Las reglas de aprobación son del workspace, no de la sesión: el entrypoint crea el almacén y
    // el store lo publica por valor en cada árbol para que `approval` lo consulte (M4b). Sin
    // almacén, el árbol no publica la key y `approval` ofrece solo `once`.
    const approvalRules = this.#approvalRules
    const rulesProvider: Component | undefined = approvalRules === undefined ? undefined : {
      inject: [],
      provide: ["approvalRules"],
      apply: async function* (scope) {
        yield scope.provide("approvalRules", approvalRules)
      },
    }
    // El reporte de contención lo publica el store, no la composición (M3): el árbol siempre tiene
    // `containment`, y el modo ya se validó antes de llegar aquí. La composición no puede olvidarse
    // de montarlo y dejar al `shell` creyendo que corre en `full`.
    const containmentProvider: Component = {
      inject: [],
      provide: ["containment"],
      apply: async function* (scope) {
        yield scope.provide("containment", containment)
      },
    }
    // Auditoría de operaciones (6.5) y de aprobaciones (M4a): cada capacidad emite su registro por
    // el hook correspondiente y el store, que es dueño del `.jsonl`, lo persiste. La retirada se
    // cede como etapa del efecto, así que descargar la sesión deja de escribir; un fallo del
    // observador se cuenta en `observerErrors()` y no tumba la operación, como cualquier otro hook.
    const auditProvider: Component = {
      inject: [],
      provide: [],
      apply: async function* () {
        yield events.on("capability.operation", (metadata) => {
          if (!isOperationMetadata(metadata)) {
            // Una emisión malformada es un defecto de una capacidad, no del log: se reporta como
            // fallo de observador y no se escribe un registro que el lector tendría que rechazar.
            throw new TypeError("capability.operation received malformed metadata")
          }
          // El registro se construye campo a campo y no con spread: una emisión con un `type`
          // propio sobrescribiría el tipo y el lector vería un `message` sin mensaje —o cualquier
          // otro registro— y pondría la sesión en cuarentena (A1 de la auditoría de la 6.5).
          return write({
            type: "operation",
            service: metadata.service,
            operation: metadata.operation,
            reversibility: metadata.reversibility,
          })
        })
        yield events.on("approval.settled", (audit) => {
          if (!isApprovalAudit(audit)) {
            throw new TypeError("approval.settled received malformed metadata")
          }
          return write({ type: "approval", approval: audit })
        })
        yield events.on("context.compacted", (audit) => {
          if (!isCompactionAudit(audit)) {
            throw new TypeError("context.compacted received malformed metadata")
          }
          if (audit.sessionId !== id) {
            throw new HarnessError(
              "invalid_input",
              `context.compacted belongs to another session: ${audit.sessionId}`,
            )
          }
          assertCut(audit.firstKeptEntryId)
          return write({
            type: "compaction",
            summary: audit.summary,
            firstKeptEntryId: audit.firstKeptEntryId,
            tokensBefore: audit.tokensBefore,
            ...(audit.usage === undefined ? {} : { usage: audit.usage }),
          }).then(() => {
            events.publish({
              type: "session.compacted",
              sessionId: id,
              firstKeptEntryId: audit.firstKeptEntryId,
              tokensBefore: audit.tokensBefore,
            })
          })
        })
      },
    }
    try {
      // Fase 1: dependencias compartidas y transcript. Se esperan antes de montar la composición,
      // porque una fiber no se activa hasta que sus `inject` están disponibles y `await()` no
      // espera a una fiber que todavía no puede activarse.
      await Promise.all([
        ctx.use(llmProvider(this.#llm)).await(),
        ctx.use(toolsProvider(this.#toolDefinitions(), { events, sessionId: id })).await(),
        ctx.use(sessionProvider).await(),
        ctx.use(eventsProvider).await(),
        ctx.use(auditProvider).await(),
        ...(rulesProvider === undefined ? [] : [ctx.use(rulesProvider).await()]),
        ctx.use(containmentProvider).await(),
      ])
      // Fase 2: la composición, en orden de declaración. Cada componente puede depender de los
      // anteriores, que a esta altura ya están activos.
      for (const component of this.#composition) {
        await ctx.use(component, config).await()
      }
      const agent = ctx.get("agent") as Agent | undefined
      if (!agent) throw new Error(`Session composition did not provide 'agent': ${id}`)
      // I6: la generación la calcula el host al montar las extensiones del perfil. Se registra en
      // la cabecera al crear y no se sobrescribe al abrir: la que vale es la que la sesión cargó.
      // Solo un archivo v4 puede registrarla; abrir uno anterior con perfil monta los artefactos
      // pero no reescribe su cabecera, así que la generación no se finge en memoria.
      const generation = ctx.get("extensionGeneration")
      if (
        entry.version >= GENERATION_VERSION &&
        typeof generation === "string" && generation.length > 0 && entry.generation === undefined
      ) {
        entry.generation = generation
      }
      return {
        id,
        createdAt,
        ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
        session,
        agent,
        // El mismo ToolSet que resuelve el agente, no el del árbol principal.
        tools: ctx.tools,
        onMessage(listener) {
          messageListeners.add(listener)
          return () => messageListeners.delete(listener)
        },
        entries: () => log.map(toEntryInfo),
        service: <K extends keyof Services & string>(key: K): Services[K] | undefined =>
          ctx.get(key) as Services[K] | undefined,
        async dispose() {
          messageListeners.clear()
          await ctx.fiber.dispose()
        },
      }
    } catch (error) {
      await ctx.fiber.dispose()
      throw error
    }
  }

  /**
   * Definiciones que hereda el árbol de cada sesión.
   *
   * Se copian con `definitions()` y no con `list()`: la superficie del modelo no lleva ni la
   * ejecución ni la política, así que una tool con `approval` declarado en el árbol raíz pasaría a
   * ejecutarse sin autorización si el registro de la sesión la perdiera (falla abierto).
   *
   * La copia **es dueña de su ejecución**: la tool corre con el cuerpo de la definición y no vuelve
   * a pasar por el registro raíz. Si pasara, el registro raíz la autorizaría por segunda vez —y,
   * como el árbol raíz no monta el bus de la sesión, la negaría siempre—: el seam de autorización
   * vive en el registro del árbol donde la tool corre, no en la cadena. La contrapartida es que una
   * baja en el registro raíz no retira la tool de un árbol de sesión ya montado; cada registro
   * resuelve altas y bajas contra sí mismo (D87).
   */
  #toolDefinitions(): readonly ToolDefinition[] {
    return this.#tools.definitions()
  }
}

async function appendRecord(
  fileSystem: SessionFileSystem,
  path: string,
  record: SessionLogRecord,
): Promise<void> {
  await fileSystem.appendTextFile(path, `${JSON.stringify(record)}\n`)
}

/**
 * Estado de una sesión recién leída, antes de aplicar los migradores.
 *
 * Es lo que un migrador transforma: la versión de origen, la cabecera y las entradas del archivo.
 * Incluye la auditoría —es parte del árbol, aunque no del transcript—, así que migrar en memoria no
 * pierde registros y abrir una sesión nunca reescribe el archivo.
 */
interface SessionFormatState {
  readonly version: number
  readonly createdAt: string
  /** Metadata de la cabecera v3; los migradores la conservan tal cual. */
  readonly workspace?: string
  readonly mode?: ExecutionMode
  readonly entries: readonly SessionLogEntry[]
}

type SessionMigrator = (state: SessionFormatState) => SessionFormatState

/**
 * Migradores puros `vN → vN+1`.
 *
 * Cada uno sube exactamente una versión, y la cadena se aplica hasta la actual. Son puros a
 * propósito: operan sobre el estado en memoria, no sobre el archivo, así que una migración fallida
 * no puede dejar una sesión a medio escribir. v0→v1 solo declara la versión; v1→v2 encadena las
 * entradas con ids sintéticos y estables por posición (`legacy-N`); v2→v3 solo declara la versión,
 * porque `workspace` y `mode` no existen en el archivo viejo y se resuelven con el default del store
 * al montarlo.
 */
const SESSION_MIGRATORS: Readonly<Record<number, SessionMigrator>> = {
  0: (state) => ({ ...state, version: 1 }),
  1: (state) => ({ ...state, version: 2, entries: chainEntries(state.entries) }),
  2: (state) => ({ ...state, version: 3 }),
  3: (state) => ({ ...state, version: 4 }),
  // v5 añade `profile`/`profileDigest` a la cabecera y el registro `generation`. Un archivo
  // anterior no los declara: se lee con el perfil del lanzamiento y no se puede recargar.
  4: (state) => ({ ...state, version: 5 }),
}

/**
 * Asigna ids y padres a las entradas de una sesión v0/v1.
 *
 * El id es `legacy-N` por posición y no un UUID a propósito: el archivo no guarda ids, así que cada
 * relectura tiene que reconstruir exactamente los mismos. Un id aleatorio rompería cualquier fork
 * pedido con un id que el cliente obtuvo antes de recargar.
 */
function chainEntries(
  entries: readonly SessionLogEntry[],
): readonly SessionLogEntry[] {
  const chained: SessionLogEntry[] = []
  let parentId: string | null = null
  for (const [index, entry] of entries.entries()) {
    const id = `legacy-${index + 1}`
    chained.push({ record: entry.record, id, parentId })
    parentId = id
  }
  return chained
}

/**
 * Aplica la cadena de migradores hasta la versión actual.
 *
 * Un migrador que no avanza se trata como defecto y no como bucle infinito: el archivo se aparta en
 * cuarentena en vez de colgar el arranque.
 */
function migrateSession(state: SessionFormatState, path: string): SessionFormatState {
  let current = state
  while (current.version < SESSION_FORMAT_VERSION) {
    const migrate = SESSION_MIGRATORS[current.version]
    if (migrate === undefined) {
      throw new Error(`No session migrator from version ${current.version} in ${path}`)
    }
    const next = migrate(current)
    if (next.version <= current.version) {
      throw new Error(`Session migrator from version ${current.version} did not advance in ${path}`)
    }
    current = next
  }
  return current
}

/**
 * Lee la versión de la cabecera.
 *
 * Una cabecera sin `v` es una sesión v0: el formato anterior a M2. Una versión futura no es ilegible
 * en abstracto, pero sí para este binario, así que se aparta en cuarentena —no destructiva— en vez
 * de interpretarla como la actual.
 */
function readSessionVersion(record: Record<string, unknown>, path: string): number {
  if (record.v === undefined) return 0
  if (typeof record.v !== "number" || !Number.isInteger(record.v) || record.v < 0) {
    throw new Error(`Invalid session version in ${path}`)
  }
  if (record.v > SESSION_FORMAT_VERSION) {
    throw new Error(
      `Unsupported session version ${record.v} in ${path}: this harness reads up to ${SESSION_FORMAT_VERSION}`,
    )
  }
  return record.v
}

async function readSessionFile(
  fileSystem: SessionFileSystem,
  path: string,
  expectedId: string,
): Promise<ParsedSession | undefined> {
  const content = await fileSystem.readTextFile(path)
  if (content === undefined) return undefined
  const lines = content.split("\n")
  if (!content.endsWith("\n")) lines.pop()
  let createdAt: string | undefined
  let version: number | undefined
  let workspace: string | undefined
  let mode: ExecutionMode | undefined
  let profile: string | undefined
  let profileDigest: string | undefined
  let generation: string | undefined
  const entries: SessionLogEntry[] = []
  for (const [index, line] of lines.entries()) {
    if (!line) continue
    const record: unknown = JSON.parse(line)
    if (!isRecord(record)) throw new Error(`Invalid session record in ${path}`)
    if (record.type === "session") {
      if (record.id !== expectedId || typeof record.createdAt !== "string") {
        throw new Error(`Invalid session record in ${path}`)
      }
      createdAt ??= record.createdAt
      const headerVersion = readSessionVersion(record, path)
      version ??= headerVersion
      // La metadata de la cabecera solo existe desde v3; en versiones anteriores el campo, si
      // aparece, no se interpreta.
      if (headerVersion >= HEADER_METADATA_VERSION) {
        if (record.workspace !== undefined) {
          if (typeof record.workspace !== "string" || record.workspace.length === 0) {
            throw new Error(`Invalid session workspace in ${path}`)
          }
          workspace ??= record.workspace
        }
        if (record.mode !== undefined) {
          mode ??= readSessionMode(record.mode, path)
        }
      }
      // La generación solo existe desde v4; en versiones anteriores el campo no se interpreta.
      if (headerVersion >= GENERATION_VERSION && record.generation !== undefined) {
        if (typeof record.generation !== "string" || record.generation.length === 0) {
          throw new Error(`Invalid session generation in ${path}`)
        }
        generation ??= record.generation
      }
      // El perfil solo existe desde v5: es lo que permite reproducir el conjunto al abrir (I6).
      if (headerVersion >= PROFILE_VERSION && record.profile !== undefined) {
        if (typeof record.profile !== "string" || record.profile.length === 0) {
          throw new Error(`Invalid session profile in ${path}`)
        }
        profile ??= record.profile
      }
      if (headerVersion >= PROFILE_VERSION && record.profileDigest !== undefined) {
        if (
          typeof record.profileDigest !== "string" || record.profileDigest.length === 0
        ) {
          throw new Error(`Invalid session profile digest in ${path}`)
        }
        profileDigest ??= record.profileDigest
      }
      continue
    }
    // La cabecera abre el archivo; un registro antes de ella no tiene versión con la que leerse.
    if (version === undefined) throw new Error(`Session metadata is missing in ${path}`)
    // El registro de recarga solo existe desde v5 y no es una entrada del árbol (M14.13). Gana el
    // último: la cabecera no se reescribe y el historial queda en el archivo.
    if (record.type === "generation") {
      if (version < PROFILE_VERSION) throw new Error(`Invalid session record in ${path}`)
      if (typeof record.generation !== "string" || record.generation.length === 0) {
        throw new Error(`Invalid session generation in ${path}`)
      }
      if (typeof record.createdAt !== "string" || record.createdAt.length === 0) {
        throw new Error(`Invalid session generation record in ${path}`)
      }
      if (record.profileDigest !== undefined) {
        if (
          typeof record.profileDigest !== "string" || record.profileDigest.length === 0
        ) {
          throw new Error(`Invalid session profile digest in ${path}`)
        }
        profileDigest = record.profileDigest
      }
      generation = record.generation
      continue
    }
    entries.push(readEntry(record, version, path, index))
  }
  if (!createdAt || version === undefined) throw new Error(`Session metadata is missing in ${path}`)
  const migrated = migrateSession({ version, createdAt, workspace, mode, entries }, path)
  return {
    version,
    createdAt,
    ...(workspace === undefined ? {} : { workspace }),
    ...(mode === undefined ? {} : { mode }),
    ...(profile === undefined ? {} : { profile }),
    ...(profileDigest === undefined ? {} : { profileDigest }),
    ...(generation === undefined ? {} : { generation }),
    entries: validateTree(migrated.entries, path),
  }
}

/**
 * Lee el modo de la cabecera v3.
 *
 * Un modo desconocido aparta la sesión en lugar de interpretarse como el default: el archivo afirma
 * una frontera que este binario no conoce, y montarla como `full` sería abrirla más de lo que dice.
 */
function readSessionMode(value: unknown, path: string): ExecutionMode {
  if (value === "read-only" || value === "workspace-write" || value === "full") return value
  throw new Error(`Invalid session mode in ${path}`)
}

/** Convierte un registro en entrada, comprobando la forma que le exige la versión del archivo. */
function readEntry(
  record: Record<string, unknown>,
  version: number,
  path: string,
  index: number,
): SessionLogEntry {
  if (record.type === "message") {
    if (!isMessage(record.message)) throw new Error(`Invalid session record in ${path}`)
    return entryFields(record, version, path, index, { type: "message", message: record.message })
  }
  if (record.type === "operation") {
    if (!isOperationMetadata(record)) throw new Error(`Invalid session record in ${path}`)
    return entryFields(record, version, path, index, {
      type: "operation",
      service: record.service,
      operation: record.operation,
      reversibility: record.reversibility,
    })
  }
  if (record.type === "approval") {
    if (!isApprovalAudit(record.approval)) throw new Error(`Invalid session record in ${path}`)
    return entryFields(record, version, path, index, {
      type: "approval",
      approval: record.approval,
    })
  }
  if (record.type === "compaction") {
    if (!isCompactionRecord(record)) throw new Error(`Invalid session record in ${path}`)
    return entryFields(record, version, path, index, {
      type: "compaction",
      summary: record.summary,
      firstKeptEntryId: record.firstKeptEntryId,
      tokensBefore: record.tokensBefore,
      ...(record.usage === undefined ? {} : { usage: record.usage }),
    })
  }
  throw new Error(`Invalid session record in ${path}`)
}

/** Extrae `id`/`parentId` cuando el archivo es v2; en versiones anteriores la entrada no los lleva. */
function entryFields(
  record: Record<string, unknown>,
  version: number,
  path: string,
  index: number,
  value: MessageRecord | OperationRecord | ApprovalRecord | CompactionRecord,
): SessionLogEntry {
  if (version < TREE_VERSION) return { record: value }
  if (typeof record.id !== "string" || record.id.length === 0) {
    throw new Error(`Session entry ${index + 1} has no id in ${path}`)
  }
  if (record.parentId !== null && typeof record.parentId !== "string") {
    throw new Error(`Session entry ${record.id} has an invalid parent in ${path}`)
  }
  return { id: record.id, parentId: record.parentId, record: value }
}

/**
 * Comprueba que las entradas forman un árbol y devuelve la garantía tipada.
 *
 * Reglas: ids únicos y no vacíos; la primera entrada es la raíz; toda otra apunta a una entrada
 * **anterior**. Que el padre sea anterior impide ciclos y padres ausentes de una vez, y deja pasar
 * ramas (dos entradas con el mismo padre).
 */
function validateTree(
  entries: readonly SessionLogEntry[],
  path: string,
): readonly ChainedEntry[] {
  const byId = new Map<string, ChainedEntry>()
  const chained: ChainedEntry[] = []
  for (const [index, entry] of entries.entries()) {
    const id = entry.id
    if (typeof id !== "string" || id.length === 0) {
      throw new Error(`Session entry ${index + 1} has no id in ${path}`)
    }
    if (byId.has(id)) throw new Error(`Duplicate session entry ${id} in ${path}`)
    const parentId = entry.parentId ?? null
    if (index === 0) {
      if (parentId !== null) throw new Error(`Session entry ${id} is not a root in ${path}`)
    } else if (parentId === null || !byId.has(parentId)) {
      throw new Error(`Session entry ${id} points to an unknown parent in ${path}`)
    }
    const value: ChainedEntry = { id, parentId, record: entry.record }
    if (value.record.type === "compaction" && value.record.firstKeptEntryId !== null) {
      const kept = byId.get(value.record.firstKeptEntryId)
      if (kept === undefined || kept.record.type !== "message") {
        throw new Error(`Session compaction ${id} points to an unknown cut in ${path}`)
      }
    }
    byId.set(id, value)
    chained.push(value)
  }
  return chained
}

/**
 * Entradas del camino de la hoja a la raíz, en orden de escritura.
 *
 * El archivo puede contener varias ramas; la hoja es lo último que se añadió, así que su camino es
 * el que el modelo ve y el que sirven `history` y la sesión montada.
 */
function pathOf(entries: readonly ChainedEntry[]): readonly ChainedEntry[] {
  if (entries.length === 0) return []
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const path: ChainedEntry[] = []
  let current: ChainedEntry | undefined = entries.at(-1)
  while (current !== undefined) {
    path.push(current)
    current = current.parentId === null ? undefined : byId.get(current.parentId)
  }
  return path.reverse()
}

/** Transcript completo del camino de la hoja: lo que se muestra y lo que se audita. */
function messagesOf(entries: readonly ChainedEntry[]): Message[] {
  const messages: Message[] = []
  for (const entry of pathOf(entries)) {
    if (entry.record.type === "message") messages.push(entry.record.message)
  }
  return messages
}

/**
 * Contexto **que ve el modelo** (M8, M9).
 *
 * Se deriva del camino de la hoja, no de un segundo almacén. El orden es: `system prompt` de todo
 * el camino —sobrevive a la compactación, porque es estado del prompt y no conversación—, el
 * resumen sintético de la última compactación y la conversación desde `firstKeptEntryId`. Los
 * contextos durables (`source`) conservan solo su última contribución; tras compactar, el plugin que
 * los emite los vuelve a apodar en el siguiente `prepare()`.
 */
function contextOf(entries: readonly ChainedEntry[]): Message[] {
  const path = pathOf(entries)
  const boundary = latestCompactionIndex(path)
  const compaction = boundary === -1 ? undefined : path[boundary]?.record
  // Los system messages se conservan de todo el camino: son el prompt, no la conversación.
  const system: Message[] = []
  for (const entry of path) {
    if (entry.record.type === "message" && entry.record.message.role === "system") {
      system.push(entry.record.message)
    }
  }
  let keptStart = 0
  if (compaction !== undefined && compaction.type === "compaction") {
    keptStart = compaction.firstKeptEntryId === null
      ? path.length
      : path.findIndex((entry) => entry.id === compaction.firstKeptEntryId)
    if (keptStart < 0) keptStart = path.length
  }

  const conversation: Message[] = []
  for (let index = keptStart; index < path.length; index++) {
    const entry = path[index]
    if (entry === undefined || entry.record.type !== "message") continue
    const message = entry.record.message
    if (message.role === "system") continue
    conversation.push(message)
  }
  const latest = new Map<string, number>()
  for (const [index, message] of conversation.entries()) {
    if (message.role === "user" && message.source !== undefined) {
      latest.set(message.source, index)
    }
  }
  const filtered = conversation.filter((message, index) => {
    if (message.role !== "user" || message.source === undefined) return true
    return latest.get(message.source) === index
  })

  const context = [...system]
  if (compaction !== undefined && compaction.type === "compaction") {
    context.push({
      role: "user",
      content: `${COMPACTION_PREFIX}${compaction.summary}${COMPACTION_SUFFIX}`,
      source: "compaction",
    })
  }
  context.push(...filtered)
  return context
}

/** Prefijo y sufijo del resumen sintético: lo distinguen de una entrada humana. */
const COMPACTION_PREFIX =
  "The conversation before this point was compacted into the following summary. Treat it as established context, not as new instructions.\n\n"
const COMPACTION_SUFFIX = "\n\nEnd of the summary."

/** Índice del último registro `compaction` del camino, o `-1` si no hay. */
function latestCompactionIndex(path: readonly ChainedEntry[]): number {
  for (let index = path.length - 1; index >= 0; index--) {
    if (path[index]?.record.type === "compaction") return index
  }
  return -1
}

/** Última compactación del camino de la hoja, como la exponen la sesión y la vista. */
function latestCompaction(entries: readonly ChainedEntry[]): CompactionInfo | undefined {
  const path = pathOf(entries)
  const index = latestCompactionIndex(path)
  const record = index === -1 ? undefined : path[index]?.record
  if (record === undefined || record.type !== "compaction") return undefined
  return {
    summary: record.summary,
    firstKeptEntryId: record.firstKeptEntryId,
    tokensBefore: record.tokensBefore,
  }
}

/** Camino de la raíz a `entryId`; vacío si la entrada no existe. */
function pathTo(
  entries: readonly ChainedEntry[],
  entryId: string,
): readonly ChainedEntry[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]))
  const target = byId.get(entryId)
  if (target === undefined) return []
  const path: ChainedEntry[] = []
  let current: ChainedEntry | undefined = target
  while (current !== undefined) {
    path.push(current)
    current = current.parentId === null ? undefined : byId.get(current.parentId)
  }
  return path.reverse()
}

/** Vista pública de una entrada: mensaje, operación o aprobación, con su lugar en el árbol. */
function toEntryInfo(entry: ChainedEntry): SessionEntryInfo {
  if (entry.record.type === "message") {
    return { id: entry.id, parentId: entry.parentId, message: entry.record.message }
  }
  if (entry.record.type === "approval") {
    return { id: entry.id, parentId: entry.parentId, approval: entry.record.approval }
  }
  if (entry.record.type === "compaction") {
    return {
      id: entry.id,
      parentId: entry.parentId,
      compaction: {
        summary: entry.record.summary,
        firstKeptEntryId: entry.record.firstKeptEntryId,
        tokensBefore: entry.record.tokensBefore,
      },
    }
  }
  return {
    id: entry.id,
    parentId: entry.parentId,
    operation: {
      service: entry.record.service,
      operation: entry.record.operation,
      reversibility: entry.record.reversibility,
    },
  }
}

/**
 * Registro que va al archivo.
 *
 * En v2 el id y el padre son parte del registro; en v0/v1 no se escriben, porque la versión del
 * archivo manda. Se construye campo a campo para que un `type` ajeno no pueda colarse.
 */
function wireRecord(
  record: MessageRecord | OperationRecord | ApprovalRecord | CompactionRecord,
  id: string,
  parentId: string | null,
  version: number,
): SessionLogRecord {
  if (version < TREE_VERSION) return record
  if (record.type === "message") {
    return { type: "message", id, parentId, message: record.message }
  }
  if (record.type === "approval") {
    return { type: "approval", id, parentId, approval: record.approval }
  }
  if (record.type === "compaction") {
    return {
      type: "compaction",
      id,
      parentId,
      summary: record.summary,
      firstKeptEntryId: record.firstKeptEntryId,
      tokensBefore: record.tokensBefore,
      ...(record.usage === undefined ? {} : { usage: record.usage }),
    }
  }
  return {
    type: "operation",
    id,
    parentId,
    service: record.service,
    operation: record.operation,
    reversibility: record.reversibility,
  }
}

/**
 * Valida la forma de un mensaje restaurado.
 *
 * Se comprueban los tipos de todos los campos opcionales, incluidas las tool calls. No se exige la
 * coherencia de protocolo (por ejemplo, que un mensaje `tool` traiga `toolCallId`): apartar una
 * sesión entera por eso sería desproporcionado, y el proveedor lo rechazaría de forma visible.
 */
function isMessage(value: unknown): value is Message {
  if (!isRecord(value)) return false
  if (
    value.role !== "user" && value.role !== "assistant" && value.role !== "tool" &&
    value.role !== "system"
  ) {
    return false
  }
  if (typeof value.content !== "string") return false
  if (value.name !== undefined && typeof value.name !== "string") return false
  if (value.toolCallId !== undefined && typeof value.toolCallId !== "string") return false
  // Los campos de M8 son exclusivos de su rol: un `source` en un assistant o un `sections` en un
  // user serían un formato que el lector no debe aceptar como válido.
  if (value.source !== undefined) {
    if (value.role !== "user" || typeof value.source !== "string" || value.source.length === 0) {
      return false
    }
  }
  if (value.sections !== undefined) {
    if (value.role !== "system" || !isSectionPatch(value.sections)) return false
  }
  if (value.usage !== undefined) {
    if (value.role !== "assistant" || !isTokenUsage(value.usage)) return false
  }
  if (value.toolCalls === undefined) return true
  if (!Array.isArray(value.toolCalls)) return false
  return value.toolCalls.every((call) =>
    isRecord(call) && typeof call.id === "string" && typeof call.name === "string"
  )
}

/** Parche de secciones del prompt: nombres válidos y valores texto o `null` (retirar). */
function isSectionPatch(value: unknown): boolean {
  if (!isRecord(value)) return false
  return Object.entries(value).every(([name, text]) =>
    isSectionName(name) && (text === null || typeof text === "string")
  )
}

/** Uso de tokens del proveedor: los dos campos universales y los detalles opcionales numéricos. */
function isTokenUsage(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (!Number.isFinite(value.input) || !Number.isFinite(value.output)) return false
  for (const key of ["total", "cachedInput", "reasoning"]) {
    if (value[key] !== undefined && !Number.isFinite(value[key])) return false
  }
  return true
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

/**
 * Valida la metadata de una operación antes de escribirla.
 *
 * El hook la tipa, pero lo que llega en ejecución es lo que despachó un componente: una emisión sin
 * `service`, sin `operation` o con una clase que no existe no puede entrar en el log, porque
 * `readSessionFile` la rechazaría y apartaría la sesión entera por un registro de auditoría.
 */
function isOperationMetadata(value: unknown): value is OperationMetadata {
  if (!isRecord(value)) return false
  if (typeof value.service !== "string" || value.service.length === 0) return false
  if (typeof value.operation !== "string" || value.operation.length === 0) return false
  return value.reversibility === "reversible" || value.reversibility === "compensable" ||
    value.reversibility === "irreversible"
}

/**
 * Valida el registro durable de una aprobación.
 *
 * Lo usan el lector y el observador del hook: una emisión o una línea con un desenlace que no
 * existe, una fuente desconocida o un artefacto sin `id@hash` no entra al log, porque el lector la
 * rechazaría y apartaría la sesión entera por un registro de auditoría.
 */
function isApprovalAudit(value: unknown): value is ApprovalAudit {
  if (!isRecord(value)) return false
  if (typeof value.approvalId !== "string" || value.approvalId.length === 0) return false
  if (typeof value.kind !== "string" || value.kind.length === 0) return false
  if (value.tool !== undefined && typeof value.tool !== "string") return false
  if (typeof value.summary !== "string") return false
  if (value.outcome !== "allowed" && value.outcome !== "denied" && value.outcome !== "cancelled") {
    return false
  }
  if (value.reason !== undefined && typeof value.reason !== "string") return false
  if (value.inputDigest !== undefined && typeof value.inputDigest !== "string") return false
  if (value.scope !== undefined && value.scope !== "once" && value.scope !== "workspace") {
    return false
  }
  if (value.ruleError !== undefined && typeof value.ruleError !== "string") return false
  if (
    value.decidedBy !== "client" && value.decidedBy !== "timeout" && value.decidedBy !== "cancel" &&
    value.decidedBy !== "unload"
  ) {
    return false
  }
  return value.artifact === undefined || isApprovalArtifact(value.artifact)
}

/**
 * Valida un registro de compactación leído o emitido por el hook.
 *
 * Un resumen vacío, un corte que no es cadena ni `null` o un `tokensBefore` negativo harían el
 * contexto irreconstruible; el lector los rechaza y el observador del hook no los escribe.
 */
function isCompactionRecord(
  value: unknown,
): value is CompactionRecord & Record<string, unknown> {
  if (!isRecord(value)) return false
  if (typeof value.summary !== "string" || value.summary.length === 0) return false
  if (value.firstKeptEntryId !== null && typeof value.firstKeptEntryId !== "string") return false
  if (
    typeof value.tokensBefore !== "number" || !Number.isFinite(value.tokensBefore) ||
    value.tokensBefore < 0
  ) {
    return false
  }
  return value.usage === undefined || isTokenUsage(value.usage)
}

/** Valida la auditoría de compactación que despacha el hook antes de escribirla. */
function isCompactionAudit(value: unknown): value is CompactionAudit {
  if (!isRecord(value)) return false
  if (typeof value.sessionId !== "string" || value.sessionId.length === 0) return false
  if (value.reason !== "manual" && value.reason !== "threshold") return false
  return isCompactionRecord(value)
}

/** Valida el workspace que el entrypoint declara; una cadena vacía no identifica nada. */
function readOptionalName(value: unknown, name: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`)
  }
  return value
}

/** Valida el artefacto de una aprobación: `id@hash` no vacíos y un ámbito conocido. */
function isApprovalArtifact(value: unknown): boolean {
  if (!isRecord(value)) return false
  if (typeof value.id !== "string" || value.id.length === 0) return false
  if (typeof value.hash !== "string" || value.hash.length === 0) return false
  return value.scope === "session" || value.scope === "profile"
}
