/**
 * Hash de contenido con el que se versiona un archivo y se construye la raíz de un árbol (D113,
 * D210).
 *
 * Son los primeros 8 bytes de SHA-256 en hexadecimal: 16 hex, el mismo ancho que la identidad del
 * store. Vive en su propio módulo porque lo usan el lint de portabilidad, el builder y el árbol de
 * artefactos, y el árbol no puede depender del lint entero sin crear un ciclo.
 */
const UTF8 = new TextEncoder()

/** Hash de contenido de un texto: los primeros 8 bytes de SHA-256, en hexadecimal. */
export async function contentVersion(source: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", UTF8.encode(source))
  const bytes = new Uint8Array(digest).subarray(0, 8)
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}
