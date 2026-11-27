/**
 * El plan de un perfil: los artefactos declarados resueltos contra el índice (A2.2).
 *
 * El perfil declara **qué** compone (`plugins`); el índice dice **qué está instalado**. El plan es
 * el cruce: un nodo declarado y no instalado es error del plan (D225), uno instalado y no declarado
 * queda disponible y no activo, y `disabled` es instalado e inactivo. La composición incorporada no
 * es un nodo del plan: sus claves son las disponibles del ámbito de sesión (§11.2.2).
 *
 * El plan es **dato**: no monta, no importa y no lee el store. El lanzador le pasa el índice y las
 * claves disponibles de cada ámbito; la huella y el diff son el mismo registro canónico que el
 * cierre de A1.
 */
import type { ExtensionMount, ExtensionStore } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { type ProfilePlugin, readProfilePlugins } from "../profile-plugins.ts"
import { type Closure, resolveClosure } from "./closure.ts"
import { type ExtensionIndexEntry, readExtensionIndex } from "./extension-index.ts"

/** Lo que se necesita para resolver el plan de un perfil. */
export interface ProfilePlanInput {
  /** Los `plugins` declarados, en el orden del perfil. */
  readonly plugins: readonly ProfilePlugin[]
  /** Las líneas válidas del índice del perfil. */
  readonly index: readonly ExtensionIndexEntry[]
  /** Claves disponibles por ámbito antes de montar el plan. */
  readonly available: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>
}

/**
 * Resuelve el plan del perfil.
 *
 * Lanza `ClosureError` si el cruce no cierra: un declarado no instalado, un hash que no coincide, un
 * `consumes` sin proveedor en su ámbito o un ciclo. El lanzador lo traduce a `invalid_plan`.
 */
export async function resolveProfilePlan(input: ProfilePlanInput): Promise<Closure> {
  const declared = input.plugins
    .filter((plugin) => plugin.hash !== undefined)
    .map((plugin) => ({
      id: plugin.id,
      hash: plugin.hash,
      ...(plugin.disabled === true ? { disabled: true } : {}),
    }))
  const installed = input.index.map((entry) => ({
    id: entry.id,
    hash: entry.hash,
    mount: entry.mount,
    format: entry.format,
    provides: [...entry.intent.provide],
    consumes: [...entry.intent.inject],
    purpose: entry.purpose,
  }))
  return await resolveClosure({ declared, installed, availableByMount: input.available })
}

/**
 * Resuelve el plan de un perfil leyendo su declaración y su índice del store (A2.2).
 *
 * Es la pieza que comparten la tool de despliegue y el modo `profile`: después de instalar o retirar,
 * el estado durable es la fuente y el plan se recalcula con las claves de base que el lanzador
 * calculó al arrancar.
 */
export async function resolveStoredProfilePlan(
  store: ExtensionStore,
  available: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>,
): Promise<Closure> {
  const declaration = await store.readDeclaration()
  if (declaration === undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "the profile has no declaration; a plan cannot be sealed without it",
    )
  }
  let raw: unknown
  try {
    raw = JSON.parse(declaration)
  } catch (error) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `the profile declaration is not valid JSON: ${
        error instanceof Error ? error.message : error
      }`,
    )
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "the profile declaration must be a JSON object",
    )
  }
  const record = raw as Record<string, unknown>
  if (record.v !== 2) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      `the profile declaration must be v2, got ${String(record.v)}`,
    )
  }
  const plugins = readProfilePlugins(record.plugins)
  const text = await store.readIndex()
  const entries = text === undefined ? [] : readExtensionIndex(text).entries
  return await resolveProfilePlan({ plugins, index: entries, available })
}

/** Resuelve el plan durable y escribe el cierre aprobado en el perfil. */
export async function sealProfilePlan(
  store: ExtensionStore,
  available: Readonly<Partial<Record<ExtensionMount, readonly string[]>>>,
  expected?: string,
): Promise<Closure> {
  const plan = await resolveStoredProfilePlan(store, available)
  if (expected !== undefined && plan.fingerprint !== expected) {
    // No se escribe un cierre que no es el que la persona aprobó: el siguiente arranque falla
    // cerrado y el plan se re-aprueba.
    throw new HarnessError(
      HarnessErrorCode.CONFLICT,
      `the plan changed while installing (approved ${expected}, sealed ${plan.fingerprint}); ` +
        "the closure was not written",
    )
  }
  await store.writeClosure(serializeClosure(plan))
  return plan
}

