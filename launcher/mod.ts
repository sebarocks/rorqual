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
  type LaunchLayout,
  type ModeRegistry,
  type Parsed,
  type RootOptions,
  type RootOptionsSource,
  type Secrets,
  type Selection,
  type SelectionModel,
  type SelectionRoot,
  type SelectionSeed,
  type SelectionSource,
} from "./src/contracts.ts"
export {
  LauncherError,
  type LauncherErrorCode,
  missingPortError,
  usageError,
} from "./src/errors.ts"
export { profileSurfaceComponents } from "./src/profile-surface.ts"
export type { Component } from "./src/app.ts"
export { requireWebDefault } from "./src/provider-preflight.ts"
export { createToken } from "./src/token.ts"
export {
  flagKey,
  isPresentation,
  parse,
  type ProfileRequest,
  readProfileRequest,
  ROOT_FLAGS,
  validateRegistry,
} from "./src/args.ts"
export {
  type Closure,
  type ClosureDiff,
  ClosureError,
  type ClosureErrorCode,
  type ClosureInput,
  type ClosureNode,
  type DeclaredNode,
  diffClosures,
  type InstalledNode,
  type NodeLink,
  type NodeMount,
  resolveClosure,
} from "@rorqual/harness"
export { compose, readSelection, resolveComposition, resolveSelectionModel } from "./src/compose.ts"
export { resolveLayout } from "./src/layout.ts"
export { signalDriver } from "./src/driver.ts"
export { launch } from "./src/launch.ts"
export {
  builtinComposition,
  loadProfile,
  type Profile,
  type ProfileApproval,
  type ProfilePlugin,
  seedFromProfile,
  type ValidatedProfile,
  validateProfile,
} from "./src/profile.ts"
export {
  type ProfileLine,
  renderHelp,
  renderModeHelp,
  renderModes,
  renderProfiles,
  renderShow,
  renderShowJson,
} from "./src/render.ts"
export { a2uiComposition } from "./src/a2ui/composition.ts"
export { a2uiRoutesComponent } from "./src/a2ui/routes.ts"
export {
  type AddonDiscovery,
  type AddonDiscoveryOptions,
  type AddonSpec,
  discoverAddons,
  mergeModes,
  WEB_ADDON_SPECS,
  type WebAddon,
} from "./src/addons.ts"
export { defaultModes } from "./src/modes/modes.ts"
export { acpComposition } from "./src/modes/acp.ts"
export { askComposition } from "./src/modes/ask.ts"
export { replComposition } from "./src/modes/repl.ts"
export { serveComposition } from "./src/modes/serve.ts"
