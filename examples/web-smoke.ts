/**
 * Smoke opt-in del cliente web contra un socket real.
 *
 *   deno task smoke:web
 *
 * Levanta el harness en `127.0.0.1` con un puerto libre, un LLM de mentira y un filesystem en
 * memoria, y ejercita las **mismas** `web/basic/lib/*.js` que usa el navegador: alta de sesión, run,
 * stream SSE reanudado desde `lastSeq`, transcript derivado, ciclo de approval —el stream anuncia la
 * solicitud y el cliente la contesta con `respondApproval`— y borrado.
 *
 * La composición es de bearer y CORS porque Deno no tiene tarro de cookies: el flujo de lanzamiento
 * y cookie del modo `web-basic` se prueba en `launcher/tests/modes.test.ts`, con el servidor falso. Lo que
 * sí comprueba este smoke es el cliente: que todos los assets del catálogo se sirvan y que cada
 * import relativo de cualquier módulo servido responda 200 (el fallo que dejó la página en blanco).
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  approvalComponent,
  approvalRoutesComponent,
  approvalRulesRoutesComponent,
  bearerIdentityComponent,
  calculateTool,
  carrierComponent,
  corsComponent,
  eventsComponent,
  healthComponent,
  jsonWireComponent,
  limitsComponent,
  type LlmResponse,
  modelsProvider,
  observeComponent,
  ownerAccessComponent,
  runManagerComponent,
  type SessionFileSystem,
  sessionRoutesComponent,
  sessionStoreComponent,
  sseComponent,
  staticModels,
  type ToolDefinition,
  toolsProvider,
  trustComponent,
} from "@rorqual/harness"
import { denoServe } from "@rorqual/platform-deno"
import { ApiError, createApi } from "../web/basic/lib/api.js"
import { streamEvents } from "../web/basic/lib/sse.js"
import { deriveTranscript } from "../web/basic/lib/transcript.js"
import { createAssetHandler } from "../hosts/deno/src/assets.ts"
import { webAddons } from "../tools/platform-contract/web.ts"

const TOKEN = "smoke-token"
const WEB_ORIGIN = "http://127.0.0.1:8788"

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:web failed: ${label}`)
  checks.push(label)
}

/**
 * Ruta pública de un import de módulo. Un relativo se resuelve contra el módulo que lo hace; un
 * absoluto (`/a2ui/…`) ya es una ruta pública y se normaliza tal cual. Un bare specifier no lo
 * sirve ningún host, así que devuelve `undefined` y no se comprueba.
 */
function resolveModuleRoute(from: string, specifier: string): string | undefined {
  const absolute = specifier.startsWith("/")
  if (!absolute && !specifier.startsWith(".")) return undefined
  const segments = absolute
    ? []
    : from.slice(0, from.lastIndexOf("/") + 1).split("/").filter((part) => part !== "")
  for (const part of specifier.split("/")) {
    if (part === "" || part === ".") continue
    if (part === "..") segments.pop()
    else segments.push(part)
  }
  return `/${segments.join("/")}`
}

function memoryFileSystem(): SessionFileSystem {
  const files = new Map<string, string>()
  return {
    ensureDirectory: () => Promise.resolve(),
    listFiles: (path) =>
      Promise.resolve(
        [...files.keys()]
          .filter((file) => file.startsWith(`${path}/`))
          .map((file) => file.slice(path.length + 1)),
      ),
    listDirectories: () => Promise.resolve([]),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    appendTextFile: (path, content) => {
      files.set(path, (files.get(path) ?? "") + content)
      return Promise.resolve()
    },
    rename: (from, to) => {
      const content = files.get(from)
      if (content === undefined) return Promise.resolve(false)
      files.delete(from)
      files.set(to, content)
      return Promise.resolve(true)
    },
    remove: (path) => {
      files.delete(path)
      return Promise.resolve()
    },
  }
}

