/**
 * Pruebas de M10: escritura y edición de archivos.
 *
 * La capacidad `fs` decide la política —modo, límites, guarda de versión, autorización y auditoría—
 * y las tools solo traducen. El filesystem es en memoria, así que ninguna prueba necesita
 * `--allow-read` ni `--allow-write`; la aprobación es la real, con política inyectada.
 */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import { type Component, Context, FiberState } from "../src/contracts.ts"
import {
  approvalComponent,
  type ApprovalPolicy,
  type ApprovalRequest,
  type ContainmentService,
  eventsComponent,
  type ExecutionMode,
  type FileSystemStat,
  type FsEditIntentRequest,
  fsObservationPolicy,
  type FsObserved,
  fsProvider,
  fsTools,
  type FsWriteIntentRequest,
  fsWriteTools,
  HarnessError,
  HarnessErrorCode as Codes,
  localFileSystemBackend,
  type LocalFileSystemPort,
  type OperationMetadata,
  toolsProvider,
  veto,
} from "../mod.ts"
import { applyExactEdit, contentHash, countOccurrences } from "../src/fs-edit.ts"
import "../src/contracts.ts"

const encoder = new TextEncoder()

/**
 * Filesystem en memoria con escritura, directorios y symlinks.
 *
 * Reproduce los errores que produce Deno por nombre, que es lo único que la capacidad consulta, y
 * registra cada escritura para comprobar que una llamada denegada no toca el puerto.
 */
class MemoryFileSystem implements LocalFileSystemPort {
  readonly pathStyle = "posix" as const
  readonly files = new Map<string, Uint8Array>()
  readonly directories = new Set<string>(["/"])
  readonly symlinks = new Map<string, string>()
  readonly writes: string[] = []
  /** Topes que el backend entregó al puerto en cada lectura (D242). */
  readonly reads: { path: string; maxBytes: number | undefined }[] = []

  addFile(path: string, content: string): this {
    return this.addBytes(path, encoder.encode(content))
  }

  addBytes(path: string, bytes: Uint8Array): this {
    this.files.set(normalize(path), bytes)
    for (const parent of parents(path)) this.directories.add(parent)
    return this
  }

  addDirectory(path: string): this {
    this.directories.add(normalize(path))
    for (const parent of parents(path)) this.directories.add(parent)
    return this
  }

  addSymlink(path: string, target: string): this {
    this.symlinks.set(normalize(path), target)
    for (const parent of parents(path)) this.directories.add(parent)
    return this
  }

  content(path: string): string | undefined {
    const bytes = this.files.get(normalize(path))
    return bytes === undefined ? undefined : new TextDecoder().decode(bytes)
  }

