/**
 * Huella estable del input de una operación para la auditoría durable (M4a).
 *
 * El registro `approval` no guarda el input completo: guarda el resumen que declaró la tool y una
 * huella SHA-256 de su JSON canónico. La huella permite reconocer la misma operación repetida —lo
 * que M4b usará para las reglas persistentes— sin filtrar argumentos que pueden ser sensibles o
 * enormes.
 */
const UTF8 = new TextEncoder()

/**
 * Serializa un valor JSON con las claves ordenadas.
 *
 * Replica lo que `JSON.stringify` hace con los valores que no son JSON —`undefined`, funciones y
 * símbolos desaparecen de un objeto y se vuelven `null` en un array— para que dos inputs
 * equivalentes produzcan la misma cadena. Devuelve `undefined` para un valor que no se puede
 * representar; el llamador lo trata como «sin huella».
 */
export function canonicalJson(value: unknown): string | undefined {
  if (value === null) return "null"
  if (typeof value === "number") return Number.isFinite(value) ? JSON.stringify(value) : "null"
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value)
  if (typeof value !== "object") return undefined
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJson(entry) ?? "null").join(",")}]`
  }
  const entries: string[] = []
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record).sort()) {
    const serialized = canonicalJson(record[key])
    if (serialized === undefined) continue
    entries.push(`${JSON.stringify(key)}:${serialized}`)
  }
  return `{${entries.join(",")}}`
}

/**
 * SHA-256 en hexadecimal del JSON canónico.
 *
 * Devuelve `undefined` si el input no es representable como JSON —el mismo criterio que el detalle
 * de una solicitud— para no inventar una huella de algo que el registro no puede describir.
 */
export async function approvalInputDigest(input: unknown): Promise<string | undefined> {
  if (input === undefined) return undefined
  let canonical: string | undefined
  try {
    canonical = canonicalJson(input)
  } catch {
    return undefined
  }
  if (canonical === undefined) return undefined
  const digest = await crypto.subtle.digest("SHA-256", UTF8.encode(canonical))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}
