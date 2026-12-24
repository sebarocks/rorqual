/**
 * Tests de la lógica pura del cliente web.
 *
 * El cliente del navegador reutiliza estos mismos módulos, así que la cobertura no depende de un
 * navegador headless: parser SSE, cliente HTTP, derivación del transcript y estado del run se
 * prueban en Deno. El flujo completo contra un socket cross-origin lo hace `deno task smoke:web`.
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import { ApiError, createApi } from "../ui/lib/api.js"
import { formatApprovalDetails, MAX_DETAILS_CHARS } from "../ui/lib/approval.js"
import { createConfirmation as createA2uiConfirmation } from "../a2ui/lib/confirm.js"
import { assets as a2uiAssets } from "../a2ui/mod.ts"
import { createConfirmation } from "../basic/lib/confirm.js"
import { readFrames, SseParser, streamEvents } from "../ui/lib/sse.js"
import { reduceStreaming } from "../ui/lib/streaming.js"
import { deriveTranscript, hasPendingCalls } from "../basic/lib/transcript.js"
import {
  initialRunState,
  reduceRunState,
  runStateFromStatus,
  withSequence,
} from "../ui/lib/run-state.js"

const encoder = new TextEncoder()

function responseFromText(text: string, status = 200): Response {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text))
      controller.close()
    },
  })
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } })
}

Deno.test("el parser separa id, evento y datos", () => {
  const frames = new SseParser().push('id: 4\nevent: run.message\ndata: {"x":1}\n\n')
  assertEquals(frames, [{ id: "4", event: "run.message", data: '{"x":1}' }])
})

Deno.test("el parser une varias líneas data y descarta comentarios", () => {
  const frames = new SseParser().push(": ping\n\nevent: ready\ndata: a\ndata: b\n\n")
  assertEquals(frames, [{ id: undefined, event: "ready", data: "a\nb" }])
})

Deno.test("el parser tolera cortes en mitad de un frame y CRLF", () => {
  const parser = new SseParser()
  const frames = []
  const text = 'id: 2\r\nevent: run.message\r\ndata: {"ok":true}\r\n\r\n'
  // Un carácter por vez: los cortes caen dentro del `\r\n`, de la clave y del JSON.
  for (const char of text) frames.push(...parser.push(char))
  assertEquals(frames, [{ id: "2", event: "run.message", data: '{"ok":true}' }])
})

Deno.test("el parser recuerda el último id y el retry sugerido", () => {
  const parser = new SseParser()
  const frames = parser.push("retry: 2500\nid: 9\nevent: ready\ndata: 1\n\n")
  assertEquals(parser.retry, 2500)
  assertEquals(parser.lastEventId, "9")
  // Un frame sin `id` hereda el último visto, como manda la especificación.
  assertEquals(parser.push("event: run.message\ndata: 2\n\n"), [
    { id: "9", event: "run.message", data: "2" },
  ])
  assertEquals(frames.length, 1)
})

Deno.test("readFrames entrega los frames de un cuerpo", async () => {
  const response = responseFromText(
    'event: ready\ndata: {"seq":1}\n\n: ping\n\nid: 3\nevent: run.completed\ndata: {}\n\n',
  )
  const frames = []
  for await (const frame of readFrames(response.body!)) frames.push(frame)
  assertEquals(frames.length, 2)
  assertEquals(frames[0].event, "ready")
  assertEquals(frames[1].id, "3")
})

Deno.test("streamEvents reconecta con el último id recibido", async () => {
  const calls: Array<{ url: string; headers: Headers }> = []
  const controller = new AbortController()
  const seen: string[] = []
  let attempt = 0
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), headers: new Headers(init?.headers) })
    attempt += 1
    if (attempt === 1) {
      return Promise.resolve(responseFromText("id: 7\nevent: run.message\ndata: {}\n\n"))
    }
    controller.abort()
    return Promise.reject(new DOMException("aborted", "AbortError"))
  }

  await streamEvents({
    url: "http://harness.test/sessions/a/events",
    token: "tok",
    since: 5,
    signal: controller.signal,
    fetchImpl,
    retryBaseMs: 1,
    onFrame: (frame) => seen.push(frame.event),
    onError: () => {},
  })

  assertEquals(seen, ["run.message"])
  assertEquals(calls[0].url, "http://harness.test/sessions/a/events?since=5")
  assertEquals(calls[0].headers.get("authorization"), "Bearer tok")
  assertEquals(calls[0].headers.get("last-event-id"), null)
  assertEquals(calls[1].headers.get("last-event-id"), "7")
})

Deno.test("streamEvents propaga un 401 y deja de reintentar con el abort", async () => {
  const controller = new AbortController()
  const errors: unknown[] = []
  let calls = 0
  const fetchImpl = () => {
    calls += 1
    return Promise.resolve(
      new Response(JSON.stringify({ error: { code: "unauthorized", message: "nope" } }), {
        status: 401,
      }),
    )
  }

  await streamEvents({
    url: "http://harness.test/sessions/a/events",
    signal: controller.signal,
    fetchImpl,
    retryBaseMs: 1,
    onError: (error) => {
      errors.push(error)
      if (error instanceof ApiError && error.status === 401) controller.abort()
    },
  })

  assertEquals(calls, 1)
  assert(errors[0] instanceof ApiError)
  assertEquals((errors[0] as ApiError).status, 401)
})

Deno.test("createApi manda Bearer y devuelve el JSON", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    return Promise.resolve(
      new Response('{"id":"a","createdAt":"now"}', {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    )
  }

  const api = createApi({ baseUrl: "http://harness.test/", token: "tok", fetchImpl })
  assertEquals(await api.createSession(), { id: "a", createdAt: "now" })
  assertEquals(calls[0].url, "http://harness.test/sessions")
  assertEquals(new Headers(calls[0].init?.headers).get("authorization"), "Bearer tok")
})

Deno.test("createApi manda modo y modelo en el alta y conserva el cuerpo vacío", async () => {
  const bodies: Array<string | undefined> = []
  const fetchImpl = (_input: string | URL | Request, init?: RequestInit) => {
    bodies.push(typeof init?.body === "string" ? init.body : undefined)
    return Promise.resolve(new Response('{"id":"a","createdAt":"now"}', { status: 201 }))
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  await api.createSession()
  await api.createSession({ mode: "workspace-write" })
  await api.createSession({ mode: "read-only", model: { provider: "p", model: "m" } })
  assertEquals(bodies[0], undefined)
  assertEquals(JSON.parse(bodies[1] as string), { mode: "workspace-write" })
  assertEquals(JSON.parse(bodies[2] as string), {
    mode: "read-only",
    model: { provider: "p", model: "m" },
  })
})

Deno.test("createApi pide modos y catálogo de modelos por sus rutas", async () => {
  const urls: string[] = []
  const fetchImpl = (input: string | URL | Request) => {
    urls.push(String(input))
    return Promise.resolve(new Response("{}", { status: 200 }))
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  await api.executionModes()
  await api.listModels()
  assertEquals(urls, ["http://harness.test/execution-modes", "http://harness.test/models"])
})

Deno.test("createApi mapea el sobre de error a ApiError", async () => {
  const fetchImpl = () =>
    Promise.resolve(
      new Response('{"error":{"code":"conflict","message":"Session is running: a"}}', {
        status: 409,
      }),
    )
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const error = await assertRejects(() => api.sendMessage("a", "hola"), ApiError)
  assertEquals(error.code, "conflict")
  assertEquals(error.status, 409)
  assertEquals(error.message, "Session is running: a")
})

Deno.test("deleteSession reintenta el conflicto del lease y luego borra", async () => {
  let calls = 0
  const fetchImpl = () => {
    calls += 1
    if (calls < 3) {
      return Promise.resolve(
        new Response(
          '{"error":{"code":"conflict","message":"Cannot delete a session with active readers"}}',
          { status: 409 },
        ),
      )
    }
    return Promise.resolve(new Response(null, { status: 204 }))
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const sleeps: number[] = []
  await api.deleteSession("a", {
    attempts: 5,
    delayMs: 10,
    sleep: (ms) => {
      sleeps.push(ms)
      return Promise.resolve()
    },
  })
  assertEquals(calls, 3)
  assertEquals(sleeps, [10, 10])
})

Deno.test("deleteSession no reintenta un error que no es conflicto", async () => {
  let calls = 0
  const fetchImpl = () => {
    calls += 1
    return Promise.resolve(
      new Response('{"error":{"code":"not_found","message":"Unknown session"}}', { status: 404 }),
    )
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const error = await assertRejects(
    () => api.deleteSession("a", { sleep: () => Promise.resolve() }),
    ApiError,
  )
  assertEquals(error.code, "not_found")
  assertEquals(calls, 1)
})

Deno.test("deleteSession agota los reintentos y propaga el conflicto", async () => {
  let calls = 0
  const fetchImpl = () => {
    calls += 1
    return Promise.resolve(
      new Response('{"error":{"code":"conflict","message":"busy"}}', { status: 409 }),
    )
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const error = await assertRejects(
    () => api.deleteSession("a", { attempts: 2, sleep: () => Promise.resolve() }),
    ApiError,
  )
  assertEquals(error.code, "conflict")
  // Intento inicial más los dos reintentos pedidos.
  assertEquals(calls, 3)
})

Deno.test("respondApproval manda la decisión a la ruta de la solicitud", async () => {
  let url = ""
  let body: unknown
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    url = String(input)
    body = init?.body
    return Promise.resolve(
      new Response('{"resolved":true,"approvalId":"b1","outcome":"allowed"}'),
    )
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const result = await api.respondApproval("a", "b1", { outcome: "allowed" })
  assertEquals(result, { resolved: true, approvalId: "b1", outcome: "allowed" })
  assertEquals(url, "http://harness.test/sessions/a/approvals/b1")
  assertEquals(body, '{"outcome":"allowed"}')
})

Deno.test("respondApproval propaga el 404 de una solicitud desconocida", async () => {
  const fetchImpl = () =>
    Promise.resolve(
      new Response('{"error":{"code":"not_found","message":"Unknown approval: b1"}}', {
        status: 404,
      }),
    )
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const error = await assertRejects(
    () => api.respondApproval("a", "b1", { outcome: "denied" }),
    ApiError,
  )
  assertEquals(error.code, "not_found")
  assertEquals(error.status, 404)
})

Deno.test("deriveTranscript empareja llamadas y resultados", () => {
  const items = deriveTranscript([
    { role: "user", content: "¿Cuánto es 1 + 1?" },
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "calculate", input: { expression: "1 + 1" } }],
    },
    { role: "tool", toolCallId: "c1", name: "calculate", content: "2" },
  ])

  assertEquals(items.length, 2)
  assertEquals(items[0].kind, "user")
  const assistant = items[1]
  assert(assistant.kind === "assistant")
  assertEquals(assistant.toolCalls.length, 1)
  assertEquals(assistant.toolCalls[0].state, "done")
  assertEquals(assistant.toolCalls[0].result, "2")
  assertEquals(hasPendingCalls(items), false)
})

Deno.test("deriveTranscript prefiere el resultado completo del metadato de UI (D257)", () => {
  const projection = JSON.stringify({ path: "a.ts", operation: "update", bytes: 3 })
  const full = { path: "a.ts", operation: "update", bytes: 3, before: "a\n", after: "b\n" }
  const items = deriveTranscript([
    { role: "assistant", content: "", toolCalls: [{ id: "c1", name: "write_file", input: {} }] },
    { role: "tool", toolCallId: "c1", name: "write_file", content: projection, toolResult: full },
    { role: "assistant", content: "", toolCalls: [{ id: "c2", name: "write_file", input: {} }] },
    { role: "tool", toolCallId: "c2", name: "write_file", content: "sobre viejo" },
  ])
  const first = items[0]
  assert(first.kind === "assistant")
  assertEquals(first.toolCalls[0].result, JSON.stringify(full))
  // Sin `toolResult` —sesión vieja— se conserva el contenido de siempre.
  const second = items[1]
  assert(second.kind === "assistant")
  assertEquals(second.toolCalls[0].result, "sobre viejo")
})

Deno.test("deriveTranscript ignora el prompt y los contextos durables", () => {
  const items = deriveTranscript([
    { role: "system", content: "", sections: { identity: "Base." } },
    { role: "user", content: "<environment>…</environment>", source: "environment" },
    { role: "user", content: "hola" },
    { role: "assistant", content: "hey" },
  ])
  assertEquals(items, [
    { kind: "user", content: "hola" },
    { kind: "assistant", content: "hey", toolCalls: [] },
  ])
})

Deno.test("deriveTranscript deja pendientes las llamadas sin resultado", () => {
  const items = deriveTranscript([
    {
      role: "assistant",
      content: "",
      toolCalls: [{ id: "c1", name: "calculate", input: {} }],
    },
  ])
  assert(items[0].kind === "assistant")
  assertEquals(items[0].toolCalls[0].state, "pending")
  assertEquals(hasPendingCalls(items), true)
})

Deno.test("deriveTranscript conserva un resultado huérfano", () => {
  const items = deriveTranscript([{ role: "tool", name: "calculate", content: "2" }])
  assertEquals(items, [{ kind: "tool", name: "calculate", content: "2" }])
})

Deno.test("reduceRunState sigue el ciclo del run", () => {
  let state = initialRunState()
  assertEquals(state.status, "idle")

  state = reduceRunState(state, { type: "run.started", runId: "r1" })
  assertEquals(state.status, "running")
  assertEquals(state.runId, "r1")

  state = reduceRunState(state, { type: "run.message", runId: "r1" })
  assertEquals(state.status, "running")

  state = reduceRunState(state, { type: "run.failed", runId: "r1", error: "boom" })
  assertEquals(state.status, "idle")
  assertEquals(state.runId, undefined)
  assertEquals(state.lastError, "boom")
})

Deno.test("withSequence no retrocede", () => {
  const state = withSequence(initialRunState(), 5)
  assertEquals(state.lastSeq, 5)
  assertEquals(withSequence(state, 3).lastSeq, 5)
  assertEquals(withSequence(state, 8).lastSeq, 8)
})

Deno.test("runStateFromStatus siembra el run desde el detalle de la sesión", () => {
  // Sin `run.*` vistos, el detalle es lo único que sabe si la sesión sigue corriendo (F3).
  const running = runStateFromStatus("running")
  assertEquals(running.status, "running")
  assertEquals(running.lastSeq, 0)
  assertEquals(runStateFromStatus("idle").status, "idle")
  assertEquals(runStateFromStatus(undefined).status, "idle")
  assertEquals(initialRunState(), runStateFromStatus(undefined))
  // El terminal del run la cierra aunque el cliente no conociera el `runId`.
  assertEquals(reduceRunState(running, { type: "run.completed", runId: "r1" }).status, "idle")
})

Deno.test("createConfirmation confirma solo con el segundo clic dentro de la ventana", () => {
  const now = 1000
  const conf = createConfirmation({
    windowMs: 3000,
    now: () => now,
    schedule: () => 1,
    cancel: () => {},
  })
  assertEquals(conf.isArmed("a"), false)
  assertEquals(conf.click("a"), false) // primer clic: arma
  assertEquals(conf.isArmed("a"), true)
  assertEquals(conf.click("a"), true) // segundo clic dentro de la ventana: confirma
  assertEquals(conf.isArmed("a"), false)
})

Deno.test("createConfirmation vence, avisa y hay que volver a armarla", () => {
  let now = 0
  let fire: (() => void) | undefined
  const expired: string[] = []
  const conf = createConfirmation({
    windowMs: 1000,
    now: () => now,
    schedule: (fn) => {
      fire = fn
      return 1
    },
    cancel: () => {
      fire = undefined
    },
    onExpire: (id) => expired.push(id),
  })
  conf.click("a")
  now = 1001
  fire?.()
  assertEquals(expired, ["a"])
  assertEquals(conf.isArmed("a"), false)
  // Un clic después del vencimiento vuelve a armar la confirmación, no borra.
  assertEquals(conf.click("a"), false)
})

Deno.test("createConfirmation sobrevive al re-render y clear lo descarta", () => {
  // El defecto F4: el estado vivía en el nodo, que `renderSessions` reemplazaba. Aquí el estado
  // es del modelo, así que el re-render lo consulta y el segundo clic confirma igual.
  const conf = createConfirmation({ windowMs: 1000, schedule: () => 1, cancel: () => {} })
  conf.click("a")
  assertEquals(conf.isArmed("a"), true) // renderSessions pintaría "¿Seguro?"
  conf.clear("a") // por ejemplo, al borrar o reconectar
  assertEquals(conf.isArmed("a"), false)
  assertEquals(conf.click("a"), false)
})

Deno.test("createApi aplica un plazo a las peticiones", async () => {
  const fetchImpl = (_input: string | URL | Request, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
  const api = createApi({ baseUrl: "http://harness.test", fetchImpl, timeoutMs: 5 })
  const error = await assertRejects(() => api.listSessions(), DOMException)
  assertEquals(error.name, "TimeoutError")
})

Deno.test("formatApprovalDetails serializa el detalle de la solicitud", () => {
  assertEquals(
    formatApprovalDetails({ command: "ls", cwd: "/tmp" }),
    '{"command":"ls","cwd":"/tmp"}',
  )
  // Una cadena se muestra tal cual: el detalle puede ser texto, no solo un objeto.
  assertEquals(formatApprovalDetails("ls -la"), "ls -la")
  // Sin detalle no hay bloque que pintar.
  assertEquals(formatApprovalDetails(undefined), "")
  assertEquals(formatApprovalDetails(null), "")
})

Deno.test("formatApprovalDetails acota el detalle y avisa del recorte", () => {
  const long = "x".repeat(MAX_DETAILS_CHARS + 25)
  const formatted = formatApprovalDetails(long)
  assertEquals(formatted.length > MAX_DETAILS_CHARS, true)
  assertEquals(formatted.endsWith("(25 caracteres más)"), true)
  // El tope es del llamador: el panel decide cuánto quiere pintar.
  assertEquals(
    formatApprovalDetails(long, 10),
    `${"x".repeat(10)}… (${long.length - 10} caracteres más)`,
  )
})

Deno.test("formatApprovalDetails no finge un JSON que no puede representar", () => {
  const circular: Record<string, unknown> = { a: 1 }
  circular.self = circular
  assertEquals(formatApprovalDetails(circular), "[detalle no representable en JSON]")
})

Deno.test("reduceStreaming acumula deltas y los vacía con el mensaje cerrado", () => {
  let text = ""
  text = reduceStreaming(text, { type: "run.started" })
  assertEquals(text, "")
  text = reduceStreaming(text, { type: "run.delta", text: "Ho" })
  text = reduceStreaming(text, { type: "run.delta", text: "la" })
  assertEquals(text, "Hola")
  // El assistant cerrado es el canal canónico: el buffer se vacía y el historial no se duplica.
  text = reduceStreaming(text, { type: "run.message", message: { role: "assistant" } })
  assertEquals(text, "")
})

Deno.test("reduceStreaming ignora mensajes que no cierran el texto y un delta vacío", () => {
  let text = "Hola"
  text = reduceStreaming(text, { type: "run.message", message: { role: "user" } })
  text = reduceStreaming(text, { type: "run.message", message: { role: "tool" } })
  text = reduceStreaming(text, { type: "run.delta", text: "" })
  assertEquals(text, "Hola")
  // Cualquier desenlace limpia el resto: un run cancelado no deja texto colgado.
  for (const type of ["run.completed", "run.failed", "run.cancelled"] as const) {
    assertEquals(reduceStreaming("resto", { type }), "")
  }
  assertEquals(reduceStreaming("resto", {}), "resto")
})

Deno.test("createApi manda credentials include y canjea ante un 401", async () => {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetchImpl = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    if (String(input).endsWith("/auth/exchange")) {
      return Promise.resolve(new Response('{"ok":true}', { status: 200 }))
    }
    if (calls.filter((call) => call.url.endsWith("/sessions")).length === 1) {
      return Promise.resolve(
        new Response('{"error":{"code":"unauthorized","message":"Missing"}}', { status: 401 }),
      )
    }
    return Promise.resolve(new Response('{"groups":[],"quarantined":[]}', { status: 200 }))
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  assertEquals(await api.listSessions(), { groups: [], quarantined: [] })
  assertEquals(calls[0].init?.credentials, "include")
  assertEquals(calls.some((call) => call.url.endsWith("/auth/exchange")), true)
  assertEquals(calls.at(-1)?.init?.credentials, "include")
})

Deno.test("createApi conserva el 401 si el canje no existe", async () => {
  const fetchImpl = (input: string | URL | Request) => {
    if (String(input).endsWith("/auth/exchange")) {
      return Promise.resolve(
        new Response('{"error":{"code":"not_found","message":"No route"}}', { status: 404 }),
      )
    }
    return Promise.resolve(
      new Response('{"error":{"code":"unauthorized","message":"Missing"}}', { status: 401 }),
    )
  }
  const api = createApi({ baseUrl: "http://harness.test", token: "tok", fetchImpl })
  const error = await assertRejects(() => api.listSessions(), ApiError)
  assertEquals(error.status, 401)
})

Deno.test("web-a2ui: confirmación en dos pasos y cableado de borrado en la barra lateral", () => {
  let now = 1000
  const expired: string[] = []
  let callback: (() => void) | undefined
  const confirm = createA2uiConfirmation({
    windowMs: 3000,
    now: () => now,
    schedule: (fn) => {
      callback = fn
      return 1
    },
    cancel: () => {
      callback = undefined
    },
    onExpire: (id) => expired.push(id),
  })
  assertEquals(confirm.click("s1"), false)
  assertEquals(confirm.isArmed("s1"), true)
  assertEquals(confirm.click("s1"), true)
  assertEquals(confirm.isArmed("s1"), false)

  assertEquals(confirm.click("s2"), false)
  now += 3000
  callback?.()
  assertEquals(confirm.isArmed("s2"), false)
  assertEquals(expired, ["s2"])

  assertEquals(a2uiAssets.some((entry) => entry.route === "/a2ui/lib/confirm.js"), true)
  const app = a2uiAssets.find((entry) => entry.file === "app.js")?.body ?? ""
  const css = a2uiAssets.find((entry) => entry.file === "styles.css")?.body ?? ""
  assertEquals(app.includes("deleteSession"), true)
  assertEquals(app.includes("session-delete"), true)
  assertEquals(css.includes(".session-delete--armed"), true)
})
