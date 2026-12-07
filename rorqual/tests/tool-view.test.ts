/**
 * Formato por tool de la CLI (M17.4).
 *
 * Fija las dos caras de la vista: las líneas y tonos que produce `tool-view` —sin ANSI— y cómo el
 * presenter las pinta. La paridad se prueba explícitamente: sin `interactive` la salida es la de
 * siempre (`Tool call:`/`Tool result:`), y una tubería no recibe ni formato ni secuencias.
 */
import { assertEquals } from "@std/assert"
import { Context } from "../src/contracts.ts"
import {
  cliComponent,
  createStyler,
  type DiffBudget,
  diffLines,
  type HarnessEvent,
  linePresenter,
  type Llm,
  sanitizeText,
  type TerminalPort,
  type ToolCall,
  toolView,
  type ViewLine,
} from "../mod.ts"
import "../src/contracts.ts"
import {
  installCliCommands,
  installInteractive,
  MemorySessionFileSystem,
  nextEvent,
} from "./support/harness.ts"

const YELLOW = "\u001b[33m"
const CYAN = "\u001b[36m"
const GREEN = "\u001b[32m"
const RED = "\u001b[31m"
const DIM = "\u001b[2m"
const RESET = "\u001b[0m"

function render(line: ViewLine): string {
  return line.map((segment) => segment.text).join("")
}

function tones(line: ViewLine): string[] {
  return line.map((segment) => segment.tone)
}

function header(name: string, input: unknown): ViewLine | undefined {
  return toolView(name)?.call?.(input)
}

function body(name: string, content: string, call?: ToolCall): string[] {
  return toolView(name)?.result?.(content, call)?.map(render) ?? []
}

/** Resultado de una escritura tal como lo serializa el agente. */
function writeResult(value: Record<string, unknown>): string {
  return JSON.stringify({
    target: { targetKey: "k", displayPath: "docs/nota.md" },
    version: "v1",
    ...value,
  })
}

// --- read_file ---------------------------------------------------------------

Deno.test("la cabecera de read_file nombra la tool y la ruta", () => {
  const line = header("read_file", { path: "notas.txt" })
  assertEquals(line === undefined ? undefined : render(line), "read_file notas.txt")
  assertEquals(line === undefined ? undefined : tones(line), ["name", "plain", "target"])
})

Deno.test("el resultado de read_file resume líneas y bytes", () => {
  assertEquals(body("read_file", "uno\ndos\ntres\n"), ["3 lines · 13 B"])
  assertEquals(body("read_file", "hola"), ["1 line · 4 B"])
  assertEquals(body("read_file", ""), ["0 lines · 0 B"])
  assertEquals(body("read_file", "a".repeat(1536)), ["1 line · 1.5 KiB"])
})

Deno.test("un error de read_file se pinta como fallo, no como contenido", () => {
  const lines = body("read_file", JSON.stringify({ error: "not_found: missing.txt" }))
  assertEquals(lines, ["failed · not_found: missing.txt"])
  const line = toolView("read_file")!.result!(
    JSON.stringify({ error: "not_found: x" }),
    undefined,
  )![0]!
  assertEquals(tones(line), ["fail", "dim", "dim"])
})

// --- write_file y edit_file --------------------------------------------------

Deno.test("crear un archivo resume la operación y el tamaño, sin diff", () => {
  const content = writeResult({
    operation: "create",
    bytes: 13,
    before: null,
    after: "uno\ndos\ntres\n",
  })
  assertEquals(body("write_file", content), ["created · 3 lines · 13 B"])
})

Deno.test("actualizar un archivo pinta el tramo cambiado", () => {
  const content = writeResult({
    operation: "update",
    bytes: 9,
    before: "uno\ndos\n",
    after: "uno\ntres\n",
  })
  assertEquals(body("write_file", content), [
    "updated · 2 lines · 9 B · +1 -1",
    "- dos",
    "+ tres",
  ])
})

Deno.test("edit_file añade el número de reemplazos a la misma vista", () => {
  const content = writeResult({
    operation: "update",
    bytes: 9,
    before: "uno\ndos\n",
    after: "uno\ntres\n",
    replacements: 2,
  })
  assertEquals(body("edit_file", content)[0], "updated · 2 lines · 9 B · 2 replacements · +1 -1")
})

Deno.test("sin before/after la escritura se queda en el resumen", () => {
  const content = writeResult({ operation: "update", bytes: 100 })
  assertEquals(body("write_file", content), ["updated · 100 B"])
})

