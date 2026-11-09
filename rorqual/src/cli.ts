import type { Component } from "@stroma/core"
import { UNSERIALIZABLE } from "./contracts.ts"
import type { ApprovalRuleStore, ApprovalScope, Cli, HarnessEvent, Message } from "./contracts.ts"

/**
 * Fábrica de entrada de líneas.
 *
 * Recibe la señal de la invocación para poder cerrar la lectura cuando la CLI se detiene, y es una
 * fábrica y no un iterable para que cada `run()` tenga su propia entrada. **Obligatoria**: el
 * harness no lee la entrada estándar del proceso por su cuenta.
 */
export type StdinPort = (signal: AbortSignal) => AsyncIterable<string>

/**
 * Puerto de terminal para los modos que conversan con el host.
 *
 * `repl` solo necesita líneas; un modo one-shot necesita además saber si la entrada es interactiva,
 * el ancho para componer la respuesta y unos hechos del host ya filtrados. El puerto separa esas
 * responsabilidades del lanzador: este no lee `stdin`, `stdout` ni el entorno del proceso.
 *
 * `facts` no es un volcado de entorno. El host decide qué nombres conoce y devuelve solo esos; el
 * modo no puede pedir `PATH`, `HOME` o `USER` y recibirlos por accidente.
 */
export interface TerminalPort {
  /** `true` si la entrada y la salida son un terminal interactivo. */
  readonly interactive: boolean
  /** Ancho en columnas, si el host lo conoce. */
  readonly columns?: number
  /** Hechos permitidos y ya saneados; las claves ausentes no se incluyen. */
  facts(names: readonly string[]): Readonly<Record<string, string>>
  /**
   * Escribe el prompt si el terminal es interactivo y lee una línea.
   *
   * Devuelve `undefined` en EOF o al abortar: cancelar no es un error del modo.
   */
  ask(prompt: string, signal: AbortSignal): Promise<string | undefined>
}

export interface CliOptions {
  /** Entrada de líneas de la CLI. */
  readonly stdin: StdinPort
  readonly output?: (line: string) => void
}

