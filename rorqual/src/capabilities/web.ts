/**
 * Capacidad `web` (entrega 6.4).
 *
 * `webProvider` publica un `WebService` que hace peticiones HTTP acotadas por una allowlist
 * **opcional** de hosts, un plazo y un tope de cuerpo; `webTools` registra la tool `http_fetch`
 * que lo consume.
 *
 * La política, en orden, antes de tocar la red:
 *
 * 1. **Entrada validada.** URL no vacía, sin bytes NUL, método y cabeceras legales (`token` para el
 *    nombre, sin CR/LF/NUL en el valor) y límites bien tipados. La URL pasa por `new URL`, que
 *    normaliza el host antes de comprobarlo contra la allowlist, si hay.
 * 2. **Esquema y forma.** Solo `http:` y `https:`; se rechazan las credenciales embebidas
 *    (`https://user:pass@host/`), porque viajarían como `Authorization` sin que nadie las declarara.
 * 3. **Allowlist opcional (D94).** Sin lista, cualquier host está permitido; con lista, el host
 *    debe estar declarado y una lista vacía es un error. La comparación es exacta sobre el host
 *    normalizado (minúsculas) y el puerto explícito: `example.com` no autoriza `api.example.com` ni
 *    `example.com:8443`, y un puerto por defecto declarado (`example.com:443`) sí coincide con
 *    `https://example.com/`.
 * 4. **Autorización.** Toda petición pasa por `approval.authorize`: `web.fetch` si es una lectura y
 *    `web.mutate` si muta (`POST`, `PUT`, `PATCH`, `DELETE`). Sin la capacidad `approval` montada en
 *    la sesión, sin sesión en la que pedirla, o con un desenlace que no sea `allowed`, la petición
 *    no sale. La autorización vive aquí, en el servicio, y no en el clasificador de la tool: así un
 *    llamador directo queda cubierto por la misma puerta. Al no pasar por el seam, la llamada **no**
 *    viaja por el waterfall `tools.pre_execute`: un observador de ese hook no ve `http_fetch` ni
 *    puede vetarla. La autoridad es la política de `approval` de la sesión, que decide por `kind`.
 * 5. **Redirects.** Se siguen **manualmente** para revalidar el host en cada salto, y una
 *    redirección no puede ampliar la autoridad: la decisión cubre la cadena entera y solo puede
 *    quedarse corta. Al cambiar de origen se descartan las cabeceras sensibles; al degradar el
 *    método a `GET` (303, y 301/302 desde `POST`) se descarta el cuerpo.
 * 6. **Límites.** El plazo y el tope de cuerpo son del provider y una llamada puede acortarlos,
 *    nunca ampliarlos. El cuerpo se lee del stream por tramos: el recorte se decide sobre bytes y
 *    `truncated` mira el stream real, no el hecho de haber llegado al tope.
 *
 * `text` es una decodificación tolerante en UTF-8 y `bodyData` los bytes entregados: un cuerpo
 * binario no puede convertir una respuesta correcta en un error de la capacidad, y el recorte se
 * mide sobre bytes. Los cuerpos de petición que entran por `details` de una solicitud se acotan en
 * el origen, por la misma razón que el `argv` de `shell` (A1 de la 6.3): el frame de
 * `approval.requested` compite por el presupuesto de bytes del stream.
 *
 * Desde la 6.5 el plazo, los topes de cuerpo y el máximo de redirects son **política viva**:
 * `update` los sustituye sin recargar la fiber, `limits` es la instantánea vigente y cada llamada
 * emite su clase de reversibilidad —reversible para `GET`/`HEAD`, irreversible para una mutación—
 * por el hook `capability.operation`. La allowlist, si hay, y los métodos siguen siendo ámbito del
 * montaje.
 */
