/**
 * Assets de los paquetes web: composición, conflicto y paridad con los archivos (D317, D318).
 *
 * Tres paquetes declaran sus tablas sin solaparse: `@rorqual/webui` aporta los compartidos de
 * `/lib/*`, `@rorqual/web-basic` el cliente de `/` y `@rorqual/web-a2ui` el cliente de `/a2ui/`.
 * Estas pruebas cubren la ausencia de duplicación, el conflicto cerrado, la CSP y la paridad del
 * mapa generado con los archivos fuente.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { createWebAssetHandler, mergeWebAssets, type WebAsset } from "@rorqual/harness"
import { assets as a2uiAssets } from "../a2ui/mod.ts"
import { assets as basicAssets } from "../basic/mod.ts"
import { assets as uiAssets } from "../ui/mod.ts"

const UI = { name: "webui", assets: uiAssets } as const
const BASIC = { name: "web-basic", assets: basicAssets } as const
const A2UI = { name: "web-a2ui", assets: a2uiAssets } as const

function asset(route: string, body: string): WebAsset {
  return { route, file: route.slice(1), contentType: "text/plain; charset=utf-8", body }
}

Deno.test("assets: cada paquete declara rutas únicas y los tres se componen sin solaparse", () => {
  for (const set of [UI, BASIC, A2UI]) {
    const routes = set.assets.map((entry) => entry.route)
    assertEquals(new Set(routes).size, routes.length)
  }
  assert(UI.assets.some((entry) => entry.route === "/lib/streaming.js"))
  assert(UI.assets.some((entry) => entry.route === "/lib/api.js"))
  assert(BASIC.assets.some((entry) => entry.route === "/"))
  assert(A2UI.assets.some((entry) => entry.route === "/a2ui"))

  // D318: ni web-basic ni web-a2ui conservan copias de los compartidos de @rorqual/webui.
  const sharedRoutes = new Set(UI.assets.map((entry) => entry.route))
  for (const entry of BASIC.assets) {
    assert(!sharedRoutes.has(entry.route), `web-basic must not duplicate ${entry.route}`)
  }
  for (const entry of A2UI.assets) {
    assert(!sharedRoutes.has(entry.route), `web-a2ui must not duplicate ${entry.route}`)
  }

  const merged = mergeWebAssets([UI, BASIC, A2UI])
  assertEquals(merged.length, UI.assets.length + BASIC.assets.length + A2UI.assets.length)
  assertEquals(new Set(merged.map((entry) => entry.route)).size, merged.length)
})

Deno.test("assets: la misma ruta con cuerpos distintos falla cerrado y nombra el conflicto", () => {
  const error = assertThrows(
    () =>
      mergeWebAssets([
        { name: "web-basic", assets: [asset("/lib/api.js", "uno")] },
        { name: "web-a2ui", assets: [asset("/lib/api.js", "dos")] },
      ]),
    TypeError,
  )
  assert(error.message.includes("/lib/api.js"))
  assert(error.message.includes("web-basic"))
  assert(error.message.includes("web-a2ui"))
})

Deno.test("assets: una ruta repetida dentro del mismo paquete es un error de generación", () => {
  const error = assertThrows(
    () =>
      mergeWebAssets([
        { name: "web-basic", assets: [asset("/a.js", "uno"), asset("/a.js", "uno")] },
      ]),
    TypeError,
  )
  assert(error.message.includes("/a.js"))
})

Deno.test("assets: el handler sirve la tabla y responde 404 y 405", async () => {
  const handler = createWebAssetHandler(mergeWebAssets([BASIC]))
  const served = await handler(new Request("http://127.0.0.1:8787/app.js"))
  assertEquals(served.status, 200)
  assertEquals(served.headers.get("content-type"), "text/javascript; charset=utf-8")
  assert((await served.text()).includes("import"))

  const head = await handler(new Request("http://127.0.0.1:8787/", { method: "HEAD" }))
  assertEquals(head.status, 200)
  assertEquals(await head.text(), "")

  const missing = await handler(new Request("http://127.0.0.1:8787/no-existe.js"))
  assertEquals(missing.status, 404)
  assertEquals(missing.headers.get("x-content-type-options"), "nosniff")

  // `/a2ui/` se normaliza a `/a2ui`, que es la ruta que declara el paquete.
  const a2ui = await createWebAssetHandler(mergeWebAssets([A2UI]))(
    new Request("http://127.0.0.1:8787/a2ui/"),
  )
  assertEquals(a2ui.status, 200)
  assert((await a2ui.text()).toLowerCase().includes("<!doctype html>"))

  const method = await handler(new Request("http://127.0.0.1:8787/", { method: "POST" }))
  assertEquals(method.status, 405)
})

Deno.test("assets: la CSP es de mismo origen y no abre destinos externos", async () => {
  const handler = createWebAssetHandler(mergeWebAssets([BASIC]))
  const response = await handler(new Request("http://127.0.0.1:8787/"))
  const csp = response.headers.get("content-security-policy") ?? ""
  assert(csp.includes("default-src 'self'"))
  assert(csp.includes("connect-src 'self'"))
  assert(!csp.includes("*"))
})

Deno.test("assets: el mapa generado coincide con los archivos de su paquete", async () => {
  for (const [directory, set] of [["ui", UI], ["basic", BASIC], ["a2ui", A2UI]] as const) {
    for (const entry of set.assets) {
      const body = await readSource(`../${directory}/${entry.file}`)
      assertEquals(body, entry.body, `${directory}/${entry.file} is stale; run generate:web`)
    }
  }
})

Deno.test("assets: el núcleo A2UI del lanzador es idéntico al del cliente", async () => {
  for (
    const file of [
      "binding.js",
      "catalog.js",
      "protocol.js",
      "surface.js",
      "snapshot.js",
      "tree.js",
    ]
  ) {
    const client = await readSource(`../a2ui/lib/a2ui/${file}`)
    const server = await readSource(`../../launcher/src/a2ui/lib/a2ui/${file}`)
    assertEquals(
      server,
      client,
      `launcher/src/a2ui/lib/a2ui/${file} is stale; run generate:web`,
    )
  }
})

Deno.test("assets: los shells importan solo rutas /lib/* que sirve la tabla con @rorqual/webui", () => {
  const a2uiApp = a2uiAssets.find((entry) => entry.file === "app.js")
  if (a2uiApp === undefined) throw new Error("web-a2ui must ship app.js")
  const a2uiRoutes = new Set(mergeWebAssets([UI, A2UI]).map((entry) => entry.route))
  const a2uiImports = [...a2uiApp.body.matchAll(/from\s+"(\/lib\/[^"]+)"/g)].map((match) =>
    match[1]!
  )
  assert(a2uiImports.length > 0, "the a2ui shell must import its shared layer")
  for (const route of a2uiImports) {
    assert(a2uiRoutes.has(route), `${route} is imported by a2ui app.js but not served`)
  }

  const basicApp = basicAssets.find((entry) => entry.file === "app.js")
  if (basicApp === undefined) throw new Error("web-basic must ship app.js")
  const basicRoutes = new Set(mergeWebAssets([UI, BASIC]).map((entry) => entry.route))
  const basicImports = [...basicApp.body.matchAll(/from\s+"(\.\/lib\/[^"]+)"/g)].map((match) =>
    match[1]!.slice(1)
  )
  assert(basicImports.length > 0, "the basic shell must import its lib modules")
  for (const route of basicImports) {
    assert(basicRoutes.has(route), `${route} is imported by basic app.js but not served`)
  }
})

/**
 * Lee un archivo del cliente sin depender de permisos de Deno.
 *
 * Deno lo importa como texto —no hace falta `--allow-read`— y Node lo lee del disco con su API, que
 * es la que usa el runner de la suite compartida.
 */
async function readSource(relative: string): Promise<string> {
  const url = new URL(relative, import.meta.url)
  // El runner de Node instala un `Deno.test` de shim, así que «existe Deno» no distingue runtimes.
  const node =
    (globalThis as { readonly process?: { readonly versions?: { readonly node?: string } } })
      .process?.versions?.node
  if (node === undefined) {
    const module = await import(url.href, { with: { type: "text" } })
    return module.default as string
  }
  const { readFile } = await import("node:fs/promises")
  return await readFile(url, "utf8")
}
