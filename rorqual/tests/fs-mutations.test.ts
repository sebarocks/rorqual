/**
 * Pruebas de las mutaciones nuevas de `fs` (P13, D246, D252).
 *
 * Cubren la superficie que E17.3 agrega: `make_dir`, `remove_path`, `move_path`, `create_symlink` y
 * los bytes, con sus clases de aprobación (`fs.write` / `fs.delete`) y la familia por feature. El
 * filesystem es en memoria, así que ninguna prueba toca el disco; la política de observación es la
 * real y la aprobación se inyecta.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalRequest,
  type ContainmentService,
  eventsComponent,
  type ExecutionMode,
  type FileSystemStat,
  fsByteTools,
  fsDirTools,
  fsLinkTools,
  fsMoveTools,
  fsObservationPolicy,
  type FsPatchResult,
  fsPatchTools,
  fsProvider,
  fsTools,
  fsWriteTools,
  HarnessError,
  type HarnessErrorCode,
  HarnessErrorCode as Codes,
  localFileSystemBackend,
  type LocalFileSystemPort,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"

const ENCODER = new TextEncoder()
const DECODER = new TextDecoder()

/** Filesystem en memoria con archivos, directorios y symlinks, para las mutaciones nuevas. */
class MutationFileSystem implements LocalFileSystemPort {
  readonly pathStyle = "posix" as const
  readonly files = new Map<string, Uint8Array>()
  readonly directories = new Set<string>(["/"])
  readonly links = new Map<string, string>()
  /** Escrituras observadas en el puerto, para comprobar que una denegación no lo toca. */
  readonly writes: string[] = []
  /** Falla inyectada en `rename`, para probar la traducción de errores del puerto. */
  renameError: (() => Error) | undefined

  addFile(path: string, content: string): this {
    this.files.set(normalize(path), ENCODER.encode(content))
    for (const parent of parents(path)) this.directories.add(parent)
    return this
  }

  addDirectory(path: string): this {
    this.directories.add(normalize(path))
    for (const parent of parents(path)) this.directories.add(parent)
    return this
  }

  addSymlink(path: string, target: string): this {
    this.links.set(normalize(path), target)
    for (const parent of parents(path)) this.directories.add(parent)
    return this
  }

  content(path: string): string | undefined {
    const bytes = this.files.get(normalize(path))
    return bytes === undefined ? undefined : DECODER.decode(bytes)
  }

  realPath(path: string): Promise<string> {
    let resolved = "/"
    for (const segment of segmentsOf(path)) {
      const candidate = resolved === "/" ? `/${segment}` : `${resolved}/${segment}`
      const link = this.links.get(candidate)
      if (link === undefined) {
        resolved = candidate
        continue
      }
      resolved = link.startsWith("/") ? normalize(link) : normalize(`${resolved}/${link}`)
    }
    if (!this.files.has(resolved) && !this.directories.has(resolved)) {
      throw new Deno.errors.NotFound(`not found: ${resolved}`)
    }
    return Promise.resolve(resolved)
  }

  stat(path: string): Promise<FileSystemStat> {
    const canonical = normalize(path)
    const bytes = this.files.get(canonical)
    if (bytes !== undefined) {
      return Promise.resolve({ size: bytes.length, isFile: true, isDirectory: false })
    }
    if (this.directories.has(canonical)) {
      return Promise.resolve({ size: 0, isFile: false, isDirectory: true })
    }
    throw new Deno.errors.NotFound(`not found: ${canonical}`)
  }

  readFile(path: string, maxBytes?: number): Promise<Uint8Array> {
    const bytes = this.files.get(normalize(path))
    if (bytes === undefined) throw new Deno.errors.NotFound(`not found: ${path}`)
    if (maxBytes !== undefined && bytes.length > maxBytes) {
      const error = new Error(`File exceeds ${maxBytes} bytes`) as Error & { maxBytes?: number }
      error.name = "TooLarge"
      error.maxBytes = maxBytes
      throw error
    }
    return Promise.resolve(bytes)
  }

  readDir(path: string): Promise<readonly string[]> {
    const directory = normalize(path)
    if (!this.directories.has(directory)) throw new Deno.errors.NotFound(`not found: ${directory}`)
    const prefix = directory === "/" ? "/" : `${directory}/`
    const names = new Set<string>()
    for (const candidate of [...this.files.keys(), ...this.directories, ...this.links.keys()]) {
      const name = directChild(prefix, candidate)
      if (name !== undefined) names.add(name)
    }
    return Promise.resolve([...names])
  }

