/**
 * CLI del harness: bucle de entrada, resolución de comandos y despacho de runs.
 *
 * Desde M17 el bucle no conoce ningún comando: los built-ins los registra
 * `coreCommandsComponent` en el servicio `commands` y la presentación es un `presenter`
 * sustituible. Aquí quedan la lectura de líneas, la cola de entrada por sesión (M17b), la selección
 * de sesión, el filtro de eventos por sesión activa, el despacho y el enrutado de las respuestas al
 * prompt de aprobación.
 */
import type { Component, Context } from "@rorqual/stroma"
import type { Cli } from "./contracts.ts"
import type { CommandResolution, CommandSurface } from "./commands.ts"
import { promptAnswer, resolveApproval } from "./approval-answers.ts"
import { createStyler, supportsColor } from "./ansi.ts"
import { APPROVAL_PROMPT, linePresenter, type OutputPort, type Presenter } from "./presenter.ts"
import type { TerminalPort } from "./terminal.ts"

/**
 * Fábrica de entrada de líneas.
 *
 * Recibe la señal de la invocación para poder cerrar la lectura cuando la CLI se detiene, y es una
 * fábrica y no un iterable para que cada `run()` tenga su propia entrada. **Obligatoria**: el
 * harness no lee la entrada estándar del proceso por su cuenta.
 */
export type StdinPort = (signal: AbortSignal) => AsyncIterable<string>

/** Marcador por defecto de la entrada del REPL. */
const DEFAULT_PROMPT = "> "

/** Marcador mientras hay una aprobación pendiente: la respuesta es modal. */
const ANSWER_PROMPT = "y/n/a> "

