/**
 * Montaje del árbol raíz y de la composición del modo.
 *
 * `compose` no bloquea: monta, devuelve un `Handle` y deja la vida del proceso al driver. El árbol
 * raíz es el mismo para los tres hosts —`events`, `models`, `tools`, `sessionStore`, `runManager`— y
 * lo parametrizan los puertos y las `RootOptions` que el arnés construye en código.
 */
import { asHarnessComponents, type Component, Context } from "./app.ts"
import {
  approvalRulesComponent,
  cacheComponent,
  type CapabilityOptions,
  type Closure,
  ClosureError,
  commandsComponent,
  defaultComposition,
  eventsComponent,
  isJsonSerializable,
  llmRegistriesComponent,
  type ModelService,
  modelsProvider,
  readExtensionIndex,
  resolveClosure,
  resolveProfilePlan,
  runManagerComponent,
  SESSION_STORE_KEYS,
  type SessionCompositionEntry,
  type SessionNode,
  sessionNodes,
  sessionStoreComponent,
  toolsProvider,
  transportProvider,
  verifyApprovedClosure,
} from "@rorqual/harness"
import {
  type Composition,
  EMPTY_SECRETS,
  type Handle,
  type LauncherPorts,
  type LaunchLayout,
  type LaunchPlan,
  type ModeRegistry,
  type RootOptions,
  type Secrets,
  type Selection,
} from "./contracts.ts"
import {
  invalidSelectionError,
  LauncherError,
  missingPortError,
  planError,
  unknownCompositionError,
  unknownModeError,
  usageError,
} from "./errors.ts"
import { resolveLayout } from "./layout.ts"
import type { ValidatedProfile } from "./profile.ts"

/**
 * Monta el árbol raíz, monta el modo y devuelve el `Handle`.
 *
 * Un fallo a mitad revierte lo montado antes de propagar el error. `stop` es idempotente.
 */
export async function compose<P extends LauncherPorts>(
  registry: ModeRegistry<P>,
  selection: Selection,
  ports: P,
  root: RootOptions,
  secrets: Secrets = EMPTY_SECRETS,
  profile?: ValidatedProfile,
  preflightError?: string,
): Promise<Handle> {
  readSelection(selection)
  selection = resolveSelectionModel(selection, root.models)
  const known = [...registry.keys()].sort()
  const composition = registry.get(selection.mode)
  if (!composition) throw unknownModeError(selection.mode, known)
  readPorts(ports, selection.mode)
  // Los puertos que el modo declara se validan antes de montar nada (D201): un fallo aquí no deja
  // un árbol raíz a medio montar.
  for (const key of composition.ports ?? []) {
    if ((ports as unknown as Record<string, unknown>)[key] === undefined) {
      throw missingPortError(key, selection.mode)
    }
  }
  const layout = resolveLayout(selection, ports)

  const resolved = await resolveComposition(root, selection, ports, layout)
  const plan = profile === undefined
    ? undefined
    : await resolveLaunchPlan({ profile, selection, ports, root, layout, resolved, composition })
  // Un modo de terceros solo corre con su cierre aprobado: activarlo al arrancar es la única cosa
  // que la aprobación del plan puede impedir antes de montar (D224, D214).
  if (
    plan?.approval !== undefined && plan.closure !== undefined &&
    plan.closure.nodes.some((node) => node.mount === "mode" && node.id === selection.mode)
  ) {
    throw planError(`the mode "${selection.mode}" is not approved: ${plan.approval}`)
  }
  const ctx = Context.create()
  try {
    for (const component of rootComponents(selection, ports, root, layout, resolved, plan)) {
      await ctx.use(component).await()
    }
    for (
      const component of await composition.mount(
        ctx,
        ports,
        selection.options,
        secrets,
        selection,
        plan,
        root.providerAdmin,
        preflightError,
        root.webSearchAdmin,
      )
    ) {
      await ctx.use(component).await()
    }
  } catch (error) {
    await ctx.fiber.dispose().catch(() => undefined)
    throw error
  }

  const start = composition.start
  const modeStop = composition.stop
  let stopping: Promise<void> | undefined
  return {
    ctx,
    selection,
    // Lo montado, con los defaults de la composición ya aplicados: el lanzador lo lee para anunciar
    // decisiones que la selección no declara (el modo automático de `a2ui`, por ejemplo).
    capabilities: resolved.options,
    ...(start === undefined ? {} : {
      start: () => start(ctx, selection.options, ports, selection, plan),
    }),
    stop(): Promise<void> {
      stopping ??= (async () => {
        let failure: unknown
        if (modeStop !== undefined) {
          try {
            await modeStop()
          } catch (error) {
            failure = error
          }
        }
        await ctx.fiber.dispose()
        if (failure !== undefined) throw failure
      })()
      return stopping
    },
  }
}

