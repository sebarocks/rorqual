import type { Context } from "./context.ts"
import type { EffectIterator } from "./effect.ts"
import type { DependencyKey } from "./services.ts"

/**
 * Instala los efectos de un componente.
 *
 * La forma canónica es devolver un `EffectIterator`: el iterador es la fuente de verdad de
 * los efectos del componente y cada valor emitido es el inverso de la etapa que acaba de
 * completarse. Un componente que no instala efectos devuelve un iterador vacío.
 */
export type ComponentInstaller = (
  ctx: Context,
  config: unknown,
) => EffectIterator | Promise<EffectIterator>

/** Contrato de un componente: lo que consume, lo que publica y cómo se instala. */
export interface Component {
  /** Keys que el componente consume; su ausencia impide la activación. */
  readonly inject: readonly DependencyKey[]
  /** Keys que el componente puede usar si están disponibles; su ausencia no impide la activación. */
  readonly optional?: readonly DependencyKey[]
  /** Keys que el componente puede publicar. */
  readonly provide: readonly DependencyKey[]
  readonly apply: ComponentInstaller
}
