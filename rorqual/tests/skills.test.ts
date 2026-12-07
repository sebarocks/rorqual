/**
 * Pruebas de la capacidad de skills (M24).
 *
 * Cubren el descubrimiento con raíces y precedencia, la frontera del proyecto, el catálogo de la
 * sección `skills`, la activación con `load_skill` y el montaje en composiciones y perfiles.
 *
 * El puerto es un filesystem POSIX en memoria: el componente no conoce el host y las pruebas tampoco
 * necesitan el disco.
 */
import { assert, assertEquals, assertRejects, assertStringIncludes } from "@std/assert"
import { type Component, Context } from "../src/contracts.ts"
import {
  agentComponent,
  approvalComponent,
  capabilitiesComposition,
  type CommandSurface,
  containmentProvider,
  defaultNodes,
  delegatingComposition,
  eventsComponent,
  HarnessError,
  HarnessErrorCode,
  type Llm,
  llmProvider,
  type LlmRequest,
  type LocalFileSystemPort,
  type ManagedSession,
  memorySessionProvider,
  promptComponent,
  replayPrompt,
  skillsComponent,
  type SkillsOptions,
  type SkillSummary,
  type ToolDefinition,
  toolsProvider,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  blockingLlm,
  echoLlm,
  installBase,
  installCliCommands,
  installStorage,
  MemorySessionFileSystem,
} from "./support/harness.ts"

const ENCODER = new TextEncoder()

/** Puerto POSIX en memoria con archivos y directorios explícitos. */
class MemoryPort implements LocalFileSystemPort {
  readonly pathStyle = "posix" as const
  readonly files = new Map<string, string>()
  readonly dirs = new Set<string>()
  /** Directorio que falla al listarse, para probar la falla suave. */
  failDir: string | undefined

  add(path: string, content: string): void {
    this.files.set(path, content)
    this.#parents(path)
  }

  mkdir(path: string): void {
    this.dirs.add(path)
    this.#parents(path)
  }

  realPath(path: string): Promise<string> {
    if (this.files.has(path) || this.dirs.has(path)) return Promise.resolve(path)
    return Promise.reject(missing())
  }

  stat(path: string): Promise<{ size: number; isFile: boolean; isDirectory: boolean }> {
    const content = this.files.get(path)
    if (content !== undefined) {
      return Promise.resolve({
        size: ENCODER.encode(content).byteLength,
        isFile: true,
        isDirectory: false,
      })
    }
    if (this.dirs.has(path)) return Promise.resolve({ size: 0, isFile: false, isDirectory: true })
    return Promise.reject(missing())
  }

  readFile(path: string): Promise<Uint8Array> {
    const content = this.files.get(path)
    if (content === undefined) return Promise.reject(missing())
    return Promise.resolve(ENCODER.encode(content))
  }

  readDir(path: string): Promise<readonly string[]> {
    if (this.failDir === path) return Promise.reject(new Error("directory unavailable"))
    if (!this.dirs.has(path)) return Promise.reject(missing())
    const prefix = path === "/" ? "/" : `${path}/`
    const names = new Set<string>()
    for (const file of this.files.keys()) {
      const name = firstSegment(file, prefix)
      if (name !== undefined) names.add(name)
    }
    for (const dir of this.dirs) {
      if (dir === path) continue
      const name = firstSegment(dir, prefix)
      if (name !== undefined) names.add(name)
    }
    return Promise.resolve([...names].sort())
  }

  writeFileAtomic(
    path: string,
    bytes: Uint8Array,
    _options: { readonly replace: boolean },
  ): Promise<"created" | "replaced"> {
    this.add(path, new TextDecoder("utf-8").decode(bytes))
    return Promise.resolve("created")
  }

  remove(path: string): Promise<void> {
    if (this.files.delete(path) || this.dirs.delete(path)) return Promise.resolve()
    return Promise.reject(missing())
  }

  #parents(path: string): void {
    const parts = path.split("/").filter((part) => part.length > 0)
    let current = ""
    for (const part of parts.slice(0, -1)) {
      current += `/${part}`
      this.dirs.add(current)
    }
  }
}

