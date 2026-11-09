/**
 * Conformidad de la plataforma Node con el contrato compartido.
 *
 * `node:test` nativo y `node:fs` para los directorios temporales: este test no necesita el loader
 * de Deno ni el shim de `Deno.test`, porque el contrato solo importa tipos del harness y la
 * plataforma se carga por ruta relativa.
 */
import { test } from "node:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runPlatformContract } from "../../../tools/platform-contract/contract.ts"
import * as platform from "../mod.ts"

runPlatformContract({
  name: "node",
  pathStyle: platform.nodePathStyle,
  capabilities: platform.nodeCapabilities,
  fileSystem: platform.nodeFileSystem,
  sessionFileSystem: platform.nodeSessionFileSystem,
  commandRunner: platform.nodeCommandRunner,
  mcpStdio: platform.nodeMcpStdio,
  serve: platform.nodeServe,
  posixShell: process.platform === "win32" ? undefined : "/bin/sh",
  createExtensionStore: (directory, profiles) =>
    platform.nodeExtensionStore({
      directory,
      ...(profiles === undefined ? {} : { profiles }),
    }),
  createTempDirectory: (prefix) => mkdtemp(join(tmpdir(), prefix)),
  removeDirectory: async (path) => {
    await rm(path, { recursive: true, force: true })
  },
}, test)
