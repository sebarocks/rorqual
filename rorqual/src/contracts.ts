// deno-lint-ignore-file no-slow-types

import {
  type Component as StromaComponent,
  Context as StromaContext,
  type EffectIterator,
  type Fiber,
} from "@rorqual/stroma"
import type { Commands } from "./commands.ts"
import type { AuthoringBuildCache } from "./capabilities/extension-build-cache.ts"
import type { DryRunLogger } from "./capabilities/extension-try.ts"
import type { HarnessErrorCode } from "./errors.ts"
import type { Presenter } from "./presenter.ts"

// Fachada de Stroma para el harness: conserva el resto de los símbolos y especializa los tipos que
// dependen de las service keys de Rorqual. La ampliación global de tipos no es publicable en JSR
// (P61); el mapa explícito vive en este módulo.
export { Fiber, FiberState, LifecycleEvent, Loader, normalizeComponent } from "@rorqual/stroma"
export type { ComponentEntry, ModuleImporter } from "@rorqual/stroma"

/**
 * Sobre de replay del proveedor, adjunto a un mensaje `assistant` (M1b; D272).
 *
 * El estado de razonamiento **no es portable**: la firma de Anthropic, el `encrypted_content` de
 * Responses y el `thoughtSignature` de Gemini solo valen para el mismo modelo. Este sobre conserva
 * lo que el dialecto necesita devolver en el turno siguiente —los items de razonamiento y el id de
 * respuesta— junto al dialecto y al modelo exacto que los produjeron. Un sobre de otro modelo o de
 * otro dialecto se descarta: reenviarlo rompería la petición.
 *
 * `items` es opaco para el kernel y para el transcript: solo el dialecto que lo escribió lo lee.
 */
export interface LlmReplay {
  /** Dialecto que produjo el sobre (`openai-responses`, `anthropic-messages`, …). */
  readonly dialect: string
  /** String exacto del modelo que lo produjo; cambiar de modelo lo descarta. */
  readonly model: string
  /** Id de la respuesta del proveedor, cuando lo reporta. */
  readonly responseId?: string
  /** Fase de razonamiento que el proveedor infiere del turno, cuando la declara. */
  readonly phase?: string
  /** Items que se reenvían tal cual en la petición siguiente. */
  readonly items?: readonly unknown[]
}

/**
 * Lo que la ruta reporta del paso servido (M3).
 *
 * No es una estimación del harness: `provider` es quién atendió, `serviceTier` el tier con el que
 * se sirvió y `cost` lo que la ruta cobró en USD. Un campo ausente significa «no reportado», no
 * cero; el harness no inventa ninguno. `generationId` es la clave con la que el proveedor registra
 * la petición (OpenRouter).
 */
export interface LlmServed {
  /** Proveedor servido, cuando la ruta lo reporta (puede diferir del pedido por un fallback). */
  readonly provider?: string
  /** Tier de servicio con el que se atendió el paso (`priority`, `flex`, `default`, …). */
  readonly serviceTier?: string
  /** Coste del paso en USD, tal como lo reportó la ruta. */
  readonly cost?: number
  /** Id de generación del proveedor, cuando lo declara. */
  readonly generationId?: string
}

/**
 * Procedencia de un turno del modelo (M3, D272).
 *
 * El resolutor la sella en cada respuesta con la ref pedida y el dialecto que la atendió; el loop
 * la copia al mensaje `assistant` sin interpretarla. Es lo que hace que el transcript registre el
 * modelo exacto —presets y variantes de ruteo incluidos— y lo que cobró la ruta.
 */
export interface LlmTurn extends LlmServed {
  /** Ref exacta que pidió el consumidor en esa petición. */
  readonly model: ModelRef
  /** Dialecto registrado que la atendió (`openrouter-chat`, `openai-chat`, …). */
  readonly dialect: string
}

export interface Message {
  readonly role: "user" | "assistant" | "tool" | "system"
  readonly content: string
  readonly toolCallId?: string
  readonly name?: string
  readonly toolCalls?: readonly ToolCall[]
  /**
   * Estado del prompt (solo en mensajes `system`, M8).
   *
   * Es un parche de secciones con nombre: el primer commit declara las secciones completas y los
   * siguientes solo las que cambian; `null` retira una sección. El estado efectivo se obtiene
   * replegando todos los mensajes `system` del camino de la hoja, así que el prompt es durable y
   * replayable sin un registro nuevo en el `.jsonl`.
   */
  readonly sections?: Readonly<Record<string, string | null>>
  /**
   * Nombre de la contribución que emitió un mensaje de contexto durable (M8).
   *
   * Lo usan los plugins de contexto (`environment`, …) para identificarse: el contexto del modelo
   * conserva solo la última contribución de cada `source`, y tras una compactación el plugin la
   * vuelve a emitir si su contexto quedó fuera. No se escribe en mensajes de conversación.
   */
  readonly source?: string
  /** Uso del proveedor para el paso que produjo el mensaje (solo `assistant`, M8). */
  readonly usage?: TokenUsage
  /**
   * Resultado completo de la tool, como metadato de UI (D257, solo `tool`).
   *
   * No viaja al modelo: `content` lleva su proyección (`modelResult`) o el resultado completo cuando
   * la tool no declara ninguna. ACP, la CLI y el cliente web lo leen para conservar el diff cuando
   * el modelo solo recibe el resumen. Es aditivo y opcional: una sesión vieja no lo tiene.
   */
  readonly toolResult?: unknown
  /**
   * Superficie A2UI congelada que abrió el turno (solo `user`, corte 5, D296).
   *
   * La captura el cliente al enviar una acción de superficie y viaja con la acción. Es el snapshot
   * canónico de lo que la persona vio: los componentes finales, el data model final —con lo que
   * escribió— y la acción que lo congeló. Se escribe como campo aditivo del mensaje `user` que abre
   * el turno y **solo lo leen la UI y las tools**: no se envía al modelo, así que su tamaño no paga
   * el contexto del turno siguiente. El host lo valida al recibirlo; un arnés que no lo escriba o
   * no lo entienda lo ignora, como cualquier campo ausente.
   */
  readonly uiSnapshot?: unknown
  /**
   * Sobre de replay del proveedor (solo `assistant`, M1b).
   *
   * Lo escribe el dialecto en la respuesta y el loop lo copia al mensaje; el turno siguiente lo
   * reenvía solo si el dialecto y el modelo coinciden. Es estado opaco del proveedor, no contenido.
   */
  readonly replay?: LlmReplay
  /**
   * Procedencia del turno que produjo el mensaje (solo `assistant`, M3).
   *
   * La sella el resolutor con la ref pedida y el dialecto usado, y el dialecto aporta lo que el
   * proveedor reportó (proveedor servido, tier, coste e id de generación). Así el transcript
   * registra el string exacto —presets y variantes incluidos— sin que el agente lo interprete.
   */
  readonly turn?: LlmTurn
}

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

/**
 * Tool call que entrega un llamador externo al ejecutor de tools de la sesión (D295).
 *
 * No viene de una respuesta del modelo: lo produce un componente de la aplicación —una acción de
 * superficie A2UI es el primer caso— y el run manager lo apunta en el transcript como un turno más.
 * El `id` lo genera el llamador para correlacionar su resultado y su aprobación.
 */
export interface ExternalToolCall {
  readonly id: string
  readonly name: string
  readonly input: unknown
}

/**
 * Uso de tokens de un paso, tal como lo reporta el proveedor (M8).
 *
 * `input` y `output` son los campos universales de la API de chat; `total` es `input + output`
 * cuando el proveedor lo declara y `cachedInput`/`reasoning` son detalles opcionales. Rorqual no
 * calcula coste ni mantiene un catálogo de modelos: el uso es un dato del proveedor que se persiste
 * junto al mensaje del asistente.
 */
export interface TokenUsage {
  readonly input: number
  readonly output: number
  readonly total?: number
  readonly cachedInput?: number
  readonly reasoning?: number
}

/**
 * Medición del contexto de una sesión (M8).
 *
 * `contextTokens` es la mejor estimación del tamaño que tendrá la próxima petición: el uso medido
 * del último paso más la estimación de lo que vino después, o la estimación completa si el
 * proveedor no reportó uso. `limit` es la ventana declarada, cuando se conoce.
 */
export interface TokenMeasurement {
  /** Estimación del tamaño total del contexto, incluido el prompt y las tools. */
  readonly contextTokens: number
  /** Estimación de los mensajes `system` (el prompt). */
  readonly promptTokens: number
  /** Estimación de todos los mensajes. */
  readonly messagesTokens: number
  /** Estimación de los esquemas de tools que viajan en la petición. */
  readonly toolTokens: number
  /** Ventana declarada por el proveedor u opción, si se conoce. */
  readonly limit?: number
  /** Uso medido del último paso, cuando el proveedor lo reportó. */
  readonly lastUsage?: TokenUsage
}

/**
 * Medidor de tokens de la sesión (M8).
 *
 * Es una proyección de lo que ya está en el transcript: el uso del proveedor viaja en cada mensaje
 * `assistant` y la estimación de respaldo es 4 chars/token. No persiste contadores ni conoce coste.
 */
export interface TokenMeter {
  /** Medición del contexto que vería el modelo en la próxima petición. */
  measure(): TokenMeasurement
  /** Uso acumulado del historial completo (incluye lo compactado). */
  totals(): { readonly input: number; readonly output: number }
}

/** Superficie de una tool que ve el modelo: sin ejecución ni política de autorización. */
export interface ToolSummary {
  readonly name: string
  readonly description?: string
  readonly inputSchema?: unknown
}

/**
 * Cómo se expone una tool al modelo (M12).
 *
 * `direct` la lista desde el principio; `deferred` la mantiene fuera de `ToolSet.list()` hasta que
 * una política —`toolSearchComponent`— la hace visible con `ToolSet.expose`. La exposición es
 * estado de la sesión: no se persiste y un árbol derivado no la hereda.
 */
export type ToolExposure = "direct" | "deferred"

/**
 * Autorización que una tool declara necesaria para una llamada concreta (D90).
 *
 * La declara la tool —que es quien conoce su semántica— y la consume la política: `kind` agrupa la
 * operación (`shell`, `fs.write`, `web.mutate`, …), `summary` es lo que lee la persona que decide y
 * `details` el detalle opcional que el transporte muestra. `artifact`, cuando la operación instala
 * un artefacto, ata la aprobación a su `id@hash` y a su ámbito (P2 e I9 del modelo).
 */
export interface ToolApproval {
  readonly kind: string
  readonly summary: string
  readonly details?: unknown
  readonly artifact?: ApprovalArtifact
}

export interface ToolDefinition extends ToolSummary {
  /**
   * Exposición inicial de la tool; por defecto `direct`.
   *
   * Una tool `deferred` no viaja al modelo hasta que la sesión llama a `ToolSet.expose`; su
   * definición sigue en `definitions()` para que un árbol derivado no la pierda.
   */
  readonly exposure?: ToolExposure
  /**
   * Clasifica la llamada: devuelve la autorización que requiere, o `undefined` si esa llamada
   * concreta no la necesita.
   *
   * Es una función de `input` porque la necesidad depende de los argumentos —`http_fetch` solo pide
   * autorización si el método muta, por ejemplo—. Declarar `undefined` es **no pedir
   * autorización**, no una autorización implícita: lo que la tool no pide no pasa por el seam. Puede
   * ser asíncrona para calcular el hash del artefacto antes de pedir la decisión.
   */
  readonly approval?: (
    input: unknown,
  ) => ToolApproval | undefined | Promise<ToolApproval | undefined>
  /**
   * Dónde vive lo que la tool toca (M11).
   *
   * `seam` —por defecto—: la autorización viaja por el waterfall `tools.pre_execute` y el cuerpo es
   * puro sobre su input, así que un árbol derivado puede heredar la definición y decidir con su
   * propia política. `service`: el cuerpo autoriza o muta el estado del árbol que la registró —`fs`
   * al escribir y al anotar una lectura, `shell`, `web` al mutar, la instalación y `tool_search`
   * sobre el registro—, de modo que heredarla saltaría la política del subárbol. Un preset de
   * subagente no puede nombrarla (D198): la capacidad se monta en el árbol del hijo.
   */
  readonly authority?: "seam" | "service"
  /**
   * Proyección de lo que ve el modelo, cuando el resultado completo es demasiado grande (D257).
   *
   * `agent.ts` manda `stringifyResult(modelResult(result) ?? result)` al modelo y guarda el resultado
   * completo en `toolResult` del mensaje `tool`. Sin proyección, el modelo ve el resultado completo.
   */
  modelResult?(result: unknown): unknown
  execute(input: unknown, signal?: AbortSignal): unknown | Promise<unknown>
}

export interface ToolSet {
  /** Superficie para el modelo: nombre, descripción y esquema. Nunca la política ni la ejecución. */
  list(): readonly ToolSummary[]
  /**
   * Definiciones completas del registro vivo, con ejecución y política.
   *
   * Es la vista que necesita un árbol derivado para heredar las tools sin perder nada: el store de
   * sesiones copia estas definiciones al registro de cada sesión, y heredar solo `list()` perdería
   * la declaración de autorización de una tool registrada en el árbol raíz, que pasaría a
   * ejecutarse sin approval (falla abierto). Cada definición se entrega **copiada**, así que
   * mutarla no altera la entrada viva del registro.
   */
  definitions(): readonly ToolDefinition[]
  /**
   * Definición viva de una tool por nombre, copiada, o `undefined` si no está registrada.
   *
   * Es lo que el ciclo del agente necesita para aplicar `modelResult` sin copiar todo el registro en
   * cada llamada.
   */
  definition(name: string): ToolDefinition | undefined
  /**
   * Añade una tool al registro vivo y devuelve su retirada, que es idempotente.
   *
   * Registrar un nombre ya presente es un error de composición. La retirada se atribuye a la fiber
   * cediéndola como etapa del efecto (`yield ctx.tools.register(...)`), así que descargar el
   * componente que registró la tool la retira del registro (D87).
   */
  register(definition: ToolDefinition): () => void
  /**
   * Hace visibles tools `deferred` de este registro y devuelve los nombres que quedaron visibles.
   *
   * Es idempotente y solo actúa sobre nombres registrados; un nombre desconocido se ignora. No
   * decide *cuándo* exponer —eso es política de un componente— y el estado no se persiste: vive en
   * el registro de la sesión. Una tool `direct` ya es visible y también se devuelve.
   */
  expose(names: readonly string[]): readonly string[]
  /**
   * Ejecuta una tool.
   *
   * `callId` es el identificador que el proveedor dio a la llamada en este turno (M21.6). Viaja al
   * seam para que una aprobación se ate a **esa** llamada; es opcional porque una ejecución directa
   * —una prueba, un comando— no tiene turno detrás.
   */
  execute(
    name: string,
    input: unknown,
    signal?: AbortSignal,
    callId?: string,
  ): Promise<unknown>
}

/**
 * Un preset de subagente (M11).
 *
 * Declara la **capacidad** del hijo: las clases de operación que produce, las tools del padre que
 * hereda y el árbol que monta en la fase 2 —el prompt y las capacidades que autorizan en su propio
 * servicio, como `fs`—. La autoridad no se declara aquí: se hereda del padre (D193).
 */
export interface SubagentPreset {
  readonly name: string
  readonly description: string
  /** Clases de operación del preset; deben ser subconjunto de las del padre. */
  readonly kinds: readonly string[]
  /**
   * Nombres de tool del padre que el hijo hereda.
   *
   * Un nombre ausente del registro del padre, o una tool que autoriza en su propio servicio
   * (`authority: "service"`), es un error al resolver: la allowlist no es una promesa, es una
   * validación (D198).
   */
  readonly tools: readonly string[]
  /**
   * Árbol de la fase 2: se monta sobre el del hijo después de la autoridad.
   *
   * Lo que se monte aquí corre en el árbol del hijo, así que una capacidad que autoriza en su
   * servicio —`fs`— lee el `approval` del hijo y no el del padre. Sin `build`, el hijo solo lleva la
   * declaración de ámbito.
   */
  readonly build?: () => readonly Component[]
}

/**
 * Techo que el resolvedor aplica y que la capacidad no puede relajar.
 *
 * `mode` nombra la contención heredada, `kinds` acota los del preset y `approval` es la política
 * **efectiva** del padre, ya ligada a su sesión: el resolvedor la degrada y el hijo nunca pregunta
 * (D195).
 */
export interface AuthorityCeiling {
  readonly mode: ExecutionMode
  readonly kinds: readonly string[]
  readonly approval: ApprovalPolicy
}

/**
 * Lo que devuelve el resolvedor: un handle montable, no un árbol de componentes (D194).
 *
 * `tools` son los nombres que el hijo hereda del padre —ya validados—; el resto de su superficie la
 * registra `mount`.
 */
export interface ResolvedPreset {
  readonly name: string
  readonly kinds: readonly string[]
  readonly tools: readonly string[]
  /** Política del hijo: `allow` del padre o `deny`, nunca `ask` (D195). */
  readonly approval: ApprovalPolicy
  /**
   * Monta la fase 2 sobre el árbol del hijo y devuelve su retirada.
   *
   * `config` es el `SessionConfig` del hijo: un componente montado aquí puede necesitar su
   * identificador para autorizar, como `fs`.
   */
  mount(target: Context, config?: unknown): Promise<() => Promise<void>>
}

/**
 * Resuelve un preset contra un techo (D194).
 *
 * Es la costura que el nivel 3 reimplementaría con el loader sin que la capacidad cambie: la
 * capacidad nunca lee el registro de composiciones del proceso.
 */
export interface CompositionResolver {
  resolve(name: string, ceiling: AuthorityCeiling): ResolvedPreset
}

/** Opciones de una invocación de subagente (M11.2). */
export interface SubagentRequest {
  readonly prompt: string
  /** Preset que se monta; lo fija la tool que invoca, no el modelo (D199). */
  readonly preset: string
  readonly signal: AbortSignal
}

/**
 * Resultado terminal del hijo (M11.2).
 *
 * `error` y `aborted` no lanzan: el padre necesita el uso y el motivo para decidir qué hacer, y un
 * subagente que falla no puede tumbar el run que lo invocó.
 */
export interface SubagentResult {
  readonly output: string
  /** Totales del transcript del hijo, con la forma que devuelve `usageTotals`. */
  readonly usage?: { readonly input: number; readonly output: number }
  readonly stopReason: "completed" | "aborted" | "error" | "max-turns"
  readonly diagnostic?: string
}

/**
 * Servicio `subagent` (M11.2): corre un preset en un árbol hijo y devuelve su resultado.
 *
 * La tool lo consume; el modelo nunca ve los presets, el techo ni la política.
 */
export interface SubagentService {
  /** Presets que la entrada de composición declara, en orden. */
  readonly presets: readonly SubagentPreset[]
  run(request: SubagentRequest): Promise<SubagentResult>
}

/** Estado de una conexión MCP (M12). */
export type McpServerStatus = "idle" | "connecting" | "ready" | "failed" | "closed"

/** Resumen de un servidor MCP para la composición y la UI. */
export interface McpServerInfo {
  readonly serverName: string
  readonly status: McpServerStatus
  readonly toolCount: number
}

/**
 * Tool MCP descubierta, con su identidad ya resuelta.
 *
 * `rawName` es el nombre exacto del servidor y solo viaja en `tools/call`; `publicName` es el nombre
 * único que se registra en el `ToolSet`. `exposure` y `readOnly` los fija el operador en la
 * configuración del servidor: no se deduce de las anotaciones MCP, que las declara el servidor.
 */
export interface McpToolDescriptor {
  readonly serverName: string
  readonly rawName: string
  readonly publicName: string
  readonly description?: string
  readonly inputSchema: unknown
  readonly exposure: ToolExposure
  readonly readOnly: boolean
}

/**
 * Resultado crudo de `tools/call`.
 *
 * `content` se entrega tal como lo validó el cliente —bloques de texto, imagen, audio o recurso—;
 * la proyección a texto acotado es de la capa de tools, que es quien conoce el presupuesto del
 * transcript. `isError` lo declara el servidor y la capa de tools lo convierte en error de tool.
 */
export interface McpCallResult {
  readonly content: readonly unknown[]
  readonly structuredContent?: unknown
  readonly isError?: boolean
}

/**
 * Identidad de un modelo: la ruta (proveedor) y el string exacto que esa ruta entiende (D268).
 *
 * `provider` es el id de una ruta registrada —`openai`, `openai-compatible`, `openrouter`—, no una
 * marca; `model` no se normaliza: viaja tal cual, con sus variantes y presets, porque es el string
 * que el proveedor acepta. No hay eje de variantes: `modelo:free` es una entrada de catálogo y
 * `modelo:nitro` es el mismo modelo con otro orden de proveedores.
 */
export interface ModelRef {
  readonly provider: string
  readonly model: string
}

/**
 * Metadata resuelta de un modelo (D277).
 *
 * Es la **fuente única**: el catálogo del plugin la aporta campo a campo y `llm.model` es solo su
 * proyección (`name` y `contextWindow`). `provenance` dice de dónde salió cada campo, no el modelo
 * entero: `contextWindow: 200000 (openrouter)`. Sin dato, el campo queda ausente y nadie lo adivina.
 */
