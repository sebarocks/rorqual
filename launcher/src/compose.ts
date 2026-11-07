/**
 * Montaje del árbol raíz y de la composición del modo.
 *
 * `compose` no bloquea: monta, devuelve un `Handle` y deja la vida del proceso al driver. El árbol
 * raíz es el mismo para los tres hosts —`events`, `llm`, `tools`, `sessionStore`, `runManager`— y lo
 * parametrizan los puertos y las `RootOptions` que el arnés construye en código.
 */
import { type Component, Context } from "@stroma/core"
import {
  approvalRulesComponent,
  DEFAULT_SESSION_DIRECTORY,
  defaultComposition,
  eventsComponent,
  isJsonSerializable,
  llmProvider,
  runManagerComponent,
  sessionStoreComponent,
  toolsProvider,
} from "@rorqual/harness"
import {
  EMPTY_SECRETS,
  type Handle,
  type LauncherPorts,
  type ModeRegistry,
  type RootOptions,
  type Secrets,
  type Selection,
} from "./contracts.ts"
import {
  invalidSelectionError,
  LauncherError,
  missingPortError,
  unknownModeError,
} from "./errors.ts"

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
): Promise<Handle> {
  readSelection(selection)
  const known = [...registry.keys()].sort()
  const composition = registry.get(selection.mode)
  if (!composition) throw unknownModeError(selection.mode, known)
  readPorts(ports, selection.mode)

  const ctx = Context.create()
  try {
    for (const component of rootComponents(selection, ports, root)) {
      await ctx.use(component).await()
    }
    for (const component of await composition.mount(ctx, ports, selection.options, secrets)) {
      await ctx.use(component).await()
    }
  } catch (error) {
    await ctx.fiber.dispose().catch(() => undefined)
    throw error
  }

  const start = composition.start
  let stopping: Promise<void> | undefined
  return {
    ctx,
    selection,
    ...(start === undefined ? {} : { start: () => start(ctx, selection.options) }),
    stop(): Promise<void> {
      stopping ??= ctx.fiber.dispose()
      return stopping
    },
  }
}

/** Valida la forma de una selección antes de montar nada. */
export function readSelection(selection: Selection): void {
  if (selection === undefined || selection === null || typeof selection !== "object") {
    throw invalidSelectionError("selection must be an object")
  }
  if (selection.v !== 1) {
    throw invalidSelectionError(`unsupported selection version: ${String(selection.v)}`)
  }
  if (typeof selection.mode !== "string" || selection.mode.length === 0) {
    throw invalidSelectionError("selection.mode must be a non-empty string")
  }
  const root = selection.root
  if (root === undefined || root === null || typeof root !== "object") {
    throw invalidSelectionError("selection.root must be an object")
  }
  if (
    selection.options === undefined || selection.options === null ||
    typeof selection.options !== "object" || Array.isArray(selection.options)
  ) {
    throw invalidSelectionError("selection.options must be an object")
  }
  if (!isJsonSerializable(selection)) {
    throw invalidSelectionError("selection is not JSON serializable")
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

function rootComponents<P extends LauncherPorts>(
  selection: Selection,
  ports: P,
  root: RootOptions,
): readonly Component[] {
  if (root === undefined || root === null || root.llm === undefined) {
    throw new LauncherError("unavailable", "RootOptions.llm is required to mount the harness")
  }
  const onError = root.events?.onError
  return [
    eventsComponent(onError === undefined ? {} : { onError }),
    llmProvider(root.llm),
    toolsProvider(root.tools ?? []),
    ...(root.approvalRules === undefined
      ? []
      : [approvalRulesComponent({ store: root.approvalRules })]),
    sessionStoreComponent({
      directory: selection.root.sessions ?? DEFAULT_SESSION_DIRECTORY,
      workspace: ports.workspace,
      fileSystem: ports.sessionFileSystem,
      mode: selection.root.executionMode ?? "full",
      ...(root.containment === undefined ? {} : { containment: root.containment }),
      ...(root.approvalRules === undefined ? {} : { approvalRules: root.approvalRules }),
      composition: root.sessionComposition ?? defaultComposition(),
    }),
    runManagerComponent(),
  ]
}
