/**
 * Adaptadores de búsqueda web de nivel 1 (D327): Brave Search, Tavily y SearXNG.
 *
 * Todos operan exclusivamente sobre `WebFetchPort` (100 % portables en Deno, Node y Bun, sin APIs
 * de host), leen las respuestas por streaming con tope estricto de bytes, rechazan respuestas no
 * 2xx (incluidos redirects, para no reenviar cabeceras de credencial a otro origen) y nunca
 * exponen secretos ni cuerpos crudos del proveedor en sus mensajes de error.
 */
import type { CredentialRef, WebSearchRecency, WebSearchResultItem } from "../contracts.ts"
import type { Credentials } from "../credentials.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import type { WebFetchOutput } from "./web.ts"
import type { WebSearchBackend, WebSearchBackendRequest } from "./web-search.ts"

const UTF8 = new TextDecoder("utf-8")

/** Endpoint oficial de Brave Search API. */
export const BRAVE_SEARCH_URL = "https://api.search.brave.com/res/v1/web/search"
/** Endpoint oficial de Tavily Search API. */
export const TAVILY_SEARCH_URL = "https://api.tavily.com/search"

/**
 * Referencias canónicas de credenciales/configuración de búsqueda web (D327).
 *
 * Reutilizan `<config>/credentials.json` (`store → env`, D281, D319) sin publicar `Credentials` en
 * el árbol de Stroma.
 */
export const WEB_SEARCH_CREDENTIAL_REFS: Readonly<{
  readonly brave: CredentialRef
  readonly tavily: CredentialRef
  readonly searxngUrl: CredentialRef
}> = Object.freeze({
  brave: Object.freeze({ store: "web-search:brave", env: Object.freeze(["BRAVE_API_KEY"]) }),
  tavily: Object.freeze({ store: "web-search:tavily", env: Object.freeze(["TAVILY_API_KEY"]) }),
  searxngUrl: Object.freeze({
    store: "web-search:searxng-url",
    env: Object.freeze(["SEARXNG_URL"]),
  }),
})

/** Identificadores incorporados para `RORQUAL_WEB_SEARCH` y `resolveWebSearchBackend`. */
export type WebSearchBackendId = "brave" | "tavily" | "searxng"

/** Función o cadena que entrega la credencial en el momento de la petición. */
export type SecretProvider = string | (() => Promise<string | undefined>)

export interface BraveSearchBackendOptions {
  /** Clave de API de Brave Search o resolutor diferido. */
  readonly apiKey: SecretProvider
  /** Endpoint alternativo para pruebas o gateways propios. */
  readonly baseUrl?: string
}

export interface TavilySearchBackendOptions {
  /** Clave de API de Tavily o resolutor diferido. */
  readonly apiKey: SecretProvider
  /** Endpoint alternativo para pruebas o gateways propios. */
  readonly baseUrl?: string
  /** Profundidad de búsqueda (`basic` por defecto). */
  readonly searchDepth?: "basic" | "advanced"
}

export interface SearxngSearchBackendOptions {
  /** URL base de la instancia SearXNG (p. ej. `http://127.0.0.1:8888` o `https://search.local`). */
  readonly baseUrl: string
  /** Categorías opcionales (p. ej. `general`). */
  readonly categories?: string
  /** Idioma opcional (p. ej. `es`, `en`, `auto`). */
  readonly language?: string
}

const BRAVE_FRESHNESS: Readonly<Record<WebSearchRecency, string>> = Object.freeze({
  day: "pd",
  week: "pw",
  month: "pm",
  year: "py",
})

