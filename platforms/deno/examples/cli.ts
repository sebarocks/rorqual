/**
 * Local interactive CLI for the OpenAI-compatible harness.
 *
 *   OPENAI_API_KEY=... OPENAI_MODEL=... deno run \
 *     --allow-env=OPENAI_API_KEY,OPENAI_MODEL,OPENAI_BASE_URL --allow-net \
 *     --allow-read=.rorqual/sessions --allow-write=.rorqual/sessions platforms/deno/examples/cli.ts
 */
import { Context } from "@stroma/core"
import {
  calculateTool,
  cliComponent,
  eventsComponent,
  openAiCompatibleProvider,
  runManagerComponent,
  sessionStoreComponent,
  toolsProvider,
} from "@rorqual/harness"
import { denoFileSystem, denoSessionFileSystem, denoStdin } from "@rorqual/platform-deno"
import { defaultComposition } from "@rorqual/harness"

const apiKey = Deno.env.get("OPENAI_API_KEY")
const model = Deno.env.get("OPENAI_MODEL")
if (!apiKey || !model) {
  throw new Error("Set OPENAI_API_KEY and OPENAI_MODEL before starting the CLI")
}

const ctx = Context.create()
const providers = [
  // Un observador que falla no interrumpe el agente, pero tampoco debe ser invisible.
  ctx.use(eventsComponent({ onError: (error) => console.error("observer error:", error) })),
  ctx.use(openAiCompatibleProvider({
    apiKey,
    model,
    baseUrl: Deno.env.get("OPENAI_BASE_URL"),
  })),
  ctx.use(toolsProvider([calculateTool()])),
]
await Promise.all(providers.map((fiber) => fiber.await()))

const sessionStore = ctx.use(sessionStoreComponent({
  composition: defaultComposition({ instructions: { fileSystem: denoFileSystem } }),
  directory: ".rorqual/sessions",
  workspace: Deno.cwd(),
  fileSystem: denoSessionFileSystem,
}))
await sessionStore.await()
const runManager = ctx.use(runManagerComponent())
await runManager.await()
const cli = ctx.use(cliComponent({ stdin: denoStdin }))
await cli.await()

try {
  await ctx.cli.run()
} finally {
  await ctx.fiber.dispose()
}
