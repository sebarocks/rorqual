/**
 * Contratos del lanzador (M15).
 *
 * El lanzador resuelve una **selección** como dato, monta el árbol raíz del harness y la composición
 * del modo, y devuelve un `Handle`. No conoce el host, no lee globals y no importa una plataforma:
 * los puertos y los datos de despliegue entran desde el arnés.
 */
import type { Component, Context, ModuleImporter } from "./app.ts"
import type { Closure, ExtensionMount } from "@rorqual/harness"
import type {
  ApprovalRuleStore,
  CapabilityOptions,
  Credentials,
  ExecutionMode,
  ExtensionStoreFactory,
  HomeMigrationReport,
  HomeRoots,
  LlmCache,
  LlmTransport,
  ModelService,
  ObserverSource,
  OutputPort,
  PathPort,
  PathStyle,
  ProfileReader,
  ProviderAdmin,
  SandboxBackend,
  SandboxVerdict,
  ServeFn,
  SessionCompositionEntry,
  SessionFileSystem,
  StdinPort,
  TerminalPort,
  ToolDefinition,
  WebSearchAdmin,
} from "@rorqual/harness"

/**
 * Puertos base del lanzador.
 *
 * `sessionFileSystem`, `workspace` y `output` los necesita cualquier modo. `stdin`, `terminal`,
 * `serve` y `assets` son del modo: `repl` exige `stdin`, `ask` exige `terminal`, `serve` exige
 * `serve` y `web` exige `serve` y `assets`. Un modo que no encuentra su puerto falla cerrado nombrando
 * el modo (M15-3).
 */
