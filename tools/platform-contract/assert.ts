/**
 * Aserciones mínimas del contrato de plataforma.
 *
 * El contrato corre en Deno, Node y Bun, y `@std/assert` solo se resuelve en Deno (JSR) o a través
 * del loader de Node. Traerlo aquí obligaría a cada runtime a resolver un paquete remoto para
 * comprobar igualdad de cadenas y booleanos, así que el contrato usa estas tres funciones. La
 * igualdad es estructural y cubre lo que el contrato compara: primitivos, `undefined`, listas,
 * objetos planos y bytes.
 */

/** ¿Los dos valores son equivalentes para lo que el contrato compara? */
function equals(actual: unknown, expected: unknown): boolean {
  if (Object.is(actual, expected)) return true
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return actual.length === expected.length &&
      actual.every((value, index) => equals(value, expected[index]))
  }
  if (actual instanceof Uint8Array && expected instanceof Uint8Array) {
    return actual.length === expected.length &&
      actual.every((value, index) => value === expected[index])
  }
  if (
    typeof actual === "object" && actual !== null && typeof expected === "object" &&
    expected !== null
  ) {
    const left = actual as Record<string, unknown>
    const right = expected as Record<string, unknown>
    const names = Object.keys(left).sort()
    if (!equals(names, Object.keys(right).sort())) return false
    return names.every((name) => equals(left[name], right[name]))
  }
  return false
}

/** Representación legible para el mensaje de fallo. */
function show(value: unknown): string {
  if (value === undefined) return "undefined"
  if (value instanceof Uint8Array) return `Uint8Array(${value.length})`
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** Falla si la condición no se cumple. */
export function assert(condition: unknown, message = "expected a truthy value"): void {
  if (!condition) throw new Error(message)
}

/**
 * Falla si la acción no lanza un error con ese nombre.
 *
 * El contrato compara por nombre y no por constructor: el error puede venir de otro realm (Bun,
 * Node) y `instanceof` sería una comprobación del runtime, no del puerto.
 */
export function assertThrows(action: () => unknown, name: string): void {
  try {
    action()
  } catch (error) {
    if (error instanceof Error && error.name === name) return
    throw new Error(`expected a ${name} but got ${String(error)}`)
  }
  throw new Error(`expected a ${name} but the action returned`)
}

/** Falla si los valores no son equivalentes. */
export function assertEquals(actual: unknown, expected: unknown, message?: string): void {
  if (equals(actual, expected)) return
  throw new Error(message ?? `expected ${show(expected)} but got ${show(actual)}`)
}

/**
 * Falla si la acción no lanza, y devuelve el error cuando sí lo hace.
 *
 * Es lo que el contrato necesita para mirar el `name` del error del puerto.
 */
export async function assertRejects(action: () => Promise<unknown>): Promise<unknown> {
  let resolved: unknown
  let rejected = false
  try {
    resolved = await action()
  } catch (error) {
    rejected = true
    return error
  }
  if (!rejected) {
    throw new Error(`expected the action to reject, but it resolved with ${show(resolved)}`)
  }
  return undefined
}