  realPath(path: string): Promise<string> {
    let resolved = "/"
    for (const segment of segmentsOf(path)) {
      const candidate = resolved === "/" ? `/${segment}` : `${resolved}/${segment}`
      const link = this.symlinks.get(candidate)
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
    const key = normalize(path)
    this.reads.push({ path: key, maxBytes })
    const bytes = this.files.get(key)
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
    for (
      const candidate of [...this.files.keys(), ...this.directories, ...this.symlinks.keys()]
    ) {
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
    const existed = this.files.has(key)
    // La creación sin pisar compite con otro creador: el puerto no reemplaza (D241).
    if (!options.replace && existed) throw new Deno.errors.AlreadyExists(`exists: ${key}`)
    this.writes.push(key)
    this.files.set(key, bytes)
    for (const parent of parents(path)) this.directories.add(parent)
    return Promise.resolve(existed ? "replaced" : "created")
  }
  remove(path: string): Promise<void> {
    const key = normalize(path)
    if (this.directories.has(key)) {
      const prefix = key === "/" ? "/" : `${key}/`
      for (
        const candidate of [...this.files.keys(), ...this.directories, ...this.symlinks.keys()]
      ) {
        if (candidate !== key && candidate.startsWith(prefix)) {
          throw new Error(`directory not empty: ${key}`)
        }
      }
      this.directories.delete(key)
      return Promise.resolve()
    }
    if (this.files.delete(key)) {
      this.writes.push(key)
      return Promise.resolve()
    }
    throw new Deno.errors.NotFound(`not found: ${key}`)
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

/** Reporte de contención falso: la capacidad solo mira el modo. */
function containmentProvider(mode: ExecutionMode): Component {
  return {
    inject: [],
    provide: ["containment"],
    apply: async function* (ctx) {
      // Un reporte `none` no sería válido para un modo con contención, pero aquí solo se ejerce la
      // puerta de la capacidad: el contrato de modos tiene sus propias pruebas (M3).
      yield ctx.provide(
        "containment",
        {
          mode,
          enforcement: "none",
          backend: "fake",
          denialSignatures: [],
          confine: (spec, _roots) => ({ command: spec.command, args: spec.args }),
        } satisfies ContainmentService,
      )
    },
  }
}

interface WriteSetup {
  readonly writable?: boolean
  readonly maxBytes?: number
  /** `false` monta `fs` sin `approval`; sin opciones monta una política que autoriza. */
  readonly approval?: false | { readonly policy?: ApprovalPolicy }
  /** `false` monta `fs` sin política de observación: la escritura debe fallar cerrada (D243). */
  readonly observation?: false
  readonly mode?: ExecutionMode
  readonly sessionId?: string | null
  readonly tools?: boolean
}

/** Monta `fs` (con aprobación, observación, contención y tools si se piden) y lo desmonta. */
async function withWriteFs(
  setup: WriteSetup,
  run: (ctx: Context, files: MemoryFileSystem) => Promise<void> | void,
): Promise<void> {
  const files = new MemoryFileSystem()
  // El root existe: montar `fs` no lo crea, y un root ausente falla cerrado.
  files.addDirectory("/ws")
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  if (setup.observation !== false) {
    // La política vive en el mismo árbol de la sesión y usa el bus acotado (D243).
    await ctx.use(fsObservationPolicy()).await()
  }
  if (setup.approval !== false) {
    const approval = setup.approval ?? {}
    await ctx.use(approvalComponent({ policy: approval.policy ?? (() => "allow") })).await()
  }
  if (setup.mode !== undefined) {
    await ctx.use(containmentProvider(setup.mode)).await()
  }
  const config = setup.sessionId === null ? undefined : {
    id: setup.sessionId ?? "test-session",
    createdAt: "2026-01-01T00:00:00.000Z",
  }
  await ctx.use(
    fsProvider({
      backend: localFileSystemBackend({ roots: ["/ws"], fileSystem: files }),
      ...(setup.writable === undefined ? {} : { writable: setup.writable }),
      ...(setup.maxBytes === undefined ? {} : { maxBytes: setup.maxBytes }),
    }),
    config,
  ).await()
  if (setup.tools === true) {
    await ctx.use(toolsProvider([])).await()
    await ctx.use(fsTools()).await()
    await ctx.use(fsWriteTools()).await()
  }
  try {
    await run(ctx, files)
  } finally {
    await ctx.fiber.dispose()
  }
}

async function assertFsError(
  action: () => Promise<unknown>,
  code: Codes,
): Promise<HarnessError> {
  const error = await assertRejects(action, HarnessError)
  assertEquals(error.code, code)
  return error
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

Deno.test("write_file crea un archivo nuevo y deja su versión observada", async () => {
  await withWriteFs({ writable: true, tools: true }, async (ctx, files) => {
    files.addDirectory("/ws")
    const result = await ctx.tools.execute("write_file", { path: "new.txt", content: "hola" })

    assertEquals((result as { target: unknown }).target, {
      targetKey: "/ws/new.txt",
      displayPath: "/ws/new.txt",
    })
    assertEquals((result as { operation: string }).operation, "create")
    assertEquals((result as { bytes: number }).bytes, 4)
    assertEquals(
      (result as { version: string }).version,
      await contentHash(encoder.encode("hola")),
    )
    assertEquals((result as { before: unknown }).before, null)
    assertEquals((result as { after: string }).after, "hola")
    assertEquals(files.content("/ws/new.txt"), "hola")
    // La escritura actualizó la observación: se puede leer el resultado con la capacidad.
    assertEquals(await ctx.fs.readTextFile("new.txt"), "hola")
    assertEquals(files.writes, ["/ws/new.txt"])
  })
})

Deno.test("escribir un archivo existente sin leerlo antes falla con conflict", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    // `stat` no observa el contenido: solo una lectura habilita la guarda.
    await ctx.fs.stat("notes.txt")
    const error = await assertFsError(
      () => ctx.fs.writeTextFile("notes.txt", "adiós"),
      Codes.CONFLICT,
    )
    assertEquals(error.message.includes("was not read in this session"), true)
    assertEquals(files.content("/ws/notes.txt"), "hola")
    assertEquals(files.writes, [])
  })
})

Deno.test("un cambio externo invalida la observación", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    files.addFile("/ws/notes.txt", "otra cosa")

    const error = await assertFsError(() => ctx.fs.writeTextFile("notes.txt", "x"), Codes.CONFLICT)
    assertEquals(error.message.includes("changed since it was read"), true)
    assertEquals(files.content("/ws/notes.txt"), "otra cosa")
  })
})