Deno.test("un conflicto de escritura es un fallo, y un resultado que no es JSON no tiene vista", () => {
  assertEquals(
    body("write_file", JSON.stringify({ error: "conflict: the file changed since it was read" })),
    ["failed · conflict: the file changed since it was read"],
  )
  assertEquals(toolView("write_file")!.result!("no es json", undefined), undefined)
  assertEquals(toolView("write_file")!.result!(JSON.stringify({ hola: 1 }), undefined), undefined)
})

Deno.test("el diff se recorta con el resumen del resto", () => {
  const before = Array.from({ length: 20 }, (_, index) => `viejo ${index}`).join("\n") + "\n"
  const after = Array.from({ length: 20 }, (_, index) => `nuevo ${index}`).join("\n") + "\n"
  const lines = body(
    "write_file",
    writeResult({ operation: "update", bytes: after.length, before, after }),
  )
  assertEquals(lines.length, 1 + 12 + 1)
  assertEquals(lines[0]?.endsWith("+20 -20"), true)
  assertEquals(lines.at(-1), "… (+20 -8 more)")
})

// --- run_command -------------------------------------------------------------

Deno.test("la cabecera de run_command muestra el argv con comillas solo donde hacen falta", () => {
  const line = header("run_command", {
    command: "git",
    args: ["commit", "-m", "docs: nota"],
    cwd: "hosts/deno",
  })
  assertEquals(render(line!), 'run_command git commit -m "docs: nota" · in hosts/deno')
  assertEquals(render(header("run_command", { command: "ls" })!), "run_command ls")
  assertEquals(header("run_command", { args: [] }), undefined)
})

Deno.test("un comando correcto pinta el código y su salida", () => {
  const content = JSON.stringify({
    code: 0,
    stdout: "On branch master\nnothing to commit\n",
    stderr: "",
    truncated: false,
  })
  const lines = body("run_command", content)
  assertEquals(lines, ["exit 0 · 2 lines", "On branch master", "nothing to commit"])
  const head = toolView("run_command")!.result!(content, undefined)![0]!
  assertEquals(tones(head), ["ok", "dim"])
})

Deno.test("un comando fallido pinta el código y el stderr en rojo", () => {
  const content = JSON.stringify({
    code: 128,
    stdout: "",
    stderr: "fatal: nope\n",
    truncated: false,
  })
  const lines = body("run_command", content)
  assertEquals(lines, ["exit 128 · 1 line", "fatal: nope"])
  const view = toolView("run_command")!.result!(content, undefined)!
  assertEquals(tones(view[0]!), ["fail", "dim"])
  assertEquals(tones(view[1]!), ["fail"])
})

Deno.test("sin salida se dice, y el recorte del backend se anota", () => {
  assertEquals(
    body("run_command", JSON.stringify({ code: 0, stdout: "", stderr: "", truncated: false })),
    ["exit 0 · no output"],
  )
  const view = toolView("run_command")!.result!(
    JSON.stringify({ code: 0, stdout: "x\n", stderr: "", truncated: true }),
    undefined,
  )!
  assertEquals(render(view[0]!), "exit 0 · 1 line · truncated")
  assertEquals(tones(view[0]!).at(-1), "warn")
})

Deno.test("la salida de un comando se recorta por flujo", () => {
  const stdout = Array.from({ length: 12 }, (_, index) => `${index}`).join("\n") + "\n"
  const lines = body(
    "run_command",
    JSON.stringify({
      code: 0,
      stdout,
      stderr: "",
      truncated: false,
    }),
  )
  assertEquals(lines.length, 1 + 10 + 1)
  assertEquals(lines.at(-1), "… (2 more lines)")
})

// --- diff y saneado ----------------------------------------------------------

Deno.test("el diff de líneas cuenta y ordena los cambios", () => {
  assertEquals(diffLines("a\nb\n", "a\nb\n"), { added: 0, removed: 0, changes: [] })
  assertEquals(diffLines("a\n", "a\nb\n")?.changes, [{ kind: "add", text: "b" }])
  assertEquals(diffLines("a\nb\n", "a\n")?.changes, [{ kind: "remove", text: "b" }])
  assertEquals(diffLines("a\nb\nc\n", "a\nB\nc\n")?.changes, [
    { kind: "remove", text: "b" },
    { kind: "add", text: "B" },
  ])
})

