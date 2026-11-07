/** Datos de despliegue del arnés de Node: LLM, tools y composición de sesión (M15.2). */
import { calculateTool, defaultComposition, type Llm, openAiCompatibleLlm } from "@rorqual/harness"
import type { RootOptions } from "@rorqual/launcher"
import { nodeFileSystem } from "@rorqual/platform-node"

export interface RootEnvironment {
  readonly apiKey?: string
  readonly model?: string
  readonly baseUrl?: string
}

/**
 * Construye las `RootOptions` desde el entorno del host.
 *
 * Sin `OPENAI_API_KEY` y `OPENAI_MODEL` el LLM falla al primer mensaje, pero `--help`, `--show`,
 * `serve` y `/health` siguen funcionando: la falta de credencial no impide arrancar.
 */
export function rootOptions(environment: RootEnvironment = {}): RootOptions {
  const { apiKey, model, baseUrl } = environment
  return {
    llm: apiKey !== undefined && model !== undefined
      ? openAiCompatibleLlm({
        apiKey,
        model,
        ...(baseUrl === undefined ? {} : { baseUrl }),
        onResponseError: ({ status, body }) => console.error(`llm: HTTP ${status} ${body}`),
      })
      : missingLlm(),
    tools: [calculateTool()],
    sessionComposition: defaultComposition({ instructions: { fileSystem: nodeFileSystem } }),
    events: { onError: (error: unknown) => console.error("observer error:", error) },
  }
}

function missingLlm(): Llm {
  return {
    complete: () =>
      Promise.reject(
        new Error("Set OPENAI_API_KEY and OPENAI_MODEL before sending a message"),
      ),
  }
}