Deno.test("un cambio externo fuera del ancla se aplica y marca rebased (D260)", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    files.addFile("/ws/other.txt", "hola")
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")
    assertEquals(await ctx.fs.readTextFile("other.txt"), "hola")

    // El cambio externo no toca el ancla: la edición se aplica sobre la lectura de la llamada y lo
    // informa, en vez de exigir que el modelo relea.
    files.addFile("/ws/notes.txt", "hola\nnota externa")
    const result = await ctx.fs.editTextFile("notes.txt", { oldText: "hola", newText: "adiós" })
    assertEquals(result.rebased, true)
    assertEquals(result.replacements, 1)
    assertEquals(result.before, "hola\nnota externa")
    assertEquals(files.content("/ws/notes.txt"), "adiós\nnota externa")

    // Con el ancla duplicada por el cambio externo la edición sigue fallando: no hay fusión.
    files.addFile("/ws/other.txt", "hola hola")
    await assertFsError(
      () => ctx.fs.editTextFile("other.txt", { oldText: "hola", newText: "adiós" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(files.content("/ws/other.txt"), "hola hola")
  })
})

Deno.test("write_file sigue fallando cerrado con un cambio externo (D260)", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    files.addFile("/ws/notes.txt", "otra cosa")

    // La edición elige la base, pero el reemplazo completo sigue exigiendo la versión observada.
    await assertFsError(() => ctx.fs.writeTextFile("notes.txt", "x"), Codes.CONFLICT)
    assertEquals(files.content("/ws/notes.txt"), "otra cosa")
  })
})

Deno.test("una escritura correcta habilita la siguiente sin releer", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    assertEquals((await ctx.fs.writeTextFile("notes.txt", "uno")).operation, "update")
    assertEquals((await ctx.fs.writeTextFile("notes.txt", "dos")).bytes, 3)
    assertEquals(files.content("/ws/notes.txt"), "dos")
  })
})

Deno.test("un fallo no actualiza la observación y releer vuelve a habilitar", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    files.addFile("/ws/notes.txt", "cambió")
    await assertFsError(() => ctx.fs.writeTextFile("notes.txt", "x"), Codes.CONFLICT)

    // La observación sigue siendo la de «hola», no la del intento fallido.
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "cambió")
    assertEquals((await ctx.fs.writeTextFile("notes.txt", "vale")).bytes, 4)
    assertEquals(files.content("/ws/notes.txt"), "vale")
  })
})

Deno.test("edit_file reemplaza una aparición exacta", async () => {
  await withWriteFs({ writable: true, tools: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola mundo")
    await ctx.fs.readTextFile("notes.txt")
    const result = await ctx.tools.execute("edit_file", {
      path: "notes.txt",
      old_text: "mundo",
      new_text: "a todos",
    })

    assertEquals(files.content("/ws/notes.txt"), "hola a todos")
    assertEquals((result as { replacements: number }).replacements, 1)
    assertEquals((result as { operation: string }).operation, "update")
  })
})