export interface LauncherPorts {
  readonly sessionFileSystem: SessionFileSystem
  /** `cwd` del host: el lanzador no lo adivina. */
  readonly workspace: string
  /**
   * Salida del host: el lanzador no escribe en `stdout` por su cuenta.
   *
   * Es una función de líneas; un host interactivo le adjunta `write` para los trozos sin salto de
   * línea (el texto en vuelo de `run.delta`), y una tubería no lo hace. La CLI distingue ambos
   * casos y no cambia su salida cuando `write` falta (M17).
   */
  readonly output: OutputPort
  /**
   * Escritura sin salto de línea para el marcador de entrada de `repl`.
   *
   * Solo la aporta un host interactivo: con la entrada o la salida redirigidas no hay prompt que
   * mostrar y un pipe no debe recibir marcadores. El mismo host la adjunta a `output.write` para el
   * texto en vuelo; aquí llega como puerto propio porque el marcador es del bucle. El lanzador no
   * escribe en `stdout` por su cuenta.
   */
  readonly write?: (text: string) => void
  /**
   * Canal de diagnóstico: avisos y errores del lanzador, nunca salida de producto.
   *
   * Existe porque un modo puede reclamar `output` como canal exclusivo de protocolo —`acp` habla
   * JSON-RPC por `stdout`— y entonces una línea humana en `output` no es ruido: rompe al cliente.
   * El lanzador prefiere este canal para informar un fallo de uso, de composición o de driver y cae
   * en `output` cuando no está, así que un host que no lo aporta se comporta como siempre. Las
   * presentaciones que el usuario pidió —`--help`, `--version`, `--list-modes`, `--show`— siguen
   * yendo por `output`: son el resultado, no un diagnóstico (M21).
   */
  readonly diagnostics?: (line: string) => void
  /**
   * Home del harness resuelto por el arnés (D117), ya absoluto.
   *
   * Es opcional porque un host puede no ofrecer convención de home: entonces el lanzador no inventa
   * una ruta, la exige (`--sessions`) o usa el modo local (`--local`). Con XDG (D319), `homeRoots`
   * aporta las cuatro raíces (`config`, `data`, `cache`, `state`); si falta, `home` apunta las
   * cuatro al mismo directorio.
   */
  readonly home?: string
  /** Raíces XDG del home resueltas por el host (D319); prevalece sobre `home`. */
  readonly homeRoots?: HomeRoots
  /** Aviso visible cuando el arnés adoptó el home heredado `~/.rorqual` sin migrar (D319). */
  readonly legacyHomeNotice?: string
  /** Migración explícita de `~/.rorqual` a las raíces XDG (`rorqual migrate-home`, D319). */
  readonly migrateHome?: (options: { readonly dryRun: boolean }) => Promise<HomeMigrationReport>
  /** Semántica de rutas del host: el lanzador compone raíces y no puede adivinarla. */
  readonly pathStyle: PathStyle
  /**
   * Resolución canónica de rutas del host.
   *
   * `pathStyle` dice cómo se escriben las rutas; este puerto dice **dónde apuntan**. Lo necesita el
   * modo `acp` para comprobar que el `cwd` que pide el editor es el workspace del proceso y no otro
   * directorio que se resuelve al mismo sitio por un enlace simbólico. Sin él, el lanzador compara
   * léxicamente y rechaza el enlace: es el lado seguro (M21).
   */
  readonly pathPort?: PathPort
  /** Entrada de líneas para `repl`; ausente en un host sin proceso. */
  readonly stdin?: StdinPort
  /**
   * Lectura de un secreto sin eco para `providers login` (M0c).
   *
   * Es un puerto del host porque apagar el eco es una operación de la terminal, no del lanzador. Sin
   * él, `login` falla cerrado y `list`/`logout` siguen funcionando.
   */
  readonly readSecret?: (prompt: string) => Promise<string | undefined>
  /**
   * Prompt y hechos del host para `ask`; en `repl` aporta interactividad, ancho y hechos a la
   * presentación (color ANSI y, más adelante, formato por ancho). Ausente en un host sin terminal.
   */
  readonly terminal?: TerminalPort
  /** Bind del servidor para `serve`; `null` desactiva el bind y deja solo `http.read`. */
  readonly serve?: ServeFn | null
  /** Respuesta de assets para `web` (fallback del carrier, mismo origen). */
  readonly assets?: (request: Request) => Promise<Response>
  /**
   * Store de extensiones por ámbito para el modo de mantenimiento `profile` (M14.6, D150).
   *
   * El modo instala un artefacto en el perfil con `forProfile`; no monta ninguna sesión. Ausente en
   * un host sin home o sin store, y el modo falla cerrado nombrando el puerto.
   */
  readonly extensionStore?: ExtensionStoreFactory
  /**
   * Importador de módulos del host (B.2).
   *
   * El lanzador es host-free: no usa `import()` por su cuenta. Un modo de terceros es un módulo que
   * exporta una `Composition`; el host aporta el importador nativo y el lanzador lo valida y lo
   * registra. Sin él, un perfil que declara un modo falla cerrado.
   */
  readonly importer?: ModuleImporter
  /**
   * Red del host para un modo de mensajería (B.4).
   *
   * Es el `fetch` nativo, sin política: un modo es código que corre con el privilegio del proceso y
   * la decisión de a qué llama es suya. La capacidad `web` sigue teniendo su propio puerto con
   * allowlist; este no la sustituye.
   */
  readonly fetch?: typeof globalThis.fetch
}

/**
 * Modelo elegido por la línea de comandos (D275, M0b).
 *
 * `--provider` y `--model` forman el par; `--dialect` es opcional y manda sobre el que elegiría el
 * plugin. Un `--model` sin `--provider` usa el proveedor del default del despliegue y se completa
 * al componer, porque el parser no conoce el `models` del host.
 */
export interface SelectionModel {
  readonly provider?: string
  readonly model?: string
  readonly dialect?: string
}

/** Opciones del árbol raíz: las comparten todos los modos. */
export interface SelectionRoot {
  /**
   * Directorio de sesiones pedido con `--sessions`. Sin él rige el home (`<home>/sessions`) o el
   * modo local (`<workspace>/.rorqual/sessions`); la ruta resuelta no viaja en la selección.
   */
  readonly sessions?: string
  /** Modo de ejecución de las sesiones que crea el store. Por defecto, `full`. */
  readonly executionMode?: ExecutionMode
  /**
   * Techo de ejecución fijado con `--max-execution-mode` (D324).
   *
   * Sin el flag, el techo es el `executionMode` resuelto. Su presencia en la selección no cambia
   * el formato del `.jsonl`: es una política del proceso.
   */
  readonly maxExecutionMode?: ExecutionMode
  /** `--local`: sesiones, extensiones y reglas bajo `<workspace>/.rorqual` (D119). */
  readonly local?: boolean
  /** `--verbose`: diagnóstico del transporte de proveedores (D303). */
  readonly verbose?: boolean
  /** `--provider`, `--model` y `--dialect`: la elección explícita (D275, M0b). */
  readonly llm?: SelectionModel
}

