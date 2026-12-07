/**
 * Reglas persistentes de aprobación (M4b).
 *
 * Una regla ata una decisión a una **operación exacta** —`kind`, `tool` y huella del input— y a un
 * workspace. No es un permiso por clase: aprobar un `git status` no aprueba un `git push`. La regla
 * se consulta antes de preguntar y se guarda cuando la persona elige `scope: "workspace"`.
 *
 * Dos piezas:
 *
 * - `approvalRulesComponent` publica un `ApprovalRuleStore` en el árbol raíz, para que el
 *   transporte pueda listar y revocar reglas sin abrir una sesión.
 * - `jsonlApprovalRuleStore` implementa el puerto sobre `SessionFileSystem`, el mismo que usan las
 *   sesiones. Es host-free a propósito: el almacén no necesita código de plataforma, y las tres
 *   plataformas ya prueban ese puerto en su contrato. El directorio y el workspace los elige el
 *   entrypoint; el perfil y el home son decisiones suyas (D117/D119), no del harness.
 *
 * El archivo es `rules.jsonl` append-only: una línea `rule` por alta y una `revoke` por baja. El
 * `list` reduce las dos y filtra por workspace; una línea corrupta se salta, como el índice de
 * extensiones, para que un archivo dañado no impida arrancar. Las escrituras se serializan en una
 * cola: dos altas concurrentes no intercalan líneas.
 */
import type { Component } from "../contracts.ts"
import type { ApprovalRule, ApprovalRuleStore } from "../contracts.ts"
import type { SessionFileSystem } from "../sessions.ts"

export interface ApprovalRulesOptions {
  /** Almacén que la composición publica como `approvalRules`. */
  readonly store: ApprovalRuleStore
}

/**
 * Publica el almacén de reglas del workspace en el árbol que lo monta.
 *
 * Se monta en el entrypoint, no en cada sesión: las reglas son del workspace y el transporte las
 * lista y revoca por esa puerta. Las sesiones reciben el mismo almacén por `SessionStoreOptions`
 * para que `approval` lo consulte al decidir.
 */
export function approvalRulesComponent(options: ApprovalRulesOptions): Component {
  if (options === undefined || options.store === undefined) {
    throw new TypeError("approvalRulesComponent requires a store")
  }
  const store = options.store
  return {
    inject: [],
    provide: ["approvalRules"],
    apply: async function* (ctx) {
      yield ctx.provide("approvalRules", store)
    },
  }
}

export interface JsonlApprovalRuleStoreOptions {
  /** Directorio donde vive `rules.jsonl`. El entrypoint lo elige. */
  readonly directory: string
  /** Workspace al que se acotan las reglas; una ruta canónica o el identificador que use el host. */
  readonly workspace: string
  /** Puerto de almacenamiento; el mismo que usa el store de sesiones. */
  readonly fileSystem: SessionFileSystem
  /** Generador de ids de regla. Por defecto `crypto.randomUUID()`. */
  readonly createId?: () => string
  /** Reloj de `createdAt`. Por defecto `new Date()`. */
  readonly now?: () => Date
}

/** Línea del archivo: alta de regla o revocación. */
type RuleLine =
  | {
    readonly type: "rule"
    readonly workspace: string
    readonly id: string
    readonly kind: string
    readonly tool?: string
    readonly inputDigest: string
    readonly decision: "allow" | "deny"
    readonly createdAt: string
  }
  | {
    readonly type: "revoke"
    readonly workspace: string
    readonly id: string
    readonly createdAt: string
  }

/**
 * Implementa `ApprovalRuleStore` sobre un `.jsonl` append-only.
 *
 * `list` espera a las escrituras en vuelo antes de leer, así que una regla recién añadida se ve en
 * la consulta siguiente. `revoke` lee dentro de la cola para que dos revocaciones de la misma regla
 * no se pisen: la segunda ve que ya no está y devuelve `false`.
 */
