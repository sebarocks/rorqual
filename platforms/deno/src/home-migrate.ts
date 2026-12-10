/** Puerto de migración de home para Deno (`D319`). */
import type { HomeMigrationEntry, HomeMigrationFs } from "@rorqual/harness"

const SEPARATOR = Deno.build.os === "windows" ? "\\" : "/"

async function copyRecursive(from: string, to: string): Promise<void> {
  const info = await Deno.lstat(from)
  if (info.isDirectory) {
    await Deno.mkdir(to, { recursive: true })
    for await (const entry of Deno.readDir(from)) {
      await copyRecursive(`${from}${SEPARATOR}${entry.name}`, `${to}${SEPARATOR}${entry.name}`)
    }
    return
  }
  if (info.isFile) {
    await Deno.copyFile(from, to)
    if (Deno.build.os !== "windows" && info.mode !== null) {
      await Deno.chmod(to, info.mode & 0o777).catch(() => undefined)
    }
  }
}

/** Implementación Deno de `HomeMigrationFs`: inspecciona y copia conservando permisos POSIX. */
export const denoHomeMigrationFs: HomeMigrationFs = {
  async exists(path) {
    try {
      await Deno.lstat(path)
      return true
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return false
      throw error
    }
  },
  async listEntries(directory) {
    const entries: HomeMigrationEntry[] = []
    try {
      for await (const entry of Deno.readDir(directory)) {
        entries.push({
          name: entry.name,
          kind: entry.isDirectory ? "directory" : entry.isFile ? "file" : "other",
        })
      }
    } catch (error) {
      if (error instanceof Deno.errors.NotFound) return []
      throw error
    }
    return entries
  },
  async ensureDirectory(directory) {
    await Deno.mkdir(directory, { recursive: true })
  },
  copyEntry: copyRecursive,
}