/**
 * Procedencia de una selección: la línea de comandos o una declaración del home (M13.2).
 *
 * El `digest` es el SHA-256 del JSON canónico del perfil, así que dos declaraciones equivalentes
 * tienen la misma huella y un cambio de una coma cambia la procedencia. Nunca lleva el contenido.
 */
export type SelectionSource =
  | { readonly kind: "argv" }
  | { readonly kind: "profile"; readonly name: string; readonly digest: string }

/**
 * Una selección es **dato**: JSON serializable, sin rutas, sin módulos, sin plataforma y sin
 * secretos. Es lo que un perfil de M13 persiste.
 *
 * `composition` es una **clave** de una composición registrada en código y `capabilities` son las
 * opciones que esa composición declara; el lanzador las valida contra el registro y no las
 * interpreta.
 */
export interface Selection {
  readonly v: 2
  readonly mode: string
  readonly root: SelectionRoot
  /** Opciones del modo, ya validadas por sus flags. */
  readonly options: Readonly<Record<string, unknown>>
  readonly source: SelectionSource
  /** Composición de sesión elegida; `minimal` cuando nadie la declara (M19). */
  readonly composition: string
  /** Opciones por capacidad declaradas por el perfil; el registro las valida (M13.3). */
  readonly capabilities?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
}

/**
 * Valores que aporta un perfil y que la gramática usa como **defaults**.
 *
 * Es una semilla y no una selección: la línea de comandos sigue ganando, y `parse` la aplica en el
 * mismo sitio donde aplicaría el default de un flag. `source` viaja en la semilla para que la
 * selección final registre de dónde salió.
 */
export interface SelectionSeed {
  readonly mode?: string
  readonly root?: {
    readonly executionMode?: ExecutionMode
    /** Elección de modelo del perfil (D276); un flag explícito la pisa. */
    readonly llm?: SelectionModel
  }
  readonly options?: Readonly<Record<string, unknown>>
  readonly composition?: string
  readonly capabilities?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  readonly source?: SelectionSource
}

/** Valores marcados `secret` por un flag; nunca entran en `Selection` ni en `--show`. */
export type Secrets = Readonly<Record<string, string>>

/** Secretos vacíos, para llamar a `compose` sin canal de secretos. */
export const EMPTY_SECRETS: Secrets = Object.freeze({})

/** Tipo de valor de un flag. */
export type FlagKind = "boolean" | "string" | "number" | "list"

/** Declaración de un flag: nombre, forma, valor por defecto y validación. */
export interface FlagSpec {
  /** Nombre sin guiones: `port`, `no-sse`. */
  readonly name: string
  readonly kind: FlagKind
  readonly description: string
  readonly default?: unknown
  /** El valor no entra en `Selection`; viaja a `mount` por `Secrets`. */
  readonly secret?: boolean
  /** Valida el valor ya convertido; lanza un error de uso si no sirve. */
  readonly validate?: (value: unknown) => void
}

/**
 * Un modo: nombre, flags, componentes y bucle propio.
 *
 * `mount` no bloquea: devuelve los componentes del modo, que `compose` monta uno a uno. `start` es
 * el bucle del modo (`repl`); el driver decide cuándo ejecutarlo.
 */
/**
 * El plan del perfil resuelto por el lanzador y las claves de base de cada ámbito (A2.2).
 *
 * `closure` es lo que la tarjeta aprueba y lo que los hosts montan; `available` son las claves que
 * cada ámbito publica antes de montar el plan. `errors` son las líneas malformadas del índice: se
 * reportan, no bloquean el plan.
 */
export interface LaunchPlan {
  /**
   * Cierre resuelto. Ausente solo en el modo `profile` cuando el plan no es resoluble: el modo
   * tiene que poder arrancar para arreglar el perfil, y conserva `available` para sellar el plan.
   */
  readonly closure?: Closure
  readonly available: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
  readonly errors: readonly string[]
  /** Motivo por el que el cierre no está aprobado; ausente si lo está o no hay artefactos. */
  readonly approval?: string
}