import type { Component } from "../contracts.ts"
import type {
  ApprovalService,
  HarnessEvents,
  Reversibility,
  ToolDefinition,
  WebFetchRequest,
  WebPolicyUpdate,
  WebResponse,
  WebService,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { nonNegativeInteger, positiveInteger, readPolicyPatch, stringList } from "./policy.ts"
import { sessionIdOf } from "./session.ts"

/** Plazo por defecto de una petición: treinta segundos. */
const DEFAULT_TIMEOUT_MS = 30_000
/** Tope por defecto del cuerpo de la respuesta: 1 MiB, el mismo que `fs`. */
const DEFAULT_MAX_BYTES = 1024 * 1024
/** Tope por defecto del cuerpo de una petición: 256 KiB. */
const DEFAULT_MAX_BODY_BYTES = 256 * 1024
/** Redirects seguidos por defecto. */
const DEFAULT_MAX_REDIRECTS = 5
/** Cabeceras declaradas por una llamada, como máximo. */
const MAX_HEADERS = 64
/**
 * Plazo máximo admitido, por la misma razón que en `approval` y `shell`: `setTimeout` guarda el
 * retardo en un entero de 32 bits con signo y por encima de este valor la plataforma lo recorta.
 */
const MAX_TIMEOUT_MS = 2 ** 31 - 1
/** Longitud máxima del resumen que lee quien decide. */
const SUMMARY_LIMIT = 200
/** Longitud de la URL que viaja en el resumen y en el detalle de una solicitud. */
const URL_PREVIEW_CHARS = 2048
/** Caracteres del cuerpo que el detalle de una solicitud muestra antes de marcar el resto. */
const BODY_PREVIEW_CHARS = 4096
/** Marcador que sustituye a un resumen recortado. */
const ELLIPSIS = "\u2026"
/** Decodificador tolerante: un cuerpo binario no puede hacer fallar una respuesta correcta. */
const UTF8 = new TextDecoder("utf-8")
/** Codificador para medir en bytes lo que se mide en bytes (topes y tamaños del detalle). */
const ENCODER = new TextEncoder()
/** Métodos que mutan el estado del servidor y por eso exigen autorización. */
const MUTATING_METHODS: ReadonlySet<string> = new Set(["POST", "PUT", "PATCH", "DELETE"])
/** Métodos que el contrato admite. */
const KNOWN_METHODS: ReadonlySet<string> = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
])
/** Cabeceras que no se reenvían cuando un redirect cambia de origen. */
const SENSITIVE_HEADERS: ReadonlySet<string> = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
])
/** Cabeceras que dejan de tener sentido al descartar el cuerpo en un redirect. */
const BODY_HEADERS: readonly string[] = ["content-type", "content-length"]
/** Códigos que se siguen como redirect. */
const REDIRECT_STATUS: ReadonlySet<number> = new Set([301, 302, 303, 307, 308])
/** Respuesta cruda del puerto de red: sin política de tamaño ni de texto. */
export interface WebFetchOutput {
  readonly status: number
  readonly statusText: string
  readonly url: string
  readonly headers: readonly (readonly [string, string])[]
  /** Cuerpo como stream de bytes; la capacidad lo lee con tope. */
  readonly body: ReadableStream<Uint8Array> | null
}

/**
 * Puerto de red que consume la capacidad.
 *
 * `redirect` es fijo en `"manual"`: la capacidad decide cada salto, así que un puerto que siga
 * redirects por su cuenta se saltaría la política. Los errores que lance se traducen por nombre
 * (`NotFound`, `PermissionDenied`, `NotCapable`, `ConnectionRefused`, `TimedOut`), así que un puerto
 * falso puede producirlos con cualquier error cuyo `name` sea el esperado.
 */
export interface WebFetchPort {
  fetch(
    url: string,
    init: {
      readonly method: string
      readonly headers: Readonly<Record<string, string>>
      readonly body?: string
      readonly signal: AbortSignal
    },
  ): Promise<WebFetchOutput>
}

export interface WebProviderOptions {
  /**
   * Allowlist de hosts. **Opcional: ausente significa todos.**
   *
   * Cada entrada es un nombre de host con un puerto explícito opcional (`api.example.com` o
   * `api.example.com:8443`). La comparación es exacta: `example.com` no autoriza
   * `api.example.com`, y un puerto declarado solo coincide con ese puerto. El host se normaliza a
   * minúsculas, así que `API.Example.com` y `api.example.com` son la misma entrada.
   *
   * Declarar una dirección IP literal autoriza esa dirección y ninguna otra. Una lista vacía es un
   * error: se omite para permitir todos o se nombra al menos un host.
   */
  readonly hosts?: readonly string[]
  /**
   * Métodos permitidos. Por defecto `GET` y `HEAD`, que son los que no mutan.
   *
   * Un método fuera de la lista se deniega antes de pedir autorización. Toda petición pide una
   * decisión `allowed` de `approval`: `web.fetch` para las lecturas y `web.mutate` para las que
   * mutan.
   */
  readonly methods?: readonly string[]
  /** Plazo máximo de la cadena completa de saltos, en milisegundos. Por defecto 30 000. */
  readonly timeoutMs?: number
  /**
   * Tope de bytes del cuerpo de la respuesta. Por defecto 1 MiB.
   *
   * Un tope por encima del presupuesto del stream de transporte (`maxBufferedBytes`, 1 MiB por
   * defecto) hace que el frame del resultado no quepa: el transporte lo descarta para no cerrar el
   * stream (A1 de la 6.3), así que el cliente pierde ese mensaje en vivo. Los dos topes deberían ir
   * juntos.
   */
  readonly maxBytes?: number
  /**
   * Tope de bytes del cuerpo de una petición. Por defecto 256 KiB.
   *
   * No protege memoria —el cuerpo ya está en el input del modelo— sino el frame de
   * `approval.requested`: el detalle de una solicitud se publica por el stream y compite por su
   * presupuesto de bytes.
   */
  readonly maxBodyBytes?: number
  /** Redirects seguidos como máximo. Por defecto 5. */
  readonly maxRedirects?: number
  /**
   * Puerto de red. Por defecto, el `fetch` estándar con `redirect: "manual"`, que es API Web y no
   * ata el harness a ningún host; se sustituye cuando el host necesita un cliente propio (proxy,
   * fijación de conexión, registro).
   */
  readonly fetch?: WebFetchPort
}

