/**
 * Pruebas de M13.1: el home del harness y las raíces del modo local (D117, D119).
 *
 * La resolución es pura sobre el mapa de entorno y el estilo de rutas, así que se prueba con mapas
 * literales en vez de tocar el entorno del proceso: lo que se fija aquí es la precedencia y la
 * forma, no el host.
 */
import { assertEquals, assertThrows } from "@std/assert"
import {
  APP_DIRECTORY,
  HOME_DIRECTORY,
  homeLayout,
  localLayout,
  resolveHome,
  resolveHomeRoots,
  userSkillsRoots,
} from "../mod.ts"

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

Deno.test("home: homeLayout compone las raíces de un home único", () => {
  assertEquals(homeLayout("/home/ana/.rorqual"), {
    root: "/home/ana/.rorqual",
    config: "/home/ana/.rorqual",
    data: "/home/ana/.rorqual",
    cache: "/home/ana/.rorqual",
    state: "/home/ana/.rorqual",
    sessions: "/home/ana/.rorqual/sessions",
    extensions: "/home/ana/.rorqual/extensions",
    rules: "/home/ana/.rorqual/rules",
    profiles: "/home/ana/.rorqual/profiles",
    instructions: "/home/ana/.rorqual/AGENTS.md",
    credentials: "/home/ana/.rorqual/credentials.json",
    providers: "/home/ana/.rorqual/providers.json",
    webSearch: "/home/ana/.rorqual/web-search.json",
    skills: "/home/ana/.rorqual/skills",
  })
})

Deno.test("home: homeLayout respeta el estilo del host", () => {
  assertEquals(homeLayout("C:\\Users\\ana\\.rorqual", "win32"), {
    root: "C:\\Users\\ana\\.rorqual",
    config: "C:\\Users\\ana\\.rorqual",
    data: "C:\\Users\\ana\\.rorqual",
    cache: "C:\\Users\\ana\\.rorqual",
    state: "C:\\Users\\ana\\.rorqual",
    sessions: "C:\\Users\\ana\\.rorqual\\sessions",
    extensions: "C:\\Users\\ana\\.rorqual\\extensions",
    rules: "C:\\Users\\ana\\.rorqual\\rules",
    profiles: "C:\\Users\\ana\\.rorqual\\profiles",
    instructions: "C:\\Users\\ana\\.rorqual\\AGENTS.md",
    credentials: "C:\\Users\\ana\\.rorqual\\credentials.json",
    providers: "C:\\Users\\ana\\.rorqual\\providers.json",
    webSearch: "C:\\Users\\ana\\.rorqual\\web-search.json",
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

Deno.test("home: resolveHomeRoots resuelve XDG por defecto en POSIX", () => {
  assertEquals(
    resolveHomeRoots({ environment: { HOME: "/home/ana" }, cwd: "/tmp" }),
    {
      config: `/home/ana/.config/${APP_DIRECTORY}`,
      data: `/home/ana/.local/share/${APP_DIRECTORY}`,
      cache: `/home/ana/.cache/${APP_DIRECTORY}`,
      state: `/home/ana/.local/state/${APP_DIRECTORY}`,
      legacy: `/home/ana/${HOME_DIRECTORY}`,
      source: "xdg",
    },
  )
})

Deno.test("home: resolveHomeRoots respeta XDG_*_HOME absolutas e ignora relativas", () => {
  assertEquals(
    resolveHomeRoots({
      environment: {
        HOME: "/home/ana",
        XDG_CONFIG_HOME: "/etc/ana-cfg",
        XDG_DATA_HOME: "relativa/datos",
        XDG_CACHE_HOME: "/var/cache/ana/",
        XDG_STATE_HOME: "/var/state/ana",
      },
      cwd: "/tmp",
    }),
    {
      config: "/etc/ana-cfg/rorqual",
      data: "/home/ana/.local/share/rorqual",
      cache: "/var/cache/ana/rorqual",
      state: "/var/state/ana/rorqual",
      legacy: "/home/ana/.rorqual",
      source: "xdg",
    },
  )
})

Deno.test("home: resolveHomeRoots usa APPDATA y LOCALAPPDATA en Windows", () => {
  assertEquals(
    resolveHomeRoots({
      environment: {
        USERPROFILE: "C:\\Users\\ana",
        APPDATA: "C:\\Users\\ana\\AppData\\Roaming",
        LOCALAPPDATA: "C:\\Users\\ana\\AppData\\Local",
      },
      cwd: "C:\\tmp",
      pathStyle: "win32",
    }),
    {
      config: "C:\\Users\\ana\\AppData\\Roaming\\rorqual",
      data: "C:\\Users\\ana\\AppData\\Local\\rorqual",
      cache: "C:\\Users\\ana\\AppData\\Local\\rorqual\\cache",
      state: "C:\\Users\\ana\\AppData\\Local\\rorqual\\state",
      legacy: "C:\\Users\\ana\\.rorqual",
      source: "xdg",
    },
  )
})

Deno.test("home: RORQUAL_HOME unifica las cuatro raíces como override", () => {
  assertEquals(
    resolveHomeRoots({
      environment: {
        RORQUAL_HOME: "/srv/rorqual",
        HOME: "/home/ana",
        XDG_CONFIG_HOME: "/home/ana/.config",
      },
      cwd: "/tmp",
    }),
    {
      config: "/srv/rorqual",
      data: "/srv/rorqual",
      cache: "/srv/rorqual",
      state: "/srv/rorqual",
      source: "override",
    },
  )
})

Deno.test("home: homeLayout y userSkillsRoots separan config y data con HomeRoots", () => {
  const roots = resolveHomeRoots({ environment: { HOME: "/home/ana" }, cwd: "/tmp" })!
  const layout = homeLayout(roots)
  assertEquals(layout.config, "/home/ana/.config/rorqual")
  assertEquals(layout.data, "/home/ana/.local/share/rorqual")
  assertEquals(layout.cache, "/home/ana/.cache/rorqual")
  assertEquals(layout.profiles, "/home/ana/.config/rorqual/profiles")
  assertEquals(layout.credentials, "/home/ana/.config/rorqual/credentials.json")
  assertEquals(layout.providers, "/home/ana/.config/rorqual/providers.json")
  assertEquals(layout.webSearch, "/home/ana/.config/rorqual/web-search.json")
  assertEquals(layout.instructions, "/home/ana/.config/rorqual/AGENTS.md")
  assertEquals(layout.sessions, "/home/ana/.local/share/rorqual/sessions")
  assertEquals(layout.extensions, "/home/ana/.local/share/rorqual/extensions")
  assertEquals(layout.rules, "/home/ana/.local/share/rorqual/rules")
  assertEquals(layout.skills, "/home/ana/.local/share/rorqual/skills")
  assertEquals(
    userSkillsRoots({ home: roots, userDirectory: "/home/ana" }),
    ["/home/ana/.local/share/rorqual/skills", "/home/ana/.agents/skills"],
  )
})
