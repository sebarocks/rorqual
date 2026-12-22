/**
 * Contrato de modos de un arnés (M15).
 *
 * La prueba de portabilidad que antes daban los ejemplos: cada host registra este contrato y se
 * comprueba que **todos los modos montan** con puertos falsos, que los fallos cerrados nombran el
 * host y que la selección no filtra secretos. No abre sockets ni escribe archivos.
 */
import { assert, assertEquals } from "./assert.ts"
import {
  compose,
  type Harness,
  launch,
  LauncherError,
  type LauncherPorts,
  type ModeRegistry,
  parse,
  type RootOptions,
  type Selection,
} from "@rorqual/launcher"
import { staticModels } from "@rorqual/harness"
import type {
  ContainmentEnforcement,
  ExecutionMode,
  ExtensionStore,
  ExtensionStoreFactory,
  Llm,
  LlmRequest,
  ProfileReader,
  SandboxBackend,
  ServeFn,
  SessionFileSystem,
  StdinPort,
  TerminalPort,
} from "@rorqual/harness"

/** Un arnés listo para el contrato: su nombre y su registro de modos. */
export interface ModeProbe<P extends LauncherPorts> {
  readonly host: string
  readonly harness: Harness<P>
}

/** Registra una prueba en el runtime: `Deno.test`, `node:test` o `bun:test`. */
export type Register = (name: string, fn: () => void | Promise<void>) => void

