/**
 * El cierre de un perfil: los nodos declarados, sus aristas y su orden (D209, D211, D225).
 *
 * El cierre es **dato resuelto**: el lanzador lo calcula antes de montar nada, a partir de lo que el
 * perfil declara, de lo que el catálogo tiene instalado y de las claves que cada ámbito publica. El
 * loader no ordena —monta entrada a entrada y una que inyecta una clave aún no publicada se abre en
 * `failed`—, así que el orden se calcula aquí y **un ciclo es error del plan**.
 *
 * Tres reglas que el cierre hace cumplir y que el manifiesto por sí solo no puede:
 *
 * - **Completitud.** Un nodo cuyo `consumes` no esté satisfecho por su ámbito es error del plan, no
 *   error de montaje (D209). El caso que más importa es el proveedor deshabilitado: la clave existe
 *   en el catálogo y no en el cierre, y el error lo dice con esas palabras.
 * - **Identidad.** Un nodo declarado se resuelve por `id` y, si fija `hash`, el hash tiene que ser
 *   el del artefacto instalado (D209). Un nodo declarado y no instalado no está «deshabilitado»: es
 *   error del plan, porque `disabled` solo significa instalado y no activo (D225).
 * - **Unidad.** El cierre se hashea entero: la huella del plan y el diff por nodo son el mismo
 *   objeto, el registro canónico de nodos (D225). Se hashea la estructura, no el orden, así que dos
 *   declaraciones del mismo conjunto tienen la misma huella.
 *
 * Desde A2.2 el cierre distingue **ámbitos** (`session`, `profile`, `mode`): un nodo solo ve las
 * claves de su ámbito y las que ese ámbito publica, no las de otro. El orden topológico y la
 * completitud se calculan por ámbito; la huella cubre el conjunto.
 */
import type { ExtensionFormat, ExtensionLink, ExtensionMount } from "../contracts.ts"
import { canonicalJson } from "./approval-audit.ts"

/** Dónde corre un nodo: el enum cerrado de D208 (mismo tipo que `ExtensionMount`). */
export type NodeMount = ExtensionMount

/** Modo de enlace del nodo: `inline` no importa y `resolved` sí (D223; solo existe `inline`). */
export type NodeLink = ExtensionLink

/** Lo que un perfil declara de un nodo. */
export interface DeclaredNode {
  readonly id: string
  /** Hash que el perfil fija. Ausente en el incorporado. */
  readonly hash?: string
  /** Instalado y no activo. */
  readonly disabled?: boolean
}

/** Lo que el catálogo ofrece: el manifiesto de un artefacto o la declaración del incorporado. */
export interface InstalledNode {
  readonly id: string
  readonly hash?: string
  readonly mount: NodeMount
  readonly provides: readonly string[]
  readonly consumes: readonly string[]
  /** Empaquetado del nodo (D223). Ausente en el incorporado, que no es un archivo. */
  readonly format?: ExtensionFormat
  /** Para qué sirve, para la vista y la tarjeta. No entra en la huella: es presentación. */
  readonly purpose?: string
}

/** Un nodo del cierre: lo instalado con el estado que el perfil le da. */
export interface ClosureNode extends InstalledNode {
  readonly disabled: boolean
  readonly link: NodeLink
}

/** El cierre resuelto de un proceso o de una sesión. */
export interface Closure {
  /** Nodos activos, en orden de montaje. */
  readonly nodes: readonly ClosureNode[]
  /** Nodos declarados y no activos, en el orden de la declaración. */
  readonly inactive: readonly ClosureNode[]
  /** Claves que el cierre satisface: la unión de las de todos los ámbitos. */
  readonly keys: readonly string[]
  /**
   * Claves que satisface cada ámbito: las que estaban disponibles más las que publican sus nodos
   * activos. Un nodo de un ámbito no ve las de otro (precisión §11.2.3).
   */
  readonly scopeKeys: Readonly<Partial<Record<NodeMount, readonly string[]>>>
  /** SHA-256 del registro canónico de nodos: la huella del plan y lo que se aprueba. */
  readonly fingerprint: string
}

