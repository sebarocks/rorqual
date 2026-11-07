/** Modos `repl` y `serve` de extremo a extremo con puertos falsos (M15.1). */
import { assertEquals, assertRejects } from "@std/assert"
import { parse } from "../src/args.ts"
import { compose } from "../src/compose.ts"
import { LauncherError } from "../src/errors.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { serveComposition } from "../src/modes/serve.ts"
import type { Composition, LauncherPorts, Selection } from "../src/contracts.ts"
import { basePorts, fakeServe, printedToken, rootOptions, scriptedStdin } from "./support/fakes.ts"

const registry = defaultModes()

function selectionFor(
  argv: readonly string[],
  modes: ReadonlyMap<string, Composition<LauncherPorts>> = registry,
): Selection {
  const parsed = parse(argv, modes)
  if (parsed.kind !== "selection") throw new Error(`expected selection, got ${parsed.kind}`)
  return parsed.selection
}

function launcherFailure(error: unknown): LauncherError {
  if (error instanceof LauncherError) return error
  throw error
}

Deno.test("repl: crea una sesión y sale con /quit", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/new", "/quit"]) })
  const handle = await compose(registry, selectionFor(["repl"]), ports, rootOptions())
  await handle.start?.()
  const text = ports.lines.join("\n")
  assertEquals(text.includes("Rorqual CLI"), true)
  assertEquals(text.includes("Created session"), true)
  await handle.stop()
})

Deno.test("serve: genera un token cuando no se pasa --token", async () => {
  const server = fakeServe()
  const ports = basePorts({ serve: server.serve })
  const handle = await compose(registry, selectionFor(["serve"]), ports, rootOptions())
  const token = printedToken(ports.lines)
  assertEquals(token?.length, 64)

  const health = await server.fetch(8787, new Request("http://rorqual.test/health"))
  assertEquals(health.status, 200)
  const denied = await server.fetch(
    8787,
    new Request("http://rorqual.test/sessions", { method: "POST" }),
  )
  assertEquals(denied.status, 401)
  const created = await server.fetch(
    8787,
    new Request("http://rorqual.test/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("serve: --token no se imprime y autentica", async () => {
  const server = fakeServe()
  const ports = basePorts({ serve: server.serve })
  const parsed = parse(["serve", "--token", "secreto"], registry)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(registry, parsed.selection, ports, rootOptions(), parsed.secrets)
  assertEquals(printedToken(ports.lines), undefined)
  const created = await server.fetch(
    8787,
    new Request("http://rorqual.test/sessions", {
      method: "POST",
      headers: { authorization: "Bearer secreto" },
    }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("serve: --anonymous desactiva la autenticación", async () => {
  const server = fakeServe()
  const ports = basePorts({ serve: server.serve })
  const handle = await compose(
    registry,
    selectionFor(["serve", "--anonymous"]),
    ports,
    rootOptions(),
  )
  assertEquals(printedToken(ports.lines), undefined)
  const created = await server.fetch(
    8787,
    new Request("http://rorqual.test/sessions", { method: "POST" }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("serve: --no-sse no monta el stream", async () => {
  const selection = selectionFor(["serve", "--no-sse", "--anonymous"])
  assertEquals(serveComposition.components(selection.options), ["http"])
  const server = fakeServe()
  const handle = await compose(
    registry,
    selection,
    basePorts({ serve: server.serve }),
    rootOptions(),
  )
  const health = await server.fetch(8787, new Request("http://rorqual.test/health"))
  assertEquals(health.status, 200)
  await handle.stop()
})

Deno.test("serve: --ui exige el puerto assets", async () => {
  const error = launcherFailure(
    await assertRejects(() =>
      compose(
        registry,
        selectionFor(["serve", "--ui", "--anonymous"]),
        basePorts({ serve: fakeServe().serve }),
        rootOptions(),
      )
    ),
  )
  assertEquals(error.code, "missing_port")
  assertEquals(error.message.includes("assets"), true)
})

Deno.test("serve: --ui sirve assets en su puerto", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: () => Promise.resolve(new Response("asset")),
  })
  const selection = selectionFor(["serve", "--ui", "--anonymous"])
  assertEquals(serveComposition.components(selection.options), ["http", "sse", "assets"])
  const handle = await compose(registry, selection, ports, rootOptions())
  const asset = await server.fetch(8788, new Request("http://rorqual.test/"))
  assertEquals(await asset.text(), "asset")
  const health = await server.fetch(8787, new Request("http://rorqual.test/health"))
  assertEquals(health.status, 200)
  assertEquals(ports.lines.some((line) => line.includes("Rorqual UI on")), true)
  await handle.stop()
})
