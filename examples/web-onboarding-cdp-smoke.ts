/**
 * Smoke opt-in de primer arranque de ambos clientes con CDP y proveedor local falso.
 *
 * Cubre el alta manual en `web-basic` y `web-a2ui`, la autodetección de una credencial del entorno
 * con importación al almacén, el cierre del onboarding, la recarga y el alta de sesión. Además
 * comprueba que una operación administrativa exitosa se informa como tal: la UI refresca incluso
 * cuando el backend responde 500, así que el smoke lee el aviso y la proyección, no solo el DOM.
 *
 * DENO_DIR debe apuntar a una caché ya poblada; no descarga dependencias.
 * deno run --no-prompt --allow-env --allow-net=127.0.0.1 --allow-read --allow-write --allow-run examples/web-onboarding-cdp-smoke.ts
 * BROWSER puede señalar un Chromium compatible con CDP (por defecto microsoft-edge).
 * No usa claves reales; los procesos y perfiles temporales se destruyen al terminar.
 */
// deno-lint-ignore-file no-explicit-any
// CDP devuelve sobres heterogéneos y resultados JSON determinados por cada expresión.
const browserBin = Deno.env.get("BROWSER") || "microsoft-edge"
const denoBin = Deno.execPath()
const cache = Deno.env.get("DENO_DIR") || `${Deno.env.get("HOME")}/.cache/deno`
const temp = await Deno.makeTempDir({ prefix: "rorqual-web-cdp-" })
const requests: string[] = []
const defects: string[] = []
const SMOKE_KEY = "clave-de-smoke"
const stub = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen() {} }, (req) => {
  const path = new URL(req.url).pathname
  requests.push(`${req.method} ${path}`)
  return path === "/v1/models" && req.method === "GET"
    ? Response.json({
      object: "list",
      data: [{ id: "smoke-model", object: "model", context_length: 16_384 }],
    })
    : new Response("unexpected request", { status: 404 })
})
const fakeUrl = `http://127.0.0.1:${stub.addr.port}/v1`
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
async function until<T>(
  name: string,
  fn: () => T | false | Promise<T | false>,
  timeout = 15000,
): Promise<T> {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await fn()
    if (value) return value
    await delay(100)
  }
  throw new Error(`Timeout: ${name}`)
}
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
  console.log(`  ok: ${message}`)
}
async function run(mode: string, options: { detect?: boolean } = {}) {
  const detect = options.detect === true
  const suffix = detect ? `${mode}-detect` : mode
  console.log(`\n${suffix} (${detect ? "detección desde el entorno" : "servidor estricto GET"})`)
  requests.length = 0
  const home = `${temp}/${suffix}`
  await Deno.mkdir(home, { recursive: true })
  const env = {
    HOME: home,
    RORQUAL_HOME: `${home}/rorqual`,
    DENO_DIR: cache,
    PATH: Deno.env.get("PATH") || "/usr/bin:/bin",
    ...(detect ? { OPENAI_API_KEY: SMOKE_KEY, OPENAI_BASE_URL: fakeUrl } : {}),
  }
  const server = new Deno.Command(denoBin, {
    args: [
      "run",
      "--cached-only",
      "--no-prompt",
      "--allow-env",
      "--allow-net=127.0.0.1",
      "--allow-read",
      "--allow-write",
      "--allow-run=bwrap",
      "hosts/deno/bin.ts",
      mode,
      "--port",
      "0",
    ],
    env,
    clearEnv: true,
    stdout: "piped",
    stderr: "piped",
  }).spawn()
  let serverOut = "", serverErr = ""
  const collect = async (stream: ReadableStream<Uint8Array>, add: (text: string) => void) => {
    const decoder = new TextDecoder()
    try {
      for await (const part of stream) add(decoder.decode(part, { stream: true }))
    } catch { /* child stopped */ }
  }
  const outDone = collect(server.stdout, (s) => serverOut += s)
  const errDone = collect(server.stderr, (s) => serverErr += s)
  let browser: Deno.ChildProcess | undefined
  let cdp: Cdp | undefined
  try {
    const url = await until(
      "enlace de lanzamiento",
      () => serverOut.match(/http:\/\/127\.0\.0\.1:\d+\/auth\/launch\?t=[^\s]+/)?.[0] || false,
    )
    check(!serverErr.includes("PermissionDenied"), "servidor real arranca con home vacío")
    const profile = `${home}/browser`
    browser = new Deno.Command(browserBin, {
      args: [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        "--disable-background-networking",
        "--disable-component-update",
        "--disable-sync",
        "--no-first-run",
        "--no-default-browser-check",
        "--no-proxy-server",
        "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
        `--user-data-dir=${profile}`,
        "--remote-debugging-address=127.0.0.1",
        "--remote-debugging-port=0",
        "about:blank",
      ],
      env,
      clearEnv: true,
      stdout: "null",
      stderr: "null",
    }).spawn()
    const port = await until("puerto CDP", async () => {
      try {
        return (await Deno.readTextFile(`${profile}/DevToolsActivePort`)).split("\n")[0] || false
      } catch {
        return false
      }
    })
    const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })
    check(response.ok, "CDP crea página")
    const target = await response.json()
    cdp = await Cdp.connect(target.webSocketDebuggerUrl)
    await cdp.call("Runtime.enable")
    await cdp.call("Page.enable")
    // Bloquear cualquier navegación de página a destinos ajenos a loopback.
    await cdp.call("Fetch.enable", { patterns: [{ urlPattern: "*" }] })
    cdp.event = (message) => {
      if (message.method === "Fetch.requestPaused") {
        const request = message.params.request as { url: string }
        const u = new URL(request.url)
        const local = u.hostname === "127.0.0.1" && u.protocol === "http:"
        // Una navegación puede invalidar la interceptación antes de contestarla; el smoke no debe
        // caer por una petición que el navegador ya descartó.
        void cdp!.call(local ? "Fetch.continueRequest" : "Fetch.failRequest", {
          requestId: message.params.requestId,
          ...(local ? {} : { errorReason: "BlockedByClient" }),
        }).catch(() => {})
      }
    }
    await cdp.call("Page.navigate", { url })
    const evaluate = (expression: string) => cdp!.evaluate(expression)
    await until(
      "cliente cargado",
      async () =>
        await evaluate(
          `document.readyState === 'complete' && !!document.querySelector('#provider-banner') && !!document.querySelector('#settings-dialog')`,
        ),
    )
    check(
      await evaluate(`!document.querySelector('#settings-dialog').open`),
      "el primer arranque no abre ningún modal",
    )
    if (!detect) {
      await until(
        "aviso de proveedores",
        async () =>
          await evaluate(
            `document.querySelector('#provider-banner').hidden === false`,
          ),
      )
      check(
        await evaluate(`document.querySelector('#new-session').disabled`),
        "sin proveedor: nueva sesión deshabilitada",
      )
      const initial = await evaluate(
        `(async()=>{ const r=await fetch('/providers'); return await r.json() })()`,
      )
      check(initial.routes.length === 0 && !initial.default, "sin rutas ni default iniciales")
      check(
        await evaluate(`localStorage.getItem('rorqual.model.v1') === null`),
        "el cliente no guarda la selección de modelo en localStorage",
      )
    } else {
      await until(
        "detección automática",
        async () =>
          await evaluate(
            `document.querySelector('#provider-banner').hidden && !document.querySelector('#new-session').disabled`,
          ),
      )
      const snapshot = await evaluate(
        `(async()=>await (await fetch('/providers')).json())()`,
      )
      const route = snapshot.routes.find((entry: { id: string }) => entry.id === "openai")
      check(route?.readiness?.state === "ready", "la credencial detectada crea y conecta la ruta")
      check(
        route?.credential?.configured === true && route?.credential?.source === "store",
        "la credencial se importa al almacén",
      )
      check(
        route?.models?.[0]?.contextWindow === 16_384,
        "la ventana descubierta queda con el id",
      )
      check(
        snapshot.default?.provider === "openai" && snapshot.default?.model === "smoke-model",
        "el único modelo listo se propone como default",
      )
      await evaluate(`document.querySelector('#settings').click()`)
      await until(
        "ajustes abiertos",
        async () =>
          await evaluate(
            `document.querySelector('#settings-dialog').open && !!document.querySelector('.provider-panel')`,
          ),
      )
      check(
        await evaluate(
          `[...document.querySelectorAll('.provider-row__name')].some(n=>n.textContent==='openai')`,
        ),
        "la ruta detectada aparece en la lista de proveedores",
      )
      check(
        await evaluate(
          `[...document.querySelectorAll('.provider-row')].some(r=>r.textContent.includes('predeterminado'))`,
        ),
        "la fila marca el modelo predeterminado",
      )
      check(
        await evaluate(
          `[...document.querySelectorAll('select[aria-label="Modelo predeterminado"] option')].some(o=>o.textContent.includes('tokens'))`,
        ),
        "la ventana descubierta se muestra junto al modelo",
      )
      check(!JSON.stringify(snapshot).includes(SMOKE_KEY), "la proyección no expone el secreto")
      const stored = JSON.parse(await Deno.readTextFile(`${home}/rorqual/credentials.json`))
      check(stored.openai === SMOKE_KEY, "la credencial vive en el almacén del home")
      const mode600 = (await Deno.stat(`${home}/rorqual/credentials.json`)).mode ?? 0
      check((mode600 & 0o777) === 0o600, "el almacén de credenciales es privado (0600)")
      await evaluate(`document.querySelector('#settings-done').click()`)
      await until(
        "cierre de ajustes",
        async () => await evaluate(`!document.querySelector('#settings-dialog').open`),
      )
      check(cdp.errors.length === 0, `sin excepciones JavaScript: ${cdp.errors.join("; ")}`)
      return
    }
    await evaluate(`document.querySelector('#provider-banner-action').click()`)
    await until(
      "ajustes abiertos",
      async () =>
        await evaluate(
          `document.querySelector('#settings-dialog').open && !!document.querySelector('.provider-panel')`,
        ),
    )
    await evaluate(
      `[...document.querySelectorAll('.provider-panel button')].find(b=>b.textContent==='Agregar proveedor').click()`,
    )
    await until(
      "formulario de alta",
      async () =>
        await evaluate(
          `!![...document.querySelectorAll('.provider-panel button')].find(b=>b.textContent==='Agregar y conectar')`,
        ),
    )
    await evaluate(
      `(()=>{ const panel=document.querySelector('.provider-panel'); const labels=[...panel.querySelectorAll('label')]; const template=labels.find(l=>l.textContent.startsWith('Plantilla')).querySelector('select'); template.value='openai-compatible'; template.dispatchEvent(new Event('change',{bubbles:true})); labels.find(l=>l.textContent==='Identificador').querySelector('input').value='local'; labels.find(l=>l.textContent==='Endpoint').querySelector('input').value=${
        JSON.stringify(fakeUrl)
      }; [...panel.querySelectorAll('button')].find(b=>b.textContent==='Agregar y conectar').click(); })()`,
    )
    await until(
      "ruta creada",
      async () => await evaluate(`document.querySelectorAll('.provider-row').length === 1`),
    )
    await until(
      "aviso del alta",
      async () =>
        await evaluate(
          `document.querySelector('.provider-panel [role=status]')?.textContent === 'Proveedor agregado.'`,
        ),
    )
    const afterCreate = await evaluate(
      `(async()=>{const r=await (await fetch('/providers')).json(); const route=r.routes.find(x=>x.id==='local'); return {state:route?.readiness?.state, count:route?.models?.length ?? 0, window:route?.models?.[0]?.contextWindow};})()`,
    )
    check(
      afterCreate.state === "ready" && afterCreate.count > 0,
      "crear y conectar deja la ruta lista en el servidor",
    )
    check(afterCreate.window === 16_384, "la ventana descubierta viaja con el modelo")
    // El botón explícito ejercita un `connect` repetido; también debe informar éxito.
    const catalogCalls = () => requests.filter((entry) => entry === "GET /v1/models").length
    const beforeConnect = catalogCalls()
    await evaluate(
      `document.querySelector('.provider-row .provider-row__actions button').click()`,
    )
    await until(
      "editor abierto",
      async () =>
        await evaluate(
          `!![...document.querySelectorAll('.provider-panel button')].find(b=>b.textContent==='Probar conexión')`,
        ),
    )
    await evaluate(
      `[...document.querySelectorAll('.provider-panel button')].find(b=>b.textContent==='Probar conexión').click()`,
    )
    await until("conexión repetida", () => catalogCalls() > beforeConnect)
    await until(
      "aviso de conexión",
      async () =>
        await evaluate(
          `document.querySelector('.provider-panel [role=status]')?.textContent === 'Conexión correcta.'`,
        ),
    )
    await until("petición de catálogo", () => requests.length > 0)
    if (requests.includes("POST /v1/models")) {
      await until(
        "conexión fallida visible",
        async () =>
          await evaluate(
            `document.querySelector('.provider-row')?.innerText.includes('conexión falló')`,
          ),
      )
      check(
        await evaluate(`document.querySelector('#new-session').disabled`),
        "el fallo de conexión deja el agente deshabilitado",
      )
      defects.push(`${mode}: envía POST /v1/models en lugar de GET; no se puede elegir default`)
      console.log(`  DEFECTO: ${defects.at(-1)}`)
      return
    }
    check(requests.includes("GET /v1/models"), "conexión consulta servidor falso local")
    await until(
      "catálogo listo",
      async () =>
        await evaluate(
          `[...document.querySelectorAll('select[aria-label="Modelo predeterminado"] option')].some(o=>o.textContent.includes('tokens'))`,
        ),
    )
    check(
      await evaluate(
        `[...document.querySelectorAll('select[aria-label="Modelo predeterminado"] option')].some(o=>o.textContent.includes('tokens'))`,
      ),
      "la ventana de contexto se muestra junto al modelo",
    )
    await evaluate(
      `(()=>{ const select=document.querySelector('select[aria-label="Modelo predeterminado"]'); const option=[...select.options].find(o=>{ try { return JSON.parse(o.value).model==='smoke-model' } catch { return false } }); select.value=option.value; select.dispatchEvent(new Event('change',{bubbles:true})); })()`,
    )
    await until(
      "default persistido",
      async () =>
        await evaluate(
          `(async()=>{ const r=await (await fetch('/providers')).json(); return r.default?.provider==='local' && r.default?.model==='smoke-model' })()`,
        ),
    )
    await until(
      "aviso del default",
      async () =>
        await evaluate(
          `document.querySelector('.provider-panel [role=status]')?.textContent === 'Modelo predeterminado actualizado.'`,
        ),
    )
    check(
      !await evaluate(`document.querySelector('#new-session').disabled`),
      "modelo elegido habilita el agente",
    )
    check(
      await evaluate(`document.querySelector('#provider-banner').hidden`),
      "con un default listo el aviso de proveedores desaparece",
    )
    await evaluate(`document.querySelector('#settings-done').click()`)
    await until(
      "cierre de ajustes",
      async () => await evaluate(`!document.querySelector('#settings-dialog').open`),
    )
    await until(
      "onboarding persistido",
      async () =>
        await evaluate(
          `(async()=>!!(await (await fetch('/providers')).json()).onboarding?.completedAt)()`,
        ),
    )
    check(true, "onboarding completado y persistido")
    if (mode === "web-a2ui") {
      await until(
        "sesión automática A2UI",
        async () => await evaluate(`document.querySelector('#session').dataset.tone==='ok'`),
      )
    }
    const before = await evaluate(
      `(async()=>{ const s=await (await fetch('/sessions')).json(); return s.groups.flatMap(g=>g.sessions).length })()`,
    )
    if (mode === "web-basic") {
      await evaluate(`document.querySelector('#new-session').click()`)
      await until(
        "diálogo de sesión",
        async () => await evaluate(`document.querySelector('#new-session-dialog').open`),
      )
      check(
        await evaluate(
          `document.querySelector('#create-model-name').textContent.includes('local / smoke-model')`,
        ),
        "alta muestra el modelo elegido",
      )
      await evaluate(`document.querySelector('#create-confirm').click()`)
    } else {
      // El shell A2UI elige el modo de ejecución en el alta, como `web-basic` (D310).
      await evaluate(`document.querySelector('#new-session').click()`)
      await until(
        "diálogo de sesión A2UI",
        async () => await evaluate(`document.querySelector('#new-session-dialog').open`),
      )
      check(
        await evaluate(
          `[...document.querySelectorAll('#create-mode option')].map((option) => option.value).join(',') === 'read-only,workspace-write,full'`,
        ),
        "el alta A2UI ofrece los tres modos de ejecución",
      )
      await evaluate(
        `(() => { const select = document.querySelector('#create-mode'); select.value = 'workspace-write'; select.dispatchEvent(new Event('change')); return true })()`,
      )
      check(
        await evaluate(
          `document.querySelector('#create-mode-help').textContent.includes('aislados')`,
        ),
        "la ayuda del modo sigue a la selección",
      )
      await evaluate(`document.querySelector('#create-confirm').click()`)
    }
    const sessions = await until("sesión creada", async () => {
      const s = await evaluate(`(async()=>await (await fetch('/sessions')).json())()`)
      return s.groups?.flatMap((g: { sessions: unknown[] }) => g.sessions).length > before
        ? s
        : false
    })
    check(
      sessions.groups.flatMap((g: { sessions: unknown[] }) => g.sessions).length > 0,
      "sesión creada en servidor",
    )
    await until(
      "sesión visible",
      async () =>
        await evaluate(
          mode === "web-basic"
            ? `document.querySelectorAll('#sessions .session').length>0`
            : `document.querySelector('#session').dataset.tone==='ok'`,
        ),
    )
    check(true, "sesión visible en interfaz")
    if (mode === "web-a2ui") {
      // La composición `a2ui` nace con aprobación automática (D309): la cabecera lo dice en vez de
      // dejar que el lector lo descubra por la ausencia de tarjetas.
      check(
        await evaluate(
          `document.querySelector('#session-meta').textContent.includes('sin aprobaciones')`,
        ),
        "la sesión A2UI nace sin preguntas y lo anuncia",
      )
      // El shell de A2UI tiene sidebar de sesiones y dos vistas montadas: la pestaña alterna
      // visibilidad, no destruye el canvas, y la trayectoria se deriva del log.
      check(
        await evaluate(`document.querySelectorAll('#sessions .session').length > 0`),
        "la sidebar enumera las sesiones agrupadas por workspace",
      )
      await evaluate(`document.querySelector('#tab-trajectory').click()`)
      await until(
        "pestaña Trayectoria",
        async () =>
          await evaluate(
            `!document.querySelector('#panel-trajectory').hidden && document.querySelector('#panel-chat').hidden`,
          ),
      )
      check(
        await evaluate(
          `document.querySelectorAll('#panel-chat, #panel-trajectory').length === 2 && document.querySelector('#trajectory').textContent.trim().length > 0`,
        ),
        "las dos vistas siguen montadas y la trayectoria se pinta",
      )
      await evaluate(
        `(() => { const raw = document.querySelector('#trajectory-raw'); raw.checked = true; raw.dispatchEvent(new Event('change')); return true })()`,
      )
      await until(
        "JSON crudo de la trayectoria",
        async () => await evaluate(`!!document.querySelector('.trajectory-raw')`),
      )
      await evaluate(
        `(() => { const raw = document.querySelector('#trajectory-raw'); raw.checked = false; raw.dispatchEvent(new Event('change')); return true })()`,
      )
      await evaluate(`document.querySelector('#tab-chat').click()`)
      await until(
        "vuelta a Chat",
        async () =>
          await evaluate(
            `!document.querySelector('#panel-chat').hidden && document.querySelector('#panel-trajectory').hidden`,
          ),
      )
      check(true, "la pestaña Chat vuelve sin remontar el canvas")
      // La sidebar cambia de sesión y cada una conserva su borrador. Es el estado de UI por
      // sesión que el shell promete, no un campo global que se pierde al cambiar.
      const firstId = await evaluate(`localStorage.getItem('rorqual.a2ui.session')`)
      await evaluate(
        `(() => { const input = document.querySelector('#input'); input.value = 'borrador A'; input.dispatchEvent(new Event('input')); return true })()`,
      )
      await evaluate(`document.querySelector('#new-session').click()`)
      await until(
        "diálogo de la segunda sesión",
        async () => await evaluate(`document.querySelector('#new-session-dialog').open`),
      )
      await evaluate(`document.querySelector('#create-confirm').click()`)
      await until(
        "segunda sesión para el borrador",
        async () =>
          await evaluate(
            `localStorage.getItem('rorqual.a2ui.session') !== ${
              JSON.stringify(firstId)
            } && document.querySelector('#session').dataset.tone === 'ok'`,
          ),
      )
      await evaluate(
        `(() => { const input = document.querySelector('#input'); input.value = 'borrador B'; input.dispatchEvent(new Event('input')); return true })()`,
      )
      await evaluate(
        `(() => { const item = [...document.querySelectorAll('#sessions .session-main')].find((button) => button.title === ${
          JSON.stringify(firstId)
        }); item?.click(); return true })()`,
      )
      await until(
        "vuelta a la primera sesión",
        async () =>
          await evaluate(
            `localStorage.getItem('rorqual.a2ui.session') === ${JSON.stringify(firstId)}`,
          ),
      )
      check(
        await evaluate(
          `document.querySelector('#input').value === 'borrador A' && document.querySelectorAll('#sessions .session').length >= 2`,
        ),
        "cambiar de sesión en la sidebar conserva el borrador de cada una",
      )
    }
    // Recarga: el onboarding completado y el default sobreviven a una nueva navegación. El enlace de
    // lanzamiento es de un solo uso, así que se recarga la página ya autenticada (cookie del carrier).
    await cdp.call("Page.reload", {})
    await until(
      "recarga sin onboarding",
      async () =>
        await evaluate(
          `document.readyState === 'complete' && !document.querySelector('#settings-dialog')?.open && document.querySelector('#provider-banner').hidden`,
        ),
    )
    await until(
      "recarga con agente listo",
      async () =>
        await evaluate(
          `!!document.querySelector('#new-session') && !document.querySelector('#new-session').disabled`,
        ),
    )
    check(true, "la recarga conserva el onboarding completado y el default")
    check(
      cdp.errors.length === 0,
      `sin excepciones JavaScript: ${cdp.errors.join("; ") || "ninguna"}`,
    )
  } catch (error) {
    if (cdp) {
      try {
        console.error(
          "Estado UI:",
          await cdp.evaluate(`document.querySelector('#settings-dialog')?.innerText`),
        )
      } catch { /* página no disponible */ }
    }
    console.error(
      `Fallo ${mode}: ${error}\nPeticiones al servidor falso: ${
        requests.join(", ")
      }\nServidor stderr: ${serverErr}\nServidor stdout (sin token): ${
        serverOut.replace(/\/auth\/launch\?t=\S+/g, "/auth/launch?t=[redactado]")
      }`,
    )
    throw error
  } finally {
    cdp?.close()
    if (browser) {
      try {
        browser.kill("SIGTERM")
      } catch { /* ya terminó */ }
      await browser.status
    }
    try {
      server.kill("SIGTERM")
    } catch { /* ya terminó */ }
    await server.status
    await Promise.all([outDone, errDone])
  }
}
class Cdp {
  private id = 0
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  event?: (message: any) => void
  errors: string[] = []
  private ws: WebSocket
  private constructor(ws: WebSocket) {
    this.ws = ws
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.method === "Runtime.exceptionThrown") {
        this.errors.push(msg.params.exceptionDetails.text)
      }
      if (msg.id) {
        const p = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        if (msg.error) p?.reject(new Error(JSON.stringify(msg.error)))
        else p?.resolve(msg.result)
      } else this.event?.(msg)
    }
  }
  static async connect(url: string) {
    const ws = new WebSocket(url)
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve()
      ws.onerror = () => reject(new Error("CDP WebSocket failed"))
    })
    return new Cdp(ws)
  }
  call(method: string, params: object = {}): Promise<any> {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async evaluate(expression: string) {
    const result = await this.call("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  close() {
    this.ws.close()
  }
}
try {
  for (const mode of ["web-basic", "web-a2ui"]) await run(mode)
  // La autodetección crea, importa y conecta sin intervención; el backend es común a los clientes.
  await run("web-basic", { detect: true })
  if (defects.length) {
    console.error(`\n${defects.length} defectos:\n${defects.join("\n")}`)
    Deno.exitCode = 1
  } else console.log("\nSmoke CDP completado")
} finally {
  await stub.shutdown()
  if (temp.includes("/rorqual-web-cdp-")) await Deno.remove(temp, { recursive: true })
  else console.error(`No se borra directorio temporal inesperado: ${temp}`)
}
