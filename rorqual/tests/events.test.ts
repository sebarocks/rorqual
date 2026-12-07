import { assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import { eventsComponent, type HarnessEvent } from "../mod.ts"
import "../src/contracts.ts"

function created(sessionId: string): HarnessEvent {
  return { type: "session.created", sessionId }
}

Deno.test("el stream reproduce el backlog de arranque y sigue los eventos en vivo", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  // El backlog existe desde que se monta el bus, antes que cualquier suscriptor: esto es lo que
  // permite reencontrar los eventos que el store publica durante la recuperación.
  ctx.events.publish(created("a"))
  const stream = ctx.events.stream({ since: 0 })
  const iterator = stream.events[Symbol.asyncIterator]()

  assertEquals((await iterator.next()).value, { seq: 1, event: created("a") })
  assertEquals(ctx.events.lastSeq(), 1)
  ctx.events.publish(created("b"))
  assertEquals((await iterator.next()).value, { seq: 2, event: created("b") })

  stream.close()
  await iterator.return?.()
  await ctx.fiber.dispose()
})

Deno.test("el stream filtra por sesión", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const stream = ctx.events.stream({ sessionId: "a", since: 0 })
  const iterator = stream.events[Symbol.asyncIterator]()

  ctx.events.publish(created("a"))
  ctx.events.publish(created("b"))
  ctx.events.publish(created("a"))

  assertEquals((await iterator.next()).value?.event, created("a"))
  const second = await iterator.next()
  assertEquals(second.value, { seq: 3, event: created("a") })

  stream.close()
  await iterator.return?.()
  await ctx.fiber.dispose()
})

Deno.test("un suscriptor saturado descarta lo antiguo y lo cuenta sin bloquear al emisor", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent({ queueSize: 2, bufferSize: 8 })).await()
  const stream = ctx.events.stream()
  const iterator = stream.events[Symbol.asyncIterator]()

  // Nadie consume: si `publish` bloqueara o creciera sin límite, la cola no se vaciaría.
  for (let index = 1; index <= 5; index++) ctx.events.publish(created(`s${index}`))
  assertEquals(ctx.events.dropped(), 3)
  assertEquals((await iterator.next()).value?.seq, 4)

  stream.close()
  await iterator.return?.()
  await ctx.fiber.dispose()
})

Deno.test("cerrar el stream lo retira del bus y termina el iterador", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const stream = ctx.events.stream({ since: 0 })
  stream.close()
  ctx.events.publish(created("a"))

  const iterator = stream.events[Symbol.asyncIterator]()
  assertEquals((await iterator.next()).done, true)
  // El cierre es idempotente.
  stream.close()

  await ctx.fiber.dispose()
})

Deno.test("publish sigue siendo sincrónico para los observadores in-process", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const seen: string[] = []
  ctx.events.subscribe((event) => seen.push(event.type))

  ctx.events.publish(created("a"))

  // Sin await: el observador vio el evento en el mismo tick, como declara D60.
  assertEquals(seen, ["session.created"])
  assertEquals(ctx.events.dropped(), 0)

  await ctx.fiber.dispose()
})

Deno.test("lastSeqFor da la marca de cada sesión y la olvida al borrarla", async () => {
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  ctx.events.publish(created("a"))
  ctx.events.publish(created("b"))
  ctx.events.publish(created("a"))

  assertEquals(ctx.events.lastSeqFor("a"), 3)
  assertEquals(ctx.events.lastSeqFor("b"), 2)
  assertEquals(ctx.events.lastSeqFor("z"), 0)

  ctx.events.publish({ type: "session.deleted", sessionId: "a" })
  assertEquals(ctx.events.lastSeqFor("a"), 0)

  await ctx.fiber.dispose()
})
