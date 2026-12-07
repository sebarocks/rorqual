/**
 * Capacidad `subagent` (M11.1–M11.2): el resolvedor con techo y el árbol hijo.
 *
 * **Resolver.** Resuelve un preset contra la autoridad del padre y devuelve un handle montable. Es
 * el punto donde se decide qué puede hacer un hijo, y por eso falla al resolver y no al ejecutar: un
 * preset que nombra una tool inexistente, una clase de operación que el padre no produce o una tool
 * que no se puede heredar es un error de composición, no una sorpresa del primer turno.
 *
 * **Montar.** El hijo es un `Context.create()` propio en dos fases: la autoridad —`llm`,
 * `containment`, `approval` degradado, `Session` efímero, bus propio y tools heredadas— y el árbol
 * del preset, que corre en el hijo. Una capacidad que autoriza en su servicio, como `fs`, se monta
 * ahí y lee el `approval` del hijo (D198). El árbol se retira entero en el `finally`: no deja fibers
 * ni hooks, y la contención es el mismo servicio del padre porque sin sandbox el hijo no crea
 * frontera nueva (D193).
 *
 * **Tres reglas de autoridad, todas aquí.**
 *
 * 1. `kinds`: el preset no puede introducir una clase de operación que el padre no produzca, porque
 *    la tabla de aprobación del perfil está acotada por ellos.
 * 2. Tools: solo se hereda lo que el resolvedor acepta. Una tool marcada `authority: "service"`
 *    autoriza o muta el estado del árbol que la registró, así que heredarla saltaría la política del
 *    hijo; su capacidad se monta en el árbol del hijo.
 * 3. Aprobación: la política del hijo es la del padre **degradada** (`allow` o `deny`, nunca `ask`),
 *    evaluada en cada llamada y en nombre de la sesión del padre (D195).
 */
import { Context } from "../contracts.ts"
import type { Component, Fiber } from "../contracts.ts"
import type {
  ApprovalPolicy,
  ApprovalService,
  CompositionResolver,
  ContainmentService,
  HarnessEvents,
  Llm,
  ResolvedPreset,
  SubagentPreset,
  SubagentResult,
  SubagentService,
  ToolDefinition,
  ToolSet,
} from "../contracts.ts"
import { HarnessError } from "../errors.ts"
import { runLoop } from "../agent.ts"
import { eventsComponent } from "../events.ts"
import { llmProvider, memorySessionProvider, toolsProvider } from "../providers.ts"
import { PROMPT_ORDERS } from "../prompt.ts"
import { usageTotals } from "../tokens.ts"
import { approvalComponent } from "./approval.ts"
import { containmentProvider } from "./containment.ts"
import { promptComponent } from "./prompt.ts"
import { sessionIdOf } from "./session.ts"

export interface CompositionResolverOptions {
  /** Presets que esta entrada de composición declara. Un nombre repetido es un error. */
  readonly presets: readonly SubagentPreset[]
  /**
   * Definiciones vivas del árbol del padre.
   *
   * Es una función y no una lista para que la allowlist se valide contra el registro del momento:
   * una tool que la composición registre después —`fs`, por ejemplo— se ve igual.
   */
  readonly definitions: () => readonly ToolDefinition[]
}

