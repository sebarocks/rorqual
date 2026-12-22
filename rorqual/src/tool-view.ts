/**
 * Formato por tool de la presentación (M17.4).
 *
 * Traduce una llamada y su resultado a líneas con **tono semántico**, nunca a códigos ANSI: el
 * mecanismo de color sigue en `ansi.ts` y la paleta en el presenter (D177/D178). Es puro —sin host,
 * sin entorno, sin sesión— y falla abierto: un input o un resultado que no reconoce devuelve
 * `undefined` y el presenter cae en el formato anterior. Así una tool nueva, un backend que no
 * devuelve `before`/`after` o un resultado que no es JSON no rompen la salida.
 *
 * El contenido del resultado es el que ve el modelo; esta capa solo lo **lee**. Las tres tools del
 * perfil de capacidades (`read_file`, `write_file`, `run_command`) tienen vista propia; `edit_file`
 * reutiliza la de escritura y `list_dir` sigue en el formato anterior.
 */
import type { ToolCall } from "./contracts.ts"
import { diffLines, type LineDiff } from "./line-diff.ts"

/** Tono semántico de un trozo de línea; el presenter lo mapea a su paleta. */
export type Tone = "plain" | "dim" | "name" | "target" | "ok" | "fail" | "warn" | "add" | "remove"

/** Trozo de línea con su tono. */
export interface Segment {
  readonly text: string
  readonly tone: Tone
}

/** Línea de la vista: trozos que el presenter concatena y colorea. */
export type ViewLine = readonly Segment[]

/** Vista de una tool: cabecera de la llamada y cuerpo del resultado. */
export interface ToolView {
  /** Cabecera de la llamada, antes de ejecutarse. `undefined` si el input no se entiende. */
  call?(input: unknown): ViewLine | undefined
  /** Cuerpo del resultado. `undefined` si el formato no se reconoce. */
  result?(content: string, call: ToolCall | undefined): readonly ViewLine[] | undefined
}

/** Tope de caracteres del objetivo (ruta o argv) antes de recortar por el medio. */
const MAX_TARGET = 64
/** Tope del texto de error en una línea. */
const MAX_ERROR = 160
/** Líneas de diff que se muestran antes del resumen del resto. */
const MAX_DIFF_LINES = 12
/** Líneas de `stdout` y `stderr` que se muestran. */
const MAX_STDOUT_LINES = 10
const MAX_STDERR_LINES = 4
/** Un error de tool es un JSON de una sola clave; uno más grande no se intenta leer. */
const MAX_ERROR_JSON = 4096

const encoder = new TextEncoder()

