import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  agentComponent,
  asFsVersion,
  eventsComponent,
  type FileSystemStat,
  type FsBackend,
  fsProvider,
  fsTools,
  HarnessError,
  type HarnessErrorCode,
  HarnessErrorCode as Codes,
  localFileSystemBackend,
  type LocalFileSystemPort,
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
class MemoryFileSystem implements LocalFileSystemPort {
  readonly pathStyle = "posix" as const
  readonly #files = new Map<string, Uint8Array>()
  readonly #directories = new Set<string>(["/"])
  readonly #symlinks = new Map<string, string>()
  readonly #failures = new Map<string, () => Error>()

  addFile(path: string, content: string): this {
    return this.addBytes(path, new TextEncoder().encode(content))
  }

  /** Contenido binario; la política de texto vive en la capacidad. */
  addBytes(path: string, bytes: Uint8Array): this {
    this.#files.set(normalize(path), bytes)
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
    return this.fail(path, () => new Deno.errors.PermissionDenied(`denied: ${path}`))
  }

  /** Hace que el puerto lance el error que produce esa fábrica para esa ruta. */
  fail(path: string, error: () => Error): this {
    this.#failures.set(normalize(path), error)
    return this
  }

  realPath(path: string): Promise<string> {
    this.#checkFailure(path)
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
    this.#checkFailure(path)
    const canonical = normalize(path)
    const bytes = this.#files.get(canonical)
    if (bytes !== undefined) {
      return Promise.resolve({ size: bytes.length, isFile: true, isDirectory: false })
    }
    if (this.#directories.has(canonical)) {
      return Promise.resolve({ size: 0, isFile: false, isDirectory: true })
    }
    throw new Deno.errors.NotFound(`not found: ${canonical}`)
  }

  readFile(path: string): Promise<Uint8Array> {
    this.#checkFailure(path)
    const bytes = this.#files.get(normalize(path))
    if (bytes === undefined) throw new Deno.errors.NotFound(`not found: ${path}`)
    return Promise.resolve(bytes)
  }

  readDir(path: string): Promise<readonly string[]> {
    this.#checkFailure(path)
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

  #checkFailure(path: string): void {
    const failure = this.#failures.get(normalize(path))
    if (failure !== undefined) throw failure()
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
  options: {
    readonly roots: readonly string[]
    readonly maxBytes?: number
    readonly maxEntries?: number
  },
  run: (ctx: Context, fileSystem: MemoryFileSystem) => Promise<void> | void,
): Promise<void> {
  const fileSystem = new MemoryFileSystem()
  const ctx = Context.create()
  // El bus es obligatorio desde la 6.5: la capacidad emite por él la clase de cada operación.
  await ctx.use(eventsComponent()).await()
  await ctx.use(
    fsProvider({
      backend: localFileSystemBackend({ roots: options.roots, fileSystem }),
      ...(options.maxBytes === undefined ? {} : { maxBytes: options.maxBytes }),
      ...(options.maxEntries === undefined ? {} : { maxEntries: options.maxEntries }),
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

    assertEquals(ctx.fs.limits, { maxBytes: 1024 * 1024, maxEntries: 1000 })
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

Deno.test("un root que falla y aparece después se recoge sin remontar el provider", async () => {
  await withFs({ roots: ["/missing", "/ws"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/notes.txt", "hola")

    // Un root ausente falla cerrado: no se ignora en silencio.
    await assertFsError(() => ctx.fs.readTextFile("notes.txt"), Codes.NOT_FOUND)

    // El fallo no se memoriza: el siguiente intento vuelve a resolver los roots.
    fileSystem.addDirectory("/missing")
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
  })
})

Deno.test("un root que no es un directorio se rechaza", async () => {
  await withFs({ roots: ["/ws/notes.txt"] }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/notes.txt", "hola")

    await assertRejects(
      () => ctx.fs.readTextFile("/ws/notes.txt"),
      HarnessError,
      "Root is not a directory: /ws/notes.txt",
    )
    await assertFsError(() => ctx.fs.readTextFile("/ws/notes.txt"), Codes.INVALID_INPUT)
  })
})

Deno.test("list_dir falla con too_large si el directorio supera maxEntries", async () => {
  await withFs({ roots: ["/ws"], maxEntries: 2 }, async (ctx, fileSystem) => {
    fileSystem.addFile("/ws/a.txt", "a").addFile("/ws/b.txt", "b")
    assertEquals(ctx.fs.limits.maxEntries, 2)
    assertEquals(await ctx.fs.listDirectory("."), ["/ws/a.txt", "/ws/b.txt"])

    fileSystem.addFile("/ws/c.txt", "c")
    await assertFsError(() => ctx.fs.listDirectory("."), Codes.TOO_LARGE)
    await assertRejects(
      () => ctx.fs.listDirectory("."),
      HarnessError,
      "Directory exceeds 2 entries",
    )
  })
})

Deno.test("un archivo que no es UTF-8 válido falla con invalid_input", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    // `Deno.readTextFile` devolvería estos bytes como U+FFFD; la capacidad decodifica en modo
    // estricto y falla (F9).
    fileSystem
      .addBytes("/ws/binary.dat", new Uint8Array([0xff, 0xfe, 0x00, 0x62, 0x61, 0x64]))
      .addFile("/ws/notes.txt", "hola")
      .addDirectory("/ws/loop")
      .fail("/ws/loop", () => new Deno.errors.FilesystemLoop("too many symlinks"))

    await assertRejects(
      () => ctx.fs.readTextFile("binary.dat"),
      HarnessError,
      "Text is not valid UTF-8: /ws/binary.dat",
    )
    await assertFsError(() => ctx.fs.readTextFile("binary.dat"), Codes.INVALID_INPUT)
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    await assertFsError(() => ctx.fs.listDirectory("loop"), Codes.INVALID_INPUT)
  })
})

Deno.test("con varios roots, un prefijo que es un archivo cede al root siguiente", async () => {
  await withFs({ roots: ["/a", "/b"] }, async (ctx, fileSystem) => {
    fileSystem
      .addFile("/a/x", "archivo")
      .addFile("/b/x/y.txt", "en-b")
      // El puerto real lanza `NotADirectory` cuando un componente de la ruta es un archivo.
      .fail("/a/x/y.txt", () => new Deno.errors.NotADirectory("not a directory"))

    assertEquals(await ctx.fs.readTextFile("x/y.txt"), "en-b")
    // Sin un root donde exista, el fallo es `not_found` con código y no el error crudo del puerto.
    await assertFsError(() => ctx.fs.readTextFile("x/missing.txt"), Codes.NOT_FOUND)
    await assertFsError(() => ctx.fs.readTextFile("/a/x/y.txt"), Codes.NOT_FOUND)
  })
})

Deno.test("en POSIX una letra de unidad o una barra inicial son nombres relativos", async () => {
  if (Deno.build.os === "windows") return
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    // En POSIX `C:/notes.txt` y `\notas.txt` son nombres legales: se resuelven dentro del root y no
    // contra el CWD del proceso (F9).
    fileSystem.addFile("/ws/C:/notes.txt", "dentro").addFile("/ws/\\notas.txt", "barra")

    assertEquals(await ctx.fs.readTextFile("C:/notes.txt"), "dentro")
    assertEquals(await ctx.fs.readTextFile("\\notas.txt"), "barra")
  })
})

