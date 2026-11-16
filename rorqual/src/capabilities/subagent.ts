/**
 * Capacidad `subagent` (M11.1): el resolvedor de composición con techo.
 *
 * Resuelve un **preset** contra la autoridad del padre y devuelve un handle montable. Es el punto
 * donde se decide qué puede hacer un hijo, y por eso falla al resolver y no al ejecutar: un preset
 * que nombra una tool inexistente, una clase de operación que el padre no produce o una tool que
 * autoriza fuera del seam es un error de composición, no una sorpresa del primer turno.
 *
 * **Las tres reglas de autoridad, todas aquí.**
 *
 * 1. `kinds`: el preset no puede introducir una clase de operación que el padre no produzca, porque
 *    la tabla de aprobación del perfil está acotada por ellos.
 * 2. Tools: solo se hereda lo que autoriza en el seam (`authority` distinto de `service`). Una tool
 *    que autoriza dentro de su servicio capturó el árbol que la montó, así que copiarla al hijo
 *    saltaría la política del hijo y le pediría la decisión al padre —una solicitud humana para un
 *    agente que no arrancó—. La capacidad que el preset necesita se monta en el árbol del hijo, y
 *    allí su `authorize` lee el `approval` del hijo (D198).
 * 3. Aprobación: la política del hijo es la del padre **degradada** (`allow` o `deny`, nunca `ask`),
 *    y se evalúa en cada llamada, no al resolver, para que un `update` del padre también la alcance
 *    (D195).
 *
 * El resolvedor no monta la autoridad —el `approval` y la contención son de la fase 1, que monta la
 * capacidad—: solo entrega la política degradada y la fase 2 del preset. Esa separación es lo que
 * permite que el nivel 3 cambie la resolución por el loader sin tocar el montaje (D194).
 */
import type { Context, Fiber } from "@stroma/core"
import type {
  ApprovalPolicy,
  CompositionResolver,
  SubagentPreset,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError } from "../errors.ts"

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