/** Adaptador de Brave Search API (`GET /res/v1/web/search`, cabecera `X-Subscription-Token`). */
export function braveSearchBackend(options: BraveSearchBackendOptions): WebSearchBackend {
  const endpoint = assertEndpointUrl(options.baseUrl ?? BRAVE_SEARCH_URL, "brave")
  assertSecretProvider(options.apiKey, "brave apiKey")
  return {
    name: "brave",
    async search(request: WebSearchBackendRequest): Promise<readonly WebSearchResultItem[]> {
      const apiKey = await resolveSecret(options.apiKey, "brave")
      const url = new URL(endpoint.href)
      url.searchParams.set("q", appendDomainFilter(request.query, request.domains))
      url.searchParams.set("count", String(request.maxResults))
      if (request.recency !== undefined) {
        url.searchParams.set("freshness", BRAVE_FRESHNESS[request.recency])
      }
      const response = await request.fetch.fetch(url.href, {
        method: "GET",
        headers: {
          "accept": "application/json",
          "x-subscription-token": apiKey,
        },
        signal: request.signal,
      })
      const payload = await readSearchJsonResponse(response, request.maxResponseBytes, "brave")
      const web = isRecord(payload) && isRecord(payload.web) ? payload.web : undefined
      const rawResults = Array.isArray(web?.results) ? web.results : []
      return rawResults.map(readBraveItem).filter((item): item is WebSearchResultItem =>
        item !== undefined
      )
    },
  }
}

/** Adaptador de Tavily Search API (`POST /search`, cabecera `Authorization: Bearer`). */
export function tavilySearchBackend(options: TavilySearchBackendOptions): WebSearchBackend {
  const endpoint = assertEndpointUrl(options.baseUrl ?? TAVILY_SEARCH_URL, "tavily")
  assertSecretProvider(options.apiKey, "tavily apiKey")
  const searchDepth = options.searchDepth ?? "basic"
  if (searchDepth !== "basic" && searchDepth !== "advanced") {
    throw new TypeError('tavily searchDepth must be "basic" or "advanced"')
  }
  return {
    name: "tavily",
    async search(request: WebSearchBackendRequest): Promise<readonly WebSearchResultItem[]> {
      const apiKey = await resolveSecret(options.apiKey, "tavily")
      const body = JSON.stringify({
        query: request.query,
        max_results: request.maxResults,
        search_depth: searchDepth,
        include_answer: false,
        include_raw_content: false,
        ...(request.domains === undefined ? {} : { include_domains: [...request.domains] }),
        ...(request.recency === undefined ? {} : { time_range: request.recency }),
      })
      const response = await request.fetch.fetch(endpoint.href, {
        method: "POST",
        headers: {
          "accept": "application/json",
          "content-type": "application/json",
          "authorization": `Bearer ${apiKey}`,
        },
        body,
        signal: request.signal,
      })
      const payload = await readSearchJsonResponse(response, request.maxResponseBytes, "tavily")
      const rawResults = isRecord(payload) && Array.isArray(payload.results) ? payload.results : []
      return rawResults.map(readTavilyItem).filter((item): item is WebSearchResultItem =>
        item !== undefined
      )
    },
  }
}

/** Adaptador de SearXNG (`GET <baseUrl>/search?format=json`). */
export function searxngSearchBackend(options: SearxngSearchBackendOptions): WebSearchBackend {
  const base = assertEndpointUrl(options.baseUrl, "searxng")
  const trimmedPath = base.pathname.replace(/\/+$/, "")
  const endpoint = new URL(base.href)
  endpoint.pathname = trimmedPath.endsWith("/search") ? trimmedPath : `${trimmedPath}/search`
  endpoint.search = ""
  endpoint.hash = ""
  return {
    name: "searxng",
    async search(request: WebSearchBackendRequest): Promise<readonly WebSearchResultItem[]> {
      const url = new URL(endpoint.href)
      url.searchParams.set("q", appendDomainFilter(request.query, request.domains))
      url.searchParams.set("format", "json")
      // SearXNG admite `day`, `month` y `year` en `time_range`; `week` se omite para evitar 400.
      if (
        request.recency === "day" || request.recency === "month" || request.recency === "year"
      ) {
        url.searchParams.set("time_range", request.recency)
      }
      if (options.categories !== undefined && options.categories.trim().length > 0) {
        url.searchParams.set("categories", options.categories.trim())
      }
      if (options.language !== undefined && options.language.trim().length > 0) {
        url.searchParams.set("language", options.language.trim())
      }
      const response = await request.fetch.fetch(url.href, {
        method: "GET",
        headers: { "accept": "application/json" },
        signal: request.signal,
      })
      const payload = await readSearchJsonResponse(response, request.maxResponseBytes, "searxng")
      const rawResults = isRecord(payload) && Array.isArray(payload.results) ? payload.results : []
      return rawResults.map(readSearxngItem).filter((item): item is WebSearchResultItem =>
        item !== undefined
      )
    },
  }
}

