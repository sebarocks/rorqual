/**
 * Ejemplo ejecutable de Stroma en su estado actual (Fase 3 cerrada).
 *
 *   deno run examples/hello.ts
 *
 * Muestra la API pública: composición de componentes, dependencias declarativas, acceso mediado,
 * eventos de lifecycle y descarga reactiva. No usa el loader ni el harness (fases 4-8).
 */
import { Context, type Fiber, LifecycleEvent } from "@rorqual/harness"

// Una aplicación aumenta `Services` por declaration merging: `inject`, `provide` y el acceso
// mediado (`ctx.clock`) comparten el mismo nombre tipado.
interface Clock {
  now(): number
}

declare module "@rorqual/stroma" {
  interface Services {
    clock: Clock
  }
}

const ctx = Context.create()

// La observabilidad es un efecto mediado: la suscripción vive en la fiber del contexto raíz.
ctx.on(LifecycleEvent.STATUS, (fiber, previous, current) => {
  console.log(`  [status] ${(fiber as Fiber).uid}: ${previous} -> ${current}`)
})

// Un provider publica `clock`. `provide` es un efecto revertible: al retirar el componente, la key
// desaparece del registro.
const clock = ctx.use({
  inject: [],
  provide: ["clock"],
  apply: async function* (c) {
    yield c.provide("clock", { now: () => Date.now() })
  },
})
await clock.await()
console.log(`provider clock: ${clock.state}`)

// Un consumidor se activa cuando `clock` está disponible y lo lee por acceso mediado.
const greeter = ctx.use({
  inject: ["clock"],
  provide: [],
  apply: async function* (c) {
    console.log(`  [greeter] activo, clock.now() = ${c.clock.now()}`)
    yield () => console.log("  [greeter] desactivado")
  },
})
await greeter.await()
console.log(`consumidor greeter: ${greeter.state}`)

// Retirar el provider descarga al consumidor de forma reactiva.
console.log("retirando el provider clock...")
await clock.dispose()
await greeter.await()
console.log(`consumidor greeter tras la retirada: ${greeter.state}`)
console.log(`unresolved: ${JSON.stringify(greeter.unresolved)}`)

// Un componente padre retira a sus hijos en cascada.
console.log("cascada padre -> hijos...")
const parent = ctx.use({
  inject: [],
  provide: [],
  apply: async function* (c) {
    c.use({
      inject: [],
      provide: [],
      apply: async function* () {
        yield () => console.log("  [hijo] desactivado")
      },
    })
    yield () => console.log("  [padre] desactivado")
  },
})
await parent.await()
await parent.dispose()
