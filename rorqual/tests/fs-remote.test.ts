/**
 * Portabilidad de `fs` sobre un backend sin filesystem local (D254).
 *
 * El backend falso imita un almacenamiento de objetos tipo R2: claves planas, versión opaca, sin
 * `realPath`, sin directorios, sin symlinks y sin `rename`. La composición lo recibe por
 * `fsBackend`, sin `fileSystem`, y debe montar solo las familias que sus features permiten: la
 * prueba fija que no hay una tool registrada que falle por método ausente (D252) y que la guarda por
 * versión funciona sin que el servicio interprete el token.
 */
import { assert, assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  asFsVersion,
  capabilitiesComposition,
  eventsComponent,
  type FsBackend,
  type FsEditRequest,
  type FsEditResult,
  type FsInfo,
  type FsLimits,
  type FsMutationResult,
  type FsService,
  type FsTarget,
  type FsVersion,
  type FsWriteIntent,
  type FsWriteResult,
  HarnessError,
  HarnessErrorCode as Codes,
  llmProvider,
  type ManagedSession,
  modelsProvider,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import { MemorySessionFileSystem, TEST_MODEL } from "./support/harness.ts"

const UTF8 = new TextDecoder("utf-8", { fatal: true })
const ENCODER = new TextEncoder()

interface RemoteObject {
  readonly bytes: Uint8Array
  readonly version: FsVersion
}

/**
 * Backend remoto falso: un mapa de claves a bytes, con versión opaca.
 *
 * Declara `write` y `bytes`, y nada más: no implementa `resolveDirectory`, `makeDir`, `remove`,
 * `move` ni `symlink`, que es justo lo que un almacenamiento de objetos no puede ofrecer.
 */
class RemoteBackend implements FsBackend {
  readonly writable = true
  readonly features = {
    write: true,
    bytes: true,
    dirs: false,
    move: false,
    links: false,
  } as const
  readonly objects = new Map<string, RemoteObject>()
  #sequence = 0

  /** Crea un objeto como si lo hubiera publicado otro escritor. */
  seed(path: string, content: string): this {
    this.objects.set(path, { bytes: ENCODER.encode(content), version: this.#version() })
    return this
  }

  /** Simula un cambio externo del objeto: la versión avanza sin pasar por el servicio. */
  touch(path: string, content: string): this {
    return this.seed(path, content)
  }

  resolve(path: string): Promise<FsTarget> {
    const key = path.startsWith("/") ? path : `/ws/${path}`
    return Promise.resolve({ targetKey: key, displayPath: key })
  }

  stat(target: FsTarget): Promise<FsInfo | undefined> {
    const object = this.objects.get(target.targetKey)
    return Promise.resolve(
      object === undefined ? undefined : { kind: "file", size: object.bytes.length },
    )
  }

  list(target: FsTarget, limits: FsLimits): Promise<readonly FsTarget[]> {
    const prefix = `${target.targetKey === "/" ? "" : target.targetKey}/`
    const names = new Set<string>()
    for (const key of this.objects.keys()) {
      if (!key.startsWith(prefix)) continue
      const rest = key.slice(prefix.length)
      if (rest.length === 0) continue
      names.add(rest.split("/")[0]!)
    }
    if (names.size > limits.maxEntries) {
      throw new HarnessError(Codes.TOO_LARGE, `Too many entries: ${target.displayPath}`)
    }
    return Promise.resolve(
      [...names].sort().map((name) => ({
        targetKey: `${prefix}${name}`,
        displayPath: `${target.displayPath === "/" ? "" : target.displayPath}/${name}`,
      })),
    )
  }

  readText(
    target: FsTarget,
    limits: FsLimits,
  ): Promise<{ readonly text: string; readonly version: FsVersion }> {
    const object = this.#object(target)
    if (object.bytes.length > limits.maxBytes) {
      throw new HarnessError(Codes.TOO_LARGE, `Too large: ${target.displayPath}`)
    }
    let text: string
    try {
      text = UTF8.decode(object.bytes)
    } catch (cause) {
      throw new HarnessError(Codes.INVALID_INPUT, `Not UTF-8: ${target.displayPath}`, { cause })
    }
    return Promise.resolve({ text, version: object.version })
  }

  readBytes(
    target: FsTarget,
    limits: FsLimits,
  ): Promise<{ readonly bytes: Uint8Array; readonly version: FsVersion }> {
    const object = this.#object(target)
    if (object.bytes.length > limits.maxBytes) {
      throw new HarnessError(Codes.TOO_LARGE, `Too large: ${target.displayPath}`)
    }
    return Promise.resolve({ bytes: object.bytes, version: object.version })
  }

  writeText(
    target: FsTarget,
    content: string,
    intent: FsWriteIntent,
    limits: FsLimits,
  ): Promise<FsWriteResult> {
    const bytes = ENCODER.encode(content)
    if (bytes.length > limits.maxBytes) {
      throw new HarnessError(Codes.TOO_LARGE, `Too large: ${target.displayPath}`)
    }
    const previous = this.objects.get(target.targetKey)
    this.#guard(target, previous, intent)
    const version = this.#version()
    this.objects.set(target.targetKey, { bytes, version })
    return Promise.resolve({
      target,
      // La creación y el reemplazo se distinguen por la intención, no por el almacén.
      operation: intent.kind === "createIfAbsent" ? "create" : "update",
      bytes: bytes.length,
      version,
    })
  }

  editText(
    target: FsTarget,
    edit: FsEditRequest,
    intent: FsWriteIntent,
    limits: FsLimits,
  ): Promise<FsEditResult> {
    const previous = this.#object(target)
    this.#guard(target, previous, intent)
    const current = UTF8.decode(previous.bytes)
    const count = current.split(edit.oldText).length - 1
    if (count === 0) throw new HarnessError(Codes.INVALID_INPUT, "not found")
    const content = edit.replaceAll === true
      ? current.split(edit.oldText).join(edit.newText)
      : `${current.slice(0, current.indexOf(edit.oldText))}${edit.newText}${
        current.slice(current.indexOf(edit.oldText) + edit.oldText.length)
      }`
    const bytes = ENCODER.encode(content)
    if (bytes.length > limits.maxBytes) {
      throw new HarnessError(Codes.TOO_LARGE, `Too large: ${target.displayPath}`)
    }
    const version = this.#version()
    this.objects.set(target.targetKey, { bytes, version })
    return Promise.resolve({
      target,
      operation: "update",
      bytes: bytes.length,
      version,
      replacements: edit.replaceAll === true ? count : 1,
    })
  }

  writeBytes(
    target: FsTarget,
    bytes: Uint8Array,
    intent: FsWriteIntent,
    limits: FsLimits,
  ): Promise<FsMutationResult> {
    if (bytes.length > limits.maxBytes) {
      throw new HarnessError(Codes.TOO_LARGE, `Too large: ${target.displayPath}`)
    }
    const previous = this.objects.get(target.targetKey)
    this.#guard(target, previous, intent)
    const version = this.#version()
    this.objects.set(target.targetKey, { bytes, version })
    return Promise.resolve({ target, operation: "write-bytes", bytes: bytes.length, version })
  }

  remove(target: FsTarget): Promise<FsMutationResult> {
    if (!this.objects.delete(target.targetKey)) {
      throw new HarnessError(Codes.NOT_FOUND, `Not found: ${target.displayPath}`)
    }
    return Promise.resolve({ target, operation: "delete" })
  }

  #object(target: FsTarget): RemoteObject {
    const object = this.objects.get(target.targetKey)
    if (object === undefined) {
      throw new HarnessError(Codes.NOT_FOUND, `Not found: ${target.displayPath}`)
    }
    return object
  }

  /** La guarda de versión del mundo remoto: `If-Match`/ETag, sin interpretar el token. */
  #guard(target: FsTarget, previous: RemoteObject | undefined, intent: FsWriteIntent): void {
    if (intent.kind === "createIfAbsent") {
      if (previous !== undefined) {
        throw new HarnessError(Codes.CONFLICT, `Already exists: ${target.displayPath}`)
      }
      return
    }
    if (previous === undefined) {
      throw new HarnessError(Codes.CONFLICT, `No longer exists: ${target.displayPath}`)
    }
    if (previous.version !== intent.version) {
      throw new HarnessError(Codes.CONFLICT, `Changed since it was read: ${target.displayPath}`)
    }
  }

  #version(): FsVersion {
    this.#sequence += 1
    return asFsVersion(`etag-${this.#sequence}`)
  }
}

