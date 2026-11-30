/**
 * Funciones del catálogo A2UI, implementadas en el renderer.
 *
 * Son las seis del catálogo v1 (`rorqual.dev:a2ui-kit@1`), copiadas del catálogo básico de la
 * especificación v1.0: `formatString`, `formatCurrency`, `formatDate`, `formatNumber`, `required` y
 * `email`. No hay funciones con efectos: las dos de validación devuelven `{ valid, message? }` y las
 * cuatro de formato devuelven un string.
 *
 * El binding pasa el contexto de evaluación como segundo argumento. `formatString` lo necesita
 * porque su plantilla `${…}` se resuelve dentro de la función: los paths y las llamadas anidadas no
 * vienen ya resueltos por `resolveDeep`, solo la cadena.
 */

import { BindingError, joinPath, readPath } from "./binding.js"

/** Un resultado de validación, tal como lo define el protocolo para `returnType: "validationResult"`. */
export function validationResult(valid, message) {
  return message === undefined ? { valid } : { valid, message }
}

/**
 * Coacciona un valor dinámico a booleano.
 *
 * La especificación define la coerción para `DynamicBoolean` y `CheckRule`: un `validationResult` se
 * reduce a su `valid`. El resto de valores se interpreta con la semántica de JavaScript, salvo
 * `null`/`undefined`, que son `false`.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function coerceBoolean(value) {
  if (value === null || value === undefined) return false
  if (typeof value === "boolean") return value
  if (typeof value === "object" && typeof value.valid === "boolean") return value.valid
  return Boolean(value)
}

/**
 * `formatString`: interpola `${…}` en una cadena.
 *
 * Una expresión es un JSON Pointer (`${/order/id}`), un path relativo al item de la plantilla
 * (`${name}`) o una llamada con argumentos con nombre (`${formatDate(value:${/date}, format:'yyyy')}`).
 * `${@index(offset: 1)}` usa el índice del item. `\${` produce un `${` literal.
 *
 * @param {{ value?: unknown }} args
 * @param {{ data?: unknown, scope?: string, index?: number, functions?: unknown }} [context]
 * @returns {string}
 */
export function formatString(args, context = {}) {
  const template = typeof args?.value === "string" ? args.value : stringify(args?.value)
  return interpolate(template, context, 0)
}

/**
 * `formatCurrency`: formatea un número como moneda ISO 4217.
 *
 * @param {{ value?: unknown, currency?: unknown, decimals?: unknown, grouping?: unknown }} args
 * @returns {string}
 */
export function formatCurrency(args) {
  const currency = String(args?.currency ?? "")
  if (currency.length === 0) throw new BindingError("formatCurrency: falta currency")
  return numberFormat(args, { style: "currency", currency })
}

/**
 * `formatNumber`: agrupa y redondea según `decimals`.
 *
 * @param {{ value?: unknown, decimals?: unknown, grouping?: unknown }} args
 * @returns {string}
 */
export function formatNumber(args) {
  return numberFormat(args, {})
}

/**
 * `formatDate`: aplica un patrón TR35 a una fecha ISO (o a una marca de tiempo).
 *
 * @param {{ value?: unknown, format?: unknown }} args
 * @returns {string}
 */
export function formatDate(args) {
  const date = toDate(args?.value)
  if (Number.isNaN(date.getTime())) throw new BindingError("formatDate: fecha inválida")
  const pattern = args?.format
  if (typeof pattern !== "string" || pattern.length === 0) {
    throw new BindingError("formatDate: falta el patrón")
  }
  return applyPattern(date, pattern)
}

/**
 * `required`: el valor no es nulo, indefinido ni vacío.
 *
 * @param {{ value?: unknown }} args
 * @returns {{ valid: boolean, message?: string }}
 */
export function required(args) {
  const value = args?.value
  if (value === null || value === undefined) return validationResult(false)
  if (typeof value === "string") return validationResult(value.trim().length > 0)
  if (Array.isArray(value)) return validationResult(value.length > 0)
  return validationResult(true)
}

const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/

/**
 * `email`: comprueba una dirección de correo.
 *
 * @param {{ value?: unknown }} args
 * @returns {{ valid: boolean, message?: string }}
 */
export function email(args) {
  return validationResult(typeof args?.value === "string" && EMAIL.test(args.value))
}

/** Las seis funciones del catálogo, por nombre. El renderer las entrega al binding. */
export const rendererFunctions = Object.freeze({
  formatString,
  formatCurrency,
  formatDate,
  formatNumber,
  required,
  email,
})