Deno.test("el diff respeta el presupuesto del tramo cambiado", () => {
  const budget: DiffBudget = { maxLines: 1, maxChars: 100 }
  // El prefijo y el sufijo comunes se recortan: el tramo distinto cabe en una línea por lado.
  assertEquals(diffLines("a\nb\nc\n", "a\nB\nc\n", budget)?.changes.length, 2)
  assertEquals(diffLines("a\nb\nc\n", "x\ny\nz\n", budget), undefined)
  assertEquals(diffLines("a".repeat(200), "b", budget), undefined)
})

Deno.test("presenter: la tarjeta de plan muestra huella, diff y nodos con poder (B.3)", () => {
  const { lines, presenter } = presenterHarness()
  presenter.event({
    type: "approval.requested",
    sessionId: "s1",
    request: {
      id: "a1",
      sessionId: "s1",
      kind: "extension.install",
      summary: 'Install extension "telegram" in profile "dev": Telegram',
      details: {
        plan: {
          fingerprint: "c".repeat(64),
          nodes: [
            { id: "notes", hash: "aaaaaaaaaaaaaaaa", mount: "session" },
            { id: "telegram", hash: "bbbbbbbbbbbbbbbb", mount: "mode" },
          ],
        },
        diff: { added: ["telegram"], removed: [], changed: [] },
        privilege: "process",
        effect: "runs in the process tree",
      },
    },
  })
  const text = lines.join("\n")
  assertEquals(text.includes(`plan ${"c".repeat(64)} (2 nodos)`), true)
  assertEquals(text.includes("diff: +telegram"), true)
  assertEquals(text.includes("poder: telegram@bbbbbbbbbbbbbbbb (mode)"), true)
  assertEquals(text.includes("1 nodo(s) de sesión"), true)
  assertEquals(text.includes("privilegio: process"), true)
  assertEquals(text.includes("efecto: runs in the process tree"), true)
})

Deno.test("sanitizeText quita ANSI y controles y conserva el texto", () => {
  assertEquals(sanitizeText("a\u001b[2Jb"), "ab")
  assertEquals(sanitizeText("\u001b[31mrojo\u001b[0m"), "rojo")
  assertEquals(sanitizeText("a\tb\nc"), "a\tb\nc")
  assertEquals(sanitizeText("a\u0000b\u009bc"), "abc")
})

// --- presenter ---------------------------------------------------------------

function presenterHarness(options: {
  readonly interactive?: boolean
  readonly styler?: ReturnType<typeof createStyler>
} = {}): { readonly lines: string[]; readonly presenter: ReturnType<typeof linePresenter> } {
  const lines: string[] = []
  return {
    lines,
    presenter: linePresenter({
      output: (line) => void lines.push(line),
      ...(options.interactive === undefined ? {} : { interactive: options.interactive }),
      ...(options.styler === undefined ? {} : { styler: options.styler }),
    }),
  }
}

function callEvent(call: ToolCall): HarnessEvent {
  return {
    type: "run.message",
    sessionId: "s1",
    runId: "r1",
    message: { role: "assistant", content: "", toolCalls: [call] },
  }
}

function resultEvent(name: string, content: string, toolCallId?: string): HarnessEvent {
  return {
    type: "run.message",
    sessionId: "s1",
    runId: "r1",
    message: { role: "tool", name, content, ...(toolCallId === undefined ? {} : { toolCallId }) },
  }
}

Deno.test("con TTY la llamada y el resultado se pintan como cabecera y cuerpo", () => {
  const { lines, presenter } = presenterHarness({ interactive: true, styler: createStyler(true) })

  presenter.event(callEvent({ id: "c1", name: "read_file", input: { path: "notas.txt" } }))
  presenter.event(resultEvent("read_file", "uno\ndos\n", "c1"))

  assertEquals(lines, [
    `${YELLOW}read_file${RESET} ${CYAN}notas.txt${RESET}`,
    `  ${DIM}2 lines · 8 B${RESET}`,
  ])
})

Deno.test("sin interactive la salida conserva el formato anterior, byte a byte", () => {
  const { lines, presenter } = presenterHarness()

  presenter.event(callEvent({ id: "c1", name: "read_file", input: { path: "notas.txt" } }))
  presenter.event(resultEvent("read_file", "uno\ndos\n", "c1"))

  assertEquals(lines, ['Tool call: read_file({"path":"notas.txt"})', "Tool result: uno\ndos\n"])
})

Deno.test("con TTY y sin color el formato es el mismo, sin escapes", () => {
  const { lines, presenter } = presenterHarness({ interactive: true })

  presenter.event(callEvent({ id: "c1", name: "read_file", input: { path: "notas.txt" } }))
  presenter.event(resultEvent("read_file", "uno\ndos\n", "c1"))

  assertEquals(lines, ["read_file notas.txt", "  2 lines · 8 B"])
  assertEquals(lines.some((line) => line.includes("\u001b")), false)
})