/** Secuencia CSI completa: parámetros y final. */
// deno-lint-ignore no-control-regex
const CSI_SEQUENCE = /\u001b\[[0-9;?]*[ -/]*[@-~]/g
/** C0 (salvo tabulador y salto de línea) y C1: controles sueltos. */
// deno-lint-ignore no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g

/**
 * Quita controles del texto de una tool antes de pintarlo.
 *
 * La salida de un comando o el contenido de un archivo son datos de fuera: un `\u001b[2J` no puede
 * limpiar la terminal de quien lee. Se conservan el tabulador y el salto de línea; el resto de C0 y
 * todo C1 desaparece, y con ellos cualquier ANSI que venga de la tool.
 */
export function sanitizeText(value: string): string {
  // Primero la secuencia CSI completa —parámetros y final—, para no dejar `[2J` como texto; después
  // los controles sueltos (OSC y demás pierden el ESC y quedan como texto inerte).
  return value.replace(CSI_SEQUENCE, "").replace(CONTROL_CHARS, "")
}

const seg = (text: string, tone: Tone = "plain"): Segment => ({ text, tone })
const line = (...segments: Segment[]): ViewLine => segments

// --- read_file ---------------------------------------------------------------

const readFileView: ToolView = {
  call(input) {
    const path = pathOf(input)
    if (path === undefined) return undefined
    return line(seg("read_file", "name"), seg(" "), seg(shortTarget(path), "target"))
  },
  result(content) {
    const failure = failureOfText(content)
    if (failure !== undefined) return [failureLine(failure)]
    return [
      line(
        seg(`${describeLines(countLines(content))} · ${formatBytes(byteLength(content))}`, "dim"),
      ),
    ]
  },
}

// --- write_file y edit_file --------------------------------------------------

const writeFileView: ToolView = {
  call(input) {
    const path = pathOf(input)
    if (path === undefined) return undefined
    return line(seg("write_file", "name"), seg(" "), seg(shortTarget(path), "target"))
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const result = asWriteResult(parsed)
    return result === undefined ? undefined : writeResultLines(result, false)
  },
}

const editFileView: ToolView = {
  call(input) {
    const path = pathOf(input)
    if (path === undefined) return undefined
    return line(seg("edit_file", "name"), seg(" "), seg(shortTarget(path), "target"))
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const result = asWriteResult(parsed)
    return result === undefined ? undefined : writeResultLines(result, true)
  },
}

interface WriteResult {
  readonly operation: "create" | "update"
  readonly bytes: number
  readonly before: string | null | undefined
  readonly after: string | undefined
  readonly replacements: number | undefined
}

/**
 * Interpreta el JSON de una escritura sin confiar en su forma.
 *
 * La tool serializa `FsWriteResult`, pero la vista no es el contrato: si el resultado no trae
 * `operation` y `bytes` se devuelve `undefined` y la presentación cae en el formato anterior.
 */
function asWriteResult(parsed: Record<string, unknown>): WriteResult | undefined {
  const operation = parsed.operation
  if (operation !== "create" && operation !== "update") return undefined
  const bytes = parsed.bytes
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return undefined
  const before = parsed.before
  if (before !== undefined && before !== null && typeof before !== "string") return undefined
  const after = parsed.after
  if (after !== undefined && typeof after !== "string") return undefined
  const replacements = parsed.replacements
  if (
    replacements !== undefined &&
    (typeof replacements !== "number" || !Number.isInteger(replacements) || replacements < 0)
  ) {
    return undefined
  }
  return {
    operation,
    bytes,
    before: before as string | null | undefined,
    after: after as string | undefined,
    replacements: replacements as number | undefined,
  }
}

/**
 * Cuerpo de una escritura: operación, tamaño y, si hay base, el tramo cambiado.
 *
 * `created` no lleva diff —todo el archivo es nuevo y la cabecera ya dice cuántas líneas tiene— y
 * un resultado sin `before`/`after` se queda en el resumen: un backend remoto puede no devolver la
 * base y la vista no inventa cuentas.
 */
function writeResultLines(result: WriteResult, edit: boolean): readonly ViewLine[] {
  const head: Segment[] = [seg(result.operation === "create" ? "created" : "updated", "ok")]
  if (result.after !== undefined) {
    head.push(seg(` · ${describeLines(countLines(result.after))}`, "dim"))
  }
  head.push(seg(` · ${formatBytes(result.bytes)}`, "dim"))
  if (edit && result.replacements !== undefined) {
    head.push(seg(` · ${describeReplacements(result.replacements)}`, "dim"))
  }
  const diff = diffOf(result)
  if (diff !== undefined && (diff.added > 0 || diff.removed > 0)) {
    head.push(seg(" · ", "dim"))
    head.push(seg(`+${diff.added}`, "add"))
    head.push(seg(` -${diff.removed}`, "remove"))
  }
  const lines: ViewLine[] = [head]
  if (diff !== undefined) lines.push(...diffLinesOf(diff))
  return lines
}

function diffOf(result: WriteResult): LineDiff | undefined {
  const { before, after } = result
  if (before === undefined || before === null || after === undefined) return undefined
  return diffLines(before, after)
}

/** Cambios del diff, recortados, con el resumen del resto. */
function diffLinesOf(diff: LineDiff): ViewLine[] {
  const shown = diff.changes.slice(0, MAX_DIFF_LINES)
  const lines = shown.map((change) =>
    line(
      seg(change.kind === "add" ? "+ " : "- ", change.kind),
      seg(change.text, change.kind),
    )
  )
  const rest = diff.changes.slice(MAX_DIFF_LINES)
  if (rest.length > 0) {
    const added = rest.filter((change) => change.kind === "add").length
    lines.push(line(seg(`… (+${added} -${rest.length - added} more)`, "dim")))
  }
  return lines
}

// --- run_command -------------------------------------------------------------

const runCommandView: ToolView = {
  call(input) {
    const record = asRecord(input)
    if (record === undefined) return undefined
    const command = record.command
    if (typeof command !== "string" || command.length === 0) return undefined
    const args = record.args
    if (
      args !== undefined && (!Array.isArray(args) || !args.every((arg) => typeof arg === "string"))
    ) {
      return undefined
    }
    const argv = renderArgv(command, (args ?? []) as readonly string[])
    const head = line(seg("run_command", "name"), seg(" "), seg(shortTarget(argv), "target"))
    const cwd = record.cwd
    if (typeof cwd === "string" && cwd.length > 0) {
      return line(...head, seg(` · in ${shortTarget(cwd)}`, "dim"))
    }
    return head
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const code = parsed.code
    const stdout = parsed.stdout
    const stderr = parsed.stderr
    if (typeof code !== "number" || typeof stdout !== "string" || typeof stderr !== "string") {
      return undefined
    }
    const out = splitLines(stdout)
    const err = splitLines(stderr)
    const total = out.length + err.length
    const ok = code === 0
    const head: Segment[] = [seg(`exit ${code}`, ok ? "ok" : "fail")]
    head.push(seg(` · ${total === 0 ? "no output" : describeLines(total)}`, "dim"))
    if (parsed.truncated === true) head.push(seg(" · truncated", "warn"))
    const lines: ViewLine[] = [head]
    lines.push(...cappedLines(out, MAX_STDOUT_LINES, "plain"))
    // stderr de un proceso que terminó bien son avisos; de uno que falló, la causa.
    lines.push(...cappedLines(err, MAX_STDERR_LINES, ok ? "dim" : "fail"))
    return lines
  },
}

// --- mutaciones nuevas (E17.3) -----------------------------------------------

/** Ruta de presentación del `target` de una mutación. */
function targetPath(parsed: Record<string, unknown>): string | undefined {
  const target = asRecord(parsed.target)
  const display = target?.displayPath
  return typeof display === "string" ? display : undefined
}

/** Vista de una mutación sin contenido: cabecera con su ruta y cuerpo de una línea. */
function mutationView(name: string, operation: string, message: string): ToolView {
  return {
    call(input) {
      const path = pathOf(input)
      if (path === undefined) return undefined
      return line(seg(name, "name"), seg(" "), seg(shortTarget(path), "target"))
    },
    result(content) {
      const parsed = parseObject(content)
      if (parsed === undefined) return undefined
      const failure = failureOf(parsed)
      if (failure !== undefined) return [failureLine(failure)]
      const path = targetPath(parsed)
      if (parsed.operation !== operation || path === undefined) return undefined
      return [line(seg(message, "ok"), seg(" · ", "dim"), seg(shortTarget(path), "dim"))]
    },
  }
}

const makeDirView = mutationView("make_dir", "mkdir", "ready")
const removePathView = mutationView("remove_path", "delete", "deleted")

const movePathView: ToolView = {
  call(input) {
    const record = asRecord(input)
    const path = pathOf(input)
    const destination = record?.destination
    if (path === undefined || typeof destination !== "string" || destination.length === 0) {
      return undefined
    }
    return line(
      seg("move_path", "name"),
      seg(" "),
      seg(shortTarget(path), "target"),
      seg(" → ", "dim"),
      seg(shortTarget(destination), "target"),
    )
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const path = targetPath(parsed)
    if (parsed.operation !== "move" || path === undefined) return undefined
    return [line(seg("moved", "ok"), seg(" · ", "dim"), seg(shortTarget(path), "dim"))]
  },
}

const createSymlinkView: ToolView = {
  call(input) {
    const record = asRecord(input)
    const path = pathOf(input)
    const target = record?.target
    if (path === undefined || typeof target !== "string" || target.length === 0) return undefined
    return line(
      seg("create_symlink", "name"),
      seg(" "),
      seg(shortTarget(path), "target"),
      seg(" → ", "dim"),
      seg(shortTarget(target), "target"),
    )
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const path = targetPath(parsed)
    if (parsed.operation !== "symlink" || path === undefined) return undefined
    return [line(seg("linked", "ok"), seg(" · ", "dim"), seg(shortTarget(path), "dim"))]
  },
}

const readBinaryFileView: ToolView = {
  call(input) {
    const path = pathOf(input)
    if (path === undefined) return undefined
    return line(seg("read_binary_file", "name"), seg(" "), seg(shortTarget(path), "target"))
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const bytes = parsed.bytes
    if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return undefined
    // Sin diff: son bytes, y el base64 no se pinta.
    return [line(seg(formatBytes(bytes), "dim"), seg(" · ", "dim"), seg("base64", "dim"))]
  },
}

const writeBinaryFileView: ToolView = {
  call(input) {
    const path = pathOf(input)
    if (path === undefined) return undefined
    return line(seg("write_binary_file", "name"), seg(" "), seg(shortTarget(path), "target"))
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const bytes = parsed.bytes
    if (parsed.operation !== "write-bytes" || typeof bytes !== "number") return undefined
    return [line(seg("wrote", "ok"), seg(` · ${formatBytes(bytes)}`, "dim"))]
  },
}

const webSearchView: ToolView = {
  call(input) {
    const record = asRecord(input)
    const query = record?.query
    if (typeof query !== "string" || query.trim().length === 0) return undefined
    return line(seg("web_search", "name"), seg(" "), seg(shortTarget(query.trim()), "target"))
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed !== undefined) {
      const failure = failureOf(parsed)
      if (failure !== undefined) return [failureLine(failure)]
      if (typeof parsed.provider === "string" && Array.isArray(parsed.results)) {
        const count = parsed.results.length
        const head: Segment[] = [
          seg(count === 1 ? "1 result" : `${count} results`, "ok"),
          seg(` · ${parsed.provider}`, "dim"),
        ]
        if (parsed.truncated === true) head.push(seg(" · truncated", "warn"))
        return [head]
      }
      return undefined
    }
    const header = content.match(
      /^<web_search_results provider="([^"]*)" query="[^"]*" count="(\d+)"/,
    )
    if (header === null) return undefined
    const provider = header[1]
    const count = Number(header[2])
    const head: Segment[] = [
      seg(count === 1 ? "1 result" : `${count} results`, "ok"),
      seg(` · ${provider}`, "dim"),
    ]
    if (content.includes("[results or snippets truncated to session limits]")) {
      head.push(seg(" · truncated", "warn"))
    }
    return [head]
  },
}

