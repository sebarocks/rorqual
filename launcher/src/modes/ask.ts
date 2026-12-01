/**
 * Modo `ask`: una consulta breve sobre la terminal, sin sesión y sin tools.
 *
 * Abre el prompt del puerto `terminal`, lee una línea, hace **una** llamada al LLM con `tools: []`
 * y escribe la respuesta por `output`. No monta agente, prompt durable, store ni fs: el modo no
 * necesita el loop de tools, y enviar una superficie vacía es la garantía de que `calculate` u otra
 * tool del árbol raíz no llegue al modelo.
 *
 * La pregunta no viaja en la selección: no hay `--question` ni argumento posicional. Eso mantiene
 * `--show`/`--help` sin casos especiales y deja la entrada donde corresponde, en el terminal.
 */
import type { TerminalPort } from "@rorqual/harness"
import { missingModelLlm } from "@rorqual/harness"
import type { Composition, LauncherPorts } from "../contracts.ts"
import { missingPortError } from "../errors.ts"

const PROMPT = "Terminal> "
const FACT_NAMES = ["os", "arch", "shell", "term", "locale"] as const

export const askComposition: Composition<LauncherPorts> = {
  name: "ask",
  description: "Abre un prompt de terminal y responde una consulta breve.",
  flags: [],
  components: () => [],
  ports: ["terminal"],
  mount: (_ctx, ports) => {
    if (ports.terminal === undefined) throw missingPortError("terminal", "ask")
    return []
  },
  start: async (ctx, _options, ports, selection) => {
    const terminal = ports.terminal
    if (terminal === undefined) throw missingPortError("terminal", "ask")
    // Los flags explícitos tienen prioridad sobre el default del despliegue.
    const chosen = selection.root.llm
    const ref = chosen?.provider !== undefined && chosen.model !== undefined
      ? { provider: chosen.provider, model: chosen.model }
      : ctx.models.default
    const controller = new AbortController()
    const stop = ctx.effect(() => () => controller.abort())
    try {
      const question = await terminal.ask(PROMPT, controller.signal)
      if (question === undefined || question.trim().length === 0) return
      const { llm } = ref === undefined ? { llm: missingModelLlm() } : ctx.models.resolve(ref, {
        ...(chosen?.dialect === undefined ? {} : { dialect: chosen.dialect }),
      })
      const response = await llm.complete({
        messages: [
          { role: "system", content: systemPrompt(terminal) },
          { role: "user", content: question.trim() },
        ],
        tools: [],
        signal: controller.signal,
        ...(ref === undefined ? {} : { model: ref }),
      })
      const answer = response.content?.trim() ?? ""
      if (answer.length > 0) ports.output(answer)
    } catch (error) {
      // Abortar es una salida normal: el host cerró la terminal o recibió una señal.
      if (controller.signal.aborted) return
      throw error
    } finally {
      stop()
    }
  },
}

/**
 * Instrucciones del asistente y hechos allowlisted del host.
 *
 * Los hechos son datos, no instrucciones: el modelo no puede cambiar la política del modo. El
 * ancho y el modo interactivo completan lo que el puerto ya sabe y el host no repite en `facts`.
 */
function systemPrompt(terminal: TerminalPort): string {
  const facts = terminal.facts(FACT_NAMES)
  const details: string[] = []
  for (const name of FACT_NAMES) {
    const value = facts[name]
    if (value !== undefined && value.length > 0) details.push(`${name}=${value}`)
  }
  if (terminal.columns !== undefined) details.push(`ancho=${terminal.columns}`)
  details.push(`interactivo=${terminal.interactive ? "sí" : "no"}`)

  return [
    "Eres un asistente de terminal. Responde en el idioma de la pregunta, en pocas líneas.",
    "No tienes herramientas ni acceso a archivos, procesos o al proyecto. Si la respuesta depende de ellos, indica el comando que habría que ejecutar.",
    "No inventes flags ni rutas; si no estás seguro, dilo y sugiere `cmd --help`.",
    `Hechos del host: ${details.join(", ")}.`,
  ].join("\n")
}
