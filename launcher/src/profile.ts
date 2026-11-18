/**
 * La declaración de perfil: esquema, validación y digest (M13.2; v2 por D212).
 *
 * El perfil es **dato inerte**: leerlo no monta, no importa y no ejecuta (R3). Declara **qué
 * compone** la sesión —el plugin incorporado y los artefactos, cada uno con su hash— y si está
 * activo; **dónde corre** cada uno lo dice su manifiesto, no el perfil. No contiene rutas, módulos
 * ni secretos (R1, R2).
 *
 * El esquema es cerrado: una clave desconocida es un error de uso que la nombra. Es el precio de
 * que un perfil no prometa de más, y el motivo de que `--show` y el digest sean útiles para
 * comparar declaraciones. v1 se rechaza en vez de migrarse: auto-migrar escribiría en un archivo
 * del usuario sin que lo pida.
 */
import { canonicalJson, isProfileName, type ProfileReader } from "@rorqual/harness"
import type { ExecutionMode } from "@rorqual/harness"
import type { SelectionSeed } from "./contracts.ts"
import { invalidProfileError, LauncherError, platformMismatchError } from "./errors.ts"

/** Nombre de una clave: composición, modo o capacidad. */
const KEY = /^[a-z][a-z0-9-]{0,63}$/

/** Hash de contenido de un artefacto: 8 bytes de SHA-256, como el store. */
const CONTENT_HASH = /^[0-9a-f]{16}$/

/** Claves admitidas en el archivo. Cualquier otra es un error. */
const PROFILE_KEYS = new Set([
  "v",
  "plugins",
  "mode",
  "platform",
  "executionMode",
  "capabilities",
  "approval",
])

/** Claves admitidas en una entrada de `plugins`. */
const PLUGIN_KEYS = new Set(["id", "hash", "disabled"])

const APPROVAL_KEYS = new Set(["scope", "policy", "timeoutMs", "defaultOutcome"])
const EXECUTION_MODES: readonly ExecutionMode[] = ["read-only", "workspace-write", "full"]
const OUTCOMES = ["denied", "cancelled"] as const
const VERDICTS = ["allow", "ask", "deny"] as const

/** Política de las instalaciones `scope: profile`; se valida y no se aplica hasta M14. */
export interface ProfileApproval {
  readonly scope: "profile"
  readonly policy?: Readonly<Record<string, "allow" | "ask" | "deny">>
  readonly timeoutMs?: number
  readonly defaultOutcome?: "denied" | "cancelled"
}

/** Un plugin declarado por el perfil: qué es, qué hash lo fija y si está activo (D212). */
export interface ProfilePlugin {
  /** Identidad del nodo: el nombre registrado del incorporado o el id de un artefacto. */
  readonly id: string
  /**
   * Hash de contenido del artefacto.
   *
   * Ausente en el **nodo incorporado**: su identidad es el binario, y fijar un hash en el perfil lo
   * dejaría obsoleto en cada actualización del producto. Declarar uno pide un artefacto instalado.
   */
  readonly hash?: string
  /** Instalado y no activo: se conserva en el cierre y no se monta. */
  readonly disabled?: boolean
}

/** La declaración tal como vive en `profiles/<name>/profile.json`. */
export interface Profile {
  readonly v: 2
  /** El incorporado (sin `hash`) y los artefactos declarados. Nunca vacío. */
  readonly plugins: readonly ProfilePlugin[]
  /** Modo de arranque por defecto cuando la línea de comandos no da uno. */
  readonly mode?: string
  /** Host que debe ejecutarlo; `inherit` acepta cualquiera. */
  readonly platform?: string
  /** Modo de ejecución por defecto de las sesiones nuevas. */
  readonly executionMode?: ExecutionMode
  /** Opciones por capacidad; las valida la composición elegida (M13.3). */
  readonly capabilities?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** Ámbito de las instalaciones de perfil (M14). */
  readonly approval?: ProfileApproval
}

/** Perfil validado con su procedencia. */
export interface ValidatedProfile {
  readonly name: string
  readonly profile: Profile
  /** SHA-256 del JSON canónico de la declaración. */
  readonly digest: string
}

/**
 * Valida el texto de una declaración y calcula su digest.
 *
 * Lanza `invalid_profile` con el campo o la clave que no sirve. No comprueba el modo ni las
 * capacidades contra el registro —eso lo hace el lanzador— ni que los artefactos estén instalados:
 * eso lo resuelve el cierre, que es quien conoce el catálogo.
 */