Deno.test("edit_file exige una aparición única salvo replace_all", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "a a")
    await ctx.fs.readTextFile("notes.txt")
    const ambiguous = await assertFsError(
      () => ctx.fs.editTextFile("notes.txt", { oldText: "a", newText: "b" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(ambiguous.message.includes("appears 2 times"), true)
    assertEquals(files.content("/ws/notes.txt"), "a a")

    const result = await ctx.fs.editTextFile("notes.txt", {
      oldText: "a",
      newText: "b",
      replaceAll: true,
    })
    assertEquals(result.replacements, 2)
    assertEquals(files.content("/ws/notes.txt"), "b b")
  })
})

Deno.test("edit_file rechaza texto ausente, vacío y un reemplazo que no cambia nada", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")

    const missing = await assertFsError(
      () => ctx.fs.editTextFile("notes.txt", { oldText: "adiós", newText: "x" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(missing.message.includes("was not found"), true)
    const empty = await assertFsError(
      () => ctx.fs.editTextFile("notes.txt", { oldText: "", newText: "x" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(empty.message.includes("must not be empty"), true)
    const same = await assertFsError(
      () => ctx.fs.editTextFile("notes.txt", { oldText: "hola", newText: "hola" }),
      Codes.INVALID_INPUT,
    )
    assertEquals(same.message.includes("does not change"), true)
    assertEquals(files.writes, [])
  })
})

Deno.test("edit_file exige un archivo existente y observado", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await assertFsError(
      () => ctx.fs.editTextFile("notes.txt", { oldText: "hola", newText: "x" }),
      Codes.CONFLICT,
    )
    await assertFsError(
      () => ctx.fs.editTextFile("missing.txt", { oldText: "hola", newText: "x" }),
      Codes.NOT_FOUND,
    )
  })
})

Deno.test("maxBytes acota el contenido escrito y el resultante de una edición", async () => {
  await withWriteFs({ writable: true, maxBytes: 4 }, async (ctx, files) => {
    await assertFsError(() => ctx.fs.writeTextFile("big.txt", "12345"), Codes.TOO_LARGE)
    assertEquals((await ctx.fs.writeTextFile("fits.txt", "1234")).bytes, 4)

    files.addFile("/ws/edit.txt", "1234")
    await ctx.fs.readTextFile("edit.txt")
    await assertFsError(
      () => ctx.fs.editTextFile("edit.txt", { oldText: "1234", newText: "12345" }),
      Codes.TOO_LARGE,
    )
    assertEquals(files.content("/ws/edit.txt"), "1234")
  })
})

Deno.test("un destino que es un directorio se rechaza y un padre ausente es not_found", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addDirectory("/ws/sub")
    await assertFsError(() => ctx.fs.writeTextFile("sub", "x"), Codes.INVALID_INPUT)
    await assertFsError(() => ctx.fs.writeTextFile("missing/new.txt", "x"), Codes.NOT_FOUND)
  })
})

Deno.test("un symlink final que apunta fuera se rechaza al escribir", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/outside/secret.txt", "secreto").addSymlink(
      "/ws/link.txt",
      "/outside/secret.txt",
    )
    await assertFsError(() => ctx.fs.writeTextFile("link.txt", "x"), Codes.OUTSIDE_ROOTS)
    assertEquals(files.content("/outside/secret.txt"), "secreto")
  })
})

