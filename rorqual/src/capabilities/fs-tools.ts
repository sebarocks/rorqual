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
import type { Component } from "@stroma/core"
import type { FsService, ToolDefinition } from "../contracts.ts"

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
 * Registra las tools de mutación `write_file` y `edit_file` (M10).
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
      if (ctx.fs.writable !== true) {
        throw new Error("fsWriteTools requires an fs provider with writable: true")
      }
      yield ctx.tools.register(writeFileTool(ctx.fs))
      yield ctx.tools.register(editFileTool(ctx.fs))
    },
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
