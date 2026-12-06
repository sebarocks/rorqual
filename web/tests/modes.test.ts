/**
 * Modos web como addons: enlace de lanzamiento, cookie y cliente propio (D312).
 *
 * Los dos clientes dejaron de vivir en el lanzador; son paquetes que exportan su modo y sus assets.
 * Estas pruebas montan los modos con puertos falsos para comprobar que su comportamiento no cambió.
 */
import { assert, assertEquals } from "@std/assert"
import {
  compose,
  type Composition,
  defaultModes,
  type LauncherPorts,
  parse,
} from "@rorqual/launcher"
import { basePorts, fakeServe, rootOptions } from "../../launcher/tests/support/fakes.ts"
import { mode as webA2uiComposition } from "../a2ui/mod.ts"
import { mode as webBasicComposition } from "../basic/mod.ts"

const registry = new Map<string, Composition<LauncherPorts>>(defaultModes())
registry.set(webBasicComposition.name, webBasicComposition)
registry.set(webA2uiComposition.name, webA2uiComposition)

function selectionFor(argv: readonly string[]) {
  const parsed = parse(argv, registry)
  if (parsed.kind !== "selection") throw new Error(`expected selection, got ${parsed.kind}`)
  return parsed.selection
}

Deno.test("web-basic: el enlace de lanzamiento deja la cookie y sirve el cliente", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: () => Promise.resolve(new Response("<html>shell</html>")),
  })
  const parsed = parse(["web-basic", "--token", "secreto"], registry)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(registry, parsed.selection, ports, rootOptions(), parsed.secrets)

  // El proceso imprime el enlace de lanzamiento con el puerto real, no el token del operador.
  const launchLine = ports.lines.find((line) => line.includes("/auth/launch?t="))
  assert(launchLine !== undefined)
  const launchUrl = new URL(launchLine)
  const launchToken = launchUrl.searchParams.get("t") ?? ""
  assert(launchToken.length > 0)
  assertEquals(ports.lines.some((line) => line.includes("secreto")), false)

  const shell = await server.fetch(8787, new Request("http://127.0.0.1:8787/"))
  assertEquals(shell.status, 200)
  assert((await shell.text()).includes("<html>shell</html>"))

  // Sin cookie ni bearer, la API deniega (la identidad es cookie).
  const denied = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", { method: "POST" }),
  )
  assertEquals(denied.status, 401)

  // El enlace deja la cookie y redirige al cliente; el token del operador no viaja en la URL.
  const launched = await server.fetch(8787, new Request(launchLine))
  assertEquals(launched.status, 302)
  assertEquals(launched.headers.get("location"), "/")
  const cookie = launched.headers.get("set-cookie") ?? ""
  assert(cookie.includes("rorqual_token=secreto"))
  assert(cookie.includes("HttpOnly"))
  assert(cookie.includes("SameSite=Strict"))

  // Es de un solo uso: el mismo enlace ya no vale.
  const reused = await server.fetch(8787, new Request(launchLine))
  assertEquals(reused.status, 401)
  assert((await reused.text()).includes("ya se usó"))

  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", {
      method: "POST",
      headers: { cookie: "rorqual_token=secreto" },
    }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("web-basic: --anonymous admite sin cookie y no imprime enlace de lanzamiento", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: () => Promise.resolve(new Response("<html>shell</html>")),
  })
  const handle = await compose(
    registry,
    selectionFor(["web-basic", "--anonymous"]),
    ports,
    rootOptions(),
  )
  assertEquals(ports.lines.some((line) => line.includes("/auth/launch")), false)
  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", { method: "POST" }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("web-a2ui: sirve su shell, redirige la raíz y publica el catálogo", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: (request) => {
      const path = new URL(request.url).pathname
      if (path === "/a2ui" || path === "/a2ui/") {
        return Promise.resolve(
          new Response("<html>a2ui</html>", { headers: { "content-type": "text/html" } }),
        )
      }
      return Promise.resolve(new Response("not found", { status: 404 }))
    },
  })
  const handle = await compose(
    registry,
    selectionFor(["web-a2ui", "--anonymous"]),
    ports,
    rootOptions(),
  )
  try {
    // El enlace de lanzamiento aterriza en `/`; el modo lo manda a su shell.
    const root = await server.fetch(8787, new Request("http://127.0.0.1:8787/"))
    assertEquals(root.status, 302)
    assertEquals(root.headers.get("location"), "/a2ui/")

    const shell = await server.fetch(8787, new Request("http://127.0.0.1:8787/a2ui/"))
    assertEquals(shell.status, 200)
    assert((await shell.text()).includes("<html>a2ui</html>"))

    const catalog = await server.fetch(
      8787,
      new Request("http://127.0.0.1:8787/a2ui/catalog.json"),
    )
    assertEquals(catalog.status, 200)
    const body = await catalog.json() as { readonly catalogId?: string }
    assertEquals(body.catalogId, "rorqual.dev:a2ui-kit@1")

    // Ruta de SPA desconocida: el fallback del modo sirve su shell, no el del modo web-basic.
    const spa = await server.fetch(8787, new Request("http://127.0.0.1:8787/a2ui/ruta"))
    assertEquals(spa.status, 200)
    assert((await spa.text()).includes("<html>a2ui</html>"))
  } finally {
    await handle.stop()
  }
})
