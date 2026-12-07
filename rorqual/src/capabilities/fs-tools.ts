/**
 * Tools de `fs` (M10, D240).
 *
 * Viven en un módulo aparte de la capacidad: `fsProvider` publica el servicio y estas familias solo
 * traducen el input del modelo a llamadas del servicio. La separación permite que la composición
 * monte una familia y no otra —lectura sin escritura— y que las mutaciones nuevas se agrupen por
 * feature sin tocar la capacidad (D252).
 *
 * Ninguna tool declara `approval`: la pide el servicio, que es la frontera que escribe, y así una
 * llamada directa al servicio tampoco se salta la autorización (misma regla que `shell`, D93). Cada
 * retirada se cede como etapa del efecto, así que descargar el componente retira sus tools del
 * registro (D87).
 */
import type { Component } from "../contracts.ts"
import type { FsFeatures, FsService, ToolDefinition } from "../contracts.ts"
import { decodeBase64, encodeBase64 } from "../base64.ts"

/**
 * Registra las tools `read_file` y `list_dir` sobre el `fs` de la sesión.
 *
 * Las tools no acceden al filesystem por su cuenta: solo hablan con el servicio.
 */
export function fsTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register(readFileTool(ctx.fs))
      yield ctx.tools.register(listDirectoryTool(ctx.fs))
    },
  }
}

/**
 * Registra las tools de mutación `write_file`, `edit_file` y `remove_path` (M10, D247).
 *
 * Es un componente **aparte** para que montar lectura no conceda escritura: la composición decide.
 * Exige un `fs` con `writable: true` y falla al montarse si no lo es, porque una tool registrada que
 * siempre falla es peor que una composición incorrecta que no arranca.
 */
export function fsWriteTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      requireFamily(ctx.fs, "write", "fsWriteTools")
      yield ctx.tools.register(writeFileTool(ctx.fs))
      yield ctx.tools.register(editFileTool(ctx.fs))
      yield ctx.tools.register(removePathTool(ctx.fs))
    },
  }
}

/** Registra `make_dir`, la familia de directorios (feature `dirs`, D252). */
export function fsDirTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      requireFamily(ctx.fs, "dirs", "fsDirTools")
      yield ctx.tools.register(makeDirectoryTool(ctx.fs))
    },
  }
}

/** Registra `move_path`, la familia de movimiento (feature `move`, D252). */
export function fsMoveTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      requireFamily(ctx.fs, "move", "fsMoveTools")
      yield ctx.tools.register(movePathTool(ctx.fs))
    },
  }
}

/** Registra `create_symlink`, la familia de enlaces (feature `links`, D252). */
export function fsLinkTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      requireFamily(ctx.fs, "links", "fsLinkTools")
      yield ctx.tools.register(createSymlinkTool(ctx.fs))
    },
  }
}

/** Registra las tools binarias (feature `bytes`, D252, D253). */
export function fsByteTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      requireFamily(ctx.fs, "bytes", "fsByteTools")
      yield ctx.tools.register(readBinaryFileTool(ctx.fs))
      yield ctx.tools.register(writeBinaryFileTool(ctx.fs))
    },
  }
}

/** Registra `apply_patch`, la familia de parches (feature `write`, D252, D255). */
export function fsPatchTools(): Component {
  return {
    inject: ["tools", "fs"],
    provide: [],
    apply: async function* (ctx) {
      requireFamily(ctx.fs, "write", "fsPatchTools")
      yield ctx.tools.register(applyPatchTool(ctx.fs))
    },
  }
}

/** Puerta común de una familia: montaje escribible y la feature que la familia necesita (D252). */
function requireFamily(fs: FsService, feature: keyof FsFeatures, family: string): void {
  if (fs.writable !== true) {
    throw new Error(`${family} requires an fs provider with writable: true`)
  }
  if (fs.features[feature] !== true) {
    throw new Error(`${family} requires the backend to declare the ${feature} feature`)
  }
}

function readFileTool(fs: FsService): ToolDefinition {
  return {
    name: "read_file",
    // La lectura anota la versión observada en la política del árbol que la registró —es la guarda
    // del `write_file` de esa sesión—, así que no se hereda: un preset monta su propio `fs` (M11,
    // D198).
    authority: "service",
    // La descripción se computa al leerla, no al registrar la tool: un `update` de `maxBytes` no
    // puede dejar al modelo con el límite anterior (6.5).
    get description() {
      return `Read a UTF-8 text file from the configured filesystem backend (at most ${fs.limits.maxBytes} bytes; the backend resolves the path). A file that is not valid UTF-8 fails instead of being returned. Reading a file records its version, which a later write or edit must match; reading a missing file records that it is absent.`
    },
    inputSchema: pathSchema("Path resolved by the filesystem backend."),
    execute(input) {
      return fs.readTextFile(readPath(input, "read_file"))
    },
  }
}