export interface CliOptions {
  /** Entrada de líneas de la CLI. */
  readonly stdin: StdinPort
  /**
   * Salida de la CLI.
   *
   * Con `output.write` el presenter pinta el texto en vuelo de `run.delta` (M1); sin él se ignora y
   * la salida queda idéntica a la de una tubería, donde no hay a quién mostrarle latencia.
   */
  readonly output?: OutputPort
  /**
   * Escritura sin salto de línea para el marcador de entrada.
   *
   * La aporta un host interactivo; sin ella no se pinta prompt, como en un pipe.
   */
  readonly write?: (text: string) => void
  /**
   * Terminal del host para la presentación.
   *
   * No se usa para leer: el prompt va por `write` y la entrada por `stdin`. Aporta `interactive`,
   * `columns` y los hechos allowlisted que deciden el color ANSI (`TERM`, `NO_COLOR`); sin él, o
   * sin TTY, la salida es texto plano (M17.3).
   */
  readonly terminal?: TerminalPort
  /** Marcador de entrada; por defecto `"> "`. */
  readonly prompt?: string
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
      const write = options.write
      const promptMark = options.prompt ?? DEFAULT_PROMPT
      // El color se decide una vez por montaje: TTY, TERM y NO_COLOR son hechos del terminal, no de
      // cada evento. Sin terminal la paleta es identidad y la salida queda como la de M15.
      const ink = createStyler(supportsColor(options.terminal))
      // `get(..., false)` es la lectura no estricta: la ausencia de `presenter` no es un error, es
      // el caso normal. Un plugin que lo provee gana y la composición no cambia.
      const customPresenter = ctx.get("presenter", false) as Presenter | undefined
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
          // `/approve` o `/deny` resuelven la última sin pedir el id.
          const approvals = new Map<string, { readonly sessionId: string }>()
          // Cola de entrada (M17b, S1): una lista por sesión. Vive en la CLI porque no cambia el
          // formato de sesión ni el contrato de runs: el run no sabe que hay líneas esperando.
          const queues = new Map<string, string[]>()
          // Sesiones de las que ya se lanzó un run desde la cola durante el drenaje final: hay que
          // esperar a que terminen antes de cerrar, o la tubería perdería sus respuestas.
          const drained = new Set<string>()
          let pumping = false
          let draining = false
          // Quien espera un `run.settled` para volver a mirar la cola; hay un solo drenaje a la vez.
          let settleWaiter: (() => void) | undefined
          let awaiting = false
          let promptShown = false
          const rawChunk = options.output?.write
          // Trozo sin salto para el texto en vuelo. Si un marcador quedó en pantalla se cierra
          // antes, para que el texto no se pegue a él.
          const chunk = rawChunk === undefined ? undefined : (text: string): void => {
            if (promptShown) {
              write?.("\n")
              promptShown = false
            }
            rawChunk(text)
          }
          // Toda salida pasa por aquí: si el prompt está en pantalla se cierra su línea antes, para
          // que el texto no se pegue al marcador.
          const emit = (line: string): void => {
            presenter?.flush?.()
            if (promptShown) {
              write?.("\n")
              promptShown = false
            }
            output(line)
          }
          // `emit` cierra el renglón en vuelo antes de una línea propia, y el presenter usa `emit`
          // como salida de líneas. La referencia se declara después porque el presenter se
          // construye con `emit`; la primera llamada ocurre cuando ya está inicializado.
          const presenter: Presenter = customPresenter ??
            linePresenter({
              output: emit,
              ...(chunk === undefined ? {} : { write: chunk }),
              styler: ink,
              // El formato por tool es de la superficie: con TTY, cabecera y cuerpo (M17.4); sin
              // él, las líneas de siempre para que una tubería no cambie.
              interactive: options.terminal?.interactive === true,
            })
          // La selección y el cierre son estado del bucle; los comandos los tocan por esta
          // superficie en vez de por variables compartidas.
          const surface: CommandSurface = {
            get selected() {
              return selectedId
            },
            select(id) {
              const previous = selectedId
              selectedId = id
              // Al volver a una sesión cuya cola quedó pendiente ya no hay run delante: se envía.
              if (id !== undefined && id !== previous) void pump()
            },
            line: emit,
            stop() {
              stopped = true
            },
            requester: (approvalId) => approvals.get(approvalId)?.sessionId,
            latestApproval() {
              // `Map` conserva el orden de inserción: la última entrada es la solicitud más
              // reciente que sigue pendiente.
              const latest = [...approvals].at(-1)
              return latest === undefined
                ? undefined
                : { id: latest[0], sessionId: latest[1].sessionId }
            },
            forgetApproval(approvalId) {
              approvals.delete(approvalId)
            },
            get queued() {
              return selectedId === undefined ? 0 : (queues.get(selectedId)?.length ?? 0)
            },
            discardQueue() {
              if (selectedId === undefined) return 0
              const queue = queues.get(selectedId)
              if (queue === undefined) return 0
              queues.delete(selectedId)
              return queue.length
            },
          }
          /**
           * Pinta el marcador si el bucle espera entrada y no hay un run escribiendo.
           *
           * Con una aprobación pendiente el marcador es el de la respuesta modal; si el run de la
           * sesión activa sigue vivo, el marcador espera a `run.settled` para no mezclarse con su
           * salida.
           */
          const showPrompt = (): void => {
            if (write === undefined || !awaiting || promptShown) return
            if (surface.latestApproval() === undefined) {
              if (selectedId !== undefined) {
                // Con un run vivo, o con la cola por delante, el turno es de la sesión: un marcador
                // aquí se cerraría enseguida para dejar salir al run.
                if (ctx.runManager.active(selectedId) !== undefined) return
                if ((queues.get(selectedId)?.length ?? 0) > 0) return
              }
              write(promptMark)
            } else {
              write(ANSWER_PROMPT)
            }
            promptShown = true
          }
          /**
           * Inicia un run y engancha su desenlace.
           *
           * Un fallo al arrancar se reporta como siempre: la línea no se pierde en silencio, pero
           * tampoco se reintenta sola.
           */
          const startRun = async (sessionId: string, line: string): Promise<void> => {
            try {
              const run = await ctx.runManager.start(sessionId, line)
              emit(`Started run ${run.id}`)
              // `run.done` es la fuente de verdad del desenlace: si el evento terminal se perdió
              // (por ejemplo, porque el usuario cambió de sesión con `/use` mientras corría), el
              // fallo se reporta igualmente.
              void run.done.then((result) => {
                const reported = reportedRuns.delete(run.id)
                if (!reported && result.status === "failed") {
                  emit(`Run ${run.id} failed: ${result.error}`)
                  showPrompt()
                }
              })
            } catch (error) {
              emit(error instanceof Error ? error.message : String(error))
            }
          }
          /**
           * Envía la primera línea encolada de la sesión seleccionada, si no hay un run delante.
           *
           * Se llama al asentarse un run, al seleccionar otra sesión y al cerrar la entrada. El lazo
           * interno cubre el caso de un run que termina antes de que `start` devuelva: sigue con la
           * línea siguiente sin depender de un evento.
           */
          const pump = async (): Promise<void> => {
            if (pumping || draining) return
            pumping = true
            try {
              for (;;) {
                if (stopped || controller.signal.aborted) return
                const id = selectedId
                if (id === undefined) return
                const queue = queues.get(id)
                if (queue === undefined || queue.length === 0) return
                if (ctx.runManager.active(id) !== undefined) return
                const line = queue.shift()
                if (line === undefined) return
                if (queue.length === 0) queues.delete(id)
                await startRun(id, line)
              }
            } finally {
              pumping = false
            }
          }
          // Despierta el drenaje si una señal externa corta la CLI mientras espera un `run.settled`.
          const interrupted = new Promise<void>((resolve) => {
            if (controller.signal.aborted) resolve()
            else controller.signal.addEventListener("abort", () => resolve(), { once: true })
          })
          const waitSettled = (): Promise<void> =>
            new Promise((resolve) => {
              settleWaiter = resolve
            })
          /**
           * Vacía la cola antes de cerrar por EOF.
           *
           * Una tubería entrega todas las líneas de golpe: las que llegaron con un run vivo están
           * encoladas, y perderlas sería perder entrada del usuario. Se espera a que el run de turno
           * se asiente, se envía la siguiente y no se cierra hasta que no quede ninguna ni quede un
           * run lanzado desde la cola sin terminar.
           */
          const drainQueue = async (): Promise<void> => {
            draining = true
            try {
              for (;;) {
                if (controller.signal.aborted) return
                const idle = [...queues].find(([id, queue]) =>
                  queue.length > 0 && ctx.runManager.active(id) === undefined
                )
                if (idle !== undefined) {
                  const [id, queue] = idle
                  const line = queue.shift()
                  if (line === undefined) continue
                  if (queue.length === 0) queues.delete(id)
                  drained.add(id)
                  await startRun(id, line)
                  continue
                }
                if (
                  queues.size === 0 &&
                  ![...drained].some((id) => ctx.runManager.active(id) !== undefined)
                ) {
                  return
                }
                await Promise.race([waitSettled(), interrupted])
              }
            } finally {
              draining = false
            }
          }
          const unsubscribe = ctx.events.subscribe((event) => {
            if (event.type === "approval.requested") {
              approvals.set(event.request.id, { sessionId: event.sessionId })
              presenter.event(event)
              showPrompt()
              return
            }
            if (event.type === "approval.resolved") approvals.delete(event.approvalId)
            if (event.type === "run.settled") {
              // La sesión quedó quieta: la cola puede avanzar y el drenaje final puede despertar.
              if (settleWaiter !== undefined) {
                const wake = settleWaiter
                settleWaiter = undefined
                wake()
              }
              if (event.sessionId === selectedId) void pump()
            }
            if (event.sessionId !== selectedId) return
            if (TERMINAL_RUN_EVENTS.has(event.type) && "runId" in event) {
              reportedRuns.add(event.runId)
            }
            presenter.event(event)
            showPrompt()
          })

