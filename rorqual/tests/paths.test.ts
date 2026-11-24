/**
 * La política de rutas es la costura que la Fase 2 de portabilidad hizo explícita.
 *
 * Las reglas del host —separador, detección de ruta absoluta, contención por segmento y
 * normalización de `.`/`..`— llegan por `PathPort.pathStyle`, así que el mismo código resuelve
 * POSIX y Windows sin leer una global del proceso. Estas pruebas fijan esa frontera: un `pathStyle`
 * desconocido falla cerrado en vez de caer en POSIX, y las reglas de Windows solo se aplican cuando
 * la plataforma las declara.
 */
import { assertEquals, assertRejects, assertThrows } from "@std/assert"
import {
  childPath,
  createRootResolver,
  type PathPort,
  type PathStyle,
} from "../src/capabilities/paths.ts"
import { HarnessError, HarnessErrorCode } from "../mod.ts"

/** Puerto canónico: todo es un directorio y la ruta se devuelve en la forma del host. */
class IdentityPathPort implements PathPort {
  readonly pathStyle: PathStyle

  constructor(pathStyle: PathStyle) {
    this.pathStyle = pathStyle
  }

  realPath(path: string): Promise<string> {
    // Un filesystem POSIX deja la barra invertida como parte del nombre; uno de Windows normaliza
    // las dos formas al separador del host.
    return Promise.resolve(this.pathStyle === "win32" ? path.replace(/[\\/]+/g, "\\") : path)
  }

  stat(): Promise<{ readonly isDirectory: boolean }> {
    return Promise.resolve({ isDirectory: true })
  }
}

Deno.test("childPath usa el separador de la plataforma", () => {
  assertEquals(childPath("/ws", "a.txt", "posix"), "/ws/a.txt")
  assertEquals(childPath("/ws/", "a.txt", "posix"), "/ws/a.txt")
  assertEquals(childPath("C:\\ws", "a.txt", "win32"), "C:\\ws\\a.txt")
  assertEquals(childPath("C:\\ws\\", "a.txt", "win32"), "C:\\ws\\a.txt")
})

Deno.test("posix trata C:/x y \\x como nombres relativos legales (F9)", async () => {
  const { locate } = createRootResolver(["/ws"], new IdentityPathPort("posix"))
  assertEquals(await locate("C:/notes.txt"), "/ws/C:/notes.txt")
  assertEquals(await locate("\\notes.txt"), "/ws/\\notes.txt")
})

