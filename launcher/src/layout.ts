/**
 * Resolución de las raíces de un arranque (M13.1).
 *
 * Es una función pura de la selección y los puertos: no toca disco, no lee entorno y no decide
 * política. `--sessions` gana; si falta, `--local` cuelga de `<workspace>/.rorqual` (D119) y el
 * resto del home que el arnés ya resolvió (D117). El perfil sale siempre del home: el modo local no
 * lo mueve.
 *
 * Sin raíz de sesiones no hay arranque: un host sin home y sin `--sessions` ni `--local` falla
 * cerrado nombrando `RORQUAL_HOME`, en vez de caer en el workspace del repositorio.
 */
import { homeLayout, localLayout } from "@rorqual/harness"
import type { LauncherPorts, LaunchLayout, Selection } from "./contracts.ts"
import { LauncherError, missingPortError } from "./errors.ts"

/** Compone las raíces del arranque a partir de la selección y de los puertos del host (D319). */
export function resolveLayout(selection: Selection, ports: LauncherPorts): LaunchLayout {
  const style = ports.pathStyle
  if (style !== "posix" && style !== "win32") {
    throw new LauncherError(
      "unavailable",
      `the host declared an unknown path style: ${String(style)}`,
    )
  }
  if (typeof ports.workspace !== "string" || ports.workspace.length === 0) {
    throw missingPortError("workspace", selection.mode)
  }
  if (ports.home !== undefined && (typeof ports.home !== "string" || ports.home.length === 0)) {
    throw new LauncherError("unavailable", 'the host declared an empty "home" port')
  }

  const local = selection.root.local === true
  const localRoots = local ? localLayout(ports.workspace, style) : undefined
  const homeSource = ports.homeRoots ?? ports.home
  const homeRoots = homeSource === undefined ? undefined : homeLayout(homeSource, style)
  const sessions = selection.root.sessions ?? localRoots?.sessions ?? homeRoots?.sessions
  if (sessions === undefined) {
    throw new LauncherError(
      "unavailable",
      "no sessions directory: set RORQUAL_HOME, pass --sessions <dir> or use --local",
    )
  }

  return {
    home: homeRoots?.root ?? ports.home,
    ...(homeRoots === undefined ? {} : {
      config: homeRoots.config,
      data: homeRoots.data,
      cache: homeRoots.cache,
      state: homeRoots.state,
    }),
    local,
    verbose: selection.root.verbose === true,
    workspace: ports.workspace,
    sessions,
    extensions: localRoots?.extensions ?? homeRoots?.extensions,
    rules: localRoots?.rules ?? homeRoots?.rules,
    profiles: homeRoots?.profiles,
  }
}