/**
 * @param {{ value?: unknown, decimals?: unknown, grouping?: unknown }} args
 * @param {Intl.NumberFormatOptions} options
 * @returns {string}
 */
function numberFormat(args, options) {
  const value = Number(args?.value)
  if (args?.value === null || args?.value === undefined || !Number.isFinite(value)) {
    throw new BindingError("formato numérico: se esperaba un número finito")
  }
  const decimals = args?.decimals
  if (typeof decimals === "number" && Number.isInteger(decimals) && decimals >= 0) {
    options.minimumFractionDigits = decimals
    options.maximumFractionDigits = decimals
  }
  if (args?.grouping === false) options.useGrouping = false
  return new Intl.NumberFormat(undefined, options).format(value)
}

/**
 * @param {unknown} value
 * @returns {Date}
 */
function toDate(value) {
  if (value instanceof Date) return new Date(value.getTime())
  if (typeof value === "number") return new Date(value)
  if (typeof value === "string") return new Date(value)
  return new Date(Number.NaN)
}

const TOKENS = Object.freeze([
  "yyyy",
  "yy",
  "MMMM",
  "MMM",
  "MM",
  "M",
  "EEEE",
  "EEE",
  "EE",
  "E",
  "dd",
  "d",
  "HH",
  "H",
  "hh",
  "h",
  "mm",
  "m",
  "ss",
  "s",
  "a",
])

/**
 * @param {Date} date
 * @param {string} pattern
 * @returns {string}
 */
function applyPattern(date, pattern) {
  let out = ""
  let index = 0
  while (index < pattern.length) {
    const character = pattern[index]
    if (character === "'") {
      const end = pattern.indexOf("'", index + 1)
      if (end === -1) {
        out += pattern.slice(index + 1)
        break
      }
      out += pattern.slice(index + 1, end)
      index = end + 1
      continue
    }
    const token = TOKENS.find((candidate) => pattern.startsWith(candidate, index))
    if (token !== undefined) {
      out += tokenValue(token, date)
      index += token.length
      continue
    }
    out += character
    index += 1
  }
  return out
}

/**
 * @param {string} token
 * @param {Date} date
 * @returns {string}
 */
function tokenValue(token, date) {
  switch (token) {
    case "yyyy":
      return pad(date.getFullYear(), 4)
    case "yy":
      return pad(date.getFullYear() % 100, 2)
    case "MMMM":
      return new Intl.DateTimeFormat(undefined, { month: "long" }).format(date)
    case "MMM":
      return new Intl.DateTimeFormat(undefined, { month: "short" }).format(date)
    case "MM":
      return pad(date.getMonth() + 1, 2)
    case "M":
      return String(date.getMonth() + 1)
    case "EEEE":
      return new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(date)
    case "EEE":
    case "EE":
    case "E":
      return new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(date)
    case "dd":
      return pad(date.getDate(), 2)
    case "d":
      return String(date.getDate())
    case "HH":
      return pad(date.getHours(), 2)
    case "H":
      return String(date.getHours())
    case "hh":
      return pad(hour12(date), 2)
    case "h":
      return String(hour12(date))
    case "mm":
      return pad(date.getMinutes(), 2)
    case "m":
      return String(date.getMinutes())
    case "ss":
      return pad(date.getSeconds(), 2)
    case "s":
      return String(date.getSeconds())
    case "a":
      return date.getHours() < 12 ? "AM" : "PM"
    default:
      return token
  }
}

/** @param {Date} date */
function hour12(date) {
  const hour = date.getHours() % 12
  return hour === 0 ? 12 : hour
}

/** @param {number} value @param {number} width */
function pad(value, width) {
  return String(value).padStart(width, "0")
}

/**
 * @param {string} template
 * @param {Parameters<typeof formatString>[1]} context
 * @param {number} depth
 * @returns {string}
 */
function interpolate(template, context, depth) {
  if (depth > 8) throw new BindingError("formatString: expresiones demasiado anidadas")
  let out = ""
  let index = 0
  while (index < template.length) {
    const start = template.indexOf("${", index)
    if (start === -1) {
      out += template.slice(index)
      break
    }
    if (start > index && template[start - 1] === "\\") {
      out += `${template.slice(index, start - 1)}${"$"}{`
      index = start + 2
      continue
    }
    out += template.slice(index, start)
    const end = findClose(template, start + 2)
    if (end === -1) throw new BindingError("formatString: falta el cierre de una expresión")
    out += stringify(evaluate(template.slice(start + 2, end), context, depth + 1))
    index = end + 1
  }
  return out
}

/**
 * @param {string} source
 * @param {number} start
 * @returns {number}
 */
