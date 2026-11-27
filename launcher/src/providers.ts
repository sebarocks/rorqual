/**
 * Puente de proveedor del lanzador mientras el primer plugin llega (M0a–M0c).
 *
 * El kernel no nombra proveedores (D265): este módulo sí, y por eso vive en el lanzador y no en el
 * harness. Envuelve el adaptador compatible de OpenAI en un `ModelService` con una ruta `openai`, una
 * entrada de catálogo con la ventana declarada por el despliegue y un dialecto directo.
 *
 * **Es temporal.** M1a instala `llm-openai` como plugin de primera parte y este puente desaparece: la
 * ruta, el catálogo y el dialecto pasan a ser contribución del plugin, y el host deja de construir
 * modelos en código. Mientras tanto cumple una sola propiedad: `OPENAI_*` sigue significando lo
 * mismo y el flujo actual no cambia.
 *
 * Desde M0c la clave se resuelve por referencia —almacén, archivo y entorno— cuando llega la
 * petición, no al construir el modelo: `providers login openai` deja el flujo funcionando con el
 * entorno vacío, y el mensaje de falta de credencial nombra las fuentes probadas (D278, D281). La
 * petición todavía no pasa por `llm.transport`; eso es M1a.
 */
import {
  type CredentialRef,
  directDialect,
  HarnessError,
  type Llm,
  type ModelCatalogEntry,
  type ModelService,
  modelService,
  openAiCompatibleLlm,
  type OpenAiCompatibleOptions,
} from "@rorqual/harness"

/** Ruta del puente: la del adaptador compatible, con el id que el flujo `OPENAI_*` siempre usó. */
const ROUTE = "openai"

/** Dialecto del puente: chat de OpenAI, traducido por el adaptador existente. */
const DIALECT = "openai-chat"

/** Referencia que la ruta declara: almacén y entorno, en el orden de D281. */
const CREDENTIAL: CredentialRef = Object.freeze({
  store: ROUTE,
  env: Object.freeze(["OPENAI_API_KEY"]),
})

/** Opciones del puente: el adaptador (sin clave) y el resolvedor de la credencial. */
export interface OpenAiModelsOptions extends Omit<OpenAiCompatibleOptions, "apiKey"> {
  /** Resuelve la clave cuando llega la petición; sin valor, el fallo nombra las fuentes. */
  readonly resolveApiKey: () => Promise<string | undefined>
  /** Referencia que publica `providers list`; por defecto, `store: openai` y `OPENAI_API_KEY`. */
  readonly credential?: CredentialRef
}

/**
 * `ModelService` con una única ruta basada en `OPENAI_*`.
 *
 * El default es la ref que el despliegue declara, y es la que abren las sesiones y `ask` sin otra
 * elección. La metadata solo aporta la ventana: sin `RORQUAL_CONTEXT_WINDOW` queda ausente y el
 * medidor conserva su heurística, igual que antes.
 */
export function openAiModels(options: OpenAiModelsOptions): ModelService {
  const credential = options.credential ?? CREDENTIAL
  const entry: ModelCatalogEntry = {
    id: options.model,
    ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
    ...(options.contextWindow === undefined ? {} : {
      provenance: { contextWindow: "deployment" },
    }),
  }
  // El adaptador se construye con la clave resuelta y se memoriza por valor: el servicio no puede
  // resolverse en el constructor porque la credencial puede llegar por el almacén, después de
  // arrancar, y la petición es el primer punto donde importa.
  let memo: { readonly key: string; readonly llm: Llm } | undefined
  const adapter = async (): Promise<Llm> => {
    const key = await options.resolveApiKey()
    if (key === undefined || key.trim().length === 0) {
      throw new HarnessError(
        "missing_credential",
        `missing credential for route "${ROUTE}": tried ${credentialSources(credential)}`,
      )
    }
    if (memo?.key === key) return memo.llm
    memo = {
      key,
      llm: openAiCompatibleLlm({
        apiKey: key,
        model: options.model,
        ...(options.baseUrl === undefined ? {} : { baseUrl: options.baseUrl }),
        ...(options.temperature === undefined ? {} : { temperature: options.temperature }),
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
        ...(options.contextWindow === undefined ? {} : { contextWindow: options.contextWindow }),
        ...(options.streamUsage === undefined ? {} : { streamUsage: options.streamUsage }),
        ...(options.onResponseError === undefined
          ? {}
          : { onResponseError: options.onResponseError }),
      }),
    }
    return memo.llm
  }
  const llm: Llm = {
    complete: async (input) => (await adapter()).complete(input),
    // `stream` es síncrono en el contrato: el generador resuelve la credencial al empezar a iterar.
    stream: (input) =>
      (async function* () {
        const current = await adapter()
        if (current.stream === undefined) {
          throw new HarnessError("not_implemented", `route "${ROUTE}" does not support streaming`)
        }
        yield* current.stream(input)
      })(),
  }
  return modelService({
    default: { provider: ROUTE, model: options.model },
    providers: [{
      id: ROUTE,
      routes: [{
        id: ROUTE,
        dialect: DIALECT,
        // El endpoint declarado es el mismo default que usa el adaptador: así la guarda de origen
        // del transporte (M0b) y la petición real coinciden.
        baseUrl: options.baseUrl ?? "https://api.openai.com/v1",
        credential,
      }],
      dialects: [directDialect(DIALECT, () => llm)],
      catalog: { entries: [entry] },
    }],
  })
}

/** Fuentes probadas, para el mensaje de credencial ausente; nunca incluye valores (D278). */
function credentialSources(ref: CredentialRef): string {
  const sources: string[] = []
  if (ref.store !== undefined) sources.push(`store "${ref.store}"`)
  if (ref.file !== undefined) sources.push(`file "${ref.file.path}"`)
  for (const name of ref.env ?? []) sources.push(`$${name}`)
  return sources.length === 0 ? "nothing" : sources.join(", ")
}