/** Valida la forma de una selección antes de montar nada. */
export function readSelection(selection: Selection): void {
  if (selection === undefined || selection === null || typeof selection !== "object") {
    throw invalidSelectionError("selection must be an object")
  }
  if (selection.v !== 2) {
    throw invalidSelectionError(`unsupported selection version: ${String(selection.v)}`)
  }
  if (typeof selection.mode !== "string" || selection.mode.length === 0) {
    throw invalidSelectionError("selection.mode must be a non-empty string")
  }
  const root = selection.root
  if (root === undefined || root === null || typeof root !== "object") {
    throw invalidSelectionError("selection.root must be an object")
  }
  if (root.local !== undefined && typeof root.local !== "boolean") {
    throw invalidSelectionError("selection.root.local must be a boolean")
  }
  if (
    root.sessions !== undefined &&
    (typeof root.sessions !== "string" || root.sessions.length === 0)
  ) {
    throw invalidSelectionError("selection.root.sessions must be a non-empty string")
  }
  if (
    selection.options === undefined || selection.options === null ||
    typeof selection.options !== "object" || Array.isArray(selection.options)
  ) {
    throw invalidSelectionError("selection.options must be an object")
  }
  if (typeof selection.composition !== "string" || selection.composition.length === 0) {
    throw invalidSelectionError("selection.composition must be a non-empty string")
  }
  if (selection.source === undefined || typeof selection.source !== "object") {
    throw invalidSelectionError("selection.source must be an object")
  }
  if (selection.capabilities !== undefined) {
    if (
      typeof selection.capabilities !== "object" || selection.capabilities === null ||
      Array.isArray(selection.capabilities)
    ) {
      throw invalidSelectionError("selection.capabilities must be an object")
    }
  }
  if (root.llm !== undefined) {
    if (typeof root.llm !== "object" || root.llm === null || Array.isArray(root.llm)) {
      throw invalidSelectionError("selection.root.llm must be an object")
    }
    for (const field of ["provider", "model", "dialect"] as const) {
      const value = root.llm[field]
      if (value !== undefined && (typeof value !== "string" || value.length === 0)) {
        throw invalidSelectionError(`selection.root.llm.${field} must be a non-empty string`)
      }
    }
  }
  if (!isJsonSerializable(selection)) {
    throw invalidSelectionError("selection is not JSON serializable")
  }
}

/**
 * Completa la elección de modelo con el default del despliegue (M0b).
 *
 * `--model` sin `--provider` usa el proveedor del default; sin default, es un error de uso. El par
 * queda completo en la selección antes de montar, así que `--show` y el store ven lo mismo.
 */
export function resolveSelectionModel(selection: Selection, models: ModelService): Selection {
  const partial = selection.root.llm
  if (partial === undefined) return selection
  if (partial.model === undefined) {
    throw usageError("--model is required when choosing a model by flags")
  }
  const provider = partial.provider ?? models.default?.provider
  if (provider === undefined) {
    throw usageError(
      "--provider is required: this deployment declares no default model to take it from",
    )
  }
  return {
    ...selection,
    root: {
      ...selection.root,
      llm: {
        provider,
        model: partial.model,
        ...(partial.dialect === undefined ? {} : { dialect: partial.dialect }),
      },
    },
  }
}

