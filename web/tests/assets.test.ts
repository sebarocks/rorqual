/**
 * Assets de los paquetes web: composición, conflicto y paridad con los archivos (D312).
 *
 * Dos paquetes declaran sus tablas: `web-basic` el cliente de `/` y `web-a2ui` su cliente de
 * `/a2ui/` más una copia de la porción compartida de `/lib/*`. El arnés compone las dos y falla si
 * la misma ruta tiene cuerpos distintos. Estas pruebas cubren lo que no se ve en el navegador y la
 * paridad del mapa generado con los archivos que lo originan.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import { createWebAssetHandler, mergeWebAssets, type WebAsset } from "@rorqual/harness"
import { assets as a2uiAssets } from "../a2ui/mod.ts"
import { assets as basicAssets } from "../basic/mod.ts"

const BASIC = { name: "web-basic", assets: basicAssets } as const
const A2UI = { name: "web-a2ui", assets: a2uiAssets } as const

function asset(route: string, body: string): WebAsset {
  return { route, file: route.slice(1), contentType: "text/plain; charset=utf-8", body }
}

Deno.test("assets: cada paquete declara rutas únicas y las dos tablas se componen", () => {
  for (const set of [BASIC, A2UI]) {
    const routes = set.assets.map((entry) => entry.route)
    assertEquals(new Set(routes).size, routes.length)
  }
  assert(BASIC.assets.some((entry) => entry.route === "/"))
  assert(A2UI.assets.some((entry) => entry.route === "/a2ui"))
  assert(BASIC.assets.some((entry) => entry.route === "/lib/streaming.js"))
  assert(A2UI.assets.some((entry) => entry.route === "/lib/streaming.js"))

  const merged = mergeWebAssets([BASIC, A2UI])
  assertEquals(merged.filter((entry) => entry.route === "/lib/api.js").length, 1)
  assertEquals(new Set(merged.map((entry) => entry.route)).size, merged.length)
  // Cada tabla funciona sola: instalar solo un cliente sirve sus assets y su copia de `/lib/*`.
  assert(mergeWebAssets([A2UI]).some((entry) => entry.route === "/lib/sse.js"))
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
  assert(error.message.includes("@rorqual/webui"))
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
  for (const [directory, set] of [["basic", BASIC], ["a2ui", A2UI]] as const) {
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

Deno.test("assets: la copia de /lib/* de a2ui es idéntica a la de basic", () => {
  const basic = new Map(basicAssets.map((entry) => [entry.route, entry.body]))
  const shared = a2uiAssets.filter((entry) => entry.route.startsWith("/lib/"))
  assert(shared.length > 0, "web-a2ui must include its copy of /lib/*")
  for (const entry of shared) {
    assertEquals(
      entry.body,
      basic.get(entry.route),
      `${entry.route} differs between web-basic and web-a2ui`,
    )
  }
})

Deno.test("assets: el shell de a2ui importa solo rutas /lib/* que el paquete sirve", () => {
  const app = a2uiAssets.find((entry) => entry.file === "app.js")
  if (app === undefined) throw new Error("web-a2ui must ship app.js")
  const routes = new Set(a2uiAssets.map((entry) => entry.route))
  const imports = [...app.body.matchAll(/from\s+"(\/lib\/[^"]+)"/g)].map((match) => match[1]!)
  assert(imports.length > 0, "the a2ui shell must import its shared layer")
  for (const route of imports) {
    assert(routes.has(route), `${route} is imported by app.js but not served by web-a2ui`)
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