export interface ModelInfo {
  readonly ref: ModelRef
  /** Entrada de catálogo que resolvió la metadata; ausente cuando el plugin no tiene catálogo. */
  readonly catalogId?: string
  readonly contextWindow?: number
  readonly maxOutput?: number
  /** Dialectos que el modelo ofrece (`chat`, `responses`, `messages`); dato del proveedor. */
  readonly endpoints?: readonly string[]
  /** Parámetros por modelo que la ruta acepta (`reasoning.effort`, …); no son identidad. */
  readonly params?: Readonly<Record<string, unknown>>
  /** Modalidades de entrada que el modelo acepta (`text`, `image`, …); dato de catálogo (M2). */
  readonly inputModalities?: readonly string[]
  /** Soporte de tools; dato de catálogo, nunca un nombre de modelo (M2). */
  readonly supportsTools?: boolean
  /** Soporte de razonamiento; dato de catálogo (M2). */
  readonly supportsReasoning?: boolean
  /** Estado de la entrada (`stable`, `preview`, `deprecated`, …); dato de catálogo (M2). */
  readonly status?: string
  /** Fecha de publicación declarada por el catálogo (M2). */
  readonly releaseDate?: string
  /** Tarifa de referencia por millón de tokens, si la fuente la declara (M2, P55). */
  readonly cost?: Readonly<Record<string, number>>
  /** Procedencia por campo: qué fuente aportó cada valor. */
  readonly provenance?: Readonly<Record<string, string>>
  /**
   * Avisos que el plugin aporta al resolver el string exacto (M3).
   *
   * No son errores: una variante deprecada se sigue aceptando y aquí queda dicho. El kernel no los
   * interpreta; `--show` los publica. Un aviso ausente es lo normal.
   */
  readonly warnings?: readonly string[]
}

/**
 * Resolver de modelos de la raíz (D275).
 *
 * La raíz monta **`models`**, no `llm`: cada consumidor resuelve su modelo. El store lo hace al
 * abrir la sesión y `ask` al arrancar. `resolve` es síncrono porque el catálogo es dato ya cargado;
 * la credencial se resuelve al usar, no al resolver (D278).
 */
export interface ModelService {
  /** Ref que el despliegue declara como default; ausente cuando no hay ninguno configurado. */
  readonly default?: ModelRef
  /**
   * Qué configurar cuando no hay default (D275), con el vocabulario de este despliegue.
   *
   * La sesión abre igual y el primer mensaje falla con este texto: el kernel no sabe si el
   * despliegue usa `OPENAI_*` o una ruta local, así que el aviso lo aporta quien construye el
   * servicio. Sin él, el mensaje es genérico.
   */
  readonly missing?: string
  /** Catálogo navegable de todas las rutas registradas; no descubre modelos en red. */
  catalog(): readonly ModelInfo[]
  /**
   * Catálogo por ruta con su procedencia y el hash del snapshot vigente.
   *
   * Es lo que publica `providers list` (M0b): el operador ve qué ruta sirve qué modelos y de qué
   * snapshot salieron, sin tocar la red.
   */
  providers(): readonly ProviderCatalogInfo[]
  /**
   * Resuelve una ref a su `Llm` y su metadata; falla cerrado nombrando la ref.
   *
   * `options.dialect` es la elección explícita de la línea de comandos (M1a): manda sobre el
   * dialecto que declara la ruta. Un dialecto no registrado falla con `dialect_unsupported`; no hay
   * caída silenciosa al de la ruta.
   */
  resolve(
    ref: ModelRef,
    options?: ModelResolveOptions,
  ): { readonly llm: Llm; readonly info: ModelInfo }
  /**
   * Refresca el catálogo de una ruta contra el listado vivo (D279, M0b).
   *
   * Es explícito y nunca ocurre en el arranque. Baja, valida y persiste en `llm.cache`; si la red o
   * el esquema fallan, no escribe nada y conserva el snapshot anterior. La superficie no escribe:
   * solo llama a esto.
   */
  connect?(id: string): Promise<CatalogDiff>
}

/**
 * Elección explícita al resolver un modelo (M1a).
 *
 * `dialect` viene de `--dialect`; sin él, la ruta decide y el plugin puede resolver `auto`. La ref
 * no lleva el dialecto: no es parte de la identidad del modelo (D268).
 */
export interface ModelResolveOptions {
  readonly dialect?: string
}

/** Petición al modelo: transcript, superficie de tools, cancelación y modelo elegido. */
export interface LlmRequest {
  readonly messages: readonly Message[]
  readonly tools: readonly ToolSummary[]
  readonly signal?: AbortSignal
  /**
   * Modelo que esta petición pide (D275).
   *
   * Es la elección que el contrato no podía expresar. El `llm` atado a una sesión rellena la ref
   * cuando el consumidor no la pone; un consumidor que quiere otro modelo la nombra aquí.
   */
  readonly model?: ModelRef
  /**
   * Habilita la búsqueda web nativa del proveedor en esta petición (D327, respaldo de nivel 2).
   *
   * Solo se envía cuando la sesión no tiene backend propio de `web_search`, el `Llm` activo
   * declara `capabilities.webSearch === true` y `approval` autorizó la clase `web.search`.
   */
  readonly webSearch?: LlmWebSearchOptions
}

/** Opciones portables para la búsqueda web nativa del proveedor (D327). */
export interface LlmWebSearchOptions {
  /** Tope sugerido de resultados que el dialecto traduce cuando su API lo admite. */
  readonly maxResults?: number
  /** Lista opcional de dominios permitidos para la búsqueda del proveedor. */
  readonly allowedDomains?: readonly string[]
}

/** Capacidades de servidor que un `Llm` declara soportar en su ruta y modelo activos (D327). */
export interface LlmCapabilities {
  /** `true` si la ruta y el modelo activos soportan búsqueda web nativa en el servidor. */
  readonly webSearch?: boolean
}

/** Metadata que un proveedor declara sobre el modelo activo (M8). */
export interface LlmModelInfo {
  /** Nombre del modelo, si el proveedor lo conoce. */
  readonly name?: string
  /** Ventana de contexto en tokens, si el proveedor la declara. */
  readonly contextWindow?: number
}

export interface Llm {
  /** Metadata del modelo activo; la ventana permite decidir cuándo compactar. */
  readonly model?: LlmModelInfo
  /** Capacidades de servidor declaradas por el dialecto para la ruta y modelo activos (D327). */
  readonly capabilities?: LlmCapabilities
  complete(input: LlmRequest): Promise<LlmResponse>
  /**
   * Versión incremental de `complete` (M1).
   *
   * Entrega texto a medida que el proveedor lo produce y termina con un único evento `done` que
   * lleva la respuesta agregada, tool calls incluidos. **Los deltas son transporte**: el loop no los
   * persiste y sigue apuntando el mensaje final como siempre, así que el transcript y el replay no
   * cambian.
   *
   * Es opcional a propósito: un `Llm` que solo sabe responder entero sigue siendo válido y el loop
   * cae a `complete`. El contrato no convierte el streaming en un requisito de portabilidad, solo en
   * la forma preferida cuando el proveedor la ofrece. Un stream sin `done`, con más de uno o con un
   * evento desconocido es un defecto del proveedor y el loop falla cerrado.
   */
  stream?(input: LlmRequest): AsyncIterable<LlmStreamEvent>
}

export interface LlmResponse {
  readonly content?: string | null
  readonly toolCalls?: readonly ToolCall[]
  /** Uso de tokens reportado por el proveedor para este paso (M8). */
  readonly usage?: TokenUsage
  /**
   * Sobre de replay que el dialecto produce para el turno siguiente (M1b).
   *
   * El loop lo copia al mensaje `assistant` sin interpretarlo. Sin sobre, no hay estado de
   * razonamiento que reenviar y el modelo continúa sin él.
   */
  readonly replay?: LlmReplay
  /**
   * Lo que la ruta reportó del paso servido (M3).
   *
   * Lo aporta el dialecto; el resolutor lo sella en `turn` junto con la ref y el dialecto, así que
   * un dialecto de terceros no puede falsear de qué modelo viene la respuesta.
   */
  readonly served?: LlmServed
  /**
   * Procedencia del turno, sellada por el resolutor (M3).
   *
   * El loop la copia al mensaje `assistant` sin interpretarla; el dialecto no la elige.
   */
  readonly turn?: LlmTurn
}

/** Evento de `Llm.stream`: un delta de texto o el cierre con la respuesta agregada. */
export type LlmStreamEvent =
  | { readonly type: "content"; readonly text: string }
  | { readonly type: "done"; readonly response: LlmResponse }

/**
 * Referencia a una credencial, nunca un valor (D281).
 *
 * Se resuelve en el orden declarado por los campos —almacén, archivo, entorno— y gana el primero
 * que exista; un valor vacío cuenta como ausente. El contrato la declara desde M0a; la resolución y
 * el almacén llegan en M0c.
 */
export interface CredentialRef {
  /** Nombre en el almacén del harness (`<home>/credentials.json`). */
  readonly store?: string
  /** Archivo montado por el despliegue; `key` selecciona una entrada de un JSON plano. */
  readonly file?: Readonly<{ path: string; key?: string }>
  /** Variables de entorno, en orden de precedencia. */
  readonly env?: readonly string[]
}

/**
 * Entrada de catálogo que aporta un plugin de proveedor.
 *
 * En M0a es una tabla estática; en M2 la respalda un snapshot pineado y `connect`. La metadata se
 * resuelve campo a campo: el proveedor gana sobre models.dev y el operador sobre los dos.
 */
export interface ModelCatalogEntry {
  /** Id exacto que el proveedor entiende; es también el `catalogId` de la referencia. */
  readonly id: string
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly endpoints?: readonly string[]
  readonly params?: Readonly<Record<string, unknown>>
  /** Campos que el proveedor no entrega y models.dev puede completar (M2). */
  readonly inputModalities?: readonly string[]
  readonly supportsTools?: boolean
  readonly supportsReasoning?: boolean
  readonly status?: string
  readonly releaseDate?: string
  readonly cost?: Readonly<Record<string, number>>
  readonly provenance?: Readonly<Record<string, string>>
}

/**
 * Mapping de ids de una ruta a models.dev (M2).
 *
 * `provider` es la clave del proveedor en models.dev. `canonical` traduce un alias del proveedor al
 * id canónico; sin mapping o sin coincidencia, models.dev no completa nada.
 */
export interface ModelsDevMapping {
  readonly provider: string
  canonical?(id: string): string
}

/**
 * Fuente de catálogo de un plugin de proveedor.
 *
 * `entryFor` es la regla del plugin para mapear el string exacto a una entrada —OpenRouter conserva
 * su variante de catálogo y descarta las de ruteo—. Sin `entryFor`, el id del modelo es el de la
 * entrada. Un modelo que necesita una entrada y no la tiene falla cerrado: no se adivina.
 */
export interface ModelCatalogSource {
  readonly entries: readonly ModelCatalogEntry[]
  /**
   * Id de catálogo que corresponde al string exacto, o `undefined` si el plugin acepta el modelo
   * **sin metadata** (M3: un preset de OpenRouter no se lista y no aporta ventana).
   *
   * Sin `entryFor`, el id del modelo es el de la entrada. Devolver un id que no existe falla
   * cerrado con `unknown_model`: una variante de catálogo ausente no cae al modelo base. Devolver
   * `undefined` solo vale para strings que el plugin sabe resolver por otra vía; el kernel no
   * inventa una entrada y la respuesta viaja con la metadata vacía.
   */
  entryFor?(model: string): string | undefined
  /**
   * Avisos del plugin para un string exacto (M3): variantes deprecadas, presets que pueden traer
   * tools, etc. No son errores y no cambian la resolución; `--show` los publica.
   */
  warnings?(model: string): readonly string[]
  /**
   * Completa una entrada **descubierta** con la metadata que el plugin conoce para ese id (M1c).
   *
   * El listado vivo trae ids, no capacidades, y un snapshot no se refresca solo: las filas que el
   * paquete aprende después del `connect` no llegarían a la resolución. `enrich` rellena esos
   * huecos campo a campo —la entrada descubierta gana— sin cambiar el id ni agregar entradas: el
   * catálogo sigue siendo lo que el proveedor listó. Es idempotente sobre una entrada pineada.
   */
  enrich?(entry: ModelCatalogEntry): ModelCatalogEntry
  /**
   * Cómo mapear los ids del proveedor a models.dev (M2).
   *
   * Sin mapping, models.dev no completa nada: un id que no coincide no se adivina. `canonical`
   * traduce un alias del proveedor al id canónico de models.dev.
   */
  readonly modelsDev?: ModelsDevMapping
  /** Procedencia global del snapshot pineado (`providers/openai@0.1.0`, `models.dev@2026-11`, …). */
  readonly provenance?: string
  /** Hash del snapshot pineado, si el plugin lo trae; `providers list` lo publica. */
  readonly hash?: string
}

/**
 * Ruta (proveedor): endpoint, credencial y defaults (D265).
 *
 * `id` es lo que viaja en `ModelRef.provider`. `baseUrl` y `credential` son opcionales porque una
 * ruta local (vLLM, Ollama) puede no tener endpoint por defecto y una API pública puede no pedir
 * clave; sin credencial declarada no se inyecta ninguna. `defaults.body` y `defaults.params` son del
 * dialecto: la ruta no traduce, solo ambienta.
 */
export interface RoutePreset {
  readonly id: string
  /** Dialecto registrado que sabe hablar esta ruta; `"auto"` lo resuelve el plugin (M1a). */
  readonly dialect: string
  readonly baseUrl?: string
  readonly credential?: CredentialRef
  /**
   * Endpoints que la ruta habla, cuando el preset lo sabe (M1c).
   *
   * Ausente, los declara la metadata del modelo. Una ruta `openai-compatible` solo habla chat
   * completions aunque el id figure en la tabla del proveedor; un dialecto automático intersecta
   * los dos —la ruta puede ofrecer menos que el modelo, nunca más— y la elección explícita de
   * dialecto sigue mandando.
   */
  readonly endpoints?: readonly string[]
  /** Headers no secretos que la ruta agrega siempre. */
  /** Header y esquema con los que se inyecta la credencial; por defecto `Bearer` en `authorization`. */
  readonly auth?: Readonly<{ readonly header?: string; readonly scheme?: "bearer" | "raw" }>
  readonly headers?: Readonly<Record<string, string>>
  readonly defaults?: Readonly<{
    readonly params?: Readonly<Record<string, unknown>>
    readonly body?: Readonly<Record<string, unknown>>
    readonly timeoutMs?: number
  }>
}

/** Lo que un dialecto recibe para construir el `Llm` de una ref ya resuelta. */
export interface DialectContext {
  readonly ref: ModelRef
  readonly info: ModelInfo
  readonly route: RoutePreset
  /**
   * Transporte del kernel (M0b, M1a).
   *
   * Es el único camino de red del dialecto: acota el origen, inyecta la credencial y aplica timeout
   * y abort. Ausente si el host no aporta red; un dialecto que lo necesita falla cerrado.
   */
  readonly transport?: LlmTransport
}

/**
 * Protocolo (dialecto): sabe traducir un turno al cable de una familia de APIs.
 *
 * En M0a el dialecto construye el `Llm` directamente, porque el transporte todavía no existe; M0b
 * agrega el compositor HTTP común (`request`/`frames`/`finish` sobre `llm.transport`) y los dialectos
 * de primera parte pasan a usarlo. La propiedad que importa ya vale: el dialecto recibe la ruta y la
 * metadata resueltas, no una credencial ni un `fetch` global.
 */
export interface LlmDialect {
  readonly id: string
  create(context: DialectContext): Llm
}

/**
 * Lo que un plugin de proveedor aporta al kernel (D266).
 *
 * El plugin es un `Component` que consume los registros y llama a `add`; `id` es su namespace, el
 * que asocia las rutas a su catálogo. El kernel no conoce ninguno de estos valores: solo el
 * mecanismo de registrarlos y resolverlos.
 */
export interface ProviderContribution {
  readonly id: string
  readonly dialects?: readonly LlmDialect[]
  readonly routes?: readonly RoutePreset[]
  readonly catalog?: ModelCatalogSource
  /**
   * Baja el listado vivo de la ruta y lo entrega como entradas de catálogo (M0b, D279).
   *
   * El plugin usa `llm.transport` (nunca `fetch`): así el origen queda acotado y la credencial la
   * inyecta el kernel. El plugin **no escribe**: el kernel valida, calcula el hash, diffea y
   * persiste en `llm.cache`; un fallo de red o de esquema no toca el snapshot anterior.
   */
  connect?(context: ProviderConnectContext): Promise<ProviderConnectResult>
}

/** Resultado del listado vivo de un plugin: las entradas y, si el proveedor lo da, su `etag`. */
export interface ProviderConnectResult {
  readonly entries: readonly ModelCatalogEntry[]
  readonly etag?: string
  /** Procedencia de las entradas conectadas; por defecto `connect`. */
  readonly provenance?: string
}

/** Lo que recibe `connect` de un plugin. */
export interface ProviderConnectContext {
  readonly provider: string
  readonly route: RoutePreset
  /** Transporte del kernel; ausente si el host no aporta red, y el plugin falla cerrado. */
  readonly transport?: LlmTransport
  /** Almacén namespaced del kernel; ausente sin home. */
  readonly cache?: LlmCache
  /** Snapshot vigente del que sale el diff; pineado o conectado. */
  readonly snapshot?: CatalogSnapshot
}

/** Snapshot de catálogo con su procedencia y su hash; es lo que se persiste en `llm.cache`. */
export interface CatalogSnapshot {
  readonly provider: string
  readonly route: string
  readonly fetchedAt: string
  readonly etag?: string
  readonly hash: string
  readonly provenance?: string
  readonly entries: readonly ModelCatalogEntry[]
}

/** Vista de una ruta para `providers list`. */
export interface ProviderCatalogInfo {
  readonly route: string
  readonly dialect: string
  readonly baseUrl?: string
  /** `pinned` es el snapshot del paquete; `connected`, el refrescado; `deployment`, una tabla fija. */
  readonly source: "pinned" | "connected" | "deployment" | "none"
  readonly hash?: string
  readonly fetchedAt?: string
  /**
   * Referencia de credencial de la ruta (M0c).
   *
   * Es la referencia, nunca el valor: `providers list` la usa para decir si está configurada y de
   * dónde viene. Ausente si la ruta no declara credencial.
   */
  readonly credential?: CredentialRef
  readonly models: readonly ModelInfo[]
}

/** Diferencia entre el snapshot vigente y el conectado (D279). */
export interface CatalogDiff {
  readonly provider: string
  readonly hash: string
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly changed: readonly CatalogChange[]
}

/** Un modelo que cambió de metadata; `fields` nombra los campos que se movieron. */
export interface CatalogChange {
  readonly id: string
  readonly fields: readonly string[]
}

/** Framing que el transporte sabe entregar (M0b). `aws-eventstream` llega con Bedrock (M4/P50). */
export type TransportFraming = "sse" | "ndjson" | "json"

/** Un frame ya separado del cable; el dialecto lo traduce. */
export interface TransportFrame {
  readonly data: string
  readonly event?: string
  readonly id?: string
}

/**
 * Petición del transporte: todo lo que el kernel necesita para no dejar salir del origen.
 *
 * `route` es obligatoria porque la guarda de origen y la credencial salen de ella. El cuerpo es
 * opaco: el transporte no lo interpreta ni lo audita.
 */
export interface TransportRequest {
  readonly route: RoutePreset
  readonly url: string
  readonly method?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string | Uint8Array
  readonly framing: TransportFraming
  readonly model?: ModelRef
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
  /** Orígenes auxiliares que la ruta declara para esta petición. */
  readonly origins?: readonly string[]
}

/** Respuesta del transporte: estado, headers y un iterador de frames. */
export interface TransportResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string>>
  frames(): AsyncIterable<TransportFrame>
  /**
   * Cuerpo de un error HTTP (solo no 2xx), ya recortado.
   *
   * Lo lee el transporte para diagnóstico; un fallo de streaming no entrega frames, así que sin
   * esto el observador del despliegue recibía el estado 400 con el cuerpo vacío. Nunca se publica
   * en la proyección ni en el error del run.
   */
  readonly errorBody?: string
}

/**
 * Transporte HTTP del kernel (D280).
 *
 * Exige mismo origen con el `baseUrl` de la ruta, inyecta la credencial resuelta por referencia,
 * aplica timeout y abort, ofrece framing y **no reintenta**. Escribe una línea de auditoría por
 * petición —ruta, origen, modelo, estado— sin el cuerpo.
 */
export interface LlmTransport {
  send(request: TransportRequest): Promise<TransportResponse>
}

/** Resuelve una credencial por referencia; `undefined` si ninguna de sus fuentes existe (M0c). */
export type CredentialResolver = (ref: CredentialRef) => Promise<string | undefined>

/**
 * Almacén namespaced de snapshots (M0b).
 *
 * Un artefacto no toca el filesystem: recibe este servicio. El kernel lo monta desde un puerto del
 * host y cada plugin escribe bajo su namespace.
 */
export interface LlmCache {
  read(namespace: string, key: string): Promise<Uint8Array | undefined>
  write(namespace: string, key: string, bytes: Uint8Array): Promise<void>
  remove(namespace: string, key: string): Promise<void>
}

/** Registro de dialectos (`llm.dialects`); un id repetido falla, no gana el último. */
export interface LlmDialects {
  add(dialect: LlmDialect): () => void
  get(id: string): LlmDialect | undefined
  list(): readonly LlmDialect[]
}

/** Registro de rutas (`llm.routes`); un id repetido falla con `duplicate_route`. */
export interface LlmRoutes {
  add(route: RoutePreset): () => void
  get(id: string): RoutePreset | undefined
  list(): readonly RoutePreset[]
}

/** Registro de catálogos por plugin (`llm.catalog`). */
export interface LlmCatalog {
  /** Registra el catálogo y, si el plugin sabe, su `connect`; devuelve la retirada de ambos. */
  add(
    provider: string,
    source: ModelCatalogSource,
    connect?: ProviderContribution["connect"],
  ): () => void
  get(provider: string): ModelCatalogSource | undefined
  /** `connect` del plugin que declaró ese catálogo; `undefined` si no lo aporta. */
  getConnect(provider: string): ProviderContribution["connect"] | undefined
  list(): readonly { readonly provider: string; readonly source: ModelCatalogSource }[]
}

