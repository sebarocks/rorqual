import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "@stroma/core"
import {
  agentComponent,
  type FileSystemPort,
  type FileSystemStat,
  fsProvider,
  fsTools,
  HarnessError,
  type HarnessErrorCode,
  HarnessErrorCode as Codes,
  toolsProvider,
} from "../mod.ts"
import { echoLlm, installBase, installStorage, MemorySessionFileSystem } from "./support/harness.ts"
import "../src/contracts.ts"

/**
 * Filesystem en memoria: archivos, directorios y symlinks.
 *
 * Reproduce los errores que produce Deno por nombre, que es lo único que la capacidad consulta, y
 * permite montar escapes sin tocar el disco ni pedir `--allow-read`.
 */
class MemoryFileSystem implements FileSystemPort {
  readonly #files = new Map<string, string>()
  readonly #directories = new Set<string>(["/"])
  readonly #symlinks = new Map<string, string>()
  readonly #denied = new Set<string>()

  addFile(path: string, content: string): this {
    this.#files.set(normalize(path), content)
    for (const parent of parents(path)) this.#directories.add(parent)
    return this
  }

  addDirectory(path: string): this {
    this.#directories.add(normalize(path))
    for (const parent of parents(path)) this.#directories.add(parent)
    return this
  }

  addSymlink(path: string, target: string): this {
    this.#symlinks.set(normalize(path), target)
    for (const parent of parents(path)) this.#directories.add(parent)
    return this
  }

  /** Hace que el puerto conteste `PermissionDenied` para esa ruta. */
  deny(path: string): this {
    this.#denied.add(normalize(path))
    return this
  }

  realPath(path: string): Promise<string> {
    this.#checkDenied(path)
    let resolved = "/"
    for (const segment of segmentsOf(path)) {
      const candidate = resolved === "/" ? `/${segment}` : `${resolved}/${segment}`
      const link = this.#symlinks.get(candidate)
      if (link === undefined) {
        resolved = candidate
        continue
      }
      resolved = link.startsWith("/") ? normalize(link) : normalize(`${resolved}/${link}`)
    }
    if (!this.#files.has(resolved) && !this.#directories.has(resolved)) {
      throw new Deno.errors.NotFound(`not found: ${resolved}`)
    }
    return Promise.resolve(resolved)
  }

  stat(path: string): Promise<FileSystemStat> {
    this.#checkDenied(path)
    const canonical = normalize(path)
    const content = this.#files.get(canonical)
    if (content !== undefined) {
      return Promise.resolve({
        size: new TextEncoder().encode(content).length,
        isFile: true,
        isDirectory: false,
      })
    }
    if (this.#directories.has(canonical)) {
      return Promise.resolve({ size: 0, isFile: false, isDirectory: true })
    }
    throw new Deno.errors.NotFound(`not found: ${canonical}`)
  }

  readTextFile(path: string): Promise<string> {
    this.#checkDenied(path)
    const content = this.#files.get(normalize(path))
    if (content === undefined) throw new Deno.errors.NotFound(`not found: ${path}`)
    return Promise.resolve(content)
  }