// El handler de assets es puro: se comprueba antes de tocar la red. En el repositorio los addons
// se importan directamente; un `bin` publicado los descubre y compone la misma tabla (D312).
const addons = webAddons()
const catalog = addons.flatMap((addon) => addon.assets)
const assets = createAssetHandler(addons)
if (assets === undefined) throw new Error("smoke:web needs the web addons")
const shell = await assets(new Request(`${WEB_ORIGIN}/`))
const html = await shell.text()
const appJs = await (await assets(new Request(`${WEB_ORIGIN}/app.js`))).text()
check(
  "GET / sirve el shell en HTML",
  shell.headers.get("content-type") === "text/html; charset=utf-8",
)
check(
  "el shell carga app.js y styles.css",
  html.includes("./app.js") && html.includes("./styles.css"),
)
check("app.js resuelve las solicitudes de approval por la API", appJs.includes("respondApproval"))
check(
  "app.js pinta el detalle de la solicitud con la lógica pura",
  appJs.includes("formatApprovalDetails") && appJs.includes("approval-details"),
)
check(
  "el cliente es de mismo origen: sin formulario de conexión ni token en la página",
  !html.includes("connect-form") && !html.includes("base-url") &&
    !appJs.includes("sessionStorage."),
)
// Un renombrado de id en el shell rompería la página en silencio: el smoke lo convierte en fallo.
const selectors = [...appJs.matchAll(/querySelector\("#([^"]+)"\)/g)].map((match) => match[1])
check(
  "cada selector de app.js existe en el shell",
  selectors.length > 0 && selectors.every((id) => html.includes(`id="${id}"`)),
)
const routeStatuses = await Promise.all(
  catalog.map(async (entry) => ({
    route: entry.route,
    status: (await assets(new Request(`${WEB_ORIGIN}${entry.route}`))).status,
  })),
)
check(
  "todas las rutas del catálogo responden 200",
  routeStatuses.every((entry) => entry.status === 200),
)
// El fallo que dejó la página en blanco: un módulo importa otro que ningún host sirve. Se recorren
// todos los JS del catálogo —app.js, sus módulos y el vendor— y cada import relativo se resuelve
// contra el catálogo y contra el servidor, no contra una lista copiada a mano.
const jsRoutes = catalog
  .filter((entry) => entry.contentType.startsWith("text/javascript"))
  .map((entry) => entry.route)
const moduleImports: Array<{ from: string; path: string }> = []
for (const route of jsRoutes) {
  const body = route === "/app.js"
    ? appJs
    : await (await assets(new Request(`${WEB_ORIGIN}${route}`))).text()
  for (const match of body.matchAll(/from\s+"([^"]+)"/g)) {
    const path = resolveModuleRoute(route, match[1])
    if (path !== undefined) moduleImports.push({ from: route, path })
  }
}
check("app.js importa al menos un módulo", moduleImports.some((entry) => entry.from === "/app.js"))
const importStatuses = await Promise.all(
  moduleImports.map(async (entry) => ({
    ...entry,
    status: (await assets(new Request(`${WEB_ORIGIN}${entry.path}`))).status,
  })),
)
check(
  "cada import relativo de un módulo servido está en el catálogo y responde 200",
  importStatuses.length > 0 &&
    importStatuses.every((entry) =>
      entry.status === 200 && catalog.some((asset) => asset.route === entry.path)
    ),
)
const missing = await assets(new Request(`${WEB_ORIGIN}/no-existe.js`))
check(
  "un asset inexistente responde 404 con CSP de mismo origen y nosniff",
  missing.status === 404 &&
    missing.headers.get("x-content-type-options") === "nosniff" &&
    (missing.headers.get("content-security-policy") ?? "").includes("connect-src 'self'") &&
    !(missing.headers.get("content-security-policy") ?? "").includes("*"),
)

/** Tool que exige autorización, para el ciclo de approval del cliente web. */
const runCommand: ToolDefinition = {
  name: "run_command",
  description: "Smoke-only guarded tool",
  approval: () => ({ kind: "shell", summary: "Run the smoke command" }),
  execute: () => "ran",
}

const MODEL = { provider: "smoke", model: "smoke" } as const

const ctx = Context.create()
await ctx.use(eventsComponent()).await()
/** Respuesta determinista del stub; la comparten `complete` y `stream`. */
function respond(messages: ReadonlyArray<{ role: string; content: string }>): LlmResponse {
  const input = messages.filter((message) => message.role === "user").at(-1)?.content
  const alreadyRan = messages.some((message) => message.role === "tool")
  if (input === "guarded" && !alreadyRan) {
    return { content: "", toolCalls: [{ id: "call-1", name: "run_command", input: {} }] }
  }
  return { content: "smoke answer" }
}