Deno.test("read-only deniega la escritura sin publicar una solicitud", async () => {
  let policyCalls = 0
  await withWriteFs({
    writable: true,
    mode: "read-only",
    approval: {
      policy: () => {
        policyCalls++
        return "allow"
      },
    },
  }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    const error = await assertFsError(
      () => ctx.fs.writeTextFile("notes.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("read-only"), true)
    assertEquals(policyCalls, 0)
    assertEquals(ctx.approval.pending().length, 0)
    assertEquals(files.writes, [])
  })
})

Deno.test("sin approval montado la escritura falla cerrada", async () => {
  await withWriteFs({ writable: true, approval: false }, async (ctx) => {
    const error = await assertFsError(
      () => ctx.fs.writeTextFile("new.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("does not mount the approval capability"), true)
  })
})

Deno.test("una política deny deniega y no toca el puerto ni la auditoría", async () => {
  await withWriteFs({ writable: true, approval: { policy: () => "deny" } }, async (ctx, files) => {
    const operations: OperationMetadata[] = []
    ctx.events.on("capability.operation", (metadata) => {
      operations.push(metadata)
    })
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    operations.length = 0

    const error = await assertFsError(
      () => ctx.fs.writeTextFile("notes.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("denied"), true)
    assertEquals(files.writes, [])
    // Una llamada denegada no registra una operación que no ocurrió.
    assertEquals(operations, [])
  })
})

Deno.test("una escritura autorizada audita la operación irreversible antes de escribir", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    const operations: OperationMetadata[] = []
    ctx.events.on("capability.operation", (metadata) => {
      operations.push(metadata)
    })
    await ctx.fs.writeTextFile("new.txt", "hola")

    assertEquals(operations, [{
      service: "fs",
      operation: "writeTextFile",
      reversibility: "irreversible",
    }])
    assertEquals(files.writes, ["/ws/new.txt"])
  })
})

Deno.test("la solicitud de escritura lleva el delta, la tool y la huella del input", async () => {
  await withWriteFs({ writable: true, approval: { policy: () => "ask" } }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    const writing = ctx.fs.writeTextFile("notes.txt", "adiós")
    // Si la solicitud no aparece, el plazo de la aprobación la resolverá: se evita un rechazo
    // huérfano anclando el manejador.
    writing.catch(() => {})
    const request = await pendingApproval(ctx)

    assertEquals(request.kind, "fs.write")
    assertEquals(request.tool, "write_file")
    assertEquals(request.summary, "Replace /ws/notes.txt (4 → 6 bytes)")
    assertEquals(request.details, {
      path: "/ws/notes.txt",
      operation: "update",
      bytes: 6,
      previousBytes: 4,
    })
    assertEquals(typeof request.inputDigest, "string")

    assertEquals(ctx.approval.resolve(request.id, { outcome: "allowed" }), true)
    assertEquals((await writing).bytes, 6)
    assertEquals(files.content("/ws/notes.txt"), "adiós")
  })
})

Deno.test("un cambio durante la aprobación falla con conflict y no pisa el archivo", async () => {
  let mutate: (() => void) | undefined
  await withWriteFs({
    writable: true,
    approval: {
      policy: () => {
        mutate?.()
        return "ask"
      },
    },
  }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    mutate = () => files.addFile("/ws/notes.txt", "cambió")

    const writing = ctx.fs.writeTextFile("notes.txt", "adiós")
    writing.catch(() => {})
    const request = await pendingApproval(ctx)
    assertEquals(ctx.approval.resolve(request.id, { outcome: "allowed" }), true)

    const error = await assertFsError(() => writing, Codes.CONFLICT)
    assertEquals(error.message.includes("changed since it was read"), true)
    assertEquals(files.content("/ws/notes.txt"), "cambió")
  })
})

Deno.test("fsWriteTools sin writable falla al montarse", async () => {
  await withWriteFs({}, async (ctx) => {
    await ctx.use(toolsProvider([])).await()
    // Un error de activación no rechaza `await`: queda en el estado y en `errors` de la fiber. Una
    // activación fallida deja la fiber `PENDING` sin dependencias sin resolver.
    const fiber = ctx.use(fsWriteTools())
    await fiber.await()
    assertEquals(fiber.state, FiberState.PENDING)
    assertEquals(fiber.unresolved, [])
    assert(
      fiber.errors.some((error) => String(error).includes("requires an fs provider with writable")),
    )
  })
})

