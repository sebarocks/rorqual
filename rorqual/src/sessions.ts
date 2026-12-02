import { type Component, Context, type Services } from "@stroma/core"
import { EXECUTION_MODES } from "./contracts.ts"
import type {
  Agent,
  ApprovalAudit,
  ApprovalRuleStore,
  CompactionAudit,
  CompactionInfo,
  ContainmentService,
  ExecutionMode,
  ExecutionModesReport,
  ExtensionDeployInfo,
  ExtensionDeployment,
  ExtensionMount,
  HarnessEvents,
  LlmReplay,
  LlmTurn,
  ManagedSession,
  Message,
  ModelRef,
  ModelService,
  OperationMetadata,
  QuarantinedSession,
  Reversibility,
  SandboxBackend,
  Session,
  SessionCreateOptions,
  SessionEntryInfo,
  SessionInfo,
  SessionLease,
  SessionMcpServer,
  SessionOpenOptions,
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
import type { Closure } from "./capabilities/closure.ts"
import {
  containmentReport,
  readExecutionMode,
  resolveContainment,
} from "./capabilities/containment.ts"
import { HarnessError } from "./errors.ts"
import { assertModelRef, boundLlm, isModelRef, missingModelLlm } from "./models.ts"
import { isSectionName, renderPrompt, replayPrompt } from "./prompt.ts"
import { sessionUsage } from "./tokens.ts"
import { llmProvider, toolsProvider } from "./providers.ts"

export interface SessionStoreOptions {
  readonly directory?: string
  readonly createId?: () => string
  /**
   * Modelo con el que nacen las sesiones que crea este store (D275).
   *
   * Es la ref que la sesión monta: el store resuelve su `llm` contra `models` y lo ata a la ref.
   * `create({ model })` lo sobrescribe. Sin default —ni en el alta ni en el store— la sesión abre
   * igual y el primer mensaje falla diciendo qué configurar, como antes del kernel.
   */
  readonly model?: ModelRef
  /**
   * Dialecto exigido a las sesiones que crea este store (M1a).
   *
   * Es la elección explícita de `--dialect`: manda sobre el que declara la ruta y el resolutor falla
   * con `dialect_unsupported` si no existe. No se persiste en la cabecera en esta versión: reabrir
   * sin el flag vuelve a la selección automática del plugin.
   */
  readonly dialect?: string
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
   * Perfil de despliegue cuyos artefactos se montan en cada sesión (S1, M14.3, M16).
   *
   * El entrypoint pasa el nombre ya validado por su lector; el store no lee el perfil ni conoce el
   * home, solo lo lleva al `SessionConfig` para que el host de extensiones resuelva el índice de
   * perfil y lo instancie en el árbol de cada sesión. Sin perfil, la sesión monta el árbol base.
   *
   * Desde v6 el perfil es **metadata informativa** en la cabecera: lo que manda es el que selecciona
   * el lanzamiento (D158). El nombre grabado solo sirve para reportar con cuál nació.
   */
  readonly profile?: string
  /**
   * Plan del perfil resuelto por el lanzador (A2.2).
   *
   * Viaja al `SessionConfig` para que el host de extensiones monte el cierre aprobado y no vuelva a
   * leer el índice. Ausente sin perfil o sin store.
   */
  readonly plan?: Closure
  /**
   * Claves de base de cada ámbito del plan, para que el despliegue resuelva el plan siguiente
   * (A2.2). Las publica el lanzador; el store solo las transporta.
   */
  readonly planAvailable?: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
  /**
   * Backend que declara qué modos de contención aplica y envuelve sus procesos (M3, Fase 16).
   * Opcional: sin él, solo `full`/`none`.
   *
   * El backend no ejecuta: el store publica su `confine` en el servicio de la sesión y el `shell`
   * envuelve el `argv` ya autorizado; el filesystem acotado lo aporta el entrypoint. Un backend que
   * declara `full`/`partial` y no sabe envolver no cuenta como backend y el alta falla cerrada.
   */
  readonly containment?: SandboxBackend
  /**
   * Lo que una sesión **es**: los componentes que se montan en su árbol.
   *
   * Debe publicar `agent`. Por defecto, `[agentComponent()]`. Es el punto de extensión de las
   * capacidades por sesión (`fs`, `approval`, …) sin tocar este módulo.
   */
  readonly composition?: Component | readonly Component[]
  /**
   * Modo de autorización con el que nacen las sesiones (`ask` o `auto`), cuando la composición monta
   * `approval` (D309).
   *
   * Es un dato de lanzamiento, como el modo de ejecución: la composición decide quién autoriza. Se
   * publica en la vista de una sesión **cerrada**, donde no hay servicio vivo que leer; una sesión
   * montada informa su estado real —`update({ auto })` puede haberlo cambiado—. Omitido, la vista
   * no publica el campo.
   */
  readonly approvalMode?: "ask" | "auto"
}

/** Configuración que recibe cada componente de la composición de sesión. */
export interface SessionConfig {
  readonly id: string
  readonly createdAt: string
  /**
   * Modelo al que está atado el `llm` de esta sesión (D275).
   *
   * La composición no elige modelo: lo elige el despliegue o la sesión. El campo es la ref ya
   * resuelta, para que una capacidad pueda reportarla sin resolver nada.
   */
  readonly model?: ModelRef
  /** Modo y grado de contención de esta sesión (M3); el store ya lo validó. */
  readonly containment: ContainmentService
  /** Workspace de la cabecera (v3); `undefined` si la sesión no lo declara. */
  readonly workspace?: string
  /**
   * Perfil cuyos artefactos monta esta sesión: el que selecciona el lanzamiento (D158).
   *
   * Ausente sin `--profile`: la sesión abre con la composición por defecto y la cabecera sigue
   * diciendo con qué perfil nació.
   */
  readonly profile?: string
  /** Plan del perfil resuelto por el lanzador (A2.2); ausente sin perfil. */
  readonly plan?: Closure
  /** Claves de base de cada ámbito, para que el despliegue resuelva el plan siguiente (A2.2). */
  readonly planAvailable?: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
  /**
   * Servidores MCP de la sesión (M23).
   *
   * Los pone el store desde el alta o la apertura, y solo los consume una composición que monte la
   * capacidad MCP por sesión. No se persisten: son credenciales y cambian por arranque.
   */
  readonly mcpServers?: readonly SessionMcpServer[]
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
 * - **v4** y **v5** están **retiradas** (M16, D162): añadían `generation`, `profileDigest` y el
 *   registro `generation`, que la Fase 14 elimina. Un archivo v4 o v5 no se abre.
 * - **v6** deja `profile` en la cabecera como **metadata informativa** y elimina la generación, el
 *   snapshot y la declaración archivada (D158). Qué perfil se monta lo decide el lanzamiento y el
 *   conjunto vigente del perfil es la verdad.
 * - **v7** añade `model` y `catalog` a la cabecera (D276, M2): la ref con la que corrió la sesión y
 *   el hash del snapshot de catálogo. Reabrir conserva el modelo; los registros no cambian.
 *
 * Un archivo **conserva la versión con la que nació**: abrirlo no lo reescribe, y los registros que
 * se le añaden son válidos para esa versión. Una sesión v0/v1 sigue escribiendo registros sin ids;
 * al bifurcarla nace una versión actual con el árbol reconstruido. Abrir un archivo v2 o v3 no
 * reescribe nada y sus registros nuevos siguen siendo de esa versión; el modo, el workspace y el
 * perfil que no declaran se resuelven con el default del store y con el estado «sin agrupar».
 */
export const SESSION_FORMAT_VERSION = 7

/** Primera versión con árbol: a partir de aquí cada registro lleva `id`/`parentId`. */
const TREE_VERSION = 2

/** Primera versión con metadata en la cabecera: `workspace` y `mode`. */
const HEADER_METADATA_VERSION = 3

/** Primera versión con `model` y `catalog` en la cabecera (D276, M2). */
const HEADER_MODEL_VERSION = 7

/**
 * Versiones retiradas sin compatibilidad (D162).
 *
 * v4 introdujo `generation` y v5 el perfil grabado, el digest y el registro `generation`. La Fase 14
 * los elimina, y un archivo que afirme esas versiones no se interpreta: se rechaza con un error
 * explícito. No hay migración ni cuarentena especial; el lector aplica el mismo camino que a
 * cualquier archivo ilegible.
 */
const RETIRED_VERSIONS: readonly number[] = [4, 5]

interface SessionRecord {
  readonly type: "session"
  readonly v: number
  readonly id: string
  readonly createdAt: string
  /** Presentes desde v3. `workspace` falta cuando el store no lo declara. */
  readonly workspace?: string
  readonly mode?: ExecutionMode
  /**
   * Presente desde v6: perfil con el que nació la sesión (D158).
   *
   * Es informativo: no impone qué perfil se monta al abrir. En v4/v5 el campo existía con otra
   * semántica (mandaba sobre el lanzamiento); esas versiones ya no se abren.
   */
  readonly profile?: string
  /** Presentes desde v7: modelo de la sesión y hash del catálogo (D276, M2). */
  readonly model?: ModelRef
  readonly catalog?: string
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

/**
 * Despliegue de una extensión de perfil (M16.2).
 *
 * No es transcript: el lector lo acepta y lo salta, así que la sesión se relee con los mismos
 * mensajes. El despliegue ocurre fuera de la sesión —en el perfil—, y esto es su rastro de
 * auditoría. `deployment.id` es la extensión, no la entrada: el sobre anidado evita que el
 * identificador de la extensión choque con el `id` del árbol (v2), igual que `approval` con su
 * auditoría.
 */
interface ExtensionDeployRecord {
  readonly type: "extension.deploy"
  /** Presentes desde v2; en versiones anteriores el registro no tiene identidad propia. */
  readonly id?: string
  readonly parentId?: string | null
  readonly deployment: ExtensionDeployInfo
}

/** Nodo del plan que la sesión registra al abrirse (A2.3, D225). */
interface PlanNodeRecord {
  readonly id: string
  readonly hash?: string
  readonly mount: "session" | "profile" | "mode"
  readonly format?: string
  readonly link: "inline" | "resolved"
  readonly provides: readonly string[]
  readonly consumes: readonly string[]
  readonly disabled: boolean
}

/**
 * Plan con el que se abrió la sesión (A2.3, D225).
 *
 * No es transcript: el lector lo acepta y `entries()` lo salta, así que los mensajes se releen
 * igual. Es auditoría —la huella y los nodos que el proceso montó— y la raíz que una sesión viva
 * aporta a la recolección. No sube la versión del formato: un binario anterior lo pone en
 * cuarentena, no lo pierde.
 */
interface PlanRecord {
  readonly type: "plan"
  readonly id?: string
  readonly parentId?: string | null
  readonly fingerprint: string
  readonly nodes: readonly PlanNodeRecord[]
  readonly at: string
}

/** Todo lo que puede aparecer en el `.jsonl` de una sesión. */
type SessionLogRecord =
  | SessionRecord
  | MessageRecord
  | OperationRecord
  | ApprovalRecord
  | CompactionRecord
  | ExtensionDeployRecord
  | PlanRecord

/** Registros que ocupan un lugar en el árbol de la sesión. */
type LogEntryRecord =
  | MessageRecord
  | OperationRecord
  | ApprovalRecord
  | CompactionRecord
  | ExtensionDeployRecord
  | PlanRecord

/**
 * Registro leído y su lugar en el árbol.
 *
 * Antes de migrar, `id`/`parentId` pueden faltar: así se leen v0 y v1. Después de la cadena de
 * migradores toda entrada tiene ambos, y `ChainedEntry` es esa garantía.
 */
interface SessionLogEntry {
  readonly id?: string
  readonly parentId?: string | null
  readonly record: LogEntryRecord
}

/** Entrada ya migrada: pertenece al árbol y su `parentId` apunta a una entrada anterior. */
interface ChainedEntry {
  readonly id: string
  readonly parentId: string | null
  readonly record: LogEntryRecord
}

/** Lo que `readSessionFile` devuelve: versión de archivo, cabecera y árbol migrado. */
interface ParsedSession {
  readonly version: number
  readonly createdAt: string
  /** Workspace de la cabecera v3; `undefined` en versiones anteriores o si no se declaró. */
  readonly workspace?: string
  /** Modo registrado en la cabecera v3; `undefined` en versiones anteriores. */
  readonly mode?: ExecutionMode
  /** Perfil grabado en la cabecera v6 como metadata informativa; ausente sin perfil. */
  readonly profile?: string
  /** Modelo grabado en la cabecera v7; ausente en versiones anteriores o sin selección. */
  readonly model?: ModelRef
  /** Hash del catálogo grabado en la cabecera v7. */
  readonly catalog?: string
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
  const defaultModel = options.model === undefined ? undefined : assertModelRef(options.model)
  const dialect = readOptionalName(options.dialect, "dialect")
  const plan = options.plan
  const planAvailable = options.planAvailable
  const approvalMode = readApprovalMode(options.approvalMode)
  const defaultContainment = resolveContainment(options.mode ?? "full", sandbox)
  // D88: la composición falla donde se declara, no en la primera ejecución.
  if (defaultContainment === undefined) {
    throw new HarnessError(
      "not_implemented",
      `Execution mode "${options.mode ?? "full"}" is not available: no sandbox backend applies it`,
    )
  }

  return {
    inject: ["models", "tools", "events"],
    provide: ["sessionStore", "sessionRuns"],
    apply: async function* (ctx) {
      const store = new SessionStoreRuntime(
        directory,
        ctx.models,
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
        defaultModel,
        dialect,
        plan,
        planAvailable,
        approvalMode,
      )
      await store.restore()
      // `run.settled` es el primer momento en que la sesión vuelve a estar `idle`: ahí se aplica la
      // recarga que un despliegue en el perfil propio dejó pendiente (M16.4).
      yield ctx.events.subscribe((event) => {
        if (event.type !== "run.settled") return
        void store.reloadIfDeployed(event.sessionId)
      })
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
  /** Perfil grabado en la cabecera v6 como metadata informativa; ausente sin perfil. */
  profile?: string
  /**
   * Modelo con el que corre esta sesión (D275).
   *
   * El alta lo fija desde `create({ model })` o el default del store y lo escribe en la cabecera
   * v7; abrir una sesión recuperada usa la ref grabada, no el default vigente (D276).
   */
  model?: ModelRef
  /** Hash del snapshot de catálogo grabado en la cabecera v7 (M2). */
  catalog?: string
  /**
   * Servidores MCP de esta sesión, en memoria y nunca en el archivo (M23, D188).
   *
   * Se fijan en el alta y se refrescan en cada apertura que los declare: una sesión reabierta no
   * recuerda los de la vez anterior, porque son credenciales y cambian por arranque.
   */
  mcpServers?: readonly SessionMcpServer[]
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
  readonly #models: ModelService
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
  /**
   * Perfil cuyos artefactos montan las sesiones de este store (S1, M14.3, D158).
   *
   * Es el perfil que selecciona el lanzamiento: manda sobre el nombre grabado en la cabecera.
   */
  readonly #profile: string | undefined
  /** Modelo por defecto de las sesiones que crea este store (D275). */
  readonly #defaultModel: ModelRef | undefined
  /** Dialecto exigido por la línea de comandos; `undefined` deja decidir a la ruta (M1a). */
  readonly #dialect: string | undefined
  readonly #plan: Closure | undefined
  readonly #planAvailable: Readonly<Partial<Record<ExtensionMount, readonly string[]>>> | undefined
  /**
   * Modo de autorización con el que nacen las sesiones, para la vista de una sesión cerrada (D309).
   *
   * La sesión montada informa su estado vivo; este dato es el de lanzamiento.
   */
  readonly #approvalMode: "ask" | "auto" | undefined
  readonly #sessions = new Map<string, SessionEntry>()
  readonly #quarantined = new Map<string, QuarantinedSession>()
  /**
   * Sesiones que desplegaron en su propio perfil y esperan recarga (M16.4).
   *
   * El árbol que corre la tool no puede recargarse a sí mismo: la sesión está `running` mientras
   * dura el turno, y `reload` exige `idle`. La recarga se difiere al cierre del run.
   */
  readonly #pendingReload = new Set<string>()
  #disposed = false

  constructor(
    directory: string,
    models: ModelService,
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
    defaultModel: ModelRef | undefined,
    dialect: string | undefined,
    plan: Closure | undefined,
    planAvailable: Readonly<Partial<Record<ExtensionMount, readonly string[]>>> | undefined,
    approvalMode: "ask" | "auto" | undefined,
  ) {
    const normalized = directory.replace(/\/{2,}/g, "/").replace(/\/+$/, "")
    this.#directory = normalized || (directory.startsWith("/") ? "/" : ".")
    this.#models = models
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
    this.#defaultModel = defaultModel
    this.#dialect = dialect
    this.#plan = plan
    this.#planAvailable = planAvailable
    this.#approvalMode = approvalMode
  }

  /**
   * Recarga la sesión si un despliegue de su propio perfil lo dejó pendiente (M16.4).
   *
   * Es best-effort y de un solo uso: sin despliegue pendiente no hace nada, y un fallo de recarga
   * deja la sesión viva con la extensión en `failed` en el próximo montaje (plan §3.3, paso 6).
   */
  async reloadIfDeployed(id: string): Promise<void> {
    if (!this.#pendingReload.delete(id)) return
    if (this.#disposed) return
    try {
      await this.reload(id)
    } catch {
      // La instalación del perfil ya está comprometida: un fallo de montaje no la revierte.
    }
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
      model?: ModelRef
      catalog?: string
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
        ...(record.model === undefined ? {} : { model: record.model }),
        ...(record.catalog === undefined ? {} : { catalog: record.catalog }),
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
    // La ref del alta manda sobre el default del store (D275) y se graba en la cabecera v7 para que
    // reabrir conserve el modelo (D276). El hash del catálogo de esa ruta acompaña a la ref.
    const model = this.#modelFor(options.model)
    const catalog = this.#catalogFor(model)
    const entry: SessionEntry = {
      id,
      createdAt,
      version: SESSION_FORMAT_VERSION,
      ...(workspace === undefined ? {} : { workspace }),
      mode: containment.mode,
      // El perfil grabado en v6 es metadata informativa (D158): dice con qué perfil nació la
      // sesión, pero el montaje lo decide el lanzamiento.
      ...(this.#profile === undefined ? {} : { profile: this.#profile }),
      ...(model === undefined ? {} : { model }),
      ...(catalog === undefined ? {} : { catalog }),
      ...(options.mcpServers === undefined ? {} : { mcpServers: options.mcpServers }),
      log: [],
      status: "idle",
      leases: 0,
      readers: 0,
    }
    let managed: ManagedSession | undefined
    try {
      // La cabecera va primero: el plan que la sesión anexa al montarse tiene que quedar detrás de
      // ella en el archivo. Si el montaje falla, el archivo se retira.
      await appendRecord(this.#fileSystem, this.#path(id), {
        type: "session",
        v: SESSION_FORMAT_VERSION,
        id,
        createdAt,
        ...(workspace === undefined ? {} : { workspace }),
        mode: containment.mode,
        ...(entry.profile === undefined ? {} : { profile: entry.profile }),
        ...(entry.model === undefined ? {} : { model: entry.model }),
        ...(entry.catalog === undefined ? {} : { catalog: entry.catalog }),
      })
      managed = await this.#build(entry, containment)
    } catch (error) {
      if (managed !== undefined) await managed.dispose().catch(() => undefined)
      await this.#fileSystem.remove(this.#path(id)).catch(() => undefined)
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
  async open(id: string, options: SessionOpenOptions = {}): Promise<ManagedSession | undefined> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) return undefined
    // Los servidores MCP son de la apertura, no del archivo: se refrescan antes de montar y no
    // tocan una sesión ya montada, que conserva los que tenía (M23, D188).
    if (entry.managed === undefined && options.mcpServers !== undefined) {
      entry.mcpServers = options.mcpServers
    }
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
   * Recarga explícita de una sesión contra el perfil vigente (M14.13, M16).
   *
   * Desmonta el árbol y lo vuelve a montar leyendo de nuevo el índice del perfil; el transcript no se
   * toca. Solo procede en una sesión sin ejecución en curso (Q7) y con un perfil seleccionado en el
   * lanzamiento: sin generación que comparar (D158), recargar es volver a montar el conjunto
   * vigente, y el nombre grabado en la cabecera es solo metadata. La recarga no desaloja ni propaga
   * a otras sesiones (I8).
   */
  async reload(id: string): Promise<ManagedSession> {
    this.#assertLive()
    const entry = this.#sessions.get(id)
    if (!entry) throw new HarnessError("not_found", `Unknown session: ${id}`)
    if (entry.profile === undefined) {
      throw new HarnessError("invalid_input", `Session ${id} has no profile to reload`)
    }
    if (entry.opening !== undefined) {
      throw new HarnessError("conflict", `Session is opening: ${id}`)
    }
    if (entry.status !== "idle") {
      throw new HarnessError("conflict", `Session is ${entry.status}: ${id}`)
    }
    if (this.#profile === undefined) {
      throw new HarnessError(
        "invalid_input",
        `Reloading session ${id} requires a launch with --profile`,
      )
    }
    entry.status = "running"
    const reloading = (async (): Promise<ManagedSession> => {
      const parsed = await readSessionFile(this.#fileSystem, this.#path(id), id)
      if (parsed === undefined) throw new HarnessError("not_found", `Unknown session: ${id}`)
      if (entry.managed) {
        const current = entry.managed
        entry.managed = undefined
        await current.dispose()
      }
      // El archivo es la fuente de verdad del transcript: se relee para no reconstruir el árbol
      // desde una copia en memoria que puede haber quedado libre al abrir.
      entry.log = parsed.entries
      const managed = await this.#build(entry, this.#containmentFor(entry), false)
      entry.managed = managed
      entry.log = undefined
      this.#events.publish({ type: "session.reloaded", sessionId: id })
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
    const managed = await this.#build(entry, this.#containmentFor(entry))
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
      .map(({ id, createdAt, workspace, profile, model, catalog }) => ({
        id,
        createdAt,
        ...(workspace === undefined ? {} : { workspace }),
        ...(profile === undefined ? {} : { profile }),
        ...(model === undefined ? {} : { model }),
        ...(catalog === undefined ? {} : { catalog }),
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
  /**
   * Modos que este despliegue puede aplicar y el default del store (M3).
   *
   * El selector del cliente lo lee antes de crear: ofrecer un modo que el alta rechazaría con
   * `501` sería una trampa. Se calcula con el backend, no con el store montado, así que no
   * materializa ninguna sesión.
   */
  executionModes(): ExecutionModesReport {
    return {
      defaultMode: this.#defaultContainment.mode,
      modes: EXECUTION_MODES.map((mode) => {
        const containment = resolveContainment(mode, this.#sandbox)
        return containment === undefined ? { mode, available: false } : {
          mode,
          available: true,
          enforcement: containment.enforcement,
          backend: containment.backend,
        }
      }),
    }
  }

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
    // El modo de autorización se lee del servicio cuando la sesión está montada —`update({ auto })`
    // puede haberlo cambiado— y del dato de lanzamiento cuando está cerrada: no hay servicio vivo
    // que consultar y el cliente igual necesita saber por qué no hay tarjetas.
    const approvalMode = approval === undefined
      ? this.#approvalMode
      : approval.auto()
      ? "auto" as const
      : "ask" as const
    return {
      id: entry.id,
      createdAt: entry.createdAt,
      ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
      ...(entry.profile === undefined ? {} : { profile: entry.profile }),
      ...(entry.model === undefined ? {} : { model: entry.model }),
      ...(entry.catalog === undefined ? {} : { catalog: entry.catalog }),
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
      // El modo automático se publica junto a los ámbitos: un cliente tiene que poder decir «esta
      // sesión no pregunta» sin deducirlo de la ausencia de tarjetas.
      ...(approvalMode === undefined ? {} : { approvalMode }),
      ...(containment === undefined ? {} : { containment: containmentReport(containment) }),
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
      // La bifurcación hereda workspace, modo y perfil grabado de la cabecera de origen: es una
      // copia de esa conversación. El perfil grabado es metadata informativa (v6, D158); el
      // conjunto de artefactos que monta la rama lo decide el lanzamiento, como en cualquier
      // sesión. Una sesión v0–v3 sin metadata produce una v6 con el modo por defecto, el perfil
      // del lanzamiento y sin workspace.
      const workspace = parsed.workspace
      const mode = parsed.mode ?? this.#defaultContainment.mode
      const profile = parsed.profile ?? this.#profile
      // La rama hereda el modelo de la conversación de origen (D275, D276): la ref viva, la de la
      // cabecera o, en una sesión anterior a v7, el default vigente. El hash de catálogo viaja con
      // la ref; si la cabecera no lo tenía, se toma el vigente de esa ruta.
      const model = this.#sessions.get(id)?.model ?? parsed.model ?? this.#defaultModel
      const catalog = parsed.catalog ?? this.#catalogFor(model)
      const entry: SessionEntry = {
        id: newId,
        createdAt,
        version: SESSION_FORMAT_VERSION,
        ...(workspace === undefined ? {} : { workspace }),
        mode,
        ...(profile === undefined ? {} : { profile }),
        ...(model === undefined ? {} : { model }),
        ...(catalog === undefined ? {} : { catalog }),
        log: prefix,
        status: "idle",
        leases: 0,
        readers: 0,
      }
      let managed: ManagedSession | undefined
      try {
        // La cabecera y el prefijo van antes del montaje: el plan que la bifurcación anexa queda
        // detrás del prefijo, y un fallo retira el archivo a medio escribir.
        await this.#writeSession(
          newId,
          createdAt,
          prefix,
          workspace,
          mode,
          entry.profile,
          entry.model,
          entry.catalog,
        )
        managed = await this.#build(entry, this.#containmentFor(entry))
      } catch (error) {
        if (managed !== undefined) await managed.dispose().catch(() => undefined)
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

  /** Ref efectiva de un alta: la pedida o el default del store (D275). */
  #modelFor(model: ModelRef | undefined): ModelRef | undefined {
    return model === undefined ? this.#defaultModel : assertModelRef(model)
  }

  /** Hash del snapshot vigente de la ruta del modelo; ausente sin modelo o sin snapshot (M2). */
  #catalogFor(model: ModelRef | undefined): string | undefined {
    if (model === undefined) return undefined
    return this.#models.providers().find((provider) => provider.route === model.provider)?.hash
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
    model?: ModelRef,
    catalog?: string,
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
      ...(model === undefined ? {} : { model }),
      ...(catalog === undefined ? {} : { catalog }),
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
    recordPlan = true,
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
      record: LogEntryRecord,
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
      entries: () => log.filter((entry) => entry.record.type !== "plan").map(toEntryInfo),
      compaction: () => latestCompaction(log),
      append: async (message) => {
        await write({ type: "message", message })
        messages.push(message)
        for (const listener of [...messageListeners]) listener(message)
      },
    }
    // El store es dueño del transcript: lo publica en el árbol y la composición lo consume.
    // Desde v6 el perfil grabado es informativo (D158): el que se monta es el del lanzamiento. Sin
    // `--profile`, la sesión abre con la composición por defecto aunque su cabecera nombre un perfil.
    const profile = this.#profile
    const plan = this.#plan
    const planAvailable = this.#planAvailable
    // Capturados para los observadores del árbol: el `apply` de un componente no es una flecha y
    // `this` no es el store.
    const pendingReload = this.#pendingReload
    // La ref de la sesión manda; sin ella rige el default del despliegue (D275). Sin ninguna de las
    // dos, el árbol monta un `llm` que falla al usarse: la sesión abre y el primer mensaje explica
    // qué configurar, igual que antes del kernel.
    const model = entry.model ?? this.#defaultModel
    // El dialecto explícito de la línea de comandos se aplica a la ref de la sesión y a cualquier
    // ref que un consumidor pida en la petición: la elección es del lanzamiento, no del turno.
    const dialect = this.#dialect
    const resolveOptions = dialect === undefined ? {} : { dialect }
    const llm = model === undefined
      ? missingModelLlm(this.#models.missing)
      : boundLlm(this.#models.resolve(model, resolveOptions).llm, model, {
        resolve: (ref) => this.#models.resolve(ref, resolveOptions).llm,
      })
    const config: SessionConfig = {
      id,
      createdAt,
      containment,
      ...(model === undefined ? {} : { model }),
      ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
      ...(profile === undefined ? {} : { profile }),
      ...(plan === undefined ? {} : { plan }),
      ...(planAvailable === undefined ? {} : { planAvailable }),
      ...(entry.mcpServers === undefined ? {} : { mcpServers: entry.mcpServers }),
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
        // El despliegue de una extensión ocurre fuera de la sesión —en el perfil—, pero la sesión
        // que lo pidió deja su rastro: es auditoría, no transcript, y el lector lo salta. El
        // registro nombra la extensión dentro de `deployment`: el `id` de la entrada es del árbol.
        yield events.on("extension.deployed", (deployment) => {
          if (!isExtensionDeployment(deployment)) {
            throw new TypeError("extension.deployed received malformed metadata")
          }
          if (deployment.sessionId !== id) {
            throw new HarnessError(
              "invalid_input",
              `extension.deployed belongs to another session: ${deployment.sessionId}`,
            )
          }
          // Instalar en el perfil propio deja la recarga pendiente: el árbol de esta sesión no
          // puede remontarse en mitad del turno, así que se hace al cerrar el run (M16.4).
          if (deployment.action === "install" && deployment.profile === profile) {
            pendingReload.add(id)
          }
          return write({
            type: "extension.deploy",
            deployment: {
              action: deployment.action,
              id: deployment.id,
              ...(deployment.hash === undefined ? {} : { hash: deployment.hash }),
              profile: deployment.profile,
              at: deployment.at,
            },
          })
        })
      },
    }
    try {
      // Fase 1: dependencias compartidas y transcript. Se esperan antes de montar la composición,
      // porque una fiber no se activa hasta que sus `inject` están disponibles y `await()` no
      // espera a una fiber que todavía no puede activarse.
      await Promise.all([
        ctx.use(llmProvider(llm)).await(),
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
      // El plan con el que se abre queda en el archivo como auditoría (A2.3, D225): el lector lo
      // salta y no cambia el transcript. La recarga remonta el mismo plan y no anexa otro.
      if (recordPlan && this.#plan !== undefined) {
        await write({
          type: "plan",
          fingerprint: this.#plan.fingerprint,
          nodes: planNodeRecords(this.#plan),
          at: this.#now().toISOString(),
        })
      }
      return {
        id,
        createdAt,
        ...(entry.workspace === undefined ? {} : { workspace: entry.workspace }),
        // El perfil grabado viaja en la vista como metadata informativa (v6, D158). El montaje lo
        // decidió el lanzamiento, no este campo.
        ...(entry.profile === undefined ? {} : { profile: entry.profile }),
        ...(entry.model === undefined ? {} : { model: entry.model }),
        ...(entry.catalog === undefined ? {} : { catalog: entry.catalog }),
        session,
        agent,
        // El mismo ToolSet que resuelve el agente, no el del árbol principal.
        tools: ctx.tools,
        onMessage(listener) {
          messageListeners.add(listener)
          return () => messageListeners.delete(listener)
        },
        entries: () => log.filter((entry) => entry.record.type !== "plan").map(toEntryInfo),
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
 * al montarlo. v3→v7 son también solo declaración: las versiones retiradas 4 y 5 nunca se migran
 * (el lector las rechaza), v6 no añade registros a la migración y solo deja `profile` como metadata,
 * y v7 añade `model`/`catalog` a la cabecera, que el migrador deja ausentes cuando el archivo viejo
 * no los tiene.
 * M16.2 añade el registro `extension.deploy` a v6 sin subir la versión, con el mismo precedente que
 * `operation` (6.5), `approval` (M4a) y `compaction` (M9): un binario anterior lo aparta en
 * cuarentena, que es no destructiva.
 */
const SESSION_MIGRATORS: Readonly<Record<number, SessionMigrator>> = {
  0: (state) => ({ ...state, version: 1 }),
  1: (state) => ({ ...state, version: 2, entries: chainEntries(state.entries) }),
  2: (state) => ({ ...state, version: 3 }),
  3: (state) => ({ ...state, version: 4 }),
  4: (state) => ({ ...state, version: 5 }),
  5: (state) => ({ ...state, version: 6 }),
  6: (state) => ({ ...state, version: 7 }),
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
 * de interpretarla como la actual. Las versiones retiradas v4 y v5 se rechazan con un motivo
 * explícito: afirmaban una generación que la Fase 14 eliminó, y no hay migración (D162).
 */
function readSessionVersion(record: Record<string, unknown>, path: string): number {
  if (record.v === undefined) return 0
  if (typeof record.v !== "number" || !Number.isInteger(record.v) || record.v < 0) {
    throw new Error(`Invalid session version in ${path}`)
  }
  if (RETIRED_VERSIONS.includes(record.v)) {
    throw new Error(
      `Unsupported session version ${record.v} in ${path}: v4 and v5 were retired by M16 (D162)`,
    )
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
  let model: ModelRef | undefined
  let catalog: string | undefined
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
      // El perfil solo existe desde v6, y es metadata informativa (D158): se valida su forma, pero
      // no impone qué perfil se monta al abrir.
      if (headerVersion >= 6 && record.profile !== undefined) {
        if (typeof record.profile !== "string" || record.profile.length === 0) {
          throw new Error(`Invalid session profile in ${path}`)
        }
        profile ??= record.profile
      }
      // Desde v7 la cabecera graba el modelo y el hash del catálogo (D276, M2). La ref se valida con
      // la misma gramática del kernel: una cabecera que la afirma y no la cumple aparta la sesión.
      if (headerVersion >= HEADER_MODEL_VERSION) {
        if (record.model !== undefined) {
          if (!isModelRef(record.model)) throw new Error(`Invalid session model in ${path}`)
          try {
            model ??= assertModelRef(record.model)
          } catch {
            throw new Error(`Invalid session model in ${path}`)
          }
        }
        if (record.catalog !== undefined) {
          if (typeof record.catalog !== "string" || record.catalog.length === 0) {
            throw new Error(`Invalid session catalog in ${path}`)
          }
          catalog ??= record.catalog
        }
      }
      continue
    }
    // La cabecera abre el archivo; un registro antes de ella no tiene versión con la que leerse.
    if (version === undefined) throw new Error(`Session metadata is missing in ${path}`)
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
    ...(model === undefined ? {} : { model }),
    ...(catalog === undefined ? {} : { catalog }),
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
  if (record.type === "extension.deploy") {
    if (!isExtensionDeployInfo(record.deployment)) {
      throw new Error(`Invalid session record in ${path}`)
    }
    return entryFields(record, version, path, index, {
      type: "extension.deploy",
      deployment: record.deployment,
    })
  }
  if (record.type === "plan") {
    const plan = readPlanRecord(record)
    if (plan === undefined) throw new Error(`Invalid session record in ${path}`)
    return entryFields(record, version, path, index, plan)
  }
  throw new Error(`Invalid session record in ${path}`)
}

/** Extrae `id`/`parentId` cuando el archivo es v2; en versiones anteriores la entrada no los lleva. */
function entryFields(
  record: Record<string, unknown>,
  version: number,
  path: string,
  index: number,
  value: LogEntryRecord,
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
  if (entry.record.type === "extension.deploy") {
    return { id: entry.id, parentId: entry.parentId, extensionDeploy: entry.record.deployment }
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
  if (entry.record.type === "plan") {
    throw new Error("a plan record is not a transcript entry")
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
  record: LogEntryRecord,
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
  if (record.type === "extension.deploy") {
    return { type: "extension.deploy", id, parentId, deployment: record.deployment }
  }
  if (record.type === "plan") {
    return {
      type: "plan",
      id,
      parentId,
      fingerprint: record.fingerprint,
      nodes: record.nodes,
      at: record.at,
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

/** Valida un registro `plan` leído del archivo; `undefined` si no tiene la forma. */
function readPlanRecord(record: Record<string, unknown>): PlanRecord | undefined {
  if (typeof record.fingerprint !== "string" || record.fingerprint.length === 0) return undefined
  if (typeof record.at !== "string" || record.at.length === 0) return undefined
  if (!Array.isArray(record.nodes)) return undefined
  const nodes: PlanNodeRecord[] = []
  for (const node of record.nodes) {
    if (typeof node !== "object" || node === null || Array.isArray(node)) return undefined
    const value = node as Record<string, unknown>
    if (typeof value.id !== "string" || value.id.length === 0) return undefined
    if (value.mount !== "session" && value.mount !== "profile" && value.mount !== "mode") {
      return undefined
    }
    if (value.link !== "inline" && value.link !== "resolved") return undefined
    if (!isStringArray(value.provides) || !isStringArray(value.consumes)) return undefined
    if (typeof value.disabled !== "boolean") return undefined
    if (value.hash !== undefined && typeof value.hash !== "string") return undefined
    if (value.format !== undefined && typeof value.format !== "string") return undefined
    nodes.push({
      id: value.id,
      ...(value.hash === undefined ? {} : { hash: value.hash as string }),
      mount: value.mount,
      ...(value.format === undefined ? {} : { format: value.format as string }),
      link: value.link,
      provides: [...value.provides],
      consumes: [...value.consumes],
      disabled: value.disabled,
    })
  }
  return { type: "plan", fingerprint: record.fingerprint, nodes, at: record.at }
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string")
}

/** Nodos del plan para el registro durable (sin `purpose`: es presentación, no auditoría). */
function planNodeRecords(plan: Closure): readonly PlanNodeRecord[] {
  return [...plan.nodes, ...plan.inactive].map((node) => ({
    id: node.id,
    ...(node.hash === undefined ? {} : { hash: node.hash }),
    mount: node.mount,
    ...(node.format === undefined ? {} : { format: node.format }),
    link: node.link,
    provides: [...node.provides],
    consumes: [...node.consumes],
    disabled: node.disabled,
  }))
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
  // El sobre de replay (M1b) es estado del proveedor y solo vive en un mensaje del asistente.
  if (value.replay !== undefined) {
    if (value.role !== "assistant" || !isLlmReplay(value.replay)) return false
  }
  // La procedencia del turno (M3) es del paso del asistente y se valida campo a campo.
  if (value.turn !== undefined) {
    if (value.role !== "assistant" || !isLlmTurn(value.turn)) return false
  }
  // `toolResult` es metadato de UI y solo existe en el mensaje de una tool (D257).
  if (value.toolResult !== undefined && value.role !== "tool") return false
  // El snapshot congelado (D296) es metadato del turno y solo existe en el mensaje de usuario.
  if (value.uiSnapshot !== undefined && value.role !== "user") return false
  if (value.toolCalls === undefined) return true
  if (!Array.isArray(value.toolCalls)) return false
  return value.toolCalls.every((call) =>
    isRecord(call) && typeof call.id === "string" && typeof call.name === "string"
  )
}

/**
 * Valida el sobre de replay (M1b).
 *
 * `items` es opaco: solo se comprueba que sea una lista. El modelo y el dialecto son strings no
 * vacíos, porque son la clave con la que el turno siguiente decide si el sobre sirve.
 */
function isLlmReplay(value: unknown): value is LlmReplay {
  if (!isRecord(value)) return false
  if (typeof value.dialect !== "string" || value.dialect.length === 0) return false
  if (typeof value.model !== "string" || value.model.length === 0) return false
  if (value.responseId !== undefined && typeof value.responseId !== "string") return false
  if (value.phase !== undefined && typeof value.phase !== "string") return false
  if (value.items !== undefined && !Array.isArray(value.items)) return false
  return true
}

/**
 * Valida la procedencia de un turno (M3).
 *
 * La ref y el dialecto son obligatorios y no vacíos; el proveedor servido, el tier y el id de
 * generación son strings opcionales y el coste un número no negativo. Un campo ausente no se
 * completa: significaría inventar lo que la ruta no reportó.
 */
function isLlmTurn(value: unknown): value is LlmTurn {
  if (!isRecord(value)) return false
  if (!isRecord(value.model)) return false
  if (typeof value.model.provider !== "string" || value.model.provider.length === 0) return false
  if (typeof value.model.model !== "string" || value.model.model.length === 0) return false
  if (typeof value.dialect !== "string" || value.dialect.length === 0) return false
  for (const key of ["provider", "serviceTier", "generationId"] as const) {
    const field = value[key]
    if (field !== undefined && (typeof field !== "string" || field.length === 0)) return false
  }
  if (value.cost !== undefined && (!Number.isFinite(value.cost) || (value.cost as number) < 0)) {
    return false
  }
  return true
}

/** Parche de secciones del prompt: nombres válidos y valores texto o `null` (retirar). */ function isSectionPatch(
  value: unknown,
): boolean {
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
    value.decidedBy !== "unload" && value.decidedBy !== "auto"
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

/**
 * Valida el rastro de un despliegue de extensión, leído del archivo o emitido por el hook.
 *
 * La acción es el único campo con valores cerrados; `hash` es opcional porque una retirada no
 * nombra versión. El lector y el observador comparten esta validación para que una emisión
 * malformada no acabe en el `.jsonl` y ponga la sesión en cuarentena.
 */
function isExtensionDeployInfo(value: unknown): value is ExtensionDeployInfo {
  if (!isRecord(value)) return false
  if (value.action !== "install" && value.action !== "remove") return false
  if (typeof value.id !== "string" || value.id.length === 0) return false
  if (value.hash !== undefined && (typeof value.hash !== "string" || value.hash.length === 0)) {
    return false
  }
  if (typeof value.profile !== "string" || value.profile.length === 0) return false
  return typeof value.at === "string" && value.at.length > 0
}

/** Valida el payload del hook: el rastro más la sesión que lo presenció. */
function isExtensionDeployment(value: unknown): value is ExtensionDeployment {
  if (!isRecord(value)) return false
  if (typeof value.sessionId !== "string" || value.sessionId.length === 0) return false
  return isExtensionDeployInfo(value)
}

/** Valida el modo de autorización que el lanzador declara para la vista de sesiones cerradas. */
function readApprovalMode(value: unknown): "ask" | "auto" | undefined {
  if (value === undefined) return undefined
  if (value !== "ask" && value !== "auto") {
    throw new TypeError("approvalMode must be 'ask' or 'auto'")
  }
  return value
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
  if (value.plan !== undefined && (typeof value.plan !== "string" || value.plan.length === 0)) {
    return false
  }
  return value.scope === "session" || value.scope === "profile"
}