Deno.test("list_dir conserva el nombre del enlace y su lectura se rechaza", async () => {
  await withFs({ roots: ["/ws"] }, async (ctx, fileSystem) => {
    fileSystem
      .addFile("/outside/secret.txt", "secreto")
      .addSymlink("/ws/link.txt", "/outside/secret.txt")

    // El listado devuelve rutas construidas sobre el directorio canónico, no el destino del enlace:
    // la entrada aparece y leer esa misma ruta se rechaza, que es el contrato corregido (F3).
    assertEquals(await ctx.fs.listDirectory("."), ["/ws/link.txt"])
    await assertFsError(() => ctx.fs.readTextFile("/ws/link.txt"), Codes.OUTSIDE_ROOTS)
  })
})

Deno.test("el backend local exige roots y el provider exige backend y límites válidos", () => {
  const fileSystem = new MemoryFileSystem()
  assertThrows(
    () => localFileSystemBackend({ roots: [], fileSystem }),
    Error,
    "at least one root",
  )
  assertThrows(
    () => localFileSystemBackend({ roots: [""], fileSystem }),
    Error,
    "non-empty strings",
  )
  // El puerto no tiene default: el backend no adivina el host.
  assertThrows(
    () => localFileSystemBackend({ roots: ["/ws"], fileSystem: undefined as never }),
    TypeError,
    "requires a fileSystem port",
  )
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem })
  assertThrows(() => fsProvider({ backend, maxBytes: 0 }), RangeError, "positive integer")
  assertThrows(() => fsProvider({ backend, maxEntries: 0 }), RangeError, "positive integer")
  assertThrows(
    () => fsProvider({ backend: undefined as never }),
    TypeError,
    "requires a backend",
  )
  assertThrows(
    () => fsProvider({ backend, writable: true }),
    TypeError,
    "writable backend",
  )
})

Deno.test("el provider exige coherencia entre features y métodos del backend (D252)", () => {
  const version = asFsVersion("v")
  const readOnly: FsBackend = {
    writable: false,
    features: { write: false, bytes: false, dirs: false, move: false, links: false },
    resolve: (path) => Promise.resolve({ targetKey: path, displayPath: path }),
    stat: () => Promise.resolve(undefined),
    readText: () => Promise.resolve({ text: "", version }),
    list: () => Promise.resolve([]),
  }
  // Una feature sin método dejaría una tool registrada que siempre falla.
  assertThrows(
    () =>
      fsProvider({
        backend: { ...readOnly, writable: true, features: { ...readOnly.features, write: true } },
      }),
    TypeError,
    "without implementing writeText",
  )
  // Un método sin feature sería una mutación que ninguna familia monta.
  assertThrows(
    () =>
      fsProvider({
        backend: {
          ...readOnly,
          writeText: (target, content) =>
            Promise.resolve({ target, operation: "create", bytes: content.length, version }),
        },
      }),
    TypeError,
    "without declaring the write feature",
  )
  // `writable` tiene que decir lo mismo que las features.
  assertThrows(
    () => fsProvider({ backend: { ...readOnly, writable: true } }),
    TypeError,
    "writable exactly",
  )
})

Deno.test("fsTools registra read_file y list_dir, y las retira al descargar", async () => {
  const fileSystem = new MemoryFileSystem().addFile("/ws/notes.txt", "hola")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem }) }))
    .await()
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
  await ctx.use(eventsComponent()).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(fsProvider({ backend: localFileSystemBackend({ roots: ["/ws"], fileSystem }) }))
    .await()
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
      fsProvider({
        backend: localFileSystemBackend({ roots: ["/workspace"], fileSystem: workspace }),
      }),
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
