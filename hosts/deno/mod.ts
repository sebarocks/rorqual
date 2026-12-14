/** `@rorqual/harness-deno`: arnés pre-compuesto para Deno (M15.2). */
export { createDenoHarness, type DenoHarnessOptions } from "./src/harness.ts"
export { type DenoMxcResolveOptions, resolveDenoMxcExec } from "./src/mxc-resolve.ts"
export {
  containmentProbe,
  type ContainmentProbeOptions,
  denoMxcRunnerCommand,
  type RootEnvironment,
  rootOptions,
} from "./src/root.ts"
export { VERSION } from "./src/version.ts"