function readPorts(ports: LauncherPorts, mode: string): void {
  if (ports === undefined || ports === null || typeof ports !== "object") {
    throw missingPortError("sessionFileSystem", mode)
  }
  if (ports.sessionFileSystem === undefined) throw missingPortError("sessionFileSystem", mode)
  if (typeof ports.workspace !== "string" || ports.workspace.length === 0) {
    throw missingPortError("workspace", mode)
  }
  if (typeof ports.output !== "function") throw missingPortError("output", mode)
}

/**
 * Resuelve la composición de sesión de una selección.
 *
 * El registro se inyecta: el lanzador no enumera composiciones ni conoce capacidades. Sin registro,
 * la única entrada es la del entrypoint —`sessionComposition` o `defaultComposition()`— con el
 * nombre `minimal`, que es el default de la selección desde M19.
 *
 * Las opciones se validan aquí, antes de construir nada: una capacidad que la entrada no monta o
 * una opción que no declara es `invalid_selection` con el mensaje del validador.
 */
export interface ResolvedComposition {
  readonly name: string
  readonly options: CapabilityOptions
  /** Nodos en orden de declaración, antes de ordenar por claves. */
  readonly nodes: readonly SessionNode[]
  /** El cierre resuelto: es lo que `--show` imprime y lo que se hashea. */
  readonly closure: Closure
  /** Componentes ya ordenados por el cierre: lo que se monta. */
  readonly tree: readonly Component[]
}

export async function resolveComposition<P extends LauncherPorts>(
  root: RootOptions,
  selection: Selection,
  ports: P,
  layout: LaunchLayout,
): Promise<ResolvedComposition> {
  const entries = compositionEntries(root)
  const entry = entries.find((candidate) => candidate.name === selection.composition)
  if (entry === undefined) {
    throw unknownCompositionError(
      selection.composition,
      entries.map((candidate) => candidate.name).sort(),
    )
  }
  const capabilities = selection.capabilities
  let options: CapabilityOptions = {}
  if (entry.options === undefined) {
    if (capabilities !== undefined && Object.keys(capabilities).length > 0) {
      throw invalidSelectionError(`composition "${entry.name}" declares no capability options`)
    }
  } else {
    try {
      options = entry.options(capabilities ?? {})
    } catch (error) {
      throw invalidSelectionError(`${entry.name}: ${describe(error)}`)
    }
  }
  const nodes = entry.build(options)
  const byId = new Map(nodes.map((node) => [node.id, node.component]))
  let closure: Closure
  try {
    closure = await resolveClosure({
      declared: nodes.map((node) => ({ id: node.id })),
      installed: nodes.map((node) => ({
        id: node.id,
        mount: "session",
        provides: node.component.provide,
        consumes: node.component.inject,
      })),
      available: availableKeys(selection, ports, root, layout),
    })
  } catch (error) {
    // Un cierre que no se resuelve es un fallo de composición: se informa con su causa y no se
    // monta nada.
    if (error instanceof ClosureError) throw planError(error.message)
    throw error
  }
  return {
    name: entry.name,
    options,
    nodes,
    closure,
    tree: closure.nodes.map((node) => byId.get(node.id)!),
  }
}

/**
 * Claves que el árbol raíz publica antes de montar la composición de sesión.
 *
 * Incluye las del store por sesión (`SESSION_STORE_KEYS`): se publican al abrir cada sesión, así que
 * el cierre las cuenta como disponibles. Se calcula con un árbol de sesión vacío porque las claves
 * del árbol raíz no dependen de él.
 */
function availableKeys<P extends LauncherPorts>(
  selection: Selection,
  ports: P,
  root: RootOptions,
  layout: LaunchLayout,
): readonly string[] {
  const keys = new Set<string>(SESSION_STORE_KEYS)
  for (const component of rootComponents(selection, ports, root, layout, { tree: [] })) {
    for (const key of component.provide) keys.add(key)
  }
  return [...keys]
}

/** Entradas del despliegue, con el azúcar de `sessionComposition` como `minimal`. */
function compositionEntries(root: RootOptions): readonly SessionCompositionEntry[] {
  const explicit = root.sessionCompositions ?? []
  if (explicit.length === 0) {
    return [sugarEntry(root.sessionComposition ?? defaultComposition())]
  }
  if (root.sessionComposition === undefined) return explicit
  if (explicit.some((entry) => entry.name === "minimal")) return explicit
  return [...explicit, sugarEntry(root.sessionComposition)]
}