/** Ejecuta el contrato de modos contra el arnés indicado. */
export function runModesContract<P extends LauncherPorts>(
  probe: ModeProbe<P>,
  register: Register,
): void {
  const host = probe.host
  const modes = probe.harness.modes
  const root = fakeRoot()
  const driver = () => {
    throw new Error("the driver must not run in the modes contract")
  }

  register(
    `${host}: el registro declara acp, ask, profile, repl, serve, web-basic y web-a2ui con assets`,
    () => {
      const acp = modes.get("acp")
      const ask = modes.get("ask")
      const profile = modes.get("profile")
      const repl = modes.get("repl")
      const serve = modes.get("serve")
      const webBasic = modes.get("web-basic")
      const webA2ui = modes.get("web-a2ui")
      if (
        acp === undefined || ask === undefined || profile === undefined || repl === undefined ||
        serve === undefined || webBasic === undefined || webA2ui === undefined
      ) {
        throw new Error(
          "the registry must declare acp, ask, profile, repl, serve, web-basic and web-a2ui",
        )
      }
      assert(acp.components({}).length > 0, "acp must declare at least one component")
      assert(ask.components({}).length === 0, "ask must not mount components")
      assert(profile.components({}).length === 0, "profile must not mount components")
      assert(repl.components({}).length > 0, "repl must declare at least one component")
      assert(serve.components({}).length > 0, "serve must declare at least one component")
      assert(webBasic.components({}).length > 0, "web-basic must declare at least one component")
      assert(webA2ui.components({}).length > 0, "web-a2ui must declare at least one component")
      // Los clientes web van incluidos en los arneses CLI (D317).
      assert(probe.harness.ports.assets !== undefined, "the harness must publish the assets port")
    },
  )

  register(`${host}: acp falla cerrado sin stdin`, async () => {
    const ports = fakePorts(host)
    // El modo vive de la entrada del editor: sin `stdin` no hay protocolo que hablar.
    const withoutStdin = { ...ports, stdin: undefined }
    let failure: unknown
    try {
      await compose(
        modes,
        selectionFor(["acp"], modes),
        withoutStdin as unknown as P,
        root,
      )
    } catch (error) {
      failure = error
    }
    assert(
      failure instanceof LauncherError && failure.code === "missing_port",
      "acp must fail closed without the stdin port",
    )
  })

  register(`${host}: todos los modos montan con puertos falsos y stop es idempotente`, async () => {
    for (const name of modes.keys()) {
      const selection = selectionFor([name], modes)
      const ports = fakePorts(host)
      const handle = await compose(modes, selection, ports as unknown as P, root)
      await handle.stop()
      await handle.stop()
    }
  })

  register(`${host}: ask lee una pregunta y responde sin tools`, async () => {
    const ports = fakePorts(host)
    const lines: string[] = []
    const prompts: string[] = []
    let request: LlmRequest | undefined
    ports.output = (line: string) => void lines.push(line)
    ports.terminal = {
      interactive: true,
      columns: 100,
      facts: (names) => {
        const facts: Record<string, string> = {}
        if (names.includes("os")) facts.os = "linux"
        if (names.includes("shell")) facts.shell = "bash"
        return facts
      },
      ask: (prompt) => {
        prompts.push(prompt)
        return Promise.resolve("¿cómo veo los archivos ocultos?")
      },
    }
    const askRoot = fakeRoot({
      llm: {
        complete: (input) => {
          request = input
          return Promise.resolve({ content: "usa `ls -a`" })
        },
      },
    })
    const handle = await compose(
      modes,
      selectionFor(["ask"], modes),
      ports as unknown as P,
      askRoot,
    )
    await handle.start?.()
    assertEquals(request?.tools.length, 0)
    assertEquals(request?.messages[0]?.role, "system")
    assert(
      request?.messages[0]?.content.includes("os=linux") === true,
      "the system prompt must carry the allowlisted facts",
    )
    assertEquals(prompts, ["Terminal> "])
    assertEquals(lines, ["usa `ls -a`"])
    await handle.stop()
  })

  register(
    `${host}: serve con serve: null no hace bind y atiende por http.read`,
    async () => {
      const selection = selectionFor(["serve", "--anonymous"], modes)
      const ports = fakePorts(host)
      ports.serve = null
      const handle = await compose(modes, selection, ports as unknown as P, root)
      const health = await handle.ctx.http.read(new Request("http://rorqual.test/health"))
      assertEquals(health.status, 200)
      await handle.stop()
    },
  )

  register(`${host}: --show imprime la selección y no monta`, async () => {
    const lines = outputLines()
    const ports = fakePorts(host)
    ports.output = (line: string) => void lines.push(line)
    const code = await launch({
      host,
      argv: ["--show", "serve"],
      version: "0.1.0",
      ports: ports as unknown as P,
      root,
      registry: modes,
      driver,
    })
    assertEquals(code, 0)
    const text = lines.join("\n")
    assert(text.includes("modo: serve"), "the selection must name the mode")
    assert(
      text.includes(
        "componentes: wire, trust, cors, identity, access, limits, observe, http, health, sessions, approvals, rules, profile-extensions, sse",
      ),
      "the show output must list the components",
    )
  })

  register(`${host}: --show redacta el token`, async () => {
    const lines = outputLines()
    const ports = fakePorts(host)
    ports.output = (line: string) => void lines.push(line)
    const code = await launch({
      host,
      argv: ["--show", "serve", "--token", "s3cr3t"],
      version: "0.1.0",
      ports: ports as unknown as P,
      root,
      registry: modes,
      driver,
    })
    assertEquals(code, 0)
    const text = lines.join("\n")
    assert(text.includes("<redactado>"), "the secret must be redacted")
    assert(!text.includes("s3cr3t"), "the secret must not be printed")
  })

  register(`${host}: un modo desconocido y una ejecución inválida son errores de uso`, async () => {
    const lines = outputLines()
    const ports = fakePorts(host)
    ports.output = (line: string) => void lines.push(line)
    assertEquals(
      await launch({
        host,
        argv: ["nope"],
        version: "0.1.0",
        ports: ports as unknown as P,
        root,
        registry: modes,
        driver,
      }),
      2,
    )
    assert(lines.join("\n").includes(`${host}:`), "the usage error must name the host")
    lines.length = 0
    assertEquals(
      await launch({
        host,
        argv: ["repl", "--execution-mode", "nope"],
        version: "0.1.0",
        ports: ports as unknown as P,
        root,
        registry: modes,
        driver,
      }),
      2,
    )
    assertEquals(lines.join("\n").includes(`${host}:`), true)
  })

  register(`${host}: los puertos ausentes fallan cerrados nombrando host y modo`, async () => {
    const lines = outputLines()
    const portless = fakePorts(host)
    portless.output = (line: string) => void lines.push(line)
    portless.stdin = undefined
    assertEquals(
      await launch({
        host,
        argv: ["repl"],
        version: "0.1.0",
        ports: portless as unknown as P,
        root,
        registry: modes,
        driver,
      }),
      1,
    )
    const text = lines.join("\n")
    assert(text.includes(`${host}:`), "the composition error must name the host")
    assert(text.includes("repl"), "the composition error must name the mode")
    assert(text.includes("stdin"), "the composition error must name the port")

    lines.length = 0
    const withoutTerminal = fakePorts(host)
    withoutTerminal.output = (line: string) => void lines.push(line)
    withoutTerminal.terminal = undefined
    assertEquals(
      await launch({
        host,
        argv: ["ask"],
        version: "0.1.0",
        ports: withoutTerminal as unknown as P,
        root,
        registry: modes,
        driver,
      }),
      1,
    )
    const terminalText = lines.join("\n")
    assert(terminalText.includes(`${host}:`), "the composition error must name the host")
    assert(terminalText.includes("ask"), "the composition error must name the mode")
    assert(terminalText.includes("terminal"), "the composition error must name the port")
  })

  register(`${host}: --profile lee el home y --show registra el origen`, async () => {
    const lines = outputLines()
    const ports = fakePorts(host)
    ports.output = (line: string) => void lines.push(line)
    const code = await launch({
      host,
      argv: ["--show", "repl", "--profile", "dev"],
      version: "0.1.0",
      ports: ports as unknown as P,
      root,
      registry: modes,
      driver,
      profiles: fakeProfiles(),
    })
    assertEquals(code, 0)
    assert(
      lines.join("\n").includes("origen: perfil dev@"),
      "the show output must name the profile and its digest",
    )
  })

  register(`${host}: una composición que el despliegue no registra falla cerrada`, async () => {
    const lines = outputLines()
    const ports = fakePorts(host)
    ports.output = (line: string) => void lines.push(line)
    assertEquals(
      await launch({
        host,
        argv: ["--show", "repl", "--profile", "rich"],
        version: "0.1.0",
        ports: ports as unknown as P,
        root,
        registry: modes,
        driver,
        profiles: fakeProfiles({
          rich: '{"v":2,"plugins":[{"id":"capabilities"}]}',
        }),
      }),
      2,
    )
    assert(
      lines.join("\n").includes("unknown composition"),
      "the error must name the unknown composition",
    )
  })

  register(`${host}: un perfil ausente y --list-profiles fallan con nombre`, async () => {
    const lines = outputLines()
    const ports = fakePorts(host)
    ports.output = (line: string) => void lines.push(line)
    assertEquals(
      await launch({
        host,
        argv: ["repl", "--profile", "nope"],
        version: "0.1.0",
        ports: ports as unknown as P,
        root,
        registry: modes,
        driver,
        profiles: fakeProfiles(),
      }),
      2,
    )
    assert(lines.join("\n").includes("available: dev"), "the error must list the profiles")

    lines.length = 0
    assertEquals(
      await launch({
        host,
        argv: ["--list-profiles"],
        version: "0.1.0",
        ports: ports as unknown as P,
        root,
        registry: modes,
        driver,
        profiles: fakeProfiles(),
      }),
      0,
    )
    assert(lines.join("\n").includes("dev"), "the list must name the profile")
  })

  register(`${host}: una selección de versión desconocida se rechaza`, async () => {
    const selection = { ...selectionFor(["serve"], modes), v: 3 } as unknown as Selection
    let failure: unknown
    try {
      await compose(modes, selection, fakePorts(host) as unknown as P, root)
    } catch (error) {
      failure = error
    }
    if (!(failure instanceof LauncherError)) {
      throw new Error("the selection must fail with a LauncherError")
    }
    assertEquals(failure.code, "invalid_selection")
  })

  register(`${host}: el techo de ejecución se aplica con bearer y con cookie (D324)`, async () => {
    const backend: SandboxBackend = {
      name: "fake",
      probeCommand: () => ({ command: "fake-probe", args: [] }),
      enforcement: (mode: ExecutionMode): ContainmentEnforcement | undefined =>
        mode === "full" ? "none" : "full",
      denialSignatures: [],
      confine: (spec) => ({ command: spec.command, args: spec.args }),
    }
    const cappedRoot = fakeRoot({ containment: backend })
    const token = "token-de-prueba"
    for (
      const [mode, useCookie] of [["serve", false], ["web-basic", true]] as const
    ) {
      const ports = fakePorts(host)
      const capture = capturingServe()
      ports.serve = capture.serve
      const parsed = parse([
        mode,
        "--token",
        token,
        "--max-execution-mode",
        "workspace-write",
      ], modes)
      if (parsed.kind !== "selection") throw new Error("expected a selection")
      const handle = await compose(
        modes,
        parsed.selection,
        ports as unknown as P,
        cappedRoot,
        parsed.secrets,
      )
      try {
        const auth: Record<string, string> = useCookie
          ? { cookie: `rorqual_token=${token}` }
          : { authorization: `Bearer ${token}` }
        const modesResponse = await capture.request(
          new Request("http://127.0.0.1/execution-modes", { headers: auth }),
        )
        assertEquals(modesResponse.status, 200)
        const report = await modesResponse.json() as {
          default: string
          ceiling: string
          modes: Array<{ mode: string; available: boolean }>
        }
        assertEquals(report.default, "workspace-write")
        assertEquals(report.ceiling, "workspace-write")
        assertEquals(
          report.modes.find((entry) => entry.mode === "full")?.available,
          false,
        )

        const rejected = await capture.request(
          new Request("http://127.0.0.1/sessions", {
            method: "POST",
            headers: { ...auth, "content-type": "application/json" },
            body: JSON.stringify({ mode: "full" }),
          }),
        )
        assertEquals(rejected.status, 403)
        const rejectedBody = await rejected.json() as { error: { code: string } }
        assertEquals(rejectedBody.error.code, "mode_exceeds_ceiling")
      } finally {
        await handle.stop()
      }
    }
  })
}

