/** Modos `ask`, `profile`, `repl` y `serve` de extremo a extremo con puertos falsos (M15.1). */
import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert"
import type { Component, Context } from "@stroma/core"
import { artifactTreeHash, readArtifactTree } from "@rorqual/harness"
import type {
  ArtifactObject,
  ArtifactStore,
  ArtifactTree,
  DeploymentApproval,
  ExtensionStore,
  ExtensionStoreFactory,
  Llm,
  LlmRequest,
  ProfileArtifactDescriptor,
  SessionStore,
  StdinPort,
  TerminalPort,
} from "@rorqual/harness"
import { parse } from "../src/args.ts"
import { validateProfile } from "../src/profile.ts"
import { compose } from "../src/compose.ts"
import { LauncherError } from "../src/errors.ts"
import { defaultModes } from "../src/modes/modes.ts"
import { serveComposition } from "../src/modes/serve.ts"
import type { Composition, LauncherPorts, Selection } from "../src/contracts.ts"
import {
  basePorts,
  fakeServe,
  printedToken,
  rootOptions,
  scriptedStdin,
  scriptedTerminal,
} from "./support/fakes.ts"

const registry = defaultModes()

function selectionFor(
  argv: readonly string[],
  modes: ReadonlyMap<string, Composition<LauncherPorts>> = registry,
): Selection {
  const parsed = parse(argv, modes)
  if (parsed.kind !== "selection") throw new Error(`expected selection, got ${parsed.kind}`)
  return parsed.selection
}

function launcherFailure(error: unknown): LauncherError {
  if (error instanceof LauncherError) return error
  throw error
}

Deno.test("repl: crea una sesión y sale con /quit", async () => {
  const ports = basePorts({ stdin: scriptedStdin(["/new", "/quit"]) })
  const handle = await compose(registry, selectionFor(["repl"]), ports, rootOptions())
  await handle.start?.()
  const text = ports.lines.join("\n")
  assertEquals(text.includes("Rorqual CLI"), true)
  assertEquals(text.includes("Created session"), true)
  await handle.stop()
})

/** Entrada que espera al `run.completed` del handle antes de cerrar con /quit. */
function runThenQuit(): {
  readonly stdin: StdinPort
  readonly arm: (handle: { readonly ctx: Context }) => void
} {
  let completed: Promise<void> = Promise.resolve()
  return {
    stdin: () =>
      (async function* () {
        yield "hola"
        await completed
        yield "/quit"
      })(),
    arm(handle) {
      completed = new Promise<void>((resolve) => {
        const unsubscribe = handle.ctx.events.subscribe((event) => {
          if (event.type !== "run.completed") return
          unsubscribe()
          resolve()
        })
      })
    },
  }
}

/** LLM que solo transmite; `complete` no debe usarse. */
function streamingLlm(deltas: readonly string[], content: string): Llm {
  return {
    complete: () => Promise.reject(new Error("complete must not be called")),
    stream: async function* () {
      for (const text of deltas) yield { type: "content", text } as const
      yield { type: "done", response: { content } } as const
    },
  }
}

Deno.test("repl: pinta el texto en vuelo cuando el host aporta output.write (M17)", async () => {
  const lines: string[] = []
  const chunks: string[] = []
  const output = Object.assign((line: string) => void lines.push(line), {
    write: (text: string) => void chunks.push(text),
  })
  const run = runThenQuit()
  const ports = basePorts({ output, stdin: run.stdin })
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    ports,
    rootOptions({ llm: streamingLlm(["Hola", ", mundo"], "Hola, mundo") }),
  )
  run.arm(handle)
  await handle.start?.()

  assertEquals(chunks.join(""), "Assistant: Hola, mundo\n")
  assertEquals(lines.some((line) => line.startsWith("Assistant:")), false)
  assertEquals(lines.some((line) => line.startsWith("Started run ")), true)
  assertEquals(lines.at(-1)?.endsWith(" completed"), true)
  await handle.stop()
})

