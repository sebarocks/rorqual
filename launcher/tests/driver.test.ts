/** Driver por señal: arranca el bucle y cierra con la señal del host (M15.2). */
import { assertEquals } from "@std/assert"
import { signalDriver } from "../src/driver.ts"
import type { Handle } from "../src/contracts.ts"
import { basePorts, rootOptions } from "./support/fakes.ts"
import { compose } from "../src/compose.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { parse } from "../src/args.ts"

async function serveHandle(): Promise<Handle> {
  const parsed = parse(["serve", "--anonymous"], defaultModes())
  if (parsed.kind !== "selection") throw new Error("expected selection")
  return await compose(defaultModes(), parsed.selection, basePorts({ serve: null }), rootOptions())
}

Deno.test("signalDriver: espera a la señal cuando el modo no tiene bucle", async () => {
  const handle = await serveHandle()
  const controller = new AbortController()
  const done = signalDriver(handle, controller.signal)
  controller.abort()
  await done
  await handle.stop()
})

Deno.test("signalDriver: termina cuando el bucle del modo termina", async () => {
  const parsed = parse(["repl"], defaultModes())
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(
    defaultModes(),
    parsed.selection,
    basePorts({ stdin: () => (async function* () {})() }),
    rootOptions(),
  )
  let started = false
  const startedHandle: Handle = {
    ...handle,
    start: () => {
      started = true
      return Promise.resolve()
    },
  }
  await signalDriver(startedHandle, new AbortController().signal)
  assertEquals(started, true)
  await handle.stop()
})