const applyPatchView: ToolView = {
  call(input) {
    const record = asRecord(input)
    const patch = record?.patch
    if (typeof patch !== "string") return undefined
    const files = (patch.match(/^\*\*\* (?:Add|Update|Delete) File:/gm) ?? []).length
    return line(
      seg("apply_patch", "name"),
      seg(` · ${files} ${files === 1 ? "file" : "files"}`, "dim"),
    )
  },
  result(content) {
    const parsed = parseObject(content)
    if (parsed === undefined) return undefined
    const failure = failureOf(parsed)
    if (failure !== undefined) return [failureLine(failure)]
    const files = Array.isArray(parsed.files) ? parsed.files.length : undefined
    const additions = typeof parsed.additions === "number" ? parsed.additions : 0
    const deletions = typeof parsed.deletions === "number" ? parsed.deletions : 0
    if (files === undefined) return undefined
    const partial = parsed.partial === true
    const head: Segment[] = [
      seg(partial ? "partial" : "applied", partial ? "warn" : "ok"),
      seg(` · ${files} ${files === 1 ? "file" : "files"}`, "dim"),
      seg(` · +${additions} -${deletions}`, "dim"),
    ]
    const lines: ViewLine[] = [head]
    if (partial) {
      const failed = asRecord(parsed.failed)
      const path = failed?.path
      if (typeof path === "string") {
        lines.push(line(seg("failed · ", "fail"), seg(shortTarget(path), "dim")))
      }
    }
    return lines
  },
}