/**
 * Puerto de red por defecto: el `fetch` estándar.
 *
 * `redirect: "manual"` es deliberado: la capacidad sigue cada salto para revalidarlo, y una
 * respuesta manual expone el `Location`, así que no hace falta `redirect: "follow"`.
 */
const defaultFetchPort: WebFetchPort = {
  async fetch(url, init) {
    const response = await fetch(url, {
      method: init.method,
      headers: { ...init.headers },
      redirect: "manual",
      signal: init.signal,
      ...(init.body === undefined ? {} : { body: init.body }),
    })
    return {
      status: response.status,
      statusText: response.statusText,
      url: response.url,
      headers: [...response.headers],
      body: response.body,
    }
  },
}

/**
 * Publica un `WebService` acotado por la configuración.
 *
 * Las opciones se validan al construir el componente, no al montarlo, para que una composición mal
 * configurada falle donde se declara (D88). `approval` es una dependencia **opcional**: sin ella la
 * capacidad se monta y toda petición se deniega con `permission_denied`, que es el fallo cerrado
 * que la 6.2 eligió para una tool sin bus. Toda petición pide autorización; `web.fetch` para una
 * lectura y `web.mutate` para una mutación.
 *
 * El plazo, los topes de cuerpo y el máximo de redirects son **política viva** (6.5): el estado
 * mutable nace en cada `apply` —el store reutiliza el mismo `Component` para todas las sesiones— y
 * `update` lo sustituye. La allowlist y los métodos son del montaje.
 */
export function webProvider(options: WebProviderOptions): Component {
  const hosts = options.hosts === undefined ? undefined : stringList(options.hosts, "hosts")
  if (hosts !== undefined && hosts.length === 0) {
    throw new Error("web hosts cannot be empty: omit the option to allow all, or name a host")
  }
  const allowed = hosts === undefined ? undefined : new Set(hosts.map(normalizeHostEntry))
  const methods = stringList(options.methods ?? ["GET", "HEAD"], "methods").map((method) => {
    const upper = method.toUpperCase()
    if (!KNOWN_METHODS.has(upper)) {
      throw new Error(`web does not know the method: ${method}`)
    }
    return upper
  })
  if (methods.length === 0) throw new Error("web requires at least one allowed method")
  const allowedMethods = new Set(methods)
  const initialTimeoutMs = readTimeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, "timeoutMs")
  const initialMaxBytes = positiveInteger(options.maxBytes ?? DEFAULT_MAX_BYTES, "maxBytes")
  const initialMaxBodyBytes = positiveInteger(
    options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    "maxBodyBytes",
  )
  const initialMaxRedirects = nonNegativeInteger(
    options.maxRedirects ?? DEFAULT_MAX_REDIRECTS,
    "maxRedirects",
  )
  if (options.fetch !== undefined && typeof options.fetch?.fetch !== "function") {
    throw new TypeError("fetch must implement fetch(url, init)")
  }
  const port = options.fetch ?? defaultFetchPort
  const policy: WebPolicy = {
    allowed,
    allowedMethods,
    port,
  }

  return {
    // El bus del ámbito de la sesión: por ahí se emite la metadata de cada llamada (6.5).
    inject: ["events"],
    optional: ["approval"],
    provide: ["web"],
    apply: async function* (ctx, config) {
      // La sesión se lee del config que el store entrega a cada componente de la composición (D88).
      // Montada fuera de una sesión no hay a quién pedirle autorización, y sin autorización no se
      // manda una mutación: el servicio lo deniega.
      const sessionId = sessionIdOf(config)
      const web = createWebService({
        hosts: hosts ?? ["*"],
        methods,
        policy,
        sessionId,
        // Límites vivos de esta sesión (6.5): nacen aquí, no al construir el provider, que el store
        // reutiliza para todas las sesiones.
        state: {
          timeoutMs: initialTimeoutMs,
          maxBytes: initialMaxBytes,
          maxBodyBytes: initialMaxBodyBytes,
          maxRedirects: initialMaxRedirects,
        },
        events: ctx.events,
        approval: () => ctx.get("approval") as ApprovalService | undefined,
      })
      yield ctx.provide("web", web)
    },
  }
}

/** Política ya validada y resuelta del provider, compartida por todas las sesiones que la montan. */
interface WebPolicy {
  /** Sin allowlist, todos los hosts están permitidos. */
  readonly allowed?: ReadonlySet<string>
  readonly allowedMethods: ReadonlySet<string>
  readonly port: WebFetchPort
}

/**
 * Límites vivos de una sesión.
 *
 * Es mutable a propósito: `update` los sustituye y cada llamada los lee. La allowlist y los métodos
 * no están aquí porque son ámbito del montaje.
 */
interface WebPolicyState {
  timeoutMs: number
  maxBytes: number
  maxBodyBytes: number
  maxRedirects: number
}

/**
 * Construye el servicio de una sesión.
 *
 * `approval` se lee de forma **perezosa** en cada petición: el orden de la composición no importa y
 * una capacidad retirada en caliente deja de autorizar, como en `shell`.
 */
