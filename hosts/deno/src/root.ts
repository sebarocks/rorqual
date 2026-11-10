/** Datos de despliegue del arnés de Deno: LLM, tools y composiciones (M15.2, M13.1, M13.3). */
import {
  calculateTool,
  capabilitiesComposition,
  creatorComposition,
  defaultCompositionEntry,
  homeLayout,
  type InstructionsOptions,
  type Llm,
  openAiCompatibleLlm,
} from "@rorqual/harness"
import type { LaunchLayout, RootOptions } from "@rorqual/launcher"
import {
  denoExtensionStore,
  denoFileSystem,
  denoPathPort,
  denoPathStyle,
} from "@rorqual/platform-deno"

export interface RootEnvironment {
  readonly apiKey?: string
  readonly model?: string
  readonly baseUrl?: string
  /**
   * Layout resuelto por el lanzador.
   *
   * Llega aquí y no se calcula antes porque `--local` y `--sessions` los interpreta el lanzador:
   * el store de extensiones y las instrucciones globales cuelgan de la misma raíz que las
   * sesiones. Sin layout —pruebas, `--help`— no hay home ni store y las composiciones siguen
   * siendo válidas.
   */
  readonly layout?: LaunchLayout
}

/**
 * Construye las `RootOptions` desde el entorno del host.
 *
 * Sin `OPENAI_API_KEY` y `OPENAI_MODEL` el LLM falla al primer mensaje, pero `--help`, `--show`,
 * `serve` y `/health` siguen funcionando: la falta de credencial no impide arrancar.
 *
 * Registra dos composiciones: `default`, la de M15, y `capabilities`, la del agente de trabajo. La
 * segunda solo existe cuando hay layout, porque necesita el workspace y —si hay home— el store de
 * extensiones. El perfil elige por nombre; sin perfil rige `default`.
 */
export function rootOptions(environment: RootEnvironment = {}): RootOptions {
  const { apiKey, model, baseUrl, layout } = environment
  const instructions: InstructionsOptions = {
    fileSystem: denoFileSystem,
    ...(layout?.home === undefined
      ? {}
      : { globalFile: homeLayout(layout.home, denoPathStyle).instructions }),
  }
  const extensionStore = layout?.profiles === undefined ? undefined : denoExtensionStore({
    profiles: layout.profiles,
  })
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
    sessionCompositions: layout === undefined ? [defaultCompositionEntry({ instructions })] : [
      defaultCompositionEntry({ instructions }),
      capabilitiesComposition({
        workspace: layout.workspace,
        fileSystem: denoFileSystem,
        pathPort: denoPathPort,
        instructions,
        ...(extensionStore === undefined ? {} : { extensionStore }),
      }),
      // El Creator es una composición registrada, no un modo: el perfil la elige por nombre
      // (D161). Necesita el store del perfil, así que solo existe cuando hay home.
      ...(extensionStore === undefined ? [] : [
        creatorComposition({
          workspace: layout.workspace,
          fileSystem: denoFileSystem,
          pathPort: denoPathPort,
          instructions,
          extensionStore,
        }),
      ]),
    ],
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