  writeFileAtomic(
    path: string,
    bytes: Uint8Array,
    options: { readonly replace: boolean },
  ): Promise<"created" | "replaced"> {
    const key = normalize(path)
    if (!this.directories.has(parentOf(key))) throw new Deno.errors.NotFound(`no parent: ${key}`)
    const existed = this.files.has(key)
    if (!options.replace && existed) throw new Deno.errors.AlreadyExists(`exists: ${key}`)
    this.files.set(key, bytes)
    this.writes.push(key)
    return Promise.resolve(existed ? "replaced" : "created")
  }

  makeDir(path: string, options: { readonly recursive: boolean }): Promise<void> {
    const key = normalize(path)
    if (this.files.has(key)) throw new Deno.errors.AlreadyExists(`exists: ${key}`)
    if (this.directories.has(key)) return Promise.resolve()
    if (!options.recursive && !this.directories.has(parentOf(key))) {
      throw new Deno.errors.NotFound(`no parent: ${key}`)
    }
    this.directories.add(key)
    for (const parent of parents(key)) this.directories.add(parent)
    return Promise.resolve()
  }

  remove(path: string): Promise<void> {
    const key = normalize(path)
    if (this.files.delete(key)) return Promise.resolve()
    if (this.directories.has(key)) {
      const prefix = key === "/" ? "/" : `${key}/`
      for (const candidate of [...this.files.keys(), ...this.directories, ...this.links.keys()]) {
        if (candidate !== key && candidate.startsWith(prefix)) {
          throw new Error(`directory not empty: ${key}`)
        }
      }
      this.directories.delete(key)
      return Promise.resolve()
    }
    throw new Deno.errors.NotFound(`not found: ${key}`)
  }

  rename(from: string, to: string): Promise<void> {
    if (this.renameError !== undefined) throw this.renameError()
    const source = normalize(from)
    const destination = normalize(to)
    const bytes = this.files.get(source)
    if (bytes === undefined) throw new Deno.errors.NotFound(`not found: ${source}`)
    if (this.files.has(destination) || this.directories.has(destination)) {
      throw new Deno.errors.AlreadyExists(`exists: ${destination}`)
    }
    this.files.delete(source)
    this.files.set(destination, bytes)
    this.writes.push(destination)
    return Promise.resolve()
  }