/** Resuelve presets contra el techo del padre. */
export function compositionResolver(options: CompositionResolverOptions): CompositionResolver {
  const presets = new Map<string, SubagentPreset>()
  for (const preset of options.presets) {
    if (typeof preset.name !== "string" || preset.name.length === 0) {
      throw new TypeError("a subagent preset requires a non-empty name")
    }
    if (presets.has(preset.name)) {
      throw new TypeError(`Duplicate subagent preset: ${preset.name}`)
    }
    presets.set(preset.name, preset)
  }

  return {
    resolve(name, ceiling) {
      const preset = presets.get(name)
      if (preset === undefined) {
        throw new HarnessError("invalid_input", `Unknown subagent preset: ${name}`)
      }
      const kinds = names(preset.kinds, `subagent preset "${name}" kinds`)
      for (const kind of kinds) {
        if (!ceiling.kinds.includes(kind)) {
          throw new HarnessError(
            "invalid_input",
            `Subagent preset "${name}" declares "${kind}", which the parent does not produce`,
          )
        }
      }
      const tools = names(preset.tools, `subagent preset "${name}" tools`)
      const definitions = new Map(
        options.definitions().map((definition) => [definition.name, definition]),
      )
      for (const tool of tools) {
        if (tool.startsWith("subagent")) {
          throw new HarnessError(
            "invalid_input",
            `Subagent preset "${name}" names tool "${tool}": depth is fixed at 1`,
          )
        }
        const definition = definitions.get(tool)
        if (definition === undefined) {
          throw new HarnessError(
            "invalid_input",
            `Subagent preset "${name}" names tool "${tool}", which the parent does not have`,
          )
        }
        if (definition.authority === "service") {
          throw new HarnessError(
            "invalid_input",
            `Subagent preset "${name}" names tool "${tool}", which authorizes outside the tool seam`,
          )
        }
      }
      return {
        name: preset.name,
        kinds,
        tools,
        approval: degrade(ceiling.approval),
        mount: (target, config) => mountPreset(target, preset, config),
      }
    },
  }
}

/**
 * Degrada la política del padre (D195).
 *
 * `allow` sigue `allow`; `ask`, `deny` y cualquier veredicto que el tipo no admita se convierten en
 * `deny`. Nunca produce `ask`, así que un hijo no abre solicitudes de aprobación.
 */
function degrade(parent: ApprovalPolicy): ApprovalPolicy {
  return (context) => (parent(context) === "allow" ? "allow" : "deny")
}

/**
 * Monta la fase 2 sobre el árbol del hijo, en orden de declaración.
 *
 * Cada componente espera a estar activo antes de montar el siguiente: una capacidad puede inyectar
 * lo que la anterior publicó. Si una activación falla, se retiran las ya montadas y el error sube;
 * la retirada devuelta va en orden inverso.
 */