  readDir(path: string): Promise<readonly string[]> {
    this.#checkDenied(path)
    const directory = normalize(path)
    if (!this.#directories.has(directory)) throw new Deno.errors.NotFound(`not found: ${directory}`)
    const prefix = directory === "/" ? "/" : `${directory}/`
    const names = new Set<string>()
    for (
      const candidate of [...this.#files.keys(), ...this.#directories, ...this.#symlinks.keys()]
    ) {
      const name = directChild(prefix, candidate)
      if (name !== undefined) names.add(name)
    }
    return Promise.resolve([...names])
  }

  #checkDenied(path: string): void {
    if (this.#denied.has(normalize(path))) {
      throw new Deno.errors.PermissionDenied(`denied: ${path}`)
    }
  }
}

function normalize(path: string): string {
  return `/${segmentsOf(path).join("/")}`
}

function segmentsOf(path: string): string[] {
  const result: string[] = []
  for (const segment of path.split("/")) {
    if (segment === "" || segment === ".") continue
    if (segment === "..") {
      result.pop()
      continue
    }
    result.push(segment)
  }
  return result
}

function parents(path: string): string[] {
  const segments = segmentsOf(path)
  return segments.slice(1).map((_segment, index) => `/${segments.slice(0, index + 1).join("/")}`)
}

function directChild(prefix: string, path: string): string | undefined {
  if (!path.startsWith(prefix)) return undefined
  const rest = path.slice(prefix.length)
  if (rest === "" || rest.includes("/")) return undefined
  return rest
}

/** Monta un `fs` sobre el puerto en memoria y lo desmonta al terminar. */
async function withFs(
  options: { readonly roots: readonly string[]; readonly maxBytes?: number },
  run: (ctx: Context, fileSystem: MemoryFileSystem) => Promise<void> | void,
): Promise<void> {
  const fileSystem = new MemoryFileSystem()
  const ctx = Context.create()
  await ctx.use(
    fsProvider({
      roots: options.roots,
      fileSystem,
      ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
    }),
  ).await()
  try {
    await run(ctx, fileSystem)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function assertFsError(
  action: () => Promise<unknown>,
  code: HarnessErrorCode,
): Promise<void> {
  const error = await assertRejects(action, HarnessError)
  assertEquals(error.code, code)
}

Deno.test("lee, lista e informa metadata dentro de un root", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/notes.txt", "hola").addFile("/ws/sub/todo.md", "# todo")

    assertEquals(ctx.fs.roots, ["/ws"])
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    // `..` que no escapa es legítimo: la resolución lo colapsa.
    assertEquals(await ctx.fs.readTextFile("sub/../notes.txt"), "hola")
    assertEquals(await ctx.fs.listDirectory("."), ["/ws/notes.txt", "/ws/sub"])
    assertEquals(await ctx.fs.stat("notes.txt"), { path: "/ws/notes.txt", size: 4, kind: "file" })
    assertEquals(await ctx.fs.stat("sub"), { path: "/ws/sub", size: 0, kind: "directory" })
  })
})

Deno.test("rechaza un escape con .. aunque el destino exista", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/ok.txt", "ok").addFile("/secret.txt", "secreto")

    await assertFsError(() => ctx.fs.readTextFile("../secret.txt"), Codes.OUTSIDE_ROOTS)
    await assertFsError(() => ctx.fs.listDirectory("../"), Codes.OUTSIDE_ROOTS)
    await assertFsError(() => ctx.fs.stat("/secret.txt"), Codes.OUTSIDE_ROOTS)
  })
})

Deno.test("un symlink que apunta fuera del root se rechaza", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    fileSystem
      .addFile("/ws/notes.txt", "hola")
      .addFile("/outside/secret.txt", "secreto")
      .addSymlink("/ws/inside.txt", "/ws/notes.txt")
      .addSymlink("/ws/link.txt", "/outside/secret.txt")

    // El symlink que no sale del root se sigue; el que sale se rechaza por su destino canónico.
    assertEquals(await ctx.fs.readTextFile("inside.txt"), "hola")
    await assertFsError(() => ctx.fs.readTextFile("link.txt"), Codes.OUTSIDE_ROOTS)
  })
})

Deno.test("rechaza un archivo que supera maxBytes y acepta el que cabe justo", async () => {
  await withFs({ roots: ["/ws"], maxBytes: 4 }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/big.txt", "12345").addFile("/ws/fits.txt", "1234")

    await assertFsError(() => ctx.fs.readTextFile("big.txt"), Codes.TOO_LARGE)
    assertEquals(await ctx.fs.readTextFile("fits.txt"), "1234")
  })
})

Deno.test("no encuentra rutas inexistentes y no lee un directorio", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/notes.txt", "hola").addDirectory("/ws/sub")

    await assertFsError(() => ctx.fs.readTextFile("missing.txt"), Codes.NOT_FOUND)
    await assertFsError(() => ctx.fs.readTextFile("/ws/missing.txt"), Codes.NOT_FOUND)
    await assertFsError(() => ctx.fs.readTextFile("sub"), Codes.INVALID_INPUT)
    await assertFsError(() => ctx.fs.listDirectory("missing"), Codes.NOT_FOUND)
    await assertFsError(() => ctx.fs.listDirectory("notes.txt"), Codes.INVALID_INPUT)
  })
})

