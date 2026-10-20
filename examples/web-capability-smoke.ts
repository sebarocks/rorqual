/**
 * Smoke opt-in del puerto real de red de `web` (entrega 6.4).
 *
 *   deno task smoke:web-cap
 *
 * Los tests de la capacidad usan un puerto de `fetch` y un resolvedor falsos, así que no necesitan
 * permisos ni tocan la red. Este smoke cubre ese hueco: usa los puertos por defecto de Deno y
 * comprueba contra un servidor local de verdad el cuerpo y las cabeceras, el tope de bytes, el plazo
 * que corta una respuesta lenta, el bloqueo de la red privada, la allowlist de hosts, la
 * revalidación de cada salto de redirect y el ciclo completo de autorización de una mutación —la
 * solicitud se publica, el smoke la resuelve y solo entonces sale la petición—.
 *
 * El servidor escucha en `127.0.0.1`, que es red privada: la composición principal declara
 * `allowPrivateNetworks: true` a propósito y **solo** para alcanzarlo, con
 * `--allow-net=127.0.0.1`. Las dos políticas —allowlist y red privada— se comprueban por separado,
 * así que el smoke también verifica que sin ese permiso explícito la misma dirección se deniega.
 */
import { Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type ApprovalRequest,
  eventsComponent,
  HarnessError,
  llmProvider,
  runManagerComponent,
  type SessionFileSystem,
  sessionStoreComponent,
  toolsProvider,
  webProvider,
  webTools,
} from "@rorqual/harness"
import { denoResolver } from "@rorqual/harness/platform/deno"

const checks: string[] = []
const check = (label: string, ok: boolean): void => {
  if (!ok) throw new Error(`smoke:web-cap failed: ${label}`)
  checks.push(label)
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

/** Servidor local del smoke: rutas para cuerpo, cabeceras, truncado, lentitud y redirects. */
const controller = new AbortController()
const server = Deno.serve({
  port: 0,
  hostname: "127.0.0.1",
  signal: controller.signal,
  onListen: () => {},
}, async (request) => {
  const url = new URL(request.url)
  switch (url.pathname) {
    case "/json":
      return Response.json({ ok: true, path: url.pathname })
    case "/big":
      return new Response("x".repeat(4096), {
        headers: { "content-type": "text/plain" },
      })
    case "/slow":
      // Más lento que el plazo del provider: la capacidad tiene que cortar y no esperar.
      return new Promise<Response>((resolve) => {
        setTimeout(() => resolve(new Response("tarde")), 2000)
      })
    case "/redirect-same":
      return new Response(null, { status: 302, headers: { location: "/json" } })
    case "/redirect-off":
      return new Response(null, { status: 302, headers: { location: "http://otro.invalid/" } })
    case "/echo": {
      const body = await request.text()
      return Response.json({
        method: request.method,
        body,
        authorization: request.headers.get("authorization"),
      })
    }
    default:
      return new Response("no encontrado", { status: 404 })
  }
})
const origin = `http://127.0.0.1:${(server.addr as Deno.NetAddr).port}`

const ctx = Context.create()
await ctx.use(eventsComponent()).await()
await ctx.use(llmProvider({ complete: () => Promise.resolve({ content: "smoke answer" }) })).await()
await ctx.use(toolsProvider([])).await()
await ctx.use(sessionStoreComponent({
  directory: "web-smoke",
  fileSystem: memoryFileSystem(),
  composition: [
    // La política consulta: el smoke contesta cada solicitud, así que el camino de una mutación es
    // el real (publicar, esperar, resolver) y no el atajo de `allow`.
    approvalComponent({ policy: () => "ask", timeoutMs: 30_000 }),
    webProvider({
      // La allowlist declara el host con su puerto explícito, que es la dirección del servidor.
      hosts: [`127.0.0.1:${(server.addr as Deno.NetAddr).port}`],
      methods: ["GET", "POST"],
      timeoutMs: 500,
      maxBytes: 256,
      maxBodyBytes: 1024,
      // Única concesión del smoke: el servidor es local y la red privada está bloqueada por defecto.
      allowPrivateNetworks: true,
      resolver: denoResolver,
    }),
    webTools(),
    agentComponent(),
  ],
  createId: () => `session-${checks.length}`,
})).await()
await ctx.use(runManagerComponent()).await()

const session = await ctx.sessionStore.create()
const web = session.service("web")
const approval = session.service("approval")
check("la sesión monta las capacidades approval y web", approval !== undefined)
check(
  "el servicio publica la allowlist y los métodos configurados",
  web?.hosts.join(",") === `127.0.0.1:${(server.addr as Deno.NetAddr).port}` &&
    web.methods.join(",") === "GET,POST",
)

/** Espera la próxima solicitud de autorización, con plazo para que un fallo no cuelgue el smoke. */
function nextApproval(): Promise<ApprovalRequest> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error("smoke:web-cap timed out waiting for approval")),
      5000,
    )
    const unsubscribe = ctx.events.subscribe((event) => {
      if (event.type !== "approval.requested") return
      clearTimeout(timer)
      unsubscribe()
      resolve(event.request)
    })
  })
}

