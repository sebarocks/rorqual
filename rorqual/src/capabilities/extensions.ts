/**
 * Capacidad de autoextensión (Fase 7): host, servicio y tools.
 *
 * El agente escribe un módulo ESM, el host lo versiona por contenido, lo persiste en el store de la
 * sesión y el loader de Stroma lo importa y reconcilia en caliente. La tool que registra aparece en
 * el turno siguiente, porque el agent loop relee `ctx.tools.list()` en cada turno.
 *
 * Límites del MVP (D109–D114):
 *
 * - Un único `mod.js` por componente; sin imports de runtime ni globals de host (lint, no sandbox).
 * - Por sesión: cada sesión tiene su store, su índice y su loader. Una extensión no ve ni cambia las
 *   de otra.
 * - Aprobación obligatoria: `create_component` declara `extension.install` siempre y la política de
 *   la sesión decide `allow`/`deny`/`ask` (D111). Sin `approval` montado, el seam de tools falla
 *   cerrado.
 * - Versión por hash y path versionado, sin `?v=`: Bun reutiliza el módulo si solo cambia el query
 *   string (D113).
 * - Workers fuera: el puerto `ExtensionStore` queda preparado para un registro futuro (D114).
 *
 * El servicio `extensions` es la superficie de lectura y de operación; las tools son envoltorios
 * finos. Toda la lógica mutable se serializa: dos instalaciones concurrentes no pueden intercalar
 * lecturas del índice ni reconciliaciones del loader.
 */