function selectionFor<P extends LauncherPorts>(
  argv: readonly string[],
  modes: ModeRegistry<P>,
): Selection {
  const parsed = parse(argv, modes)
  if (parsed.kind !== "selection") throw new Error(`expected a selection, got ${parsed.kind}`)
  return parsed.selection
}

interface FakePorts {
  sessionFileSystem?: SessionFileSystem
  workspace?: string
  home?: string
  pathStyle?: "posix" | "win32"
  output?: (line: string) => void
  stdin?: StdinPort
  terminal?: TerminalPort
  serve?: ServeFn | null
  assets?: (request: Request) => Promise<Response>
  extensionStore?: ExtensionStoreFactory
}

function outputLines(): string[] {
  return []
}

function fakePorts(host: string): FakePorts {
  return {
    sessionFileSystem: memoryFileSystem(),
    workspace: `/tmp/rorqual-${host}`,
    home: `/tmp/rorqual-home-${host}`,
    pathStyle: "posix",
    output: () => undefined,
    extensionStore: fakeExtensionStore(),
    stdin: scriptedStdin([]),
    terminal: fakeTerminal(),
    serve: fakeServe(),
    assets: () => Promise.resolve(new Response("<html>shell</html>")),
  }
}

/** Lector de perfiles falso: el contrato no toca el home del host. */
function fakeProfiles(extra: Readonly<Record<string, string>> = {}): ProfileReader {
  const files = new Map<string, string>([
    ["dev", '{"v":2,"plugins":[{"id":"minimal"}]}'],
    ...Object.entries(extra),
  ])
  return {
    read: (name) => Promise.resolve(files.get(name)),
    list: () => Promise.resolve([...files.keys()].sort()),
  }
}