Deno.test("repl: colorea la presentación con terminal interactivo (M17.3)", async () => {
  const lines: string[] = []
  const chunks: string[] = []
  const output = Object.assign((line: string) => void lines.push(line), {
    write: (text: string) => void chunks.push(text),
  })
  const run = runThenQuit()
  const ports = basePorts({
    output,
    stdin: run.stdin,
    terminal: scriptedTerminal([], { interactive: true }),
  })
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    ports,
    rootOptions({ llm: streamingLlm(["Hola", ", mundo"], "Hola, mundo") }),
  )
  run.arm(handle)
  await handle.start?.()

  assertEquals(chunks.join("").includes("\u001b[36mAssistant:\u001b[0m"), true)
  assertEquals(lines.some((line) => line.includes("\u001b[32mcompleted\u001b[0m")), true)
  await handle.stop()
})

Deno.test("repl: NO_COLOR y un terminal no interactivo dejan la salida sin ANSI (M17.3)", async () => {
  for (
    const terminal of [
      scriptedTerminal([], { interactive: true, facts: { "no-color": "1" } }),
      scriptedTerminal([], { interactive: false }),
    ]
  ) {
    const lines: string[] = []
    const chunks: string[] = []
    const output = Object.assign((line: string) => void lines.push(line), {
      write: (text: string) => void chunks.push(text),
    })
    const run = runThenQuit()
    const ports = basePorts({ output, stdin: run.stdin, terminal })
    const handle = await compose(
      registry,
      selectionFor(["repl"]),
      ports,
      rootOptions({ llm: streamingLlm(["Hola"], "Hola") }),
    )
    run.arm(handle)
    await handle.start?.()

    assertEquals([...lines, ...chunks].some((text) => text.includes("\u001b")), false)
    await handle.stop()
  }
})

Deno.test("repl: sin output.write la respuesta se pinta entera, como en una tubería", async () => {
  const run = runThenQuit()
  const ports = basePorts({ stdin: run.stdin })
  const handle = await compose(
    registry,
    selectionFor(["repl"]),
    ports,
    rootOptions({ llm: streamingLlm(["Hola", ", mundo"], "Hola, mundo") }),
  )
  run.arm(handle)
  await handle.start?.()

  assertEquals(ports.lines.includes("Assistant: Hola, mundo"), true)
  await handle.stop()
})

Deno.test("ask: lee una pregunta, responde sin tools y sale", async () => {
  const requests: LlmRequest[] = []
  const terminal = scriptedTerminal(["¿cómo veo los archivos ocultos?"], {
    columns: 100,
    facts: { os: "linux", shell: "bash", term: "xterm-256color" },
  })
  const ports = basePorts({ terminal })
  const handle = await compose(
    registry,
    selectionFor(["ask"]),
    ports,
    rootOptions({
      llm: {
        complete: (input) => {
          requests.push(input)
          return Promise.resolve({ content: "Usa `ls -a`." })
        },
      },
    }),
  )
  await handle.start?.()

  const request = requests[0]
  assert(request !== undefined, "ask must call the LLM once")
  assertEquals(request.tools, [])
  assertEquals(request.messages[0]?.role, "system")
  assert(
    request.messages[0]?.content.includes("os=linux") === true,
    "the system prompt must carry the allowlisted facts",
  )
  assert(
    request.messages[0]?.content.includes("ancho=100") === true,
    "the system prompt must carry the terminal width",
  )
  assertEquals(request.messages[1], {
    role: "user",
    content: "¿cómo veo los archivos ocultos?",
  })
  assertEquals(terminal.prompts, ["Terminal> "])
  assertEquals(ports.lines, ["Usa `ls -a`."])
  await handle.stop()
})

Deno.test("ask: línea vacía o EOF no llama al modelo", async () => {
  for (const lines of [[], [""]]) {
    let calls = 0
    const ports = basePorts({ terminal: scriptedTerminal(lines) })
    const handle = await compose(
      registry,
      selectionFor(["ask"]),
      ports,
      rootOptions({
        llm: {
          complete: () => {
            calls++
            return Promise.resolve({ content: "no debería aparecer" })
          },
        },
      }),
    )
    await handle.start?.()
    assertEquals(calls, 0)
    assertEquals(ports.lines, [])
    await handle.stop()
  }
})