import {
  type Component,
  type ComponentEntry,
  FiberState,
  Loader,
  type ModuleImporter,
} from "@stroma/core"
import type {
  CreateComponentInput,
  CreateComponentResult,
  ExtensionInfo,
  ExtensionRecord,
  Extensions,
  ExtensionState,
  ExtensionStoreFactory,
  HarnessEvent,
  ToolApproval,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import {
  contentVersion,
  EXTENSION_MAX_PER_SESSION,
  isVersion,
  previewSource,
  readCreateInput,
  readId,
} from "./extension-source.ts"

/** Aprobación declarada por la tool de instalación: el cliente muestra el source antes de decidir. */
const INSTALL_KIND = "extension.install"
/** Bytes del source que viajan en el detalle del approval. */
const APPROVAL_PREVIEW_BYTES = 8 * 1024
/** Estado vivo de una extensión instalada en esta sesión. */
interface Installed {
  readonly id: string
  readonly purpose: string
  readonly inject: readonly string[]
  readonly provide: readonly string[]
  readonly version: string
  path: string
  url: string
  readonly createdAt: string
  /** La restauración o la instalación no alcanzó un estado consistente. */
  failed: boolean
  readonly errors: string[]
}

export interface ExtensionHostOptions {
  /** Almacén de la plataforma. Obligatorio: el harness no conoce rutas ni filesystem. */
  readonly store: ExtensionStoreFactory
  /** Tope de extensiones vivas por sesión. Por defecto 16. */
  readonly maxExtensions?: number
  /**
   * Importador del loader. Por defecto el `import()` del host.
   *
   * Es inyectable para probar el host sin ejecutar código generado; en producción la plataforma
   * construye URLs `file://` y el importador nativo las carga.
   */
  readonly importer?: ModuleImporter
  /** Reloj para `createdAt`. Por defecto `new Date()`. */
  readonly now?: () => Date
}

/**
 * Monta el host de extensiones de la sesión.
 *
 * En `apply` lee el índice, verifica el hash de cada artefacto, monta el loader y publica
 * `extensions`. Una extensión restaurada que inyecta un servicio montado después queda `PENDING` y
 * se activa sola cuando el servicio aparece.
 */
export function extensionHostComponent(options: ExtensionHostOptions): Component {
  if (options.store === undefined) {
    throw new TypeError("extensionHostComponent requires an extension store factory")
  }
  const storeFactory = options.store
  const maxExtensions = readPositiveInteger(
    options.maxExtensions ?? EXTENSION_MAX_PER_SESSION,
    "maxExtensions",
  )
  const importer = options.importer
  const now = options.now ?? (() => new Date())

  return {
    // El bus del ámbito de la sesión: por ahí viajan `extension.*` y los cambios de composición.
    // `tools` se inyecta porque el host lee el registro vivo para atribuir las tools publicadas.
    inject: ["events", "tools"],
    provide: ["extensions"],
    apply: async function* (ctx, config) {
      const sessionId = readSessionId(config)
      const store = storeFactory.forSession(sessionId)
      const loader = new Loader(ctx, importer === undefined ? {} : { importer })
      const records = new Map<string, Installed>()
      /** Tool publicada → extensión que la registró. Se actualiza al reconciliar. */
      const owners = new Map<string, string>()
      const indexErrors: string[] = []

      const publish = (event: HarnessEvent): void => ctx.events.publish(event)
      const toolsNow = (): Set<string> => new Set(ctx.tools.list().map((tool) => tool.name))

      /** Estado de la fiber, sin el flag de fallo de restauración. */
      const fiberState = (id: string): ExtensionState => {
        const fiber = loader.fiber(id)
        if (!fiber) return "inactive"
        switch (fiber.state) {
          case FiberState.ACTIVE:
            return "active"
          case FiberState.PENDING:
            return "pending"
          case FiberState.LOADING:
          case FiberState.UNLOADING:
            return "loading"
          case FiberState.FAILED:
            return "failed"
          case FiberState.DISPOSED:
            return "inactive"
        }
      }

      const stateOf = (record: Installed): ExtensionState =>
        record.failed ? "failed" : fiberState(record.id)

      const fiberErrors = (id: string): readonly string[] => {
        const fiber = loader.fiber(id)
        return fiber ? fiber.errors.map(describeError) : []
      }

      const unresolvedOf = (record: Installed): readonly string[] => {
        if (stateOf(record) === "active") return []
        // `ctx.get` resuelve contra el árbol de la sesión sin montar nada: una key que no está es
        // exactamente lo que mantiene la fiber en `PENDING`.
        return record.inject.filter((key) => ctx.get(key) === undefined)
      }

      const toolsOf = (id: string): readonly string[] =>
        [...owners].filter(([, owner]) => owner === id).map(([name]) => name).sort()

      const infoOf = (record: Installed): ExtensionInfo => ({
        id: record.id,
        purpose: record.purpose,
        inject: [...record.inject],
        provide: [...record.provide],
        version: record.version,
        state: stateOf(record),
        unresolved: unresolvedOf(record),
        tools: toolsOf(record.id),
        errors: [...record.errors, ...fiberErrors(record.id)],
      })

      /**
       * Atribuye las tools que aparecieron o desaparecieron en una reconciliación.
       *
       * La primera pasada puede activar una extensión que esperaba un servicio de otra, así que si
       * el foco no está activo se busca la extensión que pasó a `ACTIVE`. Es una heurística de
       * lectura (`ExtensionInfo.tools`), no una fuente de verdad.
       */
      const syncTools = (
        focus: readonly string[],
        beforeTools: ReadonlySet<string>,
        beforeStates: ReadonlyMap<string, ExtensionState>,
      ): void => {
        const current = toolsNow()
        const added = [...current].filter((name) => !beforeTools.has(name) && !owners.has(name))
        if (added.length > 0) {
          const activeFocus = focus.filter((id) => fiberState(id) === "active")
          let owner = activeFocus.length === 1 ? activeFocus[0] : undefined
          if (owner === undefined) {
            // Una extensión que esperaba un servicio de otra pudo activarse en esta pasada: las
            // tools nuevas son suyas aunque el foco sea la entrada recién añadida.
            const activated = [...records.keys()].filter((id) =>
              beforeStates.get(id) !== "active" && fiberState(id) === "active"
            )
            if (activated.length === 1) owner = activated[0]
          }
          if (owner === undefined && focus.length === 1) owner = focus[0]
          if (owner !== undefined) {
            for (const name of added) owners.set(name, owner)
          }
        }
        for (const name of [...owners.keys()]) {
          if (!current.has(name)) owners.delete(name)
        }
      }

      const statesNow = (): Map<string, ExtensionState> =>
        new Map([...records].map(([id, record]) => [id, stateOf(record)]))

      /** Serializa las mutaciones: el índice y el loader no admiten interleaving. */
      let mutations: Promise<unknown> = Promise.resolve()
      const serialize = <T>(action: () => Promise<T>): Promise<T> => {
        const next = mutations.then(action, action)
        mutations = next.catch(() => undefined)
        return next
      }

      const indexRecord = (record: ExtensionRecord): string => JSON.stringify(record)

      /**
       * Instala (o actualiza) un componente.
       *
       * El orden importa: valida antes de tocar disco, escribe la versión nueva, reconcilia y solo
       * entonces anota el `install` con la configuración **comprometida**. Una instalación fallida
       * no deja un registro que se reintente al reabrir.
       */
      const install = async (input: CreateComponentInput): Promise<CreateComponentResult> => {
        const valid = readCreateInput(input)
        const previous = records.get(valid.id)
        const version = await contentVersion(valid.source)
        // La misma fuente es la misma versión: reinstalarla no reimporta ni duplica el índice. La
        // idempotencia es lo que hace seguro que el modelo reintente una llamada que ya funcionó.
        const currentState = previous === undefined ? "inactive" : fiberState(previous.id)
        if (
          previous !== undefined && previous.version === version && previous.failed === false &&
          (currentState === "active" || currentState === "pending")
        ) {
          return { ...infoOf(previous), url: previous.url, path: previous.path }
        }
        if (previous === undefined && records.size >= maxExtensions) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The session cannot hold more than ${maxExtensions} extensions`,
          )
        }
        const artifact = await store.writeModule(valid.id, version, valid.source)
        const attempt: Installed = {
          id: valid.id,
          purpose: valid.purpose,
          inject: valid.inject,
          provide: valid.provide,
          version,
          path: artifact.path,
          url: artifact.url,
          createdAt: now().toISOString(),
          failed: false,
          errors: [],
        }
        const entry: ComponentEntry = {
          id: valid.id,
          url: artifact.url,
          config: { extension: valid.id, version },
        }
        const beforeTools = toolsNow()
        const beforeStates = statesNow()
        const nextEntries = [...loader.entries.filter((item) => item.id !== valid.id), entry]
        let report
        try {
          report = await loader.reconcile(nextEntries)
        } catch (error) {
          return await failedInstall(attempt, previous, describeError(error))
        }
        const failure = report.failed.find((item) => item.id === valid.id)
        if (failure) {
          return await failedInstall(attempt, previous, describeError(failure.error))
        }
        const state = fiberState(valid.id)
        if (state === "failed" || state === "inactive") {
          return await failedInstall(
            attempt,
            previous,
            "the component did not reach a consistent state",
          )
        }

        records.set(valid.id, attempt)
        syncTools([valid.id], beforeTools, beforeStates)
        try {
          await store.appendIndex(indexRecord({
            type: "install",
            id: valid.id,
            purpose: valid.purpose,
            inject: valid.inject,
            provide: valid.provide,
            version,
            createdAt: attempt.createdAt,
          }))
        } catch (error) {
          // La extensión está viva; lo que falló es la persistencia. Se reporta sin deshacer un
          // efecto que ya funciona y se deja rastro para inspección.
          attempt.errors.push(`the index could not be written: ${describeError(error)}`)
        }
        const installed = infoOf(attempt)
        publish({ type: "extension.installed", sessionId, extension: installed })
        return { ...installed, url: attempt.url, path: attempt.path }
      }

      /**
       * Cierra una instalación fallida.
       *
       * El loader ya revirtió a la versión anterior (si la había). El archivo de la versión nueva
       * queda huérfano cuando había una anterior: el puerto retira versiones por componente, no una
       * sola, y borrar el directorio del id destruiría la versión que sigue activa. La limpieza de
       * la sesión lo recoge; el índice no lo menciona.
       */
      const failedInstall = async (
        attempt: Installed,
        previous: Installed | undefined,
        message: string,
      ): Promise<CreateComponentResult> => {
        if (previous === undefined) {
          await store.removeModule(attempt.id).catch(() => undefined)
        }
        const errors = [message]
        if (previous !== undefined) {
          errors.push(`the previous version "${previous.version}" is still active`)
        }
        publish({ type: "extension.failed", sessionId, id: attempt.id, errors })
        return {
          id: attempt.id,
          purpose: attempt.purpose,
          inject: attempt.inject,
          provide: attempt.provide,
          version: attempt.version,
          state: "failed",
          unresolved: attempt.inject.filter((key) => ctx.get(key) === undefined),
          tools: [],
          errors,
          url: attempt.url,
          path: attempt.path,
        }
      }

      const remove = async (id: string): Promise<boolean> => {
        const parsed = readId(id)
        if (!records.has(parsed) && loader.fiber(parsed) === undefined) return false
        const beforeTools = toolsNow()
        const beforeStates = statesNow()
        let report
        try {
          report = await loader.reconcile(loader.entries.filter((entry) => entry.id !== parsed))
        } catch (error) {
          publish({
            type: "extension.failed",
            sessionId,
            id: parsed,
            errors: [describeError(error)],
          })
          return false
        }
        if (report.failed.length > 0) {
          publish({
            type: "extension.failed",
            sessionId,
            id: parsed,
            errors: [
              `the component could not be unloaded: ${describeError(report.failed[0]?.error)}`,
            ],
          })
          return false
        }
        records.delete(parsed)
        for (const [name, owner] of [...owners]) {
          if (owner === parsed) owners.delete(name)
        }
        try {
          await store.appendIndex(indexRecord({
            type: "remove",
            id: parsed,
            createdAt: now().toISOString(),
          }))
        } catch (error) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The component was unloaded but the index could not be updated: ${
              describeError(error)
            }`,
          )
        }
        await store.removeModule(parsed).catch(() => undefined)
        publish({ type: "extension.removed", sessionId, id: parsed })
        syncTools([], beforeTools, beforeStates)
        return true
      }

      const service: Extensions = {
        install: (input) => serialize(() => install(input)),
        remove: (id) => serialize(() => remove(id)),
        list: () =>
          [...records.values()]
            .map(infoOf)
            .sort((left, right) => left.id.localeCompare(right.id)),
      }

      // Restauración: el índice es la fuente de verdad; el archivo debe coincidir con su hash.
      // Un fallo de lectura del índice no puede tumbar la sesión: se reporta y se arranca sin
      // extensiones, igual que una línea corrupta se salta.
      let index: string | undefined
      try {
        index = await store.readIndex()
      } catch (error) {
        indexErrors.push(`the index could not be read: ${describeError(error)}`)
      }
      if (index !== undefined) {
        readIndex(index, records, indexErrors)
      }
      const committed: Array<{ record: Installed; entry: ComponentEntry }> = []
      for (const record of records.values()) {
        const source = await store.readModule(record.id, record.version).catch((error) => {
          record.failed = true
          record.errors.push(`the module could not be read: ${describeError(error)}`)
          return undefined
        })
        if (source === undefined) {
          if (!record.failed) {
            record.failed = true
            record.errors.push(`the module for version "${record.version}" is missing`)
          }
          continue
        }
        const actual = await contentVersion(source)
        if (actual !== record.version) {
          record.failed = true
          record.errors.push(
            `the module content does not match version "${record.version}" (got "${actual}")`,
          )
          continue
        }
        try {
          const artifact = await store.writeModule(record.id, record.version, source)
          record.path = artifact.path
          record.url = artifact.url
          committed.push({
            record,
            entry: {
              id: record.id,
              url: artifact.url,
              config: { extension: record.id, version: record.version },
            },
          })
        } catch (error) {
          record.failed = true
          record.errors.push(`the module could not be prepared: ${describeError(error)}`)
        }
      }

      // Una entrada a la vez: así se atribuyen las tools y una extensión que espera un servicio de
      // otra se activa cuando la siguiente entra.
      for (const candidate of committed) {
        const beforeTools = toolsNow()
        const beforeStates = statesNow()
        const nextEntries = [
          ...loader.entries.filter((entry) => entry.id !== candidate.record.id),
          candidate.entry,
        ]
        let report
        try {
          report = await loader.reconcile(nextEntries)
        } catch (error) {
          candidate.record.failed = true
          candidate.record.errors.push(describeError(error))
          continue
        }
        const failure = report.failed.find((item) => item.id === candidate.record.id)
        if (failure) {
          candidate.record.failed = true
          candidate.record.errors.push(describeError(failure.error))
        }
        syncTools([candidate.record.id], beforeTools, beforeStates)
      }

      yield ctx.provide("extensions", service)

      for (const record of records.values()) {
        const info = infoOf(record)
        if (info.state === "failed") {
          publish({ type: "extension.failed", sessionId, id: info.id, errors: [...info.errors] })
        } else {
          publish({ type: "extension.installed", sessionId, extension: info })
        }
      }
      for (const error of indexErrors) {
        publish({ type: "extension.failed", sessionId, id: "<index>", errors: [error] })
      }
    },
  }
}

