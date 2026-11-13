/**
 * Diff de líneas para la presentación de escrituras (M17.4).
 *
 * Es puro y acotado: no toca hosts ni sesión. La terminal solo necesita el tramo distinto y dos
 * recuentos, así que no hay cabeceras `@@` ni contexto: eso es un parche, no una vista.
 *
 * El prefijo y el sufijo comunes se recortan antes de calcular la subsecuencia, de modo que un
 * archivo grande con un cambio pequeño entra en el presupuesto. Si aun así el tramo cambiado es
 * demasiado grande, se devuelve `undefined` y la presentación se queda con el resumen.
 */

/** Un cambio del diff, ya en el orden en que se muestra. */
export interface LineChange {
  readonly kind: "add" | "remove"
  readonly text: string
}

/**
 * Presupuesto del diff.
 *
 * `maxLines` acota el **tramo cambiado** por lado (no el archivo completo) y `maxChars` el contenido
 * de cada lado: un archivo de un millón de líneas con una línea distinta no entra, porque comparar
 * el tramo tampoco es gratis y la terminal no lo va a mostrar entero.
 */
export interface DiffBudget {
  readonly maxLines: number
  readonly maxChars: number
}

/** Resultado: totales del tramo cambiado y los cambios en orden. */
export interface LineDiff {
  readonly added: number
  readonly removed: number
  readonly changes: readonly LineChange[]
}

const DEFAULT_BUDGET: DiffBudget = { maxLines: 1000, maxChars: 256 * 1024 }

export function diffLines(
  before: string,
  after: string,
  budget: DiffBudget = DEFAULT_BUDGET,
): LineDiff | undefined {
  if (before.length > budget.maxChars || after.length > budget.maxChars) return undefined

  const previous = splitLines(before)
  const next = splitLines(after)
  let start = 0
  while (start < previous.length && start < next.length && previous[start] === next[start]) start++
  let endPrevious = previous.length
  let endNext = next.length
  while (
    endPrevious > start &&
    endNext > start &&
    previous[endPrevious - 1] === next[endNext - 1]
  ) {
    endPrevious--
    endNext--
  }

  const left = previous.slice(start, endPrevious)
  const right = next.slice(start, endNext)
  if (left.length > budget.maxLines || right.length > budget.maxLines) return undefined

  return lcsDiff(left, right)
}

/** Subsecuencia común más larga sobre el tramo distinto, con backtracking. */
function lcsDiff(left: readonly string[], right: readonly string[]): LineDiff {
  const rows = left.length
  const columns = right.length
  const width = columns + 1
  // 16 bits bastan: el presupuesto acota cada lado a 1000 líneas.
  const table = new Uint16Array((rows + 1) * width)
  for (let row = 1; row <= rows; row++) {
    const current = row * width
    const previous = current - width
    for (let column = 1; column <= columns; column++) {
      table[current + column] = left[row - 1] === right[column - 1]
        ? table[previous + column - 1]! + 1
        : Math.max(table[previous + column]!, table[current + column - 1]!)
    }
  }

  const changes: LineChange[] = []
  let added = 0
  let removed = 0
  let row = rows
  let column = columns
  while (row > 0 || column > 0) {
    if (row > 0 && column > 0 && left[row - 1] === right[column - 1]) {
      row--
      column--
      continue
    }
    if (
      column > 0 &&
      (row === 0 || table[row * width + column - 1]! >= table[(row - 1) * width + column]!)
    ) {
      changes.push({ kind: "add", text: right[column - 1]! })
      added++
      column--
    } else {
      changes.push({ kind: "remove", text: left[row - 1]! })
      removed++
      row--
    }
  }
  changes.reverse()
  return { added, removed, changes }
}

/** Líneas de un texto, sin contar el salto final como una línea vacía. */
function splitLines(value: string): string[] {
  if (value.length === 0) return []
  const lines = value.split(/\r?\n/)
  if (lines.at(-1) === "") lines.pop()
  return lines
}
