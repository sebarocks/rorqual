/**
 * Conformidad de la plataforma Bun con el contrato compartido.
 *
 * `bun:test` nativo; no hace falta el preludio que sostiene `Deno.test` sobre `bun:test`, porque el
 * contrato recibe el registrador. La plataforma se carga por ruta relativa y `tsconfig` resuelve
 * su dependencia de `@rorqual/platform-node`.
 */
import { test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runPlatformContract } from "../../../tools/platform-contract/contract.ts"
import * as platform from "../mod.ts"

runPlatformContract({
  name: "bun",
  pathStyle: platform.bunPathStyle,
  capabilities: platform.bunCapabilities,
  fileSystem: platform.bunFileSystem,
  sessionFileSystem: platform.bunSessionFileSystem,
  commandRunner: platform.bunCommandRunner,
  mcpStdio: platform.bunMcpStdio,
  serve: platform.bunServe,
  posixShell: process.platform === "win32" ? undefined : "/bin/sh",
  createExtensionStore: (directory, profiles) =>
    platform.bunExtensionStore({
      directory,
      ...(profiles === undefined ? {} : { profiles }),
    }),
  createTempDirectory: (prefix) => mkdtemp(join(tmpdir(), prefix)),
  removeDirectory: async (path) => {
    await rm(path, { recursive: true, force: true })
  },
}, test)
