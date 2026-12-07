/**
 * Fachada de Stroma para el lanzador.
 *
 * El lanzador añade la service key `a2ui` a las de Rorqual. Como JSR no acepta la ampliación global
 * de tipos (P61), el mapa se declara aquí y los alias `Context`/`Component` lo aplican.
 */
import { Context as StromaContext, type Fiber } from "@rorqual/stroma"
import type {
  Component as HarnessComponent,
  DependencyKey as HarnessDependencyKey,
  RorqualServices,
} from "@rorqual/harness"
import type { A2uiSurfaces } from "./a2ui/service.ts"

export { Fiber, FiberState, Loader, normalizeComponent } from "@rorqual/stroma"
export type { ComponentEntry, ModuleImporter } from "@rorqual/stroma"

/** Service keys de una composición del lanzador. */
export interface LauncherServices extends RorqualServices {
  /** Superficies A2UI vivas de la sesión (D295, D296). */
  a2ui: A2uiSurfaces
}

export type Services = LauncherServices
export type DependencyKey = HarnessDependencyKey

/** Contexto con las service keys del lanzador. */
export type Context = StromaContext & LauncherServices & {
  readonly root: Context
  derive(): Context
  use(component: Component, config?: unknown): Fiber
}

/** Constructor del contexto: solo se usa la fábrica estática de Stroma. */
export const Context = StromaContext as unknown as { create(): Context }

/**
 * Componente del lanzador: es el componente del arnés.
 *
 * La key `a2ui` solo la publica `renderUiComponent`; los componentes no la consumen, así que no
 * necesitan un mapa propio en `apply`. Quien la lee es la ruta, vía `session.service("a2ui")`.
 */
export type Component = HarnessComponent

/** Un componente del lanzador es un componente del arnés en el árbol de la sesión. */
export function asHarnessComponent(component: Component): HarnessComponent {
  return component
}

/** Colección de componentes del lanzador para el árbol de la sesión. */
export function asHarnessComponents(
  components: readonly Component[],
): readonly HarnessComponent[] {
  return components
}
