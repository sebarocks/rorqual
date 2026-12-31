/**
 * Lectura y validación del manifiesto de despliegue (M16.2; D210, D223).
 *
 * El manifiesto es dato inerte: se valida campo a campo y se traduce a lo que el índice del perfil
 * guarda. No se importa, no se evalúa y no nombra rutas del host, así que el mismo documento vale en
 * cualquier runtime que monte la plataforma.
 *
 * Desde A2 el nodo es un **árbol**: `entry` es el texto de `mod.js` y `files` los demás archivos que
 * el artefacto lee por `ctx.artifact(ruta)`. `format` y `link` son dos ejes distintos (D223):
 * `source`/`bundle` se montan, `tree`/`wasm` se reservan, y `link: "resolved"` queda para la Etapa C.
 * Las reglas que el esquema nombra y esta fase no ejecuta se rechazan con un código estable y un
 * mensaje que dice qué falta.
 */
import type {
  ArtifactTree,
  CapabilityReport,
  CapabilityState,
  CapabilityValue,
  CreateComponentInput,
  ExtensionFormat,
  ExtensionManifest,
  ExtensionProvenance,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { ARTIFACT_ENTRY, readArtifactTree } from "./artifact-tree.ts"
import {
  checkSource,
  EXTENSION_MAX_KEYS,
  EXTENSION_SOURCE_MAX_BYTES,
  isVersion,
  readFiles,
  readFormat,
  readId,
  readLink,
  readMount,
  readPurpose,
  readSource,
} from "./extension-source.ts"

/** Tope del bundle final: es más grande que un fuente porque incluye sus dependencias. */
export const EXTENSION_BUNDLE_MAX_BYTES = 256 * 1024
/** Tope de efectos declarados. */
export const EXTENSION_MAX_EFFECTS = 16
/** Tope de la etiqueta de versión del autor. */
const VERSION_LABEL_MAX = 64
/** Tope de la explicación en lenguaje natural de lo que la extensión necesita (D333). */
const NEEDS_MAX_LENGTH = 400
const EFFECT_MAX_LENGTH = 200

const CAPABILITY_STATES: readonly CapabilityState[] = ["verified", "declared", "unverified"]

/**
 * Informe con todo `unverified`: es lo que se muestra cuando el autor no declaró nada.
 *
 * No significa «no lo hace»: significa que no se observó ni se declaró (D160). La tarjeta tiene que
 * poder decir eso sin mentir.
 */
export function unverifiedReport(): CapabilityReport {
  return {
    network: { value: "none", state: "unverified" },
    timers: { value: false, state: "unverified" },
    fs: { value: false, state: "unverified" },
    shell: { value: false, state: "unverified" },
    hooks: { value: [], state: "unverified" },
    globals: { value: [], state: "unverified" },
  }
}

/**
 * Lee un manifiesto de despliegue.
 *
 * Lanza `HarnessError` con código estable: el mensaje dice qué regla falló para que el modelo
 * corrija la llamada sin adivinar, y el código permite al transporte distinguir un manifiesto
 * inválido de un formato o un enlace que esta fase no admite.
 */
export function readExtensionManifest(input: unknown): ExtensionManifest {
  if (!isRecord(input)) {
    throw invalid("expected an object with id, purpose, format, scope, entry and capabilities")
  }
  const id = readId(input.id)
  const purpose = readPurpose(input.purpose)
  const needs = input.needs === undefined
    ? undefined
    : readLabel(input.needs, "needs", NEEDS_MAX_LENGTH)
  const format = readFormat(input.format)
  if (format === undefined) throw invalid('format is required and must be "source" or "bundle"')
  const link = readLink(input.link) ?? "inline"
  const scope = readScope(input.scope)
  const mount = readMount(input.mount) ?? "session"
  const entry = readEntry(input.entry, format)
  const files = readFiles(input.files) ?? []
  const violations = checkSource(entry)
  if (violations.length > 0) {
    throw invalid(`entry is not portable: ${violations.join("; ")}`)
  }
  // El árbol se valida aquí, antes de que la instalación escriba nada: rutas, topes, colisiones y
  // tamaño total. `files` no puede repetir `mod.js`: el módulo de entrada es `entry`.
  readArtifactTree({ files: [{ path: ARTIFACT_ENTRY, content: entry }, ...files] })
  const provides = readKeys(input.provides, "provides")
  const consumes = readKeys(input.consumes, "consumes")
  for (const key of provides) {
    if (consumes.includes(key)) {
      throw invalid(`provides and consumes cannot share the key "${key}"`)
    }
  }
  const effects = readLabels(input.effects, "effects", EXTENSION_MAX_EFFECTS, EFFECT_MAX_LENGTH)
  const capabilities = input.capabilities === undefined
    ? unverifiedReport()
    : readCapabilityReport(input.capabilities)
  const version = input.version === undefined ? undefined : readVersionLabel(input.version)
  const provenance = readProvenance(input.provenance, format, input.builtWith)
  const builtWith = input.builtWith === undefined
    ? undefined
    : readLabel(input.builtWith, "builtWith", VERSION_LABEL_MAX)
  if (format === "bundle" && builtWith === undefined) {
    throw invalid('format "bundle" requires builtWith (the builder and its version)')
  }
  const sourceHash = input.sourceHash === undefined ? undefined : readSourceHash(input.sourceHash)
  if (format === "source" && provenance.kind === "built") {
    throw invalid('a source artifact cannot declare provenance "built"; use format "bundle"')
  }
  const descriptor = input.descriptor === undefined ? undefined : readDescriptor(input.descriptor)
  return Object.freeze({
    id,
    ...(version === undefined ? {} : { version }),
    purpose,
    ...(needs === undefined ? {} : { needs }),
    format,
    link,
    scope,
    mount,
    entry,
    files: Object.freeze([...files]),
    provides,
    consumes,
    effects,
    capabilities,
    ...(builtWith === undefined ? {} : { builtWith }),
    ...(sourceHash === undefined ? {} : { sourceHash }),
    provenance,
    ...(descriptor === undefined ? {} : { descriptor }),
  })
}

/** Traduce un manifiesto ya validado a la entrada que el índice y el store guardan. */
export function manifestToCreateInput(manifest: ExtensionManifest): CreateComponentInput {
  return {
    id: manifest.id,
    purpose: manifest.purpose,
    // La declaración del índice usa los nombres del contrato de Stroma: lo que el artefacto
    // consume se inyecta y lo que produce se publica.
    inject: [...manifest.consumes],
    provide: [...manifest.provides],
    source: manifest.entry,
    files: [...manifest.files],
    link: manifest.link,
    format: manifest.format,
    mount: manifest.mount,
  }
}

/**
 * Reconstruye el manifiesto de una entrada ya validada por el canal humano.
 *
 * El camino `profile --install` acepta la forma corta (`id`, `purpose`, `inject`, `provide`,
 * `source`), que no trae `format`, `link`, `mount` ni `capabilities`. Para resolver el plan «después»
 * hace falta un manifiesto, y fabricarlo aquí evita que el lanzador duplique la construcción del
 * nodo sintético. Los campos que la forma corta no declara toman el valor por omisión del despliegue.
 */
export function manifestFromCreateInput(input: CreateComponentInput): ExtensionManifest {
  return Object.freeze({
    id: input.id,
    purpose: input.purpose,
    format: input.format ?? "source",
    link: input.link ?? "inline",
    scope: "profile",
    mount: input.mount ?? "session",
    entry: input.source,
    files: Object.freeze([...(input.files ?? [])]),
    // El índice usa los nombres de Stroma: `inject` consume y `provide` publica.
    provides: Object.freeze([...input.provide]),
    consumes: Object.freeze([...input.inject]),
    effects: Object.freeze([]),
    capabilities: unverifiedReport(),
    provenance: Object.freeze({ kind: "authored" }),
  })
}

/**
 * Árbol del manifiesto: `mod.js` más los assets declarados.
 *
 * Es la pieza que la instalación hashea y escribe. La validación es la misma de arriba; una llamada
 * con un `files` inválido falla antes de tocar el store.
 */
export function manifestTree(manifest: ExtensionManifest): ArtifactTree {
  return readArtifactTree({
    files: [{ path: ARTIFACT_ENTRY, content: manifest.entry }, ...manifest.files],
  })
}

/** Ámbito de la declaración; solo vive `profile` (D156). */
function readScope(value: unknown): "profile" | "session" {
  if (value === "profile") return value
  if (value === "session") {
    throw new HarnessError(
      HarnessErrorCode.UNSUPPORTED_SCOPE,
      'scope "session" was retired by M16 (D156): an extension is a profile deployment',
    )
  }
  throw invalid('scope must be "profile" or "session"')
}

/** Texto del módulo, con el tope que corresponde a su formato. */
function readEntry(value: unknown, format: ExtensionFormat): string {
  if (format === "tree" || format === "wasm") {
    throw new HarnessError(
      HarnessErrorCode.UNSUPPORTED_FORMAT,
      `format "${format}" has no single module entry and is not mounted today (D223)`,
    )
  }
  const maxBytes = format === "bundle" ? EXTENSION_BUNDLE_MAX_BYTES : EXTENSION_SOURCE_MAX_BYTES
  try {
    return readSource(value, maxBytes)
  } catch (error) {
    throw error instanceof HarnessError
      ? new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `entry ${error.message.replace(/^source /, "")}`,
      )
      : error
  }
}