  symlink(target: string, path: string): Promise<void> {
    const key = normalize(path)
    if (this.files.has(key) || this.directories.has(key) || this.links.has(key)) {
      throw new Deno.errors.AlreadyExists(`exists: ${key}`)
    }
    this.links.set(key, target)
    return Promise.resolve()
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

function parentOf(path: string): string {
  const segments = segmentsOf(path)
  return segments.length <= 1 ? "/" : `/${segments.slice(0, -1).join("/")}`
}

function directChild(prefix: string, path: string): string | undefined {
  if (!path.startsWith(prefix)) return undefined
  const rest = path.slice(prefix.length)
  if (rest === "" || rest.includes("/")) return undefined
  return rest
}

interface Setup {
  readonly writable?: boolean
  readonly maxBytes?: number
  readonly maxPatchFiles?: number
  readonly maxPatchBytes?: number
  readonly approval?: ApprovalPolicy | false
  readonly mode?: ExecutionMode
  readonly tools?: boolean
}

/** Monta `fs` con observación, aprobación y las familias de mutación. */
async function withFs(
  setup: Setup,
  run: (ctx: Context, files: MutationFileSystem) => Promise<void> | void,
): Promise<void> {
  const files = new MutationFileSystem()
  files.addDirectory("/ws")
  if (setup.mode === "read-only") files.addDirectory("/outside")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(fsObservationPolicy()).await()
  if (setup.approval !== false) {
    await ctx.use(approvalComponent({ policy: setup.approval ?? (() => "allow") })).await()
  }
  if (setup.mode !== undefined) {
    const mode = setup.mode
    await ctx.use({
      inject: [],
      provide: ["containment"],
      apply: async function* (inner) {
        yield inner.provide(
          "containment",
          {
            mode,
            enforcement: "none",
            backend: "fake",
            denialSignatures: [],
            confine: (spec) => ({ command: spec.command, args: spec.args }),
          } satisfies ContainmentService,
        )
      },
    }).await()
  }
  await ctx.use(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
      writable: setup.writable !== false,
      ...(setup.maxBytes === undefined ? {} : { maxBytes: setup.maxBytes }),
      ...(setup.maxPatchFiles === undefined ? {} : { maxPatchFiles: setup.maxPatchFiles }),
      ...(setup.maxPatchBytes === undefined ? {} : { maxPatchBytes: setup.maxPatchBytes }),
    }),
    { id: "mutations", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  if (setup.tools === true) {
    await ctx.use(toolsProvider([])).await()
    await ctx.use(fsTools()).await()
    await ctx.use(fsWriteTools()).await()
    await ctx.use(fsPatchTools()).await()
    await ctx.use(fsDirTools()).await()
    await ctx.use(fsMoveTools()).await()
    await ctx.use(fsLinkTools()).await()
    await ctx.use(fsByteTools()).await()
  }
  try {
    await run(ctx, files)
  } finally {
    await ctx.fiber.dispose()
  }
}

/** Espera a que `approval` publique una solicitud pendiente. */
async function pendingApproval(ctx: Context): Promise<ApprovalRequest> {
  for (let attempt = 0; attempt < 200; attempt++) {
    const [request] = ctx.approval.pending()
    if (request !== undefined) return request
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error("no approval request was published")
}

async function assertFsError(
  action: () => Promise<unknown>,
  code: HarnessErrorCode,
): Promise<HarnessError> {
  const error = await assertRejects(action, HarnessError)
  assertEquals(error.code, code)
  return error
}

Deno.test("make_dir crea padres por defecto y no falla si ya existe", async () => {
  await withFs({}, async (ctx, files) => {
    await ctx.fs.makeDirectory("a/b/c")
    assert(files.directories.has("/ws/a/b/c"))
    // Crear el mismo directorio otra vez es un no-op.
    await ctx.fs.makeDirectory("a/b/c")
    assertEquals(files.directories.has("/ws/a/b/c"), true)

    // Sin padres, el padre ausente es not_found.
    await assertFsError(() => ctx.fs.makeDirectory("x/y", { parents: false }), Codes.NOT_FOUND)
    // Un archivo en la ruta no es un directorio.
    files.addFile("/ws/file.txt", "x")
    await assertFsError(() => ctx.fs.makeDirectory("file.txt"), Codes.INVALID_INPUT)
  })
})

Deno.test("remove_path borra archivos y directorios vacíos, no un directorio con entradas", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.removePath("notes.txt")
    assertEquals(files.files.has("/ws/notes.txt"), false)

    files.addDirectory("/ws/empty")
    await ctx.fs.removePath("empty")
    assertEquals(files.directories.has("/ws/empty"), false)

    files.addDirectory("/ws/full").addFile("/ws/full/a.txt", "x")
    const notEmpty = await assertFsError(() => ctx.fs.removePath("full"), Codes.INVALID_INPUT)
    assertEquals(notEmpty.message.includes("not empty"), true)
    assertEquals(files.content("/ws/full/a.txt"), "x")

    await assertFsError(() => ctx.fs.removePath("missing"), Codes.NOT_FOUND)
  })
})

Deno.test("remove_path y move_path rechazan un root declarado", async () => {
  await withFs({}, async (ctx, files) => {
    await assertFsError(() => ctx.fs.removePath("."), Codes.PERMISSION_DENIED)
    await assertFsError(() => ctx.fs.removePath("/ws"), Codes.PERMISSION_DENIED)
    files.addFile("/ws/a.txt", "x")
    await assertFsError(() => ctx.fs.movePath(".", "moved"), Codes.PERMISSION_DENIED)
    assertEquals(files.content("/ws/a.txt"), "x")
  })
})

Deno.test("move_path mueve sin sobrescribir y traduce el cruce de dispositivo", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/old.txt", "hola")
    const result = await ctx.fs.movePath("old.txt", "new.txt")
    assertEquals(result.operation, "move")
    assertEquals(files.content("/ws/old.txt"), undefined)
    assertEquals(files.content("/ws/new.txt"), "hola")

    files.addFile("/ws/other.txt", "otro")
    await assertFsError(() => ctx.fs.movePath("new.txt", "other.txt"), Codes.CONFLICT)
    assertEquals(files.content("/ws/new.txt"), "hola")
    assertEquals(files.content("/ws/other.txt"), "otro")

    files.renameError = () => {
      const error = new Error("cross-device link")
      error.name = "CrossDevice"
      return error
    }
    const cross = await assertFsError(
      () => ctx.fs.movePath("new.txt", "moved.txt"),
      Codes.INVALID_INPUT,
    )
    assertEquals(cross.message.includes("across filesystems"), true)
  })
})

