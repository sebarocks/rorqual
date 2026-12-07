/**
 * Pruebas de M8, entrega E4.2: plugins de contexto y composición por defecto.
 *
 * Cubren el contexto de entorno (fecha/workspace/modo refrescable y reconciliable) y el cargador de
 * AGENTS.md/CLAUDE.md por `LocalFileSystemPort`: descubrimiento por ancestros, precedencia por nombre,
 * presupuesto con truncado y falla suave sin puerto o con archivos ilegibles.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  defaultComposition,
  environmentContextComponent,
  instructionsComponent,
  type LocalFileSystemPort,
  promptComponent,
  replayPrompt,
} from "../mod.ts"
import "../src/contracts.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"

const ENCODER = new TextEncoder()

/** Puerto de filesystem POSIX en memoria, suficiente para el cargador de instrucciones. */
class MemoryPort implements LocalFileSystemPort {
  readonly pathStyle = "posix" as const
  readonly #files = new Map<string, string>()

  add(path: string, content: string): void {
    this.#files.set(path, content)
  }

  realPath(path: string): Promise<string> {
    if (!this.#files.has(path)) return Promise.reject(notFound())
    return Promise.resolve(path)
  }

  stat(path: string): Promise<{ size: number; isFile: boolean; isDirectory: boolean }> {
    const content = this.#files.get(path)
    if (content === undefined) return Promise.reject(notFound())
    const size = ENCODER.encode(content).byteLength
    return Promise.resolve({ size, isFile: true, isDirectory: false })
  }

  readFile(path: string): Promise<Uint8Array> {
    const content = this.#files.get(path)
    if (content === undefined) return Promise.reject(notFound())
    return Promise.resolve(ENCODER.encode(content))
  }

  readDir(): Promise<readonly string[]> {
    return Promise.resolve([])
  }
}

function notFound(): Error {
  const error = new Error("not found")
  error.name = "NotFound"
  return error
}

async function open(
  fileSystem: MemorySessionFileSystem,
  composition: readonly import("../src/contracts.ts").Component[],
  options: { workspace?: string } = {},
): Promise<Context> {
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, { composition, ...options })
  return ctx
}

Deno.test("el contexto de entorno aporta workspace, modo y fecha y no se duplica", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await open(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      environmentContextComponent({ now: () => new Date("2026-11-04T10:30:00.000Z") }),
      agentComponent(),
    ],
    { workspace: "/ws/proj" },
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const context = session.session.context?.() ?? []
    const environments = context.filter((message) => message.source === "environment")
    assertEquals(environments.length, 1)
    assert(environments[0]?.content.includes("Workspace: /ws/proj"))
    assert(environments[0]?.content.includes("Execution mode: full"))
    assert(environments[0]?.content.includes("Today: 2026-11-04 (UTC)"))

    await session.agent.run("otra")
    const records = fileSystem.text(`sessions/${session.id}.jsonl`) ?? ""
    assertEquals(records.match(/"source":"environment"/g)?.length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el contexto de entorno se refresca cuando cambia la fecha", async () => {
  const fileSystem = new MemorySessionFileSystem()
  let day = "2026-11-04"
  const ctx = await open(fileSystem, [
    promptComponent({ identity: "Base." }),
    environmentContextComponent({ now: () => new Date(`${day}T10:00:00.000Z`) }),
    agentComponent(),
  ])
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("uno")
    day = "2026-11-05"
    await session.agent.run("dos")
    const context = session.session.context?.() ?? []
    const environments = context.filter((message) => message.source === "environment")
    assertEquals(environments.length, 1)
    assert(environments[0]?.content.includes("Today: 2026-11-05 (UTC)"))
    const records = fileSystem.text(`sessions/${session.id}.jsonl`) ?? ""
    assertEquals(records.match(/"source":"environment"/g)?.length, 2)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("las instrucciones se descubren de la raíz al workspace y respetan la precedencia", async () => {
  const port = new MemoryPort()
  port.add("/ws/AGENTS.md", "Reglas de la raíz")
  port.add("/ws/proj/CLAUDE.md", "Reglas del proyecto")
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await open(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      instructionsComponent({ fileSystem: port }),
      agentComponent(),
    ],
    { workspace: "/ws/proj" },
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const context = session.session.context?.() ?? []
    const projectContext = replayPrompt(context).sections.find(
      (section) => section.name === "project_context",
    )
    assert(projectContext !== undefined)
    const rootIndex = projectContext.text.indexOf("Instructions from: /ws/AGENTS.md")
    const projectIndex = projectContext.text.indexOf("Instructions from: /ws/proj/CLAUDE.md")
    assert(rootIndex >= 0)
    assert(projectIndex > rootIndex)
    assert(projectContext.text.includes("Reglas de la raíz"))
    assert(projectContext.text.includes("Reglas del proyecto"))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("un directorio con AGENTS y CLAUDE usa el primero por precedencia", async () => {
  const port = new MemoryPort()
  port.add("/ws/proj/AGENTS.md", "Gana AGENTS")
  port.add("/ws/proj/CLAUDE.md", "Pierde CLAUDE")
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await open(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      instructionsComponent({ fileSystem: port }),
      agentComponent(),
    ],
    { workspace: "/ws/proj" },
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const context = session.session.context?.() ?? []
    const text = replayPrompt(context).sections.find((section) =>
      section.name === "project_context"
    )?.text ?? ""
    assert(text.includes("Gana AGENTS"))
    assert(!text.includes("Pierde CLAUDE"))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("las instrucciones se truncan al presupuesto con un marcador visible", async () => {
  const port = new MemoryPort()
  port.add("/ws/AGENTS.md", "x".repeat(200))
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await open(
    fileSystem,
    [
      promptComponent({ identity: "Base." }),
      instructionsComponent({ fileSystem: port, maxBytes: 60 }),
      agentComponent(),
    ],
    { workspace: "/ws" },
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const context = session.session.context?.() ?? []
    const text = replayPrompt(context).sections.find((section) =>
      section.name === "project_context"
    )?.text ?? ""
    assert(text.includes("[instructions truncated: budget of 60 bytes exhausted]"))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("sin puerto de filesystem no hay sección de instrucciones", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await open(
    fileSystem,
    [promptComponent({ identity: "Base." }), instructionsComponent(), agentComponent()],
    { workspace: "/ws/proj" },
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const context = session.session.context?.() ?? []
    const names = replayPrompt(context).sections.map((section) => section.name)
    assertEquals(names, ["identity"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la composición por defecto junta prompt, entorno, instrucciones y agente", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = await open(
    fileSystem,
    defaultComposition({
      prompt: { identity: "Composición por defecto." },
      environment: { now: () => new Date("2026-11-04T00:00:00.000Z") },
      instructions: false,
    }),
  )
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const context = session.session.context?.() ?? []
    assertEquals(replayPrompt(context).sections.map((section) => section.name), ["identity"])
    assertEquals(context.some((message) => message.source === "environment"), true)
  } finally {
    await ctx.fiber.dispose()
  }
})
