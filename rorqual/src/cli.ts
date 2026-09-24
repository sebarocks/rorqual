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
      const cli: Cli = {
        async run() {
          let selectedId: string | undefined
          let stopped = false
          const controller = new AbortController()
          const stop = ctx.effect(() => () => controller.abort())
          const input = options.input ?? readStdinLines(controller.signal)
          const iterator = input[Symbol.asyncIterator]()
          const unsubscribe = ctx.events.subscribe((event) => {
            if (event.sessionId !== selectedId) return
            printEvent(event, output)
          })

          output("Rorqual CLI. Use /help to list commands.")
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
                  output("/new /sessions /use <id> /history /cancel /tools /quit")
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
                  if (!id || !ctx.sessionStore.get(id)) output("Session not found. Use /sessions.")
                  else {
                    selectedId = id
                    output(`Using session ${id}`)
                  }
                } else if (command === "/history") {
                  const session = selectedId ? ctx.sessionStore.get(selectedId) : undefined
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
                  const session = selectedId ? ctx.sessionStore.get(selectedId) : undefined
                  if (!session) output("No active session. Use /new or send a message.")
                  else {
                    for (const tool of session.tools.list()) {
                      output(`${tool.name}${tool.description ? `: ${tool.description}` : ""}`)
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
                const run = ctx.runManager.start(selectedId, line)
                output(`Started run ${run.id}`)
              } catch (error) {
                output(error instanceof Error ? error.message : String(error))
              }
            }
          } finally {
            unsubscribe()
            stop()
            await iterator.return?.()
          }
        },
      }
      yield ctx.provide("cli", cli)
    },
  }
}

function printEvent(event: HarnessEvent, output: (line: string) => void): void {
  if (event.type === "run.message" && event.message.role === "assistant") {
    if (event.message.content) output(`Assistant: ${event.message.content}`)
    for (const call of event.message.toolCalls ?? []) {
      output(`Tool call: ${call.name}(${JSON.stringify(call.input)})`)
    }
  } else if (event.type === "tool.result") {
    output(`Tool result: ${event.message.content}`)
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
