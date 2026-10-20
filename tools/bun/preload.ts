/**
 * Preludio de `bun test`.
 *
 * La suite es la misma en los tres runtimes y sus pruebas se registran con `Deno.test`. Bun no
 * define ese global, así que se sostiene sobre `bun:test`: las pruebas siguen siendo las mismas y
 * el contrato no cambia.
 */
import { test } from "bun:test"
;(globalThis as { Deno?: unknown }).Deno = {
  test: (name: string, fn: () => Promise<void>) => test(name, fn),
}
