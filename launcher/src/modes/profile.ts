/**
 * Modo `profile`: instala o retira un artefacto en un perfil, fuera de una sesión (M14.6–M14.9).
 *
 * No monta agente, sesión ni store de sesiones: para instalar lee un manifiesto (`id`, `purpose`,
 * `inject`, `provide`, `source`), muestra el `id@hash` y pregunta por el terminal; para retirar pide el
 * identificador y confirma. Solo con una respuesta afirmativa escribe la declaración (el `install`
 * o el `remove` del índice, más la aprobación durable si instala). El perfil destino es el de
 * `--profile`; la pregunta no viaja en la selección.
 *
 * La aprobación cubre la instalación y la ejecución, no las operaciones del artefacto: cada
 * `fs.write`, `shell` o `web.mutate` que haga después pasa por su costura en la sesión (D150).
 */
import {
  contentVersion,
  installProfileArtifact,
  isProfileName,
  type ProfileArtifactDescriptor,
  readCreateInput,
  removeProfileArtifact,
} from "@rorqual/harness"
import type { Composition, FlagSpec, LauncherPorts } from "../contracts.ts"
import { missingPortError, usageError } from "../errors.ts"

const FLAGS: readonly FlagSpec[] = [
  {
    name: "install",
    kind: "string",
    description: "Manifiesto JSON del artefacto (id, purpose, inject, provide, source)",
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
]

export const profileComposition: Composition<LauncherPorts> = {
  name: "profile",
  description: "Instala o retira un artefacto en un perfil, con confirmación por terminal.",
  flags: FLAGS,
  components: () => [],
  mount: (_ctx, ports) => {
    if (ports.extensionStore === undefined) throw missingPortError("extensionStore", "profile")
    if (ports.terminal === undefined) throw missingPortError("terminal", "profile")
    return []
  },
  start: async (ctx, options, ports, selection) => {
    const store = ports.extensionStore
    if (store === undefined) throw missingPortError("extensionStore", "profile")
    const terminal = ports.terminal
    if (terminal === undefined) throw missingPortError("terminal", "profile")
    if (selection.source.kind !== "profile") {
      throw usageError("profile mode requires --profile <name> to choose the target profile")
    }
    const name = selection.source.name
    if (!isProfileName(name)) throw usageError(`invalid profile name: "${name}"`)

    const install = options.install
    const remove = options.remove
    if ((install === undefined) === (remove === undefined)) {
      throw usageError("profile mode requires exactly one of --install or --remove")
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
        ports.output(`Removed ${result.id} from profile "${name}".`)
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
      const valid = readCreateInput(manifest)
      const version = await contentVersion(valid.source)
      const descriptor = (manifest as Record<string, unknown>).descriptor

      const answer = await terminal.ask(
        `Install "${valid.id}" (${version}) in profile "${name}"? [y/N] `,
        controller.signal,
      )
      if (answer === undefined || !/^y(es)?$/i.test(answer.trim())) {
        ports.output("Installation cancelled.")
        return
      }
      const result = await installProfileArtifact({
        store,
        profile: name,
        input: valid,
        ...(descriptor === undefined
          ? {}
          : { descriptor: descriptor as ProfileArtifactDescriptor }),
      })
      ports.output(`Installed ${result.id}@${result.version} in profile "${name}".`)
    } finally {
      stop()
    }
  },
}
