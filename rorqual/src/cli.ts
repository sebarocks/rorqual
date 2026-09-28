import type { Component } from "@stroma/core"
import type { Cli, HarnessEvent, Message } from "./contracts.ts"

export interface CliOptions {
  readonly input?: AsyncIterable<string>
  readonly output?: (line: string) => void
}

export function cliComponent(options: CliOptions = {}): Component {
  return {
    inject: ["sessionStore", "runManager", "events"],
    provide: ["cli"],
    apply: async function* (ctx) {
      const output = options.output ?? ((line: string) => console.log(line))
      let stopCurrent: (() => void) | undefined
      const cli: Cli = {
        async run() {
          let selectedId: string | undefined
          let stopped = false
          // El efecto acompaña a la invocación, no a la fiber: si `run()` se llamara otra vez, la
          // anterior se libera en vez de acumular efectos sobre el mismo contexto.
          stopCurrent?.()
          const controller = new AbortController()
          const stop = ctx.effect(() => () => controller.abort())
          stopCurrent = stop
          const input = options.input ?? readStdinLines(controller.signal)
          const iterator = input[Symbol.asyncIterator]()
          // RunIds cuyo desenlace ya se imprimió desde el evento, para no repetirlo desde `done`.
          const reportedRuns = new Set<string>()
          const unsubscribe = ctx.events.subscribe((event) => {
            if (event.sessionId !== selectedId) return
            if (TERMINAL_RUN_EVENTS.has(event.type) && "runId" in event) {
              reportedRuns.add(event.runId)
            }
            printEvent(event, output)
          })

          output("Rorqual CLI. Use /help to list commands.")
          const quarantined = ctx.sessionStore.quarantined()
          if (quarantined.length) {
            const ids = quarantined.map(({ id }) => id).join(", ")
            output(
              `Warning: ${quarantined.length} quarantined session file(s): ${ids}. ` +
                `Review or delete the .corrupt files in the sessions directory.`,
            )
          }
          try {
            while (!controller.signal.aborted && !stopped) {
              const next = await iterator.next()
              if (next.done) break
              const rawLine = next.value
              if (controller.signal.aborted || stopped) break
              const line = rawLine.trim()
              if (!line) continue
              if (line.startsWith("/")) {
                const [command, ...args] = line.split(/\s+/)
                if (command === "/quit") {
                  if (selectedId) ctx.runManager.cancel(selectedId)
                  stopped = true
                  continue
                }
                if (command === "/help") {
                  output("/new /sessions /use <id> /history /cancel /tools /delete <id> /quit")
                } else if (command === "/new") {
                  const session = await ctx.sessionStore.create()
                  selectedId = session.id
                  output(`Created session ${session.id}`)
                } else if (command === "/sessions") {
                  for (const session of ctx.sessionStore.list()) {
                    output(
                      `${
                        session.id === selectedId ? "* " : "  "
                      }${session.id} ${session.createdAt}`,
                    )
                  }
                } else if (command === "/use") {
                  const id = args[0]
                  // `list()` es metadata: comprobar que la sesión existe no monta su árbol.
                  if (!id || !ctx.sessionStore.list().some((session) => session.id === id)) {
                    output("Session not found. Use /sessions.")
                  } else {
                    selectedId = id
                    output(`Using session ${id}`)
                  }
                } else if (command === "/history") {
                  const session = selectedId ? await ctx.sessionStore.open(selectedId) : undefined
                  if (!session) output("No active session. Use /new or send a message.")
                  else {
                    for (const message of session.session.messages()) {
                      output(formatMessage(message))
                    }
                  }
                } else if (command === "/cancel") {
                  output(
                    selectedId && ctx.runManager.cancel(selectedId)
                      ? `Cancellation requested for ${selectedId}`
                      : "No active run for this session.",
                  )
                } else if (command === "/tools") {
                  const session = selectedId ? await ctx.sessionStore.open(selectedId) : undefined
                  if (!session) output("No active session. Use /new or send a message.")
                  else {
                    for (const tool of session.tools.list()) {
                      output(`${tool.name}${tool.description ? `: ${tool.description}` : ""}`)
                    }
                  }
                } else if (command === "/delete") {
                  const id = args[0] ?? selectedId
                  if (!id) output("No active session. Use /new or send a message.")
                  else {
                    try {
                      if (await ctx.sessionStore.remove(id)) {
                        if (selectedId === id) selectedId = undefined
                        output(`Deleted session ${id}`)
                      } else output(`Session not found: ${id}`)
                    } catch (error) {
                      output(error instanceof Error ? error.message : String(error))
                    }
                  }
                } else {
                  output(`Unknown command: ${command}. Use /help.`)
                }
                continue
              }

              if (!selectedId) {
                const session = await ctx.sessionStore.create()
                selectedId = session.id
                output(`Created session ${session.id}`)
              }
              try {
                const run = await ctx.runManager.start(selectedId, line)
                output(`Started run ${run.id}`)
                // `run.done` es la fuente de verdad del desenlace: si el evento terminal se perdió
                // (por ejemplo, porque el usuario cambió de sesión con `/use` mientras corría), el
                // fallo se reporta igualmente.
                void run.done.then((result) => {
                  const reported = reportedRuns.delete(run.id)
                  if (!reported && result.status === "failed") {
                    output(`Run ${run.id} failed: ${result.error}`)
                  }
                })
              } catch (error) {
                output(error instanceof Error ? error.message : String(error))
              }
            }
          } finally {
            unsubscribe()
            stopCurrent = undefined
            stop()
            await iterator.return?.()
          }
        },
      }
      yield ctx.provide("cli", cli)
    },
  }
}

