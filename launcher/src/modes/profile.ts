/**
 * Modo `profile`: instala o retira un artefacto en un perfil, fuera de una sesión (M14.6–M14.9).
 *
 * No monta agente, sesión ni store de sesiones: para instalar lee un manifiesto —la forma de
 * despliegue de M16.2 (`format`, `scope`, `entry`, `provides`, `consumes`, …) o la forma corta
 * anterior—, resuelve el plan «después» contra las claves del lanzador **antes** de preguntar,
 * muestra el `id@hash` y pregunta por el terminal; para retirar pide el identificador y confirma.
 * Solo con una respuesta afirmativa escribe la declaración (el `install` o el `remove` del índice,
 * más la aprobación durable si instala) y sella el cierre si el perfil declara. Un plan «después»
 * que no resuelve aborta con su motivo, sin preguntar y sin escribir. El perfil destino es el de
 * `--profile`; la pregunta no viaja en la selección.
 *
 * La aprobación cubre la instalación y la ejecución, no las operaciones del artefacto: cada
 * `fs.write`, `shell` o `web.mutate` que haga después pasa por su costura en la sesión (D150).
 */
import {
  ARTIFACT_ENTRY,
  artifactTreeHash,
  type CapabilityReport,
  collectArtifacts,
  type CreateComponentInput,
  installProfileArtifact,
  isProfileName,
  manifestFromCreateInput,
  manifestToCreateInput,
  type ProfileArtifactDescriptor,
  readArtifactTree,
  readCreateInput,
  readExtensionManifest,
  removeProfileArtifact,
  resolveInstallPlan,
  sealProfilePlan,
  unverifiedReport,
} from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts } from "../contracts.ts"
import { missingPortError, planError, usageError } from "../errors.ts"

const FLAGS: readonly FlagSpec[] = [
  {
    name: "install",
    kind: "string",
    description: "Manifiesto JSON del artefacto (forma de despliegue o forma corta)",
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--install requires a manifest path")
      }
    },
  },
  {
    name: "remove",
    kind: "string",
    description: "Identificador del artefacto que se retira del perfil",
    validate: (value) => {
      if (typeof value !== "string" || value.length === 0) {
        throw usageError("--remove requires an artifact id")
      }
    },
  },
  {
    name: "gc",
    kind: "boolean",
    description: "Recolecta los árboles que ninguna raíz del store referencia",
    default: false,
  },
]

