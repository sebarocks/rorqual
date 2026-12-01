/**
 * Cliente HTTP del harness.
 *
 * Vive en el navegador y también en Deno: solo usa `fetch`, `Headers` y `AbortSignal`, así que
 * los tests y el smoke lo ejercitan sin DOM. El token es la credencial `Bearer` que el servidor
 * exige en todas las rutas salvo `/health`; el cliente nunca la pone en la URL.
 *
 * Frente a la composición `web` (identidad por cookie), el token se canjea por cookie en
 * `POST /auth/exchange`: todas las peticiones llevan `credentials: "include"` y ante un 401
 * el cliente canjea una vez y reintenta. Frente a `serve` (bearer) el canje no existe y el
 * 401 original se conserva.
 */

/** Error de la API con el código estable del sobre `{ error: { code, message } }`. */
export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ code?: string, status?: number }} [options]
   */
  constructor(message, options = {}) {
    super(message)
    this.name = "ApiError"
    this.code = options.code ?? "internal"
    this.status = options.status ?? 0
  }
}

/**
 * Crea un cliente contra una base concreta.
 *
 * @param {{
 *   baseUrl: string,
 *   token?: string,
 *   fetchImpl?: typeof fetch,
 *   timeoutMs?: number | false,
 * }} options
 */