/** Lista de keys de dependencia, sin duplicados y con tope. */
function readKeys(value: unknown, field: "provides" | "consumes"): readonly string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw invalid(`${field} must be an array of service keys`)
  if (value.length > EXTENSION_MAX_KEYS) {
    throw invalid(`${field} cannot declare more than ${EXTENSION_MAX_KEYS} keys`)
  }
  const keys: string[] = []
  for (const key of value) {
    if (typeof key !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(key)) {
      throw invalid(`${field} contains an invalid service key: ${JSON.stringify(key)}`)
    }
    if (keys.includes(key)) throw invalid(`${field} contains the duplicate key "${key}"`)
    keys.push(key)
  }
  return keys
}

/** Lista de etiquetas libres (`effects`), con tope por entrada y por lista. */
function readLabels(
  value: unknown,
  field: string,
  maxEntries: number,
  maxLength: number,
): readonly string[] {
  if (value === undefined) return []
  if (!Array.isArray(value)) throw invalid(`${field} must be an array of strings`)
  if (value.length > maxEntries) {
    throw invalid(`${field} cannot declare more than ${maxEntries} entries`)
  }
  const labels: string[] = []
  for (const item of value) {
    const label = readLabel(item, field, maxLength)
    if (labels.includes(label)) throw invalid(`${field} contains the duplicate entry "${label}"`)
    labels.push(label)
  }
  return labels
}