Deno.test("ask: exige el puerto terminal", async () => {
  const error = launcherFailure(
    await assertRejects(() => compose(registry, selectionFor(["ask"]), basePorts(), rootOptions())),
  )
  assertEquals(error.code, "missing_port")
  assertEquals(error.message.includes("terminal"), true)
  assertEquals(error.message.includes("ask"), true)
})

Deno.test("el perfil de la selección llega al config de la sesión", async () => {
  const configs: Array<{ readonly profile?: string }> = []
  const capture: Component = {
    inject: [],
    provide: ["agent"],
    apply: async function* (ctx, config) {
      configs.push(config as { readonly profile?: string })
      yield ctx.provide("agent", {} as never)
    },
  }
  const selection: Selection = {
    ...selectionFor(["repl"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(
    registry,
    selection,
    basePorts({ stdin: scriptedStdin(["/quit"]) }),
    rootOptions({ sessionComposition: capture }),
  )
  try {
    const store = handle.ctx.get("sessionStore") as SessionStore
    await store.create()
    assertEquals(configs[0]?.profile, "dev")
  } finally {
    await handle.stop()
  }
})

Deno.test("serve: genera un token cuando no se pasa --token", async () => {
  const server = fakeServe()
  const ports = basePorts({ serve: server.serve })
  const handle = await compose(registry, selectionFor(["serve"]), ports, rootOptions())
  const token = printedToken(ports.lines)
  assertEquals(token?.length, 64)

  const health = await server.fetch(8787, new Request("http://127.0.0.1:8787/health"))
  assertEquals(health.status, 200)
  const denied = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", { method: "POST" }),
  )
  assertEquals(denied.status, 401)
  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("serve: --token no se imprime y autentica", async () => {
  const server = fakeServe()
  const ports = basePorts({ serve: server.serve })
  const parsed = parse(["serve", "--token", "secreto"], registry)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(registry, parsed.selection, ports, rootOptions(), parsed.secrets)
  assertEquals(printedToken(ports.lines), undefined)
  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", {
      method: "POST",
      headers: { authorization: "Bearer secreto" },
    }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("serve: --anonymous desactiva la autenticación en loopback", async () => {
  const server = fakeServe()
  const ports = basePorts({ serve: server.serve })
  const handle = await compose(
    registry,
    selectionFor(["serve", "--anonymous"]),
    ports,
    rootOptions(),
  )
  assertEquals(printedToken(ports.lines), undefined)
  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", { method: "POST" }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("serve: --anonymous con bind no loopback no arranca", () => {
  const error = launcherFailure(
    assertThrows(
      () => selectionFor(["serve", "--anonymous", "--hostname", "192.168.1.20"]),
    ),
  )
  assertEquals(error.code, "usage")
  assertEquals(error.message.includes("--anonymous"), true)
})

Deno.test("serve: --no-sse no monta el stream", async () => {
  const selection = selectionFor(["serve", "--no-sse", "--anonymous"])
  assertEquals(serveComposition.components(selection.options), [
    "wire",
    "trust",
    "cors",
    "identity",
    "access",
    "limits",
    "observe",
    "http",
    "health",
    "sessions",
    "approvals",
    "rules",
    "profile-extensions",
  ])
  const server = fakeServe()
  const handle = await compose(
    registry,
    selection,
    basePorts({ serve: server.serve }),
    rootOptions(),
  )
  const health = await server.fetch(8787, new Request("http://127.0.0.1:8787/health"))
  assertEquals(health.status, 200)
  await handle.stop()
})

Deno.test("web-basic: el enlace de lanzamiento deja la cookie y sirve el cliente", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: () => Promise.resolve(new Response("<html>shell</html>")),
  })
  const parsed = parse(["web-basic", "--token", "secreto"], registry)
  if (parsed.kind !== "selection") throw new Error("expected selection")
  const handle = await compose(registry, parsed.selection, ports, rootOptions(), parsed.secrets)

  // El proceso imprime el enlace de lanzamiento con el puerto real, no el token del operador.
  const launchLine = ports.lines.find((line) => line.includes("/auth/launch?t="))
  assert(launchLine !== undefined)
  const launchUrl = new URL(launchLine)
  const launchToken = launchUrl.searchParams.get("t") ?? ""
  assert(launchToken.length > 0)
  assertEquals(ports.lines.some((line) => line.includes("secreto")), false)

  const shell = await server.fetch(8787, new Request("http://127.0.0.1:8787/"))
  assertEquals(shell.status, 200)
  assert((await shell.text()).includes("<html>shell</html>"))

  // Sin cookie ni bearer, la API deniega (la identidad es cookie).
  const denied = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", { method: "POST" }),
  )
  assertEquals(denied.status, 401)

  // El enlace deja la cookie y redirige al cliente; el token del operador no viaja en la URL.
  const launched = await server.fetch(8787, new Request(launchLine))
  assertEquals(launched.status, 302)
  assertEquals(launched.headers.get("location"), "/")
  const cookie = launched.headers.get("set-cookie") ?? ""
  assert(cookie.includes("rorqual_token=secreto"))
  assert(cookie.includes("HttpOnly"))
  assert(cookie.includes("SameSite=Strict"))

  // Es de un solo uso: el mismo enlace ya no vale.
  const reused = await server.fetch(8787, new Request(launchLine))
  assertEquals(reused.status, 401)
  assert((await reused.text()).includes("ya se usó"))

  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", {
      method: "POST",
      headers: { cookie: "rorqual_token=secreto" },
    }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("web-basic: --anonymous admite sin cookie y no imprime enlace de lanzamiento", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: () => Promise.resolve(new Response("<html>shell</html>")),
  })
  const handle = await compose(
    registry,
    selectionFor(["web-basic", "--anonymous"]),
    ports,
    rootOptions(),
  )
  assertEquals(ports.lines.some((line) => line.includes("/auth/launch")), false)
  const created = await server.fetch(
    8787,
    new Request("http://127.0.0.1:8787/sessions", { method: "POST" }),
  )
  assertEquals(created.status, 201)
  await handle.stop()
})