Deno.test("move_path no mueve un directorio dentro de sí mismo", async () => {
  await withFs({}, async (ctx, files) => {
    files.addDirectory("/ws/dir")
    await assertFsError(() => ctx.fs.movePath("dir", "dir/sub"), Codes.INVALID_INPUT)
    assertEquals(files.directories.has("/ws/dir"), true)
  })
})

Deno.test("create_symlink exige los dos extremos dentro de los roots y un enlace libre", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/target.txt", "hola")
    files.addDirectory("/outside")
    files.addFile("/outside/secret.txt", "secreto")

    const result = await ctx.fs.createSymlink("target.txt", "link.txt")
    assertEquals(result.operation, "symlink")
    assertEquals(files.links.get("/ws/link.txt"), "/ws/target.txt")

    await assertFsError(() => ctx.fs.createSymlink("target.txt", "link.txt"), Codes.CONFLICT)
    await assertFsError(
      () => ctx.fs.createSymlink("/outside/secret.txt", "escape.txt"),
      Codes.OUTSIDE_ROOTS,
    )
    await assertFsError(
      () => ctx.fs.createSymlink("target.txt", "/outside/link"),
      Codes.OUTSIDE_ROOTS,
    )
  })
})

Deno.test("los bytes van y vuelven, con tope y sin decodificar texto", async () => {
  await withFs({}, async (ctx, files) => {
    const bytes = new Uint8Array([0, 255, 1, 254, 128])
    const written = await ctx.fs.writeBinaryFile("bin.dat", bytes)
    assertEquals(written.operation, "write-bytes")
    assertEquals(written.bytes, 5)
    assertEquals(files.files.get("/ws/bin.dat"), bytes)

    const read = await ctx.fs.readBinaryFile("bin.dat")
    assertEquals(read.path, "/ws/bin.dat")
    assertEquals([...read.bytes], [...bytes])
    assertEquals(read.version, written.version)
  })
})

Deno.test("maxBytes acota los bytes escritos y leídos", async () => {
  await withFs({ maxBytes: 4 }, async (ctx, files) => {
    await assertFsError(
      () => ctx.fs.writeBinaryFile("big.dat", new Uint8Array(5)),
      Codes.TOO_LARGE,
    )
    files.files.set("/ws/big.dat", new Uint8Array(5))
    await assertFsError(() => ctx.fs.readBinaryFile("big.dat"), Codes.TOO_LARGE)
  })
})

Deno.test("las mutaciones nuevas usan fs.write o fs.delete según la operación", async () => {
  const kinds: string[] = []
  const policy: ApprovalPolicy = (context) => {
    kinds.push(context.kind)
    return "allow"
  }
  await withFs({ approval: policy }, async (ctx, files) => {
    files.addFile("/ws/a.txt", "hola")
    await ctx.fs.makeDirectory("dir")
    await ctx.fs.createSymlink("a.txt", "link.txt")
    await ctx.fs.writeBinaryFile("bin.dat", new Uint8Array([1]))
    await ctx.fs.movePath("a.txt", "b.txt")
    await ctx.fs.removePath("b.txt")
  })
  assertEquals(kinds, ["fs.write", "fs.write", "fs.write", "fs.delete", "fs.delete"])
})

Deno.test("una aprobación denegada no toca el puerto en ninguna mutación", async () => {
  await withFs({ approval: () => "deny" }, async (ctx, files) => {
    files.addFile("/ws/a.txt", "hola")
    for (
      const action of [
        () => ctx.fs.makeDirectory("dir"),
        () => ctx.fs.removePath("a.txt"),
        () => ctx.fs.movePath("a.txt", "b.txt"),
        () => ctx.fs.createSymlink("a.txt", "link.txt"),
        () => ctx.fs.writeBinaryFile("bin.dat", new Uint8Array([1])),
      ]
    ) {
      await assertFsError(action, Codes.PERMISSION_DENIED)
    }
    assertEquals(files.writes, [])
    assertEquals(files.directories.has("/ws/dir"), false)
    assertEquals(files.content("/ws/a.txt"), "hola")
  })
})

