import { ErrorCode, StromaError } from "./errors.ts"
import { describe, isAsyncIterable, isIterable, isNullable, isObject, isThenable } from "./utils.ts"

/** Deshace una transformación aplicada al Context. */
export type Cleanup = () => void | Promise<void>

/** Un efecto es su propio inverso. */
export type Effect = Cleanup

/** Valor producido al ejecutar un setup de efecto o una única etapa de un iterador. */
export type EffectValue =
  | void
  | Effect
  | Promise<void | Effect>
  | Iterable<Effect>
  | AsyncIterable<Effect>

/**
 * Ejecuta un efecto: instala un inverso, un iterador por etapas, o nada.
 *
 * Es un superconjunto de la forma del paper (`() => void | Effect | Promise<...>`):
 * acepta además iterables y generadores, que es lo que exige el drenaje por etapas.
 */
export type EffectSetup = () => EffectValue

/** Instalación por etapas: cada valor emitido es el inverso de la etapa que acaba de completarse. */
export type EffectIterator = AsyncIterable<Effect>

/** Resultado de revertir un conjunto de efectos. */
export interface TeardownResult {
  /**
   * Errores lanzados por los inversos. Los errores no omiten inversos: todos se ejecutan
   * aunque uno falle.
   */
  readonly errors: readonly unknown[]
  /**
   * Si el teardown llegó a completarse. Un teardown que recolectó errores puede estar
   * asentado igualmente: esos errores son recuperables.
   */
  readonly settled: boolean
}

/** Sumidero de errores lanzados al instalar o revertir efectos. */
export interface ErrorSink {
  report(error: unknown): void
}

/** Acumula errores para que sigan siendo observables en vez de descartarse en silencio. */
export class ErrorLog implements ErrorSink {
  #errors: unknown[] = []

  get errors(): readonly unknown[] {
    return this.#errors
  }

  report(error: unknown): void {
    this.#errors.push(error)
  }
}

/** Instalaciones en vuelo, esperadas antes de revertir cualquier inverso. */
export class PendingSet {
  #tasks = new Set<Promise<void>>()

  get size(): number {
    return this.#tasks.size
  }

  /** Sigue `task` hasta que se asiente. La tarea nunca debe rechazar. */
  track(task: Promise<void>): void {
    this.#tasks.add(task)
    task.then(() => {
      this.#tasks.delete(task)
    })
  }

