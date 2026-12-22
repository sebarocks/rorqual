/**
 * Kernel de proveedores: refs, registros y resolución (M0a; D265, D268, D275).
 *
 * Este módulo no nombra ningún proveedor ni protocolo concreto. Aporta el **mecanismo** —parsear una
 * ref, registrar rutas y dialectos, resolver metadata y construir el `Llm` de una ref— y nada más.
 * Los plugins de proveedor traen los valores; el kernel solo sabe combinarlos.
 *
 * La separación es de tres ejes (D265): **protocolo** (dialecto), **ruta** (proveedor: endpoint,
 * credencial y defaults) y **modelo** (el string exacto del catálogo). `ModelRef` nombra los dos
 * últimos; el dialecto lo aporta la ruta. Por eso agregar un proveedor no toca este archivo.
 *
 * En M0a el dialecto construye el `Llm` directamente, porque el transporte todavía no existe. M0b
 * agrega `llm.transport` y el compositor HTTP común; el registro y la resolución no cambian.
 */
import type { Component } from "./contracts.ts"
import type {
  CatalogChange,
  CatalogDiff,
  CatalogSnapshot,
  DialectContext,
  Llm,
  LlmCache,
  LlmCatalog,
  LlmDialect,
  LlmDialects,
  LlmModelInfo,
  LlmRequest,
  LlmResponse,
  LlmRoutes,
  LlmStreamEvent,
  LlmTransport,
  ModelCatalogEntry,
  ModelCatalogSource,
  ModelInfo,
  ModelRef,
  ModelResolveOptions,
  ModelService,
  ProviderCatalogInfo,
  ProviderConnectResult,
  ProviderContribution,
  RoutePreset,
} from "./contracts.ts"
import { canonicalJson } from "./capabilities/approval-audit.ts"
import { HarnessError } from "./errors.ts"
import {
  MODELS_DEV_SNAPSHOT,
  type ModelsDevCatalog,
  type ModelsDevModel,
  modelsDevModel,
} from "./models-dev.ts"

/**
 * Gramática de un id de ruta o de plugin.
 *
 * La misma que el resto del harness para claves de datos: minúsculas, dígitos y guiones. Los ids de
 * OpenRouter llevan `/` y `:` **en el modelo**, nunca en la ruta.
 */
const PROVIDER_ID = /^[a-z][a-z0-9-]*$/

/** `true` si el valor tiene la forma de una ref; no valida que el proveedor exista. */
export function isModelRef(value: unknown): value is ModelRef {
  if (typeof value !== "object" || value === null) return false
  const ref = value as Partial<ModelRef>
  return typeof ref.provider === "string" && typeof ref.model === "string"
}

/**
 * Valida la forma de una ref y la devuelve.
 *
 * Lanza `invalid_input` nombrando la ref: es un error de uso, no un fallo del proveedor. La
 * existencia de la ruta y del modelo la decide `models.resolve`, no esta comprobación.
 */
export function assertModelRef(value: unknown): ModelRef {
  if (!isModelRef(value)) {
    throw new HarnessError("invalid_input", "a model ref requires string provider and model")
  }
  if (!PROVIDER_ID.test(value.provider)) {
    throw new HarnessError("invalid_input", `invalid provider id: "${value.provider}"`)
  }
  if (value.model.length === 0) {
    throw new HarnessError("invalid_input", `model ref "${value.provider}:" has an empty model`)
  }
  return value
}

/**
 * Parsea la forma corta de una ref: `proveedor:modelo`.
 *
 * El separador es el **primer** dos puntos, porque el string del modelo puede tener más
 * (`openrouter:openai/gpt-5.2:nitro:exacto`). El modelo no se normaliza: se conserva tal cual, con
 * sus variantes y presets (D268). Las banderas de la línea de comandos siguen separando
 * `--provider` y `--model`; esta forma es la de reporte y la de los identificadores durables.
 */
export function parseModelRef(text: string): ModelRef {
  if (typeof text !== "string") {
    throw new HarnessError("invalid_input", "a model ref must be a string")
  }
  const index = text.indexOf(":")
  if (index <= 0 || index === text.length - 1) {
    throw new HarnessError("invalid_input", `invalid model ref: "${text}"`)
  }
  return assertModelRef({ provider: text.slice(0, index), model: text.slice(index + 1) })
}

/** Forma corta de una ref, la que `parseModelRef` entiende. */
export function formatModelRef(ref: ModelRef): string {
  return `${ref.provider}:${ref.model}`
}

/**
 * Proyecta la metadata en `llm.model` (D277).
 *
 * `ModelInfo` es la fuente; el `Llm` solo expone lo que el medidor ya lee. `maxOutput` no se
 * duplica: quien lo necesita pide `info`, no el contrato del proveedor.
 */
function projectLlm(llm: Llm, info: ModelInfo): Llm {
  const model: LlmModelInfo = {
    name: info.ref.model,
    ...(info.contextWindow === undefined ? {} : { contextWindow: info.contextWindow }),
  }
  return {
    model,
    ...(llm.capabilities === undefined ? {} : { capabilities: llm.capabilities }),
    complete: (input) => llm.complete(input),
    ...(llm.stream === undefined ? {} : { stream: (input) => llm.stream!(input) }),
  }
}

/**
 * Ata un `Llm` a la ref y al dialecto que lo atendió (M3, D272).
 *
 * Sella cada respuesta con `turn`: la ref exacta que pidió el consumidor, el dialecto elegido y lo
 * que la ruta reportó en `served`. Lo hace el kernel y no el dialecto para que un dialecto de
 * terceros no pueda falsear de qué modelo viene la respuesta. El loop copia `turn` al mensaje.
 */
function stampLlm(llm: Llm, ref: ModelRef, dialect: string): Llm {
  const stamp = (response: LlmResponse): LlmResponse => ({
    ...response,
    turn: {
      model: ref,
      dialect,
      ...(response.served ?? {}),
    },
  })
  return {
    ...(llm.model === undefined ? {} : { model: llm.model }),
    ...(llm.capabilities === undefined ? {} : { capabilities: llm.capabilities }),
    complete: async (input) => stamp(await llm.complete(input)),
    ...(llm.stream === undefined ? {} : {
      stream: (input) =>
        (async function* (): AsyncGenerator<LlmStreamEvent> {
          for await (const event of llm.stream!(input)) {
            yield event.type === "done" ? { type: "done", response: stamp(event.response) } : event
          }
        })(),
    }),
  }
}

