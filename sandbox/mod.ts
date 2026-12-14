/**
 * `@rorqual/sandbox`: backends de contención de procesos para Rorqual (Fase 16, P37).
 *
 * Un backend no ejecuta comandos: transforma el `argv` ya autorizado por `shell` para que el
 * sistema operativo aplique la frontera, y declara el grado que sabe aplicar. El contrato
 * (`SandboxBackend`, `SandboxVerdict`) es del harness; este paquete aporta los perfiles por
 * plataforma y el protocolo del probe, y no conoce hosts, entornos ni rutas de instalación: el
 * runner, la plataforma y el binario los pasa el host.
 *
 * Backends disponibles:
 * - Linux: `bwrap` (`full`), montado y verificado.
 * - Windows 11 24H2+: `mxc` (`partial`, Microsoft Execution Containers con `@microsoft/mxc-sdk` /
 *   `wxc-exec.exe` + `mxc-runner` del host), montado y verificado (**D320**, cierra **P37**).
 * - macOS: Seatbelt existe como punto de partida sin verificar (**P40**).
 * Red y lecturas quedan en **P35** y **P36**.
 */
export {
  BWRAP_BACKEND,
  BWRAP_DENIAL_SIGNATURES,
  bwrapBackend,
  type BwrapBackendOptions,
  type BwrapOptions,
  bwrapProbeCommand,
  type BwrapProbeResult,
  readBwrapVerdict,
} from "./src/bwrap.ts"
export {
  buildMxcRequest,
  type BuildMxcRequestOptions,
  compareSemverDescending,
  DEFAULT_MXC_EXEC,
  defaultMxcReadOnlyRoots,
  executeMxcRunner,
  extractMxcFileDenials,
  formatMxcDenialLine,
  formatMxcRunnerArgs,
  MXC_BACKEND,
  MXC_CONTRACT_VERSION,
  MXC_DENIAL_PREFIX,
  MXC_DENIAL_SIGNATURES,
  mxcBackend,
  type MxcBackendOptions,
  type MxcDenialPointerResult,
  type MxcExecOutput,
  type MxcFileDenial,
  mxcHostProbeCommand,
  type MxcHostProbeVerdict,
  type MxcOptions,
  mxcProbeCommand,
  type MxcProbeResult,
  type MxcRequest,
  type MxcRunnerCommand,
  type MxcRunnerInvocation,
  type MxcRunnerIo,
  mxcSdkBinaryCandidates,
  normalizeMxcArch,
  parseMxcDenialPointer,
  parseMxcRunnerArgs,
  quoteWin32Argv,
  readMxcHostProbeVerdict,
  readMxcVerdict,
  resolveMxcScratchBase,
  validateMxcScratchDir,
} from "./src/mxc.ts"
export { probeSandbox, type SandboxProbeOptions, type SandboxSetup } from "./src/probe.ts"