/**
 * Ejecuta la tool resolviendo en paralelo la autorización que la capacidad publique.
 *
 * No lanza: devuelve el desenlace para que quien llama decida si esperaba éxito o fallo, incluida
 * la denegación. La comprobación de la solicitud se hace aquí, que es común a los dos caminos.
 */
async function run(
  input: unknown,
  decision: { readonly outcome: "allowed" | "denied"; readonly reason?: string } = {
    outcome: "allowed",
  },
): Promise<
  { readonly request: ApprovalRequest; readonly value?: unknown; readonly error?: unknown }
> {
  const resolving = nextApproval().then((request) => {
    approval!.resolve(request.id, decision)
    return request
  })
  const result = session.tools.execute("http_fetch", input)
  const [request, outcome] = await Promise.all([
    resolving,
    result.then(
      (value) => ({ value }),
      (error: unknown) => ({ error }),
    ),
  ])
  check(
    `la autorización pedida es de clase web.mutate y de la tool http_fetch (${request.kind})`,
    request.kind === "web.mutate" && request.tool === "http_fetch" &&
      request.sessionId === session.id,
  )
  return { request, ...outcome }
}

/** Ejecuta la tool y devuelve el error, sin autorización: para las vías que deben fallar cerrado. */
async function fails(input: unknown): Promise<HarnessError> {
  try {
    await session.tools.execute("http_fetch", input)
  } catch (error) {
    if (error instanceof HarnessError) return error
    throw error
  }
  throw new Error("smoke:web-cap expected the call to fail")
}

// ——— Lectura real contra el puerto por defecto ———
const json = await session.tools.execute("http_fetch", { url: `${origin}/json` }) as {
  status: number
  text: string
  truncated: boolean
  redirects: number
  headers: readonly (readonly [string, string])[]
}
check("una lectura devuelve el estado 200 y el cuerpo del servidor", json.status === 200)
check("el cuerpo llega como texto JSON", json.text === '{"ok":true,"path":"/json"}')
check("la respuesta no viene truncada", json.truncated === false && json.redirects === 0)
check(
  "las cabeceras del servidor viajan en la respuesta",
  json.headers.some(([name, value]) =>
    name.toLowerCase() === "content-type" && value.includes("application/json")
  ),
)

// ——— Tope de bytes ———
const big = await session.tools.execute("http_fetch", { url: `${origin}/big` }) as {
  bytes: number
  truncated: boolean
  text: string
}
check("el cuerpo se recorta al tope de bytes del provider", big.bytes === 256 && big.truncated)
check("el texto entregado corresponde a los bytes recortados", big.text.length === 256)

