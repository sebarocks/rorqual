/**
 * Conformidad de la plataforma del runtime.
 *
 * El mismo contrato se ejecuta contra los puertos de Deno y los de Node. La plataforma se elige por
 * el runtime, no por una bandera: en Deno existe `Deno.serve`, y el shim de `node:test` no lo
 * define. Así, `deno task test:platform` prueba los puertos de Deno con permisos y
 * `deno task test:node` prueba los de Node en el mismo proceso que el resto de la suite.
 */
import { type ProbePlatform, runPlatformContract } from "./contract.ts"

interface Runtime {
  readonly Deno?: { readonly serve?: unknown }
  readonly Bun?: unknown
}

async function denoPlatform(): Promise<ProbePlatform> {
  const platform = await import("../../src/platform/deno.ts")
  return {
    name: "deno",
    pathStyle: platform.denoPathStyle,
    fileSystem: platform.denoFileSystem,
    sessionFileSystem: platform.denoSessionFileSystem,
    commandRunner: platform.denoCommandRunner,
    resolver: platform.denoResolver,
    serve: platform.denoServe,
    posixShell: Deno.build.os === "windows" ? undefined : "/bin/sh",
    createTempDirectory: (prefix) => Deno.makeTempDir({ prefix }),
    removeDirectory: (path) => Deno.remove(path, { recursive: true }),
  }
}

async function bunPlatform(): Promise<ProbePlatform> {
  const platform = await import("../../src/platform/bun.ts")
  const { mkdtemp, rm } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  return {
    name: "bun",
    pathStyle: platform.bunPathStyle,
    fileSystem: platform.bunFileSystem,
    sessionFileSystem: platform.bunSessionFileSystem,
    commandRunner: platform.bunCommandRunner,
    resolver: platform.bunResolver,
    serve: platform.bunServe,
    posixShell: process.platform === "win32" ? undefined : "/bin/sh",
    createTempDirectory: (prefix) => mkdtemp(join(tmpdir(), prefix)),
    removeDirectory: async (path) => {
      await rm(path, { recursive: true, force: true })
    },
  }
}

async function nodePlatform(): Promise<ProbePlatform> {
  const platform = await import("../../src/platform/node.ts")
  const { mkdtemp, rm } = await import("node:fs/promises")
  const { tmpdir } = await import("node:os")
  const { join } = await import("node:path")
  return {
    name: "node",
    pathStyle: platform.nodePathStyle,
    fileSystem: platform.nodeFileSystem,
    sessionFileSystem: platform.nodeSessionFileSystem,
    commandRunner: platform.nodeCommandRunner,
    resolver: platform.nodeResolver,
    serve: platform.nodeServe,
    posixShell: process.platform === "win32" ? undefined : "/bin/sh",
    createTempDirectory: (prefix) => mkdtemp(join(tmpdir(), prefix)),
    removeDirectory: async (path) => {
      await rm(path, { recursive: true, force: true })
    },
  }
}

const runtime = globalThis as Runtime

/** La plataforma del runtime en el que corre el contrato. */
async function selectedPlatform(): Promise<ProbePlatform> {
  if (runtime.Deno?.serve !== undefined) return await denoPlatform()
  if (runtime.Bun !== undefined) return await bunPlatform()
  return await nodePlatform()
}

runPlatformContract(await selectedPlatform(), (name, fn) => {
  Deno.test(name, fn)
})
