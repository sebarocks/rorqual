/**
 * Estilo ANSI (M17.3).
 *
 * El módulo solo codifica SGR y decide capacidad: no conoce la paleta ni el transcript. Estas
 * pruebas fijan las dos mitades: sin permiso la salida es identidad, y el permiso depende del
 * terminal (TTY, `TERM`, `NO_COLOR`), nunca de una variable global leída por el harness.
 */
import { assertEquals } from "@std/assert"
import { createStyler, supportsColor } from "../mod.ts"
import type { TerminalPort } from "../mod.ts"
import "../src/contracts.ts"

function fakeTerminal(
  options: { readonly interactive?: boolean; readonly facts?: Readonly<Record<string, string>> } =
    {},
): TerminalPort {
  return {
    interactive: options.interactive ?? true,
    facts(names) {
      const facts: Record<string, string> = {}
      for (const name of names) {
        const value = options.facts?.[name]
        if (value !== undefined) facts[name] = value
      }
      return facts
    },
    ask: () => Promise.resolve(undefined),
  }
}

Deno.test("createStyler desactivado devuelve el texto tal cual", () => {
  const ink = createStyler(false)
  for (const paint of [ink.dim, ink.red, ink.green, ink.yellow, ink.cyan]) {
    assertEquals(paint("texto"), "texto")
  }
})

Deno.test("createStyler activado envuelve con SGR y resetea", () => {
  const ink = createStyler(true)
  assertEquals(ink.dim("x"), "\u001b[2mx\u001b[0m")
  assertEquals(ink.red("x"), "\u001b[31mx\u001b[0m")
  assertEquals(ink.green("x"), "\u001b[32mx\u001b[0m")
  assertEquals(ink.yellow("x"), "\u001b[33mx\u001b[0m")
  assertEquals(ink.cyan("x"), "\u001b[36mx\u001b[0m")
})

Deno.test("supportsColor exige un terminal interactivo", () => {
  assertEquals(supportsColor(undefined), false)
  assertEquals(supportsColor(fakeTerminal({ interactive: false })), false)
  assertEquals(supportsColor(fakeTerminal()), true)
})

Deno.test("supportsColor respeta NO_COLOR y TERM=dumb", () => {
  assertEquals(supportsColor(fakeTerminal({ facts: { "no-color": "1" } })), false)
  assertEquals(supportsColor(fakeTerminal({ facts: { term: "dumb" } })), false)
  assertEquals(supportsColor(fakeTerminal({ facts: { term: "DUMB" } })), false)
  assertEquals(supportsColor(fakeTerminal({ facts: { term: "xterm-256color" } })), true)
})
