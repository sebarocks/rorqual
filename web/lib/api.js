/**
 * Cliente HTTP del harness.
 *
 * Vive en el navegador y también en Deno: solo usa `fetch`, `Headers` y `AbortSignal`, así que
 * los tests y el smoke lo ejercitan sin DOM. El token es la credencial `Bearer` que el servidor
 * exige en todas las rutas salvo `/health`; el cliente nunca la pone en la URL.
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
 * @param {{ baseUrl: string, token?: string, fetchImpl?: typeof fetch }} options
 */
export function createApi(options) {
  const baseUrl = normalizeBaseUrl(options.baseUrl)
  const fetchImpl = options.fetchImpl ?? fetch
  const token = options.token ?? ""

  /**
   * @param {string} path
   * @param {{ method?: string, body?: unknown, signal?: AbortSignal }} [init]
   */
  const request = async (path, init = {}) => {
    const headers = new Headers()
    if (token) headers.set("authorization", `Bearer ${token}`)
    if (init.body !== undefined) headers.set("content-type", "application/json")
    const response = await fetchImpl(`${baseUrl}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
    })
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
    /** `GET /sessions` — lista con estado y cuarentena. */
    listSessions: () => request("/sessions"),
    /** `POST /sessions` — `{ id, createdAt }`. */
    createSession: () => request("/sessions", { method: "POST" }),
    /** `GET /sessions/:id` — `{ id, createdAt, status, messages, lastSeq }`. */
    getSession: (id) => request(`/sessions/${encodeURIComponent(id)}`),
    /** `DELETE /sessions/:id` — 204. */
    deleteSession: (id) => request(`/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
    /** `POST /sessions/:id/messages` — 202 con `{ runId }`. */
    sendMessage: (id, message) =>
      request(`/sessions/${encodeURIComponent(id)}/messages`, {
        method: "POST",
        body: { message },
      }),
    /** `POST /sessions/:id/cancel` — `{ cancelled }`. */
    cancelRun: (id) => request(`/sessions/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
    /**
     * `POST /sessions/:id/approvals/:approvalId` — reservado por la Fase 5.2.
     *
     * La capacidad llega en la Fase 6; hoy la ruta responde `501 not_implemented`. Se deja el
     * método para que el cliente no cambie de contrato cuando approval exista.
     */
    respondApproval: (id, approvalId, decision) =>
      request(
        `/sessions/${encodeURIComponent(id)}/approvals/${encodeURIComponent(approvalId)}`,
        { method: "POST", body: decision },
      ),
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