export interface Composition<P extends LauncherPorts> {
  readonly name: string
  readonly description: string
  readonly flags: readonly FlagSpec[]
  /**
   * Perfil que se aplica cuando la línea de comandos no trae `--profile` y este es el modo
   * seleccionado.
   *
   * Es un nombre del home, no una composición: el lanzador lo carga como cualquier perfil, con su
   * declaración y sus artefactos. Si el home no tiene lector o el perfil no existe, el arranque
   * sigue con la composición `minimal` y lo informa por diagnóstico. Un `--profile` explícito
   * siempre gana.
   */
  readonly defaultProfile?: string
  /**
   * Claves que los componentes del modo publican en el árbol del proceso.
   *
   * El plan las cuenta como disponibles del ámbito `profile`/`mode`: una superficie que inyecta
   * `http` no puede resolverse contra el plan si el modo no declara que lo publica. Es el hermano
   * estático de `ports`: `ports` es lo que el modo consume del host, `provides` lo que ofrece al
   * plan.
   */
  readonly provides?: readonly string[]
  /**
   * Puertos del host que el modo **exige**, por clave de `LauncherPorts` (D201).
   *
   * `compose` los valida antes de montar el árbol raíz: un modo que necesita `stdin` falla cerrado
   * nombrando el puerto y el modo, en vez de descubrirlo a mitad del montaje. Los puertos opcionales
   * de una operación concreta —el `terminal` de `profile --install`— siguen comprobándose en el
   * modo.
   */
  readonly ports?: readonly (keyof P & string)[]
  /** Nombres de los componentes que el modo monta; es lo que imprime `--show`. */
  readonly components: (options: Readonly<Record<string, unknown>>) => readonly string[]
  /** Valida la combinación de opciones; lanza un error de uso desde `parse`. */
  readonly validate?: (options: Readonly<Record<string, unknown>>, secrets: Secrets) => void
  readonly mount: (
    ctx: Context,
    ports: P,
    options: Readonly<Record<string, unknown>>,
    secrets: Secrets,
    /**
     * Selección completa: un modo puede necesitar la procedencia para montar piezas que dependen de
     * ella —el perfil cuyos artefactos de superficie se montan (M19, D182)— y las opciones solas no
     * la llevan.
     */
    selection: Selection,
    /** Plan del perfil y claves de base; ausente sin perfil (A2.2). */
    plan?: LaunchPlan,
    /** Administración de despliegue confiable; nunca se publica en el árbol. */
    providerAdmin?: ProviderAdmin,
    /** Error de preflight diferido para modos con protocolo propio. */
    preflightError?: string,
    /** Administración de búsqueda web del despliegue; nunca se publica en el árbol. */
    webSearchAdmin?: WebSearchAdmin,
  ) => readonly Component[] | Promise<readonly Component[]>
  /**
   * Bucle del modo, si lo tiene. Recibe los puertos además de las opciones: un modo one-shot
   * necesita la entrada y la salida del host, y capturarlas en `mount` obligaría a un servicio
   * artificial. Recibe también la selección porque un modo de mantenimiento (`profile`) necesita la
   * procedencia —el perfil de `--profile`— y las opciones solas no la llevan.
   */
  readonly start?: (
    ctx: Context,
    options: Readonly<Record<string, unknown>>,
    ports: P,
    selection: Selection,
    /** Plan del perfil y claves de base; ausente sin perfil (A2.2). */
    plan?: LaunchPlan,
  ) => Promise<void>
  /**
   * Cierre propio del modo (D201): se invoca al volver el driver y **antes** de `ctx.fiber.dispose()`.
   *
   * Es para lo que vive fuera del árbol de fibers —un listener, un socket, un proceso— y debe
   * cerrarse aunque el modo haya fallado. Si lanza, el contexto se revierte igual y el error se
   * propaga después.
   */
  readonly stop?: () => Promise<void> | void
}

