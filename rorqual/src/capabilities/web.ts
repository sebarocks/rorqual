/**
 * Capacidad `web` (entrega 6.4).
 *
 * `webProvider` publica un `WebService` que hace peticiones HTTP acotadas por una allowlist de
 * hosts, un plazo, un tope de cuerpo y el bloqueo de la red privada; `webTools` registra la tool
 * `http_fetch` que lo consume.
 *
 * La política, en orden, antes de tocar la red:
 *
 * 1. **Entrada validada.** URL no vacía, sin bytes NUL, método y cabeceras legales (`token` para el
 *    nombre, sin CR/LF/NUL en el valor) y límites bien tipados. La URL pasa por `new URL`, que ya
 *    normaliza las formas **encubiertas de loopback** —`http://2130706433/`, `http://0x7f000001/` y
 *    `http://127.1/` se convierten en `127.0.0.1`—, así que no hay que reconocerlas a mano.
 * 2. **Esquema y forma.** Solo `http:` y `https:`; se rechazan las credenciales embebidas
 *    (`https://user:pass@host/`), porque viajarían como `Authorization` sin que nadie las declarara.
 * 3. **Allowlist (D94).** El host debe estar declarado. La comparación es exacta sobre el host
 *    normalizado (minúsculas) y el puerto explícito: `example.com` no autoriza `api.example.com` ni
 *    `example.com:8443`, y un puerto por defecto declarado (`example.com:443`) sí coincide con
 *    `https://example.com/`.
 * 4. **Red privada.** Con `allowPrivateNetworks: false` —el valor por defecto— el host se resuelve
 *    por un puerto inyectable y se deniega si es un literal privado o si **alguna** dirección
 *    resuelta cae en rango privado: loopback, RFC1918, link-local, CGNAT, multicast, reservado,
 *    NAT64 y sus equivalentes IPv6, incluidas las IPv4 mapeadas. Un host que no publica direcciones
 *    también se deniega, en vez de dejar que `fetch` lo intente.
 * 5. **Autorización.** Solo los métodos que mutan (`POST`, `PUT`, `PATCH`, `DELETE`) pasan por
 *    `approval.authorize({ kind: "web.mutate" })`; `GET` y `HEAD` solo leen y no consultan. Sin la
 *    capacidad `approval` montada en la sesión, sin sesión en la que pedirla, o con un desenlace que
 *    no sea `allowed`, la petición no sale. La autorización vive aquí, en el servicio, y no en el
 *    clasificador de la tool: así un llamador directo queda cubierto por la misma puerta. Al no
 *    pasar por el seam, la llamada **no** viaja por el waterfall `tools.pre_execute`: un observador
 *    de ese hook no ve `http_fetch` ni puede vetarla. La autoridad es la política de `approval` de
 *    la sesión, que decide por `kind` (`web.mutate`).
 * 6. **Redirects.** Se siguen **manualmente** para revalidar host y red privada en cada salto, y una
 *    redirección no puede ampliar la autoridad: la decisión cubre la cadena entera y solo puede
 *    quedarse corta. Al cambiar de origen se descartan las cabeceras sensibles; al degradar el
 *    método a `GET` (303, y 301/302 desde `POST`) se descarta el cuerpo.
 * 7. **Límites.** El plazo y el tope de cuerpo son del provider y una llamada puede acortarlos,
 *    nunca ampliarlos. El cuerpo se lee del stream por tramos: el recorte se decide sobre bytes y
 *    `truncated` mira el stream real, no el hecho de haber llegado al tope.
 *
 * `text` es una decodificación tolerante en UTF-8 y `bodyData` los bytes entregados: un cuerpo
 * binario no puede convertir una respuesta correcta en un error de la capacidad, y el recorte se
 * mide sobre bytes. Los cuerpos de petición que entran por `details` de una solicitud se acotan en
 * el origen, por la misma razón que el `argv` de `shell` (A1 de la 6.3): el frame de
 * `approval.requested` compite por el presupuesto de bytes del stream.
 *
 * Límite conocido (**P9.11**): la comprobación de red privada resuelve el host y `fetch` vuelve a
 * resolver por su cuenta, así que un DNS que cambie de respuesta entre ambas alcanzaría una
 * dirección privada. En Deno 2.9.7 `Deno.createHttpClient({ dial })` no invoca el callback, así que
 * la fijación de conexión pide un proxy propio y queda fuera de esta entrega. Misma clase de ventana
 * que **P9.7** abrió para `fs` y el `cwd` de `shell`.
 *
 * Desde la 6.5 el plazo, los topes de cuerpo y el máximo de redirects son **política viva**:
 * `update` los sustituye sin recargar la fiber, `limits` es la instantánea vigente y cada llamada
 * emite su clase de reversibilidad —reversible para `GET`/`HEAD`, irreversible para una mutación—
 * por el hook `capability.operation`. La allowlist, los métodos y `allowPrivateNetworks` siguen
 * siendo ámbito del montaje.
 */
