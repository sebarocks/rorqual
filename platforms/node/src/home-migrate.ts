/** Puerto de migración de home para Node y Bun (`D319`). */
import { chmod, copyFile, lstat, mkdir, readdir } from "node:fs/promises"
import { join } from "node:path"
import process from "node:process"
import type { HomeMigrationEntry, HomeMigrationFs } from "@rorqual/harness"
import { hasSystemCode } from "./errors.ts"

async function copyRecursive(from: string, to: string): Promise<void> {
  const info = await lstat(from)
  if (info.isDirectory()) {
    await mkdir(to, { recursive: true })
    const entries = await readdir(from, { withFileTypes: true })
    for (const entry of entries) {
      await copyRecursive(join(from, entry.name), join(to, entry.name))
    }
    return
  }
  if (info.isFile()) {
    await copyFile(from, to)
    if (process.platform !== "win32") {
      await chmod(to, info.mode & 0o777).catch(() => undefined)
    }
  }
}

/** Implementación Node/Bun de `HomeMigrationFs`: inspecciona y copia conservando permisos POSIX. */
export const nodeHomeMigrationFs: HomeMigrationFs = {
  async exists(path) {
    try {
      await lstat(path)
      return true
    } catch (error) {
      if (hasSystemCode(error, "ENOENT")) return false
      throw error
    }
  },
  async listEntries(directory) {
    try {
      const raw = await readdir(directory, { withFileTypes: true })
      return raw.map((entry): HomeMigrationEntry => ({
        name: entry.name,
        kind: entry.isDirectory() ? "directory" : entry.isFile() ? "file" : "other",
      }))
    } catch (error) {
      if (hasSystemCode(error, "ENOENT")) return []
      throw error
    }
  },
  async ensureDirectory(directory) {
    await mkdir(directory, { recursive: true })
  },
  copyEntry: copyRecursive,
}
