/**
 * Smoke test opt-in del `session-store` contra el sistema de archivos real.
 *
 * Los tests automáticos usan un filesystem en memoria para no ampliar los permisos del proceso de
 * tests. Este ejemplo ejercita el puerto de la plataforma Deno —lecturas ausentes, `rename`,
 * cuarentena, borrado transaccional y apertura bajo demanda— con el mismo código que corre en
 * producción:
 *
 *   deno task smoke:store
 */
import { Context } from "@rorqual/harness"
import {
  eventsComponent,
  type Llm,
  modelsProvider,
  runManagerComponent,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
} from "@rorqual/harness"
import { denoSessionFileSystem } from "@rorqual/platform-deno"

const MODEL = { provider: "smoke", model: "smoke" } as const
const directory = ".rorqual/smoke"
let failures = 0

function check(label: string, condition: boolean): void {
  console.log(`${condition ? "ok   " : "FALLA"} ${label}`)
  if (!condition) failures += 1
}

function files(): string[] {
  return [...Deno.readDirSync(directory)].map((entry) => entry.name).sort()
}

async function setup(llm?: Llm): Promise<Context> {
  const ctx = Context.create()
  await Promise.all([
    ctx.use(eventsComponent()).await(),
    ctx.use(
      modelsProvider(staticModels([{
        ref: MODEL,
        llm: llm ?? { complete: () => Promise.resolve({ content: "smoke" }) },
      }], { default: MODEL })),
    ).await(),
    ctx.use(toolsProvider([])).await(),
  ])
  await ctx.use(
    sessionStoreComponent({
      directory,
      workspace: Deno.cwd(),
      fileSystem: denoSessionFileSystem,
      model: MODEL,
    }),
  ).await()
  await ctx.use(runManagerComponent()).await()
  return ctx
}

await Deno.remove(directory, { recursive: true }).catch(() => undefined)
await Deno.mkdir(directory, { recursive: true })

// 1. Alta y persistencia.
const first = await setup()
const session = await first.sessionStore.create()
await session.session.append({ role: "user", content: "hola" })
await first.fiber.dispose()
check("la sesión queda en disco", files().includes(`${session.id}.jsonl`))

// 2. Recuperación perezosa, cuarentena y tumba huérfana.
await Deno.writeTextFile(`${directory}/roto.jsonl`, "{no es json}\n")
await Deno.writeTextFile(`${directory}/fantasma.jsonl.deleting`, "{}\n")
const second = await setup()
check(
  "la sesión se lista sin abrirla",
  second.sessionStore.list().map((s) => s.id).join() === session.id,
)
check(
  "el transcript se abre bajo demanda",
  (await second.sessionStore.open(session.id))?.session.messages()[0]?.content === "hola",
)
check(
  "el archivo ilegible queda en cuarentena",
  second.sessionStore.quarantined().map((q) => q.id).join() === "roto",
)
check("la tumba huérfana se limpia", !files().some((name) => name.endsWith(".deleting")))
check("el archivo ilegible se conserva", files().includes("roto.jsonl.corrupt"))
await second.fiber.dispose()

// 3. Borrado transaccional: rechazado con una ejecución en vuelo, efectivo después.
let markStarted!: () => void
const started = new Promise<void>((resolve) => markStarted = resolve)
const third = await setup({
  complete({ signal }) {
    markStarted()
    return new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
    })
  },
})
const run = await third.runManager.start(session.id, "bloquea")
await started
const rejected = await third.sessionStore.remove(session.id).then(() => false, () => true)
check("borrar con una ejecución activa se rechaza", rejected)
third.runManager.cancel(session.id)
await run.done
check("borrar sin ejecución funciona", await third.sessionStore.remove(session.id))
check("no quedan archivo ni tumba", !files().some((name) => name.startsWith(session.id)))
await third.fiber.dispose()

console.log(
  failures === 0
    ? "\nSmoke del session-store: todo ok"
    : `\nSmoke del session-store: ${failures} fallo(s)`,
)
if (failures > 0) Deno.exitCode = 1