await ctx.use(modelsProvider(staticModels([{
  ref: MODEL,
  llm: {
    complete({ messages }) {
      return Promise.resolve(respond(messages))
    },
    // El stub también transmite: el smoke ejercita los deltas de punta a punta (M1).
    async *stream({ messages }) {
      const response = respond(messages)
      if (response.content) {
        yield { type: "content", text: "smoke " } as const
        yield { type: "content", text: "answer" } as const
      }
      yield { type: "done", response } as const
    },
  },
}], { default: MODEL }))).await()
await ctx.use(toolsProvider([calculateTool()])).await()
ctx.tools.register(runCommand)
await ctx.use(sessionStoreComponent({
  directory: "smoke",
  workspace: Deno.cwd(),
  fileSystem: memoryFileSystem(),
  model: MODEL,
  composition: [approvalComponent(), agentComponent()],
})).await()
await ctx.use(runManagerComponent()).await()
await ctx.use(jsonWireComponent()).await()
await ctx.use(trustComponent({ trustedHosts: [new URL(WEB_ORIGIN).host] })).await()
await ctx.use(corsComponent({ origins: [WEB_ORIGIN] })).await()
await ctx.use(bearerIdentityComponent({ token: TOKEN })).await()
await ctx.use(ownerAccessComponent()).await()
await ctx.use(limitsComponent()).await()
await ctx.use(observeComponent()).await()
await ctx.use(carrierComponent({
  serve: denoServe,
  port: 0,
  pipeline: ["trust", "cors", "identity", "access", "limits", "observe"],
})).await()
await ctx.use(healthComponent()).await()
await ctx.use(sessionRoutesComponent()).await()
await ctx.use(approvalRoutesComponent()).await()
await ctx.use(approvalRulesRoutesComponent()).await()
await ctx.use(sseComponent({ heartbeatMs: false })).await()

let address = ctx.http.facts
for (let attempt = 0; address.port === 0 && attempt < 100; attempt++) {
  await new Promise((resolve) => setTimeout(resolve, 10))
  address = ctx.http.facts
}
check("el harness escucha en 127.0.0.1", address.host === "127.0.0.1" && address.port > 0)
const base = `http://127.0.0.1:${address!.port}`