export function jsonlApprovalRuleStore(
  options: JsonlApprovalRuleStoreOptions,
): ApprovalRuleStore {
  if (typeof options.directory !== "string" || options.directory.length === 0) {
    throw new TypeError("jsonlApprovalRuleStore requires a directory")
  }
  if (typeof options.workspace !== "string" || options.workspace.length === 0) {
    throw new TypeError("jsonlApprovalRuleStore requires a workspace")
  }
  if (options.fileSystem === undefined) {
    throw new TypeError("jsonlApprovalRuleStore requires a fileSystem port")
  }
  const directory = options.directory
  const workspace = options.workspace
  const fileSystem = options.fileSystem
  const createId = options.createId ?? (() => crypto.randomUUID())
  const now = options.now ?? (() => new Date())
  const path = `${directory}/rules.jsonl`
  let writes: Promise<void> = Promise.resolve()

  /** Lee las líneas del workspace, sin esperar a la cola: solo se usa dentro de ella. */
  const readLines = async (): Promise<readonly RuleLine[]> => {
    const content = await fileSystem.readTextFile(path)
    if (content === undefined) return []
    const lines: RuleLine[] = []
    for (const line of content.split("\n")) {
      if (!line) continue
      try {
        const parsed: unknown = JSON.parse(line)
        if (isRuleLine(parsed) && parsed.workspace === workspace) lines.push(parsed)
      } catch {
        // Una línea corrupta no tumba el almacén: se salta, como el índice de extensiones.
      }
    }
    return lines
  }

  /** Espera las escrituras pendientes y lee: es la vista que usa `list`. */
  const readSettled = async (): Promise<readonly RuleLine[]> => {
    await writes
    return await readLines()
  }

  /** Encola una escritura; un fallo no rompe la cadena, se propaga a su llamador. */
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = writes.then(task)
    writes = next.catch(() => {})
    return next
  }

  const write = async (line: RuleLine): Promise<void> => {
    await fileSystem.ensureDirectory(directory)
    await fileSystem.appendTextFile(path, `${JSON.stringify(line)}\n`)
  }

  return {
    async list() {
      return reduceActive(await readSettled())
    },
    async add(input) {
      const rule: ApprovalRule = {
        id: createId(),
        kind: input.kind,
        ...(input.tool === undefined ? {} : { tool: input.tool }),
        inputDigest: input.inputDigest,
        decision: input.decision,
        createdAt: now().toISOString(),
      }
      if (!isRule(rule)) throw new TypeError("invalid approval rule")
      await enqueue(() => write({ type: "rule", workspace, ...rule }))
      return rule
    },
    async revoke(id) {
      let revoked = false
      await enqueue(async () => {
        const active = reduceActive(await readLines())
        if (!active.some((rule) => rule.id === id)) return
        await write({ type: "revoke", workspace, id, createdAt: now().toISOString() })
        revoked = true
      })
      return revoked
    },
  }
}

/** Reduce altas y revocaciones a las reglas activas, en orden de alta. */
function reduceActive(lines: readonly RuleLine[]): readonly ApprovalRule[] {
  const rules = new Map<string, ApprovalRule>()
  for (const line of lines) {
    if (line.type === "revoke") {
      rules.delete(line.id)
      continue
    }
    rules.set(line.id, {
      id: line.id,
      kind: line.kind,
      ...(line.tool === undefined ? {} : { tool: line.tool }),
      inputDigest: line.inputDigest,
      decision: line.decision,
      createdAt: line.createdAt,
    })
  }
  return [...rules.values()]
}

/** Valida una línea leída: una regla sin huella o con un desenlace desconocido no se usa. */
function isRuleLine(value: unknown): value is RuleLine {
  if (typeof value !== "object" || value === null) return false
  const line = value as Record<string, unknown>
  if (typeof line.workspace !== "string" || line.workspace.length === 0) return false
  if (typeof line.id !== "string" || line.id.length === 0) return false
  if (typeof line.createdAt !== "string" || line.createdAt.length === 0) return false
  if (line.type === "revoke") return true
  if (line.type !== "rule") return false
  return isRule({
    id: line.id,
    kind: line.kind,
    ...(line.tool === undefined ? {} : { tool: line.tool }),
    inputDigest: line.inputDigest,
    decision: line.decision,
    createdAt: line.createdAt,
  } as ApprovalRule)
}

/** Valida la regla que se va a escribir. */
function isRule(rule: ApprovalRule): boolean {
  if (typeof rule.id !== "string" || rule.id.length === 0) return false
  if (typeof rule.kind !== "string" || rule.kind.length === 0) return false
  if (rule.tool !== undefined && (typeof rule.tool !== "string" || rule.tool.length === 0)) {
    return false
  }
  if (typeof rule.inputDigest !== "string" || rule.inputDigest.length === 0) return false
  if (rule.decision !== "allow" && rule.decision !== "deny") return false
  return typeof rule.createdAt === "string" && rule.createdAt.length > 0
}
