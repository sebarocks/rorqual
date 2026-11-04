/**
 * Composición por defecto de la sesión (M8).
 *
 * Es el «bundle en código» de Rorqual: agrupa las piezas de contexto que un entrypoint quiere casi
 * siempre, sin un loader declarativo. El orden importa poco —la activación depende de los servicios
 * y las secciones llevan `order` explícito—, pero el agente va al final para que el resto de
 * componentes estén activos cuando empiece a consumir el prompt.
 *
 * Un despliegue puede usar esto tal cual, pasar opciones, omitir piezas (`instructions: false`) o
 * componer a mano su propia lista. La fuente de verdad sigue siendo el código; los perfiles (M13)
 * serán la capa de configuración por encima.
 */
import type { Component } from "@stroma/core"
import { agentComponent, type AgentOptions } from "./agent.ts"
import { environmentContextComponent, type EnvironmentOptions } from "./capabilities/environment.ts"
import { instructionsComponent, type InstructionsOptions } from "./capabilities/instructions.ts"
import { tokenMeterComponent, type TokenMeterOptions } from "./capabilities/meter.ts"
import { compactionComponent, type CompactionOptions } from "./capabilities/compaction.ts"
import { promptComponent, type PromptOptions } from "./capabilities/prompt.ts"

export interface DefaultCompositionOptions {
  readonly prompt?: PromptOptions
  readonly environment?: EnvironmentOptions
  /** Instrucciones del proyecto; `false` las omite. Sin `fileSystem` no aportan sección. */
  readonly instructions?: InstructionsOptions | false
  /** Medidor de tokens; sin ventana declarada mide pero no compara con un límite. */
  readonly meter?: TokenMeterOptions
  /** Compactación; `false` la omite y `/compact` queda sin servicio. */
  readonly compaction?: CompactionOptions | false
  readonly agent?: AgentOptions
}

/**
 * Devuelve la composición de sesión recomendada: prompt, entorno, instrucciones y agente.
 *
 * La compactación se monta por defecto porque requiere el árbol durable del store: una composición
 * sobre `memorySessionProvider` falla cerrado en vez de fingir que compacta.
 */
export function defaultComposition(
  options: DefaultCompositionOptions = {},
): readonly Component[] {
  return [
    promptComponent(options.prompt ?? {}),
    environmentContextComponent(options.environment ?? {}),
    ...(options.instructions === false ? [] : [instructionsComponent(options.instructions ?? {})]),
    tokenMeterComponent(options.meter ?? {}),
    ...(options.compaction === false ? [] : [compactionComponent(options.compaction ?? {})]),
    agentComponent(options.agent ?? {}),
  ]
}