/** Handle de una composición montada: contexto, selección, bucle y cierre idempotente. */
export interface Handle {
  readonly ctx: Context
  readonly selection: Selection
  /**
   * Opciones por capacidad ya validadas, con los defaults de la composición aplicados (M13.3).
   *
   * Es lo que se montó de verdad, que no siempre es lo que la selección declara: la composición
   * `a2ui` pone `approval.auto` cuando el perfil no lo dice. El lanzador lo lee para anunciar
   * decisiones que no están en la línea de comandos.
   */
  readonly capabilities?: CapabilityOptions
  /** Copia de `Composition.start`, si existe. */
  readonly start?: () => Promise<void>
  /** Idempotente: retirar dos veces no falla ni vuelve a revertir. */
  stop(): Promise<void>
}

/** Lo que el host hace después de componer: mantener la vida del proceso. */
export type Driver = (handle: Handle, signal: AbortSignal) => Promise<void>

/**
 * Raíces resueltas de un arranque.
 *
 * Las decide el lanzador a partir de la selección y los puertos: `--sessions` manda; si no,
 * `--local` cuelga de `<workspace>/.rorqual` y el resto del home `<home>`. `sessions` siempre
 * existe; las demás pueden faltar si el host no ofrece home. El perfil, cuando exista, sale del
 * home incluso en modo local (D119).
 */
export interface LaunchLayout {
  readonly home: string | undefined
  /** Raíz de configuración (`profiles/`, `credentials.json`, `providers.json`, `AGENTS.md`, D319). */
  readonly config?: string | undefined
  /** Raíz de datos (`sessions/`, `extensions/`, `rules/`, `skills/`, D319). */
  readonly data?: string | undefined
  /** Raíz de caché (snapshots de proveedores, D319). */
  readonly cache?: string | undefined
  /** Raíz de estado reservada (D319). */
  readonly state?: string | undefined
  readonly local: boolean
  /** `--verbose`: el host imprime la línea de auditoría del transporte (D303). */
  readonly verbose: boolean
  /** `cwd` del host: raíz de `fs` y del `cwd` de `shell` en las composiciones de sesión. */
  readonly workspace: string
  readonly sessions: string
  readonly extensions: string | undefined
  readonly rules: string | undefined
  readonly profiles: string | undefined
}

/** Datos de despliegue que el arnés aporta en código; no se serializan ni se persisten. */
export interface RootOptions {
  /**
   * Resolver de modelos de la raíz (D275). Reemplaza al `llm` obligatorio por proceso.
   *
   * La raíz monta `models`, no `llm`: cada consumidor resuelve su modelo. El store lo hace al abrir
   * la sesión y `ask` al arrancar. Un `Llm` directo sigue siendo válido, pero ya no es la raíz: se
   * envuelve en un `ModelService` con `staticModels` o se aporta con un plugin de proveedor.
   */
  readonly models: ModelService
  /**
   * Transporte de red de la capa de modelo (M0b).
   *
   * El host lo construye con su `fetch` y su resolvedor de credenciales; el lanzador lo publica
   * como `llm.transport` para los plugins. Sin él, `connect` falla cerrado y los dialectos que
   * necesitan red no se montan.
   */
  readonly transport?: LlmTransport
  /** Almacén de snapshots (`llm.cache`); sin home no hay dónde persistir y `connect` no guarda. */
  readonly cache?: LlmCache
  /**
   * Credenciales del despliegue (M0c): almacén, archivo y entorno.
   *
   * El host lo construye y el lanzador lo usa para `providers login`/`logout`, para informar la
   * fuente en `providers list` y en `--show`, y para que el transporte resuelva las rutas. **No es
   * una key de Stroma**: no se publica en el árbol y ningún artefacto puede resolverlo.
   */
  readonly credentials?: Credentials
  /** Handle de mantenimiento confiable; no es servicio del árbol. */
  readonly providerAdmin?: ProviderAdmin
  /** Administración de búsqueda web del despliegue; no es servicio del árbol. */
  readonly webSearchAdmin?: WebSearchAdmin
  readonly tools?: readonly ToolDefinition[]
  readonly events?: {
    readonly onError?: (error: unknown, source: ObserverSource) => void
  }
  /** Azúcar: una composición sin nombre que el registro expone como `minimal`. */
  readonly sessionComposition?: Component | readonly Component[]
  /** Composiciones de sesión registradas en código; el perfil elige una por nombre (M13.3). */
  readonly sessionCompositions?: readonly SessionCompositionEntry[]
  /**
   * Componentes raíz que el host añade a la composición (M17).
   *
   * Se montan después del árbol base —`events`, `models`, `tools`, `commands`, `sessionStore`,
   * `runManager`— y antes del modo. Es el seam para aportar política o presentación sin editar la
   * composición: un componente que inyecte `commands` añade comandos a la CLI, y uno que provea
   * `presenter` sustituye su salida.
   */
  readonly plugins?: readonly Component[]
  readonly containment?: SandboxBackend
  /**
   * Veredicto del probe de contención del host (Fase 16).
   *
   * El backend de `containment` se construye con este veredicto; aquí viaja además para que
   * `--show` publique si el sandbox está disponible y, cuando no lo está, el motivo. Sin veredicto,
   * el lanzador solo puede decir que el host no aporta backend.
   */
  readonly containmentVerdict?: SandboxVerdict
  readonly approvalRules?: ApprovalRuleStore
}

