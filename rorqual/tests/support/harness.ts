/**
 * Utilidades compartidas por los tests del harness.
 *
 * Viven fuera de los archivos `.test.ts` para que las pruebas de HTTP/SSE reutilicen el mismo
 * filesystem en memoria, el mismo LLM controlable y las mismas composiciones que las de la CLI.
 */
import type { Component, Context } from "../../src/contracts.ts"
import {
  approvalRoutesComponent,
  type ApprovalRule,
  approvalRulesRoutesComponent,
  type ApprovalRuleStore,
  carrierComponent,
  commandsComponent,
  coreCommandsComponent,
  eventsComponent,
  type HarnessEvent,
  healthComponent,
  jsonWireComponent,
  type Llm,
  llmProvider,
  type ModelRef,
  modelsProvider,
  type Principal,
  runManagerComponent,
  type ServeFn,
  type SessionConfig,
  type SessionFileSystem,
  sessionRoutesComponent,
  sessionStoreComponent,
  type SessionStoreOptions,
  sseComponent,
  type SseOptions,
  staticModels,
  type ToolDefinition,
  toolsProvider,
} from "../../mod.ts"
import "../../src/contracts.ts"

export const TEST_TOOLS: readonly ToolDefinition[] = [{
  name: "calculate",
  description: "Safe arithmetic",
  execute: () => 1,
}]

/** Ref del modelo falso compartido: el store la usa como default (M0a). */
export const TEST_MODEL: ModelRef = Object.freeze({ provider: "test", model: "test" })

/**
 * Providers compartidos: eventos, LLM, modelos y tools.
 *
 * Publica `models` además del `llm` directo: el store ya inyecta `models` (D275) y las pruebas que
 * montan una sesión de memoria siguen necesitando `llm` en la raíz.
 */
export async function installBase(
  ctx: Context,
  llm: Llm,
  events: Component = eventsComponent(),
): Promise<void> {
  const models = staticModels([{ ref: TEST_MODEL, llm }], { default: TEST_MODEL })
  const providers = [
    ctx.use(events),
    ctx.use(llmProvider(llm)),
    ctx.use(modelsProvider(models)),
    ctx.use(toolsProvider(TEST_TOOLS)),
  ]
  await Promise.all(providers.map((fiber) => fiber.await()))
}

/**
 * Sesiones y ejecuciones.
 *
 * Se separa de `installBase` para que un test pueda suscribirse a los eventos antes de que el
 * store recupere del disco y observe los avisos del arranque.
 */
export async function installStorage(
  ctx: Context,
  fileSystem: SessionFileSystem,
  options: Omit<SessionStoreOptions, "fileSystem"> = {},
): Promise<void> {
  const sessions = ctx.use(
    sessionStoreComponent({ directory: "sessions", fileSystem, model: TEST_MODEL, ...options }),
  )
  await sessions.await()
  const runs = ctx.use(runManagerComponent())
  await runs.await()
}

/** Base + sesiones: la composición que usan la mayoría de los tests interactivos. */
export async function installInteractive(
  ctx: Context,
  fileSystem: SessionFileSystem,
  llm: Llm,
): Promise<void> {
  await installBase(ctx, llm)
  await installStorage(ctx, fileSystem)
}

/**
 * Registro de comandos más los built-ins (M17), como los monta el modo `repl`.
 *
 * El bucle inyecta `commands`; una prueba que monte `cliComponent` necesita ambos.
 */
export async function installCliCommands(ctx: Context): Promise<void> {
  await ctx.use(commandsComponent()).await()
  await ctx.use(coreCommandsComponent()).await()
}

/** Transportes HTTP y SSE sin bind real: se ejercita `http.read` en proceso. */
export async function installHttp(
  ctx: Context,
  options: { serve?: ServeFn | null } = {},
  sseOptions: SseOptions = { heartbeatMs: false },
): Promise<void> {
  await ctx.use(jsonWireComponent()).await()
  await ctx.use(carrierComponent({ serve: options.serve ?? null })).await()
  await ctx.use(healthComponent()).await()
  await ctx.use(sessionRoutesComponent()).await()
  await ctx.use(approvalRoutesComponent()).await()
  await ctx.use(approvalRulesRoutesComponent()).await()
  await ctx.use(sseComponent(sseOptions)).await()
}

/** Principal admitido por quien llama a `read`: la admisión llega en la fase siguiente. */
export const TEST_PRINCIPAL: Principal = { kind: "bearer", id: "test-token" }

/** Lee una petición en proceso, como la misma URL por HTTP. */
export function readApi(ctx: Context, request: Request): Promise<Response> {
  return ctx.http.read(request, TEST_PRINCIPAL)
}

/** Petición contra el despachador del servidor, sin socket. */
export function api(path: string, init: RequestInit = {}, token?: string): Request {
  const headers = new Headers(init.headers)
  if (token !== undefined) headers.set("authorization", `Bearer ${token}`)
  return new Request(`http://harness.test${path}`, { ...init, headers })
}

/** Petición JSON contra el despachador. */
export function jsonApi(path: string, method: string, body: unknown, token?: string): Request {
  return api(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }, token)
}

/** Token compartido por las pruebas de los transportes. */
export const TEST_TOKEN = "test-token"

