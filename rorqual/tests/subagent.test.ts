/**
 * Pruebas de M11.1: el resolvedor de subagente y el techo de autoridad.
 *
 * El resolvedor es puro salvo por el registro de tools que consulta, así que se prueba con
 * definiciones fabricadas. El montaje se prueba contra un `Context` real: lo que importa es que la
 * fase 2 quede activa y que la retirada devuelva el árbol a su estado anterior.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context } from "@stroma/core"
import {
  type ApprovalPolicyContext,
  type AuthorityCeiling,
  compositionResolver,
  HarnessError,
  type SubagentPreset,
  type ToolDefinition,
} from "../mod.ts"
import "../src/contracts.ts"

/** Contexto de política mínimo: al resolvedor solo le importa el `kind` de la operación. */
function policyContext(kind: string): ApprovalPolicyContext {
  return { kind, sessionId: "parent", tool: "", input: null, summary: "" }
}

function ceiling(overrides: Partial<AuthorityCeiling> = {}): AuthorityCeiling {
  return { mode: "full", kinds: ["fs.write"], approval: () => "ask", ...overrides }
}

function preset(overrides: Partial<SubagentPreset> = {}): SubagentPreset {
  return { name: "explore", description: "Solo lectura", kinds: [], tools: [], ...overrides }
}

function resolver(presets: readonly SubagentPreset[], definitions: readonly ToolDefinition[] = []) {
  return compositionResolver({ presets, definitions: () => definitions })
}

Deno.test("el resolvedor degrada la política del padre: allow o deny, nunca ask", () => {
  const resolved = resolver([preset()]).resolve(
    "explore",
    ceiling({
      approval: (context) => {
        if (context.kind === "fs.write") return "allow"
        if (context.kind === "shell") return "deny"
        return "ask"
      },
    }),
  )

  assertEquals(resolved.approval(policyContext("fs.write")), "allow")
  // `deny` y `ask` se convierten en `deny`: un hijo no tiene canal humano y falla cerrado.
  assertEquals(resolved.approval(policyContext("shell")), "deny")
  assertEquals(resolved.approval(policyContext("web.mutate")), "deny")
})

Deno.test("la degradación lee la política viva, no una copia del montaje", () => {
  let verdict: "allow" | "ask" = "ask"
  const resolved = resolver([preset()]).resolve(
    "explore",
    ceiling({ approval: () => verdict }),
  )

  assertEquals(resolved.approval(policyContext("fs.write")), "deny")
  // Un `update` del padre posterior al montaje también alcanza al hijo.
  verdict = "allow"
  assertEquals(resolved.approval(policyContext("fs.write")), "allow")
})

Deno.test("un preset desconocido falla al resolver", () => {
  assertThrows(
    () => resolver([preset()]).resolve("work", ceiling()),
    HarnessError,
    "Unknown subagent preset",
  )
})

Deno.test("un preset no puede introducir un kind que el padre no produce", () => {
  assertThrows(
    () => resolver([preset({ kinds: ["shell"] })]).resolve("explore", ceiling()),
    HarnessError,
    'declares "shell"',
  )
  // Un padre sin `kinds` declarados no admite ninguno: el chequeo falla cerrado.
  assertThrows(
    () => resolver([preset({ kinds: ["fs.write"] })]).resolve("explore", ceiling({ kinds: [] })),
    HarnessError,
    "does not produce",
  )
})

Deno.test("un preset no puede heredar una tool ausente del registro del padre", () => {
  assertThrows(
    () => resolver([preset({ tools: ["read_file"] })]).resolve("explore", ceiling()),
    HarnessError,
    "which the parent does not have",
  )
})

Deno.test("una tool que autoriza en su servicio no se hereda", () => {
  const writeFile: ToolDefinition = {
    name: "write_file",
    authority: "service",
    execute: () => "no",
  }
  assertThrows(
    () => resolver([preset({ tools: ["write_file"] })], [writeFile]).resolve("explore", ceiling()),
    HarnessError,
    "authorizes outside the tool seam",
  )

  // Una tool del seam sí se hereda: la allowlist recorta el conjunto, no lo vacía.
  const echo: ToolDefinition = { name: "echo", execute: () => "ok" }
  const resolved = resolver([preset({ tools: ["echo"] })], [echo]).resolve("explore", ceiling())
  assertEquals(resolved.tools, ["echo"])
})

Deno.test("dos presets con el mismo nombre fallan al construir el resolvedor", () => {
  assertThrows(() => resolver([preset(), preset()]), TypeError, "Duplicate subagent preset")
})

Deno.test("el montaje activa la fase 2 y la retirada la desmonta", async () => {
  const probe: Component = {
    inject: [],
    provide: ["prompt"],
    apply: async function* (ctx) {
      yield ctx.provide("prompt", "mounted")
    },
  }
  const resolved = resolver([preset({ build: () => [probe] })]).resolve("explore", ceiling())
  const target = Context.create()

  assertEquals(target.get("prompt"), undefined)
  const unmount = await resolved.mount(target)
  assertEquals(target.get("prompt"), "mounted")
  await unmount()
  assertEquals(target.get("prompt"), undefined)

  await target.fiber.dispose()
})

Deno.test("un preset cuyo árbol no se puede construir falla al montar", async () => {
  const resolved = resolver([preset({
    build: () => {
      throw new Error("no build")
    },
  })]).resolve("explore", ceiling())
  const target = Context.create()

  await assertRejects(() => resolved.mount(target), Error, "no build")
  await target.fiber.dispose()
})