/**
 * Componente raíz que borra el estado de extensiones de una sesión eliminada.
 *
 * Hace dos cosas: escucha `session.deleted` para el caso normal y barre al montar los directorios de
 * sesiones que ya no existen, que cubre una caída a mitad de borrado. Ambos son best-effort: un
 * fallo de limpieza no puede tumbar el arranque ni una baja de sesión.
 */
export interface ExtensionCleanupOptions {
  readonly store: ExtensionStoreFactory
}

export function extensionCleanupComponent(options: ExtensionCleanupOptions): Component {
  if (options.store === undefined) {
    throw new TypeError("extensionCleanupComponent requires an extension store factory")
  }
  const storeFactory = options.store
  return {
    inject: ["events", "sessionStore"],
    provide: [],
    apply: async function* (ctx) {
      const remove = (sessionId: string): void => {
        try {
          void storeFactory.forSession(sessionId).removeAll().catch(() => undefined)
        } catch {
          // Un id inválido no puede venir de `session.deleted`; si viniera, no hay nada que limpiar.
        }
      }
      yield ctx.events.subscribe((event) => {
        if (event.type === "session.deleted") remove(event.sessionId)
      })
      const known = new Set(ctx.sessionStore.list().map((session) => session.id))
      for (const sessionId of await storeFactory.listSessions()) {
        if (known.has(sessionId)) continue
        // El barrido sí espera: al volver del montaje, un directorio huérfano ya no está.
        await storeFactory.forSession(sessionId).removeAll().catch(() => undefined)
      }
    },
  }
}