try {
  const preflight = await fetch(`${base}/sessions`, {
    method: "OPTIONS",
    headers: {
      origin: WEB_ORIGIN,
      "access-control-request-method": "POST",
      "access-control-request-headers": "authorization, content-type, last-event-id",
    },
  })
  check(
    "el preflight del origen autorizado responde 204",
    preflight.status === 204 && preflight.headers.get("access-control-allow-origin") === WEB_ORIGIN,
  )
  const allowHeaders = (preflight.headers.get("access-control-allow-headers") ?? "").toLowerCase()
  check("el preflight anuncia la cabecera authorization", allowHeaders.includes("authorization"))
  check("el preflight permite last-event-id", allowHeaders.includes("last-event-id"))
  await preflight.body?.cancel()

  const unauthorized = await fetch(`${base}/sessions`, { headers: { origin: "http://evil.test" } })
  check("un origen ajeno sin credencial responde 403 por el fence", unauthorized.status === 403)
  check(
    "un origen no autorizado no recibe cabeceras CORS",
    unauthorized.headers.get("access-control-allow-origin") === null,
  )
  await unauthorized.body?.cancel()

  const api = createApi({ baseUrl: base, token: TOKEN })
  const created = await api.createSession()
  const sessionId = created.id as string
  check("createApi crea una sesión", typeof sessionId === "string" && sessionId.length > 0)
  const listed = await api.listSessions()
  check(
    "el listado agrupa por el workspace del entrypoint",
    listed.groups.some((group: { workspace: string | null; sessions: Array<{ id: string }> }) =>
      group.workspace === Deno.cwd() && group.sessions.some((session) => session.id === sessionId)
    ),
  )

  await api.sendMessage(sessionId, "hola")
  const mark = await waitForMessages(api, sessionId, 2)
  check("el primer run deja historial y marca de secuencia", mark.lastSeq >= 2)
  check("el detalle informa el estado de la sesión", mark.status === "idle")
  check(
    "el detalle expone la vista de sesión: modo y workspace",
    mark.mode === "full" && mark.workspace === Deno.cwd(),
  )

  // La unión historial → stream: se abre `since=lastSeq` y se lanza un run en vivo. Ninguna
  // ventana entre la lectura y la suscripción puede perderse (D69).
  let streamError: unknown
  let markOpen: (() => void) | undefined
  const opened = new Promise<void>((resolve) => {
    markOpen = resolve
  })
  const controller = new AbortController()
  const seen: string[] = []
  const streamDone = streamEvents({
    url: api.eventsUrl(sessionId),
    token: TOKEN,
    since: mark.lastSeq,
    signal: controller.signal,
    onOpen: () => markOpen?.(),
    onFrame: (frame) => {
      seen.push(frame.event)
      if (frame.event === "run.completed") controller.abort()
    },
    onError: (error) => {
      streamError = error
    },
    retryBaseMs: 5,
  })
  await withTimeout(opened, 2000, "el stream no abrió")
  await api.sendMessage(sessionId, "adios")
  await withTimeout(streamDone, 5000, "el stream no cerró")

  check(
    "el stream con since recibe el run completo",
    seen.includes("ready") && seen.includes("run.started") && seen.includes("run.message") &&
      seen.includes("run.completed"),
  )
  check(
    "el stream entrega run.delta antes del mensaje cerrado",
    seen.includes("run.delta") &&
      seen.lastIndexOf("run.delta") < seen.lastIndexOf("run.message"),
  )
  check("el stream no reportó errores", streamError === undefined)

  const detail = await api.getSession(sessionId)
  const transcript = deriveTranscript(detail.messages)
  check(
    "deriveTranscript ve los dos turnos",
    transcript.length === 4 && transcript[0].kind === "user" &&
      transcript[1].kind === "assistant",
  )

  // Reconexión real: se corta el stream al ver `run.started` y se reabre con `Last-Event-ID`; los
  // mensajes y el terminal publicados después del corte no pueden perderse (D69/D76).
  const resumed = await resumeAfterCut(api, sessionId)
  check("la reconexión con Last-Event-ID recibe el terminal", resumed.sawTerminal)
  check("la reconexión recibe los mensajes posteriores al corte", resumed.sawMessage)

  const corsStream = await fetch(`${base}/sessions/${sessionId}/events`, {
    headers: {
      authorization: `Bearer ${TOKEN}`,
      origin: WEB_ORIGIN,
      "last-event-id": String(mark.lastSeq),
    },
  })
  check(
    "el stream con Last-Event-ID responde con CORS para el origen autorizado",
    corsStream.status === 200 &&
      corsStream.headers.get("access-control-allow-origin") === WEB_ORIGIN,
  )
  await corsStream.body?.cancel()

  // Ciclo de approval con las mismas librerías del navegador: el stream anuncia la solicitud, el
  // cliente la contesta con `respondApproval` y el run termina con el resultado de la tool.
  const guarded = await api.createSession()
  const guardedId = guarded.id as string
  let approved: { approvalId: string; outcome: string } | undefined
  let approvalError: unknown
  const approvalStreamController = new AbortController()
  let markApprovalStream!: () => void
  const approvalStreamOpened = new Promise<void>((resolve) => markApprovalStream = resolve)
  const approvalStreamDone = streamEvents({
    url: api.eventsUrl(guardedId),
    token: TOKEN,
    signal: approvalStreamController.signal,
    onOpen: () => markApprovalStream(),
    onFrame: (frame) => {
      const event = JSON.parse(frame.data)
      if (frame.event === "approval.requested") {
        void api
          .respondApproval(guardedId, event.request.id, { outcome: "allowed", reason: "smoke" })
          .then((response) =>
            approved = { approvalId: event.request.id, outcome: response.outcome }
          )
          .catch((error) => approvalError = error)
      }
      if (frame.event === "run.completed") approvalStreamController.abort()
    },
    onError: (error) => {
      approvalError = error
    },
    retryBaseMs: 5,
  })
  await withTimeout(approvalStreamOpened, 2000, "el stream de approval no abrió")
  await api.sendMessage(guardedId, "guarded")
  await withTimeout(approvalStreamDone, 5000, "el stream de approval no cerró")

  check("el cliente web resolvió la solicitud con respondApproval", approved?.outcome === "allowed")
  check("el stream no reportó errores en el ciclo de approval", approvalError === undefined)

  const guardedDetail = await api.getSession(guardedId)
  check(
    "el run aprobado ejecutó la tool",
    guardedDetail.messages.some(
      (message: { role: string; content?: string }) =>
        message.role === "tool" && message.content === "ran",
    ),
  )

  let approvalCode = "none"
  try {
    await api.respondApproval(guardedId, "a1", { outcome: "allowed" })
  } catch (error) {
    approvalCode = error instanceof ApiError ? error.code : "other"
  }
  check("una solicitud desconocida responde 404", approvalCode === "not_found")

  // Cliente que llega tarde: la solicitud se anunció cuando este cliente no tenía stream abierto, así
  // que el panel solo puede sembrarse desde `GET /sessions/:id`. Es la mitad de cliente del arreglo
  // que cerró el defecto del panel colgado, y sin este tramo nadie la comprueba.
  const late = await api.createSession()
  const lateId = late.id as string
  await api.sendMessage(lateId, "guarded")
  const pending = await waitForApproval(api, lateId)
  check(
    "el detalle expone la solicitud a un cliente que no vio el evento",
    pending.approvals.length === 1 && pending.approvals[0]?.kind === "shell",
  )
  const lateApprovalId = pending.approvals[0]?.id as string
  await api.respondApproval(lateId, lateApprovalId, { outcome: "allowed" })
  const lateSettled = await waitForMessages(api, lateId, 4)
  check(
    "el run del cliente que llega tarde ejecutó la tool",
    lateSettled.messages.some(
      (message: { role: string; content?: string }) =>
        message.role === "tool" && message.content === "ran",
    ),
  )
  const lateDetail = await api.getSession(lateId)
  check(
    "el detalle deja de exponer la solicitud resuelta",
    Array.isArray(lateDetail.approvals) && lateDetail.approvals.length === 0,
  )
  await api.deleteSession(lateId)

  await api.deleteSession(sessionId)
  const afterDelete = await api.listSessions()
  check(
    "la sesión borrada desaparece de la lista",
    !afterDelete.groups.some((group: { sessions: Array<{ id: string }> }) =>
      group.sessions.some((session: { id: string }) => session.id === sessionId)
    ),
  )
} finally {
  await ctx.fiber.dispose()
}

