/**
 * Traducción de errores del sistema a los nombres que el harness lee.
 *
 * Las capacidades no consultan códigos del host: leen el `name` del error (`NotFound`,
 * `NotADirectory`, `PermissionDenied`, `FilesystemLoop`, `AlreadyExists`, `NotSupported`,
 * `CrossDevice`). Node y Bun informan los mismos `code` POSIX (`ENOENT`, `ENOTDIR`,
 * `EACCES`/`EPERM`, `ELOOP`, `EEXIST`, `ENOTSUP`/`EOPNOTSUPP`, `EXDEV`), así que la tabla vive aquí
 * y las dos plataformas la comparten: duplicarla sería la forma más barata de que divergieran.
 *
 * Un código desconocido se propaga tal cual. Inventar un nombre fingiría un diagnóstico que el
 * host no dio, que es la misma regla que `paths.ts` aplica a los puertos.
 */

/** Código del sistema → nombre estable que las capacidades traducen. */
const SYSTEM_ERROR_NAMES: Readonly<Record<string, string>> = {
  ENOENT: "NotFound",
  ENOTDIR: "NotADirectory",
  EACCES: "PermissionDenied",
  EPERM: "PermissionDenied",
  ELOOP: "FilesystemLoop",
  // Una creación que compite con otro creador: el backend lo traduce a `conflict` (D241).
  EEXIST: "AlreadyExists",
  // Operación que el volumen no soporta —`link` en un montaje sin hardlinks—.
  ENOTSUP: "NotSupported",
  EOPNOTSUPP: "NotSupported",
  // Un movimiento entre dispositivos no tiene equivalente en el contrato.
  EXDEV: "CrossDevice",
}

/** ¿El error del sistema tiene este código? */
export function hasSystemCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error &&
    (error as { readonly code?: unknown }).code === code
}

/**
 * Devuelve un error con el `name` que el harness lee, conservando el original como `cause`.
 *
 * Un error sin código conocido se devuelve sin tocar: no se envuelve lo que no se entiende.
 */
export function translateSystemError(error: unknown): unknown {
  const code = typeof error === "object" && error !== null && "code" in error
    ? (error as { readonly code?: unknown }).code
    : undefined
  const name = typeof code === "string" ? SYSTEM_ERROR_NAMES[code] : undefined
  if (name === undefined) return error
  const translated = new Error(error instanceof Error ? error.message : String(error), {
    cause: error,
  })
  translated.name = name
  return translated
}