function createWebService(options: {
  readonly hosts: readonly string[]
  readonly methods: readonly string[]
  readonly policy: WebPolicy
  readonly sessionId: string | undefined
  /** Límites vivos de la sesión; el servicio los lee en cada llamada. */
  readonly state: WebPolicyState
  readonly events: HarnessEvents
  readonly approval: () => ApprovalService | undefined
}): WebService {
  const { hosts, methods, policy, sessionId, state, events, approval } = options

  const report = (operation: string, reversibility: Reversibility): Promise<void> =>
    events.serial("capability.operation", { service: "web", operation, reversibility })

  /** Abre un salto ya validado: esquema y allowlist (si hay) comprobados. */
  const resolveTarget = (raw: string): URL => {
    const url = parseUrl(raw, "web.fetch")
    if (url.username !== "" || url.password !== "") {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `URL must not carry credentials: ${redact(url.href)}`,
      )
    }
    if (policy.allowed !== undefined && !policy.allowed.has(hostKey(url.hostname, url.port))) {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `Host is not allowed: ${url.host}`,
      )
    }
    return url
  }

  return {
    hosts,
    methods,
    get limits() {
      return {
        timeoutMs: state.timeoutMs,
        maxBytes: state.maxBytes,
        maxRedirects: state.maxRedirects,
      }
    },
    async fetch(request, signal) {
      signal?.throwIfAborted()
      const parsed = parseFetchRequest(request, "web.fetch", state.maxBodyBytes)
      // Los límites de la llamada se resuelven una vez: acortan los del provider, nunca los
      // amplían.
      const budget = Math.min(parsed.timeoutMs ?? state.timeoutMs, state.timeoutMs)
      const cap = Math.min(parsed.maxBytes ?? state.maxBytes, state.maxBytes)
      let method = parsed.method ?? "GET"
      // El método se comprueba antes de abrir el salto: una petición que no va a salir no llega a la
      // red.
      assertMethod(method, policy.allowedMethods)
      let headers = { ...(parsed.headers ?? {}) }
      let body = parsed.body

      // Un plazo para la cadena entera: lo que se acota es la operación, no cada salto por separado.
      const controller = new AbortController()
      let timedOut = false
      const forward = () => controller.abort(signal?.reason)
      signal?.addEventListener("abort", forward, { once: true })
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, budget)
      try {
        let current = resolveTarget(parsed.url)
        for (let redirects = 0;; redirects++) {
          if (redirects === 0) {
            // La autorización se pide una vez por llamada, no por salto: la decisión cubre la cadena
            // y una redirección solo puede quedarse corta —la allowlist, si hay, se revalida en
            // `resolveTarget` para cada salto—.
            await authorize(approval(), sessionId, {
              method,
              url: current.href,
              headers: parsed.headers,
              body: parsed.body,
            }, signal)
            // Auditoría antes del efecto: la clase se decide por el método pedido —una lectura es
            // reversible y una mutación, irreversible— y se emite una sola vez por llamada, ya
            // pasada la autorización y antes de la primera petición.
            await report("fetch", MUTATING_METHODS.has(method) ? "irreversible" : "reversible")
          }
          const response = await send(
            policy.port,
            current,
            method,
            headers,
            body,
            controller.signal,
          )
          // Un puerto que resuelve después de la señal no convierte un vencimiento en un resultado
          // normal: la respuesta llegó tarde y la llamada no está autorizada a presentarla como si
          // hubiera terminado a tiempo. Es la misma garantía que el `spawn` de `shell`.
          signal?.throwIfAborted()
          if (timedOut) throw timedOutError(redact(current.href), budget)
          if (!REDIRECT_STATUS.has(response.status)) {
            return await readResponse(response, redirects, cap)
          }
          const location = headerValue(response.headers, "location")
          if (location === undefined) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `Redirect without a Location header: ${redact(current.href)}`,
            )
          }
          if (redirects >= state.maxRedirects) {
            throw new HarnessError(
              HarnessErrorCode.PERMISSION_DENIED,
              `Too many redirects (>${state.maxRedirects}) from ${redact(current.href)}`,
            )
          }
          // El cuerpo de un redirect no se usa y no se lee: se descarta en el acto para no dejar el
          // stream abierto mientras se decide el salto siguiente.
          await response.body?.cancel().catch(() => {})
          // El `Location` se resuelve contra la URL actual, así que un destino relativo no se salta
          // la política por no ser absoluto.
          let next: string
          try {
            next = new URL(location, current).href
          } catch {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              `Redirect to an invalid location: ${redact(location)}`,
            )
          }
          const target = resolveTarget(next)
          const crossOrigin = target.origin !== current.origin
          method = redirectMethod(response.status, method)
          assertMethod(method, policy.allowedMethods)
          if (method === "GET") body = undefined
          headers = redirectHeaders(headers, crossOrigin, body === undefined)
          current = target
        }
      } catch (error) {
        // La cancelación del run manda sobre cualquier error del puerto, y el vencimiento del plazo
        // se distingue de la cancelación con la bandera.
        signal?.throwIfAborted()
        if (timedOut) throw timedOutError(redact(parsed.url), budget)
        throw mapWebError(error, parsed.url)
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener("abort", forward)
      }
    },
    update(patch) {
      // La allowlist y los métodos no están en la lista: son ámbito del montaje, y un intento de
      // cambiarlos lanza en vez de fingir una actualización viva.
      const checked = readPolicyPatch<WebPolicyUpdate>("web", patch, [
        "timeoutMs",
        "maxBytes",
        "maxBodyBytes",
        "maxRedirects",
      ])
      if (checked.timeoutMs !== undefined) {
        state.timeoutMs = readTimeout(checked.timeoutMs, "timeoutMs")
      }
      if (checked.maxBytes !== undefined) {
        state.maxBytes = positiveInteger(checked.maxBytes, "maxBytes")
      }
      if (checked.maxBodyBytes !== undefined) {
        state.maxBodyBytes = positiveInteger(checked.maxBodyBytes, "maxBodyBytes")
      }
      if (checked.maxRedirects !== undefined) {
        state.maxRedirects = nonNegativeInteger(checked.maxRedirects, "maxRedirects")
      }
    },
  }
}