/** `true` si dos refs nombran el mismo modelo; el string no se normaliza, se compara exacto. */
function sameModelRef(a: ModelRef, b: ModelRef): boolean {
  return a.provider === b.provider && a.model === b.model
}

/**
 * Ata un `Llm` a una ref: rellena `LlmRequest.model` cuando el consumidor no lo pone (D275).
 *
 * Es la proyección que monta la sesión. Así el agente, la compactación, el subagente y el medidor
 * conservan su firma: siguen consumiendo `ctx.llm`, y la elección viaja en cada petición.
 *
 * Un consumidor que pide **otra** ref no se ignora: si se aporta `resolve`, la petición se atiende
 * con el `Llm` de esa ref; sin él, falla cerrado con `unknown_model` en vez de responder con el
 * modelo equivocado en silencio.
 */
export function boundLlm(
  llm: Llm,
  ref: ModelRef,
  options: { readonly resolve?: (ref: ModelRef) => Llm } = {},
): Llm {
  const bound = assertModelRef(ref)
  const forRequest = (input: LlmRequest): Llm => {
    const wanted = input.model ?? bound
    if (sameModelRef(wanted, bound)) return llm
    if (options.resolve === undefined) {
      throw new HarnessError(
        "unknown_model",
        `session model is "${formatModelRef(bound)}" and cannot resolve "${
          formatModelRef(wanted)
        }"`,
      )
    }
    return options.resolve(assertModelRef(wanted))
  }
  return {
    ...(llm.model === undefined ? {} : { model: llm.model }),
    ...(llm.capabilities === undefined ? {} : { capabilities: llm.capabilities }),
    complete: (input) => forRequest(input).complete({ ...input, model: input.model ?? bound }),
    ...(llm.stream === undefined ? {} : {
      stream: (input) => forRequest(input).stream!({ ...input, model: input.model ?? bound }),
    }),
  }
}

/**
 * `Llm` de una sesión sin modelo configurado.
 *
 * La sesión abre igual —sin ninguna de las tres fuentes de selección el arranque no falla— y el
 * primer mensaje dice qué configurar. Es el mismo comportamiento que el `missingLlm` anterior.
 */
export function missingModelLlm(details?: string): Llm {
  const message = details ??
    "No model is configured: set a provider and a model before sending a message"
  return {
    complete: () => Promise.reject(new HarnessError("invalid_input", message)),
  }
}

/** Un modelo de un `staticModels`: la ref, su `Llm` y la metadata que el despliegue conoce. */
export interface StaticModel {
  readonly ref: ModelRef
  readonly llm: Llm
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly endpoints?: readonly string[]
}

export interface StaticModelsOptions {
  /** Ref que el despliegue declara como default; debe ser uno de los modelos declarados. */
  readonly default?: ModelRef
  /** Aviso del despliegue para cuando no hay default (D275); lo usa la sesión sin modelo. */
  readonly missing?: string
}

/**
 * `ModelService` a partir de valores ya construidos: el ayudante de M0a para hosts y pruebas.
 *
 * No hay catálogo dinámico ni credenciales: las refs son las que el despliegue declara y no hay
 * `unknown_model` por catálogo, solo por ref no declarada. Es el puente mientras M1a trae el primer
 * plugin: los hosts envuelven su `Llm` actual en una ref y las pruebas montan modelos falsos.
 */
export function staticModels(
  models: readonly StaticModel[],
  options: StaticModelsOptions = {},
): ModelService {
  const byKey = new Map<string, StaticModel>()
  for (const model of models) {
    const ref = assertModelRef(model.ref)
    const key = formatModelRef(ref)
    if (byKey.has(key)) {
      throw new HarnessError("invalid_input", `duplicate static model: "${key}"`)
    }
    byKey.set(key, { ...model, ref })
  }
  const fallback = options.default === undefined ? undefined : assertModelRef(options.default)
  if (fallback !== undefined && !byKey.has(formatModelRef(fallback))) {
    throw new HarnessError(
      "invalid_input",
      `the default model "${formatModelRef(fallback)}" is not declared`,
    )
  }
  const providers = new Set([...byKey.keys()].map((key) => key.slice(0, key.indexOf(":"))))
  return {
    ...(fallback === undefined ? {} : { default: fallback }),
    ...(options.missing === undefined ? {} : { missing: options.missing }),
    catalog: () => [...byKey.values()].map((entry) => infoOf(entry.ref, entry)),
    providers: () => providersOfStatic([...byKey.values()]),
    resolve(ref) {
      const wanted = assertModelRef(ref)
      const found = byKey.get(formatModelRef(wanted))
      if (found === undefined) {
        if (!providers.has(wanted.provider)) {
          throw new HarnessError(
            "unknown_provider",
            `unknown provider "${wanted.provider}" in "${formatModelRef(wanted)}"`,
          )
        }
        throw new HarnessError("unknown_model", `unknown model "${formatModelRef(wanted)}"`)
      }
      const info = infoOf(found.ref, found)
      return { llm: projectLlm(found.llm, info), info }
    },
  }
}

/**
 * Compone `ModelInfo` desde lo que el despliegue declara para un modelo estático.
 *
 * La ventana declarada gana; si no hay, se toma la que el propio `Llm` proyecta en `model`, que es
 * lo que el medidor leía antes del kernel. No se inventa nada más: sin dato, el campo queda ausente.
 */
function infoOf(ref: ModelRef, model: StaticModel): ModelInfo {
  const window = model.contextWindow ?? model.llm.model?.contextWindow
  return {
    ref,
    catalogId: ref.model,
    ...(window === undefined ? {} : { contextWindow: window }),
    ...(model.maxOutput === undefined ? {} : { maxOutput: model.maxOutput }),
    ...(model.endpoints === undefined ? {} : { endpoints: model.endpoints }),
  }
}

