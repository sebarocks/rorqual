/**
 * Lo mínimo que los tests usan de Deno.
 *
 * Los tests no tocan el host: usan `Deno.test` como runner, `Deno.errors` para que los puertos
 * falsos produzcan los `name` que las capacidades traducen, y `Deno.build.os` para saltarse una
 * comprobación de Windows. Todo lo demás que un test necesita es estándar (Web/ECMAScript).
 */
import { test } from "node:test"

const errors = {
  NotFound: class NotFound extends Error {},
  NotADirectory: class NotADirectory extends Error {},
  PermissionDenied: class PermissionDenied extends Error {},
  NotCapable: class NotCapable extends Error {},
  FilesystemLoop: class FilesystemLoop extends Error {},
  ConnectionRefused: class ConnectionRefused extends Error {},
  TimedOut: class TimedOut extends Error {},
}

// El `name` es el contrato: las capacidades traducen por nombre, no por clase.
for (const [name, ErrorClass] of Object.entries(errors)) {
  Object.defineProperty(ErrorClass.prototype, "name", { value: name })
}

globalThis.Deno = {
  test: (name, fn) => test(name, fn),
  errors,
  build: { os: process.platform },
}
