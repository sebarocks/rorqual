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
 * - El índice declara ámbito e intent (M14.1): esta entrega escribe `scope: "session"` y el `intent`
 *   que valida el montaje; el host de perfil llega en la entrega siguiente.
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
  ExtensionIntent,
  ExtensionRecord,
  Extensions,
  ExtensionScope,
  ExtensionState,
  ExtensionStore,
  ExtensionStoreFactory,
  GenerationSnapshot,
  HarnessEvent,
  ToolApproval,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import {
  contentVersion,
  EXTENSION_MAX_PER_SESSION,
  extensionGeneration,
  isVersion,
  previewSource,
  readCreateInput,
  readId,
} from "./extension-source.ts"

/** Aprobación declarada por la tool de instalación: el cliente muestra el source antes de decidir. */
const INSTALL_KIND = "extension.install"
/** Bytes del source que viajan en el detalle del approval. */
const APPROVAL_PREVIEW_BYTES = 8 * 1024
/**
 * Ámbito que declara el host de sesión (M14.1).
 *
 * La instalación por perfil no pasa por esta tool: la declara el perfil y la monta su host. Mientras
 * ese host no exista, todo lo que se instala aquí es de la sesión.
 */
const SESSION_SCOPE: ExtensionScope = "session"
/** Ámbito de los artefactos que declara el perfil y esta sesión instancia (S1, M14.3). */
const PROFILE_SCOPE: ExtensionScope = "profile"
/** Estado vivo de una extensión instalada en esta sesión. */
interface Installed {
  readonly id: string
  readonly purpose: string
  readonly version: string
  readonly scope: ExtensionScope
  readonly intent: ExtensionIntent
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
 * `extensions`. El `intent` se valida contra el árbol en la instalación y en la restauración: una
 * extensión que inyecta un servicio que la sesión no publica se abre en `failed` con el servicio
 * faltante (D118); no queda esperando a que otro lo publique.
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
    // `extensionGeneration` se declara aunque falte sin perfil: el runtime solo deja publicar keys
    // declaradas por el componente, y la sesión la lee cuando existe (M14.4).
    provide: ["extensions", "extensionGeneration"],
    apply: async function* (ctx, config) {
      const {
        sessionId,
        profile,
        profileDigest,
        generation: recordedGeneration,
      } = readSessionConfig(config)
      const store = storeFactory.forSession(sessionId)
      const loader = new Loader(ctx, importer === undefined ? {} : { importer })
      /** Declaraciones de la sesión: son las que instala y retira `create_component` (S5). */
      const records = new Map<string, Installed>()
      /** Declaraciones del perfil: se montan aquí y no se editan desde la sesión (S1, S5). */
      const profileRecords = new Map<string, Installed>()
      /** Tool publicada → extensión que la registró. Se actualiza al reconciliar. */
      const owners = new Map<string, string>()
      const indexErrors: string[] = []
      const profileErrors: string[] = []

      /** Vista combinada: el perfil queda debajo y la sesión encima (S5). */
      const visibleRecords = (): Map<string, Installed> => new Map([...profileRecords, ...records])

      /**
       * Reconstruye las declaraciones del perfil desde el conjunto archivado (M14.12).
       *
       * El snapshot es la fuente de verdad del conjunto: el índice vigente no se consulta, así que
       * una retirada o una instalación posterior no cambia lo que la sesión monta al reabrir. Una
       * entrada malformada se reporta y se salta, como una línea del índice.
       */
      const restoreSnapshot = (snapshot: GenerationSnapshot): void => {
        const createdAt = now().toISOString()
        for (const entry of snapshot.entries) {
          if (entry.scope !== PROFILE_SCOPE) {
            profileErrors.push(
              `the archived entry "${String(entry.id)}" is not a profile declaration`,
            )
            continue
          }
          const intent = readIntent(entry.intent)
          if (!isValidId(entry.id) || !isVersion(entry.version) || intent === undefined) {
            profileErrors.push(`the archived entry "${String(entry.id)}" is malformed`)
            continue
          }
          profileRecords.set(entry.id, {
            id: entry.id,
            purpose: entry.purpose === undefined || entry.purpose.length === 0
              ? entry.id
              : entry.purpose,
            version: entry.version,
            scope: PROFILE_SCOPE,
            intent,
            path: "",
            url: "",
            createdAt,
            failed: false,
            errors: [],
          })
        }
      }

      /**
       * Store del perfil declarado, si lo hay. Un host sin raíz de perfiles falla cerrado al pedirlo;
       * el fallo se reporta y la sesión arranca con sus propias declaraciones.
       */
      let profileStore: ExtensionStore | undefined
      if (profile !== undefined) {
        try {
          profileStore = storeFactory.forProfile(profile)
        } catch (error) {
          profileErrors.push(
            `the profile "${profile}" store is not available: ${describeError(error)}`,
          )
        }
      }

      /** Store del ámbito que corresponde a un registro (S1): sesión o perfil. */
      const storeOf = (record: Installed): ExtensionStore => {
        if (record.scope === SESSION_SCOPE) return store
        if (profileStore === undefined) {
          throw new Error(`the profile "${profile}" store is not available`)
        }
        return profileStore
      }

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
        // exactamente lo que explica el fallo (D118).
        return record.intent.inject.filter((key) => ctx.get(key) === undefined)
      }

