/**
 * Despliegue real de proveedores del host Deno.
 *
 * A diferencia de los dobles del lanzador, aquí se usan el `providers.json`, el caché y el
 * filesystem reales del host contra un listado local: el alta conecta, el default se persiste y un
 * reinicio vuelve a hidratar el snapshot. También fija la ventana de contexto descubierta con el id
 * y el relleno desde models.dev cuando el listado no la declara.
 */
import { assert, assertEquals, assertRejects } from "@std/assert"
import { rootOptions } from "../mod.ts"

Deno.test("deno: alta, connect, default y reinicio con el filesystem real", async () => {
  const home = await Deno.makeTempDir({ prefix: "rorqual-providers-" })
  const workspace = await Deno.makeTempDir({ prefix: "rorqual-providers-ws-" })
  const server = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, (request) => {
    const path = new URL(request.url).pathname
    if (request.method === "GET" && path === "/v1/models") {
      return Response.json({
        object: "list",
        data: [
          // Sin ventana en el listado: models.dev la completa para este id conocido.
          { id: "gpt-5.2" },
          { id: "local-a", context_length: 32_768 },
          { id: "local-b", max_model_len: 8_192 },
          // Un valor inválido se descarta; sin models.dev para el id, no se inventa.
          { id: "local-rota", context_length: -1 },
        ],
      })
    }
    // La ruta `openai` prefiere Responses; el error se registra igual venga del protocolo que venga.
    if (
      request.method === "POST" &&
      (path === "/v1/chat/completions" || path === "/v1/responses")
    ) {
      return Response.json({ error: { message: "model_not_found" } }, { status: 400 })
    }
    if (request.method === "GET" && path === "/bad/v1/models") {
      return Response.json({ error: { message: "listing_denied" } }, { status: 400 })
    }
    return new Response("unexpected request", { status: 404 })
  })
  const layout = {
    home,
    local: false,
    verbose: false,
    workspace,
    sessions: `${home}/sessions`,
    extensions: `${home}/extensions`,
    rules: home,
    profiles: `${home}/profiles`,
  }
  try {
    const root = rootOptions({ layout })
    const admin = root.providerAdmin
    if (admin === undefined) throw new Error("rootOptions must expose providerAdmin with a home")

    // La plantilla `openai` con `baseUrl` propia es una ruta más: no hay rutas built-in.
    const created = await admin.create({
      id: "local",
      template: "openai",
      baseUrl: `http://127.0.0.1:${server.addr.port}/v1`,
    })
    assertEquals(created.readiness.state, "ready")
    assertEquals(created.source, "connected")

    // Dos rutas con la misma plantilla y endpoints distintos: cada una conserva su identidad.
    const second = await admin.create({
      id: "local-dos",
      template: "openai-compatible",
      baseUrl: `http://127.0.0.1:${server.addr.port}/v1`,
    })
    assertEquals(second.readiness.state, "ready")
    assertEquals(second.models.some((model) => model.ref.model === "smoke-model"), false)

    const view = await admin.list()
    assertEquals(view.routes.map((entry) => entry.id), ["local", "local-dos"])
    const route = view.routes.find((entry) => entry.id === "local")
    assert(route !== undefined)
    const models = new Map(route.models.map((model) => [model.ref.model, model]))
    assertEquals(models.size, 4)
    assertEquals(models.get("local-a")?.contextWindow, 32_768)
    assertEquals(models.get("local-b")?.contextWindow, 8_192)
    // models.dev completa la ventana que el listado no declara.
    assertEquals(models.get("gpt-5.2")?.contextWindow, 400_000)
    // Un valor inválido no se convierte en ventana.
    assertEquals(models.get("local-rota")?.contextWindow, undefined)

    await admin.setDefault({ provider: "local", model: "local-a" })

    // El archivo guarda referencias y el snapshot vive en el caché del home.
    const saved = JSON.parse(await Deno.readTextFile(`${home}/providers.json`))
    assertEquals(saved.default, { provider: "local", model: "local-a" })
    assertEquals(saved.routes.map((entry: { id: string }) => entry.id), ["local", "local-dos"])
    assertEquals(saved.routes[0].models, undefined)
    const snapshot = JSON.parse(
      await Deno.readTextFile(`${home}/providers/local/models.json`),
    )
    assertEquals(snapshot.route, "local")
    assertEquals(snapshot.entries.length, 4)
    await Deno.stat(`${home}/providers/local-dos/models.json`)

    // Reinicio: otra instancia del host relee la configuración y los snapshots sin volver a conectar.
    const restarted = rootOptions({ layout })
    const reloaded = await restarted.providerAdmin?.list()
    assertEquals(reloaded?.default, { provider: "local", model: "local-a" })
    assertEquals(reloaded?.routes.map((entry) => entry.id), ["local", "local-dos"])
    assertEquals(reloaded?.routes.map((entry) => entry.readiness.state), ["ready", "ready"])
    const again = reloaded?.routes.find((entry) => entry.id === "local")
    assertEquals(
      again?.models.find((model) => model.ref.model === "local-a")?.contextWindow,
      32_768,
    )

    // Un 400 del proveedor se registra con su cuerpo en la salida del host, no en el error del run.
    const errors: string[] = []
    const original = console.error
    console.error = (...args: unknown[]) => {
      errors.push(args.map((value) => String(value)).join(" "))
    }
    try {
      const { llm } = restarted.models.resolve({ provider: "local", model: "gpt-5.2" })
      await assertRejects(() =>
        llm.complete({ messages: [{ role: "user", content: "hola" }], tools: [] })
      )
    } finally {
      console.error = original
    }
    assert(errors.some((line) => line.includes("HTTP 400") && line.includes("model_not_found")))

    // El camino de streaming no entrega frames en un error: el cuerpo se lee aparte y se registra.
    errors.length = 0
    console.error = (...args: unknown[]) => {
      errors.push(args.map((value) => String(value)).join(" "))
    }
    try {
      const { llm } = restarted.models.resolve({ provider: "local", model: "gpt-5.2" })
      const stream = llm.stream?.({ messages: [{ role: "user", content: "hola" }], tools: [] })
      assert(stream !== undefined)
      await assertRejects(async () => {
        for await (const _event of stream) {
          // El error se espera antes del primer frame.
        }
      })
    } finally {
      console.error = original
    }
    assert(errors.some((line) => line.includes("HTTP 400") && line.includes("model_not_found")))

    // El conector también registra el cuerpo del listado; la ruta queda no lista sin filtrar el cuerpo.
    errors.length = 0
    console.error = (...args: unknown[]) => {
      errors.push(args.map((value) => String(value)).join(" "))
    }
    try {
      const failed = await restarted.providerAdmin?.create({
        id: "rota",
        template: "openai-compatible",
        baseUrl: `http://127.0.0.1:${server.addr.port}/bad/v1`,
      })
      assertEquals(failed?.readiness.state, "connect_failed")
      assertEquals(failed?.connect?.error, "Provider connection failed")
    } finally {
      console.error = original
    }
    assert(errors.some((line) => line.includes("HTTP 400") && line.includes("listing_denied")))
  } finally {
    await server.shutdown()
    await Deno.remove(home, { recursive: true })
    await Deno.remove(workspace, { recursive: true })
  }
})