/** Comprueba el método contra la lista declarada; se aplica a cada salto. */
function assertMethod(method: string, allowed: ReadonlySet<string>): void {
  if (!allowed.has(method)) {
    throw new HarnessError(HarnessErrorCode.PERMISSION_DENIED, `Method is not allowed: ${method}`)
  }
}

/**
 * Registra la tool `http_fetch` sobre el `web` de la sesión.
 *
 * La tool no declara `approval`: la autorización la pide el servicio, que es la frontera que toca la
 * red, así que declararla aquí también abriría una segunda solicitud por la misma llamada. La
 * retirada se cede como etapa del efecto y descargar el componente retira la tool (D87).
 */
export function webTools(): Component {
  return {
    inject: ["tools", "web"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register(httpFetchTool(ctx.web))
    },
  }
}

function httpFetchTool(web: WebService): ToolDefinition {
  return {
    name: "http_fetch",
    // Las mutaciones las autoriza el servicio `web`, no el seam: no se hereda a un subárbol (M11).
    authority: "service",
    // Se computa al leerla: un `update` de los límites no puede dejar al modelo con los anteriores.
    get description() {
      const scope = web.hosts.includes("*")
        ? "any http(s) host"
        : `an allowed host (${web.hosts.join(", ")})`
      return `Fetch one URL from ${scope}. Every request asks for authorization before it leaves; only the allowed methods (${
        web.methods.join(", ")
      }) are accepted. Redirects are revalidated against the same policy and the response body is capped at ${web.limits.maxBytes} bytes.`
    },
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute http(s) URL." },
        method: {
          type: "string",
          description: `HTTP method; one of: ${web.methods.join(", ")}. Defaults to GET.`,
        },
        headers: {
          type: "object",
          description: "Extra request headers, as a string-to-string map.",
          additionalProperties: { type: "string" },
        },
        body: {
          type: "string",
          description: "Request body; only meaningful for methods that mutate.",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
    execute(input, signal) {
      // Igual que en `run_command`: sin la señal, una autorización pendiente sobrevive al run que la
      // pidió y el cierre se queda esperándola hasta el plazo.
      return web.fetch(parseFetchRequest(input, "http_fetch"), signal)
    },
  }
}

/** Manda una petición ya validada y traduce el desenlace de la señal. */
async function send(
  port: WebFetchPort,
  url: URL,
  method: string,
  headers: Readonly<Record<string, string>>,
  body: string | undefined,
  signal: AbortSignal,
): Promise<WebFetchOutput> {
  signal.throwIfAborted()
  return await port.fetch(url.href, {
    method,
    headers,
    ...(body === undefined ? {} : { body }),
    signal,
  })
}

/**
 * Lee el cuerpo con tope y arma la respuesta.
 *
 * Se lee del stream en vez de `text()` porque el tope se decide sobre bytes: con `text()` el cuerpo
 * entero estaría ya en memoria y solo después se recortaría. `truncated` mira el stream real —queda
 * al menos un tramo, o el lector no terminó—, así que un cuerpo que cabe justo en el tope no se
 * marca como recortado.
 */
async function readResponse(
  response: WebFetchOutput,
  redirects: number,
  maxBytes: number,
): Promise<WebResponse> {
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  let truncated = false
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done || value === undefined) break
        // El recorte se decide cuando un tramo **sobrepasa** el tope, no cuando lo alcanza: un
        // cuerpo que cabe justo tiene el mismo tamaño que el tope y no está recortado. Cuando el
        // tope es 0, cualquier tramo no vacío sobra.
        if (bytes + value.byteLength > maxBytes || (maxBytes === 0 && value.byteLength > 0)) {
          const room = maxBytes - bytes
          if (room > 0) chunks.push(value.subarray(0, room))
          bytes += room > 0 ? room : 0
          truncated = true
          await reader.cancel().catch(() => {})
          break
        }
        chunks.push(value)
        bytes += value.byteLength
      }
    } catch (error) {
      // Un cuerpo que se corta a mitad es un fallo del transporte, no una respuesta: el error se
      // traduce con el mismo mapa que el resto de la red.
      await reader.cancel().catch(() => {})
      throw mapWebError(error, response.url)
    }
  }
  const bodyData = concat(chunks, bytes)
  return {
    status: response.status,
    statusText: response.statusText,
    url: response.url,
    headers: response.headers,
    text: UTF8.decode(bodyData),
    bodyData,
    bytes,
    truncated,
    redirects,
  }
}