          emit("Rorqual CLI. Use /help to list commands.")
          const quarantined = ctx.sessionStore.quarantined()
          if (quarantined.length) {
            const ids = quarantined.map(({ id }) => id).join(", ")
            emit(
              `Warning: ${quarantined.length} quarantined session file(s): ${ids}. ` +
                `Review or delete the .corrupt files in the sessions directory.`,
            )
          }
          try {
            while (!controller.signal.aborted && !stopped) {
              awaiting = true
              showPrompt()
              const next = await iterator.next()
              awaiting = false
              const promptWasShown = promptShown
              promptShown = false
              if (next.done) {
                // EOF o Ctrl-D: cerrar la línea del marcador para no dejarlo pegado al prompt del
                // shell que recupera el terminal.
                if (promptWasShown) write?.("\n")
                // Una tubería cierra la entrada cuando ya la entregó toda. Si había un run vivo,
                // las últimas líneas están encoladas: se vacían antes de salir (S1).
                await drainQueue()
                break
              }
              const rawLine = next.value
              if (controller.signal.aborted || stopped) break
              const line = rawLine.trim()
              if (!line) continue
              if (line.startsWith("/")) {
                const before = surface.latestApproval()
                await dispatch(ctx.commands.resolve(line), line, ctx, surface)
                // Un comando pudo resolver la solicitud del prompt activo y dejar otra esperando:
                // volver a pedir la decisión evita que la siguiente línea se lea como un mensaje.
                const after = surface.latestApproval()
                if (before !== undefined && after !== undefined && after.id !== before.id) {
                  emit(APPROVAL_PROMPT)
                }
                continue
              }

              // Con una solicitud pendiente el prompt es modal como el de `apt`: `y`, `n` y `a`
              // contestan, y cualquier otra línea vuelve a pedir la decisión en vez de arrancar un
              // run. Los comandos siguen disponibles porque se resuelven arriba.
              const pending = surface.latestApproval()
              if (pending !== undefined) {
                const answer = promptAnswer(line)
                if (answer === undefined) {
                  emit(APPROVAL_PROMPT)
                  continue
                }
                await resolveApproval(ctx, pending, answer, surface)
                if (surface.latestApproval() !== undefined) emit(APPROVAL_PROMPT)
                continue
              }

              if (!selectedId) {
                const session = await ctx.sessionStore.create()
                selectedId = session.id
                emit(`Created session ${session.id}`)
              }
              // Un run vivo ya no descarta la línea: se encola y sale cuando la sesión se asiente
              // (M17b, S1). El aviso es del terminal; en una tubería la cola es invisible, pero
              // `/status` la muestra.
              const id = selectedId
              if (ctx.runManager.active(id) !== undefined) {
                const queue = queues.get(id)
                const depth = queue === undefined ? 1 : queue.length + 1
                if (queue === undefined) queues.set(id, [line])
                else queue.push(line)
                if (write !== undefined) emit(`queued ${depth}`)
                continue
              }
              await startRun(id, line)
            }
          } finally {
            // Un texto en vuelo sin cierre —`/quit` o EOF a mitad de stream— dejaría el renglón
            // abierto y pegaría el prompt del shell que recupera el terminal.
            presenter.flush?.()
            if (promptShown) {
              write?.("\n")
              promptShown = false
            }
            awaiting = false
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
