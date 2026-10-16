/**
 * Ejemplo ejecutable del loader declarativo (Fase 4 cerrada).
 *
 *   deno run examples/loader.ts
 *
 * Carga componentes locales desde una configuración declarativa, observa la composición, la
 * deshabilita y retira el loader. La configuración es la fuente de verdad: el loader reconcilia
 * las fibers activas con ella.
 */
import { Context, type Fiber, LifecycleEvent, Loader } from "@stroma/core"
import "./components/services.ts"

const ctx = Context.create()

ctx.on(LifecycleEvent.STATUS, (fiber, previous, current) => {
  console.log(`  [status] ${(fiber as Fiber).uid}: ${previous} -> ${current}`)
})

const loader = new Loader(ctx)
const url = (name: string) => new URL(`./components/${name}.ts`, import.meta.url).href

console.log("cargando counter y greeter...")
let report = await loader.reconcile([
  { id: "counter", url: url("counter") },
  { id: "greeter", url: url("greeter") },
])
console.log("reporte:", report)
console.log(`greeting: ${ctx.greeting.greet()}`)

console.log("deshabilitando greeter...")
report = await loader.reconcile([
  { id: "counter", url: url("counter") },
  { id: "greeter", url: url("greeter"), disabled: true },
])
console.log("reporte:", report)
console.log(`greeter cargado: ${loader.fiber("greeter") !== undefined}`)

console.log("retirando el loader...")
await loader.dispose()
console.log(`counter disponible: ${ctx.get("counter") !== undefined}`)