function findClose(source, start) {
  let depth = 1
  let quote = ""
  for (let index = start; index < source.length; index += 1) {
    const character = source[index]
    if (quote !== "") {
      if (character === "\\") index += 1
      else if (character === quote) quote = ""
      continue
    }
    if (character === "'" || character === '"') {
      quote = character
      continue
    }
    if (character === "{" && source[index - 1] === "$") {
      depth += 1
      continue
    }
    if (character === "}") {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

/**
 * @param {string} source
 * @param {Parameters<typeof formatString>[1]} context
 * @param {number} depth
 * @returns {unknown}
 */
function evaluate(source, context, depth) {
  const expression = source.trim()
  if (expression === "") return ""
  const call = /^(@?[A-Za-z_][A-Za-z0-9_.-]*)\s*\((.*)\)$/s.exec(expression)
  if (call !== null) return callNamed(call[1], splitArguments(call[2]), context, depth)
  if (expression.startsWith("/")) return readPath(context.data, expression)
  if (/^[A-Za-z_][A-Za-z0-9_.-]*(\/[^/]*)*$/.test(expression)) {
    return readPath(context.data, joinPath(context.scope, expression))
  }
  if (/^-?\d+(\.\d+)?$/.test(expression)) return Number(expression)
  if (expression === "true") return true
  if (expression === "false") return false
  if (expression === "null") return null
  throw new BindingError(`formatString: expresión no soportada: ${expression}`)
}

/**
 * @param {string} source
 * @returns {string[]}
 */
function splitArguments(source) {
  if (source.trim() === "") return []
  const parts = []
  let start = 0
  let depth = 0
  let quote = ""
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]
    if (quote !== "") {
      if (character === "\\") index += 1
      else if (character === quote) quote = ""
      continue
    }
    if (character === "'" || character === '"') {
      quote = character
      continue
    }
    if (character === "{" && source[index - 1] === "$") depth += 1
    else if (character === "}") depth -= 1
    else if (character === "," && depth === 0) {
      parts.push(source.slice(start, index))
      start = index + 1
    }
  }
  parts.push(source.slice(start))
  return parts.map((part) => part.trim()).filter((part) => part.length > 0)
}

/**
 * @param {string} name
 * @param {string[]} parts
 * @param {Parameters<typeof formatString>[1]} context
 * @param {number} depth
 * @returns {unknown}
 */
function callNamed(name, parts, context, depth) {
  const args = {}
  for (const part of parts) {
    const separator = findArgumentSeparator(part)
    if (separator === -1) {
      throw new BindingError(`formatString: argumento sin nombre en ${name}`)
    }
    const key = part.slice(0, separator).trim()
    const value = part.slice(separator + 1).trim()
    if (key.length === 0) throw new BindingError(`formatString: argumento sin nombre en ${name}`)
    args[key] = parseArgument(value, context, depth)
  }
  if (name === "@index") {
    const offset = typeof args.offset === "number" ? args.offset : 0
    return (context.index ?? 0) + offset
  }
  const registry = context.functions
  const fn = registry instanceof Map ? registry.get(name) : registry?.[name]
  if (typeof fn !== "function") throw new BindingError(`función desconocida: ${name}`)
  return fn(args, context)
}

/**
 * @param {string} part
 * @returns {number}
 */
function findArgumentSeparator(part) {
  let quote = ""
  for (let index = 0; index < part.length; index += 1) {
    const character = part[index]
    if (quote !== "") {
      if (character === "\\") index += 1
      else if (character === quote) quote = ""
      continue
    }
    if (character === "'" || character === '"') quote = character
    else if (character === ":") return index
  }
  return -1
}

/**
 * @param {string} source
 * @param {Parameters<typeof formatString>[1]} context
 * @param {number} depth
 * @returns {unknown}
 */
function parseArgument(source, context, depth) {
  if (source.startsWith("${") && source.endsWith("}")) {
    return evaluate(source.slice(2, -1), context, depth + 1)
  }
  if (
    source.length >= 2 && (source[0] === "'" || source[0] === '"') && source.at(-1) === source[0]
  ) {
    return source.slice(1, -1).replaceAll("\\'", "'").replaceAll('\\"', '"')
  }
  return evaluate(source, context, depth + 1)
}

/**
 * Conversión a string de una interpolación: nulo e indefinido son cadena vacía y los objetos se
 * serializan como JSON, como fija la especificación.
 *
 * @param {unknown} value
 * @returns {string}
 */
function stringify(value) {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  try {
    return JSON.stringify(value) ?? ""
  } catch {
    return String(value)
  }
}