const TERMINAL_RUN_EVENTS = new Set(["run.completed", "run.failed", "run.cancelled"])
const MAX_TOOL_RESULT = 500

/** Recorta el contenido de un resultado de tool para no inundar la terminal. */
function truncate(text: string): string {
  if (text.length <= MAX_TOOL_RESULT) return text
  return `${text.slice(0, MAX_TOOL_RESULT)}… (${text.length - MAX_TOOL_RESULT} chars more)`
}

function printEvent(event: HarnessEvent, output: (line: string) => void): void {
  if (event.type === "run.message") {
    const message = event.message
    if (message.role === "assistant") {
      if (message.content) output(`Assistant: ${message.content}`)
      for (const call of message.toolCalls ?? []) {
        output(`Tool call: ${call.name}(${JSON.stringify(call.input)})`)
      }
    } else if (message.role === "tool") {
      output(`Tool result: ${truncate(message.content)}`)
    }
  } else if (event.type === "run.completed") {
    output(`Run ${event.runId} completed`)
  } else if (event.type === "run.failed") {
    output(`Run ${event.runId} failed: ${event.error}`)
  } else if (event.type === "run.cancelled") {
    output(`Run ${event.runId} cancelled`)
  }
}

function formatMessage(message: Message): string {
  const role = message.name ? `${message.role}:${message.name}` : message.role
  const calls = message.toolCalls?.map((call) => `${call.name}(${JSON.stringify(call.input)})`)
    .join(", ")
  return `[${role}] ${message.content}${calls ? ` | ${calls}` : ""}`
}

async function* readStdinLines(signal: AbortSignal): AsyncGenerator<string> {
  const reader = Deno.stdin.readable.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ""
  const cancel = () => void reader.cancel()
  signal.addEventListener("abort", cancel, { once: true })
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split("\n")
      buffer = lines.pop() ?? ""
      for (const line of lines) yield line.replace(/\r$/, "")
    }
    if (buffer) yield buffer.replace(/\r$/, "")
  } finally {
    signal.removeEventListener("abort", cancel)
    reader.releaseLock()
  }
}
