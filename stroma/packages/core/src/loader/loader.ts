import type { Component } from "../runtime/component.ts"
import type { Context } from "../runtime/context.ts"
import { ErrorCode, StromaError } from "../runtime/errors.ts"
import { type Fiber, FiberState } from "../runtime/fiber.ts"
import { deepEqual } from "../runtime/utils.ts"
import { type ComponentEntry, normalizeEntries } from "./configuration.ts"
import { importComponent, type ModuleImporter } from "./import-component.ts"
import { diffEntries, type EntryChange } from "./reconcile.ts"

/** Opciones del loader. */
export interface LoaderOptions {
  /**
   * Base para resolver `url` relativas.
   *
   * Conviene pasarla siempre: es lo que hace explícita la resolución y lo que permite cargar
   * componentes desde el directorio de la aplicación sin depender de globals del host. Sin base, la
   * resolución cae en el directorio de este módulo (`import.meta.url`), que solo sirve como
   * *fallback* determinista: nunca resolve contra el directorio de trabajo.
   */
  readonly base?: string | URL
  /** Importador de módulos. Por defecto, el `import()` dinámico del host. */
  readonly importer?: ModuleImporter
}

/** Una entrada que no alcanzó un estado consistente. */
export interface EntryFailure {
  readonly id: string
  readonly error: unknown
}

/** Resultado de reconciliar un lote de cambios. */
export interface ReconcileReport {
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly updated: readonly string[]
  readonly failed: readonly EntryFailure[]
}

type ImportResult =
  | { readonly ok: true; readonly component: Component }
  | { readonly ok: false; readonly error: unknown }

/**
 * Loader declarativo: mantiene una configuración y reconcilia las fibers activas con ella.
 *
 * El loader posee un contexto derivado propio (`ctx`), así que todos los componentes que carga
 * cuelgan de un subárbol suyo: retirar el loader retira la composición entera, y un componente
 * cargado puede crear hijos con `ctx.use` que se retiran en cascada.
 *
 * La reconciliación es transaccional por entrada. Primero importa todo lo nuevo —una entrada que
 * no puede importarse no destruye la fiber anterior—, después retira lo que desaparece o se
 * reemplaza (liberando las keys antes de crear proveedores nuevos), luego crea lo nuevo, actualiza
 * las configuraciones y asienta el conjunto una sola vez. Una entrada que no alcanza un estado
 * consistente se revierte a su estado anterior, y la configuración comprometida refleja lo que
 * realmente corre.
 */
export class Loader {
  readonly #scope: Context
  readonly #base: URL
  readonly #importer: ModuleImporter
  #entries: ComponentEntry[] = []
  readonly #fibers = new Map<string, Fiber>()
  #disposed = false

  constructor(ctx: Context, options: LoaderOptions = {}) {
    this.#scope = ctx.derive()
    this.#base = toBase(options.base)
    this.#importer = options.importer ?? ((url) => import(resolveUrl(url, this.#base)))
    // La vida del loader queda atada a la del contexto que lo crea: retirar el padre retira la
    // composición cargada.
    ctx.effect(() => () => this.dispose())
  }

  /** La configuración comprometida: lo que realmente corre. */
  get entries(): readonly ComponentEntry[] {
    return this.#entries
  }

  /** El contexto derivado que posee los componentes cargados. */
  get ctx(): Context {
    return this.#scope
  }

  /** La fiber de una entrada, si está cargada. */
  fiber(id: string): Fiber | undefined {
    return this.#fibers.get(id)
  }

