/**
 * Ejemplo ejecutable de la plataforma Deno: servidor HTTP, sesión y run completo.
 *
 *   deno task example:deno
 *
 * No usa red externa ni credenciales: el LLM es un stub y el servidor escucha en el puerto que el
 * sistema asigne. Ejercita los puertos de la plataforma —`serve` y `SessionFileSystem`— contra el
 * harness real.
 *
 * Este archivo y los de `platforms/node` y `platforms/bun` son casi idénticos **a propósito**: la
 * diferencia entre ellos es exactamente lo que hay que cambiar para mover el harness de runtime.
 */
import { Context } from "@stroma/core"
import {
  eventsComponent,
  type HarnessEvent,
  httpComponent,
  llmProvider,
  runManagerComponent,
  sessionStoreComponent,
  sseComponent,
  toolsProvider,
} from "@rorqual/harness"
import { denoFileSystem, denoServe, denoSessionFileSystem } from "@rorqual/platform-deno"
import { defaultComposition } from "@rorqual/harness"

const directory = ".rorqual/example-deno"
const ctx = Context.create()

await Promise.all([
  ctx.use(eventsComponent()).await(),
  ctx.use(llmProvider({
    complete: ({ messages }) => {
      const input = messages.filter((message) => message.role === "user").at(-1)?.content ?? ""
      return Promise.resolve({ content: `eco: ${input}` })
    },
  })).await(),
  ctx.use(toolsProvider([])).await(),
])
await ctx.use(
  sessionStoreComponent({
    directory,
    workspace: Deno.cwd(),
    fileSystem: denoSessionFileSystem,
    composition: defaultComposition({ instructions: { fileSystem: denoFileSystem } }),
  }),
).await()
await ctx.use(runManagerComponent()).await()

// La dirección se espera como promesa: `onListen` puede llegar después de montar el componente. En
// Deno y en Bun el bind es inmediato, pero en Node `listen` termina en su callback, así que asumir
// que ya está sería un ejemplo que solo funciona en dos de los tres runtimes.
const bound = Promise.withResolvers<{ hostname: string; port: number }>()
await ctx.use(httpComponent({
  serve: denoServe,
  port: 0,
  allowAnonymous: true,
  onListen: (address) => bound.resolve(address),
})).await()
await ctx.use(sseComponent()).await()
const { hostname, port } = await bound.promise
const origin = `http://${hostname}:${port}`

const health = await fetch(`${origin}/health`)
console.log(`[${origin}] /health -> ${health.status}`)

const created = await fetch(`${origin}/sessions`, { method: "POST" })
const session = await created.json() as { id: string }
console.log(`sesión creada: ${session.id}`)

// El desenlace se espera por el bus del harness y no sondeando el detalle: el evento es la fuente
// de verdad y evita una espera con plazo arbitrario.
const finished = new Promise<string>((resolve) => {
  const unsubscribe = ctx.events.subscribe((event: HarnessEvent) => {
    if (
      event.type === "run.completed" || event.type === "run.failed" ||
      event.type === "run.cancelled"
    ) {
      unsubscribe()
      resolve(event.type)
    }
  })
})
const started = await fetch(`${origin}/sessions/${session.id}/messages`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ message: "hola desde Deno" }),
})
console.log(`mensaje -> ${started.status}; desenlace: ${await finished}`)

const detail = await (await fetch(`${origin}/sessions/${session.id}`)).json() as {
  messages: { role: string; content: string }[]
}
for (const message of detail.messages) console.log(`  ${message.role}: ${message.content}`)

await ctx.fiber.dispose()