export async function validateProfile(
  text: string,
  name: string,
): Promise<ValidatedProfile> {
  if (!isProfileName(name)) {
    throw invalidProfileError(`invalid profile name: "${name}"`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    throw invalidProfileError(
      `profile "${name}" is not valid JSON: ${error instanceof Error ? error.message : error}`,
    )
  }
  const record = plainObject(raw, `profile "${name}"`)
  // La versión se comprueba antes que las claves: un archivo v1 se rechaza con su reescritura, no
  // con la lista de claves que v2 no admite.
  if (record.v === 1) throw invalidProfileError(migrateV1(name, record))
  if (record.v !== 2) {
    throw invalidProfileError(`profile "${name}": "v" must be 2, got ${String(record.v)}`)
  }
  rejectUnknownKeys(record, PROFILE_KEYS, `profile "${name}"`)
  const plugins = readPlugins(record.plugins, `profile "${name}"`)
  builtinComposition(plugins, name)
  const profile: Profile = {
    v: 2,
    plugins,
    ...readOptionalKey(record.mode, `profile "${name}".mode`, "mode"),
    ...readOptionalKey(record.platform, `profile "${name}".platform`, "platform"),
    ...readExecutionMode(record.executionMode, `profile "${name}"`),
    ...readCapabilities(record.capabilities, `profile "${name}"`),
    ...readApproval(record.approval, `profile "${name}"`),
  }
  return { name, profile, digest: await digestOf(profile, name) }
}

/**
 * El nodo incorporado de un perfil: el único plugin sin `hash`.
 *
 * Es la regla que separa las dos clases de nodo sin duplicar el ámbito en el perfil (D212): un
 * artefacto siempre fija su hash, y el incorporado nunca, porque su identidad es el binario. Un
 * perfil sin incorporado no tiene sesión que componer; con dos, no se sabe cuál manda.
 */
export function builtinComposition(
  plugins: readonly ProfilePlugin[],
  name: string,
): string {
  const builtin = plugins.filter((plugin) => plugin.hash === undefined)
  const declared = builtin.map((plugin) => plugin.id)
  if (declared.length === 0) {
    throw invalidProfileError(
      `profile "${name}" declares no builtin composition: exactly one plugin must omit "hash"`,
    )
  }
  if (declared.length > 1) {
    throw invalidProfileError(
      `profile "${name}" declares more than one builtin composition: ${declared.join(", ")}`,
    )
  }
  const only = builtin[0]!
  if (only.disabled === true) {
    throw invalidProfileError(
      `profile "${name}": the builtin composition "${only.id}" cannot be disabled`,
    )
  }
  return only.id
}

/** Semilla de gramática que produce un perfil validado. */
export function seedFromProfile(validated: ValidatedProfile): SelectionSeed {
  const { profile, name, digest } = validated
  return {
    ...(profile.mode === undefined ? {} : { mode: profile.mode }),
    ...(profile.executionMode === undefined
      ? {}
      : { root: { executionMode: profile.executionMode } }),
    composition: builtinComposition(profile.plugins, name),
    ...(profile.capabilities === undefined ? {} : { capabilities: profile.capabilities }),
    source: { kind: "profile", name, digest },
  }
}

/**
 * Lee, valida y comprueba el host de un perfil del home.
 *
 * El lector es un puerto: sin él, `--profile` falla cerrado en vez de adivinar una ruta. Un perfil
 * declarado para otro host es un error de uso que nombra los dos.
 */
export async function loadProfile(
  name: string,
  reader: ProfileReader | undefined,
  host: string,
): Promise<ValidatedProfile> {
  if (!isProfileName(name)) {
    throw invalidProfileError(`invalid profile name: "${name}"`)
  }
  if (reader === undefined) {
    throw new LauncherError(
      "unavailable",
      `${host} does not provide a profile reader; --profile is not available on this host`,
    )
  }
  const text = await reader.read(name)
  if (text === undefined) {
    const available = await reader.list()
    const list = available.length === 0 ? "none" : available.join(", ")
    throw invalidProfileError(`profile "${name}" not found in the home; available: ${list}`)
  }
  const validated = await validateProfile(text, name)
  const platform = validated.profile.platform
  if (platform !== undefined && platform !== "inherit" && platform !== host) {
    throw platformMismatchError(name, platform, host)
  }
  return validated
}

async function digestOf(profile: Profile, name: string): Promise<string> {
  const canonical = canonicalJson(profile)
  if (canonical === undefined) {
    throw invalidProfileError(`profile "${name}" is not representable as JSON`)
  }
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function plainObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalidProfileError(`${field} must be a JSON object`)
  }
  return value as Record<string, unknown>
}

function rejectUnknownKeys(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  field: string,
): void {
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) {
      throw invalidProfileError(`${field} does not accept "${key}"`)
    }
  }
}

function readKey(value: unknown, field: string): string {
  if (typeof value !== "string" || !KEY.test(value)) {
    throw invalidProfileError(`${field} must be a lowercase key (a-z, 0-9, -), got ${show(value)}`)
  }
  return value
}

function readOptionalKey(
  value: unknown,
  field: string,
  key: "mode" | "platform",
): Partial<Pick<Profile, "mode" | "platform">> {
  if (value === undefined) return {}
  return { [key]: readKey(value, field) }
}

/** Mensaje de una declaración v1: dice cómo se escribe la misma declaración en v2 (D212). */
function migrateV1(name: string, record: Record<string, unknown>): string {
  const previous = typeof record.composition === "string" && KEY.test(record.composition)
    ? record.composition
    : undefined
  const example = previous === undefined
    ? '{"v": 2, "plugins": [{"id": "<composition>"}]}'
    : `{"v": 2, "plugins": [{"id": "${previous}"}]}`
  return `profile "${name}": v1 is no longer read (D212); rewrite it as ${example}`
}