// ——— Plazo ———
const slow = await fails({ url: `${origin}/slow` })
check(
  `una respuesta más lenta que el plazo falla con timeout (${slow.code})`,
  slow.code === "timeout",
)

// ——— Allowlist ———
const notAllowed = await fails({ url: "http://otro.invalid/" })
check(
  `un host fuera de la allowlist se deniega (${notAllowed.code})`,
  notAllowed.code === "permission_denied" && notAllowed.message.includes("not allowed"),
)

// ——— Redirects revalidados ———
const followed = await session.tools.execute("http_fetch", { url: `${origin}/redirect-same` }) as {
  status: number
  redirects: number
}
check(
  "un redirect al mismo host se sigue y se cuenta",
  followed.status === 200 && followed.redirects === 1,
)
const escape = await fails({ url: `${origin}/redirect-off` })
check(
  `un redirect a un host no permitido se deniega (${escape.code})`,
  escape.code === "permission_denied" && escape.message.includes("not allowed"),
)

// ——— Red privada sin la concesión explícita ———
{
  const strict = Context.create()
  await strict.use(eventsComponent()).await()
  await strict.use(webProvider({
    hosts: [`127.0.0.1:${(server.addr as Deno.NetAddr).port}`],
    resolver: denoResolver,
    // Sin `allowPrivateNetworks`: la dirección de loopback tiene que denegarse aunque esté declarada.
  })).await()
  const strictWeb = strict.get("web") as { fetch: (request: unknown) => Promise<unknown> }
  let error: HarnessError | undefined
  try {
    await strictWeb.fetch({ url: `${origin}/json` })
  } catch (caught) {
    if (caught instanceof HarnessError) error = caught
  }
  check(
    `la red privada se deniega sin allowPrivateNetworks (${error?.code})`,
    error?.code === "permission_denied" &&
      error.message.includes("private or local network") === true,
  )
  await strict.fiber.dispose()
}

// ——— Mutación con autorización: el cuerpo, el método y la cabecera llegan al servidor ———
const allowed = await run({
  url: `${origin}/echo`,
  method: "POST",
  headers: { authorization: "Bearer smoke", "content-type": "application/json" },
  body: '{"n":1}',
})
if (allowed.error !== undefined) throw allowed.error
const echoed = allowed.value as { status: number; text: string }
const sent = JSON.parse(echoed.text) as {
  method: string
  body: string
  authorization: string | null
}
check("la mutación autorizada llega al servidor con su método", sent.method === "POST")
check("el cuerpo de la petición viaja completo", sent.body === '{"n":1}')
check("las cabeceras declaradas viajan", sent.authorization === "Bearer smoke")

// ——— Mutación denegada: no sale ninguna petición y la tool falla cerrada ———
const denied = await run(
  { url: `${origin}/echo`, method: "POST", body: "no deberia salir" },
  { outcome: "denied", reason: "el smoke la deniega" },
)
const deniedError = denied.error
check(
  `una mutación denegada falla con el motivo de la denegación (${
    deniedError instanceof Error ? deniedError.message : deniedError
  })`,
  deniedError instanceof HarnessError && deniedError.code === "permission_denied" &&
    deniedError.message.includes("el smoke la deniega"),
)
check("la mutación denegada no devolvió ningún resultado", denied.value === undefined)

// ——— La tool rechaza lo que la política no permite ———
const badScheme = await fails({ url: "file:///etc/passwd" })
check(
  `un esquema que no es http(s) se deniega (${badScheme.code})`,
  badScheme.code === "permission_denied",
)
const badMethod = await fails({ url: `${origin}/json`, method: "DELETE" })
check(
  `un método fuera de la allowlist se deniega (${badMethod.code})`,
  badMethod.code === "permission_denied" && badMethod.message.includes("Method is not allowed"),
)

controller.abort()
await server.finished
await ctx.fiber.dispose()

console.log(`smoke:web-cap ok · ${checks.length} comprobaciones`)
for (const label of checks) console.log(`  · ${label}`)
