/**
 * `@rorqual/launcher`: modos de arranque y selección para Rorqual (M15).
 *
 * El paquete es host-free: no importa `platforms/*`, no lee `argv`, `env` ni `stdout` por su cuenta
 * y no registra señales. El arnés aporta los puertos, las `RootOptions`, el driver y su nombre.
 */
export {
  type Composition,
  type Driver,
  EMPTY_SECRETS,
  type FlagKind,
  type FlagSpec,
  type Handle,
  type Harness,
  type LaunchConfig,
  type LauncherPorts,
  type ModeRegistry,
  type Parsed,
  type RootOptions,
  type Secrets,
  type Selection,
  type SelectionRoot,
} from "./src/contracts.ts"
export { LauncherError, type LauncherErrorCode } from "./src/errors.ts"
export { flagKey, parse, ROOT_FLAGS, validateRegistry } from "./src/args.ts"
export { compose, readSelection } from "./src/compose.ts"
export { signalDriver } from "./src/driver.ts"
export { launch } from "./src/launch.ts"
export { renderHelp, renderModeHelp, renderModes, renderShow } from "./src/render.ts"
export { defaultModes } from "./src/modes/modes.ts"
export { replComposition } from "./src/modes/repl.ts"
export { serveComposition } from "./src/modes/serve.ts"
