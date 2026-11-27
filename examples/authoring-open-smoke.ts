/**
 * Smoke test opt-in de **capacidad**: el modelo escribe la extensión desde una especificación.
 *
 *   OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring-open
 *
 * A diferencia de `smoke:authoring`, el prompt no trae el fuente: solo el comportamiento esperado y
 * un `AUTHORING.md` en el workspace con la forma del componente y el flujo de despliegue. El modelo
 * decide el código. Por eso puede fallar por el modelo y no solo por el harness: es un canario de
 * capacidad, no una puerta de CI.
 */
import { runAuthoringSmoke } from "./authoring-smoke-support.ts"

const GUIDE = [
  "# Autoría de extensiones",
  "",
  "Una extensión es un módulo ESM `mod.js` que exporta `component`:",
  "",
  "```js",
  "export const component = {",
  '  inject: ["tools"],',
  "  provide: [],",
  "  apply: async function* (ctx) {",
  "    yield ctx.tools.register({",
  '      name: "my_tool",',
  '      description: "What it does",',
  '      execute: (input) => "result",',
  "    })",
  "  },",
  "}",
  "```",
  "",
  "- `inject` debe incluir `tools` si el componente registra una tool.",
  "- `execute` recibe el input de la tool y devuelve un valor serializable.",
  "- Sin imports, red, fs, shell, timers ni globals del host.",
  "- `consumes` declara intención, no es un sandbox: el artefacto corre in-process y puede leer",
  "  otras claves publicadas (por ejemplo `approval` o `prompt`) con `ctx.get`.",
  "- Un plan que no resuelve —un `consumes` sin proveedor— se rechaza al instalar: corrige el",
  "  manifiesto en lugar de insistir.",
  "- `build_extension` valida el módulo y devuelve `{ manifest, hash }`.",
  "- Pasa el **manifiesto completo** a `install_extension`: incluye `provenance` y no se puede",
  "  reconstruir a mano.",
].join("\n")

const PROMPT = `Read AUTHORING.md in the workspace before you start.

Create and install a Rorqual extension that exposes a tool named "slugify".

Behavior:
- Input: { text: string }.
- Output: string.
- Lowercase.
- Remove accents and diacritics: "Ñandú" -> "nandu".
- Replace one or more characters that are not a-z or 0-9 with "-".
- Trim leading and trailing "-".

Examples:
- "Hola Mundo" -> "hola-mundo"
- "Ñandú y más" -> "nandu-y-mas"
- "  Ya--listo  " -> "ya-listo"
- "Café_2026" -> "cafe-2026"

Call build_extension with id "slugify", purpose "Convert text to a slug", consumes ["tools"] and
the module text. Then call install_extension with exactly the manifest build_extension returned,
including provenance.

Do it now. Do not ask questions and do not wait for a confirmation.`

const CASES: readonly (readonly [text: string, expected: string])[] = [
  ["Hola Mundo", "hola-mundo"],
  ["Ñandú y más", "nandu-y-mas"],
  ["  Ya--listo  ", "ya-listo"],
  ["Café_2026", "cafe-2026"],
]

await runAuthoringSmoke({
  name: "authoring-open",
  tool: "slugify",
  prompt: PROMPT,
  files: { "AUTHORING.md": GUIDE },
  verify: async ({ execute, log }) => {
    for (const [text, expected] of CASES) {
      const output = await execute({ text })
      log(`[smoke] slugify(${JSON.stringify(text)}) = ${JSON.stringify(output)}`)
      if (String(output) !== expected) {
        throw new Error(
          `slugify(${JSON.stringify(text)}) returned ${JSON.stringify(output)}; expected ${
            JSON.stringify(expected)
          }`,
        )
      }
    }
  },
})