import type { Component } from "@stroma/core"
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
import type { SessionConfig } from "../sessions.ts"
import { nonNegativeInteger, positiveInteger, readPolicyPatch, stringList } from "./policy.ts"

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
/**
 * Nombres de host que nunca se alcanzan con `allowPrivateNetworks: false`.
 *
 * `localhost` y su subdominio se deniegan por nombre además de por dirección: resolverlos ya daría
 * una dirección de loopback, pero un resolver inyectado que devolviera otra cosa no debe convertir
 * el nombre en una vía libre.
 */
const BLOCKED_HOSTNAMES: ReadonlySet<string> = new Set(["localhost"])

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
 * falso puede producirlos con `new Deno.errors.NotFound()`.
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

/**
 * Puerto de resolución de nombres.
 *
 * La capacidad lo usa para el bloqueo de red privada: recibe el host —sin corchetes ni puerto— y
 * devuelve las direcciones que publica. Sin direcciones, la petición se deniega.
 */
export interface WebResolver {
  resolve(hostname: string): Promise<readonly string[]>
}

export interface WebProviderOptions {
  /**
   * Allowlist de hosts. Obligatoria y no vacía.
   *
   * Cada entrada es un nombre de host con un puerto explícito opcional (`api.example.com` o
   * `api.example.com:8443`). La comparación es exacta: `example.com` no autoriza
   * `api.example.com`, y un puerto declarado solo coincide con ese puerto. El host se normaliza a
   * minúsculas, así que `API.Example.com` y `api.example.com` son la misma entrada.
   *
   * Declarar una dirección IP literal autoriza esa dirección y ninguna otra; si además es privada,
   * el bloqueo de red privada la sigue denegando salvo que `allowPrivateNetworks` sea `true`. Las
   * dos políticas son independientes y las dos tienen que pasar.
   */
  readonly hosts: readonly string[]
  /**
   * Métodos permitidos. Por defecto `GET` y `HEAD`, que son los que no mutan.
   *
   * Un método fuera de la lista se deniega antes de pedir autorización. Los que mutan
   * (`POST`, `PUT`, `PATCH`, `DELETE`) exigen además una decisión `allowed` de `approval`.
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
   * Permite alcanzar direcciones de red privada. Por defecto `false`.
   *
   * Activarlo es una decisión explícita y acota la garantía de cierre de la capacidad: solo tiene
   * sentido para servicios locales declarados en la allowlist (un smoke, un harness embebido), nunca
   * como valor por defecto. El permiso de Deno `--allow-net` sigue siendo necesario para alcanzar
   * el host.
   */
  readonly allowPrivateNetworks?: boolean
  /** Puerto de red. Por defecto, `fetch` con `redirect: "manual"`. */
  readonly fetch?: WebFetchPort
  /** Puerto de resolución. Por defecto, `Deno.resolveDns` con registros `A` y `AAAA`. */
  readonly resolver?: WebResolver
}

/**
 * Puerto real de red.
 *
 * `redirect: "manual"` es deliberado: la capacidad sigue cada salto para revalidarlo, y Deno expone
 * el `Location` de una respuesta manual, así que no hace falta `redirect: "follow"`.
 */
