// @ts-nocheck -- el modo instalado no lleva imports y no se tipa a propósito
/**
 * Modo de mensajería por Telegram, como referencia de un modo de terceros (B.4).
 *
 * Es un módulo sin imports: el `install_extension` del perfil lo guarda como árbol y el lanzador lo
 * importa al arrancar. Cada mensaje del chat autorizado se convierte en un turno de una sesión del
 * perfil; la respuesta vuelve al chat. Usa **long polling** (`getUpdates` con `timeout`), no
 * webhooks: no abre un puerto ni necesita una URL pública.
 *
 * Privilegio: corre in-process con el poder del proceso (D216). El `--chat` es la allowlist: los
 * demás chats se ignoran. El token es un flag `secret`: no entra en `Selection` ni en `--show`.
 *
 * Instalación (referencia):
 *
 * ```jsonc
 * // manifests/telegram.json
 * { "id": "telegram", "purpose": "Telegram messaging", "mount": "mode",
 *   "consumes": ["sessionStore", "runManager"], "provides": [],
 *   "source": "<contenido de este archivo>" }
 * ```
 *
 * `install_extension` lo instala, el perfil lo declara y `rorqual --profile <perfil> telegram
 * --chat <id> --token <token>` lo activa en el arranque siguiente (D214).
 */
const MAX_TEXT = 4096

export default {
  name: "telegram",
  description: "Telegram messaging by long polling (third-party mode example)",
  flags: [
    {
      name: "chat",
      kind: "string",
      description: "Id del chat autorizado; los demás se ignoran",
    },
    {
      name: "token",
      kind: "string",
      description: "Token del bot de Telegram (secreto)",
      secret: true,
    },
    {
      name: "timeout",
      kind: "number",
      description: "Segundos de long polling por consulta",
      default: 30,
    },
    {
      name: "api",
      kind: "string",
      description: "Base de la API; se cambia en pruebas",
      default: "https://api.telegram.org",
    },
  ],
  validate(options) {
    if (typeof options.chat !== "string" || options.chat.length === 0) {
      throw new Error("--chat is required")
    }
    if (
      options.timeout !== undefined && (typeof options.timeout !== "number" || options.timeout < 1)
    ) {
      throw new Error("--timeout must be a positive number")
    }
  },
  ports: ["fetch"],
  provides: [],
  components: () => ["telegram"],
  mount(_ctx, ports, options, secrets) {
    const token = typeof secrets.token === "string" ? secrets.token : ""
    if (token.length === 0) throw new Error("--token is required")
    if (typeof ports.fetch !== "function") throw new Error("the host provides no fetch")
    const chatId = String(options.chat)
    const timeout = typeof options.timeout === "number" ? options.timeout : 30
    const api = typeof options.api === "string" ? options.api : "https://api.telegram.org"
    return [{
      inject: ["sessionStore", "runManager"],
      provide: [],
      apply: async function* (ctx) {
        const sessionStore = ctx.get("sessionStore")
        const runManager = ctx.get("runManager")
        if (sessionStore === undefined || runManager === undefined) {
          throw new Error("the root tree does not publish sessionStore/runManager")
        }
        const controller = new AbortController()
        const sessions = new Map()
        let stopped = false
        let offset = 0
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
        const call = async (method, payload) => {
          const response = await ports.fetch(`${api}/bot${token}/${method}`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(payload),
            signal: controller.signal,
          })
          if (!response.ok) throw new Error(`telegram ${method}: HTTP ${response.status}`)
          return await response.json()
        }
        const reply = async (chat, text) => {
          const body = text.length === 0 ? "(the run produced no answer)" : text.slice(0, MAX_TEXT)
          await call("sendMessage", { chat_id: chat, text: body })
        }
        const poll = (async () => {
          while (!stopped) {
            let updates
            try {
              const response = await ports.fetch(
                `${api}/bot${token}/getUpdates?timeout=${timeout}&offset=${offset}`,
                {
                  method: "GET",
                  headers: { accept: "application/json" },
                  signal: controller.signal,
                },
              )
              if (!response.ok) throw new Error(`telegram getUpdates: HTTP ${response.status}`)
              const payload = await response.json()
              updates = Array.isArray(payload.result) ? payload.result : []
            } catch (error) {
              if (stopped || controller.signal.aborted) return
              ports.output(`telegram: ${error instanceof Error ? error.message : String(error)}`)
              await sleep(2000)
              continue
            }
            if (updates.length === 0) {
              // El long poll real ya esperó; una respuesta vacía inmediata (pruebas) no debe girar.
              await sleep(250)
              continue
            }
            for (const update of updates) {
              offset = Math.max(offset, Number(update.update_id) + 1)
              const message = update.message
              if (message === undefined || typeof message.text !== "string") continue
              const chat = String(message.chat?.id)
              if (chat !== chatId) continue
              try {
                let sessionId = sessions.get(chat)
                if (sessionId === undefined) {
                  const session = await sessionStore.create()
                  sessionId = session.id
                  sessions.set(chat, sessionId)
                }
                const run = await runManager.start(sessionId, message.text)
                const result = await run.done
                await reply(
                  chat,
                  result.status === "completed"
                    ? result.answer ?? ""
                    : `(the run ${result.status}${result.error ? `: ${result.error}` : ""})`,
                )
              } catch (error) {
                if (stopped) return
                ports.output(`telegram: ${error instanceof Error ? error.message : String(error)}`)
              }
            }
          }
        })()
        yield () => {
          stopped = true
          controller.abort()
          return poll.catch(() => {})
        }
      },
    }]
  },
}
