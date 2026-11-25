/**
 * Modo de mensajería falso para las pruebas del lanzador.
 *
 * No es Telegram ni una capacidad del producto: existe para probar que un modo de terceros monta
 * con los puertos del host, convierte un mensaje en un turno y se detiene sin dejar el poll vivo.
 * El transporte es `ports.fetch`; la prueba decide qué responde cada ruta.
 */
import type { Composition, LauncherPorts } from "../../src/contracts.ts"

type SessionStoreLike = {
  create: () => Promise<{ readonly id: string }>
  list?: () => Promise<readonly unknown[]>
}

type RunManagerLike = {
  start: (
    sessionId: string,
    text: string,
  ) => Promise<{ readonly done: Promise<{ readonly status: string; readonly answer?: string }> }>
}

type Update = {
  readonly update_id: number
  readonly message?: {
    readonly chat?: { readonly id?: string | number }
    readonly text?: string
  }
}

const MAX_TEXT = 4096

export const fakeMessagingMode: Composition<LauncherPorts> = {
  name: "fake-messaging",
  description: "Fake messaging mode for launcher tests",
  flags: [
    { name: "chat", kind: "string", description: "Authorized chat id" },
    { name: "api", kind: "string", description: "Base URL", default: "https://messaging.test" },
  ],
  validate(options) {
    if (typeof options.chat !== "string" || options.chat.length === 0) {
      throw new Error("--chat is required")
    }
  },
  ports: ["fetch"],
  provides: [],
  components: () => ["fake-messaging"],
  mount(_ctx, ports, options) {
    const fetch = ports.fetch
    if (typeof fetch !== "function") throw new Error("the host provides no fetch")
    const chatId = String(options.chat)
    const api = typeof options.api === "string" ? options.api : "https://messaging.test"
    return [{
      inject: ["sessionStore", "runManager"],
      provide: [],
      apply: async function* (ctx) {
        const sessionStore = ctx.get("sessionStore") as SessionStoreLike | undefined
        const runManager = ctx.get("runManager") as RunManagerLike | undefined
        if (sessionStore === undefined || runManager === undefined) {
          throw new Error("the root tree does not publish sessionStore/runManager")
        }
        const controller = new AbortController()
        const sessions = new Map<string, string>()
        const poll = (async () => {
          try {
            const response = await fetch(`${api}/updates`, {
              signal: controller.signal,
            })
            if (!response.ok) throw new Error(`messaging updates: HTTP ${response.status}`)
            const payload = await response.json() as { readonly updates?: readonly Update[] }
            for (const update of payload.updates ?? []) {
              const message = update.message
              if (message === undefined || typeof message.text !== "string") continue
              const chat = String(message.chat?.id)
              if (chat !== chatId) continue
              let sessionId = sessions.get(chat)
              if (sessionId === undefined) {
                const session = await sessionStore.create()
                sessionId = session.id
                sessions.set(chat, sessionId)
              }
              const run = await runManager.start(sessionId, message.text)
              const result = await run.done
              const text = result.status === "completed"
                ? (result.answer ?? "").slice(0, MAX_TEXT)
                : `(the run ${result.status})`
              await fetch(`${api}/send`, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ chat, text }),
                signal: controller.signal,
              })
            }
          } catch (error) {
            if (!controller.signal.aborted) {
              ports.output(`messaging: ${error instanceof Error ? error.message : String(error)}`)
            }
          }
          // El poll real espera; el abort del stop lo desbloquea.
          await new Promise<void>((resolve) => {
            if (controller.signal.aborted) {
              resolve()
              return
            }
            controller.signal.addEventListener("abort", () => resolve(), { once: true })
          })
        })()
        yield () => {
          controller.abort()
          return poll.catch(() => {})
        }
      },
    }]
  },
}
