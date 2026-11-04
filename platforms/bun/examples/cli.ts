/**
 * Local interactive CLI for the OpenAI-compatible harness, on the Bun platform.
 *
 *   bun run --tsconfig-override ./tools/bun/tsconfig.json platforms/bun/examples/cli.ts
 *
 * Bun carga `.env` por su cuenta.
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
import { bunFileSystem, bunSessionFileSystem, bunStdin } from "@rorqual/platform-bun"
import { defaultComposition } from "@rorqual/harness"

const apiKey = process.env.OPENAI_API_KEY
const model = process.env.OPENAI_MODEL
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
    baseUrl: process.env.OPENAI_BASE_URL,
  })),
  ctx.use(toolsProvider([calculateTool()])),
]
await Promise.all(providers.map((fiber) => fiber.await()))

const sessionStore = ctx.use(sessionStoreComponent({
  composition: defaultComposition({ instructions: { fileSystem: bunFileSystem } }),
  directory: ".rorqual/sessions",
  workspace: process.cwd(),
  fileSystem: bunSessionFileSystem,
}))
await sessionStore.await()
const runManager = ctx.use(runManagerComponent())
await runManager.await()
const cli = ctx.use(cliComponent({ stdin: bunStdin }))
await cli.await()

try {
  await ctx.cli.run()
} finally {
  await ctx.fiber.dispose()
}