export interface Session {
  /** Transcript completo del camino de la hoja: lo que se muestra y lo que se audita. */
  messages(): readonly Message[]
  append(message: Message): void | Promise<void>
  /**
   * Contexto **que ve el modelo** (M8), cuando el store lo deriva del transcript.
   *
   * Aplica el corte de la última compactación y conserva solo la última contribución de cada
   * `source`; el prompt y los demás mensajes del camino se conservan. Un `Session` sin este método
   * —el de memoria, por ejemplo— usa `messages()` como contexto, que es el comportamiento anterior.
   */
  context?(): readonly Message[]
  /**
   * Árbol de entradas de la sesión (M9), cuando el store lo conoce.
   *
   * Lo consume la compactación para elegir un corte exacto (`firstKeptEntryId`); el store valida el
   * corte antes de escribirlo. Un `Session` sin árbol —el de memoria— no puede compactar.
   */
  entries?(): readonly SessionEntryInfo[]
  /**
   * Última compactación del camino de la hoja (M9), cuando el store la conoce.
   *
   * Es la lectura que necesita la compactación para consolidar el resumen previo y la que expone la
   * vista; no monta nada.
   */
  compaction?(): CompactionInfo | undefined
}

/** Sección del prompt, con nombre y orden (M8). */
export interface PromptSection {
  /** Nombre estable, `[a-z][a-z0-9_-]*`. Un duplicado en la sesión es un error de composición. */
  readonly name: string
  /** Posición de render; menor va antes. Empates se ordenan por nombre. */
  readonly order: number
  /** Texto fijo o función evaluada en cada ensamblado (para contenido que depende de la sesión). */
  readonly text: string | (() => string)
  /**
   * Si es `false`, el texto se renderiza sin la etiqueta `<name>…</name>`.
   *
   * Las secciones etiquetadas permiten que el modelo relacione un cambio posterior con la sección
   * que lo originó; una sección sin etiqueta es prosa continua (equivalente al `preamble` de pi).
   */
  readonly tag?: boolean
}

/**
 * Contexto durable que un plugin aporta al modelo como mensaje `user` (M8).
 *
 * No es una sección del system prompt: se apoda como un mensaje propio, con `source`, y el contexto
 * derivado conserva la última contribución de cada nombre. Es el mecanismo de `time-context` de DSH
 * y el que permite refrescar la fecha sin reescribir el prompt.
 */
export interface PromptContribution {
  readonly name: string
  readonly order: number
  readonly text: () => string
}

/** Estado efectivo del prompt, para transporte y pruebas. */
export interface PromptSnapshot {
  readonly sections: readonly {
    readonly name: string
    readonly order: number
    readonly text: string
  }[]
  readonly contributions: readonly {
    readonly name: string
    readonly order: number
    readonly text: string
  }[]
  /** Prompt completo renderizado: contenido + secciones etiquetadas, en orden. */
  readonly text: string
}

/**
 * Registro del prompt de la sesión (M8).
 *
 * Cualquier componente de la sesión puede registrar secciones y contextos; la retirada se atribuye
 * a la fiber del componente cediendo el inverso como etapa del efecto, igual que `tools.register`
 * (D87). `prepare()` ensambla, diffea contra el historial y confirma el cambio en el log de forma
 * idempotente; lo llama el agent loop antes de cada petición.
 */
export interface PromptService {
  /** Registra una sección; devuelve su retirada idempotente. */
  section(section: PromptSection): () => void
  /** Registra un contexto durable; devuelve su retirada idempotente. */
  context(contribution: PromptContribution): () => void
  /** Ensambla y confirma en el log lo que haya cambiado. Idempotente: sin cambios no escribe. */
  prepare(): Promise<void>
  /** Estado efectivo actual, sin escribir nada. */
  snapshot(): PromptSnapshot
}

/** Opciones de una ejecución del agente. */
export interface AgentRunOptions {
  readonly signal?: AbortSignal
  /**
   * Observa el texto del modelo mientras llega (M1).
   *
   * Es un gancho de transporte, no del transcript: el mensaje final se apunta igual y los deltas no
   * se persisten. El loop lo llama en orden y de forma sincrónica; un fallo del observador se
   * propaga al run, porque quien lo pasa es dueño de su efecto.
   */
  readonly onTextDelta?: (text: string) => void
  /**
   * Superficie A2UI congelada del turno (corte 5, D296).
   *
   * El loop la escribe como campo aditivo del mensaje `user` que abre el turno y **no la
   * interpreta**: el llamador ya la validó. Es la misma pieza que `ExternalTurnOptions.uiSnapshot`,
   * para que el turno del agente y el del tool externo apunten la superficie igual. No se envía al
   * modelo: los dialectos construyen sus peticiones con los campos de contenido.
   */
  readonly uiSnapshot?: unknown
}

export interface Agent {
  run(input: string, options?: AgentRunOptions): Promise<string>
}

export interface SessionInfo {
  readonly id: string
  readonly createdAt: string
  /**
   * Workspace con el que nació la sesión (v3, D119).
   *
   * Es una ruta registrada tal cual la pasó el entrypoint, no una clave de almacenamiento: agrupar
   * es una proyección y una sesión sin este campo —v0 a v2, o un entrypoint que no lo declara— se
   * muestra **sin agrupar** y se lee igual. Renombrar el directorio no cambia el historial;
   * reutilizar la ruta no adopta nada en silencio.
   */
  readonly workspace?: string
  /**
   * Perfil con el que nació la sesión (v6, D158).
   *
   * Es **metadata informativa**: se graba al crear para reportar con qué perfil nació, pero no
   * impone el montaje. Qué perfil se monta lo decide el lanzamiento, y el conjunto vigente del
   * perfil es la verdad: ya no hay generación que reproducir. Falta en las sesiones sin perfil.
   */
  readonly profile?: string
  /**
   * Modelo grabado en la cabecera (v7, D276).
   *
   * Reabrir usa esta ref, no el default vigente: una sesión conserva el modelo con el que corrió y
   * falla cerrada si su ruta ya no está registrada. Falta en sesiones anteriores a v7 y en las que
   * nacieron sin ninguna fuente de selección.
   */
  readonly model?: ModelRef
  /**
   * Hash del snapshot de catálogo de la ruta al crear la sesión (v7, D276).
   *
   * Es metadata: permite notar que la metadata del modelo cambió al reabrir, sin reescribir nada.
   */
  readonly catalog?: string
  /**
   * Sesión visible pero no ejecutable porque su modo supera el techo del despliegue (D324).
   *
   * El `.jsonl` no se modifica: el bloqueo es una política del proceso vigente. `list` y `view`
   * lo publican y `delete` sigue funcionando; `open`, `run`, `reload`, `fork` y `clone` fallan
   * cerrados con `mode_exceeds_ceiling`.
   */
  readonly blocked?: SessionBlocked
}

/** Motivo por el que una sesión existente no puede abrirse bajo el techo vigente (D324). */
export interface SessionBlocked {
  readonly reason: "mode_exceeds_ceiling"
  readonly mode: ExecutionMode
  readonly ceiling: ExecutionMode
}

/** Frontera de compactación vigente de una sesión (M9). */
export interface CompactionInfo {
  readonly summary: string
  /** Primera entrada que se conserva; `null` conserva solo el resumen. */
  readonly firstKeptEntryId: string | null
  /** Tokens estimados del contexto antes de compactar. */
  readonly tokensBefore: number
}

/** Motivo de una compactación: pedida por la persona o disparada por el umbral. */
export type CompactionReason = "manual" | "threshold"

/**
 * Petición que atraviesa el waterfall `context.before_compact` (M9).
 *
 * Un observador puede devolver la petición con `result` para reemplazar el resumen y el corte, o
 * vetarla para cancelar. `messages` es la conversación que se resumiría, sin el prompt ni los
 * contextos durables.
 */
export interface CompactionRequest {
  readonly sessionId: string
  readonly reason: CompactionReason
  readonly messages: readonly Message[]
  readonly tokensBefore: number
  /** Corte que propone el backend; un observador puede reutilizarlo en su `result`. */
  readonly firstKeptEntryId: string | null
  readonly instructions?: string
  readonly result?: {
    readonly summary: string
    /** Corte propio; si falta se usa el que propuso el backend. */
    readonly firstKeptEntryId?: string | null
  }
}

/** Registro que el store persiste al cerrar una compactación (M9). */
export interface CompactionAudit extends CompactionInfo {
  readonly sessionId: string
  readonly reason: CompactionReason
  /** Uso de la llamada de resumen, cuando el proveedor lo reportó. */
  readonly usage?: TokenUsage
}

/** Resultado de una operación de compactación. */
export interface CompactionOutcome {
  readonly status: "completed" | "skipped" | "failed"
  readonly reason?: string
  readonly firstKeptEntryId?: string | null
  readonly tokensBefore?: number
  readonly summary?: string
}

/** Estado del servicio de compactación de la sesión. */
export interface CompactionStatus {
  readonly enabled: boolean
  readonly contextTokens: number
  readonly limit?: number
  readonly threshold?: number
  readonly compaction?: CompactionInfo
}

/**
 * Servicio de compactación de la sesión (M9).
 *
 * `compact` es la puerta manual (CLI y HTTP) y `maybeCompact` la que llama el loop entre turnos;
 * devuelve `undefined` cuando no había nada que decidir. `status` es la vista que consume el
 * transporte para mostrar el umbral y la última compactación.
 */
export interface CompactionService {
  compact(options?: { readonly instructions?: string }): Promise<CompactionOutcome>
  maybeCompact(): Promise<CompactionOutcome | undefined>
  status(): CompactionStatus
}

/** Uso de tokens de una sesión, tal como lo proyecta la vista (M8). */
export interface SessionUsage {
  /** Estimación del contexto actual (lo que vería el modelo en la próxima petición). */
  readonly contextTokens: number
  /** Uso de entrada acumulado del historial completo. */
  readonly inputTokens: number
  /** Uso de salida acumulado del historial completo. */
  readonly outputTokens: number
  /** Ventana declarada, cuando el store la conoce. */
  readonly limit?: number
}

/** Sesión en una lista agrupada por workspace (M6). */
export interface SessionSummary extends SessionInfo {
  readonly status: SessionStatus
}

/**
 * Grupo de sesiones por workspace (M6).
 *
 * `workspace: null` es el grupo **sin agrupar**: lo forman las sesiones v0–v2 y las que el
 * entrypoint no declaró. Agrupar es una proyección del registro de la cabecera, no una jerarquía del
 * almacenamiento (D119): una ruta reutilizada por otro proyecto agrupa historial ajeno, de forma
 * visible, hasta que exista la cuenta explícita de workspace.
 */
export interface WorkspaceGroup {
  readonly workspace: string | null
  readonly sessions: readonly SessionSummary[]
}

/**
 * Proyección de una sesión para los transportes (M6).
 *
 * Reúne lo que un cliente necesita para pintar y reanudar un run sin conocer la composición de la
 * sesión: historial, estado, aprobaciones pendientes y la marca del stream. `service(key)` deja de
 * ser el camino del transporte y queda como escape interno del store. No monta la sesión: si no
 * está abierta, `approvals` y `approvalScopes` vienen vacíos porque no hay servicio vivo que
 * consultar, y una lectura no debe materializarla.
 */
export interface SessionView extends SessionInfo {
  /** Modo efectivo de la sesión; el que el store validó, no el que se pidió al crearla. */
  readonly mode: ExecutionMode
  readonly status: SessionStatus
  readonly messages: readonly Message[]
  /**
   * Marca de unión con el stream: el cliente abre `events?since=lastSeq` y no pierde los eventos
   * publicados entre la lectura y la suscripción.
   */
  readonly lastSeq: number
  /** Solicitudes de autorización pendientes de la sesión montada; vacío si no lo está. */
  readonly approvals: readonly ApprovalRequest[]
  /** Ámbitos de decisión aplicables (`once`, y `workspace` si hay almacén de reglas). */
  readonly approvalScopes: readonly ApprovalScope[]
  /**
   * Modo de autorización de la sesión montada: `ask` publica una solicitud por clase y `auto`
   * concede sin preguntar. Se omite si la sesión no está montada —no hay servicio que leer— y el
   * cliente lo usa para decir en qué modo está.
   */
  readonly approvalMode?: "ask" | "auto"
  /**
   * Reporte de contención del modo registrado. Se omite si este binario no tiene backend para ese
   * modo: la sesión se lista, pero abrirla falla cerrado. Es el reporte serializable, no el
   * servicio del árbol: la vía de un transporte no lleva funciones.
   */
  readonly containment?: ContainmentReport
  /** Uso de tokens proyectado del historial y del contexto actual (M8). */
  readonly usage?: SessionUsage
  /** Última compactación del camino de la hoja (M9), si la hay. */
  readonly compaction?: CompactionInfo
  /**
   * Prompt replegado del historial (M8), sin montar la sesión.
   *
   * Es la lectura que necesitan los transportes para mostrar las instrucciones efectivas; se omite
   * si la sesión no tiene prompt.
   */
  readonly prompt?: {
    readonly sections: readonly { readonly name: string; readonly text: string }[]
    readonly text: string
  }
}

/** Sesión cuyo `.jsonl` no se pudo leer y quedó apartado del conjunto activo. */
export interface QuarantinedSession {
  readonly id: string
  /** Nombre del archivo en cuarentena, relativo al directorio de sesiones. */
  readonly file: string
  readonly error: string
}

/**
 * Una entrada del `.jsonl` vista como nodo del árbol de la sesión.
 *
 * `id`/`parentId` son el enlace que hace ramificable el archivo: la primera entrada de la rama tiene
 * `parentId: null` y cada una apunta a una anterior. Un mensaje y una operación auditada son entradas
 * del mismo árbol, así que una operación también puede ser el punto de corte de un fork.
 *
 * Se expone la entrada —no solo el id— porque el transporte necesita mostrar qué rama elige la
 * persona antes de bifurcar; en una sesión v0/v1 los ids son sintéticos y estables, asignados al
 * migrar.
 */
export interface SessionEntryInfo {
  readonly id: string
  readonly parentId: string | null
  readonly message?: Message
  readonly operation?: OperationMetadata
  /** Aprobación resuelta que quedó registrada en el árbol (M4a). */
  readonly approval?: ApprovalAudit
  /** Frontera de compactación registrada en el árbol (M9). */
  readonly compaction?: CompactionInfo
  /** Despliegue de una extensión de perfil registrado en el árbol (M16.2). */
  readonly extensionDeploy?: ExtensionDeployInfo
}

export interface ManagedSession extends SessionInfo {
  readonly session: Session
  readonly agent: Agent
  readonly tools: ToolSet
  onMessage(listener: (message: Message) => void): () => void
  /**
   * Árbol de entradas de la sesión montada, en orden de append.
   *
   * Es la vista viva de lo que el store escribe: incluye la auditoría y los mensajes, y la última
   * entrada es la hoja sobre la que se seguiría escribiendo.
   */
  entries(): readonly SessionEntryInfo[]
  /**
   * Resuelve un servicio publicado por la composición de la sesión; `undefined` si no está.
   *
   * Los transportes viven en el árbol raíz y necesitan hablar con capacidades que se montan por
   * sesión —el `approval` de la 6.2 es el primer caso—, pero el árbol de la sesión es privado del
   * store. Esta lectura es esa puerta: no monta nada (si el servicio no está, la sesión ya estaba
   * construida y su composición no lo publica) y no expone el `Context`, solo el valor pedido.
   */
  service<K extends string>(key: K): K extends keyof Services ? Services[K] : unknown
  dispose(): Promise<void>
}

/**
 * Servidor MCP que un cliente asocia a una sesión (M23).
 *
 * Es la forma **mínima y neutra** del transporte: nombre local, comando, argumentos y entorno. La
 * capacidad MCP la traduce a su `McpServerConfig` y monta un catálogo por sesión. No se persiste
 * nunca —`env` es credencial y todo cambia por arranque—, así que una sesión cuyo cliente no los
 * reenvíe simplemente no tiene MCP.
 */
export interface SessionMcpServer {
  /** Identidad local del servidor; `[A-Za-z0-9_-]{1,32}`, como en el catálogo MCP. */
  readonly name: string
  readonly command: string
  readonly args?: readonly string[]
  readonly env?: Readonly<Record<string, string>>
}

/** Opciones del alta de una sesión (M3, M2 v3). */
export interface SessionCreateOptions {
  /**
   * Modelo con el que nace esta sesión (D275). Sin valor, se usa el del `SessionStoreOptions`.
   *
   * Es la ref que la sesión monta: el `llm` de su árbol queda atado a ella y rellena
   * `LlmRequest.model` cuando el consumidor no lo pone.
   */
  readonly model?: ModelRef
  /**
   * Modo de ejecución de esta sesión. Sin valor, se usa el del `SessionStoreOptions` (por defecto
   * `full`). El `containment` de la composición lo valida y falla cerrado si no puede aplicarlo.
   */
  readonly mode?: ExecutionMode
  /**
   * Workspace con el que nace esta sesión. Sin valor, se usa el del `SessionStoreOptions`.
   *
   * Se registra en la cabecera del `.jsonl` y no cambia el almacenamiento: todas las sesiones
   * siguen planas bajo el directorio del store (D119).
   */
  readonly workspace?: string
  /**
   * Servidores MCP que el cliente asocia a esta sesión (M23).
   *
   * Solo los monta una composición que haya recibido el puerto `mcpStdio`; sin él se ignoran y la
   * sesión nace igual. No viajan al `.jsonl`: son credenciales y cambian por arranque (D188).
   */
  readonly mcpServers?: readonly SessionMcpServer[]
}

/** Opciones de la apertura de una sesión (M23). */
export interface SessionOpenOptions {
  /**
   * Servidores MCP de **esta** apertura.
   *
   * Una sesión reabierta no recuerda los de la vez anterior (D188): el cliente que la reanuda los
   * vuelve a mandar, y uno que no lo hace obtiene la sesión sin MCP.
   */
  readonly mcpServers?: readonly SessionMcpServer[]
}

export interface SessionStore {
  create(options?: SessionCreateOptions): Promise<ManagedSession>
  /**
   * Materializa una sesión: monta su árbol la primera vez y devuelve la misma instancia después.
   * Devuelve `undefined` si la sesión no existe (o está en borrado).
   */
  open(id: string, options?: SessionOpenOptions): Promise<ManagedSession | undefined>
  /**
   * Recarga el árbol de una sesión contra la generación vigente de su perfil (M14.13).
   *
   * Desmonta el árbol y lo vuelve a montar; el transcript no cambia. Solo procede en una sesión sin
   * ejecución en curso y con el perfil de la sesión seleccionado en el lanzamiento. Si la generación
   * cambia, se anexa un registro `generation` al archivo; la cabecera no se reescribe. No hay vuelta
   * a una generación anterior: restaurar el perfil y recargar produce una nueva.
   */
  reload(id: string): Promise<ManagedSession>
  /** Metadata de todas las sesiones conocidas; no monta ningún árbol. */
  list(): readonly SessionInfo[]
  /**
   * Vista de una sesión para los transportes (M6), sin montarla.
   *
   * Es la proyección que reemplaza a la lectura del árbol por `service(key)`: historial, estado,
   * aprobaciones pendientes, ámbitos y la marca del stream. Si la sesión está montada, el historial
   * y las aprobaciones son los vivos; si no, los validados del archivo y una lista vacía de
   * aprobaciones. `undefined` si la sesión no existe.
   */
  view(id: string): SessionView | undefined
  /**
   * Sesiones agrupadas por workspace (M6), sin montar ningún árbol.
   *
   * Los grupos con workspace van ordenados por ruta y el grupo «sin agrupar» (`null`) al final. Cada
   * grupo conserva el orden de `list()` (fecha de alta y luego id). Es la lectura que sirve el
   * listado del transporte; el almacenamiento sigue siendo plano (D119).
   */
  groups(): readonly WorkspaceGroup[]
  /**
   * La sesión **ya materializada**, sin montarla.
   *
   * Es lo que necesita un transporte que quiere leer un servicio del árbol de la sesión —las
   * solicitudes de autorización pendientes, por ejemplo— sin provocar el montaje: si el árbol no
   * está montado no hay servicio vivo que consultar, y una operación de lectura no debe
   * materializarlo por su cuenta.
   */
  mounted(id: string): ManagedSession | undefined
  /**
   * Transcript de una sesión sin montar su árbol.
   *
   * Es la lectura que necesita un transporte para servir historial sin materializar la sesión; si
   * ya está abierta, devuelve los mensajes vivos. `undefined` si la sesión no existe.
   */
  history(id: string): readonly Message[] | undefined
  /**
   * Árbol de entradas de una sesión, sin montarla.
   *
   * Si está montada devuelve la vista viva; si no, lo que el archivo declara. `undefined` si la
   * sesión no existe. Es la lectura que necesita un cliente para elegir un punto de bifurcación.
   */
  entries(id: string): readonly SessionEntryInfo[] | undefined
  /**
   * Crea una sesión nueva con el prefijo del árbol hasta `entryId`.
   *
   * Sin `entryId`, el prefijo es la rama actual (la hoja), que es lo que hace `clone`. La sesión
   * origen no se modifica y la nueva nace en la versión actual del formato, con los mismos registros
   * —auditoría incluida— y los mismos ids de entrada. Falla con conflicto si la sesión origen está
   * ejecutando, porque el árbol que se copia quedaría a medias.
   */
  fork(id: string, entryId?: string): Promise<ManagedSession>
  /** Copia de la rama actual de una sesión; equivale a `fork` sin punto de corte. */
  clone(id: string): Promise<ManagedSession>
  /** Archivos apartados por no poder leerse; nunca abortan el arranque. */
  quarantined(): readonly QuarantinedSession[]
  remove(id: string): Promise<boolean>
  /**
   * Modos de ejecución que este despliegue puede aplicar, con el default de las sesiones nuevas.
   *
   * Es opcional para que un store mínimo —o un doble de prueba— no tenga que resolver contención;
   * el transporte que no lo encuentra solo declara `full`.
   */
  executionModes?(): ExecutionModesReport
}

/**
 * Archivo del árbol de un artefacto (D210).
 *
 * La ruta es relativa, usa `/` y no puede escapar del objeto del store. El contenido es texto
 * UTF-8: el nodo `wasm` y los bytes arbitrarios quedan para P28.
 */
export interface ArtifactFile {
  readonly path: string
  readonly content: string
}

