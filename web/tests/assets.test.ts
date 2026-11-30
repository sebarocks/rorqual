/**
 * Catálogo de assets del cliente web (M19).
 *
 * Los tres arneses sirven el mismo cliente y comparten una sola lista. Estas pruebas cubren lo que
 * no se ve en el navegador: que la tabla falle cerrado cuando a un host le falta un archivo, que el
 * handler responda 404/405 sin abrir el shell y que la CSP no abra destinos externos.
 *
 * La coherencia entre los imports de `app.js` y las rutas servidas se comprueba en `smoke:web`,
 * que sí tiene el texto del cliente delante.
 */
import { assert, assertEquals, assertThrows } from "@std/assert"
import {
  ASSET_ENTRIES,
  assetFiles,
  assetHandler,
  assetTableFromTexts,
} from "../../hosts/shared/assets.ts"

const texts = (): Record<string, string> =>
  Object.fromEntries(assetFiles().map((file) => [file, `body:${file}`]))

Deno.test("assets: el catálogo no repite rutas y cada archivo tiene entrada", () => {
  const routes = ASSET_ENTRIES.map((entry) => entry.route)
  assertEquals(new Set(routes).size, routes.length)
  for (const file of assetFiles()) {
    assert(ASSET_ENTRIES.some((entry) => entry.file === file))
  }
  assert(ASSET_ENTRIES.some((entry) => entry.route === "/lib/streaming.js"))
})

Deno.test("assets: la tabla falla si al host le falta un archivo del catálogo", () => {
  const incomplete = texts()
  delete incomplete["basic/lib/streaming.js"]
  const error = assertThrows(() => assetTableFromTexts(incomplete), TypeError)
  assert(error.message.includes("basic/lib/streaming.js"))
})

Deno.test("assets: la tabla falla si el host declara un archivo que el catálogo no sirve", () => {
  const error = assertThrows(
    () => assetTableFromTexts({ ...texts(), "basic/lib/olvidado.js": "x" }),
    TypeError,
  )
  assert(error.message.includes("basic/lib/olvidado.js"))
})

Deno.test("assets: el handler sirve la tabla y responde 404 y 405", async () => {
  const handler = assetHandler(() => assetTableFromTexts(texts()))
  const served = await handler(new Request("http://127.0.0.1:8787/app.js"))
  assertEquals(served.status, 200)
  assertEquals(served.headers.get("content-type"), "text/javascript; charset=utf-8")
  assertEquals(await served.text(), "body:basic/app.js")

  const head = await handler(new Request("http://127.0.0.1:8787/", { method: "HEAD" }))
  assertEquals(head.status, 200)
  assertEquals(await head.text(), "")

  const missing = await handler(new Request("http://127.0.0.1:8787/no-existe.js"))
  assertEquals(missing.status, 404)
  assertEquals(missing.headers.get("x-content-type-options"), "nosniff")

  // El cliente `a2ui` se sirve bajo su prefijo; `/a2ui/` se normaliza a `/a2ui`.
  const a2ui = await handler(new Request("http://127.0.0.1:8787/a2ui/"))
  assertEquals(a2ui.status, 200)
  assertEquals(await a2ui.text(), "body:a2ui/index.html")

  const method = await handler(new Request("http://127.0.0.1:8787/", { method: "POST" }))
  assertEquals(method.status, 405)
})

Deno.test("assets: la CSP es de mismo origen y no abre destinos externos", async () => {
  const handler = assetHandler(() => assetTableFromTexts(texts()))
  const response = await handler(new Request("http://127.0.0.1:8787/"))
  const csp = response.headers.get("content-security-policy") ?? ""
  assert(csp.includes("default-src 'self'"))
  assert(csp.includes("connect-src 'self'"))
  assert(!csp.includes("*"))
})