/** Agrupa modelos estáticos por ruta para `providers list`; sin hash ni `connect`. */
function providersOfStatic(models: readonly StaticModel[]): readonly ProviderCatalogInfo[] {
  const byRoute = new Map<string, ModelInfo[]>()
  for (const model of models) {
    const info = infoOf(model.ref, model)
    const list = byRoute.get(model.ref.provider) ?? []
    list.push(info)
    byRoute.set(model.ref.provider, list)
  }
  return [...byRoute].map(([route, models]) => ({
    route,
    dialect: "deployment",
    source: "deployment",
    models,
  }))
}

/** Proveedor de un `ModelService`: monta `models` en el árbol (reemplaza al `llm` de proceso). */
export function modelsProvider(models: ModelService): Component {
  return {
    inject: [],
    provide: ["models"],
    apply: async function* (ctx) {
      yield ctx.provide("models", models)
    },
  }
}

// ---------------------------------------------------------------------------------------------
// Registros
// ---------------------------------------------------------------------------------------------

/** Lo mínimo que necesita el resolutor; los registros lo implementan sin conocer a Stroma. */
interface Registry {
  readonly routes: Pick<LlmRoutes, "get" | "list">
  readonly dialects: Pick<LlmDialects, "get" | "list">
  readonly catalog: Pick<LlmCatalog, "get" | "list" | "getConnect">
}

/** Valida el id de un dialecto, ruta o plugin. */
function assertProviderId(value: unknown, what: string): string {
  if (typeof value !== "string" || !PROVIDER_ID.test(value)) {
    throw new HarnessError("invalid_input", `invalid ${what} id: ${JSON.stringify(value)}`)
  }
  return value
}

/**
 * Resuelve una ref contra los registros.
 *
 * El orden de los fallos importa y es el del documento: primero la ruta (`unknown_provider`),
 * después el dialecto (`dialect_unsupported`), después el modelo (`unknown_model`). Sin catálogo, la
 * ref vale con metadata vacía: una ruta que no declara modelos no inventa límites.
 */
function resolveModel(
  registry: Registry,
  ref: ModelRef,
  snapshots?: ReadonlyMap<string, CatalogSnapshot>,
  options: ModelResolveOptions = {},
  transport?: LlmTransport,
  modelsDev: ModelsDevCatalog = MODELS_DEV_SNAPSHOT,
  strictCatalog = false,
): { llm: Llm; info: ModelInfo } {
  const wanted = assertModelRef(ref)
  const route = registry.routes.get(wanted.provider)
  if (route === undefined) {
    throw new HarnessError(
      "unknown_provider",
      `unknown provider "${wanted.provider}" in model ref "${formatModelRef(wanted)}"`,
    )
  }
  // `--dialect` manda sobre la ruta (M1a): un id no registrado falla en vez de caer al de la ruta.
  const chosen = options.dialect === undefined
    ? route.dialect
    : assertProviderId(options.dialect, "dialect")
  const dialect = registry.dialects.get(chosen)
  if (dialect === undefined) {
    throw new HarnessError(
      "dialect_unsupported",
      options.dialect === undefined
        ? `route "${route.id}" declares dialect "${route.dialect}", which is not registered`
        : `dialect "${chosen}" is not registered for route "${route.id}"`,
    )
  }
  const source = registry.catalog.get(route.id)
  // El snapshot conectado reemplaza al pineado: es la misma tabla, refrescada (D270).
  const entries = snapshots?.get(route.id)?.entries ?? source?.entries
  const catalogId = entries === undefined
    ? undefined
    : source?.entryFor === undefined
    ? wanted.model
    : source.entryFor(wanted.model)
  const entry = catalogId === undefined || entries === undefined
    ? undefined
    : entries.find((candidate) => candidate.id === catalogId)
  // Un id que no está en el catálogo falla cerrado; un plugin puede aceptar el string sin entrada
  // —un preset opaco— y entonces la metadata viaja vacía (M3).
  if (entries !== undefined && entry === undefined && (strictCatalog || catalogId !== undefined)) {
    throw new HarnessError(
      "unknown_model",
      `model "${wanted.model}" is not in the catalog of route "${route.id}"`,
    )
  }
  // La tabla del plugin completa el hueco de un snapshot viejo (M1c); models.dev completa el resto.
  const completed = entry === undefined ? undefined : enriched(entry, source)
  const resolved = completed === undefined ? undefined : withModelsDev(completed, source, modelsDev)
  const warnings = source?.warnings?.(wanted.model)
  const info: ModelInfo = {
    ref: wanted,
    ...(resolved === undefined ? {} : { catalogId: resolved.id, ...metadataOf(resolved) }),
    ...(warnings === undefined || warnings.length === 0 ? {} : { warnings }),
  }
  const llm = stampLlm(
    dialect.create({
      ref: wanted,
      info,
      route,
      ...(transport === undefined ? {} : { transport }),
    }),
    wanted,
    chosen,
  )
  return { llm: projectLlm(llm, info), info }
}

/**
 * Tope defensivo para una ventana descubierta.
 *
 * Un listado vivo puede traer cualquier cosa; un valor fuera de rango probablemente sea un campo
 * mal etiquetado (una fecha, un precio) y no una ventana. En ese caso se ignora y models.dev
 * completa el hueco, si conoce el modelo.
 */
const MAX_CONTEXT_WINDOW = 10_000_000

/**
 * Ventana de contexto declarada por un listado vivo, o `undefined` si el valor no es creíble.
 *
 * Los conectores lo usan antes de armar la entrada: un valor inválido se descarta para que la tabla
 * pineada y models.dev puedan completarlo. Un número que no sea entero positivo dentro del tope no
 * es una ventana.
 */
export function readContextWindow(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isInteger(value)) return undefined
  if (value < 1 || value > MAX_CONTEXT_WINDOW) return undefined
  return value
}

/** Campos de catálogo que viajan a `ModelInfo`, sin `id`. */
function metadataOf(entry: ModelCatalogEntry): Omit<ModelInfo, "ref" | "catalogId"> {
  return {
    ...(entry.contextWindow === undefined ? {} : { contextWindow: entry.contextWindow }),
    ...(entry.maxOutput === undefined ? {} : { maxOutput: entry.maxOutput }),
    ...(entry.endpoints === undefined ? {} : { endpoints: entry.endpoints }),
    ...(entry.params === undefined ? {} : { params: entry.params }),
    ...(entry.inputModalities === undefined ? {} : { inputModalities: entry.inputModalities }),
    ...(entry.supportsTools === undefined ? {} : { supportsTools: entry.supportsTools }),
    ...(entry.supportsReasoning === undefined
      ? {}
      : { supportsReasoning: entry.supportsReasoning }),
    ...(entry.status === undefined ? {} : { status: entry.status }),
    ...(entry.releaseDate === undefined ? {} : { releaseDate: entry.releaseDate }),
    ...(entry.cost === undefined ? {} : { cost: entry.cost }),
    ...(entry.provenance === undefined ? {} : { provenance: entry.provenance }),
  }
}