/** Tool `create_component`: el “system prompt” de la autoextensión y el seam de aprobación. */
export function createComponentTool(): Component {
  return extensionTool((extensions) => ({
    name: "create_component",
    description: CREATE_COMPONENT_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        id: {
          type: "string",
          description: "Lowercase identifier: ^[a-z][a-z0-9_-]{0,63}$.",
        },
        purpose: { type: "string", description: "What the component is for (at most 200 chars)." },
        inject: {
          type: "array",
          items: { type: "string" },
          description: "Services the component consumes (at most 16, no duplicates).",
        },
        provide: {
          type: "array",
          items: { type: "string" },
          description: "Services the component publishes (at most 16, disjoint from inject).",
        },
        source: {
          type: "string",
          description: "A single JavaScript ESM module (mod.js). No imports, at most 64 KiB.",
        },
      },
      required: ["id", "purpose", "inject", "provide", "source"],
      additionalProperties: false,
    },
    approval: (input) => installApproval(input),
    execute: (input) => extensions.install(input as CreateComponentInput),
  }))
}

/** Tool `remove_component`: descarga la fiber y retira la tool que publicaba. */
export function removeComponentTool(): Component {
  return extensionTool((extensions) => ({
    name: "remove_component",
    description:
      "Remove an extension from this session. Its tools disappear immediately; the removal is persisted so it does not come back when the session is reopened.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Identifier returned by create_component." },
      },
      required: ["id"],
      additionalProperties: false,
    },
    execute: async (input) => {
      if (!isRecord(input) || typeof input.id !== "string") {
        throw new TypeError("remove_component requires an id string")
      }
      return await extensions.remove(readId(input.id))
    },
  }))
}

