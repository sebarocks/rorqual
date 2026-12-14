/**
 * `@rorqual/harness-node/bun`: arnés pre-compuesto para Bun (D313).
 *
 * Mismo paquete npm que el arnés de Node: comparten despliegue, composiciones y driver, y solo
 * cambian los puertos del host. El subpath existe para que el `bin` de Bun no arrastre el import de
 * `@rorqual/platform-node` en un runtime que no lo necesita.
 */
export { type BunHarnessOptions, createBunHarness, type HarnessOptions } from "./src/harness.ts"
export { type NodeMxcResolveOptions, resolveNodeMxcExec } from "./src/mxc-resolve.ts"
export {
  bunContainmentProbe,
  bunRootOptions,
  type ContainmentProbeOptions,
  nodeMxcRunnerCommand,
  type RootEnvironment,
} from "./src/root.ts"
export { VERSION } from "./src/version.ts"