Deno.test("read-only deniega las mutaciones nuevas sin publicar una solicitud", async () => {
  let calls = 0
  await withFs({
    writable: false,
    mode: "read-only",
    approval: () => {
      calls += 1
      return "allow"
    },
  }, async (ctx, files) => {
    files.addFile("/ws/a.txt", "hola")
    for (
      const action of [
        () => ctx.fs.makeDirectory("dir"),
        () => ctx.fs.removePath("a.txt"),
        () => ctx.fs.movePath("a.txt", "b.txt"),
        () => ctx.fs.createSymlink("a.txt", "link.txt"),
        () => ctx.fs.writeBinaryFile("bin.dat", new Uint8Array([1])),
      ]
    ) {
      await assertFsError(action, Codes.PERMISSION_DENIED)
    }
    assertEquals(calls, 0)
    assertEquals(ctx.approval.pending().length, 0)
    assertEquals(files.writes, [])
  })
})

Deno.test("las tools nuevas existen y validan su input", async () => {
  await withFs({ tools: true }, async (ctx) => {
    const names = ctx.tools.list().map((tool) => tool.name).sort()
    for (
      const name of [
        "make_dir",
        "remove_path",
        "move_path",
        "create_symlink",
        "read_binary_file",
        "write_binary_file",
      ]
    ) {
      assert(names.includes(name), `${name} must be registered`)
    }

    await assertRejects(
      () => ctx.tools.execute("make_dir", { path: "dir", parents: "sí" }),
      TypeError,
      "parents to be a boolean",
    )
    await assertRejects(
      () => ctx.tools.execute("move_path", { path: "a" }),
      TypeError,
      "destination",
    )
    await assertRejects(
      () => ctx.tools.execute("create_symlink", { path: "link" }),
      TypeError,
      "target",
    )
    const invalid = await assertFsError(
      () => ctx.tools.execute("write_binary_file", { path: "b.dat", base64: "no es base64!" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(invalid.message.includes("base64"), true)
  })
})

Deno.test("las tools binarias hablan base64 con el modelo", async () => {
  await withFs({ tools: true }, async (ctx) => {
    await ctx.tools.execute("write_binary_file", {
      path: "bin.dat",
      base64: "aG9sYQ==",
    })
    const read = await ctx.tools.execute("read_binary_file", { path: "bin.dat" }) as {
      readonly base64: string
      readonly bytes: number
    }
    assertEquals(read.bytes, 4)
    assertEquals(read.base64, "aG9sYQ==")
  })
})

Deno.test("las familias de mutación exigen un fs escribible al montarse", async () => {
  const files = new MutationFileSystem().addDirectory("/ws")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
      writable: false,
    }),
  ).await()
  for (const family of [fsWriteTools, fsDirTools, fsMoveTools, fsLinkTools, fsByteTools]) {
    const fiber = ctx.use(family())
    await fiber.await()
    assert(fiber.errors.some((error) => String(error).includes("writable: true")))
  }
  await ctx.fiber.dispose()
})

Deno.test("una familia sin su feature falla al montarse (D252)", async () => {
  // Backend solo de escritura: sabe escribir y borrar, pero no crear directorios ni mover ni enlazar.
  const port: LocalFileSystemPort = {
    pathStyle: "posix",
    realPath: (path) => Promise.resolve(path),
    stat: () => Promise.resolve({ size: 0, isFile: false, isDirectory: true }),
    readFile: () => Promise.resolve(new Uint8Array()),
    readDir: () => Promise.resolve([]),
    writeFileAtomic: () => Promise.resolve("created"),
    remove: () => Promise.resolve(),
  }
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem: port })
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(fsProvider({ backend, writable: true })).await()
  const families = [
    [fsDirTools, "dirs"],
    [fsMoveTools, "move"],
    [fsLinkTools, "links"],
  ] as const
  for (const [family, feature] of families) {
    const fiber = ctx.use(family())
    await fiber.await()
    assert(
      fiber.errors.some((error) => String(error).includes(feature)),
      `${family.name} must require ${feature}`,
    )
  }
  // Las familias que el backend sí declara se montan.
  await ctx.use(fsWriteTools()).await()
  await ctx.use(fsByteTools()).await()
  assertEquals(ctx.tools.list().map((tool) => tool.name).includes("write_file"), true)
  await ctx.fiber.dispose()
})

Deno.test("los límites nuevos se actualizan en vivo", async () => {
  await withFs({ writable: true }, (ctx) => {
    ctx.fs.update({ maxBytes: 2 })
    assertEquals(ctx.fs.limits.maxBytes, 2)
    assertThrows(() => ctx.fs.update({ maxBytes: 0 }), RangeError)
  })
})

// --- apply_patch (E17.4) ------------------------------------------------------

const UPDATE_PATCH = `*** Begin Patch
*** Update File: app.ts
@@
 const a = 1
-const b = 2
+const b = 3
*** End Patch`