/** Árbol de un artefacto, con los archivos ordenados por ruta (D210). */
export interface ArtifactTree {
  readonly files: readonly ArtifactFile[]
}

/**
 * Árbol materializado en el store global content-addressed (D210, D224).
 *
 * `hash` es la raíz del árbol y el nombre del objeto; `path` es la ruta legible para el approval, el
 * log y la inspección humana, y `entryUrl` la URL que el loader importa para `mod.js`. Un árbol sin
 * `mod.js` es válido como dato, pero no es montable: el host lo reporta antes de importar.
 */
export interface ArtifactObject {
  readonly hash: string
  /** URL absoluta del módulo de entrada (`mod.js`). */
  readonly entryUrl: string
  /** Ruta legible del objeto en el store. */
  readonly path: string
}

/**
 * Ámbito de declaración de un artefacto (D110, D117, M14).
 *
 * Es distinto del ámbito de la **decisión** de aprobación (`ApprovalScope`), que dice cuánto dura el
 * permiso: aquí dice dónde se declaró, dónde se guarda y quién lo aprueba.
 *
 * Desde M16 el único ámbito vivo es `profile` (D156): la extensión es despliegue de perfil y la
 * autoextensión de sesión se retiró. `session` queda **reservado** en el tipo para no reutilizar el
 * nombre con otro significado, y el host lo rechaza con `unsupported_scope`.
 */
export type ExtensionScope = "session" | "profile"

/**
 * Dónde corre la fiber de un artefacto de perfil (M19, D182; D208).
 *
 * `session` es el valor por defecto y el de los artefactos instalados antes de M19: se instancia en
 * el árbol de cada sesión (S1). `profile` corre **una sola vez por proceso**, en el árbol del proceso
 * y hermano de las sesiones (S3-lite): es la superficie, no la sesión. Lo que publica no llega a las
 * sesiones y lo que registra —una ruta HTTP— vive lo que vive el proceso. `mode` es el propio bucle
 * del proceso: entra en la huella del cierre y solo puede activarse al construir el árbol del
 * proceso (D213, D214).
 */
export type ExtensionMount = "session" | "profile" | "mode"

/**
 * Lo que un artefacto consume y produce (D118, M14).
 *
 * Es la declaración que se valida contra el árbol donde se monta: un `inject` que no resuelve
 * rechaza el registro con el servicio faltante (I7). Los hooks observados se añadirán cuando exista
 * el catálogo de costuras; hoy el contrato de componente solo declara `inject` y `provide`.
 */
export interface ExtensionIntent {
  readonly inject: readonly string[]
  readonly provide: readonly string[]
}

/**
 * Store **global** de árboles, content-addressed (D210, D224).
 *
 * La raíz del árbol es el nombre del objeto: dos perfiles que declaran el mismo artefacto comparten
 * un archivo y un hash. `putTree` recibe la raíz ya calculada por el harness —que es la autoridad de
 * la identidad—, valida la forma y no pisa un objeto con otro contenido; el harness vuelve a
 * calcular la raíz al leer y falla cerrado si no coincide. `entryUrl` es la URL de `mod.js`; un árbol
 * sin entrada sigue siendo un objeto válido.
 *
 * `list`/`removeTree` son primitivas de la recolección: la política de raíces vive en el harness.
 */
export interface ArtifactStore {
  /** Materializa `tree` bajo la raíz `hash` y devuelve su objeto. */
  putTree(tree: ArtifactTree, hash: string): Promise<ArtifactObject>
  /** Lee un objeto, o `undefined` si no existe. */
  readTree(hash: string): Promise<ArtifactTree | undefined>
  /** URL absoluta de `mod.js` dentro del objeto. */
  entryUrl(hash: string): string
  /** Raíces de todos los objetos presentes. */
  list(): Promise<readonly string[]>
  /** Retira un objeto. Idempotente si no existe. */
  removeTree(hash: string): Promise<void>
}

/**
 * Estado durable de **un perfil** (D110, D117, D224).
 *
 * El contenido de los artefactos vive en el store global (`ExtensionStoreFactory.objects`); aquí
 * quedan la declaración vigente, las aprobaciones, los descriptores y el cierre aprobado. Es un
 * puerto: la plataforma implementa el filesystem y el harness no conoce rutas.
 *
 * `readIndex`/`appendIndex` mueven texto JSONL sin interpretarlo. `readClosure`/`writeClosure` hacen
 * lo mismo con el cierre aprobado y `readDeclaration`/`writeDeclaration` con `profile.json`: el
 * harness valida antes de escribir y la plataforma escribe de forma atómica.
 */
export interface ExtensionStore {
  /** Texto del índice append-only, o `undefined` si el perfil no tiene extensiones. */
  readIndex(): Promise<string | undefined>
  /** Añade una línea al índice. */
  appendIndex(line: string): Promise<void>
  /** Cierre aprobado (`closure.json`), o `undefined` si el perfil no tiene ninguno. */
  readClosure(): Promise<string | undefined>
  /** Escribe el cierre aprobado de forma atómica. */
  writeClosure(text: string): Promise<void>
  /** Texto de `profile.json`, o `undefined` si la declaración no existe. */
  readDeclaration(): Promise<string | undefined>
  /** Escribe la declaración de perfil de forma atómica. */
  writeDeclaration(text: string): Promise<void>
  /** Borra el estado del perfil —índice, cierre y metadatos—, no los objetos compartidos. */
  removeAll(): Promise<void>
}

/**
 * Lo que la plataforma entrega al host; el host pide una instancia por perfil.
 *
 * `forProfile` es la raíz de la declaración de perfil (D117): vive fuera del workspace y su
 * aprobación no viaja con el repositorio. Una plataforma que no conozca el home puede no ofrecerla,
 * y entonces `forProfile` falla cerrado con un `TypeError` en vez de escribir en otro ámbito.
 * `objects` es el store global content-addressed; `profiles` lista los nombres de perfil, que es lo
 * que necesita la recolección para calcular sus raíces.
 */
export interface ExtensionStoreFactory {
  forProfile(name: string): ExtensionStore
  /** Store global de árboles; el dedup entre perfiles es automático. */
  readonly objects: ArtifactStore
  /** Nombres de perfil presentes en el home, ordenados. */
  profiles(): Promise<readonly string[]>
  /**
   * Registra la aprobación durable de un despliegue de perfil (P2/I9, D150, D157).
   *
   * La plataforma escribe `profiles/<name>/extensions/approvals.jsonl`; el harness no conoce rutas.
   * Se llama solo después de una decisión humana —en el canal de instalación o en el seam de tools—
   * y de comprometer la declaración: la aprobación queda atada a `(name, id, hash)`.
   */
  recordProfileApproval(name: string, approval: DeploymentApproval): Promise<void>
  /**
   * Escribe el descriptor de publicación en `profiles/<name>/extensions/meta/<id>.json` (M14.8).
   *
   * Es un dato inerte: el harness lo valida antes de llamar y el loader nunca lo importa (I13). Un
   * descriptor del mismo `id` se reemplaza de forma atómica; el archivo anterior no se conserva.
   */
  writeProfileDescriptor(name: string, descriptor: ProfileArtifactDescriptor): Promise<void>
}

/**
 * Descriptor de publicación de un artefacto de perfil (§7.2, M14.8; D210).
 *
 * `version` es la versión **legible del autor**, no la identidad del artefacto: esa es `treeHash`, la
 * raíz del árbol que el índice guarda como `hash`. `format` y `link` describen la entrada y el modo
 * de enlace (D223); `entryHash` es el hash de `mod.js` y `sourceHash` el de las fuentes del bundle.
 * `harness` es un rango semver que se valida al registrar contra la versión del núcleo.
 */
export interface ProfileArtifactDescriptor {
  readonly id: string
  /** Versión legible del autor; no es el hash de contenido. */
  readonly version: string
  /** Empaquetado de la entrada: `source`, `bundle`, `tree` o `wasm` (D223). */
  readonly format: ExtensionFormat
  /** Modo de enlace: solo `inline` hasta la Etapa C (D223). */
  readonly link: ExtensionLink
  /** Rango de compatibilidad con el harness, p. ej. `>=0.1.0 <0.2.0`. */
  readonly harness: string
  /** Raíz del árbol registrado; coincide con el `hash` del índice. */
  readonly treeHash: string
  /** Hash de contenido de `mod.js`, si el descriptor lo declara. */
  readonly entryHash?: string
  /** Hash de las fuentes, si se publicaron. */
  readonly sourceHash?: string
  /** Herramienta y versión con la que se construyó, si es un bundle. */
  readonly builtWith?: string
  /** Procedencia: escrito a mano o construido con sus entradas. */
  readonly provenance:
    | { readonly kind: "authored" }
    | { readonly kind: "built"; readonly inputs: readonly string[] }
}

/**
 * Registro del índice append-only de un perfil (D110, M14.1; D210).
 *
 * `hash` es la raíz del árbol (D210) y la identidad `id@hash` de la aprobación (P2 e I9); `format` y
 * `link` describen la entrada y el modo de enlace (D223). `mount` dice dónde corre la fiber y
 * `scope` dónde se declaró: desde M16 el único índice vivo es el del perfil y una línea con
 * `scope: "session"` se rechaza como malformada.
 *
 * Una línea sin `hash` es **malformada**: es de la identidad anterior a A2 y el montaje no la
 * reinterpreta (precisión §11.1.3 de [`nivel-3.md`](../../dev-docs/nivel-3.md)).
 */
export type ExtensionRecord =
  | {
    readonly type: "install"
    readonly id: string
    readonly purpose: string
    /** Raíz del árbol que el store global materializa. */
    readonly hash: string
    readonly format: ExtensionFormat
    readonly link: ExtensionLink
    readonly scope: ExtensionScope
    readonly mount: ExtensionMount
    readonly intent: ExtensionIntent
    readonly createdAt: string
  }
  | { readonly type: "remove"; readonly id: string; readonly createdAt: string }

/** Estado de una extensión, derivado del lifecycle de su fiber. */
export type ExtensionState = "inactive" | "pending" | "loading" | "active" | "failed"

/** Vista de una extensión para el modelo y para los transportes (M14.1; D210). */
export interface ExtensionInfo {
  readonly id: string
  readonly purpose: string
  /** Ámbito en el que se declaró; un artefacto de perfil montado en la sesión conserva `profile`. */
  readonly scope: ExtensionScope
  readonly inject: readonly string[]
  readonly provide: readonly string[]
  /** Raíz del árbol montado. */
  readonly hash?: string
  readonly format?: ExtensionFormat
  readonly link?: ExtensionLink
  readonly mount: ExtensionMount
  readonly state: ExtensionState
  /** Keys de `inject` que la sesión no publica; es el diagnóstico del fallo (D118). */
  readonly unresolved: readonly string[]
  /** Tools que el componente publicó en el registro de la sesión. */
  readonly tools: readonly string[]
  readonly errors: readonly string[]
}

/** Entrada de un artefacto: un módulo ESM y, desde D210, los assets de su árbol. */
export interface CreateComponentInput {
  readonly id: string
  readonly purpose: string
  readonly inject: readonly string[]
  readonly provide: readonly string[]
  /** Módulo de entrada (`mod.js`). */
  readonly source: string
  /** Archivos del árbol que no son el módulo; se publican por `ctx.artifact(ruta)`. */
  readonly files?: readonly ArtifactFile[]
  /** Modo de enlace; omitido es `inline`, el único que existe hasta la Etapa C. */
  readonly link?: ExtensionLink
  /** Empaquetado de la entrada; omitido es `source`. */
  readonly format?: ExtensionFormat
  /**
   * Dónde corre la fiber (M19, D182; D208). Omitido es `session`, el comportamiento anterior a M19.
   *
   * `profile` corre una sola vez por proceso y es la forma en que un artefacto alcanza la superficie
   * (`http`); `mode` es el bucle del proceso; `session` es una instancia por conversación.
   */
  readonly mount?: ExtensionMount
}

/** Certeza de una capacidad observada en un artefacto (D160). */
export type CapabilityState = "verified" | "declared" | "unverified"

/** Valor observado y cuánto se sabe de él. */
export interface CapabilityValue<T> {
  readonly value: T
  readonly state: CapabilityState
}

/**
 * Informe de capacidades de un artefacto (D160).
 *
 * No es exhaustivo y no se presenta como tal. Los tres estados significan:
 *
 * - `verified`: el escaneo **encontró** la capacidad. No significa «probó que no hay»: una ausencia
 *   no es una observación y no se marca `verified`.
 * - `declared`: el autor lo afirmó y el escaneo no lo observó.
 * - `unverified`: ni observado ni declarado; incluye la ausencia que un escaneo de texto no puede
 *   probar.
 *
 * Una tarjeta de aprobación que dijera «este artefacto no hace red» mentiría; esta dice qué se
 * observó y qué no.
 */
export interface CapabilityReport {
  readonly network: CapabilityValue<"none" | "ctx" | "direct">
  readonly timers: CapabilityValue<boolean>
  readonly fs: CapabilityValue<boolean>
  readonly shell: CapabilityValue<boolean>
  readonly hooks: CapabilityValue<readonly string[]>
  readonly globals: CapabilityValue<readonly string[]>
}

/**
 * Empaquetado de la entrada de un nodo (D223).
 *
 * `source` y `bundle` son un módulo con su árbol; `tree` es un árbol sin entrada de módulo única y
 * `wasm` una entrada WASM. `package` **no** es un formato: el modo resuelto se declara con
 * `link: "resolved"` y queda para la Etapa C (D205, D223).
 */
export type ExtensionFormat = "source" | "bundle" | "tree" | "wasm"

/**
 * Modo de enlace de un nodo (D223).
 *
 * `inline` no importa nada y la raíz del árbol cubre todo el código; `resolved` deja especificadores
 * sin resolver y el plan cubre su closure con un lockfile. Solo existe `inline` hasta la Etapa C;
 * `resolved` se rechaza con el error que lo declara reservado.
 */
export type ExtensionLink = "inline" | "resolved"

/** Procedencia del artefacto: escrito a mano o construido con sus entradas (D159). */
export type ExtensionProvenance =
  | { readonly kind: "authored" }
  | { readonly kind: "built"; readonly inputs: readonly string[] }

/**
 * Manifiesto de despliegue de una extensión (M16.2; D210, D223).
 *
 * Es **dato inerte**: el host lo valida y lo traduce al árbol del store; nunca se importa ni se
 * interpreta como código. El manifiesto ya tiene la forma del grafo: `provides`, `consumes`,
 * `effects` existen desde el principio (D163).
 *
 * `entry` es el texto del módulo —el archivo `mod.js` del árbol—, no una ruta: el manifiesto no
 * nombra archivos del host y así el mismo documento vale en cualquier runtime. `files` son los
 * demás archivos del árbol, que el artefacto lee por `ctx.artifact(ruta)` (D210).
 */
export interface ExtensionManifest {
  readonly id: string
  /** Etiqueta legible del autor; la identidad del artefacto es la raíz de su árbol. */
  readonly version?: string
  /** Para qué sirve el artefacto: lo que la tarjeta de aprobación muestra al humano. */
  readonly purpose: string
  /**
   * Explicación en lenguaje natural de lo que la extensión necesita y hace (estilo DSH, D333).
   *
   * Es declaración legible del autor para la tarjeta de aprobación, no una barrera de ejecución.
   */
  readonly needs?: string
  /** Empaquetado de la entrada (D223); `tree` y `wasm` se reservan y el host los rechaza. */
  readonly format: ExtensionFormat
  /** Modo de enlace (D223); solo `inline` hasta la Etapa C. */
  readonly link: ExtensionLink
  /** `session` está reservado: el host lo rechaza con `unsupported_scope`. */
  readonly scope: "profile" | "session"
  /**
   * Dónde corre la fiber (M19, D182; D208); por defecto `session`.
   *
   * No es el ámbito de la declaración: `scope` dice dónde se aprueba y se guarda, `mount` dónde se
   * instancia. Un artefacto de superficie es `scope: "profile"` y `mount: "profile"`; un modo es
   * `mount: "mode"` (D213).
   */
  readonly mount: ExtensionMount
  /** Texto del módulo ESM (`mod.js`), o del bundle final cuando `format` es `bundle`. */
  readonly entry: string
  /** Archivos del árbol que no son el módulo; se leen por `ctx.artifact(ruta)` (D210). */
  readonly files: readonly ArtifactFile[]
  readonly provides: readonly string[]
  readonly consumes: readonly string[]
  readonly effects: readonly string[]
  readonly capabilities: CapabilityReport
  /** Herramienta y versión del builder; obligatorio con `format: "bundle"`. */
  readonly builtWith?: string
  /** Hash de las fuentes que produjeron el bundle, si se conoce. */
  readonly sourceHash?: string
  readonly provenance?: ExtensionProvenance
  /** Descriptor de publicación opcional; se valida antes de escribir nada (M14.8). */
  readonly descriptor?: ProfileArtifactDescriptor
}

/**
 * Aprobación durable de un despliegue de perfil (M16.2, D157; D210).
 *
 * Una línea por `(perfil, id, hash)` en `profiles/<name>/extensions/approvals.jsonl`: cada hash se
 * aprueba y la aprobación de un perfil no autoriza otro. Desde A2 `hash` es la **raíz del árbol**,
 * no el hash de un módulo. `capabilities` es el informe que se mostró en la tarjeta, para que la
 * auditoría no dependa de lo que el artefacto declare después.
 */
export interface DeploymentApproval {
  readonly id: string
  /** Raíz del árbol aprobada: la identidad `id@hash`. */
  readonly hash: string
  readonly profile: string
  readonly scope: "profile"
  /**
   * Dónde corre la fiber, tal como se mostró en la tarjeta (M19, D182; D208).
   *
   * Es opcional para no invalidar las aprobaciones anteriores a M19, que son de sesión. El campo es
   * auditoría: el montaje lo toma del índice, que es la declaración vigente.
   */
  readonly mount?: ExtensionMount
  /** Empaquetado y enlace que se mostraron (D223); opcionales en las aprobaciones anteriores a A2. */
  readonly format?: ExtensionFormat
  readonly link?: ExtensionLink
  readonly capabilities: CapabilityReport
  /**
   * Privilegio con el que corre el nodo, tal como lo mostró la tarjeta (D216, B.3).
   *
   * `process` es un modo o una superficie: corre en el proceso con su poder y no hay sandbox;
   * `session` corre en el árbol de cada conversación. Opcional para no invalidar aprobaciones
   * anteriores a B.3.
   */
  readonly privilege?: "process" | "session"
  /** Marca temporal de la decisión, en ISO 8601. */
  readonly at: string
}

/** Despliegue registrado en el log de la sesión: auditoría, no transcript (M16.2). */
export interface ExtensionDeployInfo {
  readonly action: "install" | "remove"
  readonly id: string
  /** Hash de la versión desplegada; una retirada no nombra versión. */
  readonly hash?: string
  readonly profile: string
  readonly at: string
}

/** Payload del hook `extension.deployed`: el registro más la sesión que lo presenció. */
export interface ExtensionDeployment extends ExtensionDeployInfo {
  readonly sessionId: string
}

/**
 * Entrada del builder de autoría (M16.3, D159).
 *
 * El builder no es una capacidad de producción: lo inyecta el plugin de autoría del Creator. El
 * `entry` es el módulo que el autor escribió; `externals` nombra lo que se deja fuera del bundle —el
 * contrato del harness, que se resuelve en runtime— y `target` el nivel de lenguaje de salida.
 */
export interface BuildInput {
  /** Texto del módulo de entrada. */
  readonly entry: string
  /** Archivos del árbol que no son el módulo; se publican por `ctx.artifact(ruta)` (D210). */
  readonly files?: readonly ArtifactFile[]
  /**
   * Especificadores que el bundle no inlinea; se resuelven en runtime.
   *
   * Con `link: "inline"` el builder de referencia los rechaza: no hay nada que resolver después de
   * construir (D222). El campo queda como semilla del modo resuelto de la Etapa C.
   */
  readonly externals?: readonly string[]
  /** Nivel de lenguaje de salida. Por defecto `es2022`. */
  readonly target?: "es2022" | "esnext"
}

/** Lo que el builder devuelve: el árbol con su identidad y lo que observó (M16.3; D210). */
export interface BuildOutput {
  /** Bundle final; es el `mod.js` del árbol y lo que el manifiesto lleva como `entry`. */
  readonly bundle: string
  /** Archivos del árbol que no son el módulo. */
  readonly files: readonly ArtifactFile[]
  /** Raíz del árbol: la identidad `id@hash` que se aprueba (D210). */
  readonly hash: string
  /** Hash de contenido de `mod.js`. */
  readonly entryHash: string
  /** Hash de las fuentes que lo produjeron, si el builder las conoce. */
  readonly sourceHash?: string
  /** Herramienta y versión del builder; entra en el descriptor y en el manifiesto. */
  readonly builtWith: string
  /** Lo que el análisis estático observó en el bundle final (D160). */
  readonly capabilities: CapabilityReport
}

/**
 * Puerto de autoría (M16.3, D159).
 *
 * Lo implementa quien puede construir: el harness entrega una implementación de referencia sin
 * dependencias (`staticBuilder`) y un despliegue puede sustituirla por un bundler real sin tocar el
 * contrato ni el Creator. **El builder es determinista**: misma entrada, misma versión y mismo target
 * producen el mismo `hash`; si no, el hash cambia por host y la aprobación durable se vuelve por
 * plataforma.
 */
export interface BuilderPort {
  build(input: BuildInput): Promise<BuildOutput>
}

/**
 * Servicio de extensiones de una sesión (D110, M16).
 *
 * Es la vista de lo que el perfil declara y la sesión montó. Desde M16 es **solo lectura**: la
 * instalación y la retirada son operaciones de despliegue del perfil con su propia aprobación
 * (`install_extension`, `remove_extension`), que llegan en la entrega siguiente.
 */
export interface Extensions {
  list(): readonly ExtensionInfo[]
}