/**
 * Deja que el plugin complete una entrada descubierta con su tabla (M1c).
 *
 * Un snapshot guarda lo que el listado declaró; las filas que el paquete aprendió después no se
 * refrescan solas, así que el plugin rellena esos huecos campo a campo. La entrada descubierta
 * gana, el id no cambia y no se agregan modelos: esto no es un catálogo, es metadata.
 */
function enriched(
  entry: ModelCatalogEntry,
  source: ModelCatalogSource | undefined,
): ModelCatalogEntry {
  const enrich = source?.enrich
  return enrich === undefined ? entry : enrich(entry)
}

/**
 * Completa una entrada con models.dev, campo a campo (M2, D270).
 *
 * El catálogo del proveedor gana siempre que reporte el campo; el operador gana porque sus
 * overrides ya están en la entrada. models.dev solo rellena lo que falta y deja su procedencia en
 * `provenance`. Sin mapping o sin coincidencia, la entrada vuelve intacta: no se adivina.
 */
function withModelsDev(
  entry: ModelCatalogEntry,
  source: ModelCatalogSource | undefined,
  catalog: ModelsDevCatalog,
): ModelCatalogEntry {
  const mapping = source?.modelsDev
  if (mapping === undefined) return entry
  const found: ModelsDevModel | undefined = modelsDevModel(catalog, mapping, entry.id)
  if (found === undefined) return entry
  const provenance: Record<string, string> = { ...entry.provenance }
  const fill = <K extends keyof ModelsDevModel>(
    field: K,
  ): ModelsDevModel[K] | undefined => {
    if (entry[field as keyof ModelCatalogEntry] !== undefined) return undefined
    const value = found[field]
    if (value !== undefined) provenance[field] = catalog.source
    return value
  }
  const contextWindow = fill("contextWindow")
  const maxOutput = fill("maxOutput")
  const inputModalities = fill("inputModalities")
  const supportsTools = fill("supportsTools")
  const supportsReasoning = fill("supportsReasoning")
  const status = fill("status")
  const releaseDate = fill("releaseDate")
  const cost = fill("cost")
  return {
    ...entry,
    ...(contextWindow === undefined ? {} : { contextWindow }),
    ...(maxOutput === undefined ? {} : { maxOutput }),
    ...(inputModalities === undefined ? {} : { inputModalities }),
    ...(supportsTools === undefined ? {} : { supportsTools }),
    ...(supportsReasoning === undefined ? {} : { supportsReasoning }),
    ...(status === undefined ? {} : { status }),
    ...(releaseDate === undefined ? {} : { releaseDate }),
    ...(cost === undefined ? {} : { cost }),
    ...(Object.keys(provenance).length === 0 ? {} : { provenance }),
  }
}

/** Valida la contribución de un plugin antes de registrarla: el kernel no confía en ella. */
function assertContribution(contribution: ProviderContribution): void {
  assertProviderId(contribution.id, "provider")
  const dialectIds = new Set<string>()
  for (const dialect of contribution.dialects ?? []) {
    assertProviderId(dialect.id, "dialect")
    if (dialectIds.has(dialect.id)) {
      throw new HarnessError(
        "invalid_input",
        `provider "${contribution.id}" declares dialect "${dialect.id}" twice`,
      )
    }
    dialectIds.add(dialect.id)
  }
  const routeIds = new Set<string>()
  for (const route of contribution.routes ?? []) {
    assertProviderId(route.id, "route")
    if (routeIds.has(route.id)) {
      throw new HarnessError(
        "invalid_input",
        `provider "${contribution.id}" declares route "${route.id}" twice`,
      )
    }
    routeIds.add(route.id)
  }
  if (contribution.catalog !== undefined) {
    const entries = new Set<string>()
    for (const entry of contribution.catalog.entries) {
      if (typeof entry.id !== "string" || entry.id.length === 0) {
        throw new HarnessError("invalid_input", "catalog entries require a non-empty id")
      }
      if (entries.has(entry.id)) {
        throw new HarnessError(
          "invalid_input",
          `provider "${contribution.id}" declares catalog entry "${entry.id}" twice`,
        )
      }
      entries.add(entry.id)
    }
  }
}

/** Añade una contribución a registros concretos; devuelve las retiradas, en orden inverso. */
function addContribution(
  registries: { dialects: LlmDialects; routes: LlmRoutes; catalog: LlmCatalog },
  contribution: ProviderContribution,
): readonly (() => void)[] {
  assertContribution(contribution)
  const undo: (() => void)[] = []
  for (const dialect of contribution.dialects ?? []) undo.push(registries.dialects.add(dialect))
  for (const route of contribution.routes ?? []) undo.push(registries.routes.add(route))
  if (contribution.catalog !== undefined) {
    // El catálogo se asocia a cada ruta del plugin: la ref nombra la ruta, no el plugin. Cuando la
    // ruta comparte el id del plugin —lo normal—, se registra una sola vez.
    const routeIds = new Set((contribution.routes ?? []).map((route) => route.id))
    for (const route of contribution.routes ?? []) {
      undo.push(registries.catalog.add(route.id, contribution.catalog, contribution.connect))
    }
    if (!routeIds.has(contribution.id)) {
      undo.push(
        registries.catalog.add(contribution.id, contribution.catalog, contribution.connect),
      )
    }
  }
  return undo.reverse()
}