/** Tool `list_components`: estado, tools y dependencias sin resolver de cada extensión. */
export function listComponentsTool(): Component {
  return extensionTool((extensions) => ({
    name: "list_components",
    description:
      "List the extensions installed in this session with their state, published tools, unresolved dependencies and errors.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    execute: () => extensions.list(),
  }))
}

/**
 * Componente que registra una tool sobre el servicio `extensions`.
 *
 * La retirada se cede como etapa del efecto, así que descargar el componente retira la tool del
 * registro (D87). Es la misma forma que usan `fs`, `shell` y `web`.
 */
function extensionTool(factory: (extensions: Extensions) => ToolDefinition): Component {
  return {
    inject: ["tools", "extensions"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register(factory(ctx.extensions))
    },
  }
}

/**
 * Aprobación de una instalación: siempre se declara, con el source como lo que decide.
 *
 * Es asíncrona para calcular el hash del artefacto con el mismo `contentVersion` que usa la
 * instalación: la aprobación queda atada al `id@hash` exacto que se va a escribir (P2 e I9). El
 * validador del source no se adelanta aquí: una entrada inválida se aprueba o se rechaza por su
 * tarjeta y la instalación la rechaza después con el motivo.
 */
async function installApproval(input: unknown): Promise<ToolApproval> {
  const record = isRecord(input) ? input : {}
  const id = typeof record.id === "string" ? record.id : "(invalid)"
  const purpose = typeof record.purpose === "string" ? record.purpose : "(no purpose)"
  const source = typeof record.source === "string" ? record.source : ""
  return {
    kind: INSTALL_KIND,
    summary: `Install component "${id}": ${truncate(purpose, 120)}`,
    details: {
      id,
      purpose,
      inject: stringList(record.inject),
      provide: stringList(record.provide),
      bytes: new TextEncoder().encode(source).length,
      source: previewSource(source, APPROVAL_PREVIEW_BYTES),
    },
    ...(id === "(invalid)"
      ? {}
      : { artifact: { id, hash: await contentVersion(source), scope: "session" as const } }),
  }
}