/** Lo que se necesita para resolver un cierre. */
export interface ClosureInput {
  /** Lo que el perfil declara, en su orden. */
  readonly declared: readonly DeclaredNode[]
  /** Lo que el catálogo puede montar: incorporados y artefactos instalados. */
  readonly installed: readonly InstalledNode[]
  /**
   * Claves que el árbol raíz ya publica antes de montar cualquier nodo.
   *
   * Sin `availableByMount`, vale para todos los ámbitos. Con él, cada ámbito usa las suyas y este
   * campo queda como respaldo.
   */
  readonly available?: readonly string[]
  /** Claves disponibles por ámbito, antes de montar cualquier nodo del plan. */
  readonly availableByMount?: Readonly<Partial<Record<NodeMount, readonly string[]>>>
  /** Modo de enlace de todos los nodos; por defecto `inline`, el único que existe hoy. */
  readonly link?: NodeLink
}

/** Por qué un cierre no se puede resolver. Todas son errores del plan, no del montaje. */
export type ClosureErrorCode =
  | "duplicate_node"
  | "not_installed"
  | "hash_mismatch"
  | "unmet_consumes"
  | "cycle"

/** Falla al resolver un cierre. */
export class ClosureError extends Error {
  readonly code: ClosureErrorCode

  constructor(code: ClosureErrorCode, message: string) {
    super(message)
    this.name = "ClosureError"
    this.code = code
  }
}

/**
 * Resuelve el cierre: comprueba identidad y completitud, y devuelve los nodos ya ordenados.
 *
 * Lanza `ClosureError` antes de devolver nada: el cierre se resuelve entero o no se resuelve, y el
 * montaje no empieza con un plan a medias.
 */
export async function resolveClosure(input: ClosureInput): Promise<Closure> {
  const link = input.link ?? "inline"
  const installed = indexInstalled(input.installed)
  const declared = indexDeclared(input.declared)
  const nodes: ClosureNode[] = []
  const inactive: ClosureNode[] = []
  for (const node of declared) {
    const artifact = installed.get(node.id)
    if (artifact === undefined) {
      throw new ClosureError(
        "not_installed",
        `plugin "${node.id}" is declared but not installed: a declared node is not a disabled one`,
      )
    }
    if (node.hash !== undefined && node.hash !== artifact.hash) {
      throw new ClosureError(
        "hash_mismatch",
        `plugin "${node.id}" declares hash ${node.hash} but ` +
          (artifact.hash === undefined
            ? "the installed node is the builtin one"
            : `the installed artifact is ${artifact.hash}`),
      )
    }
    const resolved: ClosureNode = { ...artifact, disabled: node.disabled === true, link }
    if (resolved.disabled) inactive.push(resolved)
    else nodes.push(resolved)
  }
  const scopes = scopeKeys(nodes, input)
  checkCompleteness(nodes, inactive, [...installed.values()], scopes)
  return {
    nodes: orderNodes(nodes),
    inactive,
    keys: unionOf(scopes),
    scopeKeys: scopes,
    fingerprint: await fingerprintOf([...nodes, ...inactive]),
  }
}

/**
 * Diferencia por nodo entre dos cierres (D225).
 *
 * Comparar dos registros canónicos es el diff: no hay un segundo formato. Un nodo del mismo id con
 * otro hash, otro ámbito o otras aristas es un cambio; el orden no cuenta, porque se deriva.
 */
export interface ClosureDiff {
  readonly added: readonly string[]
  readonly removed: readonly string[]
  readonly changed: readonly string[]
}

/** Compara dos cierres por nodo. */
export function diffClosures(before: Closure, after: Closure): ClosureDiff {
  const previous = recordsOf(before)
  const next = recordsOf(after)
  const added = [...next.keys()].filter((id) => !previous.has(id)).sort()
  const removed = [...previous.keys()].filter((id) => !next.has(id)).sort()
  const changed = [...next.keys()]
    .filter((id) => previous.has(id) && previous.get(id) !== next.get(id))
    .sort()
  return { added, removed, changed }
}

/** Índice de lo instalado, rechazando un id repetido: un catálogo ambiguo no se resuelve. */
function indexInstalled(installed: readonly InstalledNode[]): Map<string, InstalledNode> {
  const index = new Map<string, InstalledNode>()
  for (const node of installed) {
    if (index.has(node.id)) {
      throw new ClosureError("duplicate_node", `the catalog offers "${node.id}" twice`)
    }
    index.set(node.id, node)
  }
  return index
}