Deno.test("apply_patch aplica varios archivos con una sola aprobación", async () => {
  const contexts: { kind: string; summary: string; input: unknown }[] = []
  const policy: ApprovalPolicy = (context) => {
    contexts.push({ kind: context.kind, summary: context.summary, input: context.input })
    return "allow"
  }
  await withFs({ tools: true, approval: policy }, async (ctx, files) => {
    files.addFile("/ws/app.ts", "const a = 1\nconst b = 2\n")
    files.addFile("/ws/old.ts", "viejo\n")
    await ctx.fs.readTextFile("app.ts")

    const result = await ctx.fs.applyPatch(`*** Begin Patch
*** Add File: new.ts
+export const x = 1
*** Update File: app.ts
@@
 const a = 1
-const b = 2
+const b = 3
*** Delete File: old.ts
*** End Patch`) as FsPatchResult

    assertEquals(result.files.map((file) => [file.path, file.operation]), [
      ["/ws/new.ts", "add"],
      ["/ws/app.ts", "update"],
      ["/ws/old.ts", "delete"],
    ])
    assertEquals(result.additions, 2)
    assertEquals(result.deletions, 2)
    assertEquals(result.partial, undefined)
    assertEquals(files.content("/ws/new.ts"), "export const x = 1\n")
    assertEquals(files.content("/ws/app.ts"), "const a = 1\nconst b = 3\n")
    assertEquals(files.files.has("/ws/old.ts"), false)

    assertEquals(contexts.length, 1)
    assertEquals(contexts[0]?.kind, "fs.patch")
    assertEquals(contexts[0]?.summary, "Apply patch: 1 add, 1 update, 1 delete")
    const input = contexts[0]?.input as { files: { path: string; operation: string }[] }
    assertEquals(input.files.map((file) => file.operation), ["add", "update", "delete"])
  })
})

Deno.test("apply_patch pre-valida todo y no escribe si algo falla", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/ok.ts", "a\n")
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Add File: created.ts
+hola
*** Update File: missing.ts
@@
-old
+new
*** End Patch`),
      Codes.NOT_FOUND,
    )
    assertEquals(files.writes, [])
    assertEquals(files.files.has("/ws/created.ts"), false)
  })
})

Deno.test("apply_patch rechaza Add sobre un archivo y sobre un padre ausente", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/a.txt", "hola\n")
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Add File: a.txt
+otro
*** End Patch`),
      Codes.CONFLICT,
    )
    const missing = await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Add File: nope/b.txt
+otro
*** End Patch`),
      Codes.NOT_FOUND,
    )
    assertEquals(missing.message.includes("make_dir"), true)
    assertEquals(files.content("/ws/a.txt"), "hola\n")
  })
})

Deno.test("apply_patch exige lectura previa para Update y solo borra archivos", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/a.ts", "const a = 1\nconst b = 2\n")
    // Sin lectura previa, la política de observación corta antes de la aprobación.
    await assertFsError(
      () => ctx.fs.applyPatch(UPDATE_PATCH.replaceAll("app.ts", "a.ts")),
      Codes.CONFLICT,
    )

    files.addDirectory("/ws/dir")
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Delete File: dir
*** End Patch`),
      Codes.INVALID_INPUT,
    )
  })
})

