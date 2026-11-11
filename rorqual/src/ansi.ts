/**
 * SGR mínimo para la CLI.
 *
 * Codifica color y énfasis; no mueve el cursor ni redibuja nada, porque eso sería una TUI (P16). El
 * módulo **no decide** si hay color: `supportsColor` traduce el puerto de terminal —TTY, `TERM` y
 * `NO_COLOR`— y el bucle construye el `Styler`. Así el mecanismo queda en el núcleo y la paleta en
 * el presenter, que sigue siendo sustituible (M17).
 */
import type { TerminalPort } from "./terminal.ts"

/** Códigos SGR que usa la presentación por defecto. */
const CODES = {
  dim: 2,
  red: 31,
  green: 32,
  yellow: 33,
  cyan: 36,
} as const

/** Estilo de la presentación: identidad cuando la superficie no admite ANSI. */
export interface Styler {
  dim(text: string): string
  red(text: string): string
  green(text: string): string
  yellow(text: string): string
  cyan(text: string): string
}

/** Estilo que no pinta: la salida es exactamente el texto recibido. */
const PLAIN: Styler = {
  dim: (text) => text,
  red: (text) => text,
  green: (text) => text,
  yellow: (text) => text,
  cyan: (text) => text,
}

/**
 * Construye el estilo.
 *
 * Se decide una vez por invocación: un cambio de terminal a mitad de sesión no es un caso que la
 * CLI soporte, y recalcularlo en cada línea costaría más que recordarlo.
 */
export function createStyler(enabled: boolean): Styler {
  if (!enabled) return PLAIN
  const wrap = (code: number) => (text: string) => `\u001b[${code}m${text}\u001b[0m`
  return {
    dim: wrap(CODES.dim),
    red: wrap(CODES.red),
    green: wrap(CODES.green),
    yellow: wrap(CODES.yellow),
    cyan: wrap(CODES.cyan),
  }
}

/** Hechos del terminal que deciden el color; el resto del harness no los necesita. */
const COLOR_FACTS = ["term", "no-color"] as const

/**
 * ¿La superficie admite ANSI?
 *
 * Solo con un terminal interactivo. `NO_COLOR` no vacío y `TERM=dumb` lo desactivan; una tubería o
 * un host sin terminal nunca lo activan. No mira `COLORTERM`: un terminal capaz sin esa variable
 * sigue admitiendo color.
 */
export function supportsColor(terminal: TerminalPort | undefined): boolean {
  if (terminal === undefined || !terminal.interactive) return false
  const facts = terminal.facts(COLOR_FACTS)
  if (facts["no-color"] !== undefined) return false
  return (facts.term ?? "").toLowerCase() !== "dumb"
}