export interface ResolveWebSearchBackendOptions {
  /** Servicio de credenciales del despliegue (`store → file → env`). */
  readonly credentials?: Pick<Credentials, "resolve">
  /** Entorno del proceso para `RORQUAL_WEB_SEARCH` y respaldo si no hay `credentials`. */
  readonly environment?: Readonly<Record<string, string | undefined>>
  /** Selector explícito (`brave`, `tavily`, `searxng` o `none`); prevalece sobre el entorno. */
  readonly preferred?: WebSearchBackendId | "none"
}

/**
 * Resuelve el backend de búsqueda de nivel 1 configurado en el despliegue (D327).
 *
 * Precedencia:
 * 1. `preferred` o `RORQUAL_WEB_SEARCH` (`none` deshabilita el nivel 1 explícitamente).
 * 2. En modo automático: primer backend configurado en orden determinista `brave → tavily → searxng`.
 * 3. Sin ningún backend configurado: devuelve `undefined` (habilita respaldo de nivel 2 si aplica).
 */
export async function resolveWebSearchBackend(
  options: ResolveWebSearchBackendOptions = {},
): Promise<WebSearchBackend | undefined> {
  const env = options.environment ?? {}
  const selectorRaw = options.preferred ?? env.RORQUAL_WEB_SEARCH?.trim().toLowerCase()
  if (selectorRaw === "none") return undefined

  const readRef = async (ref: CredentialRef): Promise<string | undefined> => {
    if (options.credentials !== undefined) {
      return await options.credentials.resolve(ref)
    }
    for (const name of ref.env ?? []) {
      const value = env[name]?.trim()
      if (value !== undefined && value.length > 0) return value
    }
    return undefined
  }

  const order: readonly WebSearchBackendId[] = selectorRaw !== undefined && selectorRaw.length > 0
    ? [parseBackendId(selectorRaw)]
    : ["brave", "tavily", "searxng"]

  for (const id of order) {
    if (id === "brave") {
      const key = await readRef(WEB_SEARCH_CREDENTIAL_REFS.brave)
      if (key !== undefined) {
        return braveSearchBackend({ apiKey: () => readRef(WEB_SEARCH_CREDENTIAL_REFS.brave) })
      }
    } else if (id === "tavily") {
      const key = await readRef(WEB_SEARCH_CREDENTIAL_REFS.tavily)
      if (key !== undefined) {
        return tavilySearchBackend({ apiKey: () => readRef(WEB_SEARCH_CREDENTIAL_REFS.tavily) })
      }
    } else if (id === "searxng") {
      const url = await readRef(WEB_SEARCH_CREDENTIAL_REFS.searxngUrl)
      if (url !== undefined) {
        return searxngSearchBackend({ baseUrl: url })
      }
    }
  }
  return undefined
}

function parseBackendId(value: string): WebSearchBackendId {
  if (value === "brave" || value === "tavily" || value === "searxng") return value
  throw new HarnessError(
    HarnessErrorCode.INVALID_INPUT,
    `unknown web search backend "${value}": expected brave, tavily, searxng or none`,
  )
}

function appendDomainFilter(query: string, domains: readonly string[] | undefined): string {
  if (domains === undefined || domains.length === 0) return query
  const clause = domains.length === 1
    ? `site:${domains[0]}`
    : `(${domains.map((domain) => `site:${domain}`).join(" OR ")})`
  return `${query} ${clause}`
}

function readBraveItem(raw: unknown): WebSearchResultItem | undefined {
  if (!isRecord(raw) || typeof raw.url !== "string") return undefined
  const title = typeof raw.title === "string" ? raw.title : ""
  const snippet = typeof raw.description === "string" ? raw.description : ""
  const publishedAt = typeof raw.page_age === "string"
    ? raw.page_age
    : typeof raw.age === "string"
    ? raw.age
    : undefined
  return {
    title,
    url: raw.url,
    snippet,
    ...(publishedAt === undefined ? {} : { publishedAt }),
  }
}