/** Raíz falsa: acepta un `llm` y lo envuelve en `models` con la ref `fake:fake` (M0a). */
function fakeRoot(overrides: Partial<RootOptions> & { readonly llm?: Llm } = {}): RootOptions {
  const { llm, ...rest } = overrides
  const ref = { provider: "fake", model: "fake" } as const
  return {
    models: staticModels(
      [{ ref, llm: llm ?? { complete: () => Promise.resolve({ content: "contrato" }) } }],
      { default: ref },
    ),
    tools: [],
    ...rest,
  }
}

function scriptedStdin(lines: readonly string[]): StdinPort {
  return () =>
    (async function* () {
      for (const line of lines) yield line
    })()
}

function fakeTerminal(): TerminalPort {
  return {
    interactive: false,
    facts: () => ({}),
    ask: () => Promise.resolve(undefined),
  }
}

function fakeServe(): ServeFn {
  return () => ({ shutdown: () => Promise.resolve() })
}

/** Servidor falso que guarda el handler para ejercitar el pipeline de admisión real. */
function capturingServe(): {
  readonly serve: ServeFn
  readonly request: (request: Request) => Promise<Response>
} {
  let handler: ((request: Request) => Promise<Response>) | undefined
  return {
    serve: (_options, next) => {
      handler = next
      return { shutdown: () => Promise.resolve() }
    },
    request: (request) => {
      if (handler === undefined) throw new Error("the fake server did not receive a handler")
      return handler(request)
    },
  }
}