async function mountPreset(
  target: Context,
  preset: SubagentPreset,
  config: unknown,
): Promise<() => Promise<void>> {
  const fibers: Fiber[] = []
  try {
    for (const component of preset.build?.() ?? []) {
      const fiber = target.use(component, config)
      await fiber.await()
      fibers.push(fiber)
    }
  } catch (error) {
    for (const fiber of fibers.reverse()) await fiber.dispose()
    throw error
  }
  return async () => {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
}

/** Valida una lista de nombres declarada por la composición. */
function names(value: readonly string[], what: string): readonly string[] {
  const seen = new Set<string>()
  for (const name of value) {
    if (typeof name !== "string" || name.length === 0) {
      throw new TypeError(`${what} must be non-empty strings`)
    }
    if (seen.has(name)) {
      throw new TypeError(`${what} has a duplicate: ${name}`)
    }
    seen.add(name)
  }
  return [...value]
}

/** Tareas que una llamada puede repartir: el fan-out acotado (M11.5). */
const MAX_TASKS = 4

/** Antesala del cupo: un hijo espera turno en vez de fallar, así el fan-out nunca pierde tareas. */
interface Quota {
  readonly acquire: () => Promise<void>
  readonly release: () => void
}

function quotaOf(maxConcurrent: number): Quota {
  let live = 0
  const waiting: (() => void)[] = []
  return {
    acquire() {
      if (live < maxConcurrent) {
        live += 1
        return Promise.resolve()
      }
      return new Promise<void>((resolve) => {
        waiting.push(() => {
          live += 1
          resolve()
        })
      })
    },
    release() {
      live -= 1
      const next = waiting.shift()
      if (next !== undefined) next()
    },
  }
}

export interface SubagentOptions {
  /** Presets que esta entrada declara; la tool registra una por preset (M11.3). */
  readonly presets: readonly SubagentPreset[]
  /** Clases de operación de la composición del padre: el techo de los presets. */
  readonly kinds: readonly string[]
  /**
   * Turnos del hijo. Por defecto 250, el presupuesto de delegación de Hermes (D308).
   *
   * El hijo no corre sin tope como el agente de la sesión (D307): su resultado tiene que volver al
   * padre con un corte predecible, y 250 es el presupuesto que el corpus usa para delegar.
   */
  readonly maxTurns?: number
  /**
   * Hijos vivos a la vez. Por defecto 4.
   *
   * Es la palanca real de coste (D196): la profundidad está fija en 1, así que lo que se acota es
   * cuántos corren en paralelo.
   */
  readonly maxConcurrent?: number
}

/** Publica `subagent` en el árbol de la sesión padre. */
export function subagentComponent(options: SubagentOptions): Component {
  const maxTurns = options.maxTurns ?? 250
  if (!Number.isInteger(maxTurns) || maxTurns < 1) {
    throw new RangeError("maxTurns must be a positive integer")
  }
  const kinds = [...options.kinds]
  const maxConcurrent = options.maxConcurrent ?? 4
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
    throw new RangeError("maxConcurrent must be a positive integer")
  }

  return {
    inject: ["llm", "tools", "containment"],
    // Sin `approval` no hay autoridad que heredar: toda operación guardada se deniega, igual que en
    // el padre, que tampoco podría autorizarla.
    optional: ["approval"],
    provide: ["subagent"],
    apply: async function* (ctx, rawConfig) {
      const containment = ctx.containment
      const parentId = sessionIdOf(rawConfig)
      const workspace = workspaceOf(rawConfig)
      const approval = ctx.get("approval") as ApprovalService | undefined
      /**
       * La autoridad del padre, ligada a su sesión.
       *
       * La política se lee con `policy()` en cada evaluación y se le pasa el `sessionId` del padre:
       * una política que mire la sesión tiene que decidir sobre la sesión que delegó, no sobre el
       * hijo, o la comparación «hijo ≤ padre» deja de significar algo (D195).
       */
      const authority: ApprovalPolicy = approval === undefined || parentId === undefined
        ? () => "deny"
        : (context) => approval.policy()({ ...context, sessionId: parentId })
      const resolver = compositionResolver({
        presets: options.presets,
        definitions: () => ctx.tools.definitions(),
      })
      const quota = quotaOf(maxConcurrent)

      const service: SubagentService = {
        presets: options.presets,
        async run(request) {
          // Resolver y montar son errores de composición y suben: si un preset no vale se sabe
          // antes de que el hijo exista. Lo que falla al ejecutar se devuelve como resultado.
          const resolved = resolver.resolve(request.preset, {
            mode: containment.mode,
            kinds,
            approval: authority,
          })
          // El cupo es una cola, no un error: el fan-out de una llamada no pierde tareas porque
          // otra esté corriendo, y el tope real de hijos vivos sigue siendo el declarado.
          await quota.acquire()
          const config: ChildConfig = {
            id: crypto.randomUUID(),
            createdAt: new Date().toISOString(),
            containment,
            ...(workspace === undefined ? {} : { workspace }),
          }
          const child = Context.create()
          const usage = () => usageTotals(child.session.messages())
          try {
            await mountChild(child, config, resolved, {
              llm: ctx.llm,
              tools: ctx.tools,
              containment,
            })
            const unmount = await resolved.mount(child, config)
            try {
              assertDepth(child)
              try {
                const loop = await runLoop({
                  llm: ctx.llm,
                  tools: child.tools,
                  session: child.session,
                  input: request.prompt,
                  maxTurns,
                  prompt: child.prompt,
                  signal: request.signal,
                })
                return { output: loop.output, usage: usage(), stopReason: loop.stopReason }
              } catch (error) {
                if (request.signal.aborted) {
                  return { output: "", usage: usage(), stopReason: "aborted" }
                }
                return {
                  output: "",
                  usage: usage(),
                  stopReason: "error",
                  diagnostic: describeError(error),
                }
              }
            } finally {
              await unmount()
            }
          } finally {
            quota.release()
            await child.fiber.dispose()
          }
        },
      }
      yield ctx.provide("subagent", service)
    },
  }
}

