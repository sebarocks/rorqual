/**
 * Resumen de un resultado de tool para el cliente web (M22.4).
 *
 * El cuerpo de un resultado —el archivo que devuelve `read_file`, la confirmación de `write_file`
 * con el contenido escrito, la salida de `run_command`— puede ser enorme, así que la tarjeta lo deja
 * plegado y solo enseña este resumen. No es la vista: cuenta líneas y bytes, dice el código de
 * salida de un comando o la operación de una escritura y, sobre todo, si la tool falló, para que lo
 * plegado siga diciendo algo.
 *
 * Las formas que reconoce son las de [`rorqual/src/tool-view.ts`](../../rorqual/src/tool-view.ts)
 * —la presentación de la CLI—, repetidas aquí porque el cliente se sirve sin build y no comparte
 * código con el harness. Falla abierto, como aquella: un resultado que no reconoce se resume con
 * líneas y bytes, y una tool nueva no rompe la tarjeta.
 */

/** Un resultado mayor que esto no se intenta leer como sobre de error: es contenido. */
const MAX_ERROR_JSON = 4096
/** Tope del texto de error en el resumen, para que una traza no llene la cabecera. */
const MAX_ERROR = 160

/** @typedef {{ failed: boolean, summary: string }} ToolResultSummary */

/**
 * Resume el resultado de una tool.
 *
 * `failed` cubre las dos formas de fallo que el transcript distingue: el sobre `{"error": "…"}` que
 * serializa el agente y una salida de `run_command` distinta de cero. La tarjeta lo usa solo para
 * marcar el resumen en color; la decisión de plegar no depende de él.
 *
 * @param {string | undefined} name Nombre de la tool, tal como lo publicó el modelo.
 * @param {string} content Resultado tal como lo ve el modelo.
 * @returns {ToolResultSummary}
 */
export function describeToolResult(name, content) {
  const text = content ?? ""
  // Un archivo leído puede ser un JSON enorme: parsearlo en cada repintado sería trabajo perdido y
  // confundiría contenido con sobre, así que solo se intenta con lo que podría ser un error.
  const parsed = text.length <= MAX_ERROR_JSON ? parseObject(text) : undefined
  const failure = failureOf(parsed)
  if (failure !== undefined) return { failed: true, summary: `failed · ${shortError(failure)}` }

  if (name === "run_command") {
    const command = commandSummary(parsed)
    if (command !== undefined) return command
  }

  const write = writeSummary(parsed)
  if ((name === "write_file" || name === "edit_file") && write !== undefined) {
    return { failed: false, summary: write }
  }

  return { failed: false, summary: sizeSummary(text) }
}

/**
 * Resumen de la salida de `run_command`: el código de salida y el total de líneas.
 *
 * `undefined` si el resultado no tiene la forma del contrato —un backend o un artefacto puede
 * devolver otra cosa—, y entonces decide el resumen genérico.
 *
 * @param {Record<string, unknown> | undefined} parsed
 * @returns {{ failed: boolean, summary: string } | undefined}
 */
function commandSummary(parsed) {
  if (parsed === undefined) return undefined
  const { code, stdout, stderr } = parsed
  if (typeof code !== "number" || typeof stdout !== "string" || typeof stderr !== "string") {
    return undefined
  }
  const lines = lineCount(stdout) + lineCount(stderr)
  const head = `exit ${code} · ${lines === 0 ? "sin salida" : describeLines(lines)}`
  const truncated = parsed.truncated === true ? " · truncated" : ""
  return { failed: code !== 0, summary: `${head}${truncated}` }
}

/**
 * Resumen de una escritura: la operación, las líneas escritas —si el resultado trae `after`— y el
 * tamaño. Es la misma información de cabecera que pinta la CLI; el diff no entra aquí.
 *
 * @param {Record<string, unknown> | undefined} parsed
 * @returns {string | undefined}
 */
function writeSummary(parsed) {
  if (parsed === undefined) return undefined
  const { operation, bytes } = parsed
  if (
    (operation !== "create" && operation !== "update") ||
    typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0
  ) {
    return undefined
  }
  const lines = typeof parsed.after === "string"
    ? ` · ${describeLines(lineCount(parsed.after))}`
    : ""
  return `${operation === "create" ? "created" : "updated"}${lines} · ${formatBytes(bytes)}`
}

/** Resumen genérico: el contenido no se reconoce, pero su tamaño sí se puede decir. */
function sizeSummary(text) {
  if (text.length === 0) return "sin contenido"
  return `${describeLines(lineCount(text))} · ${formatBytes(byteLength(text))}`
}

/**
 * Error de una tool, si el resultado lo es.
 *
 * El agente serializa un fallo como `{"error": "…"}`; exigir que sea la única clave evita confundir
 * un archivo JSON leído con un fallo de la tool.
 *
 * @param {Record<string, unknown> | undefined} parsed
 * @returns {string | undefined}
 */
function failureOf(parsed) {
  if (parsed === undefined) return undefined
  const value = parsed.error
  return Object.keys(parsed).length === 1 && typeof value === "string" ? value : undefined
}

/**
 * Un fallo en una línea: una traza de varias líneas no aporta nada en una cabecera plegada.
 *
 * @param {string} error
 */
function shortError(error) {
  const single = error.replace(/\s+/g, " ").trim()
  return single.length > MAX_ERROR ? `${single.slice(0, MAX_ERROR)}…` : single
}

/**
 * Líneas de un texto, sin contar el salto final como una línea vacía.
 *
 * @param {string} value
 */
function lineCount(value) {
  if (value.length === 0) return 0
  let lines = 1
  for (let index = 0; index < value.length; index++) {
    if (value.charCodeAt(index) === 10) lines++
  }
  return value.endsWith("\n") ? lines - 1 : lines
}

/** @param {number} count */
function describeLines(count) {
  return count === 1 ? "1 línea" : `${count} líneas`
}

/**
 * Bytes de un texto en UTF-8: el tamaño del archivo, no el de la cadena de JavaScript.
 *
 * @param {string} value
 */
function byteLength(value) {
  return new TextEncoder().encode(value).length
}

/** @param {number} bytes */
function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  const kib = bytes / 1024
  if (kib < 1024) return `${trimZero(kib.toFixed(1))} KiB`
  return `${trimZero((kib / 1024).toFixed(1))} MiB`
}

/** @param {string} value */
function trimZero(value) {
  return value.endsWith(".0") ? value.slice(0, -2) : value
}

/**
 * Objeto JSON del resultado, si el texto lo es.
 *
 * @param {string} content
 * @returns {Record<string, unknown> | undefined}
 */
function parseObject(content) {
  if (!content.trimStart().startsWith("{")) return undefined
  try {
    const parsed = JSON.parse(content)
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? parsed
      : undefined
  } catch {
    return undefined
  }
}