interface Opened {
  readonly ctx: Context
  readonly session: ManagedSession
  readonly backend: RemoteBackend
  readonly entry: ReturnType<typeof capabilitiesComposition>
}

/** Monta la composición con el backend remoto y crea una sesión. */
async function openRemote(): Promise<Opened> {
  const backend = new RemoteBackend()
  const entry = capabilitiesComposition({
    workspace: "/ws",
    fsBackend: backend,
    instructions: false,
    skills: false,
  })
  const settings = entry.options?.({
    approval: {
      policy: { "fs.write": "allow", "fs.delete": "allow", "fs.patch": "allow" },
    },
  }) ?? {}
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  const llm = { complete: () => Promise.resolve({ content: "ok" }) }
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(modelsProvider(staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })))
    .await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(sessionStoreComponent({
    directory: "/sessions",
    model: TEST_MODEL,
    workspace: "/ws",
    fileSystem: new MemorySessionFileSystem(),
    composition: entry.build(settings).map((node) => node.component),
  })).await()
  const session = await ctx.sessionStore.create()
  return { ctx, session, backend, entry }
}

function tools(session: ManagedSession): readonly string[] {
  return session.tools.list().map((tool) => tool.name).sort()
}

function fsOf(session: ManagedSession): FsService {
  const service = session.service("fs")
  assert(service !== undefined, "the session must mount fs")
  return service
}