console.log(`smoke:web ok (${checks.length} comprobaciones)`)
for (const label of checks) console.log(`  - ${label}`)

async function waitForMessages(
  api: ReturnType<typeof createApi>,
  sessionId: string,
  count: number,
): Promise<{
  messages: ReadonlyArray<{ role: string; content?: string }>
  lastSeq: number
  status: string
  mode: string
  workspace?: string
}> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const detail = await api.getSession(sessionId)
    if (detail.messages.length >= count && detail.status !== "running") return detail
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error("smoke:web timed out waiting for the run")
}

/**
 * Espera a que el detalle exponga una solicitud pendiente.
 *
 * Es la vía del cliente que llega tarde: sin stream abierto, lo único que puede mostrar el panel es
 * el campo `approvals` de `GET /sessions/:id`, que además no puede materializar la sesión.
 */
async function waitForApproval(
  api: ReturnType<typeof createApi>,
  sessionId: string,
): Promise<{ approvals: ReadonlyArray<{ id: string; kind?: string }> }> {
  const deadline = Date.now() + 5000
  while (Date.now() < deadline) {
    const detail = await api.getSession(sessionId)
    if (Array.isArray(detail.approvals) && detail.approvals.length > 0) return detail
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error("smoke:web timed out waiting for the pending approval")
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`smoke:web timed out: ${label}`)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/**
 * Corta un stream en `run.started` y reabre desde el último `id` recibido.
 *
 * Es la reconexión que `streamEvents` hace sola cuando la conexión se cae, pero forzada y contra el
 * socket real: lo que se comprueba es que el punto de reanudación (`Last-Event-ID`) no pierde nada
 * de lo publicado durante el corte.
 */
async function resumeAfterCut(
  api: ReturnType<typeof createApi>,
  sessionId: string,
): Promise<{ sawTerminal: boolean; sawMessage: boolean }> {
  const before = await api.getSession(sessionId)
  let lastId: string | undefined
  let opened: (() => void) | undefined
  const openPromise = new Promise<void>((resolve) => {
    opened = resolve
  })
  const first = new AbortController()
  const firstDone = streamEvents({
    url: api.eventsUrl(sessionId),
    token: TOKEN,
    since: before.lastSeq,
    signal: first.signal,
    onOpen: () => opened?.(),
    onFrame: (frame) => {
      if (frame.event === "run.started") {
        lastId = frame.id
        first.abort()
      }
    },
    onError: () => {},
    retryBaseMs: 5,
  })
  await withTimeout(openPromise, 2000, "la reconexión no abrió el primer tramo")
  await api.sendMessage(sessionId, "reanudar")
  await withTimeout(firstDone, 5000, "la reconexión no cerró el primer tramo")

  let sawTerminal = false
  let sawMessage = false
  const second = new AbortController()
  const secondDone = streamEvents({
    url: api.eventsUrl(sessionId),
    token: TOKEN,
    lastEventId: lastId,
    signal: second.signal,
    onFrame: (frame) => {
      if (frame.event === "run.message") sawMessage = true
      if (frame.event === "run.completed") {
        sawTerminal = true
        second.abort()
      }
    },
    onError: () => {},
    retryBaseMs: 5,
  })
  await withTimeout(secondDone, 5000, "la reconexión no cerró el segundo tramo")
  return { sawTerminal, sawMessage }
}
