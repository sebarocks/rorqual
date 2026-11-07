/** Ciclo de `launch`: presentación, códigos de salida y entrega al driver (M15.1). */
import { assertEquals } from "@std/assert"
import { launch } from "../src/launch.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { basePorts, rootOptions, scriptedStdin } from "./support/fakes.ts"

const registry = defaultModes()
const common = { host: "test", version: "0.1.0", registry, root: rootOptions() }

const unreachable = () => {
  throw new Error("the driver must not run")
}

Deno.test("launch: --version imprime host y versión", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--version"], ports, driver: unreachable }), 0)
  assertEquals(ports.lines, ["test 0.1.0"])
})

Deno.test("launch: --help lista los modos y los flags del lanzador", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--help"], ports, driver: unreachable }), 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("Modos:"), true)
  assertEquals(text.includes("repl"), true)
  assertEquals(text.includes("--sessions"), true)
})

Deno.test("launch: la ayuda de un modo muestra sus flags y componentes", async () => {
  const ports = basePorts()
  assertEquals(
    await launch({ ...common, argv: ["serve", "--help"], ports, driver: unreachable }),
    0,
  )
  const text = ports.lines.join("\n")
  assertEquals(text.includes("Opciones:"), true)
  assertEquals(text.includes("--no-sse"), true)
  assertEquals(text.includes("Componentes: http, sse"), true)
})

Deno.test("launch: --list-modes ordena y describe", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["--list-modes"], ports, driver: unreachable }), 0)
  const text = ports.lines.join("\n")
  assertEquals(text.startsWith("repl"), true)
  assertEquals(text.includes("serve"), true)
})

Deno.test("launch: --show redacta secretos y no monta", async () => {
  const ports = basePorts()
  const code = await launch({
    ...common,
    argv: ["--show", "serve", "--token", "s3cr3t"],
    ports,
    driver: unreachable,
  })
  assertEquals(code, 0)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("selección v1"), true)
  assertEquals(text.includes("modo: serve"), true)
  assertEquals(text.includes("<redactado>"), true)
  assertEquals(text.includes("s3cr3t"), false)
  assertEquals(text.includes("componentes: http, sse"), true)
})

Deno.test("launch: un modo desconocido devuelve 2 y nombra el host", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: ["nope"], ports, driver: unreachable }), 2)
  const text = ports.lines.join("\n")
  assertEquals(text.includes("test:"), true)
  assertEquals(text.includes("unknown mode"), true)
  assertEquals(text.includes("Modos:"), true)
})

Deno.test("launch: sin argumentos es error de uso", async () => {
  const ports = basePorts()
  assertEquals(await launch({ ...common, argv: [], ports, driver: unreachable }), 2)
})

Deno.test("launch: el driver arranca el modo y el cierre se ejecuta", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/quit"]) })
  let started = false
  const code = await launch({
    ...common,
    argv: ["repl"],
    ports,
    driver: async (handle) => {
      started = true
      await handle.start?.()
    },
  })
  assertEquals(code, 0)
  assertEquals(started, true)
  assertEquals(ports.lines.some((line) => line.includes("Rorqual CLI")), true)
})

Deno.test("launch: la señal del host llega al driver", async () => {
  const controller = new AbortController()
  const ports = basePorts({ serve: null })
  let seen: AbortSignal | undefined
  const code = await launch({
    ...common,
    argv: ["serve"],
    ports,
    signal: controller.signal,
    driver: (_handle, signal) => {
      seen = signal
      return Promise.resolve()
    },
  })
  assertEquals(code, 0)
  assertEquals(seen, controller.signal)
})

Deno.test("launch: un fallo del driver devuelve 1 y cierra", async () => {
  const ports = basePorts({ serve: null })
  const code = await launch({
    ...common,
    argv: ["serve"],
    ports,
    driver: () => Promise.reject(new Error("boom")),
  })
  assertEquals(code, 1)
  assertEquals(ports.lines.join("\n").includes("test: boom"), true)
})

Deno.test("launch: un fallo de composición devuelve 1 y nombra el host", async () => {
  const ports = basePorts()
  const code = await launch({ ...common, argv: ["serve"], ports, driver: unreachable })
  assertEquals(code, 1)
  assertEquals(
    ports.lines.join("\n").includes('test: mode "serve" requires the "serve" port'),
    true,
  )
})