/** Reconstruye el índice con tolerancia: una línea inválida se reporta y se salta. */
function readIndex(
  text: string,
  records: Map<string, Installed>,
  errors: string[],
): void {
  const lines = text.split("\n")
  // El índice se escribe con salto final; si alguien quitó el último, su línea sigue siendo válida.
  if (text.endsWith("\n")) lines.pop()
  for (const [position, line] of lines.entries()) {
    if (line.trim().length === 0) continue
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      errors.push(`index line ${position + 1} is not valid JSON`)
      continue
    }
    if (!isRecord(value)) {
      errors.push(`index line ${position + 1} is not an object`)
      continue
    }
    if (value.type === "remove") {
      // Un remove malformado se salta; si borrara, una línea corrupta podría ocultar una extensión
      // válida en la reproducción.
      if (
        typeof value.id !== "string" || typeof value.createdAt !== "string" ||
        !isValidId(value.id)
      ) {
        errors.push(`index line ${position + 1} has a malformed remove record`)
        continue
      }
      records.delete(value.id)
      continue
    }
    if (value.type !== "install") {
      errors.push(`index line ${position + 1} has an unknown type`)
      continue
    }
    const record = readInstallRecord(value)
    if (record === undefined) {
      errors.push(`index line ${position + 1} has a malformed install record`)
      continue
    }
    records.set(record.id, record)
  }
}