Deno.test("web-a2ui: sirve su shell, redirige la raíz y publica el catálogo", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    assets: (request) => {
      const path = new URL(request.url).pathname
      if (path === "/a2ui" || path === "/a2ui/") {
        return Promise.resolve(
          new Response("<html>a2ui</html>", { headers: { "content-type": "text/html" } }),
        )
      }
      return Promise.resolve(new Response("not found", { status: 404 }))
    },
  })
  const handle = await compose(
    registry,
    selectionFor(["web-a2ui", "--anonymous"]),
    ports,
    rootOptions(),
  )
  try {
    // El enlace de lanzamiento aterriza en `/`; el modo lo manda a su shell.
    const root = await server.fetch(8787, new Request("http://127.0.0.1:8787/"))
    assertEquals(root.status, 302)
    assertEquals(root.headers.get("location"), "/a2ui/")

    const shell = await server.fetch(8787, new Request("http://127.0.0.1:8787/a2ui/"))
    assertEquals(shell.status, 200)
    assert((await shell.text()).includes("<html>a2ui</html>"))

    const catalog = await server.fetch(
      8787,
      new Request("http://127.0.0.1:8787/a2ui/catalog.json"),
    )
    assertEquals(catalog.status, 200)
    const body = await catalog.json() as { readonly catalogId?: string }
    assertEquals(body.catalogId, "rorqual.dev:a2ui-kit@1")

    // Ruta de SPA desconocida: el fallback del modo sirve su shell, no el del modo web-basic.
    const spa = await server.fetch(8787, new Request("http://127.0.0.1:8787/a2ui/ruta"))
    assertEquals(spa.status, 200)
    assert((await spa.text()).includes("<html>a2ui</html>"))
  } finally {
    await handle.stop()
  }
})

/**
 * Módulo de superficie para el perfil: publica una key en el árbol del proceso (M19).
 *
 * Se sirve como `data:` URL para que el importador nativo del loader lo cargue sin tocar el disco:
 * lo que se prueba es que el modo monte el artefacto y que su efecto llegue al proceso.
 */
const SURFACE_MODULE =
  "export const component = { inject: [], provide: ['surface.key'], apply: async function* (ctx) { yield ctx.provide('surface.key', { ok: true }) } }\n"