/** Construye los tres registros con las reglas de unicidad del kernel. */
function createRegistries(): {
  readonly dialects: LlmDialects
  readonly routes: LlmRoutes
  readonly catalog: LlmCatalog
} {
  const dialects = new Map<string, LlmDialect>()
  const routes = new Map<string, RoutePreset>()
  const catalogs = new Map<string, ModelCatalogSource>()
  const connectors = new Map<string, ProviderContribution["connect"]>()
  const additive = <T>(map: Map<string, T>, what: string, code: "invalid" | "route") => {
    return (value: T, id: string): () => void => {
      if (map.has(id)) {
        throw code === "route"
          ? new HarnessError("duplicate_route", `a route with id "${id}" is already registered`)
          : new HarnessError("invalid_input", `a ${what} with id "${id}" is already registered`)
      }
      map.set(id, value)
      return () => {
        map.delete(id)
      }
    }
  }
  return {
    dialects: {
      add: (dialect) => {
        assertProviderId(dialect.id, "dialect")
        return additive(dialects, "dialect", "invalid")(dialect, dialect.id)
      },
      get: (id) => dialects.get(id),
      list: () => [...dialects.values()],
    },
    routes: {
      add: (route) => {
        assertProviderId(route.id, "route")
        return additive(routes, "route", "route")(route, route.id)
      },
      get: (id) => routes.get(id),
      list: () => [...routes.values()],
    },
    catalog: {
      add: (provider, source, connect) => {
        assertProviderId(provider, "catalog")
        const remove = additive(catalogs, "catalog", "invalid")(source, provider)
        if (connect !== undefined) connectors.set(provider, connect)
        return () => {
          remove()
          connectors.delete(provider)
        }
      },
      get: (provider) => catalogs.get(provider),
      getConnect: (provider) => connectors.get(provider),
      list: () => [...catalogs].map(([provider, source]) => ({ provider, source })),
    },
  }
}

/** Componente que publica los tres registros vacíos; los plugins los llenan (M0a). */
export function llmRegistriesComponent(): Component {
  return {
    inject: [],
    provide: ["llm.dialects", "llm.routes", "llm.catalog"],
    apply: async function* (ctx) {
      const registries = createRegistries()
      yield ctx.provide("llm.dialects", registries.dialects)
      yield ctx.provide("llm.routes", registries.routes)
      yield ctx.provide("llm.catalog", registries.catalog)
    },
  }
}

/**
 * Plugin de proveedor: registra sus dialectos, rutas y catálogo en los registros del proceso.
 *
 * Es un `Component` más, así que el host lo monta en la raíz antes de las sesiones (D266). Registrar
 * un id existente falla: el *last-wins* silencioso cambiaría el proveedor de una ref ya resuelta.
 */
export function providerComponent(contribution: ProviderContribution): Component {
  return {
    inject: ["llm.dialects", "llm.routes", "llm.catalog"],
    provide: [],
    apply: async function* (ctx) {
      const undo = addContribution(
        {
          dialects: ctx.get("llm.dialects") as LlmDialects,
          routes: ctx.get("llm.routes") as LlmRoutes,
          catalog: ctx.get("llm.catalog") as LlmCatalog,
        },
        contribution,
      )
      yield () => {
        for (const remove of undo) remove()
      }
    },
  }
}

/**
 * `models` sobre los registros del proceso.
 *
 * Resuelve en cada llamada contra el estado vigente de los registros, así que un plugin montado más
 * tarde cuenta para una sesión que aún no abrió. No memoriza: el store resuelve una vez por sesión.
 */
export function modelsComponent(
  options: {
    readonly default?: ModelRef
    readonly missing?: string
    readonly now?: () => Date
    /** Snapshot de models.dev; por defecto, el pineado del kernel (M2). */
    readonly modelsDev?: ModelsDevCatalog
  } = {},
): Component {
  const fallback = options.default === undefined ? undefined : assertModelRef(options.default)
  const now = options.now ?? (() => new Date())
  const modelsDev = options.modelsDev ?? MODELS_DEV_SNAPSHOT
  return {
    inject: ["llm.dialects", "llm.routes", "llm.catalog"],
    optional: ["llm.cache", "llm.transport"],
    provide: ["models"],
    apply: async function* (ctx) {
      const registry: Registry = {
        dialects: ctx.get("llm.dialects") as LlmDialects,
        routes: ctx.get("llm.routes") as LlmRoutes,
        catalog: ctx.get("llm.catalog") as LlmCatalog,
      }
      const cache = ctx.get("llm.cache") as LlmCache | undefined
      const transport = ctx.get("llm.transport") as LlmTransport | undefined
      const snapshots = await loadSnapshots(cache, registry.routes.list())
      const service: ModelService = {
        ...(fallback === undefined ? {} : { default: fallback }),
        ...(options.missing === undefined ? {} : { missing: options.missing }),
        catalog: () => catalogOf(registry, snapshots, modelsDev),
        providers: () => providersOf(registry, snapshots, modelsDev),
        resolve: (ref, resolveOptions) =>
          resolveModel(registry, ref, snapshots, resolveOptions, transport, modelsDev),
        connect: (id) => {
          const route = registry.routes.get(id)
          if (route === undefined) {
            throw new HarnessError("unknown_provider", `unknown provider "${id}"`)
          }
          return connectRoute({
            provider: id,
            route,
            source: registry.catalog.get(id),
            connect: registry.catalog.getConnect(id),
            transport,
            cache,
            ...(snapshots.get(id) === undefined ? {} : { previous: snapshots.get(id) }),
            now,
          }).then(({ diff, snapshot }) => {
            snapshots.set(id, snapshot)
            return diff
          })
        },
      }
      yield ctx.provide("models", service)
    },
  }
}

/** Lista el catálogo navegable de todas las rutas registradas, en orden de registro. */
function catalogOf(
  registry: Registry,
  snapshots?: ReadonlyMap<string, CatalogSnapshot>,
  modelsDev: ModelsDevCatalog = MODELS_DEV_SNAPSHOT,
): readonly ModelInfo[] {
  const entries: ModelInfo[] = []
  for (const route of registry.routes.list()) {
    const source = registry.catalog.get(route.id)
    const list = snapshots?.get(route.id)?.entries ?? source?.entries
    if (list === undefined) continue
    for (const entry of list) {
      const resolved = withModelsDev(enriched(entry, source), source, modelsDev)
      entries.push({
        ref: { provider: route.id, model: resolved.id },
        catalogId: resolved.id,
        ...metadataOf(resolved),
      })
    }
  }
  return entries
}