/** ¿El id tiene la forma que el store acepta, sin lanzar? */
function isValidId(value: string): boolean {
  try {
    readId(value)
    return true
  } catch {
    return false
  }
}

/** Valida un registro `install` del índice sin confiar en el disco. */
function readInstallRecord(value: Record<string, unknown>): Installed | undefined {
  try {
    const id = readId(value.id)
    const purpose = typeof value.purpose === "string" ? value.purpose : ""
    const inject = readStringList(value.inject)
    const provide = readStringList(value.provide)
    const version = value.version
    const createdAt = value.createdAt
    if (purpose.length === 0 || inject === undefined || provide === undefined) return undefined
    if (!isVersion(version) || typeof createdAt !== "string") return undefined
    return {
      id,
      purpose,
      inject,
      provide,
      version,
      path: "",
      url: "",
      createdAt,
      failed: false,
      errors: [],
    }
  } catch {
    return undefined
  }
}

/** Normaliza el input de `apply` a la identidad de la sesión. */
function readSessionId(config: unknown): string {
  if (!isRecord(config) || typeof config.id !== "string" || config.id.length === 0) {
    throw new TypeError("extensionHostComponent requires a session config with an id")
  }
  return config.id
}

function readPositiveInteger(value: number, field: string): number {
  if (!Number.isInteger(value) || value < 1) {
    throw new RangeError(`${field} must be a positive integer`)
  }
  return value
}

function stringList(value: unknown): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : []
}

function readStringList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) return undefined
  return value as readonly string[]
}

function truncate(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

function describeError(error: unknown): string {
  if (error instanceof Error) {
    // Un error de importación envuelve el fallo real como `cause`: sin él, el modelo solo vería la
    // URL y no tendría nada que corregir.
    const cause = (error as { readonly cause?: unknown }).cause
    if (
      cause instanceof Error && cause.message.length > 0 && !error.message.includes(cause.message)
    ) {
      return `${error.message}: ${cause.message}`
    }
    return error.message
  }
  return String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Texto que ve el modelo al elegir `create_component`.
 *
 * Incluye la plantilla mínima y las reglas que el validador hace cumplir; es el “system prompt” de
 * la autoextensión, y por eso vive junto a la tool y no en la documentación.
 */
const CREATE_COMPONENT_DESCRIPTION = `Create a small extension component for this session.

The source is ONE JavaScript ESM file (mod.js). It must export \`component\`. The new tools appear in the NEXT turn, not this one.

Rules the validator enforces:
- One file, UTF-8, at most 65536 bytes, no NUL.
- No imports of any kind: services arrive through \`inject\` and the \`ctx\` argument.
- No host globals: the Deno, Bun and Node runtimes, require, eval, new Function, fetch, globalThis, dynamic import. Runtime builtin specifiers are rejected too.
- To reach the network, inject "web"; do not call fetch.
- inject and provide are lists of service keys (at most 16 each, no duplicates, no overlap).
- To register a tool, inject ["tools"] and yield its removal as an effect stage. If the removal is not yielded, the tool stays registered after the component is unloaded.

Minimal template:
  export const component = {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
      yield ctx.tools.register({
        name: "my_tool",
        description: "What the tool does.",
        inputSchema: {
          type: "object",
          properties: { text: { type: "string" } },
          required: ["text"],
          additionalProperties: false,
        },
        execute(input) {
          return \`lines: \${String(input.text).split("\\n").length}\`
        },
      })
    },
  }

A component without tools can publish a service instead:
  export const component = {
    inject: [],
    provide: ["my_service"],
    apply: async function* (ctx) {
      yield ctx.provide("my_service", { hello: () => "world" })
    },
  }

Installing the same id again replaces its version. Use list_components to inspect state and unresolved dependencies, and remove_component to unload it.`