Deno.test("apply_patch mueve con la feature y rechaza el destino ocupado", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/old.ts", "uno\ndos\n").addDirectory("/ws/moved")
    await ctx.fs.readTextFile("old.ts")
    const result = await ctx.fs.applyPatch(`*** Begin Patch
*** Update File: old.ts
*** Move to: moved/new.ts
@@
-uno
+UNO
*** End Patch`) as FsPatchResult
    assertEquals(result.files[0]?.operation, "move")
    assertEquals(result.files[0]?.movedTo, "/ws/moved/new.ts")
    assertEquals(files.files.has("/ws/old.ts"), false)
    assertEquals(files.content("/ws/moved/new.ts"), "UNO\ndos\n")

    files.addFile("/ws/a.ts", "a\n").addFile("/ws/b.ts", "b\n")
    await ctx.fs.readTextFile("a.ts")
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Update File: a.ts
*** Move to: b.ts
@@
-a
+b
*** End Patch`),
      Codes.CONFLICT,
    )
  })
})

Deno.test("apply_patch rechaza Move to sin la feature move", async () => {
  const files = new MutationFileSystem().addFile("/ws/a.ts", "uno\n").addDirectory("/ws/moved")
  // Puerto sin `rename`: la feature move no existe y el patch debe fallar en la pre-validación.
  const port: LocalFileSystemPort = {
    pathStyle: files.pathStyle,
    realPath: (path) => files.realPath(path),
    stat: (path) => files.stat(path),
    readFile: (path, maxBytes) => files.readFile(path, maxBytes),
    readDir: (path) => files.readDir(path),
    writeFileAtomic: (path, bytes, options) => files.writeFileAtomic(path, bytes, options),
    remove: (path) => files.remove(path),
  }
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(fsObservationPolicy()).await()
  await ctx.use(approvalComponent({ policy: () => "allow" })).await()
  await ctx.use(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: port }),
      writable: true,
    }),
    { id: "patch", createdAt: "2026-01-01T00:00:00.000Z" },
  ).await()
  try {
    await ctx.fs.readTextFile("a.ts")
    const error = await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Update File: a.ts
*** Move to: moved/b.ts
@@
-uno
+dos
*** End Patch`),
      Codes.INVALID_INPUT,
    )
    assertEquals(error.message.includes("move feature"), true)
    assertEquals(files.content("/ws/a.ts"), "uno\n")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("apply_patch reporta parcial si el archivo cambió durante la aprobación", async () => {
  let duringApproval: (() => void) | undefined
  const policy: ApprovalPolicy = () => {
    duringApproval?.()
    return "allow"
  }
  await withFs({ approval: policy }, async (ctx, files) => {
    files.addFile("/ws/app.ts", "const a = 1\nconst b = 2\n")
    await ctx.fs.readTextFile("app.ts")
    duringApproval = () => files.addFile("/ws/app.ts", "externo\n")

    const result = await ctx.fs.applyPatch(UPDATE_PATCH) as FsPatchResult
    assertEquals(result.partial, true)
    assertEquals(result.applied, 0)
    assertEquals(result.failed?.path, "/ws/app.ts")
    assertEquals(files.content("/ws/app.ts"), "externo\n")
    assertEquals(files.writes, [])
  })
})

Deno.test("apply_patch deja lo aplicado y reporta el fallo sin rollback", async () => {
  let duringApproval: (() => void) | undefined
  const policy: ApprovalPolicy = () => {
    duringApproval?.()
    return "allow"
  }
  await withFs({ approval: policy }, async (ctx, files) => {
    files.addFile("/ws/app.ts", "const a = 1\nconst b = 2\n")
    await ctx.fs.readTextFile("app.ts")
    duringApproval = () => files.addFile("/ws/app.ts", "externo\n")

    const result = await ctx.fs.applyPatch(`*** Begin Patch
*** Add File: created.ts
+hola
*** Update File: app.ts
@@
 const a = 1
-const b = 2
+const b = 3
*** End Patch`) as FsPatchResult
    assertEquals(result.partial, true)
    assertEquals(result.applied, 1)
    assertEquals(result.files.map((file) => file.operation), ["add"])
    assertEquals(files.content("/ws/created.ts"), "hola\n")
    assertEquals(files.content("/ws/app.ts"), "externo\n")
  })
})

Deno.test("apply_patch respeta los topes de archivos y bytes", async () => {
  await withFs({ maxPatchFiles: 1 }, async (ctx) => {
    const twoFiles = `*** Begin Patch
*** Add File: a.ts
+a
*** Add File: b.ts
+b
*** End Patch`
    await assertFsError(() => ctx.fs.applyPatch(twoFiles), Codes.TOO_LARGE)
  })
  await withFs({ maxPatchBytes: 10 }, async (ctx) => {
    await assertFsError(
      () => ctx.fs.applyPatch(`*** Begin Patch\n*** Add File: a\n+a\n*** End Patch`),
      Codes.TOO_LARGE,
    )
  })
})