Deno.test("un backend remoto monta solo las familias que declara (D254)", async () => {
  const { ctx, session, entry } = await openRemote()
  try {
    assertEquals(entry.kinds, ["fs.write", "fs.delete", "fs.patch"])
    const names = tools(session)
    for (
      const name of [
        "read_file",
        "list_dir",
        "write_file",
        "edit_file",
        "remove_path",
        "apply_patch",
        "read_binary_file",
        "write_binary_file",
      ]
    ) {
      assert(names.includes(name), `${name} should be mounted`)
    }
    for (const name of ["make_dir", "move_path", "create_symlink"]) {
      assertEquals(names.includes(name), false, `${name} must not be mounted`)
    }
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("la guarda por versión opaca funciona sobre el backend remoto (D254)", async () => {
  const { ctx, session, backend } = await openRemote()
  try {
    backend.seed("/ws/a.txt", "hola")
    assertEquals(await session.tools.execute("read_file", { path: "a.txt" }), "hola")
    const written = await session.tools.execute("write_file", {
      path: "a.txt",
      content: "adiós",
    }) as FsWriteResult
    assertEquals(written.bytes, 6)
    assertEquals(backend.objects.get("/ws/a.txt")?.version, written.version)

    // Sin lectura previa de un archivo que ya existe, la política cierra la escritura.
    backend.seed("/ws/b.txt", "otro")
    const error = await (async () => {
      try {
        await session.tools.execute("write_file", { path: "b.txt", content: "x" })
        return undefined
      } catch (thrown) {
        return thrown as HarnessError
      }
    })()
    assertEquals(error?.code, Codes.CONFLICT)

    // El modelo lee y, entre la lectura y la escritura, otro escritor cambia el objeto: la versión
    // del backend ya no coincide y la guarda falla.
    assertEquals(await session.tools.execute("read_file", { path: "b.txt" }), "otro")
    backend.touch("/ws/b.txt", "de otro escritor")
    const changed = await (async () => {
      try {
        await session.tools.execute("write_file", { path: "b.txt", content: "x" })
        return undefined
      } catch (thrown) {
        return thrown as HarnessError
      }
    })()
    assertEquals(changed?.code, Codes.CONFLICT)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("bytes y patch funcionan sin directorios ni rename (D254)", async () => {
  const { ctx, session, backend } = await openRemote()
  try {
    // Bytes: ida y vuelta por el esquema base64 de la tool.
    await session.tools.execute("write_binary_file", { path: "bin.dat", base64: "AAEC" })
    const read = await session.tools.execute("read_binary_file", { path: "bin.dat" }) as {
      readonly base64: string
    }
    assertEquals(read.base64, "AAEC")

    // Patch: Add y Update sobre claves planas; Move falla en la pre-validación porque falta la
    // feature.
    const added = await session.tools.execute("apply_patch", {
      patch: `*** Begin Patch
*** Add File: new.txt
+uno
*** End Patch`,
    })
    assertEquals((added as { files: unknown[] }).files.length, 1)
    assertEquals(backend.objects.get("/ws/new.txt") !== undefined, true)

    const moveError = await (async () => {
      try {
        await session.tools.execute("read_file", { path: "new.txt" })
        await session.tools.execute("apply_patch", {
          patch: `*** Begin Patch
*** Update File: new.txt
*** Move to: moved.txt
@@
-uno
+dos
*** End Patch`,
        })
        return undefined
      } catch (thrown) {
        return thrown as HarnessError
      }
    })()
    assertEquals(moveError?.code, Codes.INVALID_INPUT)
    assertEquals(moveError?.message.includes("move feature"), true)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("el servicio de fs del backend remoto no expone las mutaciones ausentes (D254)", async () => {
  const { ctx, session } = await openRemote()
  try {
    const fs = fsOf(session)
    assertEquals(fs.features, {
      write: true,
      bytes: true,
      dirs: false,
      move: false,
      links: false,
    })
    for (
      const action of [
        () => fs.makeDirectory("dir"),
        () => fs.movePath("a.txt", "b.txt"),
        () => fs.createSymlink("a.txt", "link.txt"),
      ]
    ) {
      const error = await (async () => {
        try {
          await action()
          return undefined
        } catch (thrown) {
          return thrown as HarnessError
        }
      })()
      assertEquals(error?.code, Codes.PERMISSION_DENIED)
    }
  } finally {
    await ctx.fiber.dispose()
  }
})
