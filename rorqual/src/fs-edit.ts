/**
 * Ayudantes puros de la escritura y la edición de archivos (M10/M10b).
 *
 * La capacidad `fs` es la dueña de la política —observación, límites, modo, aprobación y
 * auditoría—; el backend local usa `contentHash` para producir la `FsVersion` y `applyExactEdit`
 * para la edición. Aquí solo viven las operaciones que no tocan el puerto, aisladas para poder
 * probarlas sin filesystem y para que `applyExactEdit` sea la única definición de «qué es una
 * edición no ambigua».
 *
 * La huella es SHA-256 en hexadecimal, la misma moneda que la huella del input de una aprobación
 * (M4a) y el `id@hash` de un artefacto (P2 e I9): el backend local compara contenido, no fechas
 * (D130/D132).
 */
import type { FsEditRequest } from "./contracts.ts"
import { HarnessError, HarnessErrorCode } from "./errors.ts"

/** SHA-256 en hexadecimal del contenido: la `FsVersion` que produce el backend local. */
export async function contentHash(bytes: Uint8Array): Promise<string> {
  // La copia evita la variante `Uint8Array<ArrayBufferLike>` del puerto, que `crypto.subtle` no
  // acepta cuando el búfer podría ser compartido; el contenido ya está acotado por `maxBytes`.
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Número de apariciones **no solapadas** de `needle` en `text`. */
export function countOccurrences(text: string, needle: string): number {
  if (needle.length === 0) return 0
  let count = 0
  let index = text.indexOf(needle)
  while (index !== -1) {
    count++
    index = text.indexOf(needle, index + needle.length)
  }
  return count
}

/**
 * Aplica un reemplazo exacto y devuelve el contenido resultante.
 *
 * No es una expresión regular ni un parche: `oldText` se busca literal. Sin `replaceAll` debe
 * aparecer **exactamente una vez**, porque reemplazar «lo que aparezca primero» convertiría una
 * edición ambigua en un cambio silencioso. Un reemplazo que deja el texto igual también se rechaza:
 * no hay nada que autorizar ni que auditar.
 */
export function applyExactEdit(
  text: string,
  edit: FsEditRequest,
): { readonly content: string; readonly replacements: number } {
  if (edit.oldText.length === 0) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "The text to replace must not be empty")
  }
  const count = countOccurrences(text, edit.oldText)
  if (count === 0) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, "The text to replace was not found")
  }
  if (count > 1 && edit.replaceAll !== true) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `The text to replace appears ${count} times; pass replaceAll to replace every occurrence`,
    )
  }
  const replacements = edit.replaceAll === true ? count : 1
  // `split`/`join` y el corte por índice tratan `newText` como literal: con `String.replace` un
  // `$&` o un `$1` del texto nuevo se interpretaría como patrón de reemplazo.
  const content = edit.replaceAll === true
    ? text.split(edit.oldText).join(edit.newText)
    : replaceFirst(text, edit.oldText, edit.newText)
  if (content === text) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "The replacement does not change the content",
    )
  }
  return { content, replacements }
}

function replaceFirst(text: string, needle: string, replacement: string): string {
  const index = text.indexOf(needle)
  return `${text.slice(0, index)}${replacement}${text.slice(index + needle.length)}`
}
