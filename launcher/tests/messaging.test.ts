/**
 * Pruebas del modo de mensajería por long polling (B.4).
 *
 * El modo de referencia de `examples/modes/telegram.ts` se monta como un modo de terceros: cada
 * mensaje del chat autorizado se convierte en un turno de una sesión y la respuesta vuelve al chat.
 * No hay webhook ni puerto abierto; la red es el puerto `fetch` del host y el `stop` del handle corta
 * el long poll.
 */
import { assertEquals } from "@std/assert"
import telegramMode from "../../examples/modes/telegram.ts"
import type { Composition, LauncherPorts } from "../src/contracts.ts"
import { compose } from "../src/compose.ts"
import { basePorts, rootOptions } from "./support/fakes.ts"

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  })
}

Deno.test("telegram: un mensaje del chat autorizado es un turno y la respuesta vuelve", async () => {
  let delivered = false
  let resolveSent: (body: Record<string, unknown>) => void = () => {}
  const sent = new Promise<Record<string, unknown>>((resolve) => {
    resolveSent = resolve
  })
  const calls: string[] = []
  const fakeFetch: typeof globalThis.fetch = (input, init) => {
    const url = String(input)
    calls.push(url)
    if (url.includes("/getUpdates")) {
      if (!delivered) {
        delivered = true
        return Promise.resolve(json({
          ok: true,
          result: [{
            update_id: 1,
            message: { chat: { id: 42 }, text: "hola" },
          }],
        }))
      }
      // El long poll se queda esperando; el abort del stop lo desbloquea.
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
        }, { once: true })
      })
    }
    if (url.includes("/sendMessage")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      resolveSent(body)
      return Promise.resolve(json({ ok: true, result: { message_id: 1 } }))
    }
    return Promise.resolve(json({ ok: false }, 404))
  }
  const modes = new Map([["telegram", telegramMode as unknown as Composition<LauncherPorts>]])
  const selection = {
    v: 2 as const,
    mode: "telegram",
    root: {},
    options: { chat: "42", timeout: 1, api: "https://telegram.test" },
    source: { kind: "argv" as const },
    composition: "default",
  }
  const ports = basePorts({ fetch: fakeFetch })
  const handle = await compose(
    modes,
    selection,
    ports,
    rootOptions(),
    { token: "T" },
  )
  try {
    const body = await Promise.race([
      sent,
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("telegram did not send a reply in time")), 5000)
      }),
    ])
    assertEquals(body.chat_id, "42")
    assertEquals(body.text, "eco: hola")
    assertEquals(calls.some((url) => url.includes("/botT/getUpdates")), true)
    assertEquals(calls.some((url) => url.includes("/botT/sendMessage")), true)
  } finally {
    await handle.stop()
  }
})

Deno.test("telegram: un chat distinto se ignora y no crea sesión", async () => {
  let delivered = false
  let sent = false
  const fakeFetch: typeof globalThis.fetch = (input, init) => {
    const url = String(input)
    if (url.includes("/getUpdates")) {
      if (!delivered) {
        delivered = true
        return Promise.resolve(json({
          ok: true,
          result: [{
            update_id: 1,
            message: { chat: { id: 99 }, text: "hola" },
          }],
        }))
      }
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
        }, { once: true })
      })
    }
    if (url.includes("/sendMessage")) {
      sent = true
      return Promise.resolve(json({ ok: true, result: {} }))
    }
    return Promise.resolve(json({ ok: false }, 404))
  }
  const modes = new Map([["telegram", telegramMode as unknown as Composition<LauncherPorts>]])
  const selection = {
    v: 2 as const,
    mode: "telegram",
    root: {},
    options: { chat: "42", timeout: 1, api: "https://telegram.test" },
    source: { kind: "argv" as const },
    composition: "default",
  }
  const handle = await compose(
    modes,
    selection,
    basePorts({ fetch: fakeFetch }),
    rootOptions(),
    { token: "T" },
  )
  try {
    // El ciclo del modo no crea sesión ni contesta al chat ajeno; se le da un turno de planificador.
    await new Promise((resolve) => setTimeout(resolve, 100))
    assertEquals(sent, false)
    const store = handle.ctx.get("sessionStore") as
      | { list(): Promise<readonly unknown[]> }
      | undefined
    assertEquals((await store?.list())?.length ?? 0, 0)
  } finally {
    await handle.stop()
  }
})