export function cliComponent(options: CliOptions): Component {
  if (options.stdin === undefined) {
    throw new TypeError("cliComponent requires a stdin port")
  }
  return {
    inject: ["sessionStore", "runManager", "events"],
    // Almacén de reglas de aprobación (M4b): opcional. Sin él, `/rules` avisa y `/approve` solo
    // admite `once`.
    optional: ["approvalRules"],
    provide: ["cli"],
    apply: async function* (ctx) {
      const output = options.output ?? ((line: string) => console.log(line))
      const rules = ctx.get("approvalRules") as ApprovalRuleStore | undefined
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
          const input = options.stdin(controller.signal)
          const iterator = input[Symbol.asyncIterator]()
          // RunIds cuyo desenlace ya se imprimió desde el evento, para no repetirlo desde `done`.
          const reportedRuns = new Set<string>()
          // Solicitudes de autorización pendientes de cualquier sesión: un approval bloquea la
          // ejecución que lo pidió, así que la CLI lo muestra aunque la sesión no sea la activa y
          // `/approve` puede resolverlo por id.
          const approvals = new Map<string, { readonly sessionId: string }>()
          const unsubscribe = ctx.events.subscribe((event) => {
            if (event.type === "approval.requested") {
              approvals.set(event.request.id, { sessionId: event.sessionId })
              printEvent(event, output)
              return
            }
            if (event.type === "approval.resolved") approvals.delete(event.approvalId)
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
                  output(
                    "/new /sessions /use <id> /history /entries /fork [entryId] /clone /cancel /tools /containment /usage /compact [instrucciones] /prompt /delete <id> /approve <id> allow|deny [once|workspace] [reason] /rules /revoke <ruleId> /quit",
                  )
                } else if (command === "/new") {
                  const session = await ctx.sessionStore.create()
                  selectedId = session.id
                  output(`Created session ${session.id}`)
                  const containment = ctx.sessionStore.view(session.id)?.containment
                  if (containment) {
                    output(
                      `Containment: ${containment.mode} (${containment.enforcement}, backend ${containment.backend})`,
                    )
                  }
                } else if (command === "/sessions") {
                  // La agrupación es la vista del transporte (M6); la CLI la muestra con una
                  // cabecera por workspace y deja «sin agrupar» al final.
                  for (const group of ctx.sessionStore.groups()) {
                    output(`[${group.workspace ?? "sin agrupar"}]`)
                    for (const session of group.sessions) {
                      output(
                        `${
                          session.id === selectedId ? "* " : "  "
                        }${session.id} ${session.createdAt}`,
                      )
                    }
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
                } else if (command === "/containment") {
                  // La vista no monta la sesión: abrirla aquí fallaría igual con un modo que este
                  // binario no aplica, y el reporte ya se puede leer sin materializarla.
                  const view = selectedId ? ctx.sessionStore.view(selectedId) : undefined
                  if (!view) output("No active session. Use /new or send a message.")
                  else if (view.containment === undefined) {
                    output(
                      `Execution mode "${view.mode}" is not available in this composition; opening the session fails closed.`,
                    )
                  } else {
                    output(
                      `Containment: ${view.containment.mode} (${view.containment.enforcement}, backend ${view.containment.backend})`,
                    )
                  }
                } else if (command === "/prompt") {
                  const view = selectedId ? ctx.sessionStore.view(selectedId) : undefined
                  if (!view) output("No active session. Use /new or send a message.")
                  else if (view.prompt === undefined) output("This session has no system prompt.")
                  else {
                    for (const section of view.prompt.sections) {
                      output(`[${section.name}] ${preview(section.text, 160)}`)
                    }
                  }
                } else if (command === "/compact") {
                  const view = selectedId ? ctx.sessionStore.view(selectedId) : undefined
                  if (!selectedId || view === undefined) {
                    output("No active session. Use /new or send a message.")
                  } else if (ctx.runManager.active(selectedId) !== undefined) {
                    output("Cannot compact while the session is running. Use /cancel first.")
                  } else {
                    const managed = await ctx.sessionStore.open(selectedId)
                    const compaction = managed?.service("compaction")
                    if (compaction === undefined) {
                      output("This composition has no compaction service.")
                    } else {
                      const instructions = args.join(" ").trim()
                      const outcome = await compaction.compact(
                        instructions.length === 0 ? undefined : { instructions },
                      )
                      output(
                        `Compaction: ${outcome.status}${
                          outcome.reason === undefined ? "" : ` (${outcome.reason})`
                        }`,
                      )
                    }
                  }
                } else if (command === "/usage") {
                  const view = selectedId ? ctx.sessionStore.view(selectedId) : undefined
                  if (!view) output("No active session. Use /new or send a message.")
                  else if (view.usage === undefined) output("No token usage recorded yet.")
                  else {
                    const usage = view.usage
                    output(
                      `Tokens: context ~${usage.contextTokens}${
                        usage.limit === undefined ? "" : ` / ${usage.limit}`
                      }; input ${usage.inputTokens}; output ${usage.outputTokens}`,
                    )
                  }
                } else if (command === "/history") {
                  const view = selectedId ? ctx.sessionStore.view(selectedId) : undefined
                  if (!view) output("No active session. Use /new or send a message.")
                  else {
                    for (const message of view.messages) {
                      output(formatMessage(message))
                    }
                  }
                } else if (command === "/entries") {
                  // Sin `open()`: la vista del árbol no materializa la sesión.
                  const entries = selectedId ? ctx.sessionStore.entries(selectedId) : undefined
                  if (!selectedId) output("No active session. Use /new or send a message.")
                  else if (!entries) output(`Session not found: ${selectedId}`)
                  else {
                    for (const entry of entries) {
                      const label = entry.message?.role ?? `operation:${entry.operation?.service}`
                      const detail = entry.message?.content ?? entry.operation?.operation ?? ""
                      output(`${entry.id} <- ${entry.parentId ?? "-"} ${label} ${preview(detail)}`)
                    }
                  }
                } else if (command === "/fork" || command === "/clone") {
                  if (!selectedId) output("No active session. Use /new or send a message.")
                  else {
                    try {
                      const forked = command === "/clone"
                        ? await ctx.sessionStore.clone(selectedId)
                        : await ctx.sessionStore.fork(selectedId, args[0])
                      selectedId = forked.id
                      output(`Forked session ${forked.id}`)
                    } catch (error) {
                      output(error instanceof Error ? error.message : String(error))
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
                } else if (command === "/approve") {
                  const [id, verdict, ...rest] = args
                  // `[once|workspace]` es opcional y va antes del motivo: así un motivo que empiece
                  // por «once» no se confunde con el ámbito.
                  const first = rest[0]
                  const scope: ApprovalScope | undefined = first === "once" || first === "workspace"
                    ? first
                    : undefined
                  if (scope !== undefined) rest.shift()
                  const reason = rest.join(" ").trim()
                  if (!id || (verdict !== "allow" && verdict !== "deny")) {
                    output("Usage: /approve <id> allow|deny [once|workspace] [reason]")
                  } else if (!approvals.has(id)) {
                    output(`No pending approval: ${id}`)
                  } else {
                    // La solicitud la resuelve el servicio de la sesión que la pidió; la CLI solo
                    // traduce el comando.
                    const sessionId = approvals.get(id)?.sessionId
                    const managed = sessionId ? await ctx.sessionStore.open(sessionId) : undefined
                    const approval = managed?.service("approval")
                    const pending = approval?.pending().find((request) => request.id === id)
                    if (
                      scope === "workspace" && approval?.scopes().includes("workspace") !== true
                    ) {
                      output("This session has no persistent rule store; use once")
                    } else if (scope === "workspace" && pending?.inputDigest === undefined) {
                      output("The request has no input digest to bind a workspace rule; use once")
                    } else {
                      const resolved = approval?.resolve(id, {
                        outcome: verdict === "allow" ? "allowed" : "denied",
                        ...(scope === undefined ? {} : { scope }),
                        ...(reason ? { reason } : {}),
                      }) ?? false
                      output(
                        resolved
                          ? `Approval ${id}: ${verdict === "allow" ? "allowed" : "denied"}${
                            scope === "workspace" ? " (workspace rule)" : ""
                          }`
                          : `Approval ${id} is no longer pending`,
                      )
                    }
                  }
                } else if (command === "/rules") {
                  if (rules === undefined) {
                    output("No persistent approval-rule store is mounted.")
                  } else {
                    const active = await rules.list()
                    if (active.length === 0) output("No approval rules.")
                    for (const rule of active) {
                      output(
                        `${rule.id} ${rule.decision} ${rule.kind}${
                          rule.tool ? ` ${rule.tool}` : ""
                        } ${rule.inputDigest.slice(0, 12)}…`,
                      )
                    }
                  }
                } else if (command === "/revoke") {
                  const ruleId = args[0]
                  if (rules === undefined) {
                    output("No persistent approval-rule store is mounted.")
                  } else if (!ruleId) {
                    output("Usage: /revoke <ruleId>")
                  } else {
                    output(
                      await rules.revoke(ruleId)
                        ? `Revoked approval rule ${ruleId}`
                        : `Unknown approval rule: ${ruleId}`,
                    )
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

/** Resumen de una entrada del árbol en una línea, para `/entries`. */
function preview(text: string, limit = 60): string {
  const single = text.replace(/\s+/g, " ").trim()
  return single.length > limit ? `${single.slice(0, limit)}…` : single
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
  } else if (event.type === "approval.requested") {
    output(
      `Approval ${event.request.id} (${event.request.kind}) for session ${event.sessionId}: ${event.request.summary}`,
    )
    if (event.request.details !== undefined) {
      output(`  details: ${truncate(formatDetails(event.request.details))}`)
    }
    output(`Reply /approve ${event.request.id} allow|deny [once|workspace] [reason]`)
  } else if (event.type === "approval.resolved") {
    output(`Approval ${event.approvalId} resolved: ${event.outcome}`)
  }
}

/** Detalle de una solicitud en una línea; la CLI no es un visor de datos. */
function formatDetails(details: unknown): string {
  if (typeof details === "string") return details
  try {
    return JSON.stringify(details) ?? String(details)
  } catch {
    return UNSERIALIZABLE
  }
}

function formatMessage(message: Message): string {
  const role = message.name ? `${message.role}:${message.name}` : message.role
  const calls = message.toolCalls?.map((call) => `${call.name}(${JSON.stringify(call.input)})`)
    .join(", ")
  return `[${role}] ${message.content}${calls ? ` | ${calls}` : ""}`
}