/** Líneas de un flujo, recortadas, con el resumen del resto. */
function cappedLines(lines: readonly string[], limit: number, tone: Tone): ViewLine[] {
  const shown = lines.slice(0, limit)
  const view = shown.map((value) => line(seg(value, tone)))
  const rest = lines.length - shown.length
  if (rest > 0) view.push(line(seg(`… (${rest} more ${rest === 1 ? "line" : "lines"})`, "dim")))
  return view
}

/** argv de una llamada, con comillas solo donde hacen falta. */
function renderArgv(command: string, args: readonly string[]): string {
  return [command, ...args].map(quoteArg).join(" ")
}

function quoteArg(arg: string): string {
  return /^[A-Za-z0-9_./:=@%+,-]+$/.test(arg) ? arg : JSON.stringify(arg)
}

/**
 * Registro de vistas por nombre.
 *
 * Va después de las definiciones a propósito: un `const` usado antes de su inicialización es un
 * error en tiempo de carga, no solo una advertencia de tipos.
 */
const VIEWS: Readonly<Record<string, ToolView>> = {
  read_file: readFileView,
  write_file: writeFileView,
  edit_file: editFileView,
  run_command: runCommandView,
  make_dir: makeDirView,
  remove_path: removePathView,
  move_path: movePathView,
  create_symlink: createSymlinkView,
  read_binary_file: readBinaryFileView,
  write_binary_file: writeBinaryFileView,
  apply_patch: applyPatchView,
  web_search: webSearchView,
}

