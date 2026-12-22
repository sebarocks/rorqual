/**
 * Modos de terceros desde el store (B.2, D208, D213, D214, D219).
 *
 * Un modo instalado no es un `Component`: es un módulo que exporta una **`Composition`** —nombre,
 * flags, componentes, `mount`, `start`, `stop`, `ports` y `provides`—. El lanzador lo importa con el
 * importador del host, valida la forma y lo superpone al registro de los modos de primera parte.
 *
 * Tres reglas que hacen que esto sea un plan y no una carga:
 *
 * - **El perfil manda.** Solo se registra un modo declarado en `plugins`, instalado en el índice con
 *   `mount: "mode"` y no deshabilitado. Un modo instalado y no declarado no está activo.
 * - **No se pisa lo de primera parte.** Un artefacto que se llame como un modo built-in es error del
 *   plan: los seis modos registrados por el arnés son el producto (D219).
 * - **La forma se valida antes de usarla.** Un objeto que no es una `Composition`, un nombre que no
 *   coincide con el id, flags duplicados o un `start` que no es función fallan cerrado con el id del
 *   artefacto, no en el primer mensaje.
 *
 * El modo se activa en el arranque siguiente (D214): la resolución ocurre en `launch`, antes de
 * interpretar la línea de comandos, porque los flags del modo son parte de la gramática.
 */
import type { ModuleImporter } from "./app.ts"
import {
  artifactEntry,
  artifactTreeHash,
  type ExtensionIndexEntry,
  type ExtensionStoreFactory,
  type ProfilePlugin,
} from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts } from "./contracts.ts"
import { LauncherError, planError } from "./errors.ts"

/** Registro con los modos de primera parte más los del perfil, y cuáles son de terceros. */
export interface ModeResolution<P extends LauncherPorts> {
  readonly registry: Map<string, Composition<P>>
  readonly active: readonly string[]
}

export interface ModeRegistryInput<P extends LauncherPorts> {
  /** Registro base del arnés; no se muta. */
  readonly registry: ReadonlyMap<string, Composition<P>>
  /** Los `plugins` declarados por el perfil seleccionado. */
  readonly plugins: readonly ProfilePlugin[]
  /** Las líneas válidas del índice del perfil. */
  readonly index: readonly ExtensionIndexEntry[]
  /** Store del despliegue; sin él no hay árbol que importar. */
  readonly store?: ExtensionStoreFactory
  /** Importador del host; sin él un modo declarado falla cerrado. */
  readonly importer?: ModuleImporter
}

const FLAG_NAME = /^[a-z][a-z0-9-]{0,63}$/
const ROOT_FLAGS = new Set(["sessions", "execution-mode", "max-execution-mode", "local", "json"])
const FLAG_KINDS = new Set(["boolean", "string", "number", "list"])

/**
 * Superpone los modos declarados por el perfil al registro base.
 *
 * Los modos se añaden en el orden de `plugins`. Un modo deshabilitado no se registra; uno declarado
 * pero no instalado tampoco (el plan del perfil lo reportará si el modo se elige, y un perfil no
 * puede activar lo que no está instalado, D225).
 */
export async function resolveModeRegistry<P extends LauncherPorts>(
  input: ModeRegistryInput<P>,
): Promise<ModeResolution<P>> {
  const registry = new Map(input.registry)
  const active: string[] = []
  const installed = new Map(input.index.map((entry) => [entry.id, entry]))
  for (const plugin of input.plugins) {
    if (plugin.hash === undefined || plugin.disabled === true) continue
    const entry = installed.get(plugin.id)
    if (entry === undefined || entry.mount !== "mode") continue
    if (registry.has(plugin.id)) {
      throw planError(
        `the artifact "${plugin.id}" is a mode but a first-party mode already uses that name (D219)`,
      )
    }
    if (input.store === undefined) {
      throw planError(`the mode "${plugin.id}" needs the extension store to be imported`)
    }
    if (input.importer === undefined) {
      throw planError(`the host provides no module importer for the mode "${plugin.id}"`)
    }
    const composition = await importMode(plugin.id, entry, input.store, input.importer)
    registry.set(plugin.id, composition)
    active.push(plugin.id)
  }
  return { registry, active }
}

/** Lee el árbol del modo, verifica su raíz e importa la `Composition`. */
async function importMode<P extends LauncherPorts>(
  id: string,
  entry: ExtensionIndexEntry,
  store: ExtensionStoreFactory,
  importer: ModuleImporter,
): Promise<Composition<P>> {
  const objects = store.objects
  let tree
  try {
    tree = await objects.readTree(entry.hash)
  } catch (error) {
    throw planError(`the mode "${id}" tree could not be read: ${describe(error)}`)
  }
  if (tree === undefined) throw planError(`the mode "${id}" tree "${entry.hash}" is missing`)
  const actual = await artifactTreeHash(tree)
  if (actual !== entry.hash) {
    throw planError(
      `the mode "${id}" tree does not match its root "${entry.hash}" (got "${actual}")`,
    )
  }
  if (artifactEntry(tree) === undefined) {
    throw planError(`the mode "${id}" tree has no mod.js entry`)
  }
  const url = objects.entryUrl(entry.hash)
  let module: unknown
  try {
    module = await importer(url)
  } catch (error) {
    const cause = (error as { readonly cause?: unknown }).cause
    throw planError(
      `the mode "${id}" could not be imported: ${describe(cause ?? error)}`,
    )
  }
  const composition = readComposition<P>(id, module)
  // Lo que la composición dice que publica tiene que estar en el manifiesto: el plan ordena y
  // comprueba con `intent`, y una composición que publicara más de lo declarado rompería D209.
  if (composition.provides !== undefined) {
    for (const key of composition.provides) {
      if (!entry.intent.provide.includes(key)) {
        throw planError(
          `the mode "${id}" provides "${key}" but its manifest does not declare it`,
        )
      }
    }
  }
  return composition
}

