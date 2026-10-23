/**
 * Stroma — un runtime agnóstico de host para composición espaciotemporal.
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
 *
 * La Fase 4 añade el loader declarativo: una configuración versionada de entradas que el loader
 * reconcilia con las fibers activas, importando módulos locales y conservando la composición
 * anterior ante un fallo.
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
export {
  type ComponentEntry,
  type Configuration,
  CONFIGURATION_VERSION,
  normalizeEntries,
  parseConfiguration,
  serializeConfiguration,
} from "./src/loader/configuration.ts"
export { importComponent, type ModuleImporter } from "./src/loader/import-component.ts"
export {
  type EntryFailure,
  Loader,
  type LoaderOptions,
  type ReconcileReport,
} from "./src/loader/loader.ts"
export { type ComponentFactory, normalizeComponent } from "./src/loader/normalize-component.ts"
export { diffEntries, type EntryChange } from "./src/loader/reconcile.ts"