/**
 * Pide autorización para una petición ya validada y permite solo con `allowed`.
 *
 * Falla cerrado en los tres bordes: sin capacidad `approval` montada, sin sesión en la que pedirla
 * o con un desenlace que no autoriza. El `kind` distingue `web.fetch` de `web.mutate` para que la
 * política pueda tratarlas distinto.
 */
async function authorize(
  approval: ApprovalService | undefined,
  sessionId: string | undefined,
  request: {
    readonly method: string
    readonly url: string
    readonly headers: Readonly<Record<string, string>> | undefined
    readonly body: string | undefined
  },
  signal: AbortSignal | undefined,
): Promise<void> {
  const target = redact(request.url)
  if (approval === undefined) {
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Request was not authorized: the session does not mount the approval capability: ${request.method} ${target}`,
    )
  }
  if (sessionId === undefined) {
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Request was not authorized: web is not mounted in a session: ${request.method} ${target}`,
    )
  }
  // El cuerpo se acota al entrar al provider, así que `details` puede llevarlo entero; lo que no se
  // puede publicar es un cuerpo sin límite, porque el frame de la solicitud compite con el
  // presupuesto de bytes del stream.
  const details = detailsFor(request.method, request.url, request.headers, request.body)
  // `authorize` y no `request`: la consulta al cliente es el último paso de la **política** de la
  // sesión, así que una política `allow`/`deny` decide sin publicar nada y solo `ask` abre una
  // solicitud. Es la misma puerta que usa el `shell` (6.3).
  const decision = await approval.authorize({
    sessionId,
    kind: MUTATING_METHODS.has(request.method) ? "web.mutate" : "web.fetch",
    tool: "http_fetch",
    input: {
      method: request.method,
      url: request.url,
      ...(request.headers === undefined ? {} : { headers: request.headers }),
      ...(request.body === undefined ? {} : { body: request.body }),
    },
    summary: summarize(request.method, request.url, request.body),
    details,
  }, signal)
  if (decision?.outcome !== "allowed") {
    const outcome = decision?.outcome ?? "no decision"
    const reason = typeof decision?.reason === "string" ? `: ${decision.reason}` : ""
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Request was not authorized: ${outcome}${reason}`,
    )
  }
}

/** Une los tramos leídos en un solo buffer del tamaño exacto. */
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

/** Método después de un redirect; 303 siempre degrada a `GET`. */
function redirectMethod(status: number, method: string): string {
  if (status === 303) return "GET"
  if ((status === 301 || status === 302) && method === "POST") return "GET"
  return method
}

/** Cabeceras que sobreviven a un salto. */
function redirectHeaders(
  headers: Readonly<Record<string, string>>,
  crossOrigin: boolean,
  bodyDropped: boolean,
): Record<string, string> {
  const next: Record<string, string> = {}
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase()
    if (bodyDropped && BODY_HEADERS.includes(lower)) continue
    // Las cabeceras sensibles no viajan a otro origen: un redirect no puede llevarse la credencial
    // de la allowlist a un host distinto.
    if (crossOrigin && SENSITIVE_HEADERS.has(lower)) continue
    next[name] = value
  }
  return next
}

/** Primera cabecera con ese nombre, sin distinguir mayúsculas. */
function headerValue(
  headers: readonly (readonly [string, string])[],
  name: string,
): string | undefined {
  for (const [header, value] of headers) {
    if (header.toLowerCase() === name) return value
  }
  return undefined
}

function timedOutError(url: string, timeoutMs: number): HarnessError {
  return new HarnessError(
    HarnessErrorCode.TIMEOUT,
    `Request timed out after ${timeoutMs} ms: ${url}`,
  )
}

/**
 * Traduce el error de un puerto al código estable del harness.
 *
 * Un `HarnessError` ya clasificado pasa tal cual: la política de la propia capacidad lo produjo.
 * Un aborto del plazo se distingue de la cancelación con la bandera del llamador.
 */
function mapWebError(error: unknown, url: string): unknown {
  if (error instanceof HarnessError) return error
  if (error instanceof Error && error.name === "AbortError") {
    return new HarnessError(HarnessErrorCode.TIMEOUT, `Request was aborted: ${redact(url)}`)
  }
  if (isErrorName(error, "TimedOut")) {
    return new HarnessError(HarnessErrorCode.TIMEOUT, `Request timed out: ${redact(url)}`)
  }
  if (isErrorName(error, "NotFound")) {
    return new HarnessError(HarnessErrorCode.NOT_FOUND, `Host not found: ${redact(url)}`)
  }
  if (
    isErrorName(error, "PermissionDenied") || isErrorName(error, "NotCapable") ||
    isErrorName(error, "ConnectionRefused")
  ) {
    return new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Request was not allowed: ${redact(url)}`,
    )
  }
  if (isErrorName(error, "ConnectionReset") || isErrorName(error, "BrokenPipe")) {
    return new HarnessError(HarnessErrorCode.NOT_FOUND, `Connection failed: ${redact(url)}`)
  }
  return error
}