function readTavilyItem(raw: unknown): WebSearchResultItem | undefined {
  if (!isRecord(raw) || typeof raw.url !== "string") return undefined
  const title = typeof raw.title === "string" ? raw.title : ""
  const snippet = typeof raw.content === "string" ? raw.content : ""
  const publishedAt = typeof raw.published_date === "string" ? raw.published_date : undefined
  return {
    title,
    url: raw.url,
    snippet,
    ...(publishedAt === undefined ? {} : { publishedAt }),
  }
}

function readSearxngItem(raw: unknown): WebSearchResultItem | undefined {
  if (!isRecord(raw) || typeof raw.url !== "string") return undefined
  const title = typeof raw.title === "string" ? raw.title : ""
  const snippet = typeof raw.content === "string" ? raw.content : ""
  const publishedAt = typeof raw.publishedDate === "string"
    ? raw.publishedDate
    : typeof raw.published_date === "string"
    ? raw.published_date
    : undefined
  return {
    title,
    url: raw.url,
    snippet,
    ...(publishedAt === undefined ? {} : { publishedAt }),
  }
}

/**
 * Lee una respuesta JSON del buscador aplicando tope de bytes y saneo de errores.
 *
 * Los códigos 3xx se rechazan como fallo cerrado para no seguir redirecciones que puedan filtrar
 * cabeceras de autorización a otro origen, y el cuerpo de un error nunca se reproduce en el error
 * devuelto al modelo o al transporte.
 */
async function readSearchJsonResponse(
  response: WebFetchOutput,
  maxBytes: number,
  provider: string,
): Promise<unknown> {
  if (response.status < 200 || response.status >= 300) {
    await response.body?.cancel().catch(() => {})
    if (response.status === 401 || response.status === 403) {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `Web search (${provider}) rejected credentials (HTTP ${response.status})`,
      )
    }
    if (response.status === 429) {
      throw new HarnessError(
        HarnessErrorCode.RATE_LIMITED,
        `Web search (${provider}) rate limit exceeded (HTTP 429)`,
      )
    }
    if (response.status >= 300 && response.status < 400) {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `Web search (${provider}) rejected redirect (HTTP ${response.status})`,
      )
    }
    throw new HarnessError(
      HarnessErrorCode.NOT_FOUND,
      `Web search (${provider}) failed with HTTP ${response.status}`,
    )
  }

  const reader = response.body?.getReader()
  if (reader === undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `Web search (${provider}) returned an empty body`,
    )
  }
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done || value === undefined) break
      if (total + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => {})
        throw new HarnessError(
          HarnessErrorCode.TOO_LARGE,
          `Web search (${provider}) response exceeded ${maxBytes} bytes`,
        )
      }
      chunks.push(value)
      total += value.byteLength
    }
  } catch (error) {
    await reader.cancel().catch(() => {})
    throw error
  }
  const merged = concat(chunks, total)
  try {
    return JSON.parse(UTF8.decode(merged))
  } catch {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `Web search (${provider}) returned invalid JSON`,
    )
  }
}

function concat(chunks: readonly Uint8Array[], total: number): Uint8Array {
  if (chunks.length === 1 && chunks[0].byteLength === total) return chunks[0]
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function assertEndpointUrl(raw: string, provider: string): URL {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new TypeError(`${provider} requires a non-empty endpoint URL`)
  }
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw new TypeError(`${provider} endpoint is not a valid URL`)
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new TypeError(`${provider} endpoint must use http or https`)
  }
  if (url.username !== "" || url.password !== "") {
    throw new TypeError(`${provider} endpoint must not embed credentials`)
  }
  return url
}

function assertSecretProvider(value: SecretProvider, label: string): void {
  if (typeof value === "string") {
    if (value.trim().length === 0) throw new TypeError(`${label} cannot be empty`)
    return
  }
  if (typeof value !== "function") {
    throw new TypeError(`${label} must be a non-empty string or resolver function`)
  }
}

async function resolveSecret(provider: SecretProvider, name: string): Promise<string> {
  const raw = typeof provider === "string" ? provider : await provider()
  const value = raw?.trim()
  if (value === undefined || value.length === 0) {
    throw new HarnessError(
      HarnessErrorCode.MISSING_CREDENTIAL,
      `Web search (${name}) credential is missing`,
    )
  }
  return value
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
