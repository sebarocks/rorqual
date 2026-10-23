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
