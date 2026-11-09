/**
 * La declaración de perfil: esquema, validación y digest (M13.2).
 *
 * El perfil es **dato inerte**: leerlo no monta, no importa y no ejecuta (R3). El archivo elige una
 * composición registrada en código, un modo por defecto y opciones que esa composición declara; no
 * contiene rutas, módulos ni secretos (R1, R2).
 *
 * El esquema es cerrado: una clave desconocida es un error de uso que la nombra. Es el precio de
 * que un perfil no prometa de más, y el motivo de que `--show` y el digest sean útiles para
 * comparar declaraciones.
 */
import { canonicalJson, isProfileName, type ProfileReader } from "@rorqual/harness"
import type { ExecutionMode } from "@rorqual/harness"
import type { SelectionSeed } from "./contracts.ts"
import { invalidProfileError, LauncherError, platformMismatchError } from "./errors.ts"

/** Nombre de una clave: composición, modo o capacidad. */
const KEY = /^[a-z][a-z0-9-]{0,63}$/

/** Claves admitidas en el archivo. Cualquier otra es un error. */
const PROFILE_KEYS = new Set([
  "v",
  "composition",
  "mode",
  "platform",
  "executionMode",
  "capabilities",
  "approval",
])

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

/** La declaración tal como vive en `profiles/<name>/profile.json`. */
export interface Profile {
  readonly v: 1
  /** Composición de sesión registrada en código. Obligatoria. */
  readonly composition: string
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
 * Lanza `invalid_profile` con el campo o la clave que no sirve. No comprueba la composición, el
 * modo ni las capacidades contra el registro: eso lo hace el lanzador, que es quien lo conoce.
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
  rejectUnknownKeys(record, PROFILE_KEYS, `profile "${name}"`)
  if (record.v !== 1) {
    throw invalidProfileError(`profile "${name}": "v" must be 1, got ${String(record.v)}`)
  }
  const profile: Profile = {
    v: 1,
    composition: readKey(record.composition, `profile "${name}".composition`),
    ...readOptionalKey(record.mode, `profile "${name}".mode`, "mode"),
    ...readOptionalKey(record.platform, `profile "${name}".platform`, "platform"),
    ...readExecutionMode(record.executionMode, `profile "${name}"`),
    ...readCapabilities(record.capabilities, `profile "${name}"`),
    ...readApproval(record.approval, `profile "${name}"`),
  }
  return { name, profile, digest: await digestOf(profile, name) }
}

/** Semilla de gramática que produce un perfil validado. */
export function seedFromProfile(validated: ValidatedProfile): SelectionSeed {
  const { profile, name, digest } = validated
  return {
    ...(profile.mode === undefined ? {} : { mode: profile.mode }),
    ...(profile.executionMode === undefined
      ? {}
      : { root: { executionMode: profile.executionMode } }),
    composition: profile.composition,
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
