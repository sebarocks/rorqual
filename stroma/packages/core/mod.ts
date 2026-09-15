/**
 * Stroma — un runtime Deno-native de composición espaciotemporal.
 *
 * La Fase 1 expone el Context, la Fiber que posee los efectos y los primitivos de efecto
 * con inversos revertibles en LIFO. Las dependencias declarativas, el lifecycle reactivo y
 * el loader declarativo llegan en las fases siguientes.
 *
 * Este módulo es el punto de extensión: Stroma no conoce ninguna key de dominio y las
 * aplicaciones (como Rorqual) aumentan `Services` por declaration merging.
 */
export { Context } from "./src/runtime/context.ts"
export { Fiber, FiberState } from "./src/runtime/fiber.ts"
export { ErrorCode, StromaError } from "./src/runtime/errors.ts"
export type {
  Cleanup,
  Effect,
  EffectIterator,
  EffectSetup,
  EffectValue,
  TeardownResult,
} from "./src/runtime/effect.ts"
