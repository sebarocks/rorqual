/** Puertos y datos de despliegue falsos para las pruebas del lanzador. */
import { type Llm, staticModels } from "@rorqual/harness"
import type {
  CredentialFileSystem,
  ProfileReader,
  ServeFn,
  SessionFileSystem,
  StdinPort,
  TerminalPort,
} from "@rorqual/harness"
import type { LauncherPorts, RootOptions } from "../../src/contracts.ts"

/** Filesystem de sesiones en memoria: suficiente para `restore`, `create` y `append`. */
export function memoryFileSystem(): SessionFileSystem {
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

/**
 * Filesystem de credenciales en memoria.
 *
 * `files` queda expuesto para que una prueba compruebe el contenido del almacén sin abrir el home
 * real; el puerto cumple el contrato de `writePrivateFile` (publicación de todo el contenido).
 */
export function memoryCredentialFileSystem(): CredentialFileSystem & {
  readonly files: Map<string, string>
} {
  const files = new Map<string, string>()
  return {
    files,
    ensureDirectory: () => Promise.resolve(),
    readTextFile: (path) => Promise.resolve(files.get(path)),
    writePrivateFile: (path, content) => {
      files.set(path, content)
      return Promise.resolve()
    },
    remove: (path) => Promise.resolve(void files.delete(path)),
  }
}

/** LLM de eco: responde el último mensaje de usuario; no usa red. */
export function echoLlm(): Llm {
  return {
    complete: ({ messages }) => {
      const input = messages.filter((message) => message.role === "user").at(-1)?.content ?? ""
      return Promise.resolve({ content: `eco: ${input}` })
    },
  }
}

/**
 * Datos de despliegue por defecto: LLM de eco, sin tools y con la composición de sesión estándar.
 *
 * Acepta `llm` porque las pruebas siguen pensando en un `Llm` y no en una ref: el ayudante lo
 * envuelve en `staticModels` con la ref `fake:fake` (M0a). Un `models` explícito gana.
 */
export function rootOptions(
  overrides: Partial<RootOptions> & { readonly llm?: Llm } = {},
): RootOptions {
  const { llm, ...rest } = overrides
  const ref = { provider: "fake", model: "fake" } as const
  return {
    models: staticModels([{ ref, llm: llm ?? echoLlm() }], { default: ref }),
    tools: [],
    ...rest,
  }
}

/** Puertos base con salida capturada, para inspeccionar lo que imprime el lanzador. */
export function basePorts(
  overrides: Partial<LauncherPorts> = {},
): LauncherPorts & { readonly lines: string[] } {
  const lines: string[] = []
  return {
    sessionFileSystem: memoryFileSystem(),
    workspace: "/workspace",
    home: "/home/tester/.rorqual",
    pathStyle: "posix",
    ...overrides,
    output: overrides.output ?? ((line: string) => void lines.push(line)),
    lines,
  }
}

/**
 * Lector de perfiles en memoria.
 *
 * El lanzador no lee archivos: el lector es un puerto, así que las pruebas fijan el texto y el
 * orden como datos y no dependen del home real.
 */
export function fakeProfiles(
  files: Readonly<Record<string, string>>,
): ProfileReader & { readonly calls: string[] } {
  const calls: string[] = []
  return {
    calls,
    read(name) {
      calls.push(`read:${name}`)
      return Promise.resolve(files[name])
    },
    list() {
      calls.push("list")
      return Promise.resolve(Object.keys(files).sort())
    },
  }
}

/** Entrada de líneas guionizada. */
export function scriptedStdin(lines: readonly string[]): StdinPort {
  return () =>
    (async function* () {
      for (const line of lines) yield line
    })()
}

/** Terminal guionizado: registra los prompts y entrega las líneas en orden. */
export function scriptedTerminal(
  lines: readonly string[],
  options: {
    readonly interactive?: boolean
    readonly columns?: number
    readonly facts?: Readonly<Record<string, string>>
  } = {},
): TerminalPort & { readonly prompts: string[] } {
  const prompts: string[] = []
  let next = 0
  return {
    interactive: options.interactive ?? true,
    ...(options.columns === undefined ? {} : { columns: options.columns }),
    facts(names) {
      const facts: Record<string, string> = {}
      for (const name of names) {
        const value = options.facts?.[name]
        if (value !== undefined) facts[name] = value
      }
      return facts
    },
    ask(prompt) {
      prompts.push(prompt)
      const line = lines[next++]
      return Promise.resolve(line)
    },
    prompts,
  }
}

/** `serve` falso: guarda el handler por puerto y no abre sockets. */
export interface FakeServe {
  readonly serve: ServeFn
  readonly calls: { readonly hostname: string; readonly port: number }[]
  fetch(port: number, request: Request): Promise<Response>
}

export function fakeServe(): FakeServe {
  const handlers = new Map<number, (request: Request) => Promise<Response>>()
  const calls: { hostname: string; port: number }[] = []
  const serve: ServeFn = (options, handler) => {
    calls.push({ hostname: options.hostname, port: options.port })
    handlers.set(options.port, handler)
    queueMicrotask(() => options.onListen?.({ hostname: options.hostname, port: options.port }))
    return { shutdown: () => Promise.resolve() }
  }
  return {
    serve,
    calls,
    fetch(port, request) {
      const handler = handlers.get(port)
      if (handler === undefined) throw new Error(`no server on port ${port}`)
      return handler(request)
    },
  }
}

/** Token impreso por `serve` cuando no recibe `--token`. */
export function printedToken(lines: readonly string[]): string | undefined {
  const line = lines.find((candidate) => candidate.startsWith("Rorqual HTTP token: "))
  return line?.slice("Rorqual HTTP token: ".length)
}