/** Índice de lo declarado, rechazando un id repetido: el perfil no puede declarar dos veces lo mismo. */
function indexDeclared(declared: readonly DeclaredNode[]): readonly DeclaredNode[] {
  const seen = new Set<string>()
  for (const node of declared) {
    if (seen.has(node.id)) {
      throw new ClosureError("duplicate_node", `"${node.id}" is declared twice`)
    }
    seen.add(node.id)
  }
  return declared
}

/** Claves por ámbito: las disponibles más las que publican los nodos activos de ese ámbito. */
function scopeKeys(
  nodes: readonly ClosureNode[],
  input: ClosureInput,
): Readonly<Partial<Record<NodeMount, readonly string[]>>> {
  const mounts: readonly NodeMount[] = ["session", "profile", "mode"]
  const scopes: Partial<Record<NodeMount, readonly string[]>> = {}
  for (const mount of mounts) {
    const keys = new Set(input.availableByMount?.[mount] ?? input.available ?? [])
    for (const node of nodes) {
      if (node.mount !== mount) continue
      for (const key of node.provides) keys.add(key)
    }
    scopes[mount] = [...keys].sort()
  }
  return scopes
}

/** Unión de las claves de todos los ámbitos, para la lectura plana del cierre. */
function unionOf(
  scopes: Readonly<Partial<Record<NodeMount, readonly string[]>>>,
): readonly string[] {
  const keys = new Set<string>()
  for (const values of Object.values(scopes)) {
    for (const key of values ?? []) keys.add(key)
  }
  return [...keys].sort()
}

/**
 * Completitud del cierre: ningún nodo activo puede consumir una clave que su ámbito no satisfaga.
 *
 * El mensaje distingue los motivos, porque solo uno se arregla instalando: la clave la publica un
 * nodo declarado y deshabilitado del mismo ámbito, la publica un nodo instalado que el perfil no
 * declara, la publica un nodo de otro ámbito —que no es visible donde el consumidor se monta— o no
 * la publica nadie.
 */
function checkCompleteness(
  nodes: readonly ClosureNode[],
  inactive: readonly ClosureNode[],
  catalog: readonly InstalledNode[],
  scopes: Readonly<Partial<Record<NodeMount, readonly string[]>>>,
): void {
  const disabledIds = new Set(inactive.map((node) => node.id))
  const declaredIds = new Set([...nodes, ...inactive].map((node) => node.id))
  for (const node of nodes) {
    const keys = new Set(scopes[node.mount] ?? [])
    const missing = node.consumes.filter((key) => !keys.has(key))
    if (missing.length === 0) continue
    const detail = missing
      .map((key) => {
        const sameScope = (candidate: InstalledNode): boolean => candidate.mount === node.mount
        const disabled = catalog
          .filter((candidate) =>
            sameScope(candidate) && disabledIds.has(candidate.id) &&
            candidate.provides.includes(key)
          )
          .map((candidate) => candidate.id)
        if (disabled.length > 0) return `"${key}" (provided by the disabled ${disabled.join(", ")})`
        const undeclared = catalog
          .filter((candidate) =>
            sameScope(candidate) && !declaredIds.has(candidate.id) &&
            candidate.provides.includes(key)
          )
          .map((candidate) => candidate.id)
        if (undeclared.length > 0) {
          return `"${key}" (provided by ${
            undeclared.join(", ")
          }, which the profile does not declare)`
        }
        const otherScope = catalog
          .filter((candidate) => !sameScope(candidate) && candidate.provides.includes(key))
          .map((candidate) => `${candidate.id} (${candidate.mount})`)
        if (otherScope.length > 0) {
          return `"${key}" (provided in another mount scope by ${
            otherScope.join(", ")
          }; each extension runs in a single mount level and cannot consume keys across scopes)`
        }
        const otherBase =
          (Object.entries(scopes) as readonly [NodeMount, readonly string[] | undefined][])
            .filter(([mount, baseKeys]) => mount !== node.mount && baseKeys?.includes(key))
            .map(([mount]) => mount)
        if (otherBase.length > 0) {
          return `"${key}" (available only in mount "${
            otherBase.join(", ")
          }", not "${node.mount}"; ` +
            "each extension runs in a single mount level and cannot consume keys across scopes)"
        }
        return `"${key}"`
      })
      .join(", ")
    throw new ClosureError(
      "unmet_consumes",
      `plugin "${node.id}" consumes ${detail}, which this closure does not satisfy`,
    )
  }
}