/** Store de un perfil con un artefacto de superficie ya declarado, listo para montar. */
async function surfaceStore(source: string): Promise<ExtensionStoreFactory> {
  const tree: ArtifactTree = readArtifactTree({ files: [{ path: "mod.js", content: source }] })
  const hash = await artifactTreeHash(tree)
  const index = JSON.stringify({
    type: "install",
    id: "surface",
    purpose: "Surface",
    hash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "profile",
    intent: { inject: [], provide: ["surface.key"] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })
  const url = `data:text/javascript,${encodeURIComponent(source)}`
  const store: ExtensionStore = {
    readIndex: () => Promise.resolve(index),
    appendIndex: () => Promise.resolve(),
    readClosure: () => Promise.resolve(undefined),
    writeClosure: () => Promise.resolve(),
    readDeclaration: () => Promise.resolve(undefined),
    writeDeclaration: () => Promise.resolve(),
    removeAll: () => Promise.resolve(),
  }
  const objects: ArtifactStore = {
    putTree: () => Promise.resolve({ hash, path: "mem://objects", entryUrl: url }),
    readTree: (requested) => Promise.resolve(requested === hash ? tree : undefined),
    entryUrl: () => url,
    list: () => Promise.resolve([hash]),
    removeTree: () => Promise.resolve(),
  }
  return {
    forProfile: () => store,
    objects,
    profiles: () => Promise.resolve(["dev"]),
    recordProfileApproval: () => Promise.resolve(),
    writeProfileDescriptor: () => Promise.resolve(),
  }
}

Deno.test("serve: monta la superficie del perfil seleccionado (M19)", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    extensionStore: await surfaceStore(SURFACE_MODULE),
  })
  const selection: Selection = {
    ...selectionFor(["serve", "--anonymous"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions())
  try {
    // El artefacto corrió en el árbol del proceso: su efecto está publicado aquí.
    assert(handle.ctx.get("surface.key") !== undefined)
  } finally {
    await handle.stop()
  }
})

Deno.test("serve: sin perfil no monta superficie de perfil", async () => {
  const server = fakeServe()
  const ports = basePorts({
    serve: server.serve,
    extensionStore: await surfaceStore(SURFACE_MODULE),
  })
  const handle = await compose(
    registry,
    selectionFor(["serve", "--anonymous"]),
    ports,
    rootOptions(),
  )
  try {
    assertEquals(handle.ctx.get("surface.key"), undefined)
  } finally {
    await handle.stop()
  }
})

function approvalTerminal(answer: string, prompts: string[] = []): TerminalPort {
  return {
    interactive: true,
    columns: 80,
    facts: () => ({}),
    ask: (prompt) => {
      prompts.push(prompt)
      return Promise.resolve(answer)
    },
  }
}

function profileStore(
  indexes: string[],
  approvals: DeploymentApproval[],
  descriptors: ProfileArtifactDescriptor[] = [],
  declaration?: string,
  closures = new Map<string, string>(),
): ExtensionStoreFactory {
  const trees = new Map<string, ArtifactTree>()
  let current = declaration
  const store: ExtensionStore = {
    readIndex: () => Promise.resolve(indexes.length === 0 ? undefined : indexes.join("\n")),
    appendIndex: (line) => {
      indexes.push(line)
      return Promise.resolve()
    },
    readClosure: () => Promise.resolve(closures.get("dev")),
    writeClosure: (text) => {
      closures.set("dev", text)
      return Promise.resolve()
    },
    readDeclaration: () => Promise.resolve(current),
    writeDeclaration: (text) => {
      current = text
      return Promise.resolve()
    },
    removeAll: () => Promise.resolve(),
  }
  const objects: ArtifactStore = {
    putTree: (tree: ArtifactTree, hash: string): Promise<ArtifactObject> => {
      trees.set(hash, tree)
      return Promise.resolve({
        hash,
        path: `mem://objects/${hash}`,
        entryUrl: `mem://objects/${hash}/mod.js`,
      })
    },
    readTree: (hash) => Promise.resolve(trees.get(hash)),
    entryUrl: (hash) => `mem://objects/${hash}/mod.js`,
    list: () => Promise.resolve([...trees.keys()]),
    removeTree: (hash) => {
      trees.delete(hash)
      return Promise.resolve()
    },
  }
  return {
    forProfile: () => store,
    objects,
    profiles: () => Promise.resolve(["dev"]),
    recordProfileApproval: (_name, approval) => {
      approvals.push(approval)
      return Promise.resolve()
    },
    writeProfileDescriptor: (_name, descriptor) => {
      descriptors.push(descriptor)
      return Promise.resolve()
    },
  }
}