/**
 * `ModelService` a partir de contribuciones de plugins, sin Stroma (helper para hosts y pruebas).
 *
 * Es la misma resolución que `modelsComponent`, sobre registros propios. Un host que no monta
 * plugins como componentes usa esto para construir `RootOptions.models`; un despliegue con plugins
 * monta `llmRegistriesComponent`, los `providerComponent` y `modelsComponent`.
 */
export function modelService(options: {
  readonly default?: ModelRef
  readonly providers?: readonly ProviderContribution[]
  readonly missing?: string
  /** Snapshots ya leídos del caché por el host; el servicio no lee el filesystem por su cuenta. */
  readonly snapshots?: readonly CatalogSnapshot[]
  /** Almacén donde persiste `connect`; sin él, el refresco no se guarda. */
  readonly cache?: LlmCache
  /** Transporte que `connect` entrega al plugin; sin él, `connect` falla cerrado. */
  readonly transport?: LlmTransport
  /** Reloj de los snapshots; se inyecta para pruebas deterministas. */
  readonly now?: () => Date
  /** Snapshot de models.dev; por defecto, el pineado del kernel (M2). */
  readonly modelsDev?: ModelsDevCatalog
} = {}): ModelService {
  const registries = createRegistries()
  for (const contribution of options.providers ?? []) addContribution(registries, contribution)
  const fallback = options.default === undefined ? undefined : assertModelRef(options.default)
  const snapshots = new Map<string, CatalogSnapshot>()
  for (const snapshot of options.snapshots ?? []) snapshots.set(snapshot.route, snapshot)
  const now = options.now ?? (() => new Date())
  const modelsDev = options.modelsDev ?? MODELS_DEV_SNAPSHOT
  return {
    ...(fallback === undefined ? {} : { default: fallback }),
    ...(options.missing === undefined ? {} : { missing: options.missing }),
    catalog: () => catalogOf(registries, snapshots, modelsDev),
    providers: () => providersOf(registries, snapshots, modelsDev),
    resolve: (ref, resolveOptions) =>
      resolveModel(registries, ref, snapshots, resolveOptions, options.transport, modelsDev),
    connect: (id) => {
      const route = registries.routes.get(id)
      if (route === undefined) {
        throw new HarnessError("unknown_provider", `unknown provider "${id}"`)
      }
      return connectRoute({
        provider: id,
        route,
        source: registries.catalog.get(id),
        connect: registries.catalog.getConnect(id),
        transport: options.transport,
        cache: options.cache,
        ...(snapshots.get(id) === undefined ? {} : { previous: snapshots.get(id) }),
        now,
      }).then(({ diff, snapshot }) => {
        snapshots.set(id, snapshot)
        return diff
      })
    },
  }
}

/** Opciones del servicio administrado; la hidratación del caché siempre es explícita. */
export interface ManagedModelServiceOptions {
  readonly providers?: readonly ProviderContribution[]
  readonly default?: ModelRef
  readonly missing?: string
  readonly cache?: LlmCache
  readonly transport?: LlmTransport
  readonly now?: () => Date
  readonly modelsDev?: ModelsDevCatalog
}

export interface ManagedModelReplacement {
  /** El conjunto completo de contribuciones, no un delta. */
  readonly providers: readonly ProviderContribution[]
  /** El nuevo default; omitirlo lo limpia. La validación de elegibilidad corresponde al host. */
  readonly default?: ModelRef
  /** Invalida también rutas cuyo preset no cambió (p. ej. cambió su conector). */
  readonly invalidate?: readonly string[]
}

export interface ManagedModelService {
  readonly models: ModelService
  /** Publica el reemplazo y espera la invalidación persistente del caché afectado. */
  replace(replacement: ManagedModelReplacement): Promise<void>
  /** Lee explícitamente los snapshots del caché para las rutas actuales. */
  hydrate(): Promise<void>
}

/**
 * Servicio estable con registros intercambiables. Los presets se comparan por contenido; el host
 * debe usar `invalidate` cuando cambie la semántica del conector sin cambiar el preset. Las rutas
 * añadidas empiezan vacías y pueden hidratarse explícitamente; al quitarlas se borra su caché.
 * Un fallo al borrar caché se reporta y bloquea la hidratación/escritura de esa ruta hasta que otra
 * invalidación se complete. La configuración ya publicada no se revierte.
 */
