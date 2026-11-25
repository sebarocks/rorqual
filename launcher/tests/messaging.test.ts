/**
 * Pruebas del contrato de un modo de mensajería (B.4).
 *
 * El modo falso de `support/messaging-mode.ts` se monta como un modo de terceros: cada mensaje del
 * chat autorizado se convierte en un turno de una sesión y la respuesta vuelve por el puerto
 * `fetch`. No hay webhook ni puerto abierto; el `stop` del handle corta el poll.
 */
import { assertEquals } from "@std/assert"
import { compose } from "../src/compose.ts"
import { basePorts, rootOptions } from "./support/fakes.ts"
import { fakeMessagingMode } from "./support/messaging-mode.ts"

function json(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  })
}

Deno.test("modo de mensajería: un mensaje del chat autorizado es un turno y la respuesta vuelve", async () => {
  let resolveSent: (body: Record<string, unknown>) => void = () => {}
  const sent = new Promise<Record<string, unknown>>((resolve) => {
    resolveSent = resolve
  })
  const calls: string[] = []
  const fakeFetch: typeof globalThis.fetch = (input, init) => {
    const url = String(input)
    calls.push(url)
    if (url.endsWith("/updates")) {
      return Promise.resolve(json({
        updates: [{
          update_id: 1,
          message: { chat: { id: 42 }, text: "hola" },
        }],
      }))
    }
    if (url.endsWith("/send")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>
      resolveSent(body)
      return Promise.resolve(json({ ok: true }))
    }
    return Promise.resolve(json({ ok: false }, 404))
  }
  const modes = new Map([["fake-messaging", fakeMessagingMode]])
  const selection = {
    v: 2 as const,
    mode: "fake-messaging",
    root: {},
    options: { chat: "42", api: "https://messaging.test" },
    source: { kind: "argv" as const },
    composition: "default",
  }
  const handle = await compose(
    modes,
    selection,
    basePorts({ fetch: fakeFetch }),
    rootOptions(),
    {},
  )
  try {
    const body = await Promise.race([
      sent,
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error("the mode did not send a reply in time")), 5000)
      }),
    ])
    assertEquals(body.chat, "42")
    assertEquals(body.text, "eco: hola")
    assertEquals(calls.some((url) => url.endsWith("/updates")), true)
    assertEquals(calls.some((url) => url.endsWith("/send")), true)
  } finally {
    await handle.stop()
  }
})

Deno.test("modo de mensajería: un chat distinto se ignora y no crea sesión", async () => {
  let sent = false
  const fakeFetch: typeof globalThis.fetch = (input) => {
    const url = String(input)
    if (url.endsWith("/updates")) {
      return Promise.resolve(json({
        updates: [{
          update_id: 1,
          message: { chat: { id: 99 }, text: "hola" },
        }],
      }))
    }
    if (url.endsWith("/send")) {
      sent = true
      return Promise.resolve(json({ ok: true }))
    }
    return Promise.resolve(json({ ok: false }, 404))
  }
  const modes = new Map([["fake-messaging", fakeMessagingMode]])
  const selection = {
    v: 2 as const,
    mode: "fake-messaging",
    root: {},
    options: { chat: "42", api: "https://messaging.test" },
    source: { kind: "argv" as const },
    composition: "default",
  }
  const handle = await compose(
    modes,
    selection,
    basePorts({ fetch: fakeFetch }),
    rootOptions(),
    {},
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