export const profileComposition: Composition<LauncherPorts> = {
  name: "profile",
  description: "Instala o retira un artefacto en un perfil, con confirmación por terminal.",
  flags: FLAGS,
  components: () => [],
  ports: ["extensionStore"],
  mount: (_ctx, ports, options) => {
    if (ports.extensionStore === undefined) throw missingPortError("extensionStore", "profile")
    if (options.gc !== true && ports.terminal === undefined) {
      throw missingPortError("terminal", "profile")
    }
    return []
  },
  start: async (ctx, options, ports, selection, plan) => {
    const store = ports.extensionStore
    if (store === undefined) throw missingPortError("extensionStore", "profile")
    const terminal = ports.terminal
    if (options.gc === true) {
      if (options.install !== undefined || options.remove !== undefined) {
        throw usageError("--gc cannot be combined with --install or --remove")
      }
      const collected = await collectArtifacts({ store })
      ports.output(
        `Recolectados ${collected.removed.length} objeto(s); conservados ${collected.kept.length}.`,
      )
      for (const hash of collected.removed) ports.output(`  retirado ${hash}`)
      ports.output(
        "La recolección solo conoce los perfiles de este proceso: una sesión viva en otro proceso no es una raíz.",
      )
      return
    }
    if (terminal === undefined) throw missingPortError("terminal", "profile")
    if (selection.source.kind !== "profile") {
      throw usageError("profile mode requires --profile <name> to choose the target profile")
    }
    const name = selection.source.name
    if (!isProfileName(name)) throw usageError(`invalid profile name: "${name}"`)

    const install = options.install
    const remove = options.remove
    if ((install === undefined) === (remove === undefined)) {
      throw usageError("profile mode requires exactly one of --install, --remove or --gc")
    }

    const controller = new AbortController()
    const stop = ctx.effect(() => () => controller.abort())
    try {
      if (remove !== undefined) {
        if (typeof remove !== "string" || remove.length === 0) {
          throw usageError("--remove requires an artifact id")
        }
        const answer = await terminal.ask(
          `Remove "${remove}" from profile "${name}"? [y/N] `,
          controller.signal,
        )
        if (answer === undefined || !/^y(es)?$/i.test(answer.trim())) {
          ports.output("Removal cancelled.")
          return
        }
        const result = await removeProfileArtifact({ store, profile: name, id: remove })
        const sealed = plan === undefined
          ? undefined
          : await sealProfilePlan(store.forProfile(name), plan.available)
        ports.output(`Removed ${result.id} from profile "${name}".`)
        if (sealed !== undefined) ports.output(`Cierre aprobado: ${sealed.fingerprint}`)
        return
      }

      const path = install
      if (typeof path !== "string" || path.length === 0) {
        throw usageError("--install requires a manifest path")
      }
      const text = await ports.sessionFileSystem.readTextFile(path)
      if (text === undefined) throw usageError(`cannot read the manifest: ${path}`)
      let manifest: unknown
      try {
        manifest = JSON.parse(text)
      } catch {
        throw usageError(`the manifest is not valid JSON: ${path}`)
      }
      const { input, descriptor, capabilities, needs } = readManifest(manifest)
      const tree = readArtifactTree({
        files: [{ path: ARTIFACT_ENTRY, content: input.source }, ...(input.files ?? [])],
      })
      const hash = await artifactTreeHash(tree)

      // El plan «después» se resuelve antes de preguntar y de escribir: un manifiesto que deja el
      // perfil sin arranque se rechaza con su motivo, y la respuesta afirmativa no puede empeorar
      // el perfil. Un plan «antes» roto no bloquea: el nodo nuevo puede ser la reparación.
      const installPlan = plan === undefined ? undefined : await resolveInstallPlan({
        store,
        profile: name,
        manifest: manifestFromCreateInput(input),
        available: plan.available,
      })
      if (installPlan?.error !== undefined) {
        throw planError(
          `the installation plan does not resolve: ${installPlan.error}. Correct the manifest ` +
            "(for example its consumes) or install the provider it needs, then try again",
        )
      }

      if (needs !== undefined) ports.output(`Necesita: ${needs}`)
      const answer = await terminal.ask(
        `Install "${input.id}" (${hash}) in profile "${name}"? [y/N] `,
        controller.signal,
      )
      if (answer === undefined || !/^y(es)?$/i.test(answer.trim())) {
        ports.output("Installation cancelled.")
        return
      }
      const result = await installProfileArtifact({
        store,
        profile: name,
        input,
        ...(descriptor === undefined ? {} : { descriptor }),
        ...(capabilities === undefined ? {} : { capabilities }),
      })
      // Sin declaración el artefacto queda inerte y no hay plan que sellar; con declaración se
      // sella con la huella calculada antes de escribir (C2).
      const sealed = plan === undefined || !result.declared
        ? undefined
        : await sealProfilePlan(store.forProfile(name), plan.available, installPlan?.fingerprint)
      ports.output(`Installed ${result.id}@${result.hash} in profile "${name}".`)
      if (sealed !== undefined) ports.output(`Cierre aprobado: ${sealed.fingerprint}`)
    } finally {
      stop()
    }
  },
}

/**
 * Lee el manifiesto del canal humano en cualquiera de sus dos formas (M16.2; D333).
 *
 * La forma de despliegue (`format`, `scope`, `entry`, `provides`, `consumes`, …) es la misma que usa
 * el agente: una sola definición de lo que es un artefacto aceptable, y el camino humano y el de CI
 * pueden instalar lo que el agente produjo. La forma corta (`id`, `purpose`, `inject`, `provide`,
 * `source`) se conserva para los manifiestos escritos a mano.
 */
function readManifest(manifest: unknown): {
  readonly input: CreateComponentInput
  readonly descriptor?: ProfileArtifactDescriptor
  readonly capabilities?: CapabilityReport
  readonly needs?: string
} {
  const record = typeof manifest === "object" && manifest !== null && !Array.isArray(manifest)
    ? manifest as Record<string, unknown>
    : undefined
  if (record?.entry !== undefined) {
    const deployment = readExtensionManifest(record)
    return {
      input: manifestToCreateInput(deployment),
      ...(deployment.descriptor === undefined ? {} : { descriptor: deployment.descriptor }),
      // D333 (A-1): la aprobación guarda lo declarado o `unverified`, sin escaneo regex.
      capabilities: deployment.capabilities,
      ...(deployment.needs === undefined ? {} : { needs: deployment.needs }),
    }
  }
  const input = readCreateInput(manifest)
  const needs = typeof record?.needs === "string" && record.needs.trim().length > 0
    ? record.needs.trim()
    : undefined
  return {
    input,
    ...(record?.descriptor === undefined
      ? {}
      : { descriptor: record.descriptor as ProfileArtifactDescriptor }),
    capabilities: unverifiedReport(),
    ...(needs === undefined ? {} : { needs }),
  }
}