export function managedModelService(options: ManagedModelServiceOptions = {}): ManagedModelService {
  const build = (providers: readonly ProviderContribution[]) => {
    const registry = createRegistries()
    for (const provider of providers) addContribution(registry, provider)
    return registry
  }
  const signatures = (registry: Registry) =>
    new Map(registry.routes.list().map((route) => [route.id, canonicalJson(route)]))
  let registry = build(options.providers ?? [])
  let routeSignatures = signatures(registry)
  let fallback = options.default === undefined ? undefined : { ...assertModelRef(options.default) }
  const snapshots = new Map<string, CatalogSnapshot>()
  const versions = new Map<string, number>()
  const blocked = new Set<string>()
  const pending = new Map<string, Promise<void>>()
  const modelsDev = options.modelsDev ?? MODELS_DEV_SNAPSHOT
  const now = options.now ?? (() => new Date())
  const version = (id: string) => versions.get(id) ?? 0
  const bump = (id: string) => versions.set(id, version(id) + 1)
  // Solo los accesos al caché se serializan: una llamada de red no bloquea editar una ruta.
  const queue = (id: string, work: () => Promise<void>): Promise<void> => {
    const next = (pending.get(id) ?? Promise.resolve()).catch(() => {}).then(work)
    pending.set(id, next)
    void next.then(
      () => {
        if (pending.get(id) === next) pending.delete(id)
      },
      () => {
        if (pending.get(id) === next) pending.delete(id)
      },
    )
    return next
  }
  const stale = (id: string) =>
    new HarnessError("invalid_input", `route "${id}" changed while the operation was running`)
  const models: ModelService = {
    get default() {
      return fallback
    },
    ...(options.missing === undefined ? {} : { missing: options.missing }),
    catalog: () => catalogOf(registry, snapshots, modelsDev),
    providers: () => providersOf(registry, snapshots, modelsDev),
    // En el servicio administrado ningún preset opaco elude el catálogo descubierto.
    resolve: (ref, resolveOptions) =>
      resolveModel(registry, ref, snapshots, resolveOptions, options.transport, modelsDev, true),
    connect: async (id) => {
      const route = registry.routes.get(id)
      if (route === undefined) {
        throw new HarnessError("unknown_provider", `unknown provider "${id}"`)
      }
      bump(id)
      const current = version(id)
      const result = await connectRoute({
        provider: id,
        route,
        source: registry.catalog.get(id),
        connect: registry.catalog.getConnect(id),
        transport: options.transport,
        cache: options.cache,
        previous: snapshots.get(id),
        now,
        persist: false,
      })
      await queue(id, async () => {
        if (version(id) !== current) throw stale(id)
        if (blocked.has(id)) {
          throw new HarnessError("invalid_input", `cache invalidation failed for route "${id}"`)
        }
        if (options.cache !== undefined) {
          await options.cache.write(
            "providers",
            snapshotKey(id),
            new TextEncoder().encode(JSON.stringify(result.snapshot)),
          )
        }
        if (version(id) !== current) {
          // Un reemplazo o un connect posterior ocurrió durante la escritura: nunca dejar el
          // resultado obsoleto persistido, aunque la operación más reciente falle.
          if (options.cache !== undefined) {
            try {
              await options.cache.remove("providers", snapshotKey(id))
            } catch (error) {
              blocked.add(id)
              throw error
            }
          }
          throw stale(id)
        }
        snapshots.set(id, result.snapshot)
      })
      return result.diff
    },
  }
  return {
    models,
    async replace(replacement) {
      // Construir todo antes de publicar evita dejar registros parcialmente actualizados.
      const next = build(replacement.providers)
      const nextFallback = replacement.default === undefined
        ? undefined
        : { ...assertModelRef(replacement.default) }
      const nextSignatures = signatures(next)
      const changed = new Set(replacement.invalidate ?? [])
      for (const id of changed) assertProviderId(id, "route")
      for (const id of new Set([...routeSignatures.keys(), ...nextSignatures.keys()])) {
        if (
          routeSignatures.has(id) &&
          (!nextSignatures.has(id) || routeSignatures.get(id) !== nextSignatures.get(id))
        ) changed.add(id)
      }
      registry = next
      routeSignatures = nextSignatures
      fallback = nextFallback
      const removals: Promise<void>[] = []
      for (const id of changed) {
        bump(id)
        snapshots.delete(id)
        if (options.cache !== undefined) {
          blocked.add(id)
          removals.push(queue(id, async () => {
            try {
              await options.cache!.remove("providers", snapshotKey(id))
              blocked.delete(id)
            } catch (error) {
              blocked.add(id)
              throw error
            }
          }))
        }
      }
      await Promise.all(removals)
    },
    async hydrate() {
      await Promise.all(
        registry.routes.list().map((route) => {
          const current = version(route.id)
          return queue(route.id, async () => {
            if (
              blocked.has(route.id) || version(route.id) !== current || snapshots.has(route.id)
            ) return
            const loaded = await loadSnapshots(options.cache, [route])
            const snapshot = loaded.get(route.id)
            if (snapshot === undefined || snapshot.provider !== route.id) return
            try {
              validateConnected(route.id, snapshot.entries)
            } catch {
              return
            }
            if (
              version(route.id) === current && !blocked.has(route.id) && !snapshots.has(route.id)
            ) {
              snapshots.set(route.id, snapshot)
            }
          })
        }),
      )
    },
  }
}

/**
 * Catálogo por ruta con su procedencia: `connected` si hay snapshot, `pinned` si el plugin declara
 * hash, `deployment` si es una tabla fija y `none` si la ruta no declara catálogo.
 */
function providersOf(
  registry: Registry,
  snapshots: ReadonlyMap<string, CatalogSnapshot>,
  modelsDev: ModelsDevCatalog = MODELS_DEV_SNAPSHOT,
): readonly ProviderCatalogInfo[] {
  return registry.routes.list().map((route) => {
    const snapshot = snapshots.get(route.id)
    const source = registry.catalog.get(route.id)
    const entries = snapshot?.entries ?? source?.entries
    const kind = snapshot !== undefined
      ? "connected"
      : source === undefined
      ? "none"
      : source.hash !== undefined || source.provenance !== undefined
      ? "pinned"
      : "deployment"
    return {
      route: route.id,
      dialect: route.dialect,
      ...(route.baseUrl === undefined ? {} : { baseUrl: route.baseUrl }),
      ...(route.credential === undefined ? {} : { credential: route.credential }),
      source: kind,
      ...(snapshot === undefined
        ? source?.hash === undefined ? {} : { hash: source.hash }
        : { hash: snapshot.hash, fetchedAt: snapshot.fetchedAt }),
      models: (entries ?? []).map((entry) => {
        const resolved = withModelsDev(enriched(entry, source), source, modelsDev)
        return {
          ref: { provider: route.id, model: resolved.id },
          catalogId: resolved.id,
          ...metadataOf(resolved),
        }
      }),
    }
  })
}

/** Clave del snapshot dentro del namespace `providers` del caché. */
function snapshotKey(provider: string): string {
  return `${provider}/models.json`
}

/** Lee los snapshots conectados de las rutas; un archivo ilegible se ignora y queda el pineado. */
async function loadSnapshots(
  cache: LlmCache | undefined,
  routes: readonly RoutePreset[],
): Promise<Map<string, CatalogSnapshot>> {
  const snapshots = new Map<string, CatalogSnapshot>()
  if (cache === undefined) return snapshots
  for (const route of routes) {
    try {
      const bytes = await cache.read("providers", snapshotKey(route.id))
      if (bytes === undefined) continue
      const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
      if (isSnapshot(value) && value.route === route.id) snapshots.set(route.id, value)
    } catch {
      // Un snapshot corrupto no impide arrancar: se usa el pineado y el próximo `connect` lo pisa.
    }
  }
  return snapshots
}

function isSnapshot(value: unknown): value is CatalogSnapshot {
  if (typeof value !== "object" || value === null) return false
  const snapshot = value as Partial<CatalogSnapshot>
  return typeof snapshot.provider === "string" &&
    typeof snapshot.route === "string" &&
    typeof snapshot.fetchedAt === "string" &&
    typeof snapshot.hash === "string" &&
    Array.isArray(snapshot.entries)
}