function firstSegment(path: string, prefix: string): string | undefined {
  if (!path.startsWith(prefix)) return undefined
  const rest = path.slice(prefix.length)
  if (rest.length === 0) return undefined
  const slash = rest.indexOf("/")
  return slash === -1 ? rest : rest.slice(0, slash)
}

function missing(): Error {
  const error = new Error("not found")
  error.name = "NotFound"
  return error
}

/** Un `SKILL.md` válido con el cuerpo indicado. */
function manifest(name: string, description: string, body = "Do the thing."): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`
}

interface Opened {
  readonly ctx: Context
  readonly session: ManagedSession
  readonly fileSystem: MemorySessionFileSystem
}

async function open(
  port: LocalFileSystemPort,
  options: SkillsOptions = {},
  extra: readonly Component[] = [],
  workspace = "/ws",
  llm: Llm = echoLlm(),
): Promise<Opened> {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, llm)
  await installStorage(ctx, fileSystem, {
    composition: [
      promptComponent({ identity: "Base." }),
      ...extra,
      skillsComponent({ fileSystem: port, ...options }),
      agentComponent(),
    ],
    workspace,
  })
  const session = await ctx.sessionStore.create()
  return { ctx, session, fileSystem }
}

function sections(
  session: ManagedSession,
): readonly { readonly name: string; readonly text: string }[] {
  return replayPrompt(session.session.context?.() ?? []).sections
}

function sectionText(session: ManagedSession, name = "skills"): string {
  return sections(session).find((section) => section.name === name)?.text ?? ""
}

async function catalog(session: ManagedSession): Promise<readonly SkillSummary[]> {
  return (await session.service("skills"))?.list() ?? []
}

function skillToolDefinition(session: ManagedSession): ToolDefinition | undefined {
  return session.tools.definitions().find((tool) => tool.name === "load_skill")
}

// ---------------------------------------------------------------------------
// Descubrimiento y catálogo
// ---------------------------------------------------------------------------

Deno.test("skills: una skill del workspace se anuncia con nombre y descripción y sin cuerpo", async () => {
  const port = new MemoryPort()
  port.add(
    "/ws/.agents/skills/pdf-processing/SKILL.md",
    manifest("pdf-processing", "Extract PDF text, fill forms. Use when handling PDFs."),
  )
  const { ctx, session } = await open(port)
  try {
    await session.agent.run("hola")
    const text = sectionText(session)
    assertStringIncludes(text, "<available_skills>")
    assertStringIncludes(text, "<name>pdf-processing</name>")
    assertStringIncludes(text, "Extract PDF text")
    assertEquals(text.includes("Do the thing."), false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: el proyecto gana al usuario para el mismo id", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "project description"))
  port.add("/home/.agents/skills/pdf/SKILL.md", manifest("pdf", "user description"))
  const { ctx, session } = await open(port, { userRoots: ["/home/.agents/skills"] })
  try {
    await session.agent.run("hola")
    const text = sectionText(session)
    assertStringIncludes(text, "project description")
    assertEquals(text.includes("user description"), false)
    const diagnostics = (await session.service("skills"))?.diagnostics() ?? []
    assert(diagnostics.some((entry) => entry.message.includes("shadowed")))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: el directorio más cercano al workspace gana al ancestro", async () => {
  const port = new MemoryPort()
  port.add("/repo/.git/HEAD", "ref: refs/heads/main")
  port.add("/repo/.agents/skills/pdf/SKILL.md", manifest("pdf", "ancestor description"))
  port.add("/repo/pkg/.agents/skills/pdf/SKILL.md", manifest("pdf", "near description"))
  const { ctx, session } = await open(port, {}, [], "/repo/pkg")
  try {
    const entries = await catalog(session)
    assertEquals(entries.map((entry) => entry.description), ["near description"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: .rorqual gana a .agents en el mismo nivel", async () => {
  const port = new MemoryPort()
  port.add("/ws/.rorqual/skills/pdf/SKILL.md", manifest("pdf", "rorqual description"))
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "agents description"))
  const { ctx, session } = await open(port)
  try {
    const entries = await catalog(session)
    assertEquals(entries.map((entry) => entry.description), ["rorqual description"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: la frontera en .git detiene el recorrido de ancestros", async () => {
  const port = new MemoryPort()
  port.add("/repo/.git", "gitdir: /elsewhere")
  port.add("/repo/.agents/skills/inside/SKILL.md", manifest("inside", "inside the project"))
  port.add("/.agents/skills/outside/SKILL.md", manifest("outside", "above the project root"))
  const { ctx, session } = await open(port, {}, [], "/repo/pkg")
  try {
    const names = (await catalog(session)).map((entry) => entry.name)
    assertEquals(names, ["inside"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: sin .git solo se escanea el workspace", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/parent/SKILL.md", manifest("parent", "in the parent"))
  port.add("/ws/proj/.agents/skills/own/SKILL.md", manifest("own", "in the workspace"))
  const { ctx, session } = await open(port, {}, [], "/ws/proj")
  try {
    const names = (await catalog(session)).map((entry) => entry.name)
    assertEquals(names, ["own"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: se para en el primer SKILL.md y se llega a dos niveles", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/top/SKILL.md", manifest("top", "top level"))
  port.add("/ws/.agents/skills/top/inner/SKILL.md", manifest("inner", "below a skill"))
  port.add("/ws/.agents/skills/tools/pdf/SKILL.md", manifest("pdf", "category layout"))
  port.add("/ws/.agents/skills/deep/a/b/SKILL.md", manifest("deep", "three levels down"))
  const { ctx, session } = await open(port)
  try {
    const names = (await catalog(session)).map((entry) => entry.name).sort()
    assertEquals(names, ["pdf", "top"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: los nombres con punto y node_modules se ignoran", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/.hidden/SKILL.md", manifest("hidden", "dot directory"))
  port.add("/ws/.agents/skills/node_modules/pkg/SKILL.md", manifest("pkg", "dependency"))
  port.add("/ws/.agents/skills/real/SKILL.md", manifest("real", "the only one"))
  const { ctx, session } = await open(port)
  try {
    assertEquals((await catalog(session)).map((entry) => entry.name), ["real"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: un id que no es kebab se omite con diagnóstico", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/Bad_Name/SKILL.md", manifest("Bad_Name", "not routable"))
  const { ctx, session } = await open(port)
  try {
    assertEquals((await catalog(session)).length, 0)
    const diagnostics = (await session.service("skills"))?.diagnostics() ?? []
    assert(diagnostics.some((entry) => entry.message.includes("lowercase")))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: una skill sin description se omite y las demás cargan", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/sin-desc/SKILL.md", "---\nname: sin-desc\n---\nBody.")
  port.add("/ws/.agents/skills/con-desc/SKILL.md", manifest("con-desc", "has a description"))
  const { ctx, session } = await open(port)
  try {
    const entries = await catalog(session)
    assertEquals(entries.map((entry) => entry.name), ["con-desc"])
    const diagnostics = (await session.service("skills"))?.diagnostics() ?? []
    assert(diagnostics.some((entry) => entry.message.includes("no description")))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: un frontmatter roto no impide cargar las demás", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/rota/SKILL.md", "---\nnot yaml at all\n---\nBody.")
  port.add("/ws/.agents/skills/buena/SKILL.md", manifest("buena", "still here"))
  const { ctx, session } = await open(port)
  try {
    await session.agent.run("hola")
    assertStringIncludes(sectionText(session), "<name>buena</name>")
    assertEquals((await catalog(session)).length, 1)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: un name que no coincide con el directorio deja aviso y el id manda", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("other", "mismatched name"))
  const { ctx, session } = await open(port)
  try {
    const entries = await catalog(session)
    assertEquals(entries.map((entry) => entry.name), ["pdf"])
    const diagnostics = (await session.service("skills"))?.diagnostics() ?? []
    assert(
      diagnostics.some((entry) => entry.message.includes('does not match the directory "pdf"')),
    )
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: sin puerto no hay sección, ni servicio, ni tool", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, {
    composition: [
      promptComponent({ identity: "Base." }),
      skillsComponent(),
      agentComponent(),
    ],
    workspace: "/ws",
  })
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    assertEquals(session.service("skills"), undefined)
    assertEquals(skillToolDefinition(session), undefined)
    assertEquals(sections(session).some((section) => section.name === "skills"), false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: un puerto que falla al listar deja el catálogo vacío", async () => {
  const port = new MemoryPort()
  port.failDir = "/ws/.agents/skills"
  const { ctx, session } = await open(port)
  try {
    await session.agent.run("hola")
    assertEquals((await catalog(session)).length, 0)
    assertEquals(sectionText(session), "")
    const diagnostics = (await session.service("skills"))?.diagnostics() ?? []
    assert(diagnostics.some((entry) => entry.message.includes("could not be listed")))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: el catálogo escapa &, < y >", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/esc/SKILL.md", manifest("esc", "A & B <x> C"))
  const { ctx, session } = await open(port)
  try {
    await session.agent.run("hola")
    const text = sectionText(session)
    assertStringIncludes(text, "A &amp; B &lt;x&gt; C")
    assertEquals(text.includes("A & B"), false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: la descripción se recorta con puntos suspensivos", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/larga/SKILL.md", manifest("larga", "abcdefghijklmnopqrstuvwxyz"))
  const { ctx, session } = await open(port, { descriptionChars: 10 })
  try {
    await session.agent.run("hola")
    assertStringIncludes(sectionText(session), "<description>abcdefghi…</description>")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: el presupuesto de bytes deja una línea con las omitidas", async () => {
  const port = new MemoryPort()
  for (const name of ["uno", "dos", "tres"]) {
    port.add(`/ws/.agents/skills/${name}/SKILL.md`, manifest(name, `${name} description`))
  }
  const { ctx, session } = await open(port, { maxBytes: 220 })
  try {
    await session.agent.run("hola")
    const text = sectionText(session)
    assertStringIncludes(text, "more skills omitted")
    assertStringIncludes(text, "<name>dos</name>")
    assertEquals(text.includes("<name>uno</name>"), false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: sin skills el transcript no tiene la sección", async () => {
  const port = new MemoryPort()
  const { ctx, session, fileSystem } = await open(port)
  try {
    await session.agent.run("hola")
    assertEquals(sections(session).some((section) => section.name === "skills"), false)
    const records = fileSystem.text(`sessions/${session.id}.jsonl`) ?? ""
    assertEquals(records.includes('"skills"'), false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: la sección va después de las instrucciones y antes de la extensión", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill"))
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  const extension: Component = {
    inject: ["prompt"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.prompt.section({ name: "extra", order: 1000, text: "extension text" })
    },
  }
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, {
    composition: [
      promptComponent({ identity: "Base." }),
      extension,
      skillsComponent({ fileSystem: port }),
      agentComponent(),
    ],
    workspace: "/ws",
  })
  try {
    const session = await ctx.sessionStore.create()
    await session.agent.run("hola")
    const names = sections(session).map((section) => section.name)
    assertEquals(names, ["identity", "skills", "extra"])
  } finally {
    await ctx.fiber.dispose()
  }
})

// ---------------------------------------------------------------------------
// Activación
// ---------------------------------------------------------------------------

Deno.test("skills: load_skill devuelve el cuerpo, la raíz y los recursos sin leerlos", async () => {
  const port = new MemoryPort()
  port.add(
    "/ws/.agents/skills/pdf/SKILL.md",
    manifest("pdf", "Extract text", "# PDF\n\nRun scripts/extract.py."),
  )
  port.add("/ws/.agents/skills/pdf/scripts/extract.py", "print('hi')")
  port.add("/ws/.agents/skills/pdf/references/formats.md", "# Formats")
  const { ctx, session } = await open(port)
  try {
    const result = await session.tools.execute("load_skill", { name: "pdf" }) as string
    assertStringIncludes(result, '<skill_content name="pdf">')
    assertStringIncludes(result, "Base directory for this skill: /ws/.agents/skills/pdf")
    assertStringIncludes(result, "<file>references/formats.md</file>")
    assertStringIncludes(result, "<file>scripts/extract.py</file>")
    assertStringIncludes(result, "# PDF")
    assertStringIncludes(result, "Run scripts/extract.py.")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: load_skill con un nombre desconocido falla con not_found y los disponibles", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill"))
  const { ctx, session } = await open(port)
  try {
    const error = await assertRejects(
      () => session.tools.execute("load_skill", { name: "nope" }),
      HarnessError,
    )
    assertEquals(error.code, HarnessErrorCode.NOT_FOUND)
    assertStringIncludes(error.message, 'Unknown skill: "nope"')
    assertStringIncludes(error.message, "available: pdf")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: load_skill sin nombre falla con invalid_input", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill"))
  const { ctx, session } = await open(port)
  try {
    const error = await assertRejects(
      () => session.tools.execute("load_skill", { name: "   " }),
      HarnessError,
    )
    assertEquals(error.code, HarnessErrorCode.INVALID_INPUT)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: editar el cuerpo se ve en la siguiente carga sin recargar el catálogo", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill", "First body."))
  const { ctx, session } = await open(port)
  try {
    const first = await session.tools.execute("load_skill", { name: "pdf" }) as string
    assertStringIncludes(first, "First body.")
    port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill", "Second body."))
    const second = await session.tools.execute("load_skill", { name: "pdf" }) as string
    assertStringIncludes(second, "Second body.")
    assertEquals(second.includes("First body."), false)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: un SKILL.md que crece por encima del tope falla con too_large", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill", "short"))
  const { ctx, session } = await open(port, { maxFileBytes: 400 })
  try {
    port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill", "x".repeat(600)))
    const error = await assertRejects(
      () => session.tools.execute("load_skill", { name: "pdf" }),
      HarnessError,
    )
    assertEquals(error.code, HarnessErrorCode.TOO_LARGE)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: load_skill es seam, directa y sin aprobación", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill"))
  const { ctx, session } = await open(port)
  try {
    const tool = skillToolDefinition(session)
    assert(tool !== undefined)
    assertEquals(tool.authority, "seam")
    assertEquals(tool.exposure, "direct")
    assertEquals(tool.approval, undefined)
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: allowed-tools se conserva en el catálogo", async () => {
  const port = new MemoryPort()
  port.add(
    "/ws/.agents/skills/pdf/SKILL.md",
    "---\nname: pdf\ndescription: a skill\nallowed-tools: Read Bash\n---\nBody.",
  )
  const { ctx, session } = await open(port)
  try {
    const entries = await catalog(session)
    assertEquals(entries[0]?.allowedTools, ["Read", "Bash"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: reload vuelve a descubrir sin reiniciar la sesión", async () => {
  const port = new MemoryPort()
  const { ctx, session } = await open(port)
  try {
    assertEquals((await catalog(session)).length, 0)
    port.add("/ws/.agents/skills/nueva/SKILL.md", manifest("nueva", "added later"))
    const service = await session.service("skills")
    assert(service !== undefined)
    const after = await service.reload()
    assertEquals(after.map((entry) => entry.name), ["nueva"])
  } finally {
    await ctx.fiber.dispose()
  }
})

// ---------------------------------------------------------------------------
// Composición y perfil
// ---------------------------------------------------------------------------

Deno.test("skills: la composición por defecto monta el nodo y skills:false lo omite", () => {
  const port = new MemoryPort()
  const ids = defaultNodes({ skills: { fileSystem: port }, agent: false }).map((node) => node.id)
  assert(ids.includes("skills"))
  const without = defaultNodes({ skills: false, agent: false }).map((node) => node.id)
  assertEquals(without.includes("skills"), false)
})

Deno.test("skills: el perfil acepta maxSkills y rechaza las raíces del despliegue", () => {
  const port = new MemoryPort()
  const entry = capabilitiesComposition({
    workspace: "/ws",
    fileSystem: port,
    pathPort: port,
  })
  assertEquals(entry.options?.({ skills: { maxSkills: 5, descriptionChars: 100 } }), {
    skills: { maxSkills: 5, descriptionChars: 100 },
  })
  for (const settings of [{ userRoots: ["/home/.agents/skills"] }, { unknown: true }]) {
    let threw = false
    try {
      entry.options?.({ skills: settings })
    } catch {
      threw = true
    }
    assertEquals(threw, true, `expected skills ${JSON.stringify(settings)} to be rejected`)
  }
})

// ---------------------------------------------------------------------------
// /skills
// ---------------------------------------------------------------------------

/** Superficie mínima de comando: captura las líneas y fija la sesión seleccionada. */
function commandSurface(lines: string[], selected: string | undefined): CommandSurface {
  return {
    selected,
    select: () => {},
    line: (text) => lines.push(text),
    stop: () => {},
    requester: () => undefined,
    latestApproval: () => undefined,
    forgetApproval: () => {},
    queued: 0,
    discardQueue: () => 0,
  }
}

async function run(ctx: Context, line: string, selected: string | undefined): Promise<string[]> {
  const lines: string[] = []
  const found = ctx.commands.resolve(line)
  if (found.kind !== "found") throw new Error(`expected ${line} to resolve, got ${found.kind}`)
  await found.command.run(ctx, found.invocation, commandSurface(lines, selected))
  return lines
}

Deno.test("skills: /skills lista el catálogo, los allowed-tools y los diagnósticos", async () => {
  const port = new MemoryPort()
  port.add(
    "/ws/.agents/skills/pdf/SKILL.md",
    "---\nname: pdf\ndescription: Extract PDF text\nallowed-tools: Read Bash\n---\nBody.",
  )
  port.add("/ws/.agents/skills/Bad_Name/SKILL.md", manifest("Bad_Name", "not routable"))
  const { ctx, session } = await open(port)
  try {
    await installCliCommands(ctx)
    const lines = await run(ctx, "/skills", session.id)
    assert(lines.some((line) => line.startsWith("pdf: Extract PDF text")))
    assert(lines.some((line) => line.includes("allowed-tools: Read, Bash")))
    assert(lines.some((line) => line.includes("informational")))
    assert(lines.some((line) => line === "Diagnostics:"))
    assert(lines.some((line) => line.includes("skipped")))
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /skills reload anuncia una skill nueva en el turno siguiente", async () => {
  const port = new MemoryPort()
  const { ctx, session } = await open(port)
  try {
    await installCliCommands(ctx)
    await session.agent.run("hola")
    assertEquals(sectionText(session), "")
    port.add("/ws/.agents/skills/nueva/SKILL.md", manifest("nueva", "added later"))
    const lines = await run(ctx, "/skills reload", session.id)
    assert(lines.some((line) => line === "Reloaded 1 skill."))
    await session.agent.run("otra")
    assertStringIncludes(sectionText(session), "<name>nueva</name>")
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /skills sin servicio lo dice en vez de fallar", async () => {
  const fileSystem = new MemorySessionFileSystem()
  const ctx = Context.create()
  await installBase(ctx, echoLlm())
  await installStorage(ctx, fileSystem, {
    composition: [
      promptComponent({ identity: "Base." }),
      skillsComponent(),
      agentComponent(),
    ],
    workspace: "/ws",
  })
  try {
    const session = await ctx.sessionStore.create()
    await installCliCommands(ctx)
    const lines = await run(ctx, "/skills", session.id)
    assertEquals(lines, ["This composition has no skills service."])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /skills sin sesión y con un argumento desconocido", async () => {
  const port = new MemoryPort()
  const { ctx } = await open(port)
  try {
    await installCliCommands(ctx)
    assertEquals(await run(ctx, "/skills", undefined), [
      "No active session. Use /new or send a message.",
    ])
    const usage = await run(ctx, "/skills reset", "session-x")
    assertEquals(usage, ["Usage: /skills [reload]"])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /help anuncia /skills", async () => {
  const port = new MemoryPort()
  const { ctx } = await open(port)
  try {
    await installCliCommands(ctx)
    const lines = await run(ctx, "/help", undefined)
    assert(lines.some((line) => line.includes("/skills")))
  } finally {
    await ctx.fiber.dispose()
  }
})

/** Espera activa a que se cumpla una condición de una ejecución en segundo plano. */
async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error("the condition was not met in time")
}

Deno.test("skills: /skill carga el cuerpo y arranca un turno", async () => {
  const port = new MemoryPort()
  port.add(
    "/ws/.agents/skills/pdf/SKILL.md",
    manifest("pdf", "Extract text", "Follow these steps carefully."),
  )
  port.add("/ws/.agents/skills/pdf/scripts/extract.py", "print('hi')")
  let started = false
  const { ctx, session } = await open(
    port,
    {},
    [],
    "/ws",
    blockingLlm(() => {
      started = true
    }),
  )
  try {
    await installCliCommands(ctx)
    const lines = await run(ctx, "/skill pdf", session.id)
    assertEquals(lines, [])
    await until(() => started)
    const input = session.session.messages().find((message) => message.role === "user")?.content ??
      ""
    assertStringIncludes(input, '<skill_content name="pdf">')
    assertStringIncludes(input, "Follow these steps carefully.")
    assertStringIncludes(input, "<file>")
    assertEquals(input.includes("<user_instructions>"), false)
  } finally {
    ctx.runManager.cancel(session.id)
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /skill deja las instrucciones de la persona al final", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "Extract text", "Body first."))
  let started = false
  const { ctx, session } = await open(
    port,
    {},
    [],
    "/ws",
    blockingLlm(() => {
      started = true
    }),
  )
  try {
    await installCliCommands(ctx)
    await run(ctx, "/skill pdf resume el PDF adjunto", session.id)
    await until(() => started)
    const input = session.session.messages().find((message) => message.role === "user")?.content ??
      ""
    const bodyIndex = input.indexOf("Body first.")
    const instructionsIndex = input.indexOf("resume el PDF adjunto")
    assert(bodyIndex >= 0)
    assert(instructionsIndex > bodyIndex)
    assertStringIncludes(input, "<user_instructions>")
  } finally {
    ctx.runManager.cancel(session.id)
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /skill con un nombre desconocido lista los disponibles", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill"))
  const { ctx, session } = await open(port)
  try {
    await installCliCommands(ctx)
    assertEquals(await run(ctx, "/skill nope", session.id), [
      "Unknown skill: nope. Available: pdf.",
    ])
  } finally {
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: /skill sin argumento y con la sesión en ejecución", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill"))
  const { ctx, session } = await open(port, {}, [], "/ws", blockingLlm(() => {}))
  try {
    await installCliCommands(ctx)
    assertEquals(await run(ctx, "/skill", session.id), ["Usage: /skill <name> [instructions]"])
    await ctx.runManager.start(session.id, "hola")
    assertEquals(await run(ctx, "/skill pdf", session.id), [
      "Cannot load a skill while the session is running. Use /cancel first.",
    ])
  } finally {
    ctx.runManager.cancel(session.id)
    await ctx.fiber.dispose()
  }
})

Deno.test("skills: el subagente monta skills y ejecuta load_skill con su autoridad seam", async () => {
  const port = new MemoryPort()
  port.add("/ws/.agents/skills/pdf/SKILL.md", manifest("pdf", "a skill", "Subagent body."))
  const requests: LlmRequest[] = []
  const llm: Llm = {
    complete(request) {
      requests.push(request)
      return Promise.resolve(
        requests.length === 1
          ? {
            content: "",
            toolCalls: [{ id: "call-1", name: "load_skill", input: { name: "pdf" } }],
          }
          : { content: "done" },
      )
    },
  }
  const ctx = Context.create()
  await ctx.use(eventsComponent()).await()
  await ctx.use(llmProvider(llm)).await()
  await ctx.use(toolsProvider([])).await()
  await ctx.use(memorySessionProvider()).await()
  await ctx.use(promptComponent()).await()
  await ctx.use(containmentProvider({
    mode: "full",
    enforcement: "none",
    backend: "none",
    denialSignatures: [],
    confine: (spec) => ({ command: spec.command, args: spec.args }),
  })).await()
  await ctx.use(approvalComponent({})).await()
  // Los presets reales de `delegating`: `shared()` monta skills en el árbol del hijo.
  const entry = delegatingComposition({ workspace: "/ws", fileSystem: port, pathPort: port })
  const nodes = entry.build({})
  const subagent = nodes.find((node) => node.id === "subagent")
  const tool = nodes.find((node) => node.id === "subagent-explore")
  assert(subagent !== undefined && tool !== undefined)
  // El hijo hereda el workspace del config del padre; sin él no hay raíces de proyecto que mirar.
  await ctx.use(subagent.component, { workspace: "/ws" }).await()
  await ctx.use(tool.component).await()
  try {
    await ctx.subagent.run({
      prompt: "usa la skill",
      preset: "explore",
      signal: new AbortController().signal,
    })
    assert(requests.length >= 2)
    assert(requests[0]?.tools.some((definition) => definition.name === "load_skill") === true)
    const result = requests[1]?.messages.find((message) => message.role === "tool")
    assertStringIncludes(result?.content ?? "", "Subagent body.")
  } finally {
    await ctx.fiber.dispose()
  }
})
