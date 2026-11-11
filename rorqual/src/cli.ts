/**
 * CLI del harness: bucle de entrada, resolución de comandos y despacho de runs.
 *
 * Desde M17 el bucle no conoce ningún comando: los built-ins los registra
 * `coreCommandsComponent` en el servicio `commands` y la presentación es un `presenter`
 * sustituible. Aquí solo quedan la lectura de líneas, la selección de sesión, el filtro de eventos
 * por sesión activa y el despacho.
 */
import type { Component, Context } from "@stroma/core"
import type { Cli } from "./contracts.ts"
import type { CommandResolution, CommandSurface } from "./commands.ts"
import { linePresenter, type Presenter } from "./presenter.ts"

/**
 * Fábrica de entrada de líneas.
 *
 * Recibe la señal de la invocación para poder cerrar la lectura cuando la CLI se detiene, y es una
 * fábrica y no un iterable para que cada `run()` tenga su propia entrada. **Obligatoria**: el
 * harness no lee la entrada estándar del proceso por su cuenta.
 */
export type StdinPort = (signal: AbortSignal) => AsyncIterable<string>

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
    inject: ["sessionStore", "runManager", "events", "commands"],
    // La presentación por defecto tiene paridad exacta con M15; montar un `presenter` la sustituye
    // sin tocar la composición (M17).
    optional: ["presenter"],
    provide: ["cli"],
    apply: async function* (ctx) {
      const output = options.output ?? ((line: string) => console.log(line))
      // `get(..., false)` es la lectura no estricta: la ausencia de `presenter` no es un error, es
      // el caso normal. Un plugin que lo provee gana y la composición no cambia.
      const presenter = (ctx.get("presenter", false) as Presenter | undefined) ??
        linePresenter({ output })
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
              presenter.event(event)
              return
            }
            if (event.type === "approval.resolved") approvals.delete(event.approvalId)
            if (event.sessionId !== selectedId) return
            if (TERMINAL_RUN_EVENTS.has(event.type) && "runId" in event) {
              reportedRuns.add(event.runId)
            }
            presenter.event(event)
          })
          // La selección y el cierre son estado del bucle; los comandos los tocan por esta
          // superficie en vez de por variables compartidas.
          const surface: CommandSurface = {
            get selected() {
              return selectedId
            },
            select(id) {
              selectedId = id
            },
            line: output,
            stop() {
              stopped = true
            },
            requester: (approvalId) => approvals.get(approvalId)?.sessionId,
          }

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
                await dispatch(ctx.commands.resolve(line), line, ctx, surface)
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

/**
 * Despacha una línea que empieza por `/`.
 *
 * Un prefijo ambiguo no elige por su cuenta, y un comando cuyos servicios no están montados se
 * rechaza antes de ejecutarlo. Un fallo del comando se reporta y el bucle sigue vivo.
 */
async function dispatch(
  resolution: CommandResolution,
  line: string,
  ctx: Context,
  surface: CommandSurface,
): Promise<void> {
  const [written] = line.split(/\s+/)
  if (resolution.kind === "ambiguous") {
    surface.line(
      `Ambiguous command ${written}: ${resolution.candidates.map(({ name }) => name).join(", ")}`,
    )
    return
  }
  if (resolution.kind === "unknown") {
    surface.line(`Unknown command: ${written}. Use /help.`)
    return
  }
  const { command, invocation } = resolution
  const missing = (command.requires ?? []).filter((key) => ctx.get(key, false) === undefined)
  if (missing.length > 0) {
    surface.line(
      `Command ${command.name} needs ${missing.join(", ")}, which this composition does not mount.`,
    )
    return
  }
  try {
    await command.run(ctx, invocation, surface)
  } catch (error) {
    surface.line(error instanceof Error ? error.message : String(error))
  }
}