/**
 * Lectura de los archivos del árbol del artefacto (D210).
 *
 * La clave es la ruta relativa del árbol, nunca una ruta del home: el texto del módulo no puede
 * depender de dónde se materializó el objeto. Falla cerrado si la clave no existe.
 */
export type ArtifactReader = (key: string) => string

export type SessionStatus = "missing" | "idle" | "running" | "removing"

/** Derecho exclusivo de ejecución sobre una sesión. `release` es idempotente. */
export interface SessionLease {
  release(): void
}

/**
 * Estado de ejecución de las sesiones.
 *
 * Lo publica el dueño de las sesiones, que es quien puede garantizar la invariante: una sesión con
 * un lease vivo no se puede borrar. `acquire` es sincrónico, así que no hay ventana entre comprobar
 * y actuar.
 */
export interface SessionRuns {
  /** Adquiere el derecho exclusivo de ejecución; lanza si la sesión no está libre. */
  acquire(sessionId: string): SessionLease
  /**
   * Adquiere un derecho de lectura para observadores largos (un stream SSE, por ejemplo).
   *
   * No impide ejecutar, pero impide borrar: mientras un lector esté vivo, `remove` falla con
   * conflicto. `release` es idempotente y no cambia el estado de ejecución.
   */
  acquireRead(sessionId: string): SessionLease
  status(sessionId: string): SessionStatus
}

/**
 * Eventos del harness.
 *
 * El contrato, fijado antes de exponer SSE:
 *
 * - `run.message` es el **único canal canónico del transcript**. Cada mensaje se publica una sola
 *   vez, con su rol y su contenido, incluidos los resultados de tools. El ciclo de una tool se
 *   deriva de ahí: un mensaje `assistant` con `toolCalls` abre llamadas y un mensaje `tool` con
 *   `toolCallId` las cierra. No hay eventos `tool.*` que dupliquen ese hecho.
 * - `run.delta` es texto en vuelo (M1): no se persiste y no sustituye a `run.message`. Un cliente
 *   puede pintarlo para bajar la latencia, pero el historial se reconstruye solo con `run.message`.
 * - Los eventos `session.*` y el resto de `run.*` describen ciclo de vida, no contenido.
 */
export type HarnessEvent =
  | { readonly type: "session.created"; readonly sessionId: string }
  | { readonly type: "session.restored"; readonly sessionId: string }
  | {
    readonly type: "session.corrupt"
    readonly sessionId: string
    readonly error: string
  }
  | { readonly type: "session.deleted"; readonly sessionId: string }
  /**
   * Una extensión del perfil quedó activa o pendiente en la sesión.
   *
   * No es contenido del transcript: el montaje sale del índice del perfil. Este evento describe el
   * ciclo de vida de la composición, igual que `session.*`.
   */
  | {
    readonly type: "extension.installed"
    readonly sessionId: string
    readonly extension: ExtensionInfo
  }
  /** Un artefacto del perfil no se pudo montar o no alcanzó un estado consistente. */
  | {
    readonly type: "extension.failed"
    readonly sessionId: string
    readonly id: string
    readonly errors: readonly string[]
  }
  | {
    readonly type: "run.started"
    readonly sessionId: string
    readonly runId: string
    readonly input: string
  }
  /**
   * Texto del modelo en vuelo (M1).
   *
   * No es transcript y no se persiste: `run.message` sigue siendo el único canal canónico del
   * historial, y el mensaje `assistant` llega completo al cerrar el turno. Es un evento de proceso
   * —como `run.started`— para bajar la latencia percibida; un cliente que se reconecta puede perder
   * deltas, pero nunca el mensaje final. No lleva la secuencia de un mensaje porque no es uno.
   */
  | {
    readonly type: "run.delta"
    readonly sessionId: string
    readonly runId: string
    readonly text: string
  }
  | {
    readonly type: "run.message"
    readonly sessionId: string
    readonly runId: string
    readonly message: Message
  }
  | {
    readonly type: "run.completed"
    readonly sessionId: string
    readonly runId: string
    readonly answer: string
  }
  | {
    readonly type: "run.failed"
    readonly sessionId: string
    readonly runId: string
    readonly error: string
  }
  | { readonly type: "run.cancelled"; readonly sessionId: string; readonly runId: string }
  /**
   * El run terminó y la sesión liberó su lease (M16.4).
   *
   * Llega **después** de `run.completed`/`run.failed`/`run.cancelled`, cuando la sesión ya está
   * `idle`. Lo necesita quien tiene que actuar sobre una sesión quieta —la recarga que deja
   * pendiente un despliegue en el propio perfil—: reaccionar al desenlace del run todavía encuentra
   * el lease vivo. No es contenido ni sustituye a los eventos del run: es su cierre.
   */
  | { readonly type: "run.settled"; readonly sessionId: string; readonly runId: string }
  /**
   * Una compactación se confirmó en el log (M9).
   *
   * Es un evento de ciclo de vida: el resumen y el corte están en la vista y en el `.jsonl`, y el
   * cliente recarga el detalle si estaba mostrando el historial. No lleva el resumen para no
   * duplicar contenido en el stream.
   */
  | {
    readonly type: "session.compacted"
    readonly sessionId: string
    readonly firstKeptEntryId: string | null
    readonly tokensBefore: number
  }
  /**
   * Una sesión remontó su árbol contra el perfil vigente (M14.13, M16).
   *
   * Es un evento de ciclo de vida, no de contenido: el transcript sigue intacto y lo que cambia es
   * el conjunto de artefactos montados. Sin generación que comparar (D158), el cliente recarga la
   * vista de la sesión para ver el conjunto nuevo.
   */
  | {
    readonly type: "session.reloaded"
    readonly sessionId: string
  }
  /**
   * Una autorización quedó pendiente de decisión.
   *
   * Es el único evento que espera una respuesta del cliente, y por eso viaja por el stream: el
   * cliente muestra la solicitud y contesta por `POST /sessions/:id/approvals/:approvalId`.
   */
  | {
    readonly type: "approval.requested"
    readonly sessionId: string
    readonly request: ApprovalRequest
  }
  /** La autorización se resolvió —por decisión, por plazo o por cancelación— y ya no espera. */
  | {
    readonly type: "approval.resolved"
    readonly sessionId: string
    readonly approvalId: string
    readonly outcome: ApprovalOutcome
    readonly reason?: string
  }

/** Evento del harness con su número de secuencia, para reanudar un stream. */
export interface SequencedEvent {
  readonly seq: number
  readonly event: HarnessEvent
}

/**
 * Stream acotado de eventos para transportes.
 *
 * `events` entrega primero el backlog solicitado y después los eventos en vivo, en orden. `close`
 * termina el stream y libera al suscriptor; es idempotente.
 */
export interface HarnessEventStream {
  readonly events: AsyncIterable<SequencedEvent>
  close(): void
}

export interface EventStreamOptions {
  /** Filtra por sesión. Sin valor, el stream recibe los eventos de todas las sesiones. */
  readonly sessionId?: string
  /**
   * Última secuencia ya vista. El stream reproduce el backlog posterior (`since: 0` reencuentra
   * los eventos del arranque). Por defecto solo recibe eventos en vivo.
   */
  readonly since?: number
}

/**
 * Modo con que el emisor despacha un hook a sus observadores in-process (P8.8).
 *
 * - `serial`: en orden de registro, esperando a cada observador.
 * - `parallel`: todos a la vez, esperando a que terminen.
 * - `waterfall`: en cadena, cada observador recibe el valor del anterior.
 */
export type DispatchMode = "serial" | "parallel" | "waterfall"

/**
 * Origen de un fallo de observador, para que `onError` no reciba dos formas distintas.
 *
 * `event` es un evento del transporte; `hook` una llamada in-process despachada por el bus.
 */
export type ObserverSource =
  | { readonly kind: "event"; readonly event: HarnessEvent }
  | { readonly kind: "hook"; readonly name: string; readonly mode: DispatchMode }

/**
 * Marca de veto de un waterfall.
 *
 * Un observador la devuelve para cortar la cadena sin transformar el valor. Es un símbolo y no una
 * propiedad convencional para que ningún payload legítimo pueda confundirse con un veto.
 */
export const VETO: unique symbol = Symbol("rorqual.waterfall.veto")

export interface Veto {
  readonly [VETO]: true
  readonly reason?: string
}

/** Construye la marca de veto que corta un waterfall. */
export function veto(reason?: string): Veto {
  return { [VETO]: true, ...(reason === undefined ? {} : { reason }) }
}

/** Reconoce la marca de veto de un valor devuelto por un observador. */
export function isVeto(value: unknown): value is Veto {
  // `hasOwn` y no `in`: un objeto que herede la marca por la cadena de prototipos no es un veto,
  // y así `VETO` no puede hacer vetar a todo objeto si se contamina `Object.prototype`.
  return typeof value === "object" && value !== null && Object.hasOwn(value, VETO)
}

/**
 * Resultado de un waterfall.
 *
 * `ok` lleva el valor que sobrevivió a la cadena; `vetoed` el motivo de quien la cortó. Un
 * observador que lanza también veta —`crashed` lo distingue de un veto decidido—, así que el
 * despacho nunca deja pasar un valor que un observador no pudo procesar.
 *
 * `ok` **no es una autorización**: es la ausencia de veto. Un consumidor que necesite un permiso
 * explícito —la autorización de tools de la 6.2, por ejemplo— debe exigir que el valor lleve la
 * decisión y denegar en su ausencia, también cuando el hook no tenga observadores.
 */
export type WaterfallOutcome<T> =
  | { readonly status: "ok"; readonly value: T }
  | { readonly status: "vetoed"; readonly reason?: string; readonly crashed?: boolean }

/**
 * Llamada a tool que el registro está a punto de ejecutar, para el waterfall de autorización.
 *
 * `approval` es lo que la tool declara para esta llamada; `undefined` significa que no pide
 * autorización.
 */
export interface ToolExecutionRequest {
  readonly sessionId: string
  readonly name: string
  readonly input: unknown
  /**
   * Identificador de la llamada en el turno del modelo (M21.6).
   *
   * Lo aporta el agent loop, que es quien tiene el `ToolCall` del proveedor. Un transporte lo usa
   * para correlacionar una autorización con **la** llamada concreta en vez de deducirla por orden,
   * que funcionaba solo porque las tools se ejecutan en secuencia.
   */
  readonly toolCallId?: string
  readonly approval: ToolApproval | undefined
  /**
   * Señal de la ejecución en curso.
   *
   * Viaja con la petición para que una autorización pendiente se cancele con el run: sin ella, una
   * aprobación que nadie contesta solo terminaría por plazo y el run quedaría vivo hasta entonces.
   */
  readonly signal?: AbortSignal
}

/**
 * Valor que atraviesa el waterfall `tools.pre_execute`.
 *
 * Es un sobre y no la petición a secas porque la cadena **acumula un veredicto**: un observador que
 * autoriza devuelve el sobre con `outcome`, y el registro exige un `allowed` explícito cuando la
 * tool declara que necesita autorización. La ausencia de `outcome` no autoriza nada —tampoco
 * cuando no hay ningún observador—, que es la diferencia entre «el waterfall no vetó» y «hay
 * permiso» (6.0).
 */
export interface ToolExecutionDecision {
  readonly request: ToolExecutionRequest
  /** Veredicto acumulado; `undefined` mientras nadie haya decidido. */
  readonly outcome?: ApprovalOutcome
  readonly reason?: string
}

/**
 * Resultado de una tool que atraviesa el waterfall `tools.post_execute` (6.5).
 *
 * `result` es lo que devolvió el cuerpo de la tool; un observador lo reemplaza devolviendo el sobre
 * con otro valor, o veta la entrega con `veto(...)`. El `request` viaja para que el observador sepa
 * qué llamada produjo el resultado; devolverlo modificado no cambia nada, porque quien lo consume
 * —el agent loop— ya tiene la llamada original.
 *
 * **Solo hay intercepción cuando hay resultado**: si el cuerpo de la tool lanza, el error sigue su
 * camino sin pasar por el waterfall, así que un interceptor no observa fallos (F1 de la revisión de
 * la 6.5).
 */
export interface ToolExecutionResult {
  readonly request: ToolExecutionRequest
  readonly result: unknown
}

/**
 * Clase de efecto de una operación mediada (paper, “Reversibilidad y límites del sistema”).
 *
 * - `reversible`: el runtime controla el efecto y puede restaurarlo (una lectura, un registro).
 * - `compensable`: el estado se aproxima con una operación posterior, nunca con una inversa exacta.
 * - `irreversible`: el efecto puede ser observado o modificado por fuera (un proceso, una mutación
 *   remota).
 */
export type Reversibility = "reversible" | "compensable" | "irreversible"

/**
 * Metadata de una operación mediada (D96).
 *
 * La emite la capacidad por el hook `capability.operation` justo antes de tocar su puerto, y es lo
 * que el log de sesión registra para auditoría. `service` y `operation` nombran la operación
 * (`fs`/`readTextFile`) y `reversibility` su clase: la declara la capacidad y ningún observador
 * puede cambiarla, porque el hook es de modo `serial` y no de waterfall.
 */
export interface OperationMetadata {
  readonly service: string
  readonly operation: string
  readonly reversibility: Reversibility
}

/**
 * Hooks in-process que el bus despacha.
 *
 * Un hook es una llamada dentro del proceso, no un evento de transporte: su payload y su resultado
 * no viajan por SSE. Las capacidades declaran los suyos por declaration merging, igual que
 * `Services`; mientras el mapa no declare un nombre, despacharlo no compila. `tools.pre_execute` lo
 * declara aquí el propio seam de tools porque lo consumen el registro y la capacidad `approval` por
 * igual.
 */
export interface HarnessHookMap {
  /**
   * Autorización de una ejecución de tool (D91).
   *
   * Lo despacha el registro de tools del árbol de la sesión antes de ejecutar, con un bus de hooks
   * propio de la sesión, así que un observador solo ve las llamadas de su sesión. `approval`
   * registra aquí su observador.
   */
  "tools.pre_execute": ToolExecutionDecision
  /**
   * Intercepción del resultado de una tool (D95).
   *
   * Lo despacha el registro de tools de la sesión después del cuerpo de la tool y antes de devolver.
   * Devolver `undefined` conserva el resultado, devolver un sobre lo reemplaza y `veto(...)` lo
   * corta: el registro traduce el veto a un error de autorización que el agent loop registra como un
   * mensaje `tool` más, así que el run no se rompe.
   */
  "tools.post_execute": ToolExecutionResult
  /**
   * Auditoría y trazas de una operación mediada (D96).
   *
   * Lo despacha la capacidad antes de tocar su puerto, en modo `serial`: los observadores ven la
   * metadata y no pueden vetarla ni cambiarla. El store de sesiones registra aquí su escritor del
   * `.jsonl`, y un componente de auditoría se monta observando el mismo hook.
   */
  "capability.operation": OperationMetadata
  /**
   * Auditoría durable de una aprobación resuelta (M4a).
   *
   * Lo despacha la capacidad `approval` al cerrar una solicitud —por decisión del cliente, plazo,
   * cancelación del run o desmontaje—, en modo `serial`: los observadores ven el registro y no
   * pueden vetarlo ni cambiarlo. El store de sesiones lo escribe en el `.jsonl` antes de que la
   * operación que esperaba la decisión continúe, así que el replay ve el mismo orden.
   */
  "approval.settled": ApprovalAudit
  /**
   * Compactación a punto de ejecutarse (M9).
   *
   * Es un waterfall: un observador puede devolver la petición con `result` para reemplazar resumen y
   * corte (`firstKeptEntryId`), o vetarla para cancelar. Sin resultado propio, el backend resume con
   * la plantilla fija. El corte siempre se valida en el store antes de escribir.
   */
  "context.before_compact": CompactionRequest
  /**
   * Compactación resuelta que el store persiste (M9).
   *
   * Es de modo `serial`, como `approval.settled`: los observadores ven el registro y no pueden
   * cambiarlo. El store lo escribe en el `.jsonl` antes de que la operación que lo pidió continúe.
   */
  "context.compacted": CompactionAudit
  /**
   * Despliegue de una extensión de perfil (M16.2).
   *
   * Lo despacha la tool que instala o retira —después de la decisión y de comprometer el índice del
   * perfil—, en modo `serial`: los observadores ven el registro y no pueden vetarlo. El store de
   * sesiones lo escribe en el `.jsonl` como auditoría; no es transcript, así que el replay ve los
   * mismos mensajes. El efecto ya ocurrió cuando se despacha: un observador que falle no revierte el
   * despliegue.
   */
  "extension.deployed": ExtensionDeployment
  /**
   * Observación de un destino por la capacidad `fs` (D243).
   *
   * Modo `serial`: la política anota la observación y nadie la cambia. Se despacha tras una lectura
   * correcta (con su versión), tras leer un archivo ausente y tras cada mutación confirmada. Vive en
   * el registro del ámbito de la sesión, no en el stream (D86).
   */
  "fs/observed": FsObserved
  /**
   * Intención de una escritura de texto (D243).
   *
   * Modo `waterfall`: cada observador puede fijar `decision` en la petición o vetarla. Sin decisión
   * válida la escritura falla cerrada; el backend revalida la intención bajo su lock.
   */
  "fs/write-intent": FsWriteIntentRequest
  /**
   * Intención de una edición (D243).
   *
   * Modo `waterfall`: decide permitir o rechazar, pero no aporta la versión (D260). Igual que la
   * escritura, sin decisión válida la edición falla cerrada.
   */
  "fs/edit-intent": FsEditIntentRequest
}

/**
 * Resultado de un observador de hook.
 *
 * Devolver el valor lo transforma; devolver `undefined` lo conserva y devolver `veto(...)` corta la
 * cadena. `serial` y `parallel` ignoran el resultado, pero comparten el tipo para que un observador
 * sirva en los tres modos.
 */
export type HookResult<K extends keyof HarnessHookMap & string> =
  | HarnessHookMap[K]
  | Veto
  | void

/** Observador de un hook: recibe el valor despachado y devuelve el siguiente. */
export type HookObserver<K extends keyof HarnessHookMap & string> = (
  value: HarnessHookMap[K],
) => HookResult<K> | Promise<HookResult<K>>

export interface HarnessEvents {
  /**
   * Publica un evento de forma **sincrónica**: los observadores in-process lo ven en el mismo tick
   * en que se produce. Un observador lento bloquea al emisor; por eso los transportes no se
   * suscriben con `subscribe`, sino con `stream`, cuya cola acotada nunca bloquea al emisor (P8.6).
   */
  publish(event: HarnessEvent): void
  subscribe(listener: (event: HarnessEvent) => void): () => void
  /**
   * Registra un observador de un hook in-process y devuelve su retirada.
   *
   * Es una vía distinta de `subscribe`: los hooks no entran en el backlog ni en ningún stream, así
   * que el contrato del transporte no cambia (D86). Un componente atribuye la retirada a su fiber
   * cediéndola como etapa del efecto (`yield ctx.events.on(...)`).
   */
  on<K extends keyof HarnessHookMap & string>(
    name: K,
    observer: HookObserver<K>,
  ): () => void
  /**
   * Crea un ámbito de hooks sobre **este mismo transporte**.
   *
   * El ámbito tiene su propio registro de observadores —uno por sesión, para que el waterfall
   * `tools.pre_execute` de una sesión no despierte a los observadores de otra— pero publica, se
   * suscribe y abre streams contra el bus original, y comparte con él el contador y el `onError` de
   * fallos de observador. Es la pieza que permite montar capacidades por sesión sin duplicar el
   * bus ni perder el stream de transporte.
   *
   * `scope()` es recursivo: un ámbito puede tener el suyo.
   */
  scope(): HarnessEvents
  /** Despacha a los observadores en orden de registro, esperando a cada uno. */
  serial<K extends keyof HarnessHookMap & string>(
    name: K,
    value: HarnessHookMap[K],
  ): Promise<void>
  /** Despacha a todos los observadores y espera a que terminen. */
  parallel<K extends keyof HarnessHookMap & string>(
    name: K,
    value: HarnessHookMap[K],
  ): Promise<void>
  /**
   * Encadena a los observadores: cada uno recibe el valor del anterior.
   *
   * Devolver `undefined` conserva el valor; devolver `veto(...)` corta la cadena. Un observador que
   * lanza veta con el mensaje del error.
   */
  waterfall<K extends keyof HarnessHookMap & string>(
    name: K,
    value: HarnessHookMap[K],
  ): Promise<WaterfallOutcome<HarnessHookMap[K]>>
  /**
   * Abre un stream acotado para un transporte. La cola del suscriptor tiene un tamaño máximo: al
   * desbordar se descarta el evento más antiguo y se cuenta en `dropped()`, en vez de frenar al
   * emisor.
   */
  stream(options?: EventStreamOptions): HarnessEventStream
  /** Fallos acumulados de observadores desde el arranque; no interrumpen al emisor. */
  observerErrors(): number
  /** Eventos descartados por saturación de la cola de algún suscriptor. */
  dropped(): number
  /** Última secuencia publicada; `0` mientras no se publicó nada. */
  lastSeq(): number
  /**
   * Última secuencia publicada **para una sesión**; `0` si no se publicó ninguna.
   *
   * Es la marca que permite a un cliente unir el historial de `GET /sessions/:id` con un stream
   * SSE sin perder los eventos de la ventana entre ambas lecturas: lee el historial, y abre el
   * stream con `since = lastSeq`.
   */
  lastSeqFor(sessionId: string): number
}

export interface RunResult {
  readonly status: "completed" | "cancelled" | "failed"
  readonly answer?: string
  readonly error?: string
}

export interface RunHandle {
  readonly id: string
  readonly sessionId: string
  readonly done: Promise<RunResult>
}

/**
 * Servidor ACP del proceso (M21).
 *
 * Su bucle lee la entrada de líneas hasta EOF y cierra la conexión: es lo que el modo `acp` ejecuta
 * como `start`, y su desenlace es el final del proceso. No expone métodos de protocolo —esos los
 * despacha la conexión— porque ningún otro componente debe poder hablar con el editor por su cuenta.
 */