/** Valida las entradas que devuelve un `connect` antes de persistir nada. */
function validateConnected(provider: string, entries: readonly ModelCatalogEntry[]): void {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new HarnessError(
      "invalid_input",
      `connect of "${provider}" returned no entries; the previous snapshot is kept`,
    )
  }
  const seen = new Set<string>()
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) {
      throw new HarnessError(
        "invalid_input",
        `connect of "${provider}" returned a non-object entry`,
      )
    }
    if (typeof entry.id !== "string" || entry.id.length === 0) {
      throw new HarnessError("invalid_input", `connect of "${provider}" returned an empty model id`)
    }
    if (seen.has(entry.id)) {
      throw new HarnessError(
        "invalid_input",
        `connect of "${provider}" returned "${entry.id}" twice`,
      )
    }
    seen.add(entry.id)
    for (
      const [field, value] of [
        ["contextWindow", entry.contextWindow],
        ["maxOutput", entry.maxOutput],
      ] as const
    ) {
      if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
        throw new HarnessError(
          "invalid_input",
          `connect of "${provider}" returned an invalid ${field} for "${entry.id}"`,
        )
      }
    }
    if (entry.endpoints !== undefined && !Array.isArray(entry.endpoints)) {
      throw new HarnessError(
        "invalid_input",
        `connect of "${provider}" returned invalid endpoints for "${entry.id}"`,
      )
    }
  }
}

/** SHA-256 de las entradas canónicas: el hash que la sesión graba en la cabecera (M2). */
async function hashEntries(entries: readonly ModelCatalogEntry[]): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson({ entries }))
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Compara dos listas por id y cuenta los campos de metadata que se movieron. */
function diffCatalog(
  provider: string,
  hash: string,
  previous: readonly ModelCatalogEntry[],
  next: readonly ModelCatalogEntry[],
): CatalogDiff {
  const before = new Map(previous.map((entry) => [entry.id, entry]))
  const after = new Map(next.map((entry) => [entry.id, entry]))
  const added = [...after.keys()].filter((id) => !before.has(id))
  const removed = [...before.keys()].filter((id) => !after.has(id))
  const changed: CatalogChange[] = []
  for (const [id, entry] of after) {
    const old = before.get(id)
    if (old === undefined) continue
    const fields: string[] = []
    if (old.contextWindow !== entry.contextWindow) fields.push("contextWindow")
    if (old.maxOutput !== entry.maxOutput) fields.push("maxOutput")
    if (canonicalJson(old.endpoints ?? []) !== canonicalJson(entry.endpoints ?? [])) {
      fields.push("endpoints")
    }
    if (
      canonicalJson(old.inputModalities ?? []) !== canonicalJson(entry.inputModalities ?? [])
    ) {
      fields.push("inputModalities")
    }
    if (old.supportsTools !== entry.supportsTools) fields.push("supportsTools")
    if (old.supportsReasoning !== entry.supportsReasoning) fields.push("supportsReasoning")
    if (old.status !== entry.status) fields.push("status")
    if (old.releaseDate !== entry.releaseDate) fields.push("releaseDate")
    if (canonicalJson(old.cost ?? {}) !== canonicalJson(entry.cost ?? {})) fields.push("cost")
    if (fields.length > 0) changed.push({ id, fields })
  }
  return { provider, hash, added, removed, changed }
}

interface ConnectInput {
  readonly provider: string
  readonly route: RoutePreset
  readonly source?: ModelCatalogSource
  readonly connect?: ProviderContribution["connect"]
  readonly transport?: LlmTransport
  readonly cache?: LlmCache
  readonly previous?: CatalogSnapshot
  readonly now: () => Date
  /** El servicio administrado serializa la persistencia por ruta por separado. */
  readonly persist?: boolean
}

/**
 * Ejecuta un `connect`: pide las entradas al plugin, las valida, calcula el hash, diffea y persiste.
 *
 * La escritura va **después** de validar y es atómica; si algo falla, el snapshot anterior queda
 * intacto y la sesión no cambia de metadata sin que se note (D279).
 */
async function connectRoute(
  input: ConnectInput,
): Promise<{ readonly diff: CatalogDiff; readonly snapshot: CatalogSnapshot }> {
  if (input.connect === undefined) {
    throw new HarnessError(
      "invalid_input",
      `route "${input.provider}" does not support connect in this deployment`,
    )
  }
  if (input.transport === undefined) {
    throw new HarnessError(
      "not_implemented",
      `connect of "${input.provider}" needs a transport and this host does not provide one`,
    )
  }
  const result: ProviderConnectResult = await input.connect({
    provider: input.provider,
    route: input.route,
    transport: input.transport,
    ...(input.cache === undefined ? {} : { cache: input.cache }),
    ...(input.previous === undefined ? {} : { snapshot: input.previous }),
  })
  validateConnected(input.provider, result.entries)
  const hash = await hashEntries(result.entries)
  const snapshot: CatalogSnapshot = {
    provider: input.provider,
    route: input.route.id,
    fetchedAt: input.now().toISOString(),
    ...(result.etag === undefined ? {} : { etag: result.etag }),
    hash,
    ...(result.provenance === undefined ? {} : { provenance: result.provenance }),
    entries: result.entries.map((entry) => ({ ...entry })),
  }
  const previousEntries = input.previous?.entries ?? input.source?.entries ?? []
  const diff = diffCatalog(input.provider, hash, previousEntries, snapshot.entries)
  if (input.cache !== undefined && input.persist !== false) {
    await input.cache.write(
      "providers",
      snapshotKey(input.provider),
      new TextEncoder().encode(JSON.stringify(snapshot)),
    )
  }
  return { diff, snapshot }
}

/**
 * Dialecto de un solo paso: construye el `Llm` desde un contexto ya resuelto.
 *
 * Es el puente de M0a para hosts que todavía construyen su `Llm` por fuera —el adaptador compatible
 * de OpenAI— y para pruebas. M0b lo reemplaza por el compositor HTTP común.
 */
export function directDialect(
  id: string,
  create: (context: DialectContext) => Llm,
): LlmDialect {
  assertProviderId(id, "dialect")
  return { id, create }
}
