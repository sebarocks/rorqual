/**
 * Smoke real del modo `acp` (M21.1).
 *
 * Arranca el bin de Deno como lo haría un editor —proceso hijo con `stdin`/`stdout` de tubería— y le
 * habla JSON-RPC crudo. Lo que se prueba no es la lógica del protocolo (tiene sus propias pruebas):
 * es que el canal real del host, con su `console.log` y su lector de líneas, no contamina `stdout`,
 * que el proceso cierra limpio con EOF y que el `cwd` del editor se valida contra el workspace.
 *
 * Con `OPENAI_API_KEY` y `OPENAI_MODEL` en el entorno hace además un turno real; sin ellos se salta
 * esa parte y el smoke sigue verificando el resto.
 *
 *   deno run --allow-run --allow-read --allow-write --allow-env examples/acp-smoke.ts
 */
const bin = new URL("../hosts/deno/bin.ts", import.meta.url)
const workspace = Deno.cwd()
const sessions = await Deno.makeTempDir({ prefix: "rorqual-acp-smoke-" })
const encoder = new TextEncoder()

let failures = 0
function check(label: string, condition: boolean): void {
  console.log(`${condition ? "ok   " : "FALLA"} ${label}`)
  if (!condition) failures += 1
}

interface Frame {
  readonly id?: number | string | null
  readonly result?: Record<string, unknown>
  readonly error?: { readonly code: number; readonly message: string }
  readonly method?: string
  readonly params?: Record<string, unknown>
}

const child = new Deno.Command(Deno.execPath(), {
  args: [
    "run",
    "--quiet",
    "--allow-env",
    "--allow-read",
    "--allow-write",
    "--allow-net",
    bin.pathname,
    // El modo va primero y los flags del árbol raíz son suyos: `rorqual acp --sessions …`.
    "acp",
    "--sessions",
    sessions,
  ],
  cwd: workspace,
  stdin: "piped",
  stdout: "piped",
  stderr: "piped",
})

const process_ = child.spawn()
const stdin = process_.stdin.getWriter()

/** Líneas de `stdout` ya recibidas y las que esperan consumidor. */
const lines: string[] = []
let cursor = 0
let wake: (() => void) | undefined
const signal = (): void => {
  const resolve = wake
  wake = undefined
  resolve?.()
}

const reader = (async () => {
  let buffer = ""
  for await (const chunk of process_.stdout.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const parts = buffer.split("\n")
    buffer = parts.pop() ?? ""
    for (const part of parts) {
      if (part.length > 0) lines.push(part)
    }
    signal()
  }
  if (buffer.length > 0) lines.push(buffer)
  signal()
})()

async function next(predicate?: (frame: Frame) => boolean): Promise<Frame> {
  const deadline = Date.now() + 15_000
  while (true) {
    for (; cursor < lines.length; cursor++) {
      const frame = JSON.parse(lines[cursor] as string) as Frame
      if (predicate === undefined || predicate(frame)) {
        cursor += 1
        return frame
      }
    }
    if (Date.now() > deadline) throw new Error("timed out waiting for a frame")
    await new Promise<void>((resolve) => {
      wake = resolve
      if (cursor < lines.length) signal()
    })
  }
}

function send(message: unknown): void {
  void stdin.write(encoder.encode(`${JSON.stringify(message)}\n`))
}

try {
  send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: 1 } })
  const initialized = await next((frame) => frame.id === 1)
  const capabilities = initialized.result?.agentCapabilities as Record<string, unknown> | undefined
  check("initialize responde protocolVersion 1", initialized.result?.protocolVersion === 1)
  check(
    "anuncia session/list y session/resume",
    JSON.stringify(capabilities?.sessionCapabilities) ===
      JSON.stringify({ close: {}, list: {}, resume: {}, delete: {} }),
  )

  send({ jsonrpc: "2.0", id: 2, method: "session/new", params: { cwd: workspace, mcpServers: [] } })
  const created = await next((frame) => frame.id === 2)
  const sessionId = created.result?.sessionId
  check("session/new devuelve un id", typeof sessionId === "string")

  send({ jsonrpc: "2.0", id: 3, method: "session/new", params: { cwd: "/otro/sitio" } })
  const refused = await next((frame) => frame.id === 3)
  check("un cwd ajeno se rechaza con -32602", refused.error?.code === -32602)

  send({ jsonrpc: "2.0", id: 4, method: "session/list", params: {} })
  const listed = await next((frame) => frame.id === 4)
  const sessions_ = (listed.result?.sessions ?? []) as { sessionId?: string }[]
  check(
    "session/list incluye la sesión creada",
    sessions_.some((item) => item.sessionId === sessionId),
  )

  const apiKey = Deno.env.get("OPENAI_API_KEY")
  const model = Deno.env.get("OPENAI_MODEL")
  if (apiKey !== undefined && model !== undefined && typeof sessionId === "string") {
    send({
      jsonrpc: "2.0",
      id: 5,
      method: "session/prompt",
      params: { sessionId, prompt: [{ type: "text", text: "Responde solo: hola" }] },
    })
    const answered = await next((frame) => frame.id === 5)
    const chunks = lines.slice(0, cursor)
      .map((line) => JSON.parse(line) as Frame)
      .filter((frame) => frame.method === "session/update")
      .map((frame) => frame.params?.update as Record<string, unknown> | undefined)
      .filter((update) => update?.sessionUpdate === "agent_message_chunk")
    check("el turno termina con end_turn", answered.result?.stopReason === "end_turn")
    check("el turno emitió texto al cliente", chunks.length > 0)
  } else {
    console.log("skip turno real: define OPENAI_API_KEY y OPENAI_MODEL para ejercitarlo")
  }

  if (typeof sessionId === "string") {
    send({ jsonrpc: "2.0", id: 6, method: "session/close", params: { sessionId } })
    const closed = await next((frame) => frame.id === 6)
    check("session/close responde vacío", JSON.stringify(closed.result) === "{}")
    send({ jsonrpc: "2.0", id: 7, method: "session/close", params: { sessionId } })
    const again = await next((frame) => frame.id === 7)
    check("session/close es idempotente", JSON.stringify(again.result) === "{}")
  }

  // EOF: el editor cierra la tubería y el agente tiene que terminar solo.
  await stdin.close()
  const status = await process_.status
  await reader
  check("el proceso sale con código 0 al cerrar la entrada", status.code === 0)

  // La invariante del modo, sobre el stdout real del host.
  const bad = lines.filter((line) => !isJsonRpc(line))
  check("todo stdout es JSON-RPC", bad.length === 0)
  if (bad.length > 0) console.log("       líneas fuera de protocolo:", bad.slice(0, 3))

  const diagnostics = await readAll(process_.stderr)
  if (!status.success && diagnostics.length > 0) {
    console.log("       stderr:", diagnostics.slice(0, 2000))
  }
} finally {
  try {
    await stdin.close()
  } catch {
    // La entrada ya estaba cerrada: EOF es el cierre normal.
  }
  await Deno.remove(sessions, { recursive: true }).catch(() => undefined)
}

console.log(failures === 0 ? "acp smoke ok" : `acp smoke: ${failures} fallo(s)`)
if (failures > 0) Deno.exit(1)

function isJsonRpc(line: string): boolean {
  try {
    const value = JSON.parse(line) as { jsonrpc?: unknown }
    return value.jsonrpc === "2.0"
  } catch {
    return false
  }
}

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  const text = await new Response(stream).text()
  return text.trim()
}