function readLabel(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw invalid(`${field} must be an array of strings`)
  const label = value.trim()
  if (label.length === 0) throw invalid(`${field} cannot contain an empty entry`)
  if (label.length > maxLength) {
    throw invalid(`${field} cannot contain entries longer than ${maxLength} characters`)
  }
  return label
}

/** Etiqueta de versión del autor: no es la identidad; la identidad es la raíz del árbol. */
function readVersionLabel(value: unknown): string {
  return readLabel(value, "version", VERSION_LABEL_MAX)
}

/** Procedencia: un fuente se escribe a mano; un bundle se construye y lo declara. */
function readProvenance(
  value: unknown,
  format: ExtensionFormat,
  builtWith: unknown,
): ExtensionProvenance {
  if (value === undefined) {
    if (format === "bundle") {
      throw invalid('format "bundle" requires provenance { kind: "built", inputs }')
    }
    return { kind: "authored" }
  }
  if (!isRecord(value)) {
    throw invalid('provenance must be { kind: "authored" } or { kind: "built" }')
  }
  if (value.kind === "authored") return { kind: "authored" }
  if (value.kind !== "built") throw invalid('provenance.kind must be "authored" or "built"')
  if (builtWith === undefined) {
    throw invalid('provenance "built" requires builtWith (the builder and its version)')
  }
  const inputs = value.inputs
  if (!Array.isArray(inputs) || inputs.some((item) => typeof item !== "string")) {
    throw invalid('provenance "built" requires inputs as an array of strings')
  }
  return { kind: "built", inputs: [...inputs] }
}

/** Hash de las fuentes: la misma forma que el hash de contenido (D113). */
function readSourceHash(value: unknown): string {
  if (!isVersion(value)) {
    throw invalid("sourceHash must be the 12–64 lowercase hexadecimal digits of a content hash")
  }
  return value
}

/** Descriptor de publicación: se valida contra el árbol al instalarlo (M14.8). */
function readDescriptor(value: unknown): ExtensionManifest["descriptor"] {
  if (!isRecord(value)) throw invalid("descriptor must be an object")
  return value as unknown as NonNullable<ExtensionManifest["descriptor"]>
}

/**
 * Lee el informe de capacidades declarado por el autor.
 *
 * Cada campo es `{ value, state }` y el estado no se inventa: un autor puede declarar `verified`,
 * pero el builder de M16.3 solo lo produce cuando lo observó. Aquí se valida la forma para que la
 * tarjeta nunca muestre un estado que no existe.
 */
export function readCapabilityReport(value: unknown): CapabilityReport {
  if (!isRecord(value)) throw invalid("capabilities must be an object with the six capabilities")
  return Object.freeze({
    network: readValue(value.network, "network", (raw) => {
      if (raw !== "none" && raw !== "ctx" && raw !== "direct") {
        throw invalid('capabilities.network.value must be "none", "ctx" or "direct"')
      }
      return raw
    }),
    timers: readValue(value.timers, "timers", readBoolean),
    fs: readValue(value.fs, "fs", readBoolean),
    shell: readValue(value.shell, "shell", readBoolean),
    hooks: readValue(value.hooks, "hooks", readStringList),
    globals: readValue(value.globals, "globals", readStringList),
  })
}

function readValue<T>(
  value: unknown,
  field: string,
  readRaw: (raw: unknown) => T,
): CapabilityValue<T> {
  if (!isRecord(value)) {
    throw invalid(`capabilities.${field} must be { value, state }`)
  }
  const raw = readRaw(value.value)
  const state = value.state
  if (!CAPABILITY_STATES.includes(state as CapabilityState)) {
    throw invalid(`capabilities.${field}.state must be verified, declared or unverified`)
  }
  return Object.freeze({ value: raw, state: state as CapabilityState })
}

function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalid("capability value must be a boolean")
  return value
}

function readStringList(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw invalid("capability value must be an array of strings")
  }
  return Object.freeze([...value])
}

function invalid(message: string): HarnessError {
  return new HarnessError(HarnessErrorCode.INVALID_INPUT, message)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