/**
 * Orden topológico de montaje: un proveedor del **mismo ámbito** va antes que su consumidor.
 *
 * El desempate es el orden de declaración, no el id: así el orden que hoy escribe a mano el árbol de
 * sesión se conserva tal cual cuando ya es un orden válido, y el cierre solo mueve un nodo cuando una
 * clave lo exige. Es determinista porque la declaración lo es. Un ciclo se informa con los nodos que
 * no llegaron a ordenarse, que son exactamente los del ciclo.
 */
function orderNodes(nodes: readonly ClosureNode[]): readonly ClosureNode[] {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const providers = new Map<string, string[]>()
  for (const node of nodes) {
    for (const key of node.provides) {
      // La clave se identifica por ámbito: una arista no cruza de una sesión al proceso.
      const scoped = `${node.mount}:${key}`
      providers.set(scoped, [...(providers.get(scoped) ?? []), node.id])
    }
  }
  const dependents = new Map<string, string[]>(nodes.map((node) => [node.id, []]))
  const pending = new Map<string, number>(nodes.map((node) => [node.id, 0]))
  for (const node of nodes) {
    const before = new Set<string>()
    for (const key of node.consumes) {
      for (const provider of providers.get(`${node.mount}:${key}`) ?? []) {
        if (provider !== node.id) before.add(provider)
      }
    }
    pending.set(node.id, before.size)
    for (const provider of before) dependents.get(provider)!.push(node.id)
  }
  const position = new Map(nodes.map((node, index) => [node.id, index]))
  const ready = nodes.map((node) => node.id).filter((id) => pending.get(id) === 0)
  const ordered: ClosureNode[] = []
  while (ready.length > 0) {
    const id = ready.shift()!
    ordered.push(byId.get(id)!)
    for (const dependent of dependents.get(id)!) {
      const left = pending.get(dependent)! - 1
      pending.set(dependent, left)
      if (left === 0) {
        ready.push(dependent)
        ready.sort((left, right) => position.get(left)! - position.get(right)!)
      }
    }
  }
  if (ordered.length !== nodes.length) {
    const cycle = nodes.map((node) => node.id).filter((id) => pending.get(id)! > 0).sort()
    throw new ClosureError("cycle", `the plan has a cycle among: ${cycle.join(", ")}`)
  }
  return ordered
}

/**
 * Registro canónico de un nodo: lo que se hashea y lo que se compara.
 *
 * El parámetro se llama `entry` y no `node` porque el lint de portabilidad lee ese nombre con dos
 * puntos como un especificador de Node, y el lanzador tiene que seguir siendo host-free.
 */
function nodeRecord(entry: ClosureNode): Readonly<Record<string, unknown>> {
  return {
    id: entry.id,
    hash: entry.hash ?? null,
    mount: entry.mount,
    format: entry.format ?? null,
    link: entry.link,
    provides: [...entry.provides].sort(),
    consumes: [...entry.consumes].sort(),
    disabled: entry.disabled,
  }
}

/** Registros de un cierre por id, para comparar dos estructuras. */
function recordsOf(closure: Closure): ReadonlyMap<string, string> {
  const records = new Map<string, string>()
  for (const node of [...closure.nodes, ...closure.inactive]) {
    records.set(node.id, JSON.stringify(nodeRecord(node)))
  }
  return records
}

/** Huella del cierre: SHA-256 del registro canónico, con los nodos ordenados por id. */
async function fingerprintOf(nodes: readonly ClosureNode[]): Promise<string> {
  const records = [...nodes]
    .map(nodeRecord)
    .sort((left, right) => compareIds(String(left.id), String(right.id)))
  const canonical = canonicalJson({ v: 1, nodes: records })
  if (canonical === undefined) throw new TypeError("the closure is not representable as JSON")
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical))
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Comparación por unidades de código: el orden no puede depender del locale del host. */
function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}