Deno.test("una tool sin vista propia cae en las líneas de siempre", () => {
  const { lines, presenter } = presenterHarness({ interactive: true })

  presenter.event(callEvent({ id: "c1", name: "calculate", input: "1 + 2" }))
  presenter.event(resultEvent("calculate", "1", "c1"))

  assertEquals(lines, ['Tool call: calculate("1 + 2")', "Tool result: 1"])
})

Deno.test("una actualización pinta el diff con sus colores", () => {
  const { lines, presenter } = presenterHarness({ interactive: true, styler: createStyler(true) })
  const content = writeResult({
    operation: "update",
    bytes: 9,
    before: "uno\ndos\n",
    after: "uno\ntres\n",
  })

  presenter.event(callEvent({ id: "c1", name: "write_file", input: { path: "docs/nota.md" } }))
  presenter.event(resultEvent("write_file", content, "c1"))

  assertEquals(lines[0], `${YELLOW}write_file${RESET} ${CYAN}docs/nota.md${RESET}`)
  assertEquals(
    lines[1],
    `  ${GREEN}updated${RESET}${DIM} · 2 lines${RESET}${DIM} · 9 B${RESET}${DIM} · ${RESET}` +
      `${GREEN}+1${RESET}${RED} -1${RESET}`,
  )
  assertEquals(lines[2], `  ${RED}- ${RESET}${RED}dos${RESET}`)
  assertEquals(lines[3], `  ${GREEN}+ ${RESET}${GREEN}tres${RESET}`)
})

Deno.test("el ANSI de la salida de un comando no llega a la terminal", () => {
  const { lines, presenter } = presenterHarness({ interactive: true })
  const content = JSON.stringify({
    code: 0,
    stdout: "a\u001b[2Jb\n",
    stderr: "",
    truncated: false,
  })

  presenter.event(callEvent({ id: "c1", name: "run_command", input: { command: "ls" } }))
  presenter.event(resultEvent("run_command", content, "c1"))

  assertEquals(lines.at(-1), "  ab")
  assertEquals(lines.join("").includes("\u001b"), false)
})

Deno.test("sin TTY el resultado de una tool tampoco arrastra controles", () => {
  const { lines, presenter } = presenterHarness()

  presenter.event(resultEvent("calculate", "a\u001b[2Jb"))

  assertEquals(lines, ["Tool result: ab"])
})

// --- CLI ---------------------------------------------------------------------

/** LLM que pide una lectura y luego cierra el turno. */
function toolLlm(): Llm {
  let turn = 0
  return {
    complete: () => {
      turn += 1
      return Promise.resolve(
        turn === 1
          ? {
            content: "",
            toolCalls: [{ id: "c1", name: "read_file", input: { path: "notas.txt" } }],
          }
          : { content: "listo" },
      )
    },
  }
}

function fakeTerminal(): TerminalPort {
  return {
    interactive: true,
    facts: () => ({}),
    ask: () => Promise.resolve(undefined),
  }
}

async function runRepl(terminal?: TerminalPort): Promise<string[]> {
  const ctx = Context.create()
  await installInteractive(ctx, new MemorySessionFileSystem(), toolLlm())
  await installCliCommands(ctx)
  // Una tool con el nombre de la vista: el formato se decide por nombre, no por el servicio `fs`.
  ctx.tools.register({
    name: "read_file",
    description: "Read a file",
    execute: () => "uno\ndos\n",
  })
  const lines: string[] = []
  const completed = nextEvent(ctx, "run.completed")
  const stdin = () =>
    (async function* () {
      yield "hola"
      await completed
      yield "/quit"
    })()
  const cli = ctx.use(
    cliComponent({
      stdin,
      output: (line) => void lines.push(line),
      ...(terminal === undefined ? {} : { terminal }),
    }),
  )
  await cli.await()
  await ctx.cli.run()
  await ctx.fiber.dispose()
  return lines
}

Deno.test("la CLI usa el formato por tool cuando el terminal es interactivo (M17.4)", async () => {
  const lines = await runRepl(fakeTerminal())

  assertEquals(lines.some((line) => line.includes("read_file") && line.includes("notas.txt")), true)
  assertEquals(lines.some((line) => line.includes("2 lines · 8 B")), true)
  assertEquals(lines.some((line) => line.startsWith("Tool call:")), false)
})