Deno.test("win32 reconoce rutas absolutas y contenido sin distinguir mayúsculas", async () => {
  const { locate } = createRootResolver(["C:\\ws"], new IdentityPathPort("win32"))
  // La ruta canónica del puerto usa el separador del host; la contención no distingue mayúsculas.
  assertEquals(await locate("c:/WS/a.txt"), "c:\\WS\\a.txt")
  const outside = await assertRejects(() => locate("D:\\otro\\a.txt"), HarnessError)
  assertEquals((outside as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
})

Deno.test("un .. que sale del punto de partida se rechaza en las dos plataformas", async () => {
  for (const style of ["posix", "win32"] as const) {
    const root = style === "posix" ? "/ws" : "C:\\ws"
    const escape = style === "posix" ? "../etc" : "..\\etc"
    const { locate } = createRootResolver([root], new IdentityPathPort(style))
    const error = await assertRejects(() => locate(escape), HarnessError)
    assertEquals((error as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
  }
})

Deno.test("un pathStyle desconocido falla cerrado en vez de caer en posix", () => {
  assertThrows(
    () => createRootResolver(["/ws"], new IdentityPathPort("plan9" as never)),
    TypeError,
    "unknown path style",
  )
})

/**
 * Puerto con un árbol real: `realPath` falla con `NotFound` para una ruta ausente, que es lo que
 * distingue la resolución de un destino de la de una lectura.
 */
class TreePathPort implements PathPort {
  readonly pathStyle: PathStyle
  readonly #files = new Set<string>()
  readonly #directories = new Set<string>()
  readonly #links = new Map<string, string>()

  constructor(pathStyle: PathStyle) {
    this.pathStyle = pathStyle
    const root = pathStyle === "posix" ? "/" : "C:\\"
    this.#directories.add(root)
  }

  addDirectory(path: string): this {
    this.#directories.add(path)
    return this
  }

  addFile(path: string): this {
    this.#files.add(path)
    return this
  }

  addSymlink(path: string, target: string): this {
    this.#links.set(path, target)
    return this
  }

  realPath(path: string): Promise<string> {
    const link = this.#links.get(this.#canonical(path))
    if (link !== undefined) return Promise.resolve(link)
    const found = this.#findPath(this.#files, path) ?? this.#findPath(this.#directories, path)
    if (found === undefined) throw new Deno.errors.NotFound(this.#canonical(path))
    return Promise.resolve(found)
  }

  stat(path: string): Promise<{ readonly isDirectory: boolean }> {
    return Promise.resolve({
      isDirectory: this.#findPath(this.#directories, path) !== undefined,
    })
  }

  /** Forma canónica del host; en Windows normaliza los dos separadores. */
  #canonical(path: string): string {
    return this.pathStyle === "win32" ? path.replace(/[\\/]+/g, "\\") : path
  }

  /** Busca una entrada sin distinguir mayúsculas en Windows y devuelve la forma guardada. */
  #findPath(entries: ReadonlySet<string>, path: string): string | undefined {
    const canonical = this.#canonical(path)
    if (this.pathStyle !== "win32") return entries.has(canonical) ? canonical : undefined
    for (const entry of entries) {
      if (entry.toLowerCase() === canonical.toLowerCase()) return entry
    }
    return undefined
  }
}

Deno.test("locateTarget resuelve un destino existente como locate", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws").addFile("/ws/a.txt")
  const { locateTarget } = createRootResolver(["/ws"], port)
  assertEquals(await locateTarget("a.txt"), { path: "/ws/a.txt", exists: true })
})

Deno.test("locateTarget compone un destino nuevo sobre el padre canónico", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws").addDirectory("/ws/sub")
  const { locateTarget } = createRootResolver(["/ws"], port)
  assertEquals(await locateTarget("new.txt"), { path: "/ws/new.txt", exists: false })
  assertEquals(await locateTarget("sub/new.txt"), { path: "/ws/sub/new.txt", exists: false })
  assertEquals(await locateTarget("/ws/new.txt"), { path: "/ws/new.txt", exists: false })
})

Deno.test("locateTarget rechaza un padre ausente o que no es un directorio", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws").addFile("/ws/file.txt")
  const { locateTarget } = createRootResolver(["/ws"], port)
  const missing = await assertRejects(() => locateTarget("missing/new.txt"), HarnessError)
  assertEquals((missing as HarnessError).code, HarnessErrorCode.NOT_FOUND)
  const notDirectory = await assertRejects(() => locateTarget("file.txt/new.txt"), HarnessError)
  assertEquals((notDirectory as HarnessError).code, HarnessErrorCode.NOT_FOUND)
})

Deno.test("locateTarget rechaza escapes léxicos y absolutos", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws").addDirectory("/etc")
  const { locateTarget } = createRootResolver(["/ws"], port)
  for (const escape of ["../etc/x", "/etc/x"]) {
    const error = await assertRejects(() => locateTarget(escape), HarnessError)
    assertEquals((error as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
  }
})

Deno.test("locateTarget rechaza un nombre final que no es un archivo", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws")
  const { locateTarget } = createRootResolver(["/ws"], port)
  for (const invalid of [".", "sub/.."]) {
    const error = await assertRejects(() => locateTarget(invalid), HarnessError)
    assertEquals((error as HarnessError).code, HarnessErrorCode.INVALID_INPUT)
  }
})

