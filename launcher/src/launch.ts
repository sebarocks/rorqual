/**
 * Ciclo de arranque: interpretar, presentar, componer y entregar al driver.
 *
 * `launch` no llama a `exit`: devuelve el código de salida y el bin lo asigna. Los errores de uso
 * imprimen la ayuda, y los de composición nombran el host.
 */
import { parse } from "./args.ts"
import { compose } from "./compose.ts"
import { LauncherError } from "./errors.ts"
import { renderHelp, renderModeHelp, renderModes, renderShow } from "./render.ts"
import type { Handle, LaunchConfig, LauncherPorts, Parsed } from "./contracts.ts"

/** Interpreta, monta y ejecuta el driver; devuelve el código de salida (0, 1 o 2). */
export async function launch<P extends LauncherPorts>(
  config: LaunchConfig<P>,
): Promise<number> {
  const output = config.ports.output
  let parsed: Parsed
  try {
    parsed = parse(config.argv, config.registry)
  } catch (error) {
    const failure = asLauncherError(error)
    if (!failure) throw error
    output(`${config.host}: ${failure.message}`)
    if (failure.code === "usage" || failure.code === "unknown_mode") {
      output(renderHelp(config.registry))
    }
    return failure.exitCode
  }

  if (parsed.kind === "help") {
    const composition = parsed.mode === undefined ? undefined : config.registry.get(parsed.mode)
    output(composition === undefined ? renderHelp(config.registry) : renderModeHelp(composition))
    return 0
  }
  if (parsed.kind === "version") {
    output(`${config.host} ${config.version}`)
    return 0
  }
  if (parsed.kind === "list-modes") {
    output(renderModes(config.registry))
    return 0
  }
  if (parsed.kind === "show") {
    const composition = config.registry.get(parsed.selection.mode)
    if (composition === undefined) {
      output(`${config.host}: unknown mode "${parsed.selection.mode}"`)
      return 2
    }
    output(renderShow(composition, parsed.selection, parsed.secrets))
    return 0
  }

  let handle: Handle
  try {
    handle = await compose(
      config.registry,
      parsed.selection,
      config.ports,
      config.root,
      parsed.secrets,
    )
  } catch (error) {
    const failure = asLauncherError(error)
    if (!failure) throw error
    output(`${config.host}: ${failure.message}`)
    return failure.exitCode
  }

  const signal = config.signal ?? new AbortController().signal
  try {
    await config.driver(handle, signal)
    await handle.stop()
    return 0
  } catch (error) {
    output(`${config.host}: ${describe(error)}`)
    await handle.stop().catch(() => undefined)
    return 1
  }
}

function asLauncherError(error: unknown): LauncherError | undefined {
  return error instanceof LauncherError ? error : undefined
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
