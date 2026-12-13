/** `@rorqual/harness-node`: arnés pre-compuesto para Node (M15.2, D313). */
export {
  type BunHarnessOptions,
  createNodeHarness,
  type HarnessOptions,
  type NodeHarnessOptions,
} from "./src/harness.ts"
export { type NodeMxcResolveOptions, resolveNodeMxcExec } from "./src/mxc-resolve.ts"
export {
  containmentProbe,
  type ContainmentProbeOptions,
  nodeMxcRunnerCommand,
  type RootEnvironment,
  rootOptions,
} from "./src/root.ts"
export { VERSION } from "./src/version.ts"