/** Config con el que se monta el árbol del hijo: lo que un componente de la composición lee. */
interface ChildConfig {
  readonly id: string
  readonly createdAt: string
  readonly containment: ContainmentService
  readonly workspace?: string
}

/** Lo que la fase 1 toma del padre. */
interface ChildParents {
  readonly llm: Llm
  readonly tools: ToolSet
  readonly containment: ContainmentService
}

/** Monta la autoridad y el andamiaje del hijo (fase 1). */
async function mountChild(
  child: Context,
  config: ChildConfig,
  resolved: ResolvedPreset,
  parent: ChildParents,
): Promise<void> {
  // El hijo publica en su propio bus: ni el stream del padre ni su auditoría lo ven (D200).
  await child.use(eventsComponent()).await()
  const events = child.get("events") as HarnessEvents
  const definitions = parent.tools.definitions().filter((tool) =>
    resolved.tools.includes(tool.name)
  )
  const providers = [
    llmProvider(parent.llm),
    toolsProvider(definitions, { events, sessionId: config.id }),
    memorySessionProvider(),
    containmentProvider(parent.containment),
    promptComponent(),
    subagentScope(),
    approvalComponent({ policy: resolved.approval }),
  ]
  for (const provider of providers) {
    await child.use(provider, config).await()
  }
}

/**
 * Declara el ámbito en el prompt del hijo.
 *
 * Es una frase y evita la clase de fallo más cara: el hijo insistiendo en una operación denegada
 * hasta agotar sus turnos.
 */
function subagentScope(): Component {
  return {
    inject: ["prompt"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.prompt.section({
        name: "subagent-scope",
        order: PROMPT_ORDERS.RULES + 1,
        text:
          "<subagent_scope>\nThis run is a delegated subagent. Your permissions are fixed when " +
          "you start and cannot be widened: they are the delegating session's, already degraded. " +
          "When an operation is denied, do not retry it or work around it; state the limitation " +
          "in your answer.\n</subagent_scope>",
      })
    },
  }
}

/** La profundidad es 1: ningún árbol hijo registra una tool de subagente (D196). */
function assertDepth(child: Context): void {
  const nested = child.tools.definitions().find((tool) => tool.name.startsWith("subagent"))
  if (nested !== undefined) {
    throw new HarnessError(
      "invalid_input",
      `A subagent preset cannot mount "${nested.name}": depth is fixed at 1`,
    )
  }
  // La tool no es la única puerta: un preset que montara la capacidad tendría el servicio y podría
  // correr un nieto sin registrar ninguna tool.
  if (child.get("subagent") !== undefined) {
    throw new HarnessError(
      "invalid_input",
      "A subagent preset cannot mount the subagent capability: depth is fixed at 1",
    )
  }
}

