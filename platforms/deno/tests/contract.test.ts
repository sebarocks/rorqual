/**
 * Conformidad de la plataforma Deno con el contrato compartido.
 *
 * El contrato vive en `tools/platform-contract/contract.ts` y no se copia: cada plataforma lo
 * registra con su runner nativo. Aquí se usa `Deno.test` y los ayudantes de Deno para los
 * directorios temporales; los permisos los declara la tarea `test:platform:deno`.
 */
import { runPlatformContract } from "../../../tools/platform-contract/contract.ts"
import * as platform from "../mod.ts"

runPlatformContract({
  name: "deno",
  pathStyle: platform.denoPathStyle,
  capabilities: platform.denoCapabilities,
  fileSystem: platform.denoFileSystem,
  sessionFileSystem: platform.denoSessionFileSystem,
  commandRunner: platform.denoCommandRunner,
  mcpStdio: platform.denoMcpStdio,
  serve: platform.denoServe,
  posixShell: Deno.build.os === "windows" ? undefined : "/bin/sh",
  createExtensionStore: (home) =>
    platform.denoExtensionStore({
      ...(home === undefined ? {} : { home }),
    }),
  createTempDirectory: (prefix) => Deno.makeTempDir({ prefix }),
  removeDirectory: (path) => Deno.remove(path, { recursive: true }),
  chmod: (path, mode) => Deno.chmod(path, mode),
  modeOf: async (path) => (await Deno.stat(path)).mode ?? undefined,
}, (name, fn) => Deno.test(name, fn))