Deno.test("con varios roots resuelve en orden de declaración y acepta rutas absolutas", async () => {
  await withFs({ roots: ["/a", "/b"] }, async (ctx, fileSystem) => {
    fileSystem
      .addFile("/a/same.txt", "a")
      .addFile("/b/same.txt", "b")
      .addFile("/b/only.txt", "solo-b")
      .addFile("/outside.txt", "fuera")

    assertEquals(await ctx.fs.readTextFile("same.txt"), "a")
    assertEquals(await ctx.fs.readTextFile("only.txt"), "solo-b")
    assertEquals(await ctx.fs.readTextFile("/b/only.txt"), "solo-b")
    assertEquals(await ctx.fs.listDirectory("/b"), ["/b/only.txt", "/b/same.txt"])
    await assertFsError(() => ctx.fs.readTextFile("/outside.txt"), Codes.OUTSIDE_ROOTS)
    await assertFsError(() => ctx.fs.readTextFile("/b/missing.txt"), Codes.NOT_FOUND)
  })
})

Deno.test("traduce un permiso denegado del puerto", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/secret.txt", "x").deny("/ws/secret.txt")

    await assertFsError(() => ctx.fs.readTextFile("secret.txt"), Codes.PERMISSION_DENIED)
  })
})

Deno.test("un root que no se puede resolver falla cerrado en la primera operación", async () => {
  await withFs({ roots: ["/missing", "/ws"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/notes.txt", "hola")

    // Un root ausente es un error de configuración: no se ignora en silencio.
    await assertFsError(() => ctx.fs.readTextFile("notes.txt"), Codes.NOT_FOUND)
  })
})

Deno.test("fsProvider exige roots y un límite válido", () => {
  assertThrows(() => fsProvider({ roots: [] }), Error, "at least one root")
  assertThrows(() => fsProvider({ roots: [""] }), Error, "non-empty strings")
  assertThrows(
    () => fsProvider({ roots: ["/ws"], maxBytes: 0 }),
    RangeError,
    "positive integer",
  )
})

Deno.test("fsTools registra read_file y list_dir, y las retira al descargar", async () => {
  const fileSystem = new MemoryFileSystem().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(fsProvider({ roots: ["/ws"], fileSystem })).await()
  const tools = ctx.use(fsTools())
  await tools.await()

  assertEquals(ctx.tools.list().map((tool) => tool.name).sort(), ["list_dir", "read_file"])
  assertEquals(await ctx.tools.execute("read_file", { path: "notes.txt" }), "hola")
  assertEquals(await ctx.tools.execute("list_dir", { path: "." }), ["/ws/notes.txt"])

  await tools.dispose()
  assertEquals(ctx.tools.list(), [])

  await ctx.fiber.dispose()
})

Deno.test("las tools validan su input", async () => {
  const fileSystem = new MemoryFileSystem().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(fsProvider({ roots: ["/ws"], fileSystem })).await()
  await ctx.use(fsTools()).await()

  await assertRejects(
    () => ctx.tools.execute("read_file", {}),
    TypeError,
    "read_file requires a path string",
  )
  await assertRejects(
    () => ctx.tools.execute("list_dir", { path: 3 }),
    TypeError,
    "list_dir requires a path string",
  )

  await ctx.fiber.dispose()
})

Deno.test("una sesión compuesta con fsProvider y fsTools lee y lista", async () => {
  const workspace = new MemoryFileSystem().addFile("/workspace/readme.md", "# hola")
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, new MemorySessionFileSystem(), {
    composition: [
      fsProvider({ roots: ["/workspace"], fileSystem: workspace }),
      fsTools(),
      agentComponent(),
    ],
  })

  const session = await ctx.sessionStore.create()
  assertEquals(
    session.tools.list().map((tool) => tool.name).sort(),
    ["calculate", "list_dir", "read_file"],
  )
  assertEquals(await session.tools.execute("read_file", { path: "readme.md" }), "# hola")
  assertEquals(
    await session.tools.execute("list_dir", { path: "/workspace" }),
    ["/workspace/readme.md"],
  )

  await ctx.fiber.dispose()
})