/** Workspace de la sesión del config, para el contexto del hijo. */
function workspaceOf(config: unknown): string | undefined {
  const workspace = (config as { readonly workspace?: unknown } | undefined)?.workspace
  return typeof workspace === "string" && workspace.length > 0 ? workspace : undefined
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export interface SubagentToolOptions {
  /** Nombre que ve el modelo: uno por preset (`subagent_explore`, `subagent_work`) (D199). */
  readonly name: string
  /** Preset que esta tool monta. */
  readonly preset: string
  /** Descripción propia; por defecto nombra el preset y pide un prompt autosuficiente. */
  readonly description?: string
}

/** Señal que no aborta: una ejecución directa de la tool no trae una. */
const NEVER_ABORTED = new AbortController().signal

/**
 * Registra una tool que delega en un preset (M11.3).
 *
 * La tool no declara `approval`: no ejecuta nada por sí misma. Lo que el hijo haga pasa por su
 * política degradada, que ya es más estricta que la del padre, así que pedir además una decisión
 * humana por delegar no añade frontera.
 *
 * El resultado se rinde como texto con un pie de motivo y uso: el padre ve por qué terminó el hijo
 * y cuánto costó, aunque el transcript del hijo sea efímero y su auditoría no llegue al `.jsonl`
 * (P26).
 */
export function subagentTool(options: SubagentToolOptions): Component {
  const name = readName(options.name, "subagent tool name")
  const preset = readName(options.preset, "subagent preset")
  const description = options.description ??
    `Delegate a self-contained task to the "${preset}" subagent and return its final answer. ` +
      "The subagent has its own context and cannot ask questions: put everything it needs in the prompt."

  return {
    inject: ["tools", "subagent"],
    provide: [],
    apply: async function* (ctx) {
      const tool: ToolDefinition = {
        name,
        description,
        inputSchema: {
          type: "object",
          properties: {
            prompt: {
              type: "string",
              description: "One task for the subagent, with all the context it needs.",
            },
            tasks: {
              type: "array",
              items: { type: "string" },
              minItems: 1,
              maxItems: MAX_TASKS,
              description:
                `Up to ${MAX_TASKS} independent tasks, run in parallel; results come back in this order.`,
            },
          },
          additionalProperties: false,
        },
        async execute(input, signal) {
          const tasks = readTasks(input)
          const results = await Promise.all(
            tasks.map((prompt) =>
              ctx.subagent.run({ prompt, preset, signal: signal ?? NEVER_ABORTED })
            ),
          )
          return renderSubagentResults(name, results)
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

/**
 * Lee la tarea o las tareas de la tool.
 *
 * Exactamente una de las dos formas: `prompt` para una y `tasks` para el fan-out, con un máximo de
 * cuatro. Mezclarlas es ambiguo y se rechaza en vez de adivinar.
 */
function readTasks(input: unknown): readonly string[] {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new HarnessError("invalid_input", "subagent requires an object with prompt or tasks")
  }
  const record = input as { readonly prompt?: unknown; readonly tasks?: unknown }
  if (record.prompt !== undefined && record.tasks !== undefined) {
    throw new HarnessError("invalid_input", "subagent requires prompt or tasks, not both")
  }
  if (record.prompt !== undefined) return [readTask(record.prompt)]
  if (Array.isArray(record.tasks)) {
    if (record.tasks.length === 0) {
      throw new HarnessError("invalid_input", "subagent requires at least one task")
    }
    if (record.tasks.length > MAX_TASKS) {
      throw new HarnessError("invalid_input", `subagent accepts at most ${MAX_TASKS} tasks`)
    }
    return record.tasks.map(readTask)
  }
  throw new HarnessError("invalid_input", "subagent requires a prompt or a list of tasks")
}

/** Una tarea: texto no vacío. */
function readTask(value: unknown): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HarnessError("invalid_input", "subagent requires non-empty task text")
  }
  return value
}

/** Rinde el fan-out en orden de tarea, con el uso sumado al final. */
function renderSubagentResults(name: string, results: readonly SubagentResult[]): string {
  if (results.length === 1) return renderSubagentResult(name, results[0])
  const sections = results.map((result, index) => {
    const output = result.output.trim()
    return `## Task ${index + 1}\n\n${output.length === 0 ? "(no output)" : output}\n\n${
      trailer(name, result)
    }`
  })
  const input = results.reduce((total, result) => total + (result.usage?.input ?? 0), 0)
  const output = results.reduce((total, result) => total + (result.usage?.output ?? 0), 0)
  return [...sections, `[${name}: ${results.length} tasks · ${input} in / ${output} out]`].join(
    "\n\n",
  )
}

/** Pie de una ejecución: motivo, uso y diagnóstico. */
function trailer(name: string, result: SubagentResult): string {
  const meta: string[] = [result.stopReason]
  if (result.usage !== undefined) {
    meta.push(`${result.usage.input} in / ${result.usage.output} out`)
  }
  if (result.diagnostic !== undefined) meta.push(result.diagnostic)
  return `[${name}: ${meta.join(" · ")}]`
}

/** Rinde la salida del hijo con su motivo y su uso, que el transcript del padre no vería. */
function renderSubagentResult(name: string, result: SubagentResult): string {
  const output = result.output.trim()
  const foot = trailer(name, result)
  return output.length === 0 ? foot : `${output}\n\n${foot}`
}

/** Valida un nombre de la composición. */
function readName(value: unknown, what: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${what} must be a non-empty string`)
  }
  return value
}
