/** `@rorqual/harness-deno`: arnés pre-compuesto para Deno (M15.2). */
export { createDenoHarness, type DenoHarnessOptions } from "./src/harness.ts"
export {
  containmentProbe,
  type ContainmentProbeOptions,
  type RootEnvironment,
  rootOptions,
} from "./src/root.ts"
export { VERSION } from "./src/version.ts"