/**
 * Datos de despliegue: un valor, o una función del layout resuelto.
 *
 * La segunda forma existe para lo que depende de dónde viven los datos —el store de extensiones o
 * las instrucciones globales—, que el arnés no puede saber antes de que el lanzador interprete la
 * línea de comandos. Es la costura que hace que `--local` mueva también las extensiones.
 *
 * Puede ser **asíncrona** (Fase 16): el probe de contención del host es I/O y solo se resuelve
 * cuando el arranque necesita el árbol —`--show` o montar—, nunca para `--help` o `--version`. El
 * lanzador la espera, así que el veredicto que publica `--show` es el mismo que decide el montaje.
 */
export type RootOptionsSource =
  | RootOptions
  | ((layout: LaunchLayout) => RootOptions | Promise<RootOptions>)

/**
 * Un arnés: puertos del host, registro de modos y driver.
 *
 * Es lo que exporta `@rorqual/harness-<host>` y lo que el bin pasa a `launch`.
 */
export interface Harness<P extends LauncherPorts> {
  readonly name: string
  readonly ports: P
  readonly modes: ModeRegistry<P>
  readonly driver: Driver
  /** Lector de perfiles del home; sin él, `--profile` falla cerrado. */
  readonly profiles?: ProfileReader
}

/** Registro de modos; se inyecta, nunca se enumera desde dentro del lanzador. */
export type ModeRegistry<P extends LauncherPorts = LauncherPorts> = ReadonlyMap<
  string,
  Composition<P>
>

/** Resultado de interpretar la línea de comandos. */
export type Parsed =
  | {
    readonly kind: "selection"
    readonly selection: Selection
    readonly secrets: Secrets
    /** Avisos de resolución, como el recorte del default al techo (D324). */
    readonly notices?: readonly string[]
  }
  | { readonly kind: "help"; readonly mode?: string }
  | { readonly kind: "version" }
  | { readonly kind: "list-modes" }
  | { readonly kind: "list-profiles" }
  | {
    readonly kind: "show"
    readonly selection: Selection
    readonly secrets: Secrets
    /** Imprime el cierre como JSON en vez de la vista legible (D218). */
    readonly json: boolean
    /** Avisos de resolución; nunca van al JSON de la presentación. */
    readonly notices?: readonly string[]
  }
  | {
    /**
     * Comandos de proveedores, no un modo (D279, M0b; D281, M0c).
     *
     * `list` describe el catálogo, `connect` lo refresca y `login`/`logout` administran la
     * credencial del almacén del home.
     */
    readonly kind: "providers"
    readonly command: "list" | "connect" | "login" | "logout"
    readonly id?: string
  }
  | {
    /** Migración explícita del home heredado `~/.rorqual` a XDG (D319). */
    readonly kind: "migrate-home"
    readonly dryRun: boolean
  }

/** Todo lo que `launch` necesita de un host. */
export interface LaunchConfig<P extends LauncherPorts> {
  /** Nombre del host para los mensajes: `deno`, `node`, `bun`. */
  readonly host: string
  readonly argv: readonly string[]
  readonly version: string
  readonly ports: P
  readonly root: RootOptionsSource
  readonly registry: ModeRegistry<P>
  readonly driver: Driver
  /** Lector de perfiles del home; sin él, `--profile` falla cerrado. */
  readonly profiles?: ProfileReader
  /** Señal del host, ya traducida por el arnés. */
  readonly signal?: AbortSignal
}
