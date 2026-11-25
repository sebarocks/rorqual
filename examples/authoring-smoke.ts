/**
 * Smoke test opt-in de autoría de extensiones con un proveedor real.
 *
 *   OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring
 *
 * Es el caso **guiado**: el prompt trae el fuente exacto de `line_count`, así que el modelo solo
 * tiene que llamar `build_extension`, instalar el manifiesto y dejar que la recarga monte la tool.
 * Prueba el cableado, no la capacidad del modelo de escribir código. No forma parte de
 * `deno task verify`: gasta tokens, necesita red y no es determinista.
 */
import { runAuthoringSmoke } from "./authoring-smoke-support.ts"

const PROMPT = `Author and install a Rorqual extension in this session.

1. Call build_extension with id "line_count", purpose "Count lines in a text", consumes
   ["tools"] and this entry:
   export const component = {
     inject: ["tools"],
     provide: [],
     apply: async function* (ctx) {
       yield ctx.tools.register({
         name: "line_count",
         description: "Count the lines of a text",
         execute: (input) => String(String(input.text ?? "").split("\\n").length),
       })
     },
   }
2. Call install_extension with exactly the manifest that build_extension returned.

Do it now. Do not ask questions and do not wait for a confirmation.`

await runAuthoringSmoke({
  name: "authoring",
  tool: "line_count",
  prompt: PROMPT,
  verify: async ({ execute, log }) => {
    const output = await execute({ text: "uno\ndos\ntres" })
    log(`[smoke] line_count output: ${JSON.stringify(output)}`)
    if (String(output) !== "3") {
      throw new Error(`line_count returned ${JSON.stringify(output)}; expected "3"`)
    }
  },
})