function listDirectoryTool(fs: FsService): ToolDefinition {
  return {
    name: "list_dir",
    // Igual que `read_file`: el listado es del `fs` que la montó (M11).
    authority: "service",
    get description() {
      return `List a directory through the filesystem backend; returns display paths. Fails when the directory exceeds ${fs.limits.maxEntries} entries.`
    },
    inputSchema: pathSchema("Directory path resolved by the filesystem backend."),
    execute(input) {
      return fs.listDirectory(readPath(input, "list_dir"))
    },
  }
}

function writeFileTool(fs: FsService): ToolDefinition {
  return {
    name: "write_file",
    // La escritura la autoriza el servicio, no el seam: un árbol derivado que copiara esta
    // definición saltaría su propia política y le pediría la decisión al padre (M11, D198).
    authority: "service",
    get description() {
      return `Write a complete UTF-8 text file through the filesystem backend (at most ${fs.limits.maxBytes} bytes). An existing file must have been read in this session and be unchanged since; a new file is created only if its directory exists. Every write needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path resolved by the filesystem backend.",
        },
        content: { type: "string", description: "Complete new content of the file." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
    // El modelo no necesita `before`/`after`; el diff queda en `toolResult` para la UI (D257).
    modelResult: projectWrite,
    execute(input, signal) {
      const record = readRecord(input, "write_file")
      return fs.writeTextFile(
        readString(record, "path", "write_file"),
        readString(record, "content", "write_file"),
        signal,
      )
    },
  }
}

function editFileTool(fs: FsService): ToolDefinition {
  return {
    name: "edit_file",
    // Igual que `write_file`: autoriza el servicio, así que no se hereda a un subárbol (M11).
    authority: "service",
    get description() {
      return `Replace exact text in a file through the filesystem backend. The file must have been read in this session; the edit applies to the content read by this call and the result reports whether it changed since that earlier read. Without replace_all the old text must appear exactly once; the file keeps its path and every edit needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path resolved by the filesystem backend.",
        },
        old_text: { type: "string", description: "Exact text to find." },
        new_text: { type: "string", description: "Exact text to put in its place." },
        replace_all: {
          type: "boolean",
          description: "Replace every occurrence; by default exactly one is required.",
        },
      },
      required: ["path", "old_text", "new_text"],
      additionalProperties: false,
    },
    // Igual que `write_file`: la proyección quita el diff, que sigue en `toolResult` (D257).
    modelResult: projectWrite,
    execute(input, signal) {
      const record = readRecord(input, "edit_file")
      const replaceAll = record.replace_all
      if (replaceAll !== undefined && typeof replaceAll !== "boolean") {
        throw new TypeError("edit_file requires replace_all to be a boolean")
      }
      return fs.editTextFile(
        readString(record, "path", "edit_file"),
        {
          oldText: readString(record, "old_text", "edit_file"),
          newText: readString(record, "new_text", "edit_file"),
          ...(replaceAll === undefined ? {} : { replaceAll }),
        },
        signal,
      )
    },
  }
}

function removePathTool(fs: FsService): ToolDefinition {
  return {
    name: "remove_path",
    // Borrar muta el workspace: autoriza el servicio, no el seam (M11, D198).
    authority: "service",
    get description() {
      return `Remove a file or an empty directory through the filesystem backend. A directory with entries fails and recursive deletion is not supported; a configured root is refused. Every removal needs an allowed authorization decision of its own.`
    },
    inputSchema: pathSchema("File or empty directory path resolved by the filesystem backend."),
    execute(input, signal) {
      return fs.removePath(readPath(input, "remove_path"), signal)
    },
  }
}

function makeDirectoryTool(fs: FsService): ToolDefinition {
  return {
    name: "make_dir",
    authority: "service",
    get description() {
      return `Create a directory through the filesystem backend. Missing parent directories are created by default; an existing directory is a no-op and a file in the way fails. Every creation needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Directory path resolved by the filesystem backend.",
        },
        parents: {
          type: "boolean",
          description: "Create missing parents; true by default.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    },
    execute(input, signal) {
      const record = readRecord(input, "make_dir")
      const parents = record.parents
      if (parents !== undefined && typeof parents !== "boolean") {
        throw new TypeError("make_dir requires parents to be a boolean")
      }
      return fs.makeDirectory(
        readString(record, "path", "make_dir"),
        parents === undefined ? undefined : { parents },
        signal,
      )
    },
  }
}

function movePathTool(fs: FsService): ToolDefinition {
  return {
    name: "move_path",
    authority: "service",
    get description() {
      return `Move a file or directory through the filesystem backend without overwriting: an occupied destination fails, and so does a configured root. Moving across devices is not supported. Every move needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Source path resolved by the filesystem backend." },
        destination: {
          type: "string",
          description: "Destination path resolved by the filesystem backend; it must not exist.",
        },
      },
      required: ["path", "destination"],
      additionalProperties: false,
    },
    execute(input, signal) {
      const record = readRecord(input, "move_path")
      return fs.movePath(
        readString(record, "path", "move_path"),
        readString(record, "destination", "move_path"),
        signal,
      )
    },
  }
}

