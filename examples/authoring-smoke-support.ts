/**
 * Base común de los smokes de autoría.
 *
 * Monta la composición `creator` con el store real de Deno sobre un home temporal, siembra el
 * perfil, arranca un run con un proveedor real y exige el recorrido completo: `build_extension`,
 * `install_extension`, recarga y ejecución de la tool. Lo específico de cada smoke —el prompt, los
 * archivos del workspace y la comprobación de la tool— lo pone quien llama.
 *
 * No forma parte de `deno task verify`: gasta tokens, necesita red y no es determinista.
 */
import { Context } from "@rorqual/harness"
import {
  type ApprovalService,
  creatorComposition,
  eventsComponent,
  modelsProvider,
  openAiCompatibleLlm,
  runManagerComponent,
  sessionStoreComponent,
  staticModels,
  toolsProvider,
} from "@rorqual/harness"
import {
  denoExtensionStore,
  denoFileSystem,
  denoPathPort,
  denoSessionFileSystem,
} from "@rorqual/platform-deno"

/** Lo que el smoke específico usa para comprobar la tool que acaba de montarse. */
export interface AuthoringSmokeVerification {
  readonly execute: (input: unknown) => Promise<unknown>
  readonly log: (line: string) => void
}

export interface AuthoringSmokeOptions {
  /** Nombre del smoke; también nombra el directorio `.scratch/<name>-smoke-*`. */
  readonly name: string
  /** Prompt que recibe el modelo. */
  readonly prompt: string
  /** Tool que debe aparecer tras la recarga. */
  readonly tool: string
  /** Archivos que se escriben en el workspace antes del run, por ruta relativa. */
  readonly files?: Readonly<Record<string, string>>
  /** Comprobación específica: recibe la tool ya montada y el logger del smoke. */
  readonly verify: (verification: AuthoringSmokeVerification) => Promise<void>
}

const TIMEOUT_MS = 180_000
const SEPARATOR = Deno.build.os === "windows" ? "\\" : "/"
const join = (...parts: string[]): string => parts.join(SEPARATOR)