export interface AcpServer {
  /** Lee la entrada hasta el final del flujo y cierra la conexión. */
  run(): Promise<void>
}

/**
 * Lo que un llamador externo aporta al turno que abre (corte 5 de A2UI, D296).
 *
 * `uiSnapshot` se escribe tal cual en el mensaje `user` que abre el turno: es la superficie
 * congelada de la acción, y el arnés no la interpreta —el llamador la valida—. No se envía al
 * modelo: el contexto y las peticiones lo ignoran, como cualquier campo aditivo del transcript.
 */
export interface ExternalTurnOptions {
  /** Superficie A2UI congelada, si la acción la trae. */
  readonly uiSnapshot?: unknown
}

export interface RunManager {
  /**
   * Inicia una ejecución.
   *
   * Es asíncrono porque abrir la sesión puede montar su árbol: quien arranca un run materializa la
   * sesión, y el resto de los transportes no necesita conocer esa frontera.
   */
  start(sessionId: string, input: string, options?: ExternalTurnOptions): Promise<RunHandle>
  /**
   * Ejecuta un tool call externo como un turno, sin pasar por el modelo (D295).
   *
   * Es el camino de una acción de superficie cuyo nombre resuelve a una tool de la sesión: el
   * llamador entrega el input ya resuelto, el run apunta el turno en el transcript (`user`, el
   * `assistant` con el `toolCalls` y el `tool` con el resultado) y ejecuta con el mismo ejecutor y
   * la misma política que una llamada del agente. `input` es el texto del turno: lo que la persona
   * vio al disparar la acción. Los eventos del run son los mismos que `start`.
   */
  invokeTool(
    sessionId: string,
    input: string,
    call: ExternalToolCall,
    options?: ExternalTurnOptions,
  ): Promise<RunHandle>
  cancel(sessionId: string): boolean
  active(sessionId: string): RunHandle | undefined
}

export interface Cli {
  run(): Promise<void>
}

/** Dirección de escucha del servidor HTTP. */
export interface HttpAddress {
  readonly hostname: string
  readonly port: number
}

/**
 * Contratos de la superficie HTTP como plugins (modo-serve.md, §4.2 y §4.3; D179).
 *
 * Son sustrato: tipos y reglas, sin runtime. El carrier es un plugin y lo que sigue es su
 * contrato; la admisión es una lista ordenada de interceptores que la composición elige.
 * Sustituyen sin shim a `HttpRoute`/`HttpServer` (ruptura directa, D179).
 */

/**
 * Quién llama, ya admitido por `http.identity`.
 *
 * Provisional (D179, §11): `kind` nombra la credencial (`bearer`, `cookie`, `none`) y `id`
 * es el identificador estable que `http.access` compara (owner) o sobre el que aplica
 * roles y bindings (política). Los campos definitivos se fijan con la fase de admisión.
 */
export interface Principal {
  readonly kind: string
  readonly id: string
  readonly roles?: readonly string[]
}

/** Hechos del listener que el carrier publica y la admisión consume. */
export interface HttpFacts {
  /** Literal del bind; el carrier rechaza wildcard. */
  readonly host: string
  readonly port: number
}

/**
 * Quién puede llamar una ruta. Obligatorio: una ruta sin acceso no se registra.
 *
 * `public` no exige principal; `principal` exige cualquier principal admitido; el objeto
 * nombra la política que `http.access` aplica.
 */
export type HttpAccess = "public" | "principal" | { readonly policy: string }

/** Contexto que el carrier entrega al handler junto a la petición. */
export interface HttpRequestContext {
  readonly facts: HttpFacts
  readonly params: Readonly<Record<string, string>>
  readonly principal?: Principal
  readonly signal: AbortSignal
}

/** Respuesta del asiento fallback (SPA estática) o de una ruta de upgrade. */
export type HttpResponder = (
  request: Request,
  ctx: HttpRequestContext,
) => Response | Promise<Response>

/** Handler de upgrade (WebSocket) por path. */
export type HttpUpgradeHandler = HttpResponder

/**
 * Ruta de la superficie nueva: declaración total, con `access` obligatorio.
 *
 * El handler recibe el contexto con `params`, `principal` (si la admisión lo aportó) y la
 * `signal` combinada del cliente y del cierre del carrier. El contrato HTTP (paths y JSON)
 * no cambia (§11).
 */
export interface HttpSurfaceRoute {
  readonly method: string
  readonly path: string
  readonly access: HttpAccess
  readonly handler: HttpResponder
}

/**
 * El carrier es un plugin; esto es su contrato.
 *
 * `register` y `upgrade` devuelven el desregistro; hay un solo fallback y un upgrade por
 * path. `read` devuelve en proceso la respuesta que la misma URL tendría por HTTP, para el
 * principal que admite quien llama. `listen` ata el socket y `close` deja de aceptar,
 * aborta las señales y espera a las conexiones.
 */
export interface HttpCarrier {
  readonly facts: HttpFacts
  register(route: HttpSurfaceRoute): () => void
  upgrade(path: string, handler: HttpUpgradeHandler): () => void
  fallback(responder: HttpResponder): () => void
  read(request: Request, principal?: Principal): Promise<Response>
  listen(): Promise<HttpAddress>
  close(): Promise<void>
}

/**
 * Veredicto de admisión. Un interceptor no escribe el cuerpo del error: devuelve el
 * veredicto y `http.wire` lo pinta (§4.3, regla 4).
 */
export type HttpAdmissionOutcome =
  | { readonly kind: "allow"; readonly principal?: Principal }
  | { readonly kind: "deny"; readonly code: HarnessErrorCode; readonly message: string }
  | { readonly kind: "response"; readonly response: Response }

/**
 * Contexto de admisión que el carrier hilo entre eslabones (§4.3, regla 2).
 *
 * `principal` es el admitido hasta ahora (de `http.identity` o de `read`); `access` es la
 * declaración de la ruta que matched, o `principal` si no hubo match ni fallback
 * (fallar cerrado). Los eslabones que no lo necesitan lo ignoran.
 */
export interface HttpAdmissionContext {
  readonly principal?: Principal
  readonly access: HttpAccess
}

/**
 * Un eslabón de admisión. No conoce su posición: la fija `pipeline`, que escribe la
 * composición. `before` corre en orden de `pipeline` (el primer `deny`/`response` corta) y
 * `after` en inverso sobre la respuesta final, incluidos denies y errores.
 */
export interface HttpInterceptor {
  readonly key: string
  before?(
    request: Request,
    facts: HttpFacts,
    admission: HttpAdmissionContext,
  ): HttpAdmissionOutcome | Promise<HttpAdmissionOutcome>
  after?(
    request: Request,
    response: Response,
    admission: HttpAdmissionContext,
  ): Response | Promise<Response>
}

/** Orden de admisión como valor: lo escribe la composición, ningún plugin elige su lugar. */
export type HttpPipeline = readonly string[]

/**
 * Renderizador de la respuesta: sobre de error, mapa código→estado y content types.
 *
 * No es un interceptor: es lo que el carrier usa para todo veredicto y todo error. Es
 * obligatorio en toda composición (§7, regla 5). Provisional (D179): la forma se completa
 * con la fase de protocolo.
 */
/** Cabeceras de la respuesta HTTP: el subconjunto que Deno y Node tipan igual. */
export type HttpHeaders = Readonly<Record<string, string>>

export interface HttpWire {
  error(
    code: string,
    message: string,
    status?: number,
    headers?: HttpHeaders,
  ): Response
  json(status: number, body: unknown, headers?: HttpHeaders): Response
}

/** Hecho de observación por petición atendida y por denegación. Provisional (D179). */
export type HttpObservation = {
  readonly kind: "request" | "denial"
  readonly method: string
  readonly path: string
  readonly status: number
  readonly requestId: string
  readonly principal?: Principal
}

/** Consumidor de observaciones de `http.observe`. */
export interface HttpObserve {
  observe(event: HttpObservation): void
}

/** Metadata de una entrada del filesystem, ya resuelta por el backend. */
export interface FsStat {
  /** Ruta de presentación de la entrada (`displayPath` del target). */
  readonly path: string
  readonly size: number
  readonly kind: "file" | "directory"
}

/** Límites vigentes de la capacidad `fs` en una sesión. */
export interface FsLimits {
  /** Tamaño máximo de un archivo de texto, en bytes. */
  readonly maxBytes: number
  /** Máximo de entradas que `listDirectory` devuelve antes de fallar con `too_large`. */
  readonly maxEntries: number
}

/**
 * Actualización viva de los límites de `fs` (6.5).
 *
 * Solo lleva claves de **límites operacionales**; un parche con cualquier otra clave se rechaza.
 * Los límites son de la sesión: el backend recibe la instantánea en cada operación y no guarda
 * estado de política.
 */
export interface FsPolicyUpdate {
  /** Tamaño máximo de un archivo de texto, en bytes. */
  readonly maxBytes?: number
  /** Máximo de entradas que `listDirectory` devuelve antes de fallar con `too_large`. */
  readonly maxEntries?: number
  /** Máximo de archivos que un `apply_patch` puede tocar. */
  readonly maxPatchFiles?: number
  /** Máximo de bytes del texto de un `apply_patch`. */
  readonly maxPatchBytes?: number
}

/**
 * Identidad estable de un destino en el mundo de ejecución del backend.
 *
 * `targetKey` es opaco: solo el backend que lo produjo lo interpreta. `displayPath` es la ruta que
 * ven el modelo y la UI; puede ser una ruta local, una ruta relativa al workspace o un URI remoto.
 */
export interface FsTarget {
  readonly targetKey: string
  readonly displayPath: string
}

declare const fsVersionBrand: unique symbol

/**
 * Versión opaca de un archivo.
 *
 * La produce el backend y la política no la interpreta: el backend local usa SHA-256 del contenido;
 * otro puede usar una revisión remota o una identidad de stat. Su único contrato es que dos
 * observaciones del mismo contenido en el mismo backend produzcan el mismo token.
 */
export type FsVersion = string & { readonly [fsVersionBrand]: "FsVersion" }

/** Marca una cadena como versión de backend. Solo para implementaciones de `FsBackend`. */
export function asFsVersion(token: string): FsVersion {
  return token as FsVersion
}

/** Metadata de un destino: nunca contenido y nunca la versión (esa sale de `readText`). */
export interface FsInfo {
  readonly kind: "file" | "directory" | "other"
  /** Tamaño en bytes cuando el backend lo conoce. */
  readonly size?: number
}

/**
 * Observación de un destino en la sesión.
 *
 * `present` guarda la versión que la guarda compara; `absent` es una observación explícita de que
 * el destino no existía, que habilita `not_found` de edición y detecta un archivo que apareció
 * después.
 */
export type FsObservation =
  | { readonly kind: "present"; readonly version: FsVersion }
  | { readonly kind: "absent" }

/** Intención de una mutación: crear solo si no existe o reemplazar una versión observada. */
export type FsWriteIntent =
  | { readonly kind: "createIfAbsent" }
  | { readonly kind: "replaceIfVersion"; readonly version: FsVersion }

/**
 * Observación que la capacidad `fs` publica para la política de la sesión (D243).
 *
 * Se despacha en modo `serial` tras una lectura correcta, una ausencia y cada mutación confirmada.
 * La política la anota; nadie la cambia.
 */
export interface FsObserved {
  readonly sessionId: string
  readonly target: FsTarget
  readonly observation: FsObservation
}

/**
 * Decisión de una política sobre la intención de una mutación (D243).
 *
 * `allow` lleva la intención que el backend revalidará bajo su lock; `refuse` la rechaza con el
 * código del harness y un motivo legible. Sin decisión —o con un veto— la mutación falla cerrada.
 */
export type FsIntentDecision =
  | { readonly outcome: "allow"; readonly intent: FsWriteIntent }
  | {
    readonly outcome: "refuse"
    readonly code: "conflict" | "permission_denied"
    readonly reason: string
  }

/**
 * Petición de intención para una escritura de texto (D243).
 *
 * La política la devuelve con `decision` fijada. `operation` sale del `stat` de la capacidad, no de
 * la política: es lo que distingue crear de reemplazar. `content` permite vetar por contenido sin
 * que la capacidad relea nada.
 */
export interface FsWriteIntentRequest {
  readonly sessionId: string
  readonly target: FsTarget
  readonly operation: "create" | "update"
  readonly content: string
  /** La pone la política; ausente o sin `allow` es fallo cerrado. */
  readonly decision?: FsIntentDecision
}

/**
 * Petición de intención para una edición (D243, D260).
 *
 * La política decide permitir o rechazar, pero **no aporta la versión**: la base de
 * `replaceIfVersion` la fija el servicio con la lectura de la misma llamada (D260).
 */
export interface FsEditIntentRequest {
  readonly sessionId: string
  readonly target: FsTarget
  readonly edit: FsEditRequest
  /** La pone la política; ausente o sin `allow` es fallo cerrado. */
  readonly decision?: FsIntentDecision
}

/** Resultado de una mutación de archivo. */
export interface FsWriteResult {
  /** Destino escrito, con su identidad opaca. */
  readonly target: FsTarget
  /** `create` si el archivo no existía y se creó; `update` si se reemplazó. */
  readonly operation: "create" | "update"
  readonly bytes: number
  /** Versión del contenido **después** de escribir; la guarda la usa en la mutación siguiente. */
  readonly version: FsVersion
  /**
   * Contenido anterior normalizado a LF, o `null` si el archivo no existía. Opcional porque un
   * backend remoto puede no devolver la base del diff.
   */
  readonly before?: string | null
  /** Contenido escrito normalizado a LF. Opcional por la misma razón. */
  readonly after?: string
}

/** Reemplazo exacto de un fragmento de texto por otro (M10). */
export interface FsEditRequest {
  /** Texto exacto que se busca. Debe ser no vacío. */
  readonly oldText: string
  /** Texto que lo sustituye. */
  readonly newText: string
  /**
   * Reemplaza todas las apariciones. Sin él, `oldText` debe aparecer **exactamente una vez**: cero
   * o varias apariciones son `invalid_input`, porque una edición ambigua no es una edición.
   */
  readonly replaceAll?: boolean
}

/** Resultado de una edición: una escritura más el número de reemplazos aplicados. */
export interface FsEditResult extends FsWriteResult {
  readonly replacements: number
  /**
   * `true` si el contenido cambió desde la lectura que observó el modelo (D260).
   *
   * La edición se aplicó igual —su base es la lectura de la misma llamada, que es la que produjo el
   * diff aprobado—, y el cambio externo que quedó fuera del ancla se conserva. No es una fusión:
   * con el ancla ambigua la edición sigue fallando.
   */
  readonly rebased?: boolean
}

/**
 * Lo que un backend de `fs` garantiza, más allá de leer (D252).
 *
 * `read` no se declara: siempre está. Cada feature verdadera exige el método que la implementa y
 * cada método presente exige su feature; el constructor de la capacidad rechaza la incoherencia en
 * vez de dejar una tool que falla en la primera llamada.
 */
export interface FsFeatures {
  /** Crear y reemplazar texto completo, y borrar un archivo (`writeText`/`editText`/`remove`). */
  readonly write: boolean
  /** Lectura y escritura binaria (`readBytes`/`writeBytes`). */
  readonly bytes: boolean
  /** Crear directorios y borrar uno vacío (`resolveDirectory`/`makeDir`/`remove`). */
  readonly dirs: boolean
  /** Mover sin sobrescribir (`move`). */
  readonly move: boolean
  /** Crear symlinks (`symlink`). */
  readonly links: boolean
}

/** Resultado de una mutación que no es una escritura de texto. */
export interface FsMutationResult {
  readonly target: FsTarget
  readonly operation: "mkdir" | "delete" | "move" | "symlink" | "write-bytes"
  readonly bytes?: number
  readonly version?: FsVersion
}

/** Un archivo tocado por un parche, tal como lo ve el modelo (D255, D257). */
export interface FsPatchFileResult {
  readonly path: string
  readonly operation: "add" | "update" | "delete" | "move"
  /** Destino de un `Move to:`. */
  readonly movedTo?: string
  /** `true` si el bloque se encontró con la escalera difusa y no exacto. */
  readonly fuzzy?: boolean
}

/** Archivo que no se pudo aplicar en un parche parcial (D255). */
export interface FsPatchFailure {
  readonly path: string
  readonly reason: string
}

/**
 * Resultado de `applyPatch` (D255).
 *
 * En un parche completo, `files` es lo aplicado y los totales son suyos. Un fallo a mitad de la
 * aplicación no revierte lo anterior: se devuelve `partial: true` con `applied` y `failed`, sin
 * fingir una transacción.
 */
export interface FsPatchResult {
  readonly files: readonly FsPatchFileResult[]
  readonly additions: number
  readonly deletions: number
  readonly partial?: boolean
  /** Archivos aplicados antes del fallo, cuando `partial` es `true`. */
  readonly applied?: number
  readonly failed?: FsPatchFailure
}

/**
 * Puerto del mundo de ejecución que consume la capacidad `fs`.
 *
 * Cada backend decide cómo resolver un nombre a un `FsTarget` estable, cómo producir la versión, qué
 * features garantiza y cómo aplicar una intención. La capacidad no interpreta ni el target ni la
 * versión: solo los guarda y los devuelve. Los errores deben ser `HarnessError` con los códigos
 * genéricos de la capacidad (`not_found`, `invalid_input`, `too_large`, `permission_denied`,
 * `conflict`, `outside_roots`), para que la política y las tools no dependan del backend.
 *
 * `readText`/`list`/`writeText`/`editText` reciben la instantánea de límites de la sesión: los
 * límites son política viva de la capacidad (6.5), no estado del backend.
 *
 * Los métodos de mutación son opcionales y su presencia la declara `features` (D252): una tool no se
 * registra si el backend no la puede cumplir.
 */