Deno.test("un provider writable sin puerto de escritura falla al construirse", () => {
  const readOnly: LocalFileSystemPort = {
    pathStyle: "posix",
    realPath: (path) => Promise.resolve(path),
    stat: () => Promise.resolve({ size: 0, isFile: false, isDirectory: true }),
    readFile: () => Promise.resolve(new Uint8Array()),
    readDir: () => Promise.resolve([]),
  }
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem: readOnly })
  assertThrows(
    () => fsProvider({ backend, writable: true }),
    TypeError,
    "writable backend",
  )
})

Deno.test("las tools de escritura validan su input", async () => {
  await withWriteFs({ writable: true, tools: true }, async (ctx) => {
    await assertRejects(
      () => ctx.tools.execute("write_file", { path: "a.txt" }),
      TypeError,
      "write_file requires a content string",
    )
    await assertRejects(
      () =>
        ctx.tools.execute("edit_file", {
          path: "a.txt",
          old_text: "a",
          new_text: "b",
          replace_all: "sí",
        }),
      TypeError,
      "replace_all to be a boolean",
    )
  })
})

Deno.test("fsWriteTools retira sus tools al descargar el componente", async () => {
  await withWriteFs({ writable: true }, async (ctx) => {
    await ctx.use(toolsProvider([])).await()
    await ctx.use(fsTools()).await()
    const writes = ctx.use(fsWriteTools())
    await writes.await()
    assertEquals(ctx.tools.list().map((tool) => tool.name).sort(), [
      "edit_file",
      "list_dir",
      "read_file",
      "remove_path",
      "write_file",
    ])
    const created = await ctx.tools.execute("write_file", { path: "a.txt", content: "x" })
    assertEquals((created as { bytes: number }).bytes, 1)

    await writes.dispose()
    assertEquals(ctx.tools.list().map((tool) => tool.name).sort(), ["list_dir", "read_file"])
  })
})

Deno.test("el backend local serializa dos escrituras con la misma versión", async () => {
  const files = new MemoryFileSystem().addFile("/ws/notes.txt", "hola")
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem: files })
  const limits = { maxBytes: 1024 * 1024, maxEntries: 1000 }
  const target = await backend.resolve("notes.txt")
  const current = await backend.readText(target, limits)
  const intent = { kind: "replaceIfVersion" as const, version: current.version }

  const results = await Promise.allSettled([
    backend.writeText!(target, "uno", intent, limits),
    backend.writeText!(target, "dos", intent, limits),
  ])

  assertEquals(results.filter((result) => result.status === "fulfilled").length, 1)
  const rejected = results.find((result) => result.status === "rejected") as
    | PromiseRejectedResult
    | undefined
  assertEquals((rejected?.reason as HarnessError).code, Codes.CONFLICT)
  assert(files.content("/ws/notes.txt") === "uno" || files.content("/ws/notes.txt") === "dos")
})

Deno.test("el backend local entrega el tope a la lectura acotada (D242)", async () => {
  await withWriteFs({ writable: true, maxBytes: 4 }, async (ctx, files) => {
    files.addFile("/ws/big.txt", "12345678")
    const error = await assertFsError(() => ctx.fs.readTextFile("big.txt"), Codes.TOO_LARGE)
    // El tope viaja al puerto: el backend no materializa el archivo para medirlo después.
    assertEquals(files.reads, [{ path: "/ws/big.txt", maxBytes: 4 }])
    assertEquals(error.message.includes("File exceeds 4 bytes"), true)
  })
})

Deno.test("dos creaciones concurrentes del mismo archivo dejan un solo creador", async () => {
  const files = new MemoryFileSystem().addDirectory("/ws")
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem: files })
  const limits = { maxBytes: 1024 * 1024, maxEntries: 1000 }
  const target = await backend.resolve("new.txt")

  const results = await Promise.allSettled([
    backend.writeText!(target, "uno", { kind: "createIfAbsent" }, limits),
    backend.writeText!(target, "dos", { kind: "createIfAbsent" }, limits),
  ])

  assertEquals(results.filter((result) => result.status === "fulfilled").length, 1)
  const rejected = results.find((result) => result.status === "rejected") as
    | PromiseRejectedResult
    | undefined
  assertEquals((rejected?.reason as HarnessError).code, Codes.CONFLICT)
  assertEquals(files.content("/ws/new.txt"), "uno")
})