/**
 * Valida el input de la tool y la petición del servicio con la misma puerta.
 *
 * El tipo describe la petición, pero en ejecución puede llegar cualquier cosa: un llamador directo
 * del servicio no pasa por la tool, y la tool recibe el input del modelo. Un byte NUL o un salto de
 * línea en una cabecera se rechazan aquí aunque la plataforma los rechace después: el error de
 * `fetch` habla de un `Headers` inválido y no del campo que lo trae.
 */
function parseFetchRequest(
  value: unknown,
  label: string,
  maxBodyBytes?: number,
): WebFetchRequest {
  const source = isRecord(value) ? value : {}
  if (typeof source.url !== "string" || source.url.length === 0) {
    throw new TypeError(`${label} requires a url string`)
  }
  assertNoControl(source.url, label, "url")
  // El método por defecto se resuelve aquí: así una comprobación posterior no puede confundir
  // «sin método» —que es un `GET`— con un valor ausente.
  let method = "GET"
  if (source.method !== undefined) {
    if (typeof source.method !== "string" || source.method.length === 0) {
      throw new TypeError(`${label} requires method to be a non-empty string`)
    }
    method = source.method.toUpperCase()
  }
  let headers: Record<string, string> | undefined
  if (source.headers !== undefined) {
    if (!isRecord(source.headers)) throw new TypeError(`${label} requires headers to be an object`)
    const entries = Object.entries(source.headers)
    if (entries.length > MAX_HEADERS) {
      throw new RangeError(`${label} accepts at most ${MAX_HEADERS} headers`)
    }
    headers = {}
    for (const [name, header] of entries) {
      if (typeof header !== "string") {
        throw new TypeError(`${label} requires header values to be strings`)
      }
      assertHeaderName(name, label)
      assertNoControl(header, label, `header ${name}`)
      headers[name] = header
    }
  }
  if (source.body !== undefined && typeof source.body !== "string") {
    throw new TypeError(`${label} requires body to be a string`)
  }
  if (typeof source.body === "string") {
    // Un cuerpo solo tiene sentido en un método que muta: `fetch` lo rechaza en `GET`/`HEAD`, y el
    // error de la plataforma no diría qué campo lo trae.
    if (method === "GET" || method === "HEAD") {
      throw new TypeError(`${label} does not accept a body with ${method}`)
    }
    if (maxBodyBytes !== undefined && utf8Length(source.body) > maxBodyBytes) {
      throw new HarnessError(
        HarnessErrorCode.TOO_LARGE,
        `${label} body exceeds maxBodyBytes (${maxBodyBytes})`,
      )
    }
  }
  return {
    url: source.url,
    method,
    ...(headers === undefined ? {} : { headers }),
    ...(source.body === undefined ? {} : { body: source.body as string }),
    ...(source.timeoutMs === undefined
      ? {}
      : { timeoutMs: positiveInteger(source.timeoutMs, `${label} timeoutMs`) }),
    ...(source.maxBytes === undefined
      ? {}
      : { maxBytes: positiveInteger(source.maxBytes, `${label} maxBytes`) }),
  }
}

/**
 * Parsea una URL absoluta.
 *
 * Solo `http:` y `https:`: `file:`, `data:`, `blob:` y compañía no son red, y un `fetch` a
 * `file:` leería el disco del harness saltándose `fs` y su política de roots.
 */
function parseUrl(raw: string, label: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `${label} requires an absolute URL: ${raw}`,
    )
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `URL scheme is not allowed: ${url.protocol}`,
    )
  }
  return url
}

/**
 * Clave normalizada de un host para la allowlist y para la comparación.
 *
 * El puerto explícito distingue entradas y el puerto por defecto del esquema se colapsa: así
 * `example.com` coincide con `https://example.com/` y con `http://example.com/`, mientras que
 * `example.com:8443` solo coincide con el 8443.
 */
function hostKey(hostname: string, port: string): string {
  const host = canonicalHost(hostname)
  return port === "" || port === "80" || port === "443" ? host : `${host}:${port}`
}

/**
 * Forma canónica de un host para compararlo con la allowlist.
 *
 * Una IPv6 se reescribe a su forma hexadecimal completa —la misma que produce el parser de URL—,
 * así que `[::ffff:127.0.0.1]` y `[::ffff:7f00:1]` son la misma entrada; un nombre se pasa a
 * minúsculas. Sin esto, una entrada declarada en una forma que el parser normaliza nunca
 * coincidiría con la petición, que es un fallo silencioso de la allowlist.
 */
function canonicalHost(hostname: string): string {
  const bare = hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (!bare.includes(":")) return bare
  const value = ipv6Value(bare)
  return value === undefined ? bare : formatIpv6(value)
}

/** Reescribe un valor de 128 bits con la forma hexadecimal que usa el parser de URL. */
function formatIpv6(value: bigint): string {
  const groups: string[] = []
  for (let shift = 112n; shift >= 0n; shift -= 16n) {
    groups.push(((value >> shift) & 0xffffn).toString(16))
  }
  return groups.join(":")
}