/**
 * Forma durable del plan aprobado (`<perfil>/extensions/closure.json`).
 *
 * Guarda la huella y los nodos; el montaje solo necesita la huella, pero el archivo es también la
 * auditoría de lo que se aprobó (D202, D224).
 */
export function serializeClosure(plan: Closure): string {
  return `${
    JSON.stringify(
      {
        v: 1,
        fingerprint: plan.fingerprint,
        keys: plan.keys,
        scopeKeys: plan.scopeKeys,
        nodes: [...plan.nodes, ...plan.inactive],
      },
      null,
      2,
    )
  }\n`
}

/** Lo que se lee de un cierre aprobado para verificarlo. */
export interface ApprovedClosure {
  readonly fingerprint: string
}

/** Claves de base por ámbito de un cierre v1 aprobado. */
export type ApprovedClosureScopeKeys = Readonly<
  Partial<Record<ExtensionMount, readonly string[]>>
>

/**
 * Lee un cierre aprobado del disco.
 *
 * `undefined` significa que el archivo no es un cierre: no se interpreta y el montaje falla
 * cerrado. Un archivo con la forma antigua tampoco se adivina.
 */
export function readApprovedClosure(text: string): ApprovedClosure | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.v !== 1 || typeof record.fingerprint !== "string") return undefined
  return { fingerprint: record.fingerprint }
}

/**
 * Claves de base de un cierre aprobado, por ámbito.
 *
 * Es lo que necesita un despliegue a otro perfil: el cierre guarda las claves que el plan ya
 * satisfacía (`scopeKeys`), y resolver el plan «después» contra ellas verifica la instalación sin
 * inventar las claves del proceso ajeno. Un cierre malformado no aporta claves: el llamador falla
 * cerrado en vez de comprobar contra un juego vacío.
 */
export function readApprovedClosureScopeKeys(
  text: string,
): ApprovedClosureScopeKeys | undefined {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  if (record.v !== 1) return undefined
  const raw = record.scopeKeys
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined
  const scopes: Partial<Record<ExtensionMount, readonly string[]>> = {}
  for (const mount of ["session", "profile", "mode"] as const) {
    const keys = (raw as Record<string, unknown>)[mount]
    if (keys === undefined) continue
    if (!Array.isArray(keys) || keys.some((key) => typeof key !== "string")) return undefined
    scopes[mount] = Object.freeze([...keys] as string[])
  }
  return Object.freeze(scopes)
}

/**
 * Raíces de un cierre aprobado: los hashes de sus nodos.
 *
 * Es lo que necesita la recolección para no borrar un árbol que el cierre todavía referencia. Un
 * archivo malformado no aporta raíces: la recolección falla cerrada si no puede leer todos los
 * cierres, en vez de borrar a ciegas.
 */
export function readApprovedClosureHashes(text: string): readonly string[] {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return []
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return []
  const nodes = (value as Record<string, unknown>).nodes
  if (!Array.isArray(nodes)) return []
  const hashes: string[] = []
  for (const node of nodes) {
    if (typeof node !== "object" || node === null || Array.isArray(node)) continue
    const hash = (node as Record<string, unknown>).hash
    if (typeof hash === "string" && /^[0-9a-f]{16}$/.test(hash)) hashes.push(hash)
  }
  return hashes
}

/**
 * Comprueba que el plan resuelto es el que se aprobó.
 *
 * Devuelve el motivo del fallo o `undefined` si coincide. No protege el contenido —lo hace el hash
 * al leer—: protege la **forma del cierre**, que lo montado sea el conjunto aprobado (D224). Un
 * perfil sin artefactos no necesita cierre: el llamador no lo pide.
 */
export function verifyApprovedClosure(
  plan: Closure,
  text: string | undefined,
): string | undefined {
  if (text === undefined) {
    return "the profile has no approved closure; approve the plan before mounting it"
  }
  const approved = readApprovedClosure(text)
  if (approved === undefined) {
    return "the profile's closure file is not a v1 closure; approve the plan again"
  }
  if (approved.fingerprint !== plan.fingerprint) {
    return `the closure on disk does not match the resolved plan (approved ${approved.fingerprint}, resolved ${plan.fingerprint})`
  }
  return undefined
}