Deno.test("el backend local devuelve before/after en LF y conserva el original", async () => {
  const files = new MemoryFileSystem().addFile("/ws/crlf.txt", "a\r\nb\r\n")
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem: files })
  const limits = { maxBytes: 1024 * 1024, maxEntries: 1000 }
  const target = await backend.resolve("crlf.txt")
  const current = await backend.readText(target, limits)

  const result = await backend.writeText!(
    target,
    "x\r\ny",
    { kind: "replaceIfVersion", version: current.version },
    limits,
  )

  assertEquals(result.before, "a\nb\n")
  assertEquals(result.after, "x\ny")
  // El diff se normaliza, pero la escritura conserva los finales de línea del contenido nuevo.
  assertEquals(files.content("/ws/crlf.txt"), "x\r\ny")
})

Deno.test("applyExactEdit trata el reemplazo como literal", () => {
  assertEquals(countOccurrences("aaaa", "aa"), 2)
  assertEquals(countOccurrences("abc", ""), 0)
  // Un `$&` en el texto nuevo no es un patrón de reemplazo.
  assertEquals(
    applyExactEdit("hola mundo", { oldText: "mundo", newText: "$& y $1" }),
    { content: "hola $& y $1", replacements: 1 },
  )
})

Deno.test("la autorización se lee por operación, no al montar fs", async () => {
  await withWriteFs({ writable: true, approval: false }, async (ctx) => {
    // `approval` se monta después de `fs`: la escritura siguiente debe verla igual.
    await ctx.use(approvalComponent({ policy: () => "allow" })).await()
    assertEquals((await ctx.fs.writeTextFile("late.txt", "hola")).bytes, 4)
  })
})

// --- observación como plugin (D243) ------------------------------------------

/** Componente de test que registra un observador del bus de hooks de la sesión. */
function hookObserverComponent(observe: (ctx: Context) => () => void): Component {
  return {
    inject: ["events"],
    provide: [],
    apply: async function* (ctx) {
      yield observe(ctx)
    },
  }
}

Deno.test("sin política de observación la escritura falla cerrada (D243)", async () => {
  await withWriteFs({ writable: true, observation: false }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    // La lectura funciona: la política solo es requisito de la mutación.
    assertEquals(await ctx.fs.readTextFile("notes.txt"), "hola")

    const error = await assertFsError(
      () => ctx.fs.writeTextFile("new.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("no fs observation policy is mounted"), true)
    assertEquals(files.writes, [])
  })
})

Deno.test("sin sesión la escritura falla cerrada (D243)", async () => {
  await withWriteFs({ writable: true, sessionId: null }, async (ctx, files) => {
    const error = await assertFsError(
      () => ctx.fs.writeTextFile("new.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("not mounted in a session"), true)
    assertEquals(files.writes, [])
  })
})

Deno.test("una política alternativa puede vetar una escritura sin tocar la capacidad", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    await ctx.use(
      hookObserverComponent((inner) => inner.events.on("fs/write-intent", () => veto("blocked"))),
    ).await()

    const error = await assertFsError(
      () => ctx.fs.writeTextFile("new.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("blocked"), true)
    assertEquals(files.writes, [])
  })
})

Deno.test("una política puede rechazar la intención con permission_denied", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    await ctx.use(
      hookObserverComponent((inner) =>
        inner.events.on("fs/write-intent", (request: FsWriteIntentRequest) => ({
          ...request,
          decision: {
            outcome: "refuse" as const,
            code: "permission_denied" as const,
            reason: "path is protected",
          },
        }))
      ),
    ).await()

    const error = await assertFsError(
      () => ctx.fs.writeTextFile("new.txt", "x"),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("path is protected"), true)
    assertEquals(files.writes, [])
  })
})