/** Vista de una tool por nombre; `undefined` si no tiene formato propio. */
export function toolView(name: string): ToolView | undefined {
  return Object.hasOwn(VIEWS, name) ? VIEWS[name] : undefined
}

// --- formato común -----------------------------------------------------------

function failureLine(error: string): ViewLine {
  return line(seg("failed", "fail"), seg(" · ", "dim"), seg(shortError(error), "dim"))
}

function shortError(error: string): string {
  const single = error.replace(/\s+/g, " ").trim()
  return single.length > MAX_ERROR ? `${single.slice(0, MAX_ERROR)}…` : single
}

function shortTarget(target: string): string {
  if (target.length <= MAX_TARGET) return target
  const keep = Math.floor((MAX_TARGET - 1) / 2)
  return `${target.slice(0, keep)}…${target.slice(-(MAX_TARGET - 1 - keep))}`
}

function describeLines(count: number): string {
  return count === 1 ? "1 line" : `${count} lines`
}

function describeReplacements(count: number): string {
  return count === 1 ? "1 replacement" : `${count} replacements`
}

/** Líneas de un texto, sin contar el salto final como una línea vacía. */
function countLines(value: string): number {
  if (value.length === 0) return 0
  let lines = 0
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) === 10) lines++
  }
  if (!value.endsWith("\n")) lines++
  return lines
}

function splitLines(value: string): string[] {
  if (value.length === 0) return []
  const lines = value.split(/\r?\n/)
  if (lines.at(-1) === "") lines.pop()
  return lines
}

function byteLength(value: string): number {
  return encoder.encode(value).length
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const kib = bytes / 1024
  if (kib < 1024) return `${trimZero(kib.toFixed(1))} KiB`
  return `${trimZero((kib / 1024).toFixed(1))} MiB`
}

function trimZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value
}

function pathOf(input: unknown): string | undefined {
  const record = asRecord(input)
  const path = record?.path
  return typeof path === "string" ? path : undefined
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function parseObject(content: string): Record<string, unknown> | undefined {
  if (!content.trimStart().startsWith("{")) return undefined
  try {
    return asRecord(JSON.parse(content))
  } catch {
    return undefined
  }
}

/**
 * Error de una tool, si el resultado lo es.
 *
 * El agente serializa un fallo como `{"error": "..."}`; exigir que sea la única clave evita
 * confundir un archivo JSON leído con un fallo de la tool.
 */
function failureOf(parsed: Record<string, unknown>): string | undefined {
  const value = parsed.error
  return Object.keys(parsed).length === 1 && typeof value === "string" ? value : undefined
}

/** Igual que `failureOf`, pero sobre el texto crudo de `read_file`, que es contenido de archivo. */
function failureOfText(content: string): string | undefined {
  if (content.length > MAX_ERROR_JSON) return undefined
  const parsed = parseObject(content)
  return parsed === undefined ? undefined : failureOf(parsed)
}