Deno.test("locateTarget sigue un symlink final dentro del root y rechaza el que sale", async () => {
  const port = new TreePathPort("posix")
    .addDirectory("/ws")
    .addFile("/ws/a.txt")
    .addDirectory("/outside")
    .addSymlink("/ws/inside.txt", "/ws/a.txt")
    .addSymlink("/ws/link.txt", "/outside/secret.txt")
  const { locateTarget } = createRootResolver(["/ws"], port)
  assertEquals(await locateTarget("inside.txt"), { path: "/ws/a.txt", exists: true })
  const error = await assertRejects(() => locateTarget("link.txt"), HarnessError)
  assertEquals((error as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
})

Deno.test("locateTarget aplica las reglas de Windows solo en win32", async () => {
  const port = new TreePathPort("win32").addDirectory("C:\\ws").addDirectory("D:\\otro")
  const { locateTarget } = createRootResolver(["C:\\ws"], port)
  assertEquals(await locateTarget("C:\\ws\\new.txt"), { path: "C:\\ws\\new.txt", exists: false })
  assertEquals(await locateTarget("c:/ws/new.txt"), { path: "C:\\ws\\new.txt", exists: false })
  const error = await assertRejects(() => locateTarget("D:\\otro\\new.txt"), HarnessError)
  assertEquals((error as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
})

Deno.test("locateTarget prefiere el archivo existente y cae al primer padre para uno nuevo", async () => {
  const port = new TreePathPort("posix")
    .addDirectory("/a")
    .addDirectory("/b")
    .addFile("/b/same.txt")
  const { locateTarget } = createRootResolver(["/a", "/b"], port)
  // La lectura resuelve `same.txt` en `/b`; la escritura debe apuntar al mismo archivo.
  assertEquals(await locateTarget("same.txt"), { path: "/b/same.txt", exists: true })
  // Sin archivo existente gana el primer root cuyo padre existe.
  assertEquals(await locateTarget("new.txt"), { path: "/a/new.txt", exists: false })
})

Deno.test("locateCreatable compone un directorio con padres ausentes", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws").addDirectory("/ws/sub")
  const { locateCreatable } = createRootResolver(["/ws"], port)
  assertEquals(await locateCreatable("a/b/c"), {
    path: "/ws/a/b/c",
    exists: false,
  })
  assertEquals(await locateCreatable("/ws/a/./b/../c"), {
    path: "/ws/a/c",
    exists: false,
  })
  // Un directorio que ya existe se informa como tal: el llamador decide si es un no-op.
  assertEquals(await locateCreatable("sub"), { path: "/ws/sub", exists: true })
  assertEquals(await locateCreatable("/ws/sub/deep/dir"), {
    path: "/ws/sub/deep/dir",
    exists: false,
  })
})

Deno.test("locateCreatable rechaza un ancestro que es un archivo y una ruta fuera", async () => {
  const port = new TreePathPort("posix").addDirectory("/ws").addFile("/ws/file.txt")
  const { locateCreatable } = createRootResolver(["/ws"], port)
  const notDirectory = await assertRejects(() => locateCreatable("file.txt/new"), HarnessError)
  assertEquals((notDirectory as HarnessError).code, HarnessErrorCode.NOT_FOUND)
  for (const escape of ["../etc/x", "/etc/x"]) {
    const error = await assertRejects(() => locateCreatable(escape), HarnessError)
    assertEquals((error as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
  }
})

Deno.test("locateCreatable sigue el symlink del ancestro y rechaza el que sale", async () => {
  const port = new TreePathPort("posix")
    .addDirectory("/ws")
    .addDirectory("/outside")
    .addDirectory("/ws/real")
    .addSymlink("/ws/link", "/outside")
    .addSymlink("/ws/inside", "/ws/real")
  const { locateCreatable } = createRootResolver(["/ws"], port)
  assertEquals(await locateCreatable("inside/new"), {
    path: "/ws/real/new",
    exists: false,
  })
  const escape = await assertRejects(() => locateCreatable("link/new"), HarnessError)
  assertEquals((escape as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
})

Deno.test("locateCreatable aplica las reglas de Windows solo en win32", async () => {
  const port = new TreePathPort("win32").addDirectory("C:\\ws").addDirectory("D:\\otro")
  const { locateCreatable } = createRootResolver(["C:\\ws"], port)
  assertEquals(await locateCreatable("C:\\ws\\new\\dir"), {
    path: "C:\\ws\\new\\dir",
    exists: false,
  })
  assertEquals(await locateCreatable("c:/ws/new"), {
    path: "C:\\ws\\new",
    exists: false,
  })
  const error = await assertRejects(() => locateCreatable("D:\\otro\\new"), HarnessError)
  assertEquals((error as HarnessError).code, HarnessErrorCode.OUTSIDE_ROOTS)
})