const PROFILE_MANIFEST = JSON.stringify({
  id: "line_count",
  purpose: "Count lines",
  inject: ["tools"],
  provide: [],
  source:
    "export const component = { inject: ['tools'], provide: [], apply: async function* (ctx) {} }\n",
})

Deno.test("profile: --gc recolecta los árboles que ninguna raíz referencia", async () => {
  const indexes = [JSON.stringify({
    type: "install",
    id: "kept",
    purpose: "Kept",
    hash: "aaaaaaaaaaaaaaaa",
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "session",
    intent: { inject: [], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })]
  const store = profileStore(indexes, [])
  await store.objects.putTree(
    { files: [{ path: "mod.js", content: "export const component = {}\n" }] },
    "aaaaaaaaaaaaaaaa",
  )
  await store.objects.putTree(
    { files: [{ path: "mod.js", content: "export const other = {}\n" }] },
    "bbbbbbbbbbbbbbbb",
  )
  const ports = basePorts({ extensionStore: store })
  const handle = await compose(registry, selectionFor(["profile", "--gc"]), ports, rootOptions())
  try {
    await handle.start?.()
    assertEquals(ports.lines.some((line) => line.includes("Recolectados 1")), true)
    assertEquals((await store.objects.list()).includes("aaaaaaaaaaaaaaaa"), true)
    assertEquals((await store.objects.list()).includes("bbbbbbbbbbbbbbbb"), false)
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: instala un artefacto con aprobación y sin sesión", async () => {
  const prompts: string[] = []
  const indexes: string[] = []
  const approvals: DeploymentApproval[] = []
  const descriptors: ProfileArtifactDescriptor[] = []
  const ports = basePorts({
    terminal: approvalTerminal("y", prompts),
    extensionStore: profileStore(indexes, approvals, descriptors),
  })
  const source =
    "export const component = { inject: ['tools'], provide: [], apply: async function* (ctx) {} }\n"
  const manifest = JSON.stringify({
    id: "line_count",
    purpose: "Count lines",
    inject: ["tools"],
    provide: [],
    source,
    descriptor: {
      id: "line_count",
      version: "1.0.0",
      format: "source",
      harness: ">=0.1.0 <0.2.0",
      treeHash: await artifactTreeHash(
        readArtifactTree({ files: [{ path: "mod.js", content: source }] }),
      ),
      link: "inline",
      provenance: { kind: "authored" },
    },
  })
  await ports.sessionFileSystem.appendTextFile("manifest.json", manifest)
  const selection: Selection = {
    ...selectionFor(["profile", "--install", "manifest.json"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions())
  try {
    await handle.start?.()
    assertEquals(indexes.length, 1)
    const record = JSON.parse(indexes[0]!) as Record<string, unknown>
    assertEquals(record.scope, "profile")
    assertEquals(record.id, "line_count")
    assertEquals(approvals.length, 1)
    assertEquals(approvals[0]?.scope, "profile")
    assertEquals(descriptors.length, 1)
    assertEquals(descriptors[0]?.id, "line_count")
    assertEquals(prompts[0]?.includes("line_count"), true)
    assertEquals(prompts[0]?.includes("dev"), true)
    assertEquals(ports.lines.some((line) => line.includes("Installed")), true)
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: instalar sella el cierre del perfil con el plan del lanzador", async () => {
  const declaration = `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`
  const indexes: string[] = []
  const closures = new Map<string, string>()
  const store = profileStore(indexes, [], [], declaration, closures)
  const validated = await validateProfile(declaration, "dev")
  const ports = basePorts({
    terminal: approvalTerminal("y"),
    extensionStore: store,
  })
  const manifest = JSON.stringify({
    id: "line_count",
    purpose: "Count lines",
    inject: ["tools"],
    provide: [],
    source:
      "export const component = { inject: ['tools'], provide: [], apply: async function* (ctx) {} }\n",
  })
  await ports.sessionFileSystem.appendTextFile("manifest.json", manifest)
  const selection: Selection = {
    ...selectionFor(["profile", "--install", "manifest.json"]),
    source: { kind: "profile", name: "dev", digest: validated.digest },
  }
  const handle = await compose(registry, selection, ports, rootOptions(), {}, validated)
  try {
    await handle.start?.()
    const closure = closures.get("dev")
    assert(closure !== undefined, "the plan must be sealed after installing")
    const plan = JSON.parse(closure) as { readonly nodes: readonly { readonly id: string }[] }
    assertEquals(plan.nodes.map((node) => node.id), ["line_count"])
    // La declaración se actualizó en la misma operación.
    const written = JSON.parse(
      await store.forProfile("dev").readDeclaration() ?? "{}",
    ) as { readonly plugins: readonly { readonly id: string }[] }
    assertEquals(written.plugins.map((plugin) => plugin.id), ["capabilities", "line_count"])
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: instala el manifiesto de despliegue de M16.2", async () => {
  const prompts: string[] = []
  const indexes: string[] = []
  const approvals: DeploymentApproval[] = []
  const ports = basePorts({
    terminal: approvalTerminal("y", prompts),
    extensionStore: profileStore(indexes, approvals),
  })
  const entry =
    "export const component = { inject: ['tools'], provide: [], apply: async function* (ctx) {} }\n"
  const manifest = JSON.stringify({
    id: "lines",
    purpose: "Count lines",
    format: "source",
    scope: "profile",
    entry,
    provides: [],
    consumes: ["tools"],
    effects: ["reads the workspace"],
  })
  await ports.sessionFileSystem.appendTextFile("manifest.json", manifest)
  const selection: Selection = {
    ...selectionFor(["profile", "--install", "manifest.json"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions())
  try {
    await handle.start?.()
    assertEquals(indexes.length, 1)
    const record = JSON.parse(indexes[0]!) as Record<string, unknown>
    // El manifiesto se traduce al índice: `consumes` se inyecta y `provides` se publica.
    assertEquals(record.intent, { inject: ["tools"], provide: [] })
    assertEquals(record.purpose, "Count lines")
    assertEquals(record.scope, "profile")
    // La aprobación durable guarda el informe que la tarjeta mostró: lo que el escaneo observó.
    assertEquals(approvals.length, 1)
    assertEquals(approvals[0]?.profile, "dev")
    assertEquals(approvals[0]?.hash, record.hash)
    assertEquals(approvals[0]?.capabilities.network, { value: "none", state: "unverified" })
    assertEquals(prompts[0]?.includes("lines"), true)
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: un plan «después» irresoluble no pregunta ni escribe (C2)", async () => {
  const declaration = `${JSON.stringify({ v: 2, plugins: [{ id: "capabilities" }] }, null, 2)}\n`
  const indexes: string[] = []
  const approvals: DeploymentApproval[] = []
  const closures = new Map<string, string>()
  const prompts: string[] = []
  const store = profileStore(indexes, approvals, [], declaration, closures)
  const validated = await validateProfile(declaration, "dev")
  const ports = basePorts({
    terminal: approvalTerminal("y", prompts),
    extensionStore: store,
  })
  const entry =
    "export const component = { inject: [], provide: [], apply: async function* (ctx) {} }\n"
  await ports.sessionFileSystem.appendTextFile(
    "manifest.json",
    JSON.stringify({
      id: "needs_http",
      purpose: "Needs a provider",
      format: "source",
      scope: "profile",
      entry,
      provides: [],
      consumes: ["http"],
      effects: [],
    }),
  )
  const selection: Selection = {
    ...selectionFor(["profile", "--install", "manifest.json"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions(), {}, validated)
  try {
    const error = launcherFailure(
      await assertRejects(async () => {
        await handle.start?.()
      }),
    )
    assertEquals(error.code, "invalid_plan")
    assert(error.message.includes("does not resolve"))
    // No hubo pregunta, ni índice, ni aprobación, ni cierre: el perfil queda como estaba.
    assertEquals(prompts, [])
    assertEquals(indexes, [])
    assertEquals(approvals, [])
    assertEquals(closures.size, 0)
    assertEquals(await store.forProfile("dev").readDeclaration(), declaration)
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: --remove repara un plan roto y sella el cierre (C2)", async () => {
  const consumerHash = "c".repeat(16)
  const declaration = `${
    JSON.stringify(
      {
        v: 2,
        plugins: [{ id: "capabilities" }, { id: "consumer", hash: consumerHash }],
      },
      null,
      2,
    )
  }\n`
  const indexes = [JSON.stringify({
    type: "install",
    id: "consumer",
    purpose: "Consumes a provider that is missing",
    hash: consumerHash,
    format: "source",
    link: "inline",
    scope: "profile",
    mount: "session",
    intent: { inject: ["http"], provide: [] },
    createdAt: "2026-01-01T00:00:00.000Z",
  })]
  const approvals: DeploymentApproval[] = []
  const closures = new Map<string, string>()
  const store = profileStore(indexes, approvals, [], declaration, closures)
  const validated = await validateProfile(declaration, "dev")
  const ports = basePorts({
    terminal: approvalTerminal("y"),
    extensionStore: store,
  })
  const selection: Selection = {
    ...selectionFor(["profile", "--remove", "consumer"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions(), {}, validated)
  try {
    await handle.start?.()
    // El plan del lanzamiento no resolvía; retirar el nodo que sobraba deja un plan que sí sella.
    const closure = closures.get("dev")
    assert(closure !== undefined, "the plan must be sealed after the repair")
    const plan = JSON.parse(closure) as { readonly nodes: readonly unknown[] }
    assertEquals(plan.nodes, [])
    assertEquals(
      JSON.parse(await store.forProfile("dev").readDeclaration() ?? "{}").plugins,
      [{ id: "capabilities" }],
    )
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: una respuesta negativa no escribe nada", async () => {
  const indexes: string[] = []
  const approvals: DeploymentApproval[] = []
  const ports = basePorts({
    terminal: approvalTerminal("n"),
    extensionStore: profileStore(indexes, approvals),
  })
  await ports.sessionFileSystem.appendTextFile("manifest.json", PROFILE_MANIFEST)
  const selection: Selection = {
    ...selectionFor(["profile", "--install", "manifest.json"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions())
  try {
    await handle.start?.()
    assertEquals(indexes, [])
    assertEquals(approvals, [])
    assertEquals(ports.lines.includes("Installation cancelled."), true)
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: exige --profile para elegir el destino", async () => {
  const ports = basePorts({
    terminal: approvalTerminal("y"),
    extensionStore: profileStore([], []),
  })
  await ports.sessionFileSystem.appendTextFile("manifest.json", PROFILE_MANIFEST)
  const handle = await compose(
    registry,
    selectionFor(["profile", "--install", "manifest.json"]),
    ports,
    rootOptions(),
  )
  const error = launcherFailure(
    await assertRejects(async () => {
      await handle.start?.()
    }),
  )
  assertEquals(error.code, "usage")
  await handle.stop()
})

Deno.test("profile: retira un artefacto con confirmación", async () => {
  const indexes: string[] = []
  const approvals: DeploymentApproval[] = []
  const ports = basePorts({
    terminal: approvalTerminal("y"),
    extensionStore: profileStore(indexes, approvals),
  })
  const selection: Selection = {
    ...selectionFor(["profile", "--remove", "line_count"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions())
  try {
    await handle.start?.()
    assertEquals(indexes.length, 1)
    const record = JSON.parse(indexes[0]!) as Record<string, unknown>
    assertEquals(record.type, "remove")
    assertEquals(record.id, "line_count")
    assertEquals(ports.lines.includes('Removed line_count from profile "dev".'), true)
  } finally {
    await handle.stop()
  }
})

Deno.test("profile: exige exactamente uno de --install o --remove", async () => {
  const ports = basePorts({
    terminal: approvalTerminal("y"),
    extensionStore: profileStore([], []),
  })
  const selection: Selection = {
    ...selectionFor(["profile", "--install", "manifest.json", "--remove", "line_count"]),
    source: { kind: "profile", name: "dev", digest: "digest" },
  }
  const handle = await compose(registry, selection, ports, rootOptions())
  const error = launcherFailure(
    await assertRejects(async () => {
      await handle.start?.()
    }),
  )
  assertEquals(error.code, "usage")
  await handle.stop()
})