Deno.test("sin terminal la CLI conserva las líneas de siempre (M17.4)", async () => {
  const lines = await runRepl()

  assertEquals(lines.includes('Tool call: read_file({"path":"notas.txt"})'), true)
  assertEquals(lines.some((line) => line.startsWith("Tool result: uno")), true)
  assertEquals(lines.some((line) => line.includes("2 lines · 8 B")), false)
})

// --- mutaciones nuevas y patch (E17.3, E17.4) --------------------------------

function mutationResult(
  operation: string,
  path: string,
  extra: Record<string, unknown> = {},
): string {
  return JSON.stringify({
    target: { targetKey: "k", displayPath: path },
    operation,
    ...extra,
  })
}

Deno.test("las mutaciones de directorio y borrado se describen en una línea", () => {
  assertEquals(
    body("make_dir", mutationResult("mkdir", "docs")),
    ["ready · docs"],
  )
  assertEquals(
    body("remove_path", mutationResult("delete", "docs/viejo.md")),
    ["deleted · docs/viejo.md"],
  )
  const headerLine = header("make_dir", { path: "docs" })
  assertEquals(headerLine === undefined ? undefined : render(headerLine), "make_dir docs")
})

Deno.test("move_path y create_symlink muestran el destino en la cabecera", () => {
  assertEquals(
    render(header("move_path", { path: "a.md", destination: "docs/b.md" })!),
    "move_path a.md → docs/b.md",
  )
  assertEquals(
    body("move_path", mutationResult("move", "docs/b.md")),
    ["moved · docs/b.md"],
  )
  assertEquals(
    render(header("create_symlink", { path: "link.md", target: "docs/a.md" })!),
    "create_symlink link.md → docs/a.md",
  )
  assertEquals(
    body("create_symlink", mutationResult("symlink", "link.md")),
    ["linked · link.md"],
  )
})

Deno.test("las tools binarias resumen bytes y no pintan base64", () => {
  assertEquals(
    body("read_binary_file", JSON.stringify({ path: "a.bin", bytes: 1536, base64: "AAEC" })),
    ["1.5 KiB · base64"],
  )
  assertEquals(
    body("write_binary_file", mutationResult("write-bytes", "a.bin", { bytes: 4 })),
    ["wrote · 4 B"],
  )
})

Deno.test("apply_patch resume archivos y cambios, y marca el parcial", () => {
  assertEquals(
    render(
      header("apply_patch", {
        patch: "*** Begin Patch\n*** Add File: a\n+x\n*** Delete File: b\n*** End Patch",
      })!,
    ),
    "apply_patch · 2 files",
  )
  assertEquals(
    body(
      "apply_patch",
      JSON.stringify({
        files: [{ path: "a", operation: "add" }, { path: "b", operation: "delete" }],
        additions: 3,
        deletions: 1,
      }),
    ),
    ["applied · 2 files · +3 -1"],
  )
  assertEquals(
    body(
      "apply_patch",
      JSON.stringify({
        files: [{ path: "a", operation: "add" }],
        additions: 1,
        deletions: 0,
        partial: true,
        applied: 1,
        failed: { path: "b", reason: "conflict" },
      }),
    ),
    ["partial · 1 file · +1 -0", "failed · b"],
  )
})

Deno.test("el presenter pinta el diff desde toolResult cuando el modelo recibe la proyección (D257)", () => {
  const { lines, presenter } = presenterHarness({ interactive: true, styler: createStyler(true) })
  presenter.event(callEvent({ id: "c9", name: "write_file", input: { path: "docs/nota.md" } }))
  presenter.event({
    type: "run.message",
    sessionId: "s1",
    runId: "r1",
    message: {
      role: "tool",
      name: "write_file",
      toolCallId: "c9",
      content: JSON.stringify({ path: "docs/nota.md", operation: "update", bytes: 9 }),
      toolResult: {
        target: { targetKey: "k", displayPath: "docs/nota.md" },
        operation: "update",
        bytes: 9,
        version: "v1",
        before: "uno\ndos\n",
        after: "uno\ntres\n",
      },
    },
  })
  assertEquals(lines, [
    `${YELLOW}write_file${RESET} ${CYAN}docs/nota.md${RESET}`,
    `  ${GREEN}updated${RESET}${DIM} · 2 lines${RESET}${DIM} · 9 B${RESET}${DIM} · ${RESET}${GREEN}+1${RESET}${RED} -1${RESET}`,
    `  ${RED}- ${RESET}${RED}dos${RESET}`,
    `  ${GREEN}+ ${RESET}${GREEN}tres${RESET}`,
  ])
})