export interface FsBackend {
  /** `true` si el backend puede mutar. Coherente con `features`. */
  readonly writable: boolean
  /** Lo que el backend garantiza: el contrato de qué tools puede montar la composición. */
  readonly features: FsFeatures
  /** Traduce un nombre del modelo a la identidad del backend. */
  resolve(path: string, signal?: AbortSignal): Promise<FsTarget>
  /** Metadata del target; `undefined` si no existe. */
  stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined>
  /** Lee el texto completo y devuelve la versión de los bytes leídos. */
  readText(
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<{ readonly text: string; readonly version: FsVersion }>
  /** Entradas directas de un directorio. */
  list(
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<readonly FsTarget[]>
  /** Lectura binaria completa; requiere la feature `bytes`. */
  readBytes?(
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly version: FsVersion }>
  /** Escritura binaria; requiere la feature `bytes`. */
  writeBytes?(
    target: FsTarget,
    bytes: Uint8Array,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /** Escritura completa; requiere la feature `write`. */
  writeText?(
    target: FsTarget,
    content: string,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsWriteResult>
  /** Reemplazo literal; requiere la feature `write`. */
  editText?(
    target: FsTarget,
    edit: FsEditRequest,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsEditResult>
  /** Resuelve un directorio que puede no existir con sus padres; requiere la feature `dirs`. */
  resolveDirectory?(path: string, signal?: AbortSignal): Promise<FsTarget>
  /** Crear un directorio; `parents` decide si se crean los que falten. Requiere `dirs`. */
  makeDir?(
    target: FsTarget,
    options: { readonly parents: boolean },
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /** Borrar un archivo o un directorio vacío; requiere `write` (archivo) o `dirs` (directorio). */
  remove?(target: FsTarget, signal?: AbortSignal): Promise<FsMutationResult>
  /** Mover sin sobrescribir; requiere la feature `move`. */
  move?(
    target: FsTarget,
    destination: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /** Crear un symlink; requiere la feature `links`. */
  symlink?(
    target: FsTarget,
    link: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
}

/**
 * Acceso a filesystem de una sesión.
 *
 * La lectura (6.1) resuelve cada ruta a un target del backend y registra la observación —presente
 * con su versión, o ausente—; la escritura (M10) exige esa observación para reemplazar un archivo
 * existente y crea uno nuevo sin lectura previa. La edición exige una observación presente y usa
 * como base la lectura de la misma llamada (D260). El backend revalida la intención al escribir; el
 * lock del backend local serializa mutaciones del mismo target y la publicación es atómica por
 * contrato del backend (D241).
 *
 * `limits` es la instantánea **vigente de la sesión**, no la del montaje: `update` la sustituye sin
 * recargar la fiber y la operación siguiente ya la ve (6.5). `writable` sí es del montaje.
 */
export interface FsService {
  /** Límites vivos de la sesión; se entregan al backend en cada operación. */
  readonly limits: FsLimits
  /**
   * `true` si la sesión puede escribir. Una composición de solo lectura deja las mutaciones
   * cerradas y no monta `fsWriteTools`; el valor es del montaje y no se cambia en vivo.
   */
  readonly writable: boolean
  /** Lo que el backend garantiza; las familias de tools se montan por feature (D252). */
  readonly features: FsFeatures
  /** Resuelve un nombre a la identidad del backend (útil para plugins de presentación). */
  resolve(path: string, signal?: AbortSignal): Promise<FsTarget>
  readTextFile(path: string): Promise<string>
  /**
   * Rutas de presentación de las entradas de un directorio, ordenadas. El backend decide si el
   * `targetKey` de una entrada es un symlink; el servicio no lo interpreta.
   */
  listDirectory(path: string): Promise<readonly string[]>
  stat(path: string): Promise<FsStat>
  /**
   * Escribe el archivo completo (M10).
   *
   * Sobre un archivo existente exige una **lectura previa en esta sesión** con la misma versión:
   * sin ella, o si el contenido cambió desde entonces, falla con `conflict`. Sobre uno nuevo lo
   * crea si el directorio padre existe; no crea directorios. El contenido se escribe en UTF-8 y no
   * puede superar `maxBytes`.
   */
  writeTextFile(
    path: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<FsWriteResult>
  /**
   * Reemplazo exacto de texto sobre un archivo existente y observado (M10).
   *
   * Aplica la misma guarda de política que `writeTextFile` y escribe el resultado completo: el
   * archivo se reemplaza, no se parchea en el sitio. La base de la guarda es la lectura de **esta
   * misma llamada** (D260), que es la que produce el diff aprobado y la que el backend revalida bajo
   * su lock; un cambio entre la aprobación y la escritura falla con `conflict`, y uno anterior fuera
   * del ancla se aplica con `rebased: true`. Cero apariciones de `oldText`, más de una sin
   * `replaceAll`, o un reemplazo que no cambia el contenido son `invalid_input`.
   */
  editTextFile(
    path: string,
    edit: FsEditRequest,
    signal?: AbortSignal,
  ): Promise<FsEditResult>
  /**
   * Crea un directorio (P13), con sus padres salvo que `parents` sea `false`.
   *
   * Un directorio que ya existe es un no-op; un archivo en esa ruta es `invalid_input`. La ruta se
   * resuelve con `resolveDirectory`, que canoniza el ancestro existente más profundo y comprueba la
   * contención. Necesita la feature `dirs`.
   */
  makeDirectory(
    path: string,
    options?: { readonly parents?: boolean },
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /**
   * Borra un archivo o un directorio **vacío** (P13).
   *
   * Un directorio con entradas es `invalid_input` y un root declarado es `permission_denied`; el
   * borrado recursivo no está soportado (P45). Necesita la feature `write` para archivos y `dirs`
   * para directorios.
   */
  removePath(path: string, signal?: AbortSignal): Promise<FsMutationResult>
  /**
   * Mueve un archivo o directorio sin sobrescribir el destino (P13).
   *
   * El origen no puede ser un root y el destino no puede existir. Cruzar de dispositivo es
   * `invalid_input`. Necesita la feature `move`.
   */
  movePath(
    path: string,
    destination: string,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /**
   * Crea un symlink (P13).
   *
   * `target` es lo que el enlace referencia y `path` el enlace; ambos se resuelven dentro de los
   * roots, y un destino que apunte fuera es `outside_roots`. El enlace no puede existir. Necesita la
   * feature `links`.
   */
  createSymlink(
    target: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /** Lee un archivo binario; el tope es `maxBytes`. Necesita la feature `bytes`. */
  readBinaryFile(path: string): Promise<{
    readonly path: string
    readonly bytes: Uint8Array
    readonly version: FsVersion
  }>
  /**
   * Escribe un archivo binario completo.
   *
   * La base de la guarda es la lectura de la misma llamada cuando el archivo existe; crear no exige
   * lectura previa. El contenido no puede superar `maxBytes`. Necesita la feature `bytes`.
   */
  writeBinaryFile(
    path: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  /**
   * Aplica un parche con la gramática de Codex (D255).
   *
   * Primero parsea, resuelve y pre-valida **todo** —incluida la intención de cada archivo—: un fallo
   * de validación no toca nada. Después pide **una sola** aprobación `fs.patch` y aplica en orden;
   * si una escritura falla, lo aplicado queda y el resultado lo dice con `partial: true`.
   */
  applyPatch(patch: string, signal?: AbortSignal): Promise<FsPatchResult>
  /**
   * Sustituye los límites vivos de esta sesión.
   *
   * El parche se valida con las mismas reglas que las opciones del provider y se rechaza con
   * `TypeError` si trae una clave que no es de política. El backend no cambia: recibe los límites
   * nuevos en la operación siguiente.
   */
  update(patch: FsPolicyUpdate): void
}

/**
 * Límites vigentes de la capacidad `shell`.
 *
 * El provider los declara y cada llamada puede acortarlos, nunca ampliarlos: la política es del
 * componente, no del modelo ni de la tool.
 */
export interface ShellLimits {
  /** Plazo máximo de un proceso, en milisegundos. */
  readonly timeoutMs: number
  /** Tope de bytes **por flujo**, aplicado a `stdout` y a `stderr` antes de devolver la salida. */
  readonly maxOutputBytes: number
}

/** Petición de ejecución de un proceso, con argumentos estructurados y nunca una cadena de shell. */
export interface ShellRunRequest {
  readonly command: string
  /** Argumentos, uno por elemento de `argv`. Omitirlos es ejecutar el comando sin argumentos. */
  readonly args?: readonly string[]
  /** Directorio de trabajo; debe caer dentro de un `cwdRoot`. Si falta, el primer root declarado. */
  readonly cwd?: string
  /** Plazo para esta llamada; se recorta al configurado en el provider. */
  readonly timeoutMs?: number
  /** Tope de bytes por flujo para esta llamada; se recorta al configurado en el provider. */
  readonly maxOutputBytes?: number
}

/** Resultado de un proceso terminado. */
export interface ShellResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
  /** `true` si `stdout` o `stderr` se recortaron en `maxOutputBytes`. */
  readonly truncated: boolean
}

/**
 * Actualización viva de la política de `shell` (6.5).
 *
 * Solo límites operacionales: la allowlist de comandos y los roots del `cwd` son ámbito de la
 * composición y un parche con esas claves —o con cualquier otra— se rechaza.
 */
export interface ShellPolicyUpdate {
  /** Plazo máximo de un proceso, en milisegundos. */
  readonly timeoutMs?: number
  /** Tope de bytes por flujo, aplicado a `stdout` y a `stderr`. */
  readonly maxOutputBytes?: number
}

/**
 * Ejecución de procesos externos acotada por una allowlist de comandos y roots de `cwd` (D93).
 *
 * Cada llamada pasa por el `approval` de la sesión **antes** de lanzar nada: sin capacidad de
 * autorización, sin sesión en la que pedirla o sin una decisión `allowed`, el proceso no arranca.
 * La allowlist se comprueba antes de pedir autorización, así que un comando no declarado ni
 * siquiera genera una solicitud. La clase de efecto es irreversible: el comando puede mutar el
 * sistema y la capacidad no puede deshacerlo.
 *
 * La autorización vive en el servicio y aplica la política de `approval`, así que la llamada no pasa
 * por el waterfall `tools.pre_execute`: un observador de ese seam no ve `run_command` ni puede
 * vetarlo. La autoridad es la política de la sesión, que decide por `kind` (`shell`).
 *
 * `limits` es la instantánea vigente, no la del montaje (6.5); `commands` y `cwdRoots` sí son del
 * montaje.
 */
export interface ShellService {
  /** Allowlist declarada al montar la capacidad, tal como se configuró. Comparación exacta. */
  readonly commands: readonly string[]
  /** Roots dentro de los que puede caer el `cwd`, tal como se configuraron. */
  readonly cwdRoots: readonly string[]
  /** Límites aplicados por el provider. */
  readonly limits: ShellLimits
  run(request: ShellRunRequest, signal?: AbortSignal): Promise<ShellResult>
  /**
   * Sustituye los límites vivos de esta sesión; rechaza con `TypeError` una clave que no sea de
   * política.
   */
  update(patch: ShellPolicyUpdate): void
}

/**
 * Límites vigentes de la capacidad `web`.
 *
 * Como en `shell`, el provider los declara y cada llamada puede acortarlos, nunca ampliarlos: la
 * política es del componente y no del modelo ni de la tool.
 */
export interface WebLimits {
  /** Plazo máximo de una petición, en milisegundos; cubre la cadena de redirects completa. */
  readonly timeoutMs: number
  /** Tope de bytes del cuerpo de la respuesta, aplicado al leer el stream. */
  readonly maxBytes: number
  /** Número máximo de redirects seguidos antes de fallar. */
  readonly maxRedirects: number
}

/** Petición HTTP acotada por la política de la capacidad. */
export interface WebFetchRequest {
  /** URL absoluta; el esquema se limita a `http`/`https` y el host a la allowlist. */
  readonly url: string
  /** Método HTTP en mayúsculas. Por defecto `GET`. Los que mutan exigen autorización. */
  readonly method?: string
  /** Cabeceras adicionales. Al cambiar de origen en un redirect se descartan las sensibles. */
  readonly headers?: Readonly<Record<string, string>>
  /** Cuerpo de la petición, solo para métodos que mutan. */
  readonly body?: string
  /** Plazo para esta llamada; se recorta al configurado en el provider. */
  readonly timeoutMs?: number
  /** Tope de bytes para esta llamada; se recorta al configurado en el provider. */
  readonly maxBytes?: number
}

/**
 * Respuesta de una petición HTTP.
 *
 * `bodyData` son los bytes entregados y `text` su decodificación tolerante en UTF-8: el recorte se
 * decide sobre bytes, así que `bodyData` —no el texto— es la autoridad de lo que llegó, y un cuerpo
 * binario produce un texto con caracteres de reemplazo sin que eso sea un error de la capacidad.
 */
export interface WebResponse {
  readonly status: number
  readonly statusText: string
  /** URL final, después de los redirects seguidos. */
  readonly url: string
  readonly headers: readonly (readonly [string, string])[]
  /** Cuerpo decodificado en UTF-8 con reemplazo; es una proyección con pérdida de `bodyData`. */
  readonly text: string
  /** Bytes del cuerpo entregado. */
  readonly bodyData: Uint8Array
  /** Número de bytes entregados; igual a `bodyData.byteLength`. */
  readonly bytes: number
  /** `true` si el cuerpo tenía más bytes que el tope aplicado. */
  readonly truncated: boolean
  /** Redirects seguidos hasta la respuesta final. */
  readonly redirects: number
}

/**
 * Acceso a la red acotado por una allowlist de hosts (D94).
 *
 * Cada salto —la URL pedida y cada redirect— revalida el esquema y la allowlist, así que una
 * redirección no puede llevar la petición a un host que la allowlist no declaró. Los métodos que
 * mutan (`POST`, `PUT`, `PATCH`, `DELETE`) pasan además por el `approval` de la sesión con
 * `kind: "web.mutate"`; `GET` y `HEAD` solo leen y no consultan. La autorización vive en el servicio
 * y no en el clasificador de la tool, así que cubre también al llamador directo: la llamada **no**
 * viaja por el waterfall `tools.pre_execute`.
 *
 * `limits` es la instantánea vigente, no la del montaje (6.5); la allowlist y los métodos sí son del
 * montaje.
 */
export interface WebService {
  /**
   * Allowlist de hosts tal como se configuró; `["*"]` significa que no hay allowlist.
   */
  readonly hosts: readonly string[]
  /** Métodos permitidos, en mayúsculas. */
  readonly methods: readonly string[]
  /** Límites aplicados por el provider. */
  readonly limits: WebLimits
  fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebResponse>
  /**
   * Sustituye los límites vivos de esta sesión; rechaza con `TypeError` una clave que no sea de
   * política.
   */
  update(patch: WebPolicyUpdate): void
}

/**
 * Actualización viva de la política de `web` (6.5).
 *
 * Solo límites operacionales: la allowlist de hosts y los métodos permitidos son ámbito de la
 * composición y un parche con esas claves —o con cualquier
 * otra— se rechaza. `maxBodyBytes` acota el cuerpo de la **petición** y por eso no forma parte de
 * `WebLimits`, que describe el cuerpo de la respuesta (F3 de la revisión de la 6.5).
 */
export interface WebPolicyUpdate {
  /** Plazo máximo de la cadena completa de saltos, en milisegundos. */
  readonly timeoutMs?: number
  /** Tope de bytes del cuerpo de la respuesta. */
  readonly maxBytes?: number
  /** Tope de bytes del cuerpo de una petición. */
  readonly maxBodyBytes?: number
  /** Redirects seguidos como máximo. */
  readonly maxRedirects?: number
}

/** Ventana de recencia portable para búsqueda web (D327). */
export type WebSearchRecency = "day" | "week" | "month" | "year"

/**
 * Modo efectivo de la cascada de búsqueda web en la sesión (D327).
 *
 * - `backend`: hay un adaptador propio configurado (nivel 1); se registra la tool `web_search` y no
 *   se activa búsqueda nativa del proveedor.
 * - `provider`: no hay backend propio, pero la sesión habilita el respaldo nativo (nivel 2) cuando
 *   el `Llm` activo declara `capabilities.webSearch === true`.
 * - `none`: búsqueda deshabilitada (nivel 3); ni tool local ni respaldo de proveedor.
 */
export type WebSearchMode = "backend" | "provider" | "none"

/** Petición de búsqueda web acotada (D327). */
export interface WebSearchRequest {
  /** Consulta de búsqueda (no vacía, sin caracteres de control). */
  readonly query: string
  /** Número máximo de resultados; acorta el tope del provider, nunca lo amplía. */
  readonly maxResults?: number
  /** Allowlist opcional de dominios para esta consulta. */
  readonly domains?: readonly string[]
  /** Filtro temporal opcional cuando el backend lo admite. */
  readonly recency?: WebSearchRecency
  /** Plazo de esta llamada en milisegundos; acorta el del provider, nunca lo amplía. */
  readonly timeoutMs?: number
}

/** Un resultado estructurado y acotado de búsqueda web (D327). */
export interface WebSearchResultItem {
  readonly title: string
  readonly url: string
  readonly snippet: string
  readonly publishedAt?: string
}

/** Respuesta normalizada de una búsqueda web (D327). */
export interface WebSearchResponse {
  readonly query: string
  /** Identificador del backend que resolvió la consulta (`brave`, `tavily`, `searxng`, …). */
  readonly provider: string
  readonly results: readonly WebSearchResultItem[]
  /** `true` si algún snippet o el listado se recortó por los límites de la capacidad. */
  readonly truncated?: boolean
}

/** Límites operacionales vigentes de `webSearch` en una sesión (D327). */
export interface WebSearchLimits {
  readonly timeoutMs: number
  readonly maxResults: number
  readonly maxSnippetChars: number
  readonly maxSearchesPerTurn: number
  readonly maxResponseBytes: number
}

/** Actualización viva de los límites de `webSearch` (D327). */
export interface WebSearchPolicyUpdate {
  readonly timeoutMs?: number
  readonly maxResults?: number
  readonly maxSnippetChars?: number
  readonly maxSearchesPerTurn?: number
  readonly maxResponseBytes?: number
}

/**
 * Servicio de búsqueda web con respaldo en cascada (D327).
 *
 * Unifica el nivel 1 (adaptadores sobre `WebFetchPort` + tool `web_search`) y la puerta de
 * autorización/auditoría del nivel 2 (búsqueda nativa del proveedor LLM vía `LlmRequest.webSearch`),
 * siempre pasando por `approval.authorize` con clase `web.search` y emitiendo
 * `capability.operation`.
 */
export interface WebSearchService {
  /** Nivel efectivo de la cascada en esta sesión (`backend`, `provider` o `none`). */
  readonly mode: WebSearchMode
  /** Nombre del backend activo en nivel 1; `"provider"` o `"none"` en los demás modos. */
  readonly provider: string
  /** Límites vigentes de la sesión. */
  readonly limits: WebSearchLimits
  /** Ejecuta una búsqueda local (nivel 1). Falla cerrado si `mode !== "backend"`. */
  search(request: WebSearchRequest, signal?: AbortSignal): Promise<WebSearchResponse>
  /**
   * Autoriza y devuelve las opciones de búsqueda de proveedor para el turno (nivel 2).
   *
   * Devuelve `undefined` si `mode !== "provider"`, si falta `approval` o si la política no concede
   * `allowed`. Nunca lanza por denegación para no interrumpir la conversación sin búsqueda.
   */
  authorizeProviderSearch?(signal?: AbortSignal): Promise<LlmWebSearchOptions | undefined>
  /** Reinicia el contador de búsquedas por turno al abrir un nuevo turno del agente. */
  resetTurn?(): void
  /** Sustituye los límites vivos de esta sesión. */
  update(patch: WebSearchPolicyUpdate): void
}

/**
 * Desenlace de una autorización.
 *
 * `cancelled` es «no hubo concesión y no por una decisión explícita»: cubre la cancelación de la
 * ejecución que esperaba y el vencimiento del plazo cuando se configura con `defaultOutcome`
 * `cancelled`. No es una negativa de nadie, y tampoco una autorización.
 */
export type ApprovalOutcome = "allowed" | "denied" | "cancelled"

/**
 * Marca que sustituye a un detalle que no se puede entregar por JSON.
 *
 * Un `details` circular o con un `BigInt` no se puede serializar, y el transporte SSE serializa
 * cada evento para escribirlo: dejarlo pasar envenena el frame que lo lleva. El valor se sustituye
 * en el origen para que la solicitud siga siendo decidible por `kind` y `summary`.
 */
export const UNSERIALIZABLE = "[details omitted: not JSON-serializable]"

/** `true` si el valor se puede entregar por JSON sin lanzar. `Map`/`Set` pasan, pero se vacían. */
export function isJsonSerializable(value: unknown): boolean {
  try {
    JSON.stringify(value)
    return true
  } catch {
    return false
  }
}

/**
 * Contexto que la política de autorización recibe para decidir.
 *
 * Vive aquí y no en la capacidad porque es parte del contrato del servicio: la política es la
 * **autoridad** de la sesión y una actualización viva la sustituye (6.5).
 */
export interface ApprovalPolicyContext {
  /** Clase declarada por la tool o por la capacidad: `shell`, `fs.write`, `web.mutate`, … */
  readonly kind: string
  readonly sessionId: string
  /** Tool que pidió la autorización; cadena vacía si la pidió una capacidad en su servicio. */
  readonly tool: string
  readonly input: unknown
  /** Resumen legible de la llamada. */
  readonly summary: string
  /**
   * Los `details` declarados por la tool **no** forman parte de este contexto: son lo que el
   * transporte muestra a la persona que decide, no una señal para la política. Decidir por el
   * detalle exigiría ampliar el contrato, no leerlo por la puerta de atrás.
   */
  // (documentado, sin campo: la política decide por `kind`, `tool` y `input`)
}

/**
 * Decisión automática por clase de operación.
 *
 * `allow` autoriza sin consultar, `deny` niega con motivo y `ask` publica la solicitud para que la
 * conteste un cliente. Sin política, toda autorización declarada se pregunta.
 */
export type ApprovalPolicy = (context: ApprovalPolicyContext) => "allow" | "ask" | "deny"

/**
 * Actualización viva de la política de `approval` (6.5).
 *
 * Es la **autoridad** de la sesión: sustituir `policy` cambia el veredicto de la operación
 * siguiente sin recargar la fiber. `createId` no está: es identidad del provider y exige recomponer.
 */
export interface ApprovalPolicyUpdate {
  readonly policy?: ApprovalPolicy
  /**
   * Autoriza sin preguntar la clase de operación que la política manda a `ask`; un `deny` de la
   * política sigue negando y las clases exentas —instalar un artefacto— siguen consultando.
   * Cambiarlo en vivo aplica a la operación siguiente; una solicitud ya pendiente no se resuelve
   * sola.
   */
  readonly auto?: boolean
  /** Plazo máximo para resolver una solicitud, en milisegundos. */
  readonly timeoutMs?: number
  /** Desenlace cuando nadie resuelve dentro del plazo; solo valores que no autorizan. */
  readonly defaultOutcome?: Extract<ApprovalOutcome, "denied" | "cancelled">
}

/** Solicitud de autorización tal como la ve quien decide y como viaja al cliente. */
export interface ApprovalRequest {
  readonly id: string
  readonly sessionId: string
  /** Clase de la operación: `shell`, `fs.write`, `web.mutate`, … */
  readonly kind: string
  /** Tool que la pidió, cuando la petición nace del seam de tools. */
  readonly tool?: string
  /** Resumen legible para la persona que decide. */
  readonly summary: string
  /** Detalle opcional para el cliente; debe ser serializable a JSON si viaja por SSE. */
  readonly details?: unknown
  /** Huella del input para la auditoría; el input completo no viaja al cliente. */
  readonly inputDigest?: string
  /** Llamada del turno que pidió la autorización, cuando la petición nace del seam de tools. */
  readonly toolCallId?: string
  /** Artefacto al que se ata la aprobación, cuando la operación instala uno (P2 e I9). */
  readonly artifact?: ApprovalArtifact
}

/** Ámbitos de decisión que una sesión puede aplicar (M4b). */
export type ApprovalScope = "once" | "workspace"

/** Decisión sobre una solicitud. Solo `allowed` ejecuta. */
export interface ApprovalDecision {
  readonly outcome: ApprovalOutcome
  readonly reason?: string
  /**
   * Amplitud de la decisión: `once` vale para esa solicitud y ninguna otra; `workspace` crea una
   * regla persistente para la operación exacta (mismo `kind`, `tool` y huella del input). Sin
   * almacén de reglas montado, `workspace` no está disponible y `resolve` lo rechaza.
   */
  readonly scope?: ApprovalScope
}

/**
 * Quién cerró una solicitud (M4a).
 *
 * `client` es una decisión de un transporte; `timeout`, `cancel` y `unload` son desenlaces del
 * harness; `auto` es el modo automático de la sesión, que autoriza sin publicar una solicitud y deja
 * el registro igual. Se registran para que la auditoría no atribuya al cliente una decisión que no
 * tomó.
 */
export type ApprovalDecisionSource = "client" | "timeout" | "cancel" | "unload" | "auto"

/**
 * Artefacto al que se ata una aprobación (P2 e I9 del modelo).
 *
 * `id@hash` identifica la versión concreta y `scope` su ámbito de declaración —sesión o perfil—,
 * distinto del `scope` de la decisión, que dice cuánto dura el permiso.
 */
export interface ApprovalArtifact {
  readonly id: string
  readonly hash: string
  readonly scope: ExtensionScope
  /**
   * Huella del plan que cubre la instalación (D217, B.3).
   *
   * La aprobación por artefacto sigue atada a `id@hash`; esta huella dice **qué conjunto** se
   * aprobó con la misma tarjeta, para que la auditoría no dependa de leer el perfil después.
   */
  readonly plan?: string
}

/**
 * Registro durable de una aprobación resuelta (M4a).
 *
 * Es lo que el store escribe en el `.jsonl` y lo que el lector salta del transcript. No guarda el
 * input completo: guarda el resumen que declaró la tool y una huella SHA-256 del JSON canónico, para
 * reconocer la misma operación sin filtrar argumentos sensibles o enormes. `artifact` ata la
 * decisión a `id@hash` cuando la operación instala un artefacto.
 */
export interface ApprovalAudit {
  readonly approvalId: string
  /** Clase de la operación: `shell`, `fs.write`, `web.mutate`, … */
  readonly kind: string
  /** Tool que la pidió, cuando la petición nace del seam de tools. */
  readonly tool?: string
  /** Resumen legible de lo que se autorizó. */
  readonly summary: string
  readonly outcome: ApprovalOutcome
  readonly reason?: string
  /** SHA-256 en hexadecimal del JSON canónico del input; ausente si no era serializable. */
  readonly inputDigest?: string
  /** Amplitud efectiva de la decisión: `workspace` solo si la regla llegó a guardarse. */
  readonly scope?: ApprovalScope
  /** Motivo por el que una regla de workspace no se pudo guardar; el ámbito queda en `once`. */
  readonly ruleError?: string
  /** Quién cerró la solicitud: el cliente, el plazo, la cancelación del run o el desmontaje. */
  readonly decidedBy: ApprovalDecisionSource
  readonly artifact?: ApprovalArtifact
}

/**
 * Regla persistente de autorización para una operación exacta (M4b).
 *
 * No es un permiso por clase ni por tool: ata `kind`, `tool` y la huella del input, así que aprobar
 * un `git status` no aprueba un `git push`. El almacén la acota al workspace en su construcción.
 */
export interface ApprovalRule {
  readonly id: string
  /** Clase de la operación: `shell`, `fs.write`, `web.mutate`, … */
  readonly kind: string
  /** Tool que la pidió, cuando la petición nace del seam de tools. */
  readonly tool?: string
  /** Huella del input que la regla autoriza; obligatoria: sin ella la regla sería demasiado ancha. */
  readonly inputDigest: string
  readonly decision: "allow" | "deny"
  readonly createdAt: string
}

/**
 * Almacén de reglas persistentes de un workspace (M4b).
 *
 * El puerto está acotado al workspace en su construcción: el entrypoint elige el directorio y el
 * workspace, y el harness solo ve las reglas activas de ese ámbito. `add` genera el id y la fecha;
 * `revoke` devuelve `false` si la regla no existe o ya estaba revocada. Un fallo del almacén no
 * autoriza nada: la política sigue preguntando.
 */
export interface ApprovalRuleStore {
  list(): Promise<readonly ApprovalRule[]>
  add(input: Omit<ApprovalRule, "id" | "createdAt">): Promise<ApprovalRule>
  revoke(id: string): Promise<boolean>
}

/**
 * Operación que se quiere autorizar, con lo que la política necesita para decidir (D90/D93).
 *
 * Es la solicitud **más** el `input` de la operación: la política decide por `kind`, `tool` y sus
 * argumentos, mientras que el cliente que resuelve una consulta solo ve `kind`, `summary` y
 * `details`. `tool` es opcional porque una capacidad que autoriza en su propio servicio —`shell`
 * (6.3)— no habla en nombre de una tool del registro.
 */
export interface ApprovalOperation {
  readonly sessionId: string
  /** Clase de la operación: `shell`, `fs.write`, `web.mutate`, … */
  readonly kind: string
  readonly tool?: string
  /** Argumentos de la operación, tal como los ve quien la ejecuta. */
  readonly input?: unknown
  readonly summary: string
  readonly details?: unknown
  /** Llamada del turno que la pidió, cuando la operación nace del seam de tools (M21.6). */
  readonly toolCallId?: string
  /** Artefacto al que se ata la aprobación, cuando la operación instala uno. */
  readonly artifact?: ApprovalArtifact
}

/**
 * Autorización humana o automática (D90).
 *
 * `authorize` es la puerta que aplica la **política** de la capacidad (`allow`/`deny`/`ask`) y
 * consulta al cliente solo cuando la política lo pide; `request` es la consulta sin política, para
 * quien ya decidió preguntar. `resolve` contesta una solicitud pendiente desde un transporte y
 * devuelve `false` si el id no existe o ya se resolvió, porque cada solicitud es de un solo uso.
 * `pending` es la vista de lo que espera, para que un cliente que llega tarde pueda mostrarlo.
 */
export interface ApprovalService {
  /**
   * Aplica la política a una operación y resuelve el desenlace.
   *
   * Es la vía que hace que una capacidad fuera del seam de tools (el `shell` de la 6.3) respete
   * exactamente la misma política que una tool que declara `approval`: `allow` autoriza sin
   * preguntar, `deny` niega y solo `ask` publica una solicitud.
   */
  authorize(operation: ApprovalOperation, signal?: AbortSignal): Promise<ApprovalDecision>
  /** Pide autorización sin política. Sin decisión antes del plazo se aplica el desenlace por defecto. */
  request(request: Omit<ApprovalRequest, "id">, signal?: AbortSignal): Promise<ApprovalDecision>
  /** Contesta una solicitud pendiente; `false` si el id es desconocido o ya estaba resuelta. */
  resolve(id: string, decision: ApprovalDecision): boolean
  /** Solicitudes sin resolver, en orden de llegada. */
  pending(): readonly ApprovalRequest[]
  /**
   * Ámbitos de decisión que esta sesión puede aplicar.
   *
   * `once` siempre; `workspace` solo si la composición monta un `ApprovalRuleStore`. El transporte
   * lo consulta antes de aceptar una decisión con ámbito persistente, para no resolver una
   * solicitud que no se va a recordar.
   */
  scopes(): readonly ApprovalScope[]
  /**
   * La política viva de la sesión (M11).
   *
   * Es la lectura que necesita un árbol derivado para degradar la autoridad del padre: devuelve la
   * política **actual** —no una copia del montaje—, de modo que un `update` posterior también
   * alcanza a quien la consuma. No expone el plazo ni el desenlace por defecto, que no son
   * autoridad.
   */
  policy(): ApprovalPolicy
  /**
   * Si la sesión autoriza sin preguntar (`auto`) o según su política (`ask`).
   *
   * Es la lectura que publica la vista de la sesión para que el cliente diga en qué modo está y no
   * descubra el silencio de una aprobación por la ausencia de una tarjeta. No es una decisión: la
   * `deny` de la política y las clases exentas siguen mandando.
   */
  auto(): boolean
  /**
   * Sustituye la política, el modo automático o los plazos vivos de esta sesión.
   *
   * El cambio aplica a la operación siguiente —el veredicto de `authorize` y el plazo de una
   * solicitud se leen en cada llamada— y se rechaza con `TypeError` una clave que no sea de
   * política (6.5). Una solicitud **ya pendiente** conserva el plazo con que se pidió: reprogramarla
   * sería cambiar las reglas de una operación en vuelo (F2 de la revisión de la 6.5).
   */
  update(patch: ApprovalPolicyUpdate): void
}

/**
 * Capacidades que una plataforma declara (M5).
 *
 * El contrato de plataforma fija **qué puertos** existen, pero no podía decir qué runtime ofrece
 * cada capacidad: un host sin procesos no debe fingir `shell`. Cada paquete de plataforma exporta
 * `xxxCapabilities`; el contrato valida su forma con este lector y comprueba que lo declarado
 * coincide con lo que entrega. Una capacidad que un runtime no puede ofrecer se declara `false`; la
 * composición que la necesite falla cerrado al no recibir su puerto, y la capacidad no inventa un
 * default.
 *
 * `sandbox` es la primera capacidad opcional y sigue en `false` a propósito (D233): la contención de
 * procesos es un backend que aporta el host (`@rorqual/sandbox`) y no un puerto de plataforma.
 * Declararla disponible sin puerto sería fingir una frontera que la plataforma no entrega. Las
 * capacidades que no son puertos del contrato —`web` (fetch estándar) y `cli` (stdin)— no están aquí
 * y se documentan en la matriz de portabilidad.
 */
export type PlatformCapability =
  | "fs"
  | "sessions"
  | "shell"
  | "http"
  | "extensions"
  | "mcp"
  | "sandbox"

/** Lista canónica de capacidades del contrato de plataforma, en el orden de la matriz. */
export const PLATFORM_CAPABILITIES: readonly PlatformCapability[] = Object.freeze([
  "fs",
  "sessions",
  "shell",
  "http",
  "extensions",
  "mcp",
  "sandbox",
])

/** Disponibilidad declarada de cada capacidad en una plataforma. */
export type PlatformCapabilities = Readonly<Record<PlatformCapability, boolean>>

/**
 * Valida la declaración de una plataforma.
 *
 * Falla al construir el paquete, no al montar la composición: una declaración incompleta —una clave
 * ausente, una desconocida o un valor que no es booleano— es un defecto del paquete, y un
 * `undefined` no puede leerse como «no disponible» ni como «disponible». La lista de claves es
 * cerrada: añadir una capacidad al contrato rompe todas las plataformas hasta que la declaren.
 */
export function readPlatformCapabilities(value: unknown): PlatformCapabilities {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new TypeError("platform capabilities must be an object")
  }
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!(PLATFORM_CAPABILITIES as readonly string[]).includes(key)) {
      throw new TypeError(`unknown platform capability: ${key}`)
    }
  }
  const capabilities = {} as Record<PlatformCapability, boolean>
  for (const key of PLATFORM_CAPABILITIES) {
    const entry = record[key]
    if (typeof entry !== "boolean") {
      throw new TypeError(`platform capability "${key}" must be a boolean`)
    }
    capabilities[key] = entry
  }
  return Object.freeze(capabilities)
}

/**
 * Modo de ejecución de una sesión (M3).
 *
 * - `read-only`: no se permite mutar el workspace ni lanzar procesos que puedan hacerlo.
 * - `workspace-write`: se permite escribir dentro del workspace; el resto queda fuera.
 * - `full`: sin confinamiento adicional; es el comportamiento histórico.
 *
 * El modo declara **qué se permite**; cuánto se puede aplicar lo dice `ContainmentEnforcement`.
 */
export type ExecutionMode = "read-only" | "workspace-write" | "full"

/**
 * Modos de ejecución en orden de menor a mayor alcance.
 *
 * El orden es contrato de presentación y de política: el selector los muestra en este orden y un
 * tope de despliegue compara por índice.
 */
export const EXECUTION_MODES: readonly ExecutionMode[] = Object.freeze([
  "read-only",
  "workspace-write",
  "full",
])

/**
 * Grado de contención que un backend aplica a un modo.
 *
 * - `full`: el backend cubre todo lo que el modo promete.
 * - `partial`: cubre una parte y el resto es política; el reporte lo hace visible.
 * - `none`: no hay contención; solo es aceptable para `full`, que no promete ninguna.
 */
export type ContainmentEnforcement = "full" | "partial" | "none"

/**
 * Política que el backend aplica a un proceso (Fase 16).
 *
 * Viaja en cada llamada y no en el constructor del backend porque las raíces escribibles son de la
 * sesión: las resuelve el `shell`, que es quien conoce sus roots canónicos, y el backend no las ve
 * al montarse.
 */
export interface SandboxPolicy {
  readonly mode: ExecutionMode
  /** Raíces canónicas donde el modo permite escribir. Nunca vacío para `workspace-write`. */
  readonly writableRoots: readonly string[]
}

/** `argv` de un comando: lo único que un backend puede reescribir. */
export interface SandboxCommand {
  readonly command: string
  readonly args: readonly string[]
}

/**
 * Orden que el `shell` entrega a `confine`: el `argv` ya autorizado y su `cwd` canónico.
 *
 * El `cwd` viaja porque el perfil del sandbox tiene que mover el proceso al mismo directorio y no al
 * del harness; no forma parte de lo que el backend devuelve, así que envolver no lo cambia.
 */
export interface SandboxRequest extends SandboxCommand {
  readonly cwd: string
}

/** `argv` que el `shell` entrega al runner después de envolverlo. */
export type ConfinedCommand = SandboxCommand

/**
 * Veredicto del probe de un backend (Fase 16).
 *
 * Lo resuelve el **host** —ejecuta `probeCommand` con su runner— y se lo entrega al backend al
 * construirlo; el store no prueba nada. `enforcement` es el grado declarado por modo y el backend lo
 * refleja en `enforcement(mode)`: un modo que no figure con `full`/`partial` no se monta.
 */
export interface SandboxVerdict {
  readonly available: boolean
  /** Nombre del backend probado, el mismo que reporta la sesión. */
  readonly backend: string
  /** Grados por modo; `full` siempre `none`. */
  readonly enforcement: Readonly<Record<ExecutionMode, ContainmentEnforcement>>
  /** Motivo del probe fallido, para el mensaje accionable del host. */
  readonly reason?: string
}

/**
 * Backend de contención (M3, Fase 16).
 *
 * Declara qué modos puede aplicar, con qué grado, y **envuelve** el `argv` de cada proceso. No
 * ejecuta: el `CommandRunner` sigue siendo el puerto de ejecución, y el backend solo transforma el
 * spec. Un backend que declara `full`/`partial` y no puede envolver no cuenta como backend: el alta
 * falla cerrado. Sin backend, solo `full`/`none` existe.
 *
 * El núcleo no conoce plataformas: `probeCommand` es un `argv` puro que el host ejecuta, y qué
 * binario hay en cada SO lo decide el paquete del backend (D233/D234).
 */
export interface SandboxBackend {
  readonly name: string
  /** Comando de prueba, puro; lo ejecuta y lo interpreta el host. */
  probeCommand(): SandboxCommand
  /**
   * Grado que aplica a `mode`; `undefined` si no puede aplicarlo.
   *
   * Para `full` el núcleo no lo consulta: el modo histórico reporta siempre `none` y no se envuelve.
   */
  enforcement(mode: ExecutionMode): ContainmentEnforcement | undefined
  /** Envuelve el `argv` ya autorizado; el `cwd`, el entorno, el plazo y el tope no se tocan. */
  confine(spec: SandboxRequest, policy: SandboxPolicy): ConfinedCommand
  /**
   * Firmas de `stderr` que delatan una denegación del propio backend, no un fallo del comando.
   *
   * Deben ser específicas del envoltorio (`bwrap: `, por ejemplo): una firma genérica como
   * «Permission denied» convertiría la salida normal de un comando en una denegación del sandbox.
   */
  readonly denialSignatures: readonly string[]
}

/**
 * Reporte de contención de una sesión (M3): lo que publican la vista, el HTTP, la CLI y `--show`.
 *
 * Es la parte **serializable** y no lleva el punto de enforcement: un transporte que recibe la
 * vista por JSON no puede creer que el objeto tiene un `confine` que no viajó.
 */
export interface ContainmentReport {
  readonly mode: ExecutionMode
  readonly enforcement: ContainmentEnforcement
  /** Nombre del backend, o `"none"` cuando la sesión corre con el comportamiento histórico. */
  readonly backend: string
}

/**
 * Un modo de ejecución y si este despliegue puede aplicarlo (M3).
 *
 * Lo consume el selector del cliente: `available: false` explica por qué no se ofrece en vez de
 * dejar que el alta falle con `501`. `enforcement` y `backend` acompañan al modo disponible.
 */
export interface ExecutionModeAvailability {
  readonly mode: ExecutionMode
  readonly available: boolean
  readonly enforcement?: ContainmentEnforcement
  readonly backend?: string
}

/** Modos que el despliegue puede aplicar y el default de las sesiones nuevas. */
export interface ExecutionModesReport {
  readonly defaultMode: ExecutionMode
  /** Techo vigente del despliegue para las sesiones nuevas y existentes (D324). */
  readonly ceiling: ExecutionMode
  readonly modes: readonly ExecutionModeAvailability[]
}

/**
 * Reporte de contención **y** punto de enforcement de una sesión, publicado por
 * `containmentProvider` (M3, Fase 16).
 *
 * El `shell` envuelve con `confine` solo si el grado no es `none`, y clasifica la denegación con
 * `denialSignatures`. Sin backend, `confine` es la identidad y no hay firmas, así que el
 * comportamiento histórico no cambia.
 */
export interface ContainmentService extends ContainmentReport {
  /** Firmas de denegación del backend; vacío cuando no hay contención que aplicar. */
  readonly denialSignatures: readonly string[]
  /** `argv` envuelto por el backend, o el mismo `argv` cuando no hay contención. */
  confine(spec: SandboxRequest, writableRoots: readonly string[]): ConfinedCommand
}

/**
 * Skill descubierta y anunciable (M24).
 *
 * El **nombre es el del directorio** y es la clave de direccionamiento: el `name` del frontmatter se
 * valida pero no manda, para que el catálogo, la tool y la ruta relativa coincidan sin una tabla de
 * alias que el replay no reconstruye.
 */
export interface SkillSummary {
  /** Id de la skill: el nombre de su directorio. */
  readonly name: string
  /** Descripción del frontmatter: es lo único que se anuncia, junto al nombre. */
  readonly description: string
  /** Directorio raíz de la skill; es lo que resuelve las rutas relativas del cuerpo. */
  readonly directory: string
  /**
   * `allowed-tools` tal como se declaró.
   *
   * Es información para la persona: **no** exime de aprobación ni amplía la política (D230).
   */
  readonly allowedTools?: readonly string[]
}

/** Skill activada: el resumen más el cuerpo leído del disco y sus recursos. */
export interface SkillDefinition extends SkillSummary {
  /** Cuerpo Markdown sin frontmatter, tal como se entrega al modelo. */
  readonly body: string
  /** Archivos de la skill, relativos a su raíz. Se listan, no se leen. */
  readonly resources: readonly string[]
  /** Recursos que quedaron fuera del tope del listado, si lo hubo. */
  readonly omittedResources?: number
}

/** Aviso del descubrimiento: una skill omitida, una colisión o un recorte. */
export interface SkillDiagnostic {
  readonly level: "warn" | "info"
  /** Ruta del archivo o directorio que originó el aviso. */
  readonly path: string
  readonly message: string
}

/**
 * Servicio de solo lectura que publica `skillsComponent` (M24).
 *
 * Es una foto del montaje o de la última recarga explícita: no promete frescura, porque no hay
 * watcher (P31).
 */
export interface SkillsService {
  /** Catálogo vigente, en orden de precedencia y acotado por `maxSkills`. */
  list(): readonly SkillSummary[]
  /** Cuerpo y recursos de una skill, releídos del disco; `undefined` si ya no está. */
  get(name: string): Promise<SkillDefinition | undefined>
  /** Diagnósticos de la última observación. */
  diagnostics(): readonly SkillDiagnostic[]
  /** Vuelve a descubrir sin reiniciar la sesión y devuelve el catálogo nuevo. */
  reload(): Promise<readonly SkillSummary[]>
}

/**
 * Mapa explícito de las service keys de Rorqual.
 *
 * Stroma deja `Services` vacío y la app lo aumenta con `declare module`; JSR rechaza esa
 * ampliación global (P61). En su lugar, el mapa vive aquí y los alias `Context`/`Component` lo
 * aplican en el harness.
 */
export interface RorqualServices {
  /** Resolver de modelos de la raíz (D275); reemplaza al `llm` obligatorio por proceso. */
  models: ModelService
  /** Dialectos registrados por los plugins de proveedor (M0a). */
  "llm.dialects": LlmDialects
  /** Rutas registradas por los plugins de proveedor (M0a). */
  "llm.routes": LlmRoutes
  /** Catálogos aportados por los plugins, por id de plugin (M0a). */
  "llm.catalog": LlmCatalog
  /** Transporte HTTP de origen fijo (M0b). */
  "llm.transport": LlmTransport
  /** Almacén namespaced de snapshots (M0b). */
  "llm.cache": LlmCache
  llm: Llm
  tools: ToolSet
  session: Session
  agent: Agent
  prompt: PromptService
  tokenMeter: TokenMeter
  compaction: CompactionService
  sessionStore: SessionStore
  sessionRuns: SessionRuns
  events: HarnessEvents
  runManager: RunManager
  cli: Cli
  acp: AcpServer
  commands: Commands
  presenter: Presenter
  http: HttpCarrier
  "http.trust": HttpInterceptor
  "http.identity": HttpInterceptor
  "http.access": HttpInterceptor
  "http.limits": HttpInterceptor
  "http.cors": HttpInterceptor
  "http.wire": HttpWire
  "http.observe": HttpObserve
  fs: FsService
  approval: ApprovalService
  approvalRules: ApprovalRuleStore
  containment: ContainmentService
  skills: SkillsService
  subagent: SubagentService
  shell: ShellService
  web: WebService
  webSearch: WebSearchService
  extensions: Extensions
  /** Caché en memoria de builds de autoría de la sesión (`buildId`, D332). */
  authoringBuilds: AuthoringBuildCache
  /** Diagnóstico ligero en dry-run (`try_extension`, D332). */
  log: DryRunLogger
  /** Archivos del árbol del artefacto que corre en esta fiber (D210). */
  artifact: ArtifactReader
}

/** Alias que usan las firmas históricas del harness. */
export type Services = RorqualServices

/** Key de dependencia del mapa de Rorqual. */
export type DependencyKey = keyof RorqualServices & string

/**
 * Contexto con las service keys de Rorqual.
 *
 * La intersección añade las propiedades mediadas (`ctx.models`, `ctx.fs`, …) y especializa `use`
 * para aceptar los componentes tipados de este paquete. El valor se crea con `Context.create()`.
 */
export type Context = StromaContext & RorqualServices & {
  readonly root: Context
  derive(): Context
  use(component: Component, config?: unknown): Fiber
}

/** Constructor del contexto: solo se usa la fábrica estática de Stroma. */
export const Context = StromaContext as unknown as { create(): Context }

/** Componente de Rorqual: publica y consume keys del mapa explícito. */
export type Component =
  & Omit<
    StromaComponent,
    "inject" | "optional" | "provide" | "apply"
  >
  & {
    readonly inject: readonly DependencyKey[]
    readonly optional?: readonly DependencyKey[]
    readonly provide: readonly DependencyKey[]
    readonly apply: (
      ctx: Context,
      config: unknown,
    ) => EffectIterator | Promise<EffectIterator>
  }
