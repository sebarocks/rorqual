/**
 * Smoke de extremo a extremo del despliegue de extensiones en Deno (M16, D156).
 *
 *   deno task smoke:deployment
 *
 * Usa el store real del perfil, el importador nativo y un LLM guionizado sin red:
 *
 * 1. instala `line_count` en un perfil con `installProfileArtifact` (el camino humano/CI, M14.6);
 * 2. una sesión abierta con ese perfil monta el artefacto y su tool desde el primer turno;
 * 3. el agente usa la tool;
 * 4. reabrir la sesión la vuelve a montar;
 * 5. retirar el artefacto del perfil y recargar la sesión lo desmonta.
 *
 * Es el único smoke de despliegue: los contratos de plataforma ya ejercitan el store de Node y Bun.
 */
import { Context } from "@rorqual/harness"
import {
  agentComponent,
  type CreateComponentInput,
  eventsComponent,
  extensionHostComponent,
  installProfileArtifact,
  type Llm,
  type ManagedSession,
  modelsProvider,
  removeProfileArtifact,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
} from "@rorqual/harness"
import { denoExtensionStore, denoSessionFileSystem } from "@rorqual/platform-deno"

const root = ".rorqual/smoke-deployment"
const sessions = `${root}/sessions`
const profile = "dev"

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

const input: CreateComponentInput = {
  id: "line_count",
  purpose: "Count the lines of a text.",
  inject: ["tools"],
  provide: [],
  source,
}

const store = denoExtensionStore({ home: root })

/** LLM guionizado: usa la tool del perfil en el primer turno y responde. */
function scriptedLlm(seen: string[][]): Llm {
  let step = 0
  return {
    complete({ tools }) {
      seen.push(tools.map((tool) => tool.name))
      step += 1
      if (step === 1) {
        return Promise.resolve({
          content: "",
          toolCalls: [{ id: "call-count", name: "line_count", input: { text: "uno\ndos\ntres" } }],
        })
      }
      return Promise.resolve({ content: "listo" })
    },
  }
}

const MODEL = { provider: "smoke", model: "smoke" } as const

async function build(llm: Llm): Promise<Context> {
  const ctx = Context.create()
  await Promise.all([
    ctx.use(eventsComponent()).await(),
    ctx.use(modelsProvider(staticModels([{ ref: MODEL, llm }], { default: MODEL }))).await(),
    ctx.use(toolsProvider([])).await(),
  ])
  await ctx.use(sessionStoreComponent({
    directory: sessions,
    workspace: Deno.cwd(),
    fileSystem: denoSessionFileSystem,
    model: MODEL,
    profile,
    composition: [
      extensionHostComponent({ store }),
      agentComponent(),
    ],
  })).await()
  return ctx
}

await Deno.remove(root, { recursive: true }).catch(() => undefined)

// 1. Instalación en el perfil: es la operación de despliegue, fuera de una sesión.
const installed = await installProfileArtifact({ store, profile, input })
check("el artefacto queda declarado en el perfil", installed.scope === "profile")

const seen: string[][] = []
const first = await build(scriptedLlm(seen))
let session: ManagedSession | undefined
try {
  session = await first.sessionStore.create()
  const listed = session.service("extensions")?.list() ?? []
  check(
    "la sesión monta el artefacto del perfil",
    listed.length === 1 && listed[0].id === "line_count",
  )
  check("el artefacto montado está activo", listed[0]?.state === "active")
  check("el perfil grabado es metadata de la sesión", session.profile === profile)
  check(
    "la tool del perfil existe antes del primer turno",
    session.tools.list().some((tool) => tool.name === "line_count"),
  )

  const answer = await session.agent.run("Necesito contar las líneas de un texto")
  check("el agente termina el run", answer === "listo")
  check("la tool está disponible en el primer turno", seen[0]?.includes("line_count") === true)
  const toolMessages = session.session.messages().filter((message) => message.role === "tool")
  check(
    "line_count cuenta las líneas",
    toolMessages.some((message) => message.name === "line_count" && message.content === "3"),
  )
} finally {
  await first.fiber.dispose()
}

if (session === undefined) throw new Error("the smoke session was not created")

// 2. Reabrir: el índice del perfil vuelve a montar el artefacto.
const second = await build({ complete: () => Promise.resolve({ content: "sin uso" }) })
try {
  const reopened = await second.sessionStore.open(session.id)
  if (!reopened) throw new Error("the session was not reopened")
  const listed = reopened.service("extensions")?.list() ?? []
  check("la extensión se restaura al reabrir", listed.length === 1 && listed[0].id === "line_count")
  check("la extensión restaurada está activa", listed[0]?.state === "active")
  check(
    "la tool restaurada existe en el registro",
    reopened.tools.list().some((tool) => tool.name === "line_count"),
  )

  // 3. Retirar del perfil y recargar: la sesión deja de montar el artefacto.
  await removeProfileArtifact({ store, profile, id: "line_count" })
  const reloaded = await second.sessionStore.reload(session.id)
  check(
    "la recarga deja el conjunto vacío",
    (reloaded.service("extensions")?.list().length ?? -1) === 0,
  )
  check(
    "la tool retirada desaparece del registro",
    !reloaded.tools.list().some((tool) => tool.name === "line_count"),
  )
} finally {
  await second.fiber.dispose()
}

await Deno.remove(root, { recursive: true }).catch(() => undefined)

console.log(
  failures === 0 ? "\nSmoke de despliegue: todo ok" : `\nSmoke de despliegue: ${failures} fallo(s)`,
)
if (failures > 0) Deno.exitCode = 1