  /**
   * Reconcilia la composición con `entries` y devuelve el reporte del lote.
   *
   * Un `id` duplicado o una entrada malformada lanza antes de tocar el runtime. Los fallos de
   * importación, activación o veto se reportan en `failed` sin lanzar: la composición anterior se
   * conserva para esas entradas.
   */
  async reconcile(entries: readonly ComponentEntry[]): Promise<ReconcileReport> {
    this.#assertLive()
    const next = normalizeEntries(entries)
    const previous = new Map(this.#entries.map((entry) => [entry.id, entry]))
    const changes = diffEntries(this.#entries, next)

    const added: string[] = []
    const removed: string[] = []
    const updated: string[] = []
    const failed: EntryFailure[] = []

    // 1. Importar antes de tocar el runtime: una entrada que no puede importarse no destruye la
    //    fiber anterior.
    const imports = new Map<string, ImportResult>()
    await Promise.all(
      changes.filter(needsImport).map(async (change) => {
        try {
          imports.set(change.entry.id, { ok: true, component: await this.#import(change.entry) })
        } catch (error) {
          imports.set(change.entry.id, { ok: false, error })
        }
      }),
    )

    // 2. Retirar lo que desaparece o se reemplaza antes de crear nada: libera las keys para que un
    //    proveedor nuevo de la misma key no choque con el viejo.
    for (const change of changes) {
      if (change.kind === "remove") {
        await this.#remove(change.entry.id)
        removed.push(change.entry.id)
      } else if (change.kind === "disable") {
        await this.#remove(change.entry.id)
        updated.push(change.entry.id)
      } else if (change.kind === "replace") {
        const result = imports.get(change.entry.id)!
        if (!result.ok) {
          failed.push({ id: change.entry.id, error: result.error })
          continue
        }
        await this.#remove(change.entry.id)
      }
    }

    // 3. Crear lo nuevo.
    const created = new Set<string>()
    for (const change of changes) {
      if (change.kind !== "add" && change.kind !== "enable" && change.kind !== "replace") continue
      if (change.kind === "add" && change.entry.disabled) continue
      const result = imports.get(change.entry.id)!
      if (!result.ok) {
        // El fallo de un reemplazo ya se reportó en la fase de retirada.
        if (change.kind !== "replace") failed.push({ id: change.entry.id, error: result.error })
        continue
      }
      this.#create(change.entry, result.component)
      created.add(change.entry.id)
      if (change.kind === "add") added.push(change.entry.id)
      else updated.push(change.entry.id)
    }

    // 4. Actualizar configuraciones y asentar todo una sola vez.
    const updatedEntries = new Map<string, ComponentEntry>()
    const beforeErrors = new Map<string, number>()
    const updates: Promise<void>[] = []
    for (const change of changes) {
      if (change.kind !== "update") continue
      const fiber = this.#fibers.get(change.entry.id)
      if (!fiber) continue
      updatedEntries.set(change.entry.id, change.entry)
      beforeErrors.set(change.entry.id, fiber.errors.length)
      updates.push(fiber.update(change.entry.config))
      updated.push(change.entry.id)
    }
    await Promise.allSettled(updates)
    await this.#settle()

    // 5. Consistencia: una entrada que no alcanzó un estado consistente se revierte a la anterior.
    for (const id of [...created]) {
      const fiber = this.#fibers.get(id)
      if (!fiber || !isInconsistent(fiber, 0)) continue
      failed.push({ id, error: lastError(fiber) })
      drop(added, id)
      drop(updated, id)
      await this.#restore(id, previous.get(id))
    }
    for (const [id, before] of beforeErrors) {
      const fiber = this.#fibers.get(id)
      if (!fiber) continue
      const entry = updatedEntries.get(id)!
      if (!deepEqual(fiber.config, entry.config)) {
        // El reemplazo fue vetado por `internal/update`: la config no cambió.
        failed.push({ id, error: new StromaError(ErrorCode.UPDATE_VETOED) })
        drop(updated, id)
        continue
      }
      if (!isInconsistent(fiber, before)) continue
      failed.push({ id, error: lastError(fiber) })
      drop(updated, id)
      const prior = previous.get(id)
      if (prior) await fiber.update(prior.config)
    }

    // Una reversión puede volver a activar una fiber y notificar a sus consumidores; se asienta
    // antes de dar el lote por convergido.
    await this.#settle()

    // 6. La configuración comprometida refleja lo que realmente corre.
    const committed = new Map(next.map((entry) => [entry.id, entry]))
    for (const failure of failed) {
      const prior = previous.get(failure.id)
      if (prior) committed.set(failure.id, prior)
      else committed.delete(failure.id)
    }
    this.#entries = [...committed.values()]

    return { added, removed, updated, failed }
  }

  /** Retira todos los componentes cargados y el contexto del loader. Idempotente. */
  async dispose(): Promise<void> {
    if (this.#disposed) return
    this.#disposed = true
    await this.#scope.fiber.dispose()
    this.#fibers.clear()
    this.#entries = []
  }

  #assertLive(): void {
    if (this.#disposed) throw new StromaError(ErrorCode.LOADER_DISPOSED)
  }

  async #import(entry: ComponentEntry): Promise<Component> {
    // El importador recibe la `url` tal como está escrita; el importador por defecto la resuelve
    // contra la base. Así un importador propio (un registro en memoria, una política) ve la misma
    // `url` que la configuración.
    return await importComponent(entry.url, this.#importer)
  }

  #create(entry: ComponentEntry, component: Component): Fiber {
    const fiber = this.#scope.use(component, entry.config)
    this.#fibers.set(entry.id, fiber)
    return fiber
  }

  async #remove(id: string): Promise<void> {
    const fiber = this.#fibers.get(id)
    this.#fibers.delete(id)
    if (fiber) await fiber.dispose()
  }

  /**
   * Asienta toda la composición hasta que ninguna fiber cambie de estado.
   *
   * `fiber.await()` solo espera las transiciones ya arrancadas. Una activación que publica una key
   * notifica a sus consumidores y les arranca una transición *después* de que su propio `await()`
   * haya vuelto, así que una sola pasada no basta: se repite hasta que una pasada completa no
   * cambie ningún estado y no quede ninguna fiber transitoria. Así el lote converge una sola vez
   * por fiber afectada, sin importar el orden en que se crearon.
   */
  async #settle(limit = 1000): Promise<void> {
    const fibers = [...this.#fibers.values()]
    for (let pass = 0; pass < limit; pass++) {
      const before = fibers.map((fiber) => fiber.state)
      await Promise.all(fibers.map((fiber) => fiber.await()))
      const after = fibers.map((fiber) => fiber.state)
      const transient = after.some((state) =>
        state === FiberState.LOADING || state === FiberState.UNLOADING
      )
      if (!transient && before.every((state, index) => state === after[index])) return
    }
    throw new StromaError(ErrorCode.RECONCILE_DIVERGED)
  }

  /** Revierte una entrada a su estado anterior, si lo tenía. */
  async #restore(id: string, prior: ComponentEntry | undefined): Promise<void> {
    await this.#remove(id)
    if (!prior || prior.disabled) return
    try {
      const component = await this.#import(prior)
      this.#create(prior, component)
    } catch {
      // La composición anterior no se pudo restaurar; el fallo original ya está reportado.
    }
  }
}

/** Si un cambio necesita importar un módulo antes de aplicarse. */
function needsImport(change: EntryChange): boolean {
  if (change.kind === "replace" || change.kind === "enable") return true
  if (change.kind === "add") return !change.entry.disabled
  return false
}

/**
 * Si una fiber no alcanzó un estado consistente.
 *
 * `FAILED` es un teardown que no pudo revertir sus efectos. `PENDING` con errores nuevos es una
 * activación que falló (por ejemplo, un conflicto de provider): una fiber `PENDING` sin errores
 * nuevos solo está esperando una dependencia.
 */
function isInconsistent(fiber: Fiber, before: number): boolean {
  if (fiber.state === FiberState.FAILED) return true
  return fiber.state === FiberState.PENDING && fiber.errors.length > before
}

function lastError(fiber: Fiber): unknown {
  return fiber.errors[fiber.errors.length - 1] ??
    new StromaError(ErrorCode.INVALID_COMPONENT, "component did not reach a consistent state")
}

function drop(list: string[], value: string): void {
  const index = list.indexOf(value)
  if (index !== -1) list.splice(index, 1)
}

/**
 * Normaliza la base de resolución de URLs.
 *
 * No consulta ningún global del host: sin `base` el valor por defecto es el directorio de este
 * módulo, que es determinista y no depende del proceso. Un host que quiera resolver contra su
 * directorio de trabajo lo dice explícitamente al componer (`new Loader(ctx, { base })`).
 */
function toBase(base: string | URL | undefined): URL {
  if (base instanceof URL) return base
  if (typeof base === "string") {
    try {
      return new URL(base)
    } catch {
      return new URL(`file://${base.replace(/\/?$/, "/")}`)
    }
  }
  return new URL("./", import.meta.url)
}

/** Resuelve una `url` relativa contra la base; deja intacta una absoluta. */
function resolveUrl(url: string, base: URL): string {
  try {
    return new URL(url, base).href
  } catch {
    return url
  }
}