/** Lee la lista de plugins: no vacía, sin ids repetidos y con una sola entrada sin `hash`. */
function readPlugins(value: unknown, field: string): readonly ProfilePlugin[] {
  if (value === undefined) {
    throw invalidProfileError(`${field}: "plugins" is required`)
  }
  if (!Array.isArray(value)) {
    throw invalidProfileError(`${field}.plugins must be an array`)
  }
  if (value.length === 0) {
    throw invalidProfileError(`${field}.plugins must declare at least one plugin`)
  }
  const seen = new Set<string>()
  return value.map((entry, index) => {
    const where = `${field}.plugins[${index}]`
    const record = plainObject(entry, where)
    rejectUnknownKeys(record, PLUGIN_KEYS, where)
    const id = readKey(record.id, `${where}.id`)
    if (seen.has(id)) {
      throw invalidProfileError(`${field}.plugins declares "${id}" twice`)
    }
    seen.add(id)
    const hash = readHash(record.hash, `${where}.hash`)
    const disabled = readDisabled(record.disabled, `${where}.disabled`)
    return {
      id,
      ...(hash === undefined ? {} : { hash }),
      ...(disabled === undefined ? {} : { disabled }),
    }
  })
}

function readHash(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "string" || !CONTENT_HASH.test(value)) {
    throw invalidProfileError(
      `${field} must be a content hash (16 lowercase hex digits), got ${show(value)}`,
    )
  }
  return value
}

function readDisabled(value: unknown, field: string): boolean | undefined {
  if (value === undefined) return undefined
  if (typeof value !== "boolean") {
    throw invalidProfileError(`${field} must be a boolean`)
  }
  return value
}

function readExecutionMode(value: unknown, field: string): Partial<Pick<Profile, "executionMode">> {
  if (value === undefined) return {}
  if (typeof value !== "string" || !EXECUTION_MODES.includes(value as ExecutionMode)) {
    throw invalidProfileError(
      `${field}.executionMode must be read-only, workspace-write or full`,
    )
  }
  return { executionMode: value as ExecutionMode }
}

function readCapabilities(
  value: unknown,
  field: string,
): Partial<Pick<Profile, "capabilities">> {
  if (value === undefined) return {}
  const record = plainObject(value, `${field}.capabilities`)
  const capabilities: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [name, options] of Object.entries(record)) {
    if (!KEY.test(name)) {
      throw invalidProfileError(
        `${field}.capabilities has an invalid capability name: "${name}"`,
      )
    }
    capabilities[name] = plainObject(options, `${field}.capabilities.${name}`)
  }
  return { capabilities }
}

function readApproval(value: unknown, field: string): Partial<Pick<Profile, "approval">> {
  if (value === undefined) return {}
  const record = plainObject(value, `${field}.approval`)
  rejectUnknownKeys(record, APPROVAL_KEYS, `${field}.approval`)
  if (record.scope !== "profile") {
    throw invalidProfileError(`${field}.approval.scope must be "profile"`)
  }
  const policy = record.policy === undefined
    ? undefined
    : readPolicy(record.policy, `${field}.approval.policy`)
  const timeoutMs = record.timeoutMs === undefined
    ? undefined
    : readTimeout(record.timeoutMs, `${field}.approval.timeoutMs`)
  const defaultOutcome = record.defaultOutcome === undefined
    ? undefined
    : readOutcome(record.defaultOutcome, `${field}.approval.defaultOutcome`)
  return {
    approval: {
      scope: "profile",
      ...(policy === undefined ? {} : { policy }),
      ...(timeoutMs === undefined ? {} : { timeoutMs }),
      ...(defaultOutcome === undefined ? {} : { defaultOutcome }),
    },
  }
}

function readPolicy(
  value: unknown,
  field: string,
): Readonly<Record<string, "allow" | "ask" | "deny">> {
  const record = plainObject(value, field)
  const policy: Record<string, "allow" | "ask" | "deny"> = {}
  for (const [kind, verdict] of Object.entries(record)) {
    if (!KEY.test(kind)) {
      throw invalidProfileError(`${field} has an invalid operation kind: "${kind}"`)
    }
    if (typeof verdict !== "string" || !VERDICTS.includes(verdict as (typeof VERDICTS)[number])) {
      throw invalidProfileError(`${field}.${kind} must be allow, ask or deny`)
    }
    policy[kind] = verdict as "allow" | "ask" | "deny"
  }
  return policy
}

function readTimeout(value: unknown, field: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) {
    throw invalidProfileError(`${field} must be a positive integer`)
  }
  return value as number
}

function readOutcome(
  value: unknown,
  field: string,
): "denied" | "cancelled" {
  if (typeof value !== "string" || !OUTCOMES.includes(value as (typeof OUTCOMES)[number])) {
    throw invalidProfileError(`${field} must be denied or cancelled`)
  }
  return value as "denied" | "cancelled"
}

function show(value: unknown): string {
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}
