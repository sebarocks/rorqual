// Plataforma Node: los puertos reales del host, fuera del harness.
export * from "./src/platform.ts"
export * from "./src/extensions.ts"
export * from "./src/capabilities.ts"
export * from "./src/home-migrate.ts"
// La traducción de errores POSIX forma parte de la frontera: la reutiliza la plataforma de Bun,
// que también habla `node:*`.
export { translateSystemError } from "./src/errors.ts"
