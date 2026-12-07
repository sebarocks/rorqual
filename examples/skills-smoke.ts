/**
 * Smoke de skills (M24): la skill de ejemplo se descubre, se anuncia y se activa con la tool.
 *
 *   deno task smoke:skills
 *
 * Cruza el puerto real de filesystem de Deno con el descubrimiento, la sección `skills` del prompt y
 * `load_skill` con sus recursos. Usa un LLM simulado: no requiere credenciales ni red.
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  type Llm,
  llmProvider,
  memorySessionProvider,
  promptComponent,
  replayPrompt,
  skillsComponent,
  toolsProvider,
} from "@rorqual/harness"
import { denoFileSystem } from "@rorqual/platform-deno"

const ctx = Context.create()
const workspace = Deno.cwd()

const llm: Llm = {
  complete({ messages }) {
    const result = messages.findLast((message) => message.role === "tool")
    if (result) {
      return Promise.resolve({
        content: `Loaded ${result.content.length} characters of instructions.`,
      })
    }
    return Promise.resolve({
      content: "Voy a cargar la skill.",
      toolCalls: [{ id: "skill-1", name: "load_skill", input: { name: "release-notes" } }],
    })
  },
}

await ctx.use(llmProvider(llm)).await()
await ctx.use(toolsProvider([])).await()
await ctx.use(memorySessionProvider()).await()
await ctx.use(promptComponent({ identity: "Skills smoke." })).await()
// La skill de ejemplo vive en `examples/skills/<nombre>/SKILL.md`, así que ese directorio es la raíz
// de proyecto de este smoke. Un despliegue real usa `.rorqual/skills` y `.agents/skills`.
await ctx.use(
  skillsComponent({ fileSystem: denoFileSystem, projectDirs: ["examples/skills"] }),
  { workspace },
).await()
await ctx.use(agentComponent()).await()

const answer = await ctx.agent.run("Prepara las notas de la versión.")

const messages = ctx.session.messages()
const catalog = replayPrompt(messages).sections.find((section) => section.name === "skills")
if (catalog === undefined) throw new Error("the skills section is missing from the prompt")
if (!catalog.text.includes("<name>release-notes</name>")) {
  throw new Error("the sample skill was not announced in the catalog")
}
if (catalog.text.includes("# Release notes")) {
  throw new Error("the catalog leaked the body of the skill")
}

const result = messages.findLast((message) => message.role === "tool")
if (result === undefined) throw new Error("load_skill did not run")
if (!result.content.includes("# Release notes")) {
  throw new Error("the tool result does not carry the body of the skill")
}
const base = `Base directory for this skill: ${workspace}/examples/skills/release-notes`
if (!result.content.includes(base)) throw new Error(`the tool result does not carry "${base}"`)
if (!result.content.includes("<file>references/format.md</file>")) {
  throw new Error("the tool result does not list the resources of the skill")
}
if (result.content.includes("<file>SKILL.md</file>")) {
  throw new Error("the manifest leaked into the resource list")
}

await ctx.fiber.dispose()

console.log("skills: release-notes anunciada en el catálogo")
console.log(
  `skills: load_skill devolvió ${result.content.length} caracteres con su raíz y recursos`,
)
console.log(`skills: el modelo respondió «${answer}»`)