export async function runAuthoringSmoke(options: AuthoringSmokeOptions): Promise<void> {
  const apiKey = Deno.env.get("OPENAI_API_KEY")
  const model = Deno.env.get("OPENAI_MODEL")
  if (!apiKey || !model) {
    console.error("Set OPENAI_API_KEY and OPENAI_MODEL before running this smoke")
    Deno.exit(1)
  }
  const baseUrl = Deno.env.get("OPENAI_BASE_URL")

  await Deno.mkdir(".scratch", { recursive: true })
  const root = await Deno.makeTempDir({ dir: ".scratch", prefix: `${options.name}-smoke-` })
  const home = join(root, "home")
  const workspace = join(root, "workspace")
  const profileDirectory = join(home, "profiles", "creator")
  await Deno.mkdir(profileDirectory, { recursive: true })
  await Deno.mkdir(workspace, { recursive: true })
  // El perfil existe para que install_extension actualice la declaración y no solo el índice.
  await Deno.writeTextFile(
    join(profileDirectory, "profile.json"),
    `${JSON.stringify({ v: 2, plugins: [{ id: "creator" }], mode: "repl" }, null, 2)}\n`,
  )
  for (const [path, content] of Object.entries(options.files ?? {})) {
    const target = join(workspace, path.replaceAll("/", SEPARATOR))
    const parent = target.slice(0, target.lastIndexOf(SEPARATOR))
    if (parent.length > 0) await Deno.mkdir(parent, { recursive: true })
    await Deno.writeTextFile(target, content)
  }

  const logLines: string[] = []
  const log = (line: string): void => {
    logLines.push(line)
    console.log(line)
  }

  log(`[smoke] ${options.name}`)
  log(`[smoke] home temporal: ${home}`)
  log(`[smoke] workspace temporal: ${workspace}`)
  log(`[smoke] perfil: ${join(profileDirectory, "profile.json")}`)
  log(`[smoke] modelo: ${model}`)
  log(`[smoke] endpoint: ${baseUrl ?? "https://api.openai.com/v1 (default)"}`)

  const ctx = Context.create()
  let timer: ReturnType<typeof setInterval> | undefined
  try {
    await ctx.use(eventsComponent()).await()
    const ref = { provider: "smoke", model } as const
    await ctx.use(modelsProvider(staticModels(
      [{
        ref,
        llm: openAiCompatibleLlm({
          apiKey,
          model,
          ...(baseUrl === undefined ? {} : { baseUrl }),
        }),
      }],
      { default: ref },
    ))).await()
    await ctx.use(toolsProvider([])).await()

    const entry = creatorComposition({
      workspace,
      fileSystem: denoFileSystem,
      pathPort: denoPathPort,
      extensionStore: denoExtensionStore({ home }),
      instructions: false,
      skills: false,
    })
    await ctx.use(sessionStoreComponent({
      directory: join(home, "sessions"),
      workspace,
      fileSystem: denoSessionFileSystem,
      model: ref,
      profile: "creator",
      composition: entry.build({}).map((node) => node.component),
    })).await()
    await ctx.use(runManagerComponent()).await()

    const session = await ctx.sessionStore.create()
    const approval = session.service("approval") as ApprovalService | undefined
    if (approval === undefined) throw new Error("the session did not mount the approval service")

    // Aprobación automática: el smoke representa a la persona que pulsa "allow" en cada tarjeta.
    timer = setInterval(() => {
      try {
        for (const request of approval.pending()) {
          approval.resolve(request.id, { outcome: "allowed" })
        }
      } catch {
        // La recarga puede desmontar el servicio mientras el intervalo sigue vivo; el run ya cerró.
      }
    }, 50)

    let resolveReloaded: () => void = () => {}
    const reloaded = new Promise<void>((resolve) => {
      resolveReloaded = resolve
    })
    ctx.events.subscribe((event) => {
      if (event.type === "session.reloaded") resolveReloaded()
    })

    log("[smoke] arrancando el run; el modelo puede tardar varios minutos")
    const run = await ctx.runManager.start(session.id, options.prompt)
    const result = await withTimeout(run.done, TIMEOUT_MS)
    if (timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
    log(`[smoke] run: ${result.status}${result.error ? ` (${result.error})` : ""}`)
    if (result.answer !== undefined) log(`[assistant] ${result.answer}`)

    log("[trace] transcripción:")
    const transcript: string[] = []
    const current = ctx.sessionStore.mounted(session.id) ?? session
    for (const message of current.session.messages()) {
      const calls = message.toolCalls?.map((call) => `${call.name}(${JSON.stringify(call.input)})`)
        .join(", ")
      const label = message.name === undefined ? message.role : `${message.role}:${message.name}`
      const line = `  [${label}] ${message.content || "(sin texto)"}${calls ? ` | ${calls}` : ""}`
      transcript.push(line)
      log(line)
    }
    await Deno.writeTextFile(join(root, "transcript.txt"), `${transcript.join("\n")}\n`)

    const installed = await lastInstall(home)
    if (installed === undefined) {
      throw new Error(
        "the model did not install an extension; the transcript above is the diagnostic",
      )
    }
    const entryPath = join(home, "extensions", "objects", installed.hash, "mod.js")
    await Deno.stat(entryPath)
    log(`[smoke] instalado: ${installed.id}@${installed.hash}`)
    log(`[smoke] objeto: ${entryPath}`)
    log(`[smoke] índice: ${join(home, "profiles", "creator", "extensions", "index.jsonl")}`)

    await withTimeout(reloaded, 10_000).catch(() => {
      throw new Error(
        "session.reloaded did not arrive; the install was written but the session was not remounted",
      )
    })
    const mounted = ctx.sessionStore.mounted(session.id)
    if (mounted === undefined) throw new Error("the session is not mounted after the reload")
    const names = mounted.tools.list().map((tool) => tool.name)
    log(`[smoke] tools tras la recarga: ${names.join(", ") || "(ninguna)"}`)
    if (!names.includes(options.tool)) {
      throw new Error(
        `${options.tool} did not mount after the reload; the transcript is the diagnostic`,
      )
    }
    await options.verify({
      execute: (input) => mounted.tools.execute(options.tool, input),
      log,
    })
    log(`[smoke] ok: la extensión se instaló, se recargó y ${options.tool} respondió`)
  } catch (error) {
    log(`[smoke] error: ${error instanceof Error ? error.message : String(error)}`)
    throw error
  } finally {
    if (timer !== undefined) clearInterval(timer)
    await ctx.fiber.dispose()
    log(`[smoke] artefactos conservados en ${root}`)
    try {
      await Deno.stat(join(root, "transcript.txt"))
      log(`[smoke] transcripción: ${join(root, "transcript.txt")}`)
    } catch {
      // El run no llegó a producir transcripción; el resto del diagnóstico sigue en root.
    }
    const smokeLog = join(root, "smoke.log")
    try {
      await Deno.writeTextFile(smokeLog, `${logLines.join("\n")}\n`)
      console.log(`[smoke] log: ${smokeLog}`)
    } catch {
      console.error(`[smoke] no se pudo escribir el log en ${smokeLog}`)
    }
  }
}

interface InstalledRecord {
  readonly id: string
  readonly hash: string
}

/** Último `install` del índice del perfil, o `undefined` si el modelo no llegó a instalar. */
async function lastInstall(home: string): Promise<InstalledRecord | undefined> {
  const path = join(home, "profiles", "creator", "extensions", "index.jsonl")
  let text: string
  try {
    text = await Deno.readTextFile(path)
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return undefined
    throw error
  }
  const records: InstalledRecord[] = []
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue
    const record = JSON.parse(line) as { type?: string; id?: string; hash?: string }
    if (record.type === "install" && record.id !== undefined && record.hash !== undefined) {
      records.push({ id: record.id, hash: record.hash })
    }
  }
  return records.at(-1)
}

/** Carrera contra reloj: un modelo colgado no deja el smoke vivo para siempre. */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timed out after ${ms} ms`)), ms)
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