export function createApi(options) {
  const baseUrl = normalizeBaseUrl(options.baseUrl)
  const fetchImpl = options.fetchImpl ?? fetch
  const token = options.token ?? ""
  const timeoutMs = options.timeoutMs ?? 30_000

  /**
   * @param {string} path
   * @param {{ method?: string, body?: unknown, signal?: AbortSignal }} [init]
   */
  const exchange = async (exchangeToken) => {
    const response = await fetchImpl(`${baseUrl}/auth/exchange`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: exchangeToken }),
    })
    await response.body?.cancel()
    return response.ok
  }

  const request = async (path, init = {}, retried = false) => {
    const headers = new Headers()
    if (token) headers.set("authorization", `Bearer ${token}`)
    if (init.body !== undefined) headers.set("content-type", "application/json")
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      credentials: "include",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: requestSignal(init.signal, timeoutMs),
    })
    if (response.status === 401 && token && !retried) {
      if (await exchange(token)) return request(path, init, true)
    }
    if (response.status === 204) {
      await response.body?.cancel()
      return undefined
    }
    const payload = parseJson(await response.text())
    if (!response.ok) {
      const error = isRecord(payload) && isRecord(payload.error) ? payload.error : undefined
      throw new ApiError(
        typeof error?.message === "string" ? error.message : `HTTP ${response.status}`,
        {
          code: typeof error?.code === "string" ? error.code : "internal",
          status: response.status,
        },
      )
    }
    return payload
  }

  return {
    baseUrl,
    /** Canjea el token por la cookie de sesión (`POST /auth/exchange`). */
    exchange: () => exchange(token),
    /**
     * `GET /sessions` — `{ groups, quarantined }`.
     *
     * `groups` es la vista agrupada por workspace (M6): `workspace: null` es «sin agrupar». Las
     * sesiones siguen planas en el almacenamiento; el grupo es una proyección de la cabecera.
     */
    listSessions: () => request("/sessions"),
    /**
     * `POST /sessions` — `{ id, createdAt, workspace?, containment }`.
     *
     * `options.mode` y `options.model` se fijan al crear y no se pueden cambiar después: la
     * cabecera de la sesión los conserva. Sin cuerpo, el servidor aplica sus defaults.
     *
     * @param {{ mode?: string, model?: { provider: string, model: string } }} [options]
     */
    createSession: (options = {}) => {
      const body = {
        ...(options.mode === undefined ? {} : { mode: options.mode }),
        ...(options.model === undefined ? {} : { model: options.model }),
      }
      return request("/sessions", {
        method: "POST",
        ...(Object.keys(body).length === 0 ? {} : { body }),
      })
    },
    /**
     * `GET /execution-modes` — `{ default, modes: [{ mode, available, enforcement?, backend? }] }`.
     *
     * Los modos que este despliegue puede aplicar. Un modo con `available: false` no se ofrece:
     * el alta fallaría cerrada.
     */
    executionModes: () => request("/execution-modes"),
    /**
     * `GET /models` — `{ default?, providers: [{ route, dialect, source, models }] }`.
     *
     * Catálogo navegable, sin red: lo que las rutas registradas declaran. Un proveedor sin
     * catálogo aparece con `models: []` y no se ofrece en el selector.
     */
    listModels: () => request("/models"),
    // Contrato provisional de administración. Solo este adaptador conoce las rutas HTTP.
    providers: {
      list: () => request("/providers"),
      detect: () => request("/providers/detect"),
      create: (route, options = {}) =>
        request("/providers", { method: "POST", body: { route, ...options } }),
      update: (id, patch, options = {}) =>
        request(`/providers/${encodeURIComponent(id)}`, {
          method: "PATCH",
          body: { patch, ...options },
        }),
      remove: (id) => request(`/providers/${encodeURIComponent(id)}`, { method: "DELETE" }),
      connect: (id) => request(`/providers/${encodeURIComponent(id)}/connect`, { method: "POST" }),
      setDefault: (value) =>
        request("/providers/default", { method: "PUT", body: { default: value } }),
      credential: (id, secret) =>
        request(`/providers/${encodeURIComponent(id)}/credential`, {
          method: "PUT",
          body: { secret },
        }),
      start: () => request("/onboarding/start", { method: "POST" }),
      complete: () => request("/onboarding/complete", { method: "POST" }),
    },
    /**
     * `GET /sessions/:id` — la vista de sesión (M6): `{ id, createdAt, workspace?, mode, status,
     * messages, lastSeq, approvals, approvalScopes, containment? }`.
     */
    getSession: (id) => request(`/sessions/${encodeURIComponent(id)}`),
    /**
     * `DELETE /sessions/:id` — 204.
     *
     * Un stream SSE abierto retiene un lease de lectura del servidor, así que el `DELETE` responde
     * `409` hasta que la conexión se cierra. El cliente corta el stream antes de borrar, pero la
     * liberación del lease llega de forma asíncrona: se reintenta solo ese conflicto, un número
     * acotado de veces, en vez de perder el borrado por una carrera de milisegundos.
     *
     * @param {string} id
     * @param {{ attempts?: number, delayMs?: number, sleep?: (ms: number) => Promise<void> }} [options]
     */
    deleteSession: async (id, options = {}) => {
      const attempts = options.attempts ?? 5
      const delayMs = options.delayMs ?? 40
      const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
      for (let attempt = 0;; attempt++) {
        try {
          return await request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" })
        } catch (error) {
          const conflict = error instanceof ApiError && error.code === "conflict"
          if (!conflict || attempt >= attempts) throw error
          await sleep(delayMs)
        }
      }
    },
    /** `POST /sessions/:id/messages` — 202 con `{ runId }`. */
    sendMessage: (id, message) =>
      request(`/sessions/${encodeURIComponent(id)}/messages`, {
        method: "POST",
        body: { message },
      }),
    /** `POST /sessions/:id/cancel` — `{ cancelled }`. */
    cancelRun: (id) => request(`/sessions/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
    /**
     * `POST /a2ui/sessions/:id/actions` — acción de una superficie (corte 4 de A2UI).
     *
     * La sirve la composición `web-a2ui`, no el arnés: el cuerpo es el mensaje `action` de A2UI tal
     * cual lo emite el renderer. Responde `202` con `{ runId, via }` —y `callId` si resolvió a una
     * tool—. Vive aquí para compartir credencial, manejo de error y el sobre `{ error }`.
     */
    sendAction: (id, action) =>
      request(`/a2ui/sessions/${encodeURIComponent(id)}/actions`, { method: "POST", body: action }),
    /**
     * `POST /sessions/:id/approvals/:approvalId` — resuelve una solicitud pendiente.
     *
     * El cuerpo es la decisión (`{ outcome: "allowed" | "denied" | "cancelled", reason?, scope? }`).
     * `scope: "workspace"` exige almacén de reglas y una huella del input; un id desconocido o ya
     * resuelto responde `404`: cada solicitud es de un solo uso.
     */
    respondApproval: (id, approvalId, decision) =>
      request(
        `/sessions/${encodeURIComponent(id)}/approvals/${encodeURIComponent(approvalId)}`,
        { method: "POST", body: decision },
      ),
    /** `GET /approval-rules` — `{ rules }` del workspace; `404` si no hay almacén. */
    listRules: () => request("/approval-rules"),
    /** `DELETE /approval-rules/:ruleId` — `{ revoked, ruleId }`; `404` si ya no existe. */
    revokeRule: (ruleId) =>
      request(`/approval-rules/${encodeURIComponent(ruleId)}`, { method: "DELETE" }),
    /** URL absoluta del stream SSE de una sesión. */
    eventsUrl: (id) => `${baseUrl}/sessions/${encodeURIComponent(id)}/events`,
  }
}

function normalizeBaseUrl(value) {
  const trimmed = String(value ?? "").trim().replace(/\/+$/, "")
  if (!trimmed) throw new Error("baseUrl is required")
  return trimmed
}

function parseJson(text) {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null
}

/**
 * Señal de una petición: la de quien llama, un plazo, o ambas.
 *
 * Las peticiones JSON son cortas, así que sin plazo una API colgada dejaba la UI esperando; el
 * stream SSE no pasa por aquí y conserva su propia reconexión. Un navegador sin `AbortSignal.any`
 * conserva la señal de quien llama y pierde solo el plazo.
 *
 * @param {AbortSignal | undefined} signal
 * @param {number | false} timeoutMs
 * @returns {AbortSignal | undefined}
 */
function requestSignal(signal, timeoutMs) {
  if (timeoutMs === false || timeoutMs <= 0) return signal
  if (typeof AbortSignal.timeout !== "function") return signal
  const timeout = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeout
  if (typeof AbortSignal.any !== "function") return signal
  return AbortSignal.any([signal, timeout])
}