const denoFetchPort: WebFetchPort = {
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
 * Puerto real de resolución.
 *
 * Un tipo de registro sin resultados no es un fallo —el host puede publicar solo `A` o solo
 * `AAAA`—, así que `NotFound` se traduce a lista vacía. Cualquier otro error del resolvedor se
 * propaga y la capacidad lo trata como denegación: la política falla cerrada.
 */
const denoDnsResolver: WebResolver = {
  async resolve(hostname) {
    const addresses: string[] = []
    for (const type of ["A", "AAAA"] as const) {
      try {
        addresses.push(...(await Deno.resolveDns(hostname, type)).map(String))
      } catch (error) {
        if (!isErrorName(error, "NotFound")) throw error
      }
    }
    return addresses
  },
}

/**
 * Publica un `WebService` acotado por la configuración.
 *
 * Las opciones se validan al construir el componente, no al montarlo, para que una composición mal
 * configurada falle donde se declara (D88). `approval` es una dependencia **opcional**: sin ella la
 * capacidad se monta y toda mutación se deniega con `permission_denied`, que es el fallo cerrado
 * que la 6.2 eligió para una tool sin bus. Una lectura (`GET`/`HEAD`) no necesita autorización.
 *
 * El plazo, los topes de cuerpo y el máximo de redirects son **política viva** (6.5): el estado
 * mutable nace en cada `apply` —el store reutiliza el mismo `Component` para todas las sesiones— y
 * `update` lo sustituye. La allowlist, los métodos y `allowPrivateNetworks` son del montaje.
 */
export function webProvider(options: WebProviderOptions): Component {
  const hosts = stringList(options.hosts, "hosts")
  if (hosts.length === 0) throw new Error("web requires at least one allowed host")
  const allowed = new Set(hosts.map(normalizeHostEntry))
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
  const allowPrivateNetworks = options.allowPrivateNetworks ?? false
  if (typeof allowPrivateNetworks !== "boolean") {
    throw new TypeError("allowPrivateNetworks must be a boolean")
  }
  if (options.fetch !== undefined && typeof options.fetch?.fetch !== "function") {
    throw new TypeError("fetch must implement fetch(url, init)")
  }
  if (options.resolver !== undefined && typeof options.resolver?.resolve !== "function") {
    throw new TypeError("resolver must implement resolve(hostname)")
  }
  const port = options.fetch ?? denoFetchPort
  const resolver = options.resolver ?? denoDnsResolver
  const policy: WebPolicy = {
    allowed,
    allowedMethods,
    allowPrivateNetworks,
    port,
    resolver,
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
        hosts,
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
  readonly allowed: ReadonlySet<string>
  readonly allowedMethods: ReadonlySet<string>
  readonly allowPrivateNetworks: boolean
  readonly port: WebFetchPort
  readonly resolver: WebResolver
}

/**
 * Límites vivos de una sesión.
 *
 * Es mutable a propósito: `update` los sustituye y cada llamada los lee. La allowlist, los métodos y
 * `allowPrivateNetworks` no están aquí porque son ámbito del montaje.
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
 * `approval` se lee de forma **perezosa** en cada mutación: el orden de la composición no importa y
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

  /** Abre un salto ya validado: esquema, allowlist y red privada comprobados. */
  const resolveTarget = async (raw: string, signal?: AbortSignal): Promise<URL> => {
    const url = parseUrl(raw, "web.fetch")
    if (url.username !== "" || url.password !== "") {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `URL must not carry credentials: ${redact(url.href)}`,
      )
    }
    if (!policy.allowed.has(hostKey(url.hostname, url.port))) {
      throw new HarnessError(
        HarnessErrorCode.PERMISSION_DENIED,
        `Host is not allowed: ${url.host}`,
      )
    }
    if (!policy.allowPrivateNetworks) {
      await assertPublicTarget(url, policy.resolver, signal)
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
      // El método se comprueba antes de resolver: no se resuelve un nombre para una petición que no
      // va a salir.
      assertMethod(method, policy.allowedMethods)
      let headers = { ...(parsed.headers ?? {}) }
      let body = parsed.body

      // Un plazo para la cadena entera: lo que se acota es la operación, no cada salto por separado.
      // El resolvedor de la primera comprobación también cae dentro del plazo, porque la resolución
      // es red y puede colgarse.
      const controller = new AbortController()
      let timedOut = false
      const forward = () => controller.abort(signal?.reason)
      signal?.addEventListener("abort", forward, { once: true })
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, budget)
      try {
        let current = await resolveTarget(parsed.url, controller.signal)
        for (let redirects = 0;; redirects++) {
          if (redirects === 0) {
            // La autorización se pide una vez por llamada, no por salto: la decisión cubre la cadena
            // y una redirección solo puede quedarse corta —la allowlist y la red privada se
            // revalidan en `resolveTarget` para cada salto—.
            if (MUTATING_METHODS.has(method)) {
              await authorize(approval(), sessionId, {
                method,
                url: current.href,
                headers: parsed.headers,
                body: parsed.body,
              }, signal)
            }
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
          const target = await resolveTarget(next, signal)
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
      // La allowlist, los métodos y `allowPrivateNetworks` no están en la lista: son ámbito del
      // montaje, y un intento de cambiarlos lanza en vez de fingir una actualización viva.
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
    // Se computa al leerla: un `update` de los límites no puede dejar al modelo con los anteriores.
    get description() {
      return `Fetch one URL from an allowed host (${
        web.hosts.join(", ")
      }). Only the allowed methods (${
        web.methods.join(", ")
      }) are accepted; methods that mutate need an authorized decision before the request leaves. Private networks are blocked unless the capability enables them, redirects are revalidated against the same policy and the response body is capped at ${web.limits.maxBytes} bytes.`
    },
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "Absolute http(s) URL whose host is allowed." },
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
    execute(input) {
      return web.fetch(parseFetchRequest(input, "http_fetch"))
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
 * Pide autorización para una mutación ya validada y permite solo con `allowed`.
 *
 * Falla cerrado en los tres bordes: sin capacidad `approval` montada, sin sesión en la que pedirla
 * o con un desenlace que no autoriza. La lectura nunca llega aquí.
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
    kind: "web.mutate",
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

/**
 * Comprueba que el destino no es una red privada.
 *
 * Se comprueban las dos vías: el nombre —un literal o `localhost`— y las direcciones que el
 * resolvedor publica. Un host sin direcciones se deniega en vez de dejar que `fetch` lo intente.
 */
async function assertPublicTarget(
  url: URL,
  resolver: WebResolver,
  signal: AbortSignal | undefined,
): Promise<void> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith(".localhost")) {
    throw privateNetworkError(url)
  }
  if (isPrivateAddress(hostname)) throw privateNetworkError(url)
  signal?.throwIfAborted()
  // Un resolvedor que no contesta no puede dejar el plazo sin efecto: la resolución es red y puede
  // colgarse sin respetar la señal, así que se espera a que conteste **o** a que la señal se aborte.
  const addresses = await resolveOrAbort(resolver, hostname, signal)
  if (addresses.length === 0) {
    throw new HarnessError(
      HarnessErrorCode.PERMISSION_DENIED,
      `Host does not resolve to a public address: ${url.host}`,
    )
  }
  for (const address of addresses) {
    if (isPrivateAddress(address)) throw privateNetworkError(url)
  }
}

/**
 * Espera al resolvedor, pero no más que la señal.
 *
 * `Deno.resolveDns` no acepta un `AbortSignal`, así que sin esta carrera un DNS que no contesta
 * dejaría el plazo del provider sin efecto sobre la primera comprobación de red.
 */
function resolveOrAbort(
  resolver: WebResolver,
  hostname: string,
  signal: AbortSignal | undefined,
): Promise<readonly string[]> {
  const resolving = resolver.resolve(hostname)
  if (signal === undefined) return resolving
  return new Promise<readonly string[]>((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    signal.addEventListener("abort", onAbort, { once: true })
    resolving.then(
      (addresses) => {
        signal.removeEventListener("abort", onAbort)
        resolve(addresses)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

function privateNetworkError(url: URL): HarnessError {
  return new HarnessError(
    HarnessErrorCode.PERMISSION_DENIED,
    `Host is not reachable: private or local network addresses are blocked: ${url.host}`,
  )
}

/**
 * Clasifica una dirección como privada, local o especial.
 *
 * Cualquier valor que no se reconozca como dirección también se considera no alcanzable: es una
 * lista de bloqueo, así que lo dudoso se deniega. Las formas IPv4 encubiertas no llegan aquí como
 * tales —`new URL` las normaliza antes—, pero sí llegan las IPv6 mapeadas (`::ffff:10.0.0.1`), que
 * se traducen a su IPv4 antes de clasificar.
 */
function isPrivateAddress(value: string): boolean {
  const address = value.replace(/^\[|\]$/g, "").split("%")[0].toLowerCase()
  const dotted = dottedFromMapped(address)
  if (dotted !== undefined) return privateIpv4(dotted)
  if (address.includes(":")) return privateIpv6(address)
  return privateIpv4(address)
}

/** Extrae la IPv4 a la que mapea una dirección IPv6 `::ffff:a.b.c.d`, si es esa forma. */
function dottedFromMapped(address: string): string | undefined {
  const match = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(address)
  return match?.[1]
}

/**
 * Clasifica una IPv4.
 *
 * Un valor que no es una IPv4 con puntos se considera **privado**: no es una dirección que se pueda
 * alcanzar, y este clasificador es una lista de bloqueo, así que lo dudoso se deniega.
 */
function privateIpv4(address: string): boolean {
  const parts = address.split(".")
  if (parts.length !== 4) return false
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false
    const octet = Number(part)
    if (octet > 255) return false
    octets.push(octet)
  }
  const [a, b] = octets
  if (a === 0 || a === 10 || a === 127) return true
  if (a === 100 && b >= 64 && b <= 127) return true
  if (a === 169 && b === 254) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 0) return true
  if (a === 192 && b === 168) return true
  if (a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true
  return false
}

/**
 * Extrae la IPv4 que una IPv6 lleva embebida, si es una de las dos formas que la esconden.
 *
 * Son las dos que el parser de URL puede producir a partir de una IPv4: la mapeada
 * (`::ffff:127.0.0.1`, que el parser normaliza a `::ffff:7f00:1`) y la de NAT64
 * (`64:ff9b::127.0.0.1` → `64:ff9b::7f00:1`). Sin traducirlas, una IPv4 privada entraría como
 * hexadecimal y no coincidiría con ninguna regla.
 */
function embeddedIpv4(address: string): string | undefined {
  const mapped = /^::ffff:(.+)$/.exec(address)
  const nat64 = /^64:ff9b::(.+)$/.exec(address)
  const tail = mapped?.[1] ?? nat64?.[1]
  if (tail === undefined) return undefined
  return ipv4FromTail(tail) ?? tail
}

/** Traduce la cola hexadecimal de una IPv6 embebida a IPv4 con puntos, o `undefined`. */
function ipv4FromTail(tail: string): string | undefined {
  if (!/^[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(tail)) return undefined
  const [high, low] = tail.split(":")
  const value = (parseInt(high, 16) << 16) | parseInt(low, 16)
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join(
    ".",
  )
}

/** Clasificación por rango numérico, para el bloque de 128 bits ya validado. */
const PRIVATE_IPV6_RANGES: readonly (readonly [string, number])[] = [
  ["::", 128], // no especificada
  ["::1", 128], // loopback
  ["::ffff:0:0", 96], // IPv4 mapeada, por si la cola no se pudo traducir
  ["64:ff9b::", 96], // NAT64
  ["fe80::", 10], // link-local
  ["fec0::", 10], // site-local (obsoleto, pero sigue siendo local)
  ["fc00::", 7], // unique local
  ["ff00::", 8], // multicast
  ["2001:db8::", 32], // documentación
]

/**
 * Clasifica una IPv6.
 *
 * La forma se comprueba **antes** que los rangos: la tabla empieza por `::` y sin esta puerta
 * cualquier valor con dos puntos quedaría denegado como si fuera una dirección. Lo que no tenga
 * forma de IPv6 no es privado —es un nombre de host, que la allowlist y el resolvedor ya acotan—.
 */
function privateIpv6(address: string): boolean {
  const embedded = embeddedIpv4(address)
  if (embedded !== undefined) return privateIpv4(embedded)
  const value = ipv6Value(address)
  if (value === undefined) return false
  for (const [prefix, bits] of PRIVATE_IPV6_RANGES) {
    const base = ipv6Value(prefix)
    if (base === undefined) continue
    if (inPrefix(value, base, bits)) return true
  }
  return false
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

/** `true` si `value` cae dentro del prefijo `base`/`bits`. */
function inPrefix(value: bigint, base: bigint, bits: number): boolean {
  const shift = BigInt(128 - bits)
  return (value >> shift) === (base >> shift)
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

/** Sesión del config de la composición; `undefined` si el componente se monta fuera de una sesión. */
function sessionIdOf(config: unknown): string | undefined {
  const id = (config as SessionConfig | undefined)?.id
  return typeof id === "string" && id.length > 0 ? id : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}
