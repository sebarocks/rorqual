/**
 * `@rorqual/sandbox`: backends de contención de procesos para Rorqual (Fase 16).
 *
 * Un backend no ejecuta comandos: transforma el `argv` ya autorizado por `shell` para que el
 * sistema operativo aplique la frontera, y declara el grado que sabe aplicar. El contrato
 * (`SandboxBackend`, `SandboxVerdict`) es del harness; este paquete aporta los perfiles por
 * plataforma y el protocolo del probe, y no conoce hosts, entornos ni rutas de instalación: el
 * runner, la plataforma y el binario los pasa el host.
 *
 * v1: `bwrap` en Linux, montado y verificado. El backend Seatbelt (macOS) existe como punto de
 * partida sin verificar (**P39**); Windows queda en **P37** y la red y las lecturas en **P35** y
 * **P36**.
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
export { probeSandbox, type SandboxProbeOptions, type SandboxSetup } from "./src/probe.ts"