/** Crea una sesión por HTTP y devuelve su metadata. */
export async function createSession(ctx: Context): Promise<{ id: string; createdAt: string }> {
  const response = await readApi(ctx, api("/sessions", { method: "POST" }, TEST_TOKEN))
  if (response.status !== 201) throw new Error(`Expected 201, got ${response.status}`)
  return await response.json() as { id: string; createdAt: string }
}

/** LLM determinista que responde `answer:<último mensaje de usuario>`. */
export function echoLlm(): Llm {
  return {
    complete({ messages }) {
      const input = messages.filter((message) => message.role === "user").at(-1)?.content
      return Promise.resolve({ content: `answer:${input}` })
    },
  }
}

/** Espera al próximo evento de un tipo, con timeout para que un fallo no cuelgue el test. */
export function nextEvent(ctx: Context, type: HarnessEvent["type"]): Promise<HarnessEvent> {
  return withTimeout(
    new Promise<HarnessEvent>((resolve) => {
      const unsubscribe = ctx.events.subscribe((event) => {
        if (event.type !== type) return
        unsubscribe()
        resolve(event)
      })
    }),
  )
}

/** Carrera contra un reloj: convierte un cuelgue en un fallo visible. */
export async function withTimeout<T>(promise: Promise<T>, ms = 5000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** Composición de prueba: publica un agente falso y avisa cuándo se monta el árbol. */
export function fakeAgentComponent(onBuild: (config: SessionConfig) => void): Component {
  return {
    inject: ["session"],
    provide: ["agent"],
    apply: async function* (ctx, config) {
      onBuild(config as SessionConfig)
      yield ctx.provide("agent", {
        run: (input: string) => Promise.resolve(`fake:${input}`),
      })
    },
  }
}

/** LLM que no responde hasta que la ejecución en vuelo se cancela. */
export function blockingLlm(onStarted: () => void): Llm {
  return {
    complete({ signal }) {
      onStarted()
      return new Promise((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true })
      })
    },
  }
}

export class MemorySessionFileSystem implements SessionFileSystem {
  readonly #files = new Map<string, string>()

  ensureDirectory(_path: string): Promise<void> {
    return Promise.resolve()
  }

  listFiles(path: string): Promise<readonly string[]> {
    const prefix = `${path}/`
    return Promise.resolve(
      [...this.#files.keys()].filter((file) => file.startsWith(prefix)).map((file) =>
        file.slice(prefix.length)
      ),
    )
  }

  listDirectories(path: string): Promise<readonly string[]> {
    const prefix = `${path}/`
    const names = new Set<string>()
    for (const file of this.#files.keys()) {
      if (!file.startsWith(prefix)) continue
      const rest = file.slice(prefix.length)
      const slash = rest.indexOf("/")
      if (slash > 0) names.add(rest.slice(0, slash))
    }
    return Promise.resolve([...names].sort())
  }

  readTextFile(path: string): Promise<string | undefined> {
    return Promise.resolve(this.#files.get(path))
  }

  /** Contenido escrito hasta ahora, para comparar el `.jsonl` sin pasar por el store. */
  text(path: string): string | undefined {
    return this.#files.get(path)
  }

  appendTextFile(path: string, content: string): Promise<void> {
    this.#files.set(path, (this.#files.get(path) ?? "") + content)
    return Promise.resolve()
  }

  rename(from: string, to: string): Promise<boolean> {
    const content = this.#files.get(from)
    if (content === undefined) return Promise.resolve(false)
    this.#files.delete(from)
    this.#files.set(to, content)
    return Promise.resolve(true)
  }

  remove(path: string): Promise<void> {
    this.#files.delete(path)
    return Promise.resolve()
  }
}

/** Simula un archivo que aparece al listar pero ya no existe al leer (ventana TOCTOU). */
export class GhostFileSystem extends MemorySessionFileSystem {
  override listFiles(_path: string): Promise<readonly string[]> {
    return Promise.resolve(["ghost.jsonl"])
  }
}

/**
 * Almacén de reglas de aprobación en memoria, con ids y fecha deterministas.
 *
 * `failAdd`/`failList` permiten probar el fallo cerrado: un almacén que no responde no autoriza
 * nada y una regla que no se puede guardar no se finge.
 */
export class MemoryRuleStore implements ApprovalRuleStore {
  readonly rules = new Map<string, ApprovalRule>()
  failAdd = false
  failList = false
  #next = 0

  list(): Promise<readonly ApprovalRule[]> {
    if (this.failList) return Promise.reject(new Error("rule store unavailable"))
    return Promise.resolve([...this.rules.values()])
  }

  add(input: Omit<ApprovalRule, "id" | "createdAt">): Promise<ApprovalRule> {
    if (this.failAdd) return Promise.reject(new Error("rule store unavailable"))
    const rule: ApprovalRule = {
      id: `rule-${++this.#next}`,
      ...input,
      createdAt: "2026-10-01T00:00:00.000Z",
    }
    this.rules.set(rule.id, rule)
    return Promise.resolve(rule)
  }

  revoke(id: string): Promise<boolean> {
    return Promise.resolve(this.rules.delete(id))
  }
}
