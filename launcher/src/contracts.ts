/**
 * Contratos del lanzador (M15).
 *
 * El lanzador resuelve una **selección** como dato, monta el árbol raíz del harness y la composición
 * del modo, y devuelve un `Handle`. No conoce el host, no lee globals y no importa una plataforma:
 * los puertos y los datos de despliegue entran desde el arnés.
 */
import type { Component, Context } from "@stroma/core"
import type {
  ApprovalRuleStore,
  ExecutionMode,
  Llm,
  ObserverSource,
  SandboxBackend,
  ServeFn,
  SessionFileSystem,
  StdinPort,
  ToolDefinition,
} from "@rorqual/harness"

/**
 * Puertos base del lanzador.
 *
 * `sessionFileSystem`, `workspace` y `output` los necesita cualquier modo. `stdin`, `serve` y
 * `assets` son del modo: `repl` exige `stdin`, `serve` exige `serve` y `serve --ui` exige `assets`.
 * Un modo que no encuentra su puerto falla cerrado nombrando el modo (M15-3).
 */
export interface LauncherPorts {
  readonly sessionFileSystem: SessionFileSystem
  /** `cwd` del host: el lanzador no lo adivina. */
  readonly workspace: string
  /** Salida de líneas del host: el lanzador no escribe en `stdout` por su cuenta. */
  readonly output: (line: string) => void
  /** Entrada de líneas para `repl`; ausente en un host sin proceso. */
  readonly stdin?: StdinPort
  /** Bind del servidor para `serve`; `null` desactiva el bind y deja solo `httpServer.fetch`. */
  readonly serve?: ServeFn | null
  /** Respuesta de assets para `serve --ui` (M15.3). */
  readonly assets?: (request: Request) => Promise<Response>
}

/** Opciones del árbol raíz: las comparten todos los modos. */
export interface SelectionRoot {
  /** Directorio de sesiones. Por defecto, el del harness. */
  readonly sessions?: string
  /** Modo de ejecución de las sesiones que crea el store. Por defecto, `full`. */
  readonly executionMode?: ExecutionMode
}

/**
 * Una selección es **dato**: JSON serializable, sin rutas, sin módulos, sin plataforma y sin
 * secretos. Es lo que un perfil de M13 podrá persistir.
 */
export interface Selection {
  readonly v: 1
  readonly mode: string
  readonly root: SelectionRoot
  /** Opciones del modo, ya validadas por sus flags. */
  readonly options: Readonly<Record<string, unknown>>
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
export interface Composition<P extends LauncherPorts> {
  readonly name: string
  readonly description: string
  readonly flags: readonly FlagSpec[]
  /** Nombres de los componentes que el modo monta; es lo que imprime `--show`. */
  readonly components: (options: Readonly<Record<string, unknown>>) => readonly string[]
  /** Valida la combinación de opciones; lanza un error de uso desde `parse`. */
  readonly validate?: (options: Readonly<Record<string, unknown>>, secrets: Secrets) => void
  readonly mount: (
    ctx: Context,
    ports: P,
    options: Readonly<Record<string, unknown>>,
    secrets: Secrets,
  ) => readonly Component[] | Promise<readonly Component[]>
  readonly start?: (ctx: Context, options: Readonly<Record<string, unknown>>) => Promise<void>
}

/** Handle de una composición montada: contexto, selección, bucle y cierre idempotente. */
export interface Handle {
  readonly ctx: Context
  readonly selection: Selection
  /** Copia de `Composition.start`, si existe. */
  readonly start?: () => Promise<void>
  /** Idempotente: retirar dos veces no falla ni vuelve a revertir. */
  stop(): Promise<void>
}

/** Lo que el host hace después de componer: mantener la vida del proceso. */
export type Driver = (handle: Handle, signal: AbortSignal) => Promise<void>

/** Datos de despliegue que el arnés aporta en código; no se serializan ni se persisten. */
export interface RootOptions {
  readonly llm: Llm
  readonly tools?: readonly ToolDefinition[]
  readonly events?: {
    readonly onError?: (error: unknown, source: ObserverSource) => void
  }
  /** Composición de cada árbol de sesión. Por defecto `defaultComposition()`. */
  readonly sessionComposition?: Component | readonly Component[]
  readonly containment?: SandboxBackend
  readonly approvalRules?: ApprovalRuleStore
}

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
}

/** Registro de modos; se inyecta, nunca se enumera desde dentro del lanzador. */
export type ModeRegistry<P extends LauncherPorts = LauncherPorts> = ReadonlyMap<
  string,
  Composition<P>
>

/** Resultado de interpretar la línea de comandos. */
export type Parsed =
  | { readonly kind: "selection"; readonly selection: Selection; readonly secrets: Secrets }
  | { readonly kind: "help"; readonly mode?: string }
  | { readonly kind: "version" }
  | { readonly kind: "list-modes" }
  | { readonly kind: "show"; readonly selection: Selection; readonly secrets: Secrets }

/** Todo lo que `launch` necesita de un host. */
export interface LaunchConfig<P extends LauncherPorts> {
  /** Nombre del host para los mensajes: `deno`, `node`, `bun`. */
  readonly host: string
  readonly argv: readonly string[]
  readonly version: string
  readonly ports: P
  readonly root: RootOptions
  readonly registry: ModeRegistry<P>
  readonly driver: Driver
  /** Señal del host, ya traducida por el arnés. */
  readonly signal?: AbortSignal
}
