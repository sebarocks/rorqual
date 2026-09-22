/**
 * Stroma — un runtime Deno-native de composición espaciotemporal.
 *
 * La Fase 1 expone el Context, la Fiber que posee los efectos y los primitivos de efecto con
 * inversos revertibles en LIFO. La Fase 2 añade las dependencias declarativas: `inject`,
 * `provide`, el acceso mediado y confinado, y la activación de un componente cuando sus
 * dependencias están satisfechas. La Fase 3 añade el lifecycle reactivo: una fiber se descarga y
 * se recarga cuando su resolución cambia, con `UNLOADING`/`FAILED`, `restart()` y `update()`, y
 * publica eventos de lifecycle (`internal/*`) que se observan como efectos mediados por el Context.
 *
 * Este módulo es el punto de extensión: Stroma no conoce ninguna key de dominio. Las
 * aplicaciones (como Rorqual) aumentan `Services` por declaration merging, de modo que
 * `inject`, `provide` y el acceso mediado comparten un mismo nombre tipado.
 */
export type { Component, ComponentInstaller } from "./src/runtime/component.ts"
export { Context } from "./src/runtime/context.ts"
export type {
  Cleanup,
  Effect,
  EffectIterator,
  EffectSetup,
  EffectValue,
  TeardownResult,
} from "./src/runtime/effect.ts"
export { ErrorCode, StromaError } from "./src/runtime/errors.ts"
export { EventBus, type Events, LifecycleEvent, type Listener } from "./src/runtime/events.ts"
export { Fiber, FiberState } from "./src/runtime/fiber.ts"
export type { DependencyKey, Services } from "./src/runtime/services.ts"
