/**
 * Selección por consumidor (M0a): la raíz monta `models` y cada consumidor resuelve su ref.
 *
 * La prueba no usa red ni transporte: dos `Llm` falsos registrados bajo refs distintas dejan ver qué
 * modelo pidió la sesión y cuál pidió `ask`. Es el criterio de aceptación de M0a —una sesión y `ask`
 * con modelos distintos— sin depender de un proveedor real.
 */
import { assertEquals } from "@std/assert"
import { type LlmRequest, type ModelService, staticModels } from "@rorqual/harness"
import { compose } from "../src/compose.ts"
import { defaultModes } from "../src/modes/modes.ts"
import type { Selection } from "../src/contracts.ts"
import { parse } from "../src/args.ts"
import { basePorts, rootOptions, scriptedStdin, scriptedTerminal } from "./support/fakes.ts"

const registry = defaultModes()

const A = { provider: "fake", model: "a" } as const
const B = { provider: "fake", model: "b" } as const

function selectionFor(argv: readonly string[]): Selection {
  const parsed = parse(argv, registry)
  if (parsed.kind !== "selection") throw new Error(`expected selection, got ${parsed.kind}`)
  return parsed.selection
}

Deno.test("modelos: una sesión y ask resuelven refs distintas, sin red", async () => {
  const sessionRequests: LlmRequest[] = []
  const askRequests: LlmRequest[] = []

  // La sesión pide B explícitamente; `ask` toma el default del despliegue, que es A.
  const sessionModels = staticModels([
    {
      ref: A,
      llm: {
        complete: (request) => {
          sessionRequests.push(request)
          return Promise.resolve({ content: "respuesta de a" })
        },
      },
    },
    {
      ref: B,
      llm: {
        complete: (request) => {
          sessionRequests.push(request)
          return Promise.resolve({ content: "respuesta de b" })
        },
      },
    },
  ], { default: A })

  const session = await compose(
    registry,
    selectionFor(["repl"]),
    basePorts({ stdin: scriptedStdin([]) }),
    rootOptions({ models: sessionModels, tools: [] }),
  )
  try {
    const managed = await session.ctx.sessionStore.create({ model: B })
    assertEquals(await managed.agent.run("hola"), "respuesta de b")
    assertEquals(sessionRequests.length, 1)
    assertEquals(sessionRequests[0]?.model, B)
  } finally {
    await session.stop()
  }

  const askModels = staticModels([
    {
      ref: A,
      llm: {
        complete: (request) => {
          askRequests.push(request)
          return Promise.resolve({ content: "respuesta de a" })
        },
      },
    },
    {
      ref: B,
      llm: {
        complete: () => Promise.reject(new Error("ask must not use B")),
      },
    },
  ], { default: A })

  const ask = await compose(
    registry,
    selectionFor(["ask"]),
    basePorts({ terminal: scriptedTerminal(["¿qué modelo usas?"]) }),
    rootOptions({ models: askModels, tools: [] }),
  )
  await ask.start?.()
  try {
    assertEquals(askRequests.length, 1)
    assertEquals(askRequests[0]?.model, A)
  } finally {
    await ask.stop()
  }
})

Deno.test("modelos: sin default la sesión abre y el turno falla diciendo qué configurar", async () => {
  const models = staticModels(
    [{ ref: A, llm: { complete: () => Promise.resolve({ content: "no debería usarse" }) } }],
    { missing: "Set OPENAI_API_KEY and OPENAI_MODEL before sending a message" },
  )
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    basePorts({ stdin: scriptedStdin([]) }),
    rootOptions({ models, tools: [] }),
  )
  try {
    const managed = await handle.ctx.sessionStore.create()
    let message = ""
    try {
      await managed.agent.run("hola")
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    assertEquals(message, "Set OPENAI_API_KEY and OPENAI_MODEL before sending a message")
  } finally {
    await handle.stop()
  }
})

Deno.test("modelos: una ref que no resuelve falla al abrir la sesión", async () => {
  const models = staticModels([{ ref: A, llm: { complete: () => Promise.resolve({}) } }])
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    basePorts({ stdin: scriptedStdin([]) }),
    rootOptions({ models, tools: [] }),
  )
  try {
    const error = await handle.ctx.sessionStore
      .create({ model: { provider: "otro", model: "x" } })
      .then(() => undefined)
      .catch((caught: unknown) => caught)
    assertEquals((error as { code?: string } | undefined)?.code, "unknown_provider")
  } finally {
    await handle.stop()
  }
})

Deno.test("modelos: --dialect llega al resolutor de la sesión", async () => {
  const seen: (string | undefined)[] = []
  const models: ModelService = {
    default: A,
    catalog: () => [],
    providers: () => [],
    resolve: (ref, options) => {
      seen.push(options?.dialect)
      return {
        llm: { complete: () => Promise.resolve({ content: "ok" }) },
        info: { ref },
      }
    },
  }
  const handle = await compose(
    registry,
    selectionFor(["repl", "--provider", "fake", "--model", "a", "--dialect", "openai-responses"]),
    basePorts({ stdin: scriptedStdin([]) }),
    rootOptions({ models, tools: [] }),
  )
  try {
    await handle.ctx.sessionStore.create()
    assertEquals(seen, ["openai-responses"])
  } finally {
    await handle.stop()
  }
})
