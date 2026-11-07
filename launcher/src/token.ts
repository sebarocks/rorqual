/** Token de autenticación generado por el lanzador: 32 bytes en hexadecimal. */
export function createToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}
