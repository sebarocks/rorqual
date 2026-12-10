/**
 * Pruebas de migración explícita del home heredado `~/.rorqual` a XDG (D319).
 *
 * Corre sobre un `HomeMigrationFs` en memoria para verificar la partición por función, el modo
 * `--dry-run` y el fallo cerrado ante colisiones sin tocar el disco del host.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  type HomeMigrationEntry,
  type HomeMigrationFs,
  type HomeRoots,
  migrateHome,
} from "../mod.ts"

interface MemoryFs {
  readonly fs: HomeMigrationFs
  readonly files: Map<string, string>
  readonly dirs: Set<string>
  writes: number
}

function createMemoryFs(initial: Record<string, string> = {}): MemoryFs {
  const files = new Map<string, string>()
  const dirs = new Set<string>()
  const addDirs = (path: string) => {
    const parts = path.split("/").filter(Boolean)
    let cur = ""
    for (let i = 0; i < parts.length - 1; i += 1) {
      cur += `/${parts[i]}`
      dirs.add(cur)
    }
  }
  for (const [path, content] of Object.entries(initial)) {
    files.set(path, content)
    addDirs(path)
  }

  const state: MemoryFs = {
    files,
    dirs,
    writes: 0,
    fs: {
      exists(path: string): Promise<boolean> {
        return Promise.resolve(files.has(path) || dirs.has(path))
      },
      listEntries(directory: string): Promise<readonly HomeMigrationEntry[]> {
        if (!dirs.has(directory)) return Promise.resolve([])
        const prefix = directory.endsWith("/") ? directory : `${directory}/`
        const seen = new Map<string, HomeMigrationEntry["kind"]>()
        for (const path of files.keys()) {
          if (!path.startsWith(prefix)) continue
          const rest = path.slice(prefix.length)
          const slash = rest.indexOf("/")
          if (slash === -1) {
            seen.set(rest, "file")
          } else {
            seen.set(rest.slice(0, slash), "directory")
          }
        }
        for (const dir of dirs) {
          if (!dir.startsWith(prefix)) continue
          const rest = dir.slice(prefix.length)
          const slash = rest.indexOf("/")
          const name = slash === -1 ? rest : rest.slice(0, slash)
          if (name.length > 0 && !seen.has(name)) {
            seen.set(name, "directory")
          }
        }
        return Promise.resolve(
          [...seen.entries()].map(([name, kind]) => ({ name, kind })),
        )
      },
      ensureDirectory(directory: string): Promise<void> {
        state.writes += 1
        dirs.add(directory)
        addDirs(`${directory}/_`)
        return Promise.resolve()
      },
      copyEntry(from: string, to: string): Promise<void> {
        state.writes += 1
        if (files.has(from)) {
          files.set(to, files.get(from)!)
          addDirs(to)
          return Promise.resolve()
        }
        if (dirs.has(from)) {
          dirs.add(to)
          const fromPrefix = from.endsWith("/") ? from : `${from}/`
          for (const [path, content] of [...files.entries()]) {
            if (!path.startsWith(fromPrefix)) continue
            const targetPath = `${to}/${path.slice(fromPrefix.length)}`
            files.set(targetPath, content)
            addDirs(targetPath)
          }
          for (const dir of [...dirs]) {
            if (!dir.startsWith(fromPrefix)) continue
            dirs.add(`${to}/${dir.slice(fromPrefix.length)}`)
          }
          return Promise.resolve()
        }
        return Promise.reject(new Error(`missing source ${from}`))
      },
    },
  }
  return state
}

const TARGET: HomeRoots = {
  config: "/home/ana/.config/rorqual",
  data: "/home/ana/.local/share/rorqual",
  cache: "/home/ana/.cache/rorqual",
  state: "/home/ana/.local/state/rorqual",
  legacy: "/home/ana/.rorqual",
  source: "xdg",
}

Deno.test("migrateHome: --dry-run informa el plan sin copiar nada", async () => {
  const mem = createMemoryFs({
    "/home/ana/.rorqual/profiles/dev/profile.json": '{"v":2}',
    "/home/ana/.rorqual/credentials.json": '{"k":"v"}',
    "/home/ana/.rorqual/sessions/s1.jsonl": "{}\n",
    "/home/ana/.rorqual/providers/openai/models.json": "[]",
    "/home/ana/.rorqual/custom.txt": "extra",
  })

  const report = await migrateHome({
    source: "/home/ana/.rorqual",
    target: TARGET,
    fileSystem: mem.fs,
    dryRun: true,
  })

  assertEquals(report.dryRun, true)
  assertEquals(mem.writes, 0)
  assertEquals(report.items.map((item) => [item.name, item.bucket, item.to]), [
    ["credentials.json", "config", "/home/ana/.config/rorqual/credentials.json"],
    ["profiles", "config", "/home/ana/.config/rorqual/profiles"],
    ["providers", "cache", "/home/ana/.cache/rorqual/providers"],
    ["sessions", "data", "/home/ana/.local/share/rorqual/sessions"],
  ])
  assertEquals(report.skipped, ["custom.txt"])
})

Deno.test("migrateHome: copia a config, data y cache sin borrar el origen", async () => {
  const mem = createMemoryFs({
    "/home/ana/.rorqual/profiles/dev/profile.json": '{"v":2}',
    "/home/ana/.rorqual/credentials.json": '{"k":"v"}',
    "/home/ana/.rorqual/providers.json": '{"v":1}',
    "/home/ana/.rorqual/AGENTS.md": "# global",
    "/home/ana/.rorqual/sessions/s1.jsonl": "{}\n",
    "/home/ana/.rorqual/extensions/objects/abc/mod.js": "export {}",
    "/home/ana/.rorqual/rules/rules.jsonl": "{}\n",
    "/home/ana/.rorqual/skills/demo/SKILL.md": "---",
    "/home/ana/.rorqual/providers/openai/models.json": "[]",
    "/home/ana/.rorqual/notes.txt": "keep",
  })

  const report = await migrateHome({
    source: "/home/ana/.rorqual",
    target: TARGET,
    fileSystem: mem.fs,
  })

  assertEquals(report.dryRun, false)
  assertEquals(report.items.length, 9)
  assertEquals(report.skipped, ["notes.txt"])
  assertEquals(mem.files.get("/home/ana/.config/rorqual/profiles/dev/profile.json"), '{"v":2}')
  assertEquals(mem.files.get("/home/ana/.config/rorqual/credentials.json"), '{"k":"v"}')
  assertEquals(mem.files.get("/home/ana/.config/rorqual/providers.json"), '{"v":1}')
  assertEquals(mem.files.get("/home/ana/.config/rorqual/AGENTS.md"), "# global")
  assertEquals(mem.files.get("/home/ana/.local/share/rorqual/sessions/s1.jsonl"), "{}\n")
  assertEquals(
    mem.files.get("/home/ana/.local/share/rorqual/extensions/objects/abc/mod.js"),
    "export {}",
  )
  assertEquals(mem.files.get("/home/ana/.local/share/rorqual/rules/rules.jsonl"), "{}\n")
  assertEquals(mem.files.get("/home/ana/.local/share/rorqual/skills/demo/SKILL.md"), "---")
  assertEquals(mem.files.get("/home/ana/.cache/rorqual/providers/openai/models.json"), "[]")
  // El origen queda intacto y el archivo desconocido no se copia.
  assertEquals(mem.files.get("/home/ana/.rorqual/credentials.json"), '{"k":"v"}')
  assertEquals(mem.files.has("/home/ana/.config/rorqual/notes.txt"), false)
  assertEquals(mem.files.has("/home/ana/.local/share/rorqual/notes.txt"), false)
})

Deno.test("migrateHome: falla cerrado ante colisión antes de escribir nada", async () => {
  const mem = createMemoryFs({
    "/home/ana/.rorqual/credentials.json": '{"old":true}',
    "/home/ana/.rorqual/sessions/s1.jsonl": "{}\n",
    "/home/ana/.config/rorqual/credentials.json": '{"new":true}',
  })

  await assertRejects(
    () =>
      migrateHome({
        source: "/home/ana/.rorqual",
        target: TARGET,
        fileSystem: mem.fs,
      }),
    Error,
    "refusing to overwrite existing XDG paths",
  )
  assertEquals(mem.writes, 0)
  assertEquals(mem.files.get("/home/ana/.config/rorqual/credentials.json"), '{"new":true}')
  assertEquals(mem.files.has("/home/ana/.local/share/rorqual/sessions/s1.jsonl"), false)
})

Deno.test("migrateHome: falla cerrado si el origen no existe o coincide con el destino", async () => {
  const mem = createMemoryFs({})
  await assertRejects(
    () =>
      migrateHome({
        source: "/home/ana/.rorqual",
        target: TARGET,
        fileSystem: mem.fs,
      }),
    Error,
    "does not exist",
  )

  const same = createMemoryFs({ "/home/ana/.rorqual/credentials.json": "{}" })
  await assertRejects(
    () =>
      migrateHome({
        source: "/home/ana/.rorqual",
        target: {
          config: "/home/ana/.rorqual",
          data: "/home/ana/.rorqual",
          cache: "/home/ana/.rorqual",
          state: "/home/ana/.rorqual",
          source: "override",
        },
        fileSystem: same.fs,
      }),
    Error,
    "cannot migrate",
  )
})