      /** Keys que el árbol no publica ahora mismo; es la lectura estricta de I7 (D118). */
      const missingIn = (keys: readonly string[]): readonly string[] =>
        keys.filter((key) => ctx.get(key) === undefined)

      /** Mensaje estable que nombra los servicios faltantes (I7). */
      const describeMissing = (keys: readonly string[]): string =>
        `the session does not publish ${keys.map((key) => `"${key}"`).join(", ")}`

      const toolsOf = (id: string): readonly string[] =>
        [...owners].filter(([, owner]) => owner === id).map(([name]) => name).sort()

      const infoOf = (record: Installed): ExtensionInfo => ({
        id: record.id,
        purpose: record.purpose,
        scope: record.scope,
        inject: [...record.intent.inject],
        provide: [...record.intent.provide],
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
            const activated = [...visibleRecords().keys()].filter((id) =>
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
        new Map([...visibleRecords()].map(([id, record]) => [id, stateOf(record)]))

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
       * El orden importa: valida antes de tocar disco, comprueba el `intent` contra el árbol
       * (D118), escribe la versión nueva, reconcilia y solo entonces anota el `install` con la
       * configuración **comprometida**. Una instalación fallida no deja un registro que se
       * reintente al reabrir.
       */
      const install = async (input: CreateComponentInput): Promise<CreateComponentResult> => {
        const valid = readCreateInput(input)
        const previous = records.get(valid.id)
        const version = await contentVersion(valid.source)
        // La misma fuente es la misma versión: reinstalarla no reimporta ni duplica el índice. La
        // idempotencia es lo que hace seguro que el modelo reintente una llamada que ya funcionó.
        // `pending` no cuenta: con D118 no es un estado aceptable para una instalación.
        const currentState = previous === undefined ? "inactive" : fiberState(previous.id)
        if (
          previous !== undefined && previous.version === version && previous.failed === false &&
          currentState === "active"
        ) {
          return { ...infoOf(previous), url: previous.url, path: previous.path }
        }
        // El tope cuenta lo visible: una declaración de sesión que sombrea a una de perfil no
        // aumenta el número de artefactos montados (S5).
        const replaces = records.has(valid.id) || profileRecords.has(valid.id)
        if (!replaces && visibleRecords().size >= maxExtensions) {
          throw new HarnessError(
            HarnessErrorCode.CONFLICT,
            `The session cannot hold more than ${maxExtensions} extensions`,
          )
        }
        // D118: un `inject` que el árbol no publica rechaza la instalación antes de escribir nada.
        // Así no queda un artefacto huérfano ni una fiber esperando en silencio.
        const missing = missingIn(valid.inject)
        if (missing.length > 0) {
          return await failedInstall(
            {
              id: valid.id,
              purpose: valid.purpose,
              version,
              scope: SESSION_SCOPE,
              intent: { inject: valid.inject, provide: valid.provide },
              path: "",
              url: "",
              createdAt: now().toISOString(),
              failed: true,
              errors: [],
            },
            previous,
            describeMissing(missing),
            missing,
          )
        }
        const artifact = await store.writeModule(valid.id, version, valid.source)
        const attempt: Installed = {
          id: valid.id,
          purpose: valid.purpose,
          version,
          scope: SESSION_SCOPE,
          intent: { inject: valid.inject, provide: valid.provide },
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
        // La composición anterior hace falta para revertir: si el `pending` aparece después de
        // reemplazar a la versión previa (el componente inyecta lo que esa versión proveía), quitar
        // la entrada nueva no basta; hay que volver a la lista anterior completa.
        const previousEntries = loader.entries
        const nextEntries = [...previousEntries.filter((item) => item.id !== valid.id), entry]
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
        if (state === "pending") {
          // El pre-chequeo cubre el caso normal; esto cubre el reemplazo de un proveedor propio y
          // cualquier diferencia entre el `inject` declarado y el que el módulo carga de verdad.
          const unresolved = [...(loader.fiber(valid.id)?.unresolved ?? [])]
          await loader.reconcile(previousEntries).catch(() => undefined)
          return await failedInstall(
            attempt,
            previous,
            unresolved.length > 0
              ? describeMissing(unresolved)
              : "the component did not reach a consistent state",
            unresolved,
          )
        }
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
            version,
            scope: SESSION_SCOPE,
            intent: { inject: [...valid.inject], provide: [...valid.provide] },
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
       *
       * `unresolved` se pasa cuando el fallo ya trae su diagnóstico —el `pending` de la fiber o el
       * pre-chequeo—; si no, se recalcula contra el árbol.
       */
      const failedInstall = async (
        attempt: Installed,
        previous: Installed | undefined,
        message: string,
        unresolved?: readonly string[],
      ): Promise<CreateComponentResult> => {
        if (previous === undefined && attempt.url !== "") {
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
          scope: attempt.scope,
          inject: [...attempt.intent.inject],
          provide: [...attempt.intent.provide],
          version: attempt.version,
          state: "failed",
          unresolved: [...(unresolved ?? missingIn(attempt.intent.inject))],
          tools: [],
          errors,
          ...(attempt.url === "" ? {} : { url: attempt.url, path: attempt.path }),
        }
      }

      const remove = async (id: string): Promise<boolean> => {
        const parsed = readId(id)
        // Una declaración de perfil no se retira desde la sesión (S5): el perfil no es suyo.
        if (!records.has(parsed)) return false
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
          [...visibleRecords().values()]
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
        readIndex(index, records, indexErrors, SESSION_SCOPE)
      }
      // S1 e I6: la declaración del perfil se monta en el árbol de cada sesión desde el conjunto
      // grabado, no desde el índice vigente. Es lo que hace que reabrir reproduzca lo que la sesión
      // cargó, aunque el perfil haya cambiado después (M14.12).
      let generation: string | undefined = recordedGeneration
      if (recordedGeneration !== undefined) {
        if (profileStore === undefined || profile === undefined) {
          profileErrors.push(
            `the generation "${recordedGeneration}" cannot be reproduced: the profile is not available`,
          )
        } else {
          try {
            const snapshot = await storeFactory.readGenerationEntries(profile, recordedGeneration)
            if (snapshot === undefined) {
              profileErrors.push(
                `the generation "${recordedGeneration}" has no archived snapshot`,
              )
            } else {
              // La verificación es una función de (declaración archivada, entradas): si no produce el
              // hash grabado, el conjunto se descarta entero. Nunca se cae al índice vigente, porque
              // eso montaría un conjunto distinto del que la sesión registró (I6).
              const computed = await extensionGeneration(snapshot.declaration, snapshot.entries)
              if (computed !== recordedGeneration) {
                profileErrors.push(
                  `the archived snapshot hashes to "${computed}", not "${recordedGeneration}"`,
                )
              } else {
                restoreSnapshot(snapshot)
              }
            }
          } catch (error) {
            profileErrors.push(
              `the generation "${recordedGeneration}" could not be read: ${describeError(error)}`,
            )
          }
        }
      } else if (profileStore !== undefined) {
        try {
          const profileIndex = await profileStore.readIndex()
          if (profileIndex !== undefined) {
            readIndex(profileIndex, profileRecords, profileErrors, PROFILE_SCOPE)
          }
          // I5: la generación identifica el conjunto declarado —declaración y entradas en orden—,
          // no lo que consiguió montarse. Se calcula tras leer el índice y antes de montar.
          if (profileDigest !== undefined) {
            const declared = [...profileRecords.values()].map((record) => ({
              id: record.id,
              version: record.version,
              scope: record.scope,
              intent: record.intent,
              purpose: record.purpose,
            }))
            // El hash usa solo identidad, versión, ámbito e intent (I5); el `purpose` es metadata
            // de lectura del archivo y no puede cambiarlo.
            generation = await extensionGeneration(profileDigest, declared)
            // M14.5 y M14.11: la declaración y el conjunto de entradas quedan copiados bajo la
            // generación (§10 del modelo). Si una copia falla, la sesión sigue y se reporta.
            if (profile !== undefined) {
              try {
                await storeFactory.archiveDeclaration(profile, generation)
              } catch (error) {
                profileErrors.push(
                  `the profile declaration could not be archived: ${describeError(error)}`,
                )
              }
              try {
                await storeFactory.archiveGenerationEntries(profile, generation, {
                  declaration: profileDigest,
                  entries: declared,
                })
              } catch (error) {
                profileErrors.push(
                  `the generation entries could not be archived: ${describeError(error)}`,
                )
              }
            }
          }
        } catch (error) {
          profileErrors.push(
            `the profile "${profile}" index could not be read: ${describeError(error)}`,
          )
        }
      }
      const committed: Array<{ record: Installed; entry: ComponentEntry }> = []
      for (const record of visibleRecords().values()) {
        const recordStore = storeOf(record)
        const source = await recordStore.readModule(record.id, record.version).catch((error) => {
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
          const artifact = await recordStore.writeModule(record.id, record.version, source)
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

      // Una entrada a la vez y en el orden del índice: con D118 una extensión que inyecta un
      // servicio que el árbol no publica en su turno se abre en `failed`, no espera a otra.
      for (const candidate of committed) {
        // D118/I7: el `intent` se valida contra el árbol donde se monta. Si falta una key, la
        // extensión queda fallida con el servicio nombrado y el resto del árbol no se toca.
        const missing = missingIn(candidate.record.intent.inject)
        if (missing.length > 0) {
          candidate.record.failed = true
          candidate.record.errors.push(describeMissing(missing))
          continue
        }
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
        if (fiberState(candidate.record.id) === "pending") {
          // Defensivo: el chequeo previo cubre el caso normal, pero una diferencia entre el
          // `inject` declarado y el que el módulo declara se detecta aquí. Se revierte la entrada
          // para que no quede esperando en silencio.
          const unresolved = [...(loader.fiber(candidate.record.id)?.unresolved ?? [])]
          await loader.reconcile(loader.entries.filter((entry) => entry.id !== candidate.record.id))
            .catch(() => undefined)
          candidate.record.failed = true
          candidate.record.errors.push(
            unresolved.length > 0
              ? describeMissing(unresolved)
              : "the component did not reach a consistent state",
          )
          continue
        }
        syncTools([candidate.record.id], beforeTools, beforeStates)
      }

      // La generación se publica en la misma etapa que el servicio: el store la lee al montar y la
      // escribe en la cabecera (I6, M14.4). Solo existe con perfil y declaración.
      const cleanup = ctx.provide("extensions", service)
      if (generation === undefined) {
        yield cleanup
      } else {
        const generationCleanup = ctx.provide("extensionGeneration", generation)
        yield () => {
          generationCleanup()
          cleanup()
        }
      }

      for (const record of visibleRecords().values()) {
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
      for (const error of profileErrors) {
        publish({ type: "extension.failed", sessionId, id: "<profile>", errors: [error] })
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
      "List the extensions installed in this session with their declaration scope, state, published tools, unresolved dependencies and errors.",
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
      : { artifact: { id, hash: await contentVersion(source), scope: SESSION_SCOPE } }),
  }
}

/**
 * Reconstruye el índice de **un ámbito** con tolerancia: una línea inválida se reporta y se salta.
 *
 * `scope` es el ámbito del índice: un registro sin `scope` se lee con ese ámbito (compatibilidad
 * con las líneas anteriores a M14.1), y una línea que declare otro ámbito es malformada para este
 * índice.
 */
function readIndex(
  text: string,
  records: Map<string, Installed>,
  errors: string[],
  scope: ExtensionScope,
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
    const record = readInstallRecord(value, scope)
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

/**
 * Valida un registro `install` del índice sin confiar en el disco.
 *
 * Acepta las dos formas: la actual (`scope` + `intent`) y la anterior a M14.1 (`inject`/`provide` en
 * la raíz, sin ámbito). Un registro sin `scope` toma el ámbito del índice —sesión o perfil—; una
 * línea que declare otro ámbito, o uno desconocido, se descarta como malformada.
 */
function readInstallRecord(
  value: Record<string, unknown>,
  scope: ExtensionScope,
): Installed | undefined {
  try {
    const id = readId(value.id)
    const purpose = typeof value.purpose === "string" ? value.purpose : ""
    // La forma actual usa `intent`; solo un registro sin él es de la forma anterior a M14.1, donde
    // las listas vivían en la raíz. Un `intent` presente pero malformado no se reinterpreta.
    const intent = value.intent === undefined ? readLegacyIntent(value) : readIntent(value.intent)
    const version = value.version
    const declared = value.scope === undefined ? scope : readScope(value.scope)
    const createdAt = value.createdAt
    if (declared !== scope) return undefined
    if (purpose.length === 0 || intent === undefined) return undefined
    if (!isVersion(version) || typeof createdAt !== "string") return undefined
    return {
      id,
      purpose,
      version,
      scope: declared,
      intent,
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

/** Declaración de la forma actual: un objeto con `inject` y `provide`. */
function readIntent(value: unknown): ExtensionIntent | undefined {
  if (!isRecord(value)) return undefined
  const inject = readStringList(value.inject)
  const provide = readStringList(value.provide)
  if (inject === undefined || provide === undefined) return undefined
  return { inject, provide }
}

/** Declaración de un registro anterior a M14.1: las listas viven en la raíz del registro. */
function readLegacyIntent(value: Record<string, unknown>): ExtensionIntent | undefined {
  const inject = readStringList(value.inject)
  const provide = readStringList(value.provide)
  if (inject === undefined || provide === undefined) return undefined
  return { inject, provide }
}

/** Ámbito declarado, o `undefined` si la línea no lo declara con una forma conocida. */
function readScope(value: unknown): ExtensionScope | undefined {
  return value === "session" || value === "profile" ? value : undefined
}

/** Normaliza el input de `apply` a la sesión y al perfil cuyas extensiones se montan (S1). */
function readSessionConfig(
  config: unknown,
): {
  readonly sessionId: string
  readonly profile?: string
  readonly profileDigest?: string
  readonly generation?: string
} {
  if (!isRecord(config) || typeof config.id !== "string" || config.id.length === 0) {
    throw new TypeError("extensionHostComponent requires a session config with an id")
  }
  if (
    config.profile !== undefined &&
    (typeof config.profile !== "string" || config.profile.length === 0)
  ) {
    throw new TypeError("extensionHostComponent requires config.profile to be a non-empty string")
  }
  if (
    config.profileDigest !== undefined &&
    (typeof config.profileDigest !== "string" || config.profileDigest.length === 0)
  ) {
    throw new TypeError(
      "extensionHostComponent requires config.profileDigest to be a non-empty string",
    )
  }
  if (
    config.generation !== undefined &&
    (typeof config.generation !== "string" || config.generation.length === 0)
  ) {
    throw new TypeError(
      "extensionHostComponent requires config.generation to be a non-empty string",
    )
  }
  return {
    sessionId: config.id,
    ...(config.profile === undefined ? {} : { profile: config.profile }),
    ...(config.profileDigest === undefined ? {} : { profileDigest: config.profileDigest }),
    ...(config.generation === undefined ? {} : { generation: config.generation }),
  }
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