function createSymlinkTool(fs: FsService): ToolDefinition {
  return {
    name: "create_symlink",
    authority: "service",
    get description() {
      return `Create a symbolic link through the filesystem backend. The target must stay inside the configured roots and the link path must not exist. Every link needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Path of the new link, resolved by the filesystem backend.",
        },
        target: {
          type: "string",
          description: "Path the link points to, resolved and contained inside the roots.",
        },
      },
      required: ["path", "target"],
      additionalProperties: false,
    },
    execute(input, signal) {
      const record = readRecord(input, "create_symlink")
      return fs.createSymlink(
        readString(record, "target", "create_symlink"),
        readString(record, "path", "create_symlink"),
        signal,
      )
    },
  }
}

function readBinaryFileTool(fs: FsService): ToolDefinition {
  return {
    name: "read_binary_file",
    authority: "service",
    get description() {
      return `Read a file as bytes through the filesystem backend (at most ${fs.limits.maxBytes} bytes). The content travels as base64; the result also reports the size and the version, and records the observation.`
    },
    inputSchema: pathSchema("File path resolved by the filesystem backend."),
    async execute(input) {
      const result = await fs.readBinaryFile(readPath(input, "read_binary_file"))
      return {
        path: result.path,
        bytes: result.bytes.length,
        base64: encodeBase64(result.bytes),
        version: result.version,
      }
    },
  }
}

function writeBinaryFileTool(fs: FsService): ToolDefinition {
  return {
    name: "write_binary_file",
    authority: "service",
    get description() {
      return `Write bytes to a file through the filesystem backend (at most ${fs.limits.maxBytes} bytes, given as base64). Creating a new file does not require a previous read; replacing one is guarded against a change during the call, and the result records the new version. Every write needs an allowed authorization decision.`
    },
    inputSchema: {
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "File path resolved by the filesystem backend.",
        },
        base64: { type: "string", description: "Complete file content, base64 encoded." },
      },
      required: ["path", "base64"],
      additionalProperties: false,
    },
    execute(input, signal) {
      const record = readRecord(input, "write_binary_file")
      return fs.writeBinaryFile(
        readString(record, "path", "write_binary_file"),
        decodeBase64(readString(record, "base64", "write_binary_file")),
        signal,
      )
    },
  }
}

function applyPatchTool(fs: FsService): ToolDefinition {
  return {
    name: "apply_patch",
    // Una sola autorización por parche, pedida por el servicio después de pre-validar (D256).
    authority: "service",
    get description() {
      return `Apply a patch in the Codex format to files through the filesystem backend. Begin with "*** Begin Patch" and end with "*** End Patch"; use "*** Add File: path", "*** Update File: path" (optionally followed by "*** Move to: path"), and "*** Delete File: path". Update blocks use "@@" anchors and lines starting with "+", "-" or a space, with "*** End of File" for the tail. The matched block must be unique (give more context if it is not). Add does not create parent directories, Update requires the file to have been read in this session, Delete only removes files, and a Move never overwrites its destination. Each file's content is bounded by ${fs.limits.maxBytes} bytes; a failed write reports a partial result and nothing is rolled back.`
    },
    inputSchema: {
      type: "object",
      properties: {
        patch: { type: "string", description: "The complete patch text." },
      },
      required: ["patch"],
      additionalProperties: false,
    },
    execute(input, signal) {
      return fs.applyPatch(
        readString(readRecord(input, "apply_patch"), "patch", "apply_patch"),
        signal,
      )
    },
  }
}

/**
 * Proyección compacta de una escritura para el modelo (D257).
 *
 * Quita `before`/`after` —que pueden ser dos veces el archivo— y conserva lo que el modelo necesita:
 * ruta, operación, tamaño, versión, reemplazos y si la edición se rebasó. Un resultado con otra
 * forma se devuelve tal cual, para no inventar una proyección que no encaja.
 */
function projectWrite(result: unknown): unknown {
  const written = asRecord(result)
  if (written === undefined) return result
  const target = asRecord(written.target)
  const path = target?.displayPath
  const operation = written.operation
  const bytes = written.bytes
  if (typeof path !== "string" || typeof operation !== "string" || typeof bytes !== "number") {
    return result
  }
  return {
    path,
    operation,
    bytes,
    ...(typeof written.version === "string" ? { version: written.version } : {}),
    ...(typeof written.replacements === "number" ? { replacements: written.replacements } : {}),
    ...(written.rebased === true ? { rebased: true } : {}),
  }
}

/** Vista de un valor JSON como objeto, sin confiar en su forma. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function pathSchema(description: string): unknown {
  return {
    type: "object",
    properties: { path: { type: "string", description } },
    required: ["path"],
    additionalProperties: false,
  }
}

/** Valida el input de una tool de ruta sin confiar en el esquema. */
function readPath(input: unknown, tool: string): string {
  return readString(readRecord(input, tool), "path", tool)
}

/** Valida que el input sea un objeto, sin confiar en el esquema. */
function readRecord(input: unknown, tool: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new TypeError(`${tool} requires an input object`)
  }
  return input as Record<string, unknown>
}

/** Valida un campo de texto del input de una tool. */
function readString(
  record: Record<string, unknown>,
  field: string,
  tool: string,
): string {
  const value = record[field]
  if (typeof value !== "string") throw new TypeError(`${tool} requires a ${field} string`)
  return value
}