/**
 * Traduce una IPv6 en forma hexadecimal a su valor de 128 bits, o `undefined` si no la tiene.
 *
 * La última forma admite una cola con puntos (`::ffff:127.0.0.1`): el parser de URL la normaliza a
 * hexadecimal, pero una entrada de configuración puede escribirla así, y las dos tienen que dar la
 * misma clave.
 */
function ipv6Value(address: string): bigint | undefined {
  const dotted = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(address)
  let text = address
  if (dotted !== null) {
    const octets = dotted[2].split(".").map(Number)
    if (octets.some((octet) => octet > 255)) return undefined
    const high = ((octets[0] << 8) | octets[1]).toString(16)
    const low = ((octets[2] << 8) | octets[3]).toString(16)
    text = `${dotted[1]}${high}:${low}`
  }
  const compressed = text.includes("::")
  const [head, tail] = compressed ? text.split("::") : [text, ""]
  if (compressed && text.split("::").length !== 2) return undefined
  const headGroups = head === "" ? [] : head.split(":")
  const tailGroups = tail === "" ? [] : tail.split(":")
  for (const group of [...headGroups, ...tailGroups]) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return undefined
  }
  const missing = 8 - headGroups.length - tailGroups.length
  if (compressed ? missing < 1 : missing !== 0) return undefined
  const groups = [...headGroups, ...Array(compressed ? missing : 0).fill("0"), ...tailGroups]
  let value = 0n
  for (const group of groups) value = (value << 16n) | BigInt(parseInt(group, 16))
  return value
}

/** Normaliza una entrada de la allowlist a la misma clave que `hostKey`. */
function normalizeHostEntry(entry: string): string {
  if (entry.includes("/") || entry.includes("@") || entry.includes("?") || entry.includes("#")) {
    throw new Error(`hosts entries are host names, not URLs: ${entry}`)
  }
  const match = /^(\[[^\]]+\]|[^:]+)(?::(\d{1,5}))?$/.exec(entry)
  if (!match) throw new Error(`hosts entries must be host[:port]: ${entry}`)
  const port = match[2]
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) {
    throw new RangeError(`hosts entry has an invalid port: ${entry}`)
  }
  return hostKey(match[1], port ?? "")
}

/** Valida un nombre de cabecera según el `token` de HTTP. */
function assertHeaderName(name: string, label: string): void {
  if (name.length === 0 || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) {
    throw new TypeError(`${label} has an invalid header name: ${JSON.stringify(name)}`)
  }
}

/**
 * Rechaza bytes de control en un campo que viaja a la red.
 *
 * NUL, CR y LF: los tres pueden cortar o inyectar una línea en un protocolo de cabeceras, y el
 * error de la plataforma no diría qué campo los trae.
 */
function assertNoControl(value: string, label: string, field: string): void {
  if (/[\0\r\n]/.test(value)) {
    throw new TypeError(`${label} does not accept control characters in ${field}`)
  }
}

/** Bytes UTF-8 de un texto; el tope del cuerpo se mide en bytes, como el de la respuesta. */
function utf8Length(text: string): number {
  return ENCODER.encode(text).byteLength
}

/** Recorta una URL para el resumen y el detalle, sin partir un par suplente. */
function redact(url: string): string {
  const points = Array.from(url)
  if (points.length <= URL_PREVIEW_CHARS) return url
  return `${points.slice(0, URL_PREVIEW_CHARS - 1).join("")}${ELLIPSIS}`
}

/** Resumen legible para quien decide, acotado como el de `shell`. */
function summarize(method: string, url: string, body: string | undefined): string {
  const size = body === undefined ? "" : ` with ${body.length} characters of body`
  const text = `${method} ${redact(url)}${size}`
  const points = Array.from(text)
  if (points.length <= SUMMARY_LIMIT) return text
  return `${points.slice(0, SUMMARY_LIMIT - 1).join("")}${ELLIPSIS}`
}

/** Detalle que acompaña a la solicitud de autorización, con el cuerpo acotado. */
function detailsFor(
  method: string,
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  body: string | undefined,
): Record<string, unknown> {
  const detail: Record<string, unknown> = { method, url: redact(url) }
  if (headers !== undefined && Object.keys(headers).length > 0) detail.headers = { ...headers }
  if (body === undefined) return detail
  const points = Array.from(body)
  if (points.length <= BODY_PREVIEW_CHARS) return { ...detail, body }
  return {
    ...detail,
    body: points.slice(0, BODY_PREVIEW_CHARS).join(""),
    bodyOmitted: { characters: points.length - BODY_PREVIEW_CHARS },
  }
}

/** Plazo del provider o de una llamada, con el tope que `setTimeout` admite. */
function readTimeout(value: unknown, field: string): number {
  const timeoutMs = positiveInteger(value, field)
  if (timeoutMs > MAX_TIMEOUT_MS) {
    throw new RangeError(`${field} must be an integer between 1 and ${MAX_TIMEOUT_MS}`)
  }
  return timeoutMs
}

function isErrorName(error: unknown, name: string): boolean {
  return error instanceof Error && error.name === name
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
