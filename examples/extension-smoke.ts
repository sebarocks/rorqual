/**
 * Smoke de extremo a extremo de la autoextensión en Deno.
 *
 *   deno task smoke:extension
 *
 * Usa el store real (`denoExtensionStore`), el importador nativo y un LLM guionizado sin red:
 *
 * 1. pide una capacidad que no existe;
 * 2. `create_component` instala `line_count` con aprobación real;
 * 3. la tool aparece en el turno siguiente y se ejecuta;
 * 4. `remove_component` la retira;
 * 5. se reinstala y se reabre la sesión, que la restaura;
 * 6. borrar la sesión limpia el directorio de extensiones.
 *
 * Es el único smoke de la fase: los contratos de plataforma ya ejercitan el store de Node y Bun.
 */
import { Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  type CreateComponentInput,
  createComponentTool,
  eventsComponent,
  extensionCleanupComponent,
  extensionHostComponent,
  listComponentsTool,
  type Llm,
  llmProvider,
  type ManagedSession,
  removeComponentTool,
  sessionStoreComponent,
  toolsProvider,
} from "@rorqual/harness"
import { denoExtensionStore, denoSessionFileSystem } from "@rorqual/platform-deno"

const sessionsDirectory = ".rorqual/smoke-extension-sessions"
const extensionsDirectory = ".rorqual/smoke-extension"

let failures = 0
function check(label: string, condition: boolean): void {
  console.log(`${condition ? "ok   " : "FALLA"} ${label}`)
  if (!condition) failures += 1
}

const source = `export const component = {
  inject: ["tools"],
  provide: [],
  apply: async function* (ctx) {
    yield ctx.tools.register({
      name: "line_count",
      description: "Count the lines of a text.",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
      execute(input) {
        return String(input.text.split("\\n").length)
      },
    })
  },
}
`

const createInput: CreateComponentInput = {
  id: "line_count",
  purpose: "Count the lines of a text.",
  inject: ["tools"],
  provide: [],
  source,
}

const store = denoExtensionStore({ directory: extensionsDirectory })

/** LLM guionizado: instala, usa la tool, la retira y responde. */
function scriptedLlm(seen: string[][]): Llm {
  let step = 0
  return {
    complete({ tools }) {
      seen.push(tools.map((tool) => tool.name))
      step += 1
      if (step === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-create", name: "create_component", input: createInput }],
        })
      }
      if (step === 2) {
        return Promise.resolve({
          content: "",
          toolCalls: [
            { id: "call-count", name: "line_count", input: { text: "uno\ndos\ntres" } },
          ],
        })
      }
      if (step === 3) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-remove", name: "remove_component", input: { id: "line_count" } }],
        })
      }
      return Promise.resolve({ content: "listo" })
    },
  }
}

async function build(llm: Llm): Promise<Context> {
  const ctx = Context.create()
  await Promise.all([
    ctx.use(eventsComponent()).await(),
    ctx.use(llmProvider(llm)).await(),
    ctx.use(toolsProvider([])).await(),
  ])
  await ctx.use(sessionStoreComponent({
    directory: sessionsDirectory,
    workspace: Deno.cwd(),
    fileSystem: denoSessionFileSystem,
    composition: [
      approvalComponent(),
      extensionHostComponent({ store }),
      createComponentTool(),
      removeComponentTool(),
      listComponentsTool(),
      agentComponent(),
    ],
  })).await()
  await ctx.use(extensionCleanupComponent({ store })).await()
  return ctx
}

async function waitFor(condition: () => Promise<boolean>, label: string): Promise<void> {
  const deadline = Date.now() + 5_000
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${label}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

await Deno.remove(extensionsDirectory, { recursive: true }).catch(() => undefined)
await Deno.remove(sessionsDirectory, { recursive: true }).catch(() => undefined)

// 1. Instalación, uso y retirada en un run completo, con aprobación real.
const seen: string[][] = []
const first = await build(scriptedLlm(seen))
let approvals = 0
let session: ManagedSession | undefined
try {
  session = await first.sessionStore.create()
  first.events.subscribe((event) => {
    if (event.type !== "approval.requested") return
    approvals += 1
    session?.service("approval")?.resolve(event.request.id, {
      outcome: "allowed",
      reason: "smoke de extensión",
    })
  })
  const answer = await session.agent.run("Necesito contar las líneas de un texto")
  check("el agente termina el run", answer === "listo")
  check("la aprobación se pidió una vez", approvals === 1)
  check("la tool no existía en el primer turno", !seen[0].includes("line_count"))
  check("la tool aparece en el turno siguiente", seen[1].includes("line_count"))
  check("la tool está presente mientras se retira", seen[2].includes("line_count"))
  check("la tool desaparece del turno posterior", !seen[3].includes("line_count"))

  const toolMessages = session.session.messages().filter((message) => message.role === "tool")
  check(
    "line_count cuenta las líneas",
    toolMessages.some((message) => message.name === "line_count" && message.content === "3"),
  )
  check(
    "remove_component retiró la tool",
    !session.tools.list().some((tool) => tool.name === "line_count"),
  )
  check(
    "la sesión no conserva extensiones tras la baja",
    (session.service("extensions")?.list().length ?? 0) === 0,
  )

  // 2. Reinstalación para probar la restauración al reabrir.
  const installed = await session.service("extensions")?.install(createInput)
  check("la reinstalación queda activa", installed?.state === "active")
} finally {
  await first.fiber.dispose()
}

// 3. Reabrir la sesión: el índice restaura la extensión y su tool.
if (session === undefined) throw new Error("the smoke session was not created")
const second = await build({
  complete: () => Promise.resolve({ content: "sin uso" }),
})
try {
  const restored = await second.sessionStore.open(session.id)
  if (!restored) throw new Error("the session was not restored")
  const listed = restored.service("extensions")?.list() ?? []
  check("la extensión se restaura al reabrir", listed.length === 1 && listed[0].id === "line_count")
  check("la extensión restaurada está activa", listed[0]?.state === "active")
  check(
    "la tool restaurada existe en el registro",
    restored.tools.list().some((tool) => tool.name === "line_count"),
  )

  // 4. Borrar la sesión: el listener de cleanup retira el directorio de extensiones.
  check("borrar la sesión funciona", await second.sessionStore.remove(session.id))
  await waitFor(
    async () => !(await store.listSessions()).includes(session.id),
    "the extension cleanup",
  )
  check(
    "el borrado no deja directorio de extensiones",
    !(await store.listSessions()).includes(session.id),
  )
} finally {
  await second.fiber.dispose()
}

await Deno.remove(extensionsDirectory, { recursive: true }).catch(() => undefined)
await Deno.remove(sessionsDirectory, { recursive: true }).catch(() => undefined)

console.log(
  failures === 0
    ? "\nSmoke de autoextensión: todo ok"
    : `\nSmoke de autoextensión: ${failures} fallo(s)`,
)
if (failures > 0) Deno.exitCode = 1
