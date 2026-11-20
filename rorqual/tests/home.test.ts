/**
 * Pruebas de M13.1: el home del harness y las raíces del modo local (D117, D119).
 *
 * La resolución es pura sobre el mapa de entorno y el estilo de rutas, así que se prueba con mapas
 * literales en vez de tocar el entorno del proceso: lo que se fija aquí es la precedencia y la
 * forma, no el host.
 */
import { assertEquals, assertThrows } from "@std/assert"
import { HOME_DIRECTORY, homeLayout, localLayout, resolveHome } from "../mod.ts"

Deno.test("home: RORQUAL_HOME absoluto gana", () => {
  assertEquals(
    resolveHome({
      environment: { RORQUAL_HOME: "/var/lib/rorqual", HOME: "/home/ana" },
      cwd: "/tmp",
    }),
    "/var/lib/rorqual",
  )
})

Deno.test("home: un RORQUAL_HOME relativo se resuelve contra el cwd", () => {
  assertEquals(
    resolveHome({
      environment: { RORQUAL_HOME: "estado" },
      cwd: "/tmp/proyecto",
    }),
    "/tmp/proyecto/estado",
  )
})

Deno.test("home: un RORQUAL_HOME relativo usa el separador del host", () => {
  assertEquals(
    resolveHome({
      environment: { RORQUAL_HOME: "estado" },
      cwd: "C:\\proyecto",
      pathStyle: "win32",
    }),
    "C:\\proyecto\\estado",
  )
})

Deno.test("home: sin RORQUAL_HOME vale HOME y se añade .rorqual", () => {
  assertEquals(
    resolveHome({ environment: { HOME: "/home/ana" }, cwd: "/tmp" }),
    `/home/ana/${HOME_DIRECTORY}`,
  )
})

Deno.test("home: en Windows el respaldo es USERPROFILE", () => {
  assertEquals(
    resolveHome({
      environment: { USERPROFILE: "C:\\Users\\ana" },
      cwd: "C:\\tmp",
      pathStyle: "win32",
    }),
    `C:\\Users\\ana\\${HOME_DIRECTORY}`,
  )
})

Deno.test("home: un RORQUAL_HOME vacío cuenta como ausente", () => {
  assertEquals(
    resolveHome({ environment: { RORQUAL_HOME: "   ", HOME: "/home/ana" }, cwd: "/tmp" }),
    `/home/ana/${HOME_DIRECTORY}`,
  )
  assertEquals(resolveHome({ environment: { RORQUAL_HOME: "" }, cwd: "/tmp" }), undefined)
})

Deno.test("home: sin ninguna convención la respuesta es undefined, no el workspace", () => {
  assertEquals(resolveHome({ environment: {}, cwd: "/workspace" }), undefined)
})

Deno.test("home: los separadores finales no se duplican", () => {
  assertEquals(
    resolveHome({ environment: { RORQUAL_HOME: "/var/lib/rorqual/" }, cwd: "/tmp" }),
    "/var/lib/rorqual",
  )
  assertEquals(
    resolveHome({ environment: { RORQUAL_HOME: "/" }, cwd: "/tmp" }),
    "/",
  )
})

Deno.test("home: la raíz de un volumen de Windows se conserva", () => {
  assertEquals(
    resolveHome({ environment: { RORQUAL_HOME: "C:\\" }, cwd: "D:\\tmp", pathStyle: "win32" }),
    "C:\\",
  )
})

Deno.test("home: homeLayout compone las siete raíces", () => {
  assertEquals(homeLayout("/home/ana/.rorqual"), {
    root: "/home/ana/.rorqual",
    sessions: "/home/ana/.rorqual/sessions",
    extensions: "/home/ana/.rorqual/extensions",
    rules: "/home/ana/.rorqual/rules",
    profiles: "/home/ana/.rorqual/profiles",
    instructions: "/home/ana/.rorqual/AGENTS.md",
    skills: "/home/ana/.rorqual/skills",
  })
})

Deno.test("home: homeLayout respeta el estilo del host", () => {
  assertEquals(homeLayout("C:\\Users\\ana\\.rorqual", "win32"), {
    root: "C:\\Users\\ana\\.rorqual",
    sessions: "C:\\Users\\ana\\.rorqual\\sessions",
    extensions: "C:\\Users\\ana\\.rorqual\\extensions",
    rules: "C:\\Users\\ana\\.rorqual\\rules",
    profiles: "C:\\Users\\ana\\.rorqual\\profiles",
    instructions: "C:\\Users\\ana\\.rorqual\\AGENTS.md",
    skills: "C:\\Users\\ana\\.rorqual\\skills",
  })
})

Deno.test("home: localLayout cuelga del workspace y no mueve el perfil", () => {
  assertEquals(localLayout("/workspace"), {
    root: "/workspace/.rorqual",
    sessions: "/workspace/.rorqual/sessions",
    extensions: "/workspace/.rorqual/extensions",
    rules: "/workspace/.rorqual/rules",
  })
  const local = localLayout("/workspace") as Record<string, unknown>
  assertEquals(Object.hasOwn(local, "profiles"), false)
  assertEquals(Object.hasOwn(local, "instructions"), false)
  assertEquals(Object.hasOwn(local, "skills"), false)
})

Deno.test("home: un estilo de rutas desconocido falla cerrado", () => {
  assertThrows(
    () => homeLayout("/home/ana", "amiga" as never),
    TypeError,
  )
})