/**
 * El azúcar del entrypoint, registrada con el nombre que la selección usa por defecto.
 *
 * El nombre dice cuál es el default del lanzador, no qué monta el árbol: un despliegue que pase por
 * aquí algo más que el contexto base —`approval`, `fs`— queda etiquetado `minimal` en `--show`. Para
 * un árbol así se registra en `sessionCompositions`, que es donde el nombre es una decisión.
 */
function sugarEntry(tree: Component | readonly Component[]): SessionCompositionEntry {
  const components = Array.isArray(tree) ? tree : [tree]
  return {
    name: "minimal",
    description: "Composición del entrypoint.",
    build: () => sessionNodes(asHarnessComponents(components)),
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Claves que el árbol del proceso publica antes de montar un plan (A2.2). */
function rootProvides<P extends LauncherPorts>(
  selection: Selection,
  ports: P,
  root: RootOptions,
  layout: LaunchLayout,
): readonly string[] {
  const keys = new Set<string>()
  for (const component of rootComponents(selection, ports, root, layout, { tree: [] })) {
    for (const key of component.provide) keys.add(key)
  }
  return [...keys].sort()
}

/**
 * Resuelve el plan del perfil y comprueba si su cierre está aprobado (A2.2).
 *
 * Devuelve `undefined` sin store: un host sin home no tiene perfil que montar. Un plan irresoluble
 * es `invalid_plan` y no se monta nada; que el cierre no esté aprobado no impide arrancar: los hosts
 * no montan artefactos y `--show` lo dice.
 */
export async function resolveLaunchPlan<P extends LauncherPorts>(options: {
  readonly profile: ValidatedProfile
  readonly selection: Selection
  readonly ports: P
  readonly root: RootOptions
  readonly layout: LaunchLayout
  readonly resolved: ResolvedComposition
  readonly composition: Composition<P>
}): Promise<LaunchPlan | undefined> {
  const store = options.ports.extensionStore?.forProfile(options.profile.name)
  if (store === undefined) return undefined
  let text: string | undefined
  try {
    text = await store.readIndex()
  } catch {
    text = undefined
  }
  const parsed = text === undefined ? { entries: [], errors: [] } : readExtensionIndex(text)
  const processKeys = new Set(rootProvides(
    options.selection,
    options.ports,
    options.root,
    options.layout,
  ))
  for (const key of options.composition.provides ?? []) processKeys.add(key)
  // Un modo de terceros no está en `composition.provides` hasta que se importa; sus claves las
  // declara el manifiesto, y el plan las cuenta como disponibles del proceso (D209).
  for (const entry of parsed.entries) {
    if (entry.mount !== "mode" || entry.id !== options.selection.mode) continue
    for (const key of entry.intent.provide) processKeys.add(key)
  }
  const available = {
    session: options.resolved.closure.keys,
    profile: [...processKeys].sort(),
    mode: [...processKeys].sort(),
  }
  let closure: Closure
  try {
    closure = await resolveProfilePlan({
      plugins: options.profile.profile.plugins,
      index: parsed.entries,
      available,
    })
  } catch (error) {
    if (error instanceof ClosureError) {
      // El modo `profile` existe para instalar y retirar: un plan irresoluble no puede impedir que
      // arranque, o no habría forma de arreglar el perfil desde la CLI.
      if (options.composition.name === "profile") {
        return { available, errors: parsed.errors, approval: error.message }
      }
      throw planError(error.message)
    }
    throw error
  }
  let approval: string | undefined
  if (closure.nodes.length + closure.inactive.length > 0) {
    try {
      approval = verifyApprovedClosure(closure, await store.readClosure())
    } catch (error) {
      approval = `the approved closure could not be read: ${describe(error)}`
    }
  }
  return {
    closure,
    available,
    errors: parsed.errors,
    ...(approval === undefined ? {} : { approval }),
  }
}

function rootComponents<P extends LauncherPorts>(
  selection: Selection,
  ports: P,
  root: RootOptions,
  layout: LaunchLayout,
  resolved: {
    readonly tree: readonly Component[]
    readonly nodes?: readonly SessionNode[]
    readonly options?: CapabilityOptions
  },
  plan?: LaunchPlan,
): readonly Component[] {
  if (root === undefined || root === null || root.models === undefined) {
    throw new LauncherError("unavailable", "RootOptions.models is required to mount the harness")
  }
  const onError = root.events?.onError
  return [
    eventsComponent(onError === undefined ? {} : { onError }),
    // Registros, transporte y caché son del kernel y los usan los plugins (M0b): el transporte
    // acota el origen y la caché guarda snapshots. `models` sigue siendo el valor del host hasta
    // que M1a monte el primer plugin de proveedor.
    llmRegistriesComponent(),
    ...(root.transport === undefined ? [] : [transportProvider(root.transport)]),
    ...(root.cache === undefined ? [] : [cacheComponent(root.cache)]),
    modelsProvider(root.models),
    toolsProvider(root.tools ?? []),
    ...(root.approvalRules === undefined
      ? []
      : [approvalRulesComponent({ store: root.approvalRules })]),
    commandsComponent(),
    sessionStoreComponent({
      directory: layout.sessions,
      workspace: ports.workspace,
      fileSystem: ports.sessionFileSystem,
      mode: selection.root.executionMode ?? "full",
      ceiling: selection.root.maxExecutionMode ?? selection.root.executionMode ?? "full",
      // La ref que abre cada sesión: la explícita de la línea de comandos o el default del
      // despliegue. Sin ninguna, la sesión abre y el primer mensaje explica qué configurar (D275).
      ...(storeModel(selection, root) === undefined ? {} : { model: storeModel(selection, root) }),
      // `--dialect` manda sobre el que elige la ruta (M1a); sin él, el plugin decide por petición.
      ...(selection.root.llm?.dialect === undefined ? {} : { dialect: selection.root.llm.dialect }),
      ...(root.containment === undefined ? {} : { containment: root.containment }),
      ...(root.approvalRules === undefined ? {} : { approvalRules: root.approvalRules }),
      // El perfil seleccionado monta sus artefactos en cada sesión (S1, M14.3, D158). La gramática
      // no lo interpreta: el lanzador solo reenvía el nombre que ya validó su lector. El digest no
      // viaja al store: no hay generación que calcular (M16).
      ...(selection.source.kind === "profile" ? { profile: selection.source.name } : {}),
      ...(plan?.closure === undefined ? {} : { plan: plan.closure, planAvailable: plan.available }),
      // El modo de autorización de la composición viaja al store para que la vista de una sesión
      // cerrada lo diga sin montarla (D309).
      ...(approvalModeOf(resolved) === undefined ? {} : { approvalMode: approvalModeOf(resolved) }),
      composition: asHarnessComponents(resolved.tree),
    }),
    runManagerComponent(),
    // Seam de M17: un host añade componentes raíz —comandos, presentación, política— sin editar la
    // composición. Se montan tras el árbol base para que puedan inyectar cualquiera de sus keys.
    ...(root.plugins ?? []),
  ]
}

/**
 * Modo de autorización de la composición montada, si monta `approval`.
 *
 * Es el dato de lanzamiento que la vista de una sesión cerrada publica: sin nodo `approval` no hay
 * modo que informar —un árbol mínimo no pregunta porque no tiene puerta— y una sesión montada
 * informa su estado vivo.
 */
function approvalModeOf(resolved: {
  readonly nodes?: readonly SessionNode[]
  readonly options?: CapabilityOptions
}): "ask" | "auto" | undefined {
  if (resolved.nodes?.some((node) => node.id === "approval") !== true) return undefined
  return resolved.options?.approval?.auto === true ? "auto" : "ask"
}

/** Ref que abre la sesión: la elegida por flags o el default del despliegue, sin el dialecto. */
function storeModel(
  selection: Selection,
  root: RootOptions,
): { readonly provider: string; readonly model: string } | undefined {
  const chosen = selection.root.llm
  if (chosen !== undefined && chosen.provider !== undefined && chosen.model !== undefined) {
    return { provider: chosen.provider, model: chosen.model }
  }
  return root.models.default
}