/**
 * Valida y devuelve la `Composition` que exporta un modo.
 *
 * Acepta `default`, `composition` o el propio namespace. La composición es dato ejecutable: las
 * funciones se conservan tal cual; lo que se valida es que existan y que los flags sean de la forma
 * que la gramática sabe interpretar.
 */
function readComposition<P extends LauncherPorts>(id: string, module: unknown): Composition<P> {
  const candidate = isRecord(module) ? (module.default ?? module.composition ?? module) : undefined
  if (!isRecord(candidate)) {
    throw planError(`the mode "${id}" does not export a composition object`)
  }
  if (candidate.name !== id) {
    throw planError(
      `the mode "${id}" exports a composition named "${
        String(candidate.name)
      }": the name must match the artifact id`,
    )
  }
  if (typeof candidate.description !== "string" || candidate.description.trim().length === 0) {
    throw planError(`the mode "${id}" needs a non-empty description`)
  }
  if (!Array.isArray(candidate.flags)) {
    throw planError(`the mode "${id}" must export a flags array`)
  }
  const seen = new Set<string>()
  for (const flag of candidate.flags) {
    const spec = readFlag(id, flag)
    if (seen.has(spec.name)) throw planError(`the mode "${id}" declares "--${spec.name}" twice`)
    if (ROOT_FLAGS.has(spec.name)) {
      throw planError(`the mode "${id}" cannot redeclare the launcher flag "--${spec.name}"`)
    }
    seen.add(spec.name)
  }
  if (typeof candidate.components !== "function") {
    throw planError(`the mode "${id}" must export a components function`)
  }
  if (typeof candidate.mount !== "function") {
    throw planError(`the mode "${id}" must export a mount function`)
  }
  if (candidate.start !== undefined && typeof candidate.start !== "function") {
    throw planError(`the mode "${id}" has a start that is not a function`)
  }
  if (candidate.stop !== undefined && typeof candidate.stop !== "function") {
    throw planError(`the mode "${id}" has a stop that is not a function`)
  }
  if (candidate.validate !== undefined && typeof candidate.validate !== "function") {
    throw planError(`the mode "${id}" has a validate that is not a function`)
  }
  if (candidate.ports !== undefined) readKeyList(id, "ports", candidate.ports)
  if (candidate.provides !== undefined) readKeyList(id, "provides", candidate.provides)
  // Los errores del módulo son datos, no fallos del lanzador: se envuelven para que `launch` los
  // reporte como un plan o un uso inválido en vez de terminar con una traza.
  const base = candidate as unknown as Composition<P>
  return {
    ...base,
    components: (options) => {
      try {
        return base.components(options)
      } catch (error) {
        throw planError(`the mode "${id}" failed to list its components: ${describe(error)}`)
      }
    },
    mount: (ctx, ports, options, secrets, selection, plan) => {
      try {
        const result = base.mount(ctx, ports, options, secrets, selection, plan)
        return Promise.resolve(result).catch((error) => {
          throw planError(`the mode "${id}" failed to mount: ${describe(error)}`)
        })
      } catch (error) {
        throw planError(`the mode "${id}" failed to mount: ${describe(error)}`)
      }
    },
    ...(base.validate === undefined ? {} : {
      validate: (options: Readonly<Record<string, unknown>>, secrets: Record<string, string>) => {
        try {
          base.validate!(options, secrets)
        } catch (error) {
          throw new LauncherError("usage", `the mode "${id}": ${describe(error)}`)
        }
      },
    }),
    ...(base.start === undefined ? {} : {
      start: async (...args: Parameters<NonNullable<Composition<P>["start"]>>) => {
        try {
          await base.start!(...args)
        } catch (error) {
          throw planError(`the mode "${id}" failed to run: ${describe(error)}`)
        }
      },
    }),
    ...(base.stop === undefined ? {} : {
      stop: async () => {
        try {
          await base.stop!()
        } catch (error) {
          throw planError(`the mode "${id}" failed to stop: ${describe(error)}`)
        }
      },
    }),
  }
}

/** Valida un flag del modo: nombre, tipo, descripción y validador opcional. */
function readFlag(id: string, value: unknown): FlagSpec {
  if (!isRecord(value)) throw planError(`the mode "${id}" has a flag that is not an object`)
  if (typeof value.name !== "string" || !FLAG_NAME.test(value.name)) {
    throw planError(`the mode "${id}" has a flag with an invalid name: ${String(value.name)}`)
  }
  if (typeof value.kind !== "string" || !FLAG_KINDS.has(value.kind)) {
    throw planError(`the mode "${id}" flag "--${value.name}" has an invalid kind`)
  }
  if (typeof value.description !== "string" || value.description.trim().length === 0) {
    throw planError(`the mode "${id}" flag "--${value.name}" needs a description`)
  }
  if (value.secret !== undefined && typeof value.secret !== "boolean") {
    throw planError(`the mode "${id}" flag "--${value.name}" has a non-boolean secret`)
  }
  if (value.validate !== undefined && typeof value.validate !== "function") {
    throw planError(`the mode "${id}" flag "--${value.name}" has a non-function validate`)
  }
  return value as unknown as FlagSpec
}

function readKeyList(id: string, field: string, value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.some((key) => typeof key !== "string" || key.length === 0)) {
    throw planError(`the mode "${id}" has a ${field} that is not an array of strings`)
  }
  return value as readonly string[]
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
