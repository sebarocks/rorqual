/**
 * Ejemplo ejecutable del loader declarativo (Fase 4 cerrada).
 *
 *   deno run --allow-read examples/loader.ts
 *
 * Carga componentes locales desde una configuración declarativa, observa la composición, la
 * deshabilita y retira el loader. La configuración es la fuente de verdad: el loader reconcilia
 * las fibers activas con ella. El permiso de lectura cubre el `import()` dinámico de los
 * componentes; la base de resolución se pasa explícita.
 */
import { Context, type Fiber, LifecycleEvent, Loader } from "@rorqual/harness"
import "./components/services.ts"

const ctx = Context.create()

ctx.on(LifecycleEvent.STATUS, (fiber, previous, current) => {
  console.log(`  [status] ${(fiber as Fiber).uid}: ${previous} -> ${current}`)
})

// La base se pasa explícitamente: el núcleo no consulta el directorio de trabajo, así que este
// ejemplo sería el mismo en cualquier host.
const loader = new Loader(ctx, { base: new URL("./", import.meta.url) })
const url = (name: string) => `./components/${name}.ts`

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
