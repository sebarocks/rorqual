/**
 * Smoke real de los proveedores de M4 (Anthropic Messages y Gemini nativo).
 *
 *   ANTHROPIC_API_KEY=… deno task smoke:providers
 *
 * Manda un turno corto por cada ruta que tenga credencial en el entorno y comprueba lo que un doble
 * no puede: que el proveedor acepta el cuerpo, que el stream y la respuesta completa se leen y que
 * el uso y el turno servido llegan al contrato. Sin credencial, la ruta se omite: no falla.
 *
 * Para ejercitar el dialecto Anthropic sin cuenta de Anthropic, apunta la ruta a la API compatible
 * de DeepSeek:
 *
 *   ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic \
 *   ANTHROPIC_MODEL=deepseek-flash \
 *   ANTHROPIC_API_KEY=… deno task smoke:providers
 *
 * Es diagnóstico, no una puerta de CI: gasta tokens y depende de la red.
 */
import {
  type Llm,
  llmTransport,
  type ModelRef,
  modelService,
  type ProviderContribution,
} from "@rorqual/harness"
import { anthropicProvider } from "@rorqual/providers/anthropic"
import { googleProvider } from "@rorqual/providers/google"

let failures = 0
function check(label: string, condition: boolean): void {
  console.log(`${condition ? "ok   " : "FALLA"} ${label}`)
  if (!condition) failures += 1
}

/** Lee la primera variable de entorno definida, en el orden que declara la ruta. */
function firstEnv(names: readonly string[] | undefined): string | undefined {
  for (const name of names ?? []) {
    const value = Deno.env.get(name)
    if (value !== undefined && value.trim().length > 0) return value
  }
  return undefined
}

const transport = llmTransport({
  fetch: globalThis.fetch.bind(globalThis),
  credential: (ref) => Promise.resolve(firstEnv(ref.env)),
  audit: (line) =>
    console.log(
      `llm: ruta=${line.route} origen=${line.origin}${
        line.model === undefined ? "" : ` modelo=${line.model}`
      } estado=${line.status}`,
    ),
})

const SYSTEM = "Eres un corrector. Responde en una sola línea, sin herramientas."
const QUESTION = "¿Cuántas palabras tiene esta frase: el gato duerme en el tejado?"

interface ProviderSpec {
  readonly route: string
  readonly variables: readonly string[]
  readonly contribution: ProviderContribution
  readonly defaultModel: string
}

const specs: readonly ProviderSpec[] = [
  {
    route: "anthropic",
    variables: ["ANTHROPIC_API_KEY"],
    contribution: anthropicProvider({
      ...(Deno.env.get("ANTHROPIC_BASE_URL") === undefined
        ? {}
        : { baseUrl: Deno.env.get("ANTHROPIC_BASE_URL") }),
      ...(Deno.env.get("ANTHROPIC_MODEL") === undefined
        ? {}
        : { model: Deno.env.get("ANTHROPIC_MODEL") }),
    }),
    defaultModel: "claude-sonnet-4.5",
  },
  {
    route: "google",
    variables: ["GOOGLE_API_KEY", "GEMINI_API_KEY"],
    contribution: googleProvider({
      ...(Deno.env.get("GOOGLE_BASE_URL") === undefined
        ? {}
        : { baseUrl: Deno.env.get("GOOGLE_BASE_URL") }),
      ...(Deno.env.get("GOOGLE_MODEL") === undefined
        ? {}
        : { model: Deno.env.get("GOOGLE_MODEL") }),
    }),
    defaultModel: "gemini-2.5-pro",
  },
]

for (const spec of specs) {
  if (firstEnv(spec.variables) === undefined) {
    console.log(`omite ${spec.route}: falta ${spec.variables.join(" o ")}`)
    continue
  }
  const model = Deno.env.get(`${spec.route.toUpperCase()}_MODEL`) ?? spec.defaultModel
  const ref: ModelRef = { provider: spec.route, model }
  const models = modelService({ providers: [spec.contribution], transport, default: ref })
  try {
    const { llm, info } = models.resolve(ref)
    console.log(
      `${spec.route}: ${model} contexto=${info.contextWindow ?? "?"} dialecto=${
        info.endpoints?.join(",") ?? "?"
      }`,
    )
    await turn(spec.route, llm, ref)
    await stream(spec.route, llm, ref)
  } catch (error) {
    failures += 1
    console.log(`FALLA ${spec.route}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

console.log(
  failures === 0 ? "smoke de proveedores: ok" : `smoke de proveedores: ${failures} fallo(s)`,
)
Deno.exit(failures === 0 ? 0 : 1)

/** Un turno completo: contenido, uso y turno servido. */
async function turn(route: string, llm: Llm, ref: ModelRef): Promise<void> {
  const response = await llm.complete({
    messages: [{ role: "system", content: SYSTEM }, { role: "user", content: QUESTION }],
    tools: [],
    model: ref,
  })
  const content = response.content?.trim() ?? ""
  console.log(`     completo: ${content.length > 0 ? content : "(sin contenido)"}`)
  check(`${route}: la respuesta completa trae contenido`, content.length > 0)
  check(`${route}: el proveedor reporta uso`, response.usage !== undefined)
  console.log(`     turno: ${JSON.stringify(response.turn ?? response.served ?? null)}`)
}

/** El mismo turno en streaming, con un único cierre. */
async function stream(route: string, llm: Llm, ref: ModelRef): Promise<void> {
  if (llm.stream === undefined) {
    console.log("omite stream: el dialecto no lo implementa")
    return
  }
  let text = ""
  let done = 0
  for await (
    const event of llm.stream({
      messages: [{ role: "system", content: SYSTEM }, { role: "user", content: QUESTION }],
      tools: [],
      model: ref,
    })
  ) {
    if (event.type === "content") text += event.text
    if (event.type === "done") {
      done += 1
      check(`${route}: el stream cierra con contenido`, (event.response.content ?? "").length > 0)
    }
  }
  console.log(`     stream: ${text.length} caracteres en deltas`)
  check(`${route}: el stream cierra una sola vez`, done === 1)
}