Deno.test("un veto del waterfall de edición no toca el archivo", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    await ctx.use(
      hookObserverComponent((inner) =>
        inner.events.on("fs/edit-intent", (_request: FsEditIntentRequest) => veto("no edits"))
      ),
    ).await()

    const error = await assertFsError(
      () => ctx.fs.editTextFile("notes.txt", { oldText: "hola", newText: "adiós" }),
      Codes.PERMISSION_DENIED,
    )
    assertEquals(error.message.includes("no edits"), true)
    assertEquals(files.content("/ws/notes.txt"), "hola")
  })
})

Deno.test("la ausencia observada bloquea un archivo que apareció después", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    await assertFsError(() => ctx.fs.readTextFile("new.txt"), Codes.NOT_FOUND)
    // El archivo aparece después de que la sesión lo observara ausente.
    files.addFile("/ws/new.txt", "otro")
    const error = await assertFsError(
      () => ctx.fs.writeTextFile("new.txt", "x"),
      Codes.CONFLICT,
    )
    assertEquals(error.message.includes("appeared after it was observed absent"), true)
    assertEquals(files.content("/ws/new.txt"), "otro")
  })
})

Deno.test("un archivo que desapareció tras la lectura no se recrea sin releer", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    files.files.delete("/ws/notes.txt")

    const error = await assertFsError(
      () => ctx.fs.writeTextFile("notes.txt", "x"),
      Codes.CONFLICT,
    )
    assertEquals(error.message.includes("disappeared after it was read"), true)
    assertEquals(files.files.has("/ws/notes.txt"), false)
  })
})

Deno.test("las observaciones no cruzan de una sesión a otra (D243)", async () => {
  const files = new MemoryFileSystem().addFile("/ws/notes.txt", "hola")
  const backend = localFileSystemBackend({ roots: ["/ws"], fileSystem: files })
  const open = async (id: string): Promise<Context> => {
    const ctx = Context.create()
    await ctx.use(eventsComponent()).await()
    await ctx.use(fsObservationPolicy()).await()
    await ctx.use(fsProvider({ backend, writable: true }), {
      id,
      createdAt: "2026-01-01T00:00:00.000Z",
    }).await()
    return ctx
  }
  const first = await open("screen-a")
  const second = await open("screen-b")
  try {
    assertEquals(await first.fs.readTextFile("notes.txt"), "hola")
    // La segunda sesión no leyó: su política no tiene la observación de la primera.
    const error = await assertFsError(
      () => second.fs.writeTextFile("notes.txt", "x"),
      Codes.CONFLICT,
    )
    assertEquals(error.message.includes("was not read in this session"), true)
    assertEquals(files.content("/ws/notes.txt"), "hola")
  } finally {
    await first.fiber.dispose()
    await second.fiber.dispose()
  }
})

Deno.test("fs/observed anota la versión de la lectura, la ausencia y la mutación", async () => {
  await withWriteFs({ writable: true }, async (ctx, files) => {
    const seen: FsObserved[] = []
    await ctx.use(
      hookObserverComponent((inner) =>
        inner.events.on("fs/observed", (event) => {
          seen.push(event)
        })
      ),
    ).await()

    files.addFile("/ws/notes.txt", "hola")
    await ctx.fs.readTextFile("notes.txt")
    await assertFsError(() => ctx.fs.readTextFile("missing.txt"), Codes.NOT_FOUND)
    const written = await ctx.fs.writeTextFile("notes.txt", "adiós")

    assertEquals(seen.length, 3)
    assertEquals(seen[0]?.sessionId, "test-session")
    assertEquals(seen[0]?.target.targetKey, "/ws/notes.txt")
    assertEquals(seen[0]?.observation.kind, "present")
    assertEquals(seen[1]?.target.targetKey, "/ws/missing.txt")
    assertEquals(seen[1]?.observation, { kind: "absent" })
    assertEquals(seen[2]?.observation, { kind: "present", version: written.version })
  })
})
