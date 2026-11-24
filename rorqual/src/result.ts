/**
 * Serialización de resultados de tool.
 *
 * El modelo recibe texto: un resultado que ya es `string` se manda tal cual —`read_file` devuelve el
 * archivo— y cualquier otro se serializa a JSON. Es la misma forma que usan el agente, la
 * presentación y ACP, así que vive aquí y no se copia.
 *
 * Un valor que no se puede serializar no rompe el bucle: se cae a `String(value)`.
 */
export function stringifyResult(value: unknown): string {
  if (typeof value === "string") return value
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