  /** Espera a que todas las tareas seguidas se hayan asentado. */
  async settle(): Promise<void> {
    while (this.#tasks.size) {
      await Promise.all([...this.#tasks])
    }
  }
}

/**
 * Acumulador único de inversos de una fiber.
 *
 * Las entradas se añaden al registrarse y se revierten desde la cola, así que el orden de
 * reversión es LIFO. Una entrada es o bien un inverso, o bien el teardown del scope que
 * posee los inversos de un `Context.effect`.
 */
export class EffectStack {
  readonly pending = new PendingSet()
  readonly #sink: ErrorSink
  #entries: Cleanup[] = []

  constructor(sink: ErrorSink) {
    this.#sink = sink
  }

  /** Entradas pendientes de reversión. Cero tras un teardown completo. */
  get size(): number {
    return this.#entries.length
  }

  /** Añade una entrada y devuelve una función que la retira sin revertirla. */
  append(cleanup: Cleanup): Cleanup {
    this.#entries.push(cleanup)
    return () => {
      const index = this.#entries.indexOf(cleanup)
      if (index !== -1) this.#entries.splice(index, 1)
    }
  }

  /**
   * Revierte todas las entradas en orden LIFO y deja el acumulador vacío.
   *
   * Las entradas añadidas durante la reversión también se revierten (un disposer puede
   * instalar efectos nuevos), así que el bucle no termina hasta que el acumulador y las
   * instalaciones en vuelo están vacíos. Los errores se reportan al sink sin omitir el resto:
   * el sink es el canal único, porque los de un teardown anidado también llegan ahí y
   * devolverlos por separado daría una lista incompleta.
   */
  async drain(): Promise<void> {
    while (this.#entries.length || this.pending.size) {
      await this.pending.settle()
      const cleanup = this.#entries.pop()
      if (!cleanup) break
      try {
        const result = cleanup()
        if (isThenable(result)) await result
      } catch (error) {
        this.#sink.report(error)
      }
    }
  }
}

/** Revierte una lista consumiéndola desde la cola. Los errores no omiten entradas. */
async function revertAll(entries: Cleanup[], sink: ErrorSink): Promise<unknown[]> {
  const errors: unknown[] = []
  while (entries.length) {
    const cleanup = entries.pop()!
    try {
      const result = cleanup()
      if (isThenable(result)) await result
    } catch (error) {
      errors.push(error)
      sink.report(error)
    }
  }
  return errors
}

/**
 * Los inversos instalados por una única llamada a `Context.effect`, más la instalación en
 * vuelo que los alimenta.
 *
 * Un scope posee sus entradas; la fiber lo posee a él mediante una sola entrada en su
 * acumulador. Esa entrada se registra al crear el scope, de modo que un efecto anidado
 * (registrado después) revierte antes que el efecto que lo contiene.
 */
export class EffectScope {
  readonly #stack: EffectStack
  readonly #sink: ErrorSink
  readonly #epoch: () => unknown
  #entries: Cleanup[] = []
  #teardown: Promise<TeardownResult> | undefined
  #failed = false

  constructor(stack: EffectStack, sink: ErrorSink, epoch: () => unknown) {
    this.#stack = stack
    this.#sink = sink
    this.#epoch = epoch
  }

  /** Inversos que este scope todavía posee. */
  get size(): number {
    return this.#entries.length
  }

  /**
   * Si una instalación falló. Un fallo revierte las etapas ya completadas y deja el estado
   * observable para quien esté esperando el asentamiento (por ejemplo, la activación de un
   * componente, que debe quedarse inactiva).
   */
  get failed(): boolean {
    return this.#failed
  }

  /**
   * Ejecuta un setup y recolecta los inversos que instala.
   *
   * Un fallo sincrónico del setup se propaga al llamador, que decide revertir lo ya
   * recolectado.
   */
  run(setup: EffectSetup): void {
    const epoch = this.#epoch()
    this.#collect(setup(), epoch)
  }

  /** Recolecta los inversos de un valor ya producido, como el iterador de un componente. */
  install(value: EffectValue): void {
    this.#collect(value, this.#epoch())
  }

  /**
   * Espera la instalación en vuelo y revierte los inversos de este scope en orden LIFO.
   * Volver a llamarlo no repite trabajo: las entradas ya se consumieron.
   */
  teardown(): Promise<TeardownResult> {
    return (this.#teardown ??= (async () => {
      await this.#stack.pending.settle()
      return await this.#revert()
    })())
  }

  /** Revierte lo recolectado hasta ahora, sin esperar instalaciones en vuelo. */
  async #revert(): Promise<TeardownResult> {
    return { errors: await revertAll(this.#entries, this.#sink), settled: true }
  }

  /** Registra el fallo de una instalación y revierte las etapas que sí se completaron. */
  async #fail(error: unknown): Promise<void> {
    this.#failed = true
    this.#sink.report(error)
    await this.#revert()
  }

  #collect(value: unknown, epoch: unknown): void {
    if (isNullable(value)) return
    if (typeof value === "function") {
      this.#entries.push(value as Cleanup)
      return
    }
    if (!isObject(value)) {
      throw new StromaError(ErrorCode.INVALID_EFFECT, describe(value))
    }
    if (isThenable(value)) {
      this.#stack.pending.track(
        Promise.resolve(value)
          .then((resolved) => this.#collect(resolved, epoch))
          .catch((error) => this.#fail(error)),
      )
      return
    }
    if (isIterable<Effect>(value)) {
      for (const entry of value) this.#collect(entry, epoch)
      return
    }
    if (isAsyncIterable<Effect>(value)) {
      this.#stack.pending.track(this.#drain(value, epoch).catch((error) => this.#fail(error)))
      return
    }
    throw new StromaError(ErrorCode.INVALID_EFFECT, describe(value))
  }

  /**
   * Drena las etapas de un iterador.
   *
   * El epoch se comprueba antes de pedir la siguiente etapa: si cambió, se deja de drenar y
   * las etapas restantes nunca se ejecutan. La etapa que ya se estaba resolviendo se
   * conserva, porque su efecto sí ocurrió y debe poder revertirse.
   *
   * No se cierra el iterador con `return()`: cerrarlo dispararía los `finally` del generador,
   * que son código de etapas que no llegaron a completarse.
   */
  async #drain(source: AsyncIterable<Effect>, epoch: unknown): Promise<void> {
    const stages = source[Symbol.asyncIterator]()
    while (true) {
      if (this.#epoch() !== epoch) return
      const result = await stages.next()
      if (result.done) return
      this.#collect(result.value, epoch)
    }
  }
}