Deno.test("apply_patch informa fuzzy y rechaza un bloque ambiguo", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/fuzzy.txt", "hola   \n")
    await ctx.fs.readTextFile("fuzzy.txt")
    const result = await ctx.fs.applyPatch(`*** Begin Patch
*** Update File: fuzzy.txt
@@
-hola
+hi
*** End Patch`) as FsPatchResult
    assertEquals(result.files[0]?.fuzzy, true)
    assertEquals(files.content("/ws/fuzzy.txt"), "hi\n")

    files.addFile("/ws/ambiguous.txt", "x\nx\n")
    await ctx.fs.readTextFile("ambiguous.txt")
    const error = await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Update File: ambiguous.txt
@@
-x
+y
*** End Patch`),
      Codes.INVALID_INPUT,
    )
    assertEquals(error.message.includes("more context"), true)
    assertEquals(files.content("/ws/ambiguous.txt"), "x\nx\n")
  })
})

Deno.test("apply_patch conserva CRLF y borra binarios sin decodificarlos", async () => {
  await withFs({}, async (ctx, files) => {
    files.addFile("/ws/lines.txt", "one\r\ntwo\r\nthree\r\n")
    await ctx.fs.readTextFile("lines.txt")
    const result = await ctx.fs.applyPatch(`*** Begin Patch
*** Update File: lines.txt
@@
-one
+ONE
 two
+between
 three
*** End Patch`) as FsPatchResult
    assertEquals(files.content("/ws/lines.txt"), "ONE\r\ntwo\r\nbetween\r\nthree\r\n")
    assertEquals(result.additions, 2)

    files.files.set("/ws/bin.dat", new Uint8Array([0xff, 0xfe]))
    const deleted = await ctx.fs.applyPatch(`*** Begin Patch
*** Delete File: bin.dat
*** End Patch`) as FsPatchResult
    assertEquals(deleted.files[0]?.operation, "delete")
    assertEquals(files.files.has("/ws/bin.dat"), false)
  })
})

Deno.test("la tool apply_patch valida su input y devuelve el resultado", async () => {
  await withFs({ tools: true }, async (ctx) => {
    await assertRejects(
      () => ctx.tools.execute("apply_patch", {}),
      TypeError,
      "patch string",
    )
    const result = await ctx.tools.execute("apply_patch", {
      patch: `*** Begin Patch
*** Add File: new.ts
+hola
*** End Patch`,
    }) as FsPatchResult
    assertEquals(result.files, [{ path: "/ws/new.ts", operation: "add" }])
  })
})

Deno.test("apply_patch falla cerrado en solo lectura y sin sesión", async () => {
  await withFs({ writable: false }, async (ctx) => {
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Add File: a
+x
*** End Patch`),
      Codes.PERMISSION_DENIED,
    )
  })
})

Deno.test("apply_patch rechaza Environment ID y un patch vacío", async () => {
  await withFs({}, async (ctx) => {
    await assertFsError(
      () => ctx.fs.applyPatch("*** Begin Patch\n*** Environment ID: remote\n*** End Patch"),
      Codes.INVALID_INPUT,
    )
    await assertFsError(
      () => ctx.fs.applyPatch("*** Begin Patch\n*** End Patch"),
      Codes.INVALID_INPUT,
    )
  })
})

Deno.test("la aprobación del parche lleva rutas, resumen y diff acotado", async () => {
  await withFs({ approval: () => "ask" }, async (ctx, files) => {
    files.addFile("/ws/a.ts", "uno\ndos\n")
    await ctx.fs.readTextFile("a.ts")
    const running = ctx.fs.applyPatch(`*** Begin Patch
*** Update File: a.ts
@@
-uno
+UNO
*** End Patch`) as Promise<FsPatchResult>

    const request = await pendingApproval(ctx)
    assertEquals(request.kind, "fs.patch")
    assertEquals(request.summary, "Apply patch: 1 update")
    const details = request.details as {
      files: { path: string; operation: string; diff: string }[]
    }
    assertEquals(details.files[0]?.path, "/ws/a.ts")
    assertEquals(details.files[0]?.operation, "update")
    assertEquals(details.files[0]?.diff.includes("-uno"), true)
    assertEquals(details.files[0]?.diff.includes("+UNO"), true)

    assertEquals(ctx.approval.resolve(request.id, { outcome: "allowed" }), true)
    const result = await running
    assertEquals(result.partial, undefined)
    assertEquals(files.content("/ws/a.ts"), "UNO\ndos\n")
  })
})

Deno.test("los topes del patch se actualizan en vivo", async () => {
  await withFs({}, async (ctx) => {
    ctx.fs.update({ maxPatchFiles: 1 })
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Add File: a.ts
+a
*** Add File: b.ts
+b
*** End Patch`),
      Codes.TOO_LARGE,
    )
  })
})

Deno.test("maxBytes acota el contenido de cada archivo del patch", async () => {
  await withFs({ maxBytes: 4 }, async (ctx) => {
    await assertFsError(
      () =>
        ctx.fs.applyPatch(`*** Begin Patch
*** Add File: big.ts
+12345
*** End Patch`),
      Codes.TOO_LARGE,
    )
  })
})