function memoryFileSystem(): SessionFileSystem {
  const files = new Map<string, string>()
  return {
    ensureDirectory: () => Promise.resolve(),
    listFiles: (directory) =>
      Promise.resolve(
        [...files.keys()]
          .filter((path) => path.startsWith(`${directory}/`))
          .map((path) => path.slice(directory.length + 1))
          .filter((name) => !name.includes("/")),
      ),
    listDirectories: (directory) =>
      Promise.resolve(
        [...files.keys()]
          .filter((path) => path.startsWith(`${directory}/`))
          .map((path) => path.slice(directory.length + 1))
          .filter((name) => name.includes("/"))
          .map((name) => name.split("/")[0])
          .filter((name, index, all) => all.indexOf(name) === index)
          .sort(),
      ),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    appendTextFile: (path, content) => {
      files.set(path, (files.get(path) ?? "") + content)
      return Promise.resolve()
    },
    rename: (from, to) => {
      const content = files.get(from)
      if (content === undefined) return Promise.resolve(false)
      files.delete(from)
      files.set(to, content)
      return Promise.resolve(true)
    },
    remove: (path) => Promise.resolve(void files.delete(path)),
  }
}

/** Store falso para que el modo `profile` monte: el contrato no escribe en el home. */
function fakeExtensionStore(): ExtensionStoreFactory {
  const store: ExtensionStore = {
    readIndex: () => Promise.resolve(undefined),
    appendIndex: () => Promise.resolve(),
    readClosure: () => Promise.resolve(undefined),
    writeClosure: () => Promise.resolve(),
    readDeclaration: () => Promise.resolve(undefined),
    writeDeclaration: () => Promise.resolve(),
    removeAll: () => Promise.resolve(),
  }
  return {
    forProfile: () => store,
    objects: {
      putTree: () => Promise.reject(new Error("unused")),
      readTree: () => Promise.resolve(undefined),
      entryUrl: () => "mem://unused/mod.js",
      list: () => Promise.resolve([]),
      removeTree: () => Promise.resolve(),
    },
    profiles: () => Promise.resolve([]),
    recordProfileApproval: () => Promise.resolve(),
    writeProfileDescriptor: () => Promise.resolve(),
  }
}
