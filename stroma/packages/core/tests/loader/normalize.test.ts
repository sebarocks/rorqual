import { assertEquals, assertRejects } from "@std/assert"
import { ErrorCode, normalizeComponent, StromaError } from "@rorqual/stroma"
import { effects } from "../support/helpers.ts"

const apply = () => effects()

Deno.test("normalizeComponent acepta un componente directo", async () => {
  const component = await normalizeComponent({ inject: [], provide: [], apply })
  assertEquals(component.apply, apply)
})

Deno.test("normalizeComponent acepta la exportación nombrada `component`", async () => {
  const component = await normalizeComponent({ component: { inject: [], provide: [], apply } })
  assertEquals(component.apply, apply)
})

Deno.test("normalizeComponent acepta la exportación `default`", async () => {
  const component = await normalizeComponent({ default: { inject: [], provide: [], apply } })
  assertEquals(component.apply, apply)
})

Deno.test("normalizeComponent rellena inject y provide ausentes", async () => {
  const component = await normalizeComponent({ apply })
  assertEquals(component.inject, [])
  assertEquals(component.provide, [])
})

Deno.test("normalizeComponent resuelve una fábrica con la config", async () => {
  let received: unknown
  const component = await normalizeComponent(
    {
      default: (config: unknown) => {
        received = config
        return { inject: [], provide: [], apply }
      },
    },
    { n: 1 },
  )
  assertEquals(received, { n: 1 })
  assertEquals(component.apply, apply)
})

Deno.test("normalizeComponent rechaza un módulo sin componente", async () => {
  const error = await assertRejects(() => normalizeComponent({ nope: true }), StromaError)
  assertEquals(error.code, ErrorCode.INVALID_COMPONENT)
})
