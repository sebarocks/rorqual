/**
 * Ciclo de arranque: interpretar, presentar, componer y entregar al driver.
 *
 * `launch` no llama a `exit`: devuelve el código de salida y el bin lo asigna. Los errores de uso
 * imprimen la ayuda, y los de composición nombran el host.
 */
import { isPresentation, parse, readModeRequest, readProfileRequest } from "./args.ts"
import { resolveModeRegistry } from "./mode-plugin.ts"
import { compose, resolveComposition, resolveLaunchPlan, resolveSelectionModel } from "./compose.ts"
import { readExtensionIndex, resolveContainment } from "@rorqual/harness"
import type { ExecutionMode } from "@rorqual/harness"
import { LauncherError } from "./errors.ts"
import { resolveLayout } from "./layout.ts"
import { runProviderConfig } from "./modes/config.ts"
import { PROVIDER_PREFLIGHT_MESSAGE } from "./provider-preflight.ts"
import {
  builtinComposition,
  loadProfile,
  seedFromProfile,
  type ValidatedProfile,
  validateProfile,
} from "./profile.ts"
import { seedShippedProfiles } from "./shipped.ts"
import {
  type ProfileLine,
  renderCatalogDiff,
  renderHelp,
  renderModeHelp,
  renderModes,
  renderProfiles,
  renderProviders,
  renderShow,
  renderShowJson,
} from "./render.ts"
import type { CredentialStatus, ProviderCatalogInfo } from "@rorqual/harness"
import type {
  Handle,
  LaunchConfig,
  LauncherPorts,
  LaunchLayout,
  ModeRegistry,
  Parsed,
  RootOptions,
  RootOptionsSource,
  Selection,
} from "./contracts.ts"

/** Interpreta, monta y ejecuta el driver; devuelve el código de salida (0, 1 o 2). */
export async function launch<P extends LauncherPorts>(
  config: LaunchConfig<P>,
): Promise<number> {
  const output = config.ports.output
  // Un modo puede reclamar `output` como canal exclusivo de protocolo (`acp`): lo que informa de un
  // problema va por `diagnostics`, y las presentaciones que el usuario pidió siguen por `output`.
  const report = config.ports.diagnostics ??
    (readModeRequest(config.argv) === "acp" ? () => {} : output)
  // El home se siembra antes de leer ningún perfil, así que `--profile dev` y `--profile creator`
  // funcionan en un home recién creado. La siembra es idempotente y no pisa declaraciones; las
  // presentaciones que no describen el home —ayuda, versión, lista de modos y `migrate-home`— no
  // escriben nada ni emiten el aviso de home heredado.
  const usesHome = !skipsHome(config.argv)
  if (usesHome) {
    if (config.ports.legacyHomeNotice !== undefined) {
      report(`${config.host}: ${config.ports.legacyHomeNotice}`)
    }
    await seedHomeProfiles(config)
  }
  let parsed: Parsed
  let loaded: ValidatedProfile | undefined
  let registry = config.registry
  let thirdParty: readonly string[] = []
  try {
    // El perfil se lee si la línea de comandos lo pide y no es una presentación, o si la
    // presentación necesita el registro de modos (`--list-modes` y `--help <modo>`): un modo de
    // terceros aporta sus flags y su ayuda.
    //
    // Sin `--profile`, un modo puede declarar un perfil implícito (`web`, `repl` y `acp` aplican
    // `dev`). Se carga antes del parse porque su declaración aporta la composición, el modo y las
    // capacidades; un `--profile` explícito siempre gana.
    const request = readProfileRequest(config.argv)
    const implicitProfile = request === undefined && !isPresentation(config.argv)
      ? defaultProfileFor(config.argv, config.registry)
      : undefined
    if (
      request !== undefined &&
      (!isPresentation(config.argv) || presentationUsesModes(config.argv))
    ) {
      loaded = await loadProfile(request.name, config.profiles, config.host)
    } else if (implicitProfile !== undefined) {
      try {
        loaded = await loadProfile(implicitProfile, config.profiles, config.host)
      } catch (error) {
        // El perfil implícito es una comodidad del despliegue, no una exigencia de la línea: si el
        // home no lo tiene, el modo sigue con `minimal`. El aviso va solo al puerto de diagnóstico
        // (nunca a `output`, que en `--show --json` y en `acp` es protocolo).
        config.ports.diagnostics?.(
          `${config.host}: default profile "${implicitProfile}" is unavailable: ${
            describe(error)
          }; using the minimal composition`,
        )
      }
    }
    if (loaded !== undefined) {
      let index: string | undefined
      try {
        index = await config.ports.extensionStore?.forProfile(loaded.name).readIndex()
      } catch {
        index = undefined
      }
      const entries = index === undefined ? [] : readExtensionIndex(index).entries
      const resolved = await resolveModeRegistry({
        registry: config.registry,
        plugins: loaded.profile.plugins,
        index: entries,
        ...(config.ports.extensionStore === undefined
          ? {}
          : { store: config.ports.extensionStore }),
        ...(config.ports.importer === undefined ? {} : { importer: config.ports.importer }),
      })
      registry = resolved.registry
      thirdParty = resolved.active
    }
    const seed = loaded === undefined ? undefined : seedFromProfile(loaded)
    parsed = parse(request?.argv ?? config.argv, registry, seed)
  } catch (error) {
    const failure = asLauncherError(error)
    if (!failure) throw error
    report(`${config.host}: ${failure.message}`)
    if (failure.code === "usage" || failure.code === "unknown_mode") {
      report(renderHelp(registry))
    }
    return failure.exitCode
  }

  if (
    (parsed.kind === "selection" || parsed.kind === "show") &&
    parsed.notices !== undefined
  ) {
    for (const notice of parsed.notices) report(`${config.host}: ${notice}`)
  }

  if (parsed.kind === "help") {
    const composition = parsed.mode === undefined ? undefined : registry.get(parsed.mode)
    output(composition === undefined ? renderHelp(registry) : renderModeHelp(composition))
    return 0
  }
  if (parsed.kind === "version") {
    output(`${config.host} ${config.version}`)
    return 0
  }
  if (parsed.kind === "list-modes") {
    output(renderModes(registry))
    return 0
  }
  if (parsed.kind === "list-profiles") {
    try {
      output(await renderProfileList(config))
      return 0
    } catch (error) {
      const failure = asLauncherError(error)
      if (!failure) throw error
      report(`${config.host}: ${failure.message}`)
      return failure.exitCode
    }
  }
  if (parsed.kind === "migrate-home") {
    if (config.ports.migrateHome === undefined) {
      report(`${config.host}: migrate-home is not available on this host`)
      return 1
    }
    try {
      const result = await config.ports.migrateHome({ dryRun: parsed.dryRun })
      if (result.items.length === 0) {
        output(`No hay entradas conocidas que migrar en ${result.source}.`)
      } else {
        output(
          result.dryRun
            ? `Plan de migración desde ${result.source} (--dry-run):`
            : `Migración completada desde ${result.source}:`,
        )
        for (const item of result.items) {
          output(`  ${item.from} -> ${item.to} (${item.bucket})`)
        }
      }
      if (result.skipped.length > 0) {
        output(`Omitidas (sin cambios en origen): ${result.skipped.join(", ")}`)
      }
      if (!result.dryRun && result.items.length > 0) {
        output(
          `El directorio anterior (${result.source}) se conservó como respaldo; ` +
            "puedes borrarlo cuando verifiques que todo funciona.",
        )
      }
      return 0
    } catch (error) {
      const failure = asLauncherError(error)
      report(`${config.host}: ${failure === undefined ? describe(error) : failure.message}`)
      return failure?.exitCode ?? 1
    }
  }

  if (parsed.kind === "providers") {
    // `providers` es un comando antes del modo (D279): describe o refresca el catálogo y no monta
    // ningún árbol. La superficie no escribe: `list` solo lee y `connect` delega en `models`.
    const layoutSelection: Selection = {
      v: 2,
      mode: "providers",
      root: {},
      options: {},
      source: { kind: "argv" },
      composition: "minimal",
    }
    try {
      const layout = resolveLayout(layoutSelection, config.ports)
      const root = await resolveRoot(config.root, layout)
      if (parsed.command === "list") {
        const providers = root.models.providers()
        output(renderProviders(providers, await credentialStatuses(root, providers)))
        if (root.providerAdmin !== undefined) {
          const view = await root.providerAdmin.list()
          for (const route of view.routes) {
            output(
              `${route.id}: ${route.readiness.state}${
                route.connect?.error ? ` (${route.connect.error})` : ""
              }`,
            )
          }
        }
        return 0
      }
      if (parsed.id === undefined) {
        report(`${config.host}: providers ${parsed.command} requires a route id`)
        return 2
      }
      if (parsed.command === "login" || parsed.command === "logout") {
        return await manageCredential(config, root, parsed.command, parsed.id, output, report)
      }
      if (root.providerAdmin !== undefined) {
        const route = await root.providerAdmin.connect(parsed.id)
        output(
          `${route.id}: ${route.readiness.state}${
            route.connect?.error ? ` (${route.connect.error})` : ""
          }`,
        )
        return route.readiness.state === "ready" ? 0 : 1
      }
      if (root.models.connect === undefined) {
        report(
          `${config.host}: route "${parsed.id}" does not support connect in this deployment`,
        )
        return 1
      }
      output(renderCatalogDiff(await root.models.connect(parsed.id)))
      return 0
    } catch (error) {
      // Un `connect` caído (red, esquema, plugin) se informa como fallo del comando, no como traza.
      const failure = asLauncherError(error)
      report(`${config.host}: ${failure === undefined ? describe(error) : failure.message}`)
      return failure?.exitCode ?? 1
    }
  }

  if (parsed.kind === "show") {
    const composition = registry.get(parsed.selection.mode)
    if (composition === undefined) {
      report(`${config.host}: unknown mode "${parsed.selection.mode}"`)
      return 2
    }
    let layout: LaunchLayout
    let root: RootOptions
    let selection: Selection
    let resolved: Awaited<ReturnType<typeof resolveComposition>>
    let plan: Awaited<ReturnType<typeof resolveLaunchPlan>>
    try {
      layout = resolveLayout(parsed.selection, config.ports)
      root = await resolveRoot(config.root, layout)
      // La elección de modelo se completa antes de describir: `--show` publica el par entero, no
      // un `--model` a la espera del proveedor por defecto.
      selection = resolveSelectionModel(parsed.selection, root.models)
      // `--show` valida la composición, las capacidades y el cierre sin montar nada: el registro y
      // los validadores se ejercitan, pero no se crea una sesión ni se toca el transporte.
      //
      // Un modo que el host no puede aplicar no impide describir la composición: el store no se
      // monta con ese modo, así que la validación —que solo mira claves— se hace con `full`. El
      // reporte de contención ya dice que el modo no está disponible y por qué; fallar aquí
      // escondería justo lo que `--show` viene a contar.
      const mode = parsed.selection.root.executionMode ?? "full"
      const showSelection = resolveContainment(mode, root.containment) === undefined
        ? {
          ...selection,
          root: {
            ...selection.root,
            executionMode: "full" as const,
            maxExecutionMode: "full" as const,
          },
        }
        : selection
      resolved = await resolveComposition(root, showSelection, config.ports, layout)
      plan = loaded === undefined ? undefined : await resolveLaunchPlan({
        profile: loaded,
        selection,
        ports: config.ports,
        root,
        layout,
        resolved,
        composition,
      })
    } catch (error) {
      const failure = asLauncherError(error)
      if (!failure) throw error
      report(`${config.host}: ${failure.message}`)
      return failure.exitCode
    }
    const render = parsed.json ? renderShowJson : renderShow
    output(
      render(
        composition,
        selection,
        parsed.secrets,
        layout,
        resolved.options,
        resolved.closure,
        root,
        plan,
        await selectedCredential(root, selection),
      ),
    )
    return 0
  }

  if (thirdParty.includes(parsed.selection.mode)) {
    report(
      `${config.host}: the mode "${parsed.selection.mode}" is third-party and runs ` +
        "in-process with the process's privileges; there is no sandbox.",
    )
  }
  let handle: Handle
  let deferredPreflight = false
  try {
    const layout = resolveLayout(parsed.selection, config.ports)
    const root = await resolveRoot(config.root, layout)
    const mode = parsed.selection.mode
    if (mode === "config") {
      if (root.providerAdmin === undefined) {
        report(`${config.host}: provider administration is unavailable`)
        return 1
      }
      await runProviderConfig(root.providerAdmin, config.ports)
      return 0
    }
    const needsPreflight = ["ask", "repl", "serve", "acp"].includes(mode)
    const failure = needsPreflight && root.providerAdmin !== undefined &&
      !await usableSelection(root, parsed.selection)
    if (failure && mode !== "acp") {
      report(`${config.host}: ${PROVIDER_PREFLIGHT_MESSAGE}`)
      return 1
    }
    deferredPreflight = failure && mode === "acp"
    // El modo pedido se comprueba con el veredicto del host **antes** de componer: el store también
    // falla cerrado, pero aquí el mensaje puede decir qué instalar y cómo arrancar sin contención.
    assertContainmentAvailable(root, parsed.selection.root.executionMode ?? "full")
    // ACP debe poder abrir el protocolo incluso si la selección parcial no se puede resolver.
    const { llm: _ignoredModel, ...rootWithoutModel } = parsed.selection.root
    const compositionSelection = deferredPreflight
      ? { ...parsed.selection, root: rootWithoutModel }
      : parsed.selection
    handle = await compose(
      registry,
      compositionSelection,
      config.ports,
      root,
      parsed.secrets,
      loaded,
      deferredPreflight ? PROVIDER_PREFLIGHT_MESSAGE : undefined,
    )
    // El modo automático de aprobación no es una preferencia silenciosa: se anuncia al arrancar para
    // que quien abre la sesión sepa que no va a ver tarjetas de confirmación. Se lee lo montado y no
    // la selección, porque la composición puede poner el default (`a2ui`).
    if (handle.capabilities?.approval?.auto === true) {
      report(
        `${config.host}: aprobaciones automáticas: las sesiones nuevas autorizan sin preguntar y ` +
          "cada operación queda auditada en el registro de la sesión",
      )
    }
  } catch (error) {
    // Un fallo de composición se informa igual que uno del driver: `LaunchError` decide el código
    // y cualquier otro error —una capacidad que no puede aplicarse, un puerto que revienta— sale
    // como código 1 con su mensaje, no como una traza del host.
    const failure = asLauncherError(error)
    report(`${config.host}: ${failure === undefined ? describe(error) : failure.message}`)
    return failure?.exitCode ?? 1
  }

  const signal = config.signal ?? new AbortController().signal
  try {
    await config.driver(handle, signal)
    await handle.stop()
    return 0
  } catch (error) {
    // ACP ya emitió el diagnóstico junto a la respuesta JSON-RPC; stdout es protocolo.
    if (!deferredPreflight) {
      if (parsed.selection.mode === "acp") {
        config.ports.diagnostics?.(`${config.host}: ${describe(error)}`)
      } else report(`${config.host}: ${describe(error)}`)
    }
    await handle.stop().catch(() => undefined)
    return 1
  }
}

/**
 * ¿La línea de comandos evita el home?
 *
 * `--help`, `--version` y `--list-modes` no describen el home ni arrancan nada, así que no lo
 * siembran: son consultas puras. `--list-profiles` sí lo describe y por eso lo siembra.
 */
/** ¿La presentación necesita el registro de modos del perfil? */
function presentationUsesModes(argv: readonly string[]): boolean {
  if (argv.includes("--list-modes")) return true
  const help = argv.indexOf("--help")
  if (help === -1) return false
  const next = argv[help + 1]
  return next !== undefined && !next.startsWith("-")
}

function skipsHome(argv: readonly string[]): boolean {
  return argv.some((token) =>
    token === "--help" || token === "--version" || token === "--list-modes" ||
    token === "migrate-home"
  )
}

/**
 * Siembra el home con los perfiles de fábrica.
 *
 * Un home que no admite escritura no impide arrancar: sin perfiles de fábrica se sigue con
 * `minimal` —el default de la selección—, así que el fallo no cambia el código de salida.
 * Un `TypeError` sí sube: es un defecto de la declaración sembrada (por ejemplo, un nombre
 * inválido), no una condición del entorno.
 */
async function seedHomeProfiles<P extends LauncherPorts>(
  config: LaunchConfig<P>,
): Promise<void> {
  const home = config.ports.homeRoots ?? config.ports.home
  if (home === undefined) return
  try {
    await seedShippedProfiles({
      fileSystem: config.ports.sessionFileSystem,
      home,
      pathStyle: config.ports.pathStyle,
    })
  } catch (error) {
    if (error instanceof TypeError) throw error
    // Silencio deliberado: la siembra es una comodidad del home, no parte del contrato de arranque.
  }
}

/**
 * Lista los perfiles del home leyendo cada declaración.
 *
 * Un perfil ilegible se lista con su motivo: omitirlo dejaría un hueco que el operador no puede
 * explicar. No se comprueba la plataforma de cada uno; eso es del arranque con `--profile`.
 */
async function renderProfileList<P extends LauncherPorts>(
  config: LaunchConfig<P>,
): Promise<string> {
  const reader = config.profiles
  if (reader === undefined) {
    throw new LauncherError(
      "unavailable",
      `${config.host} does not provide a profile reader; --list-profiles is not available`,
    )
  }
  const names = await reader.list()
  const lines: ProfileLine[] = []
  for (const name of names) {
    const text = await reader.read(name)
    if (text === undefined) {
      lines.push({ name, error: "unreadable" })
      continue
    }
    try {
      const { profile } = await validateProfile(text, name)
      lines.push({
        name,
        composition: builtinComposition(profile.plugins, name),
        ...(profile.platform === undefined ? {} : { platform: profile.platform }),
      })
    } catch (error) {
      lines.push({ name, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return renderProfiles(lines)
}

/**
 * Resuelve los datos de despliegue.
 *
 * Una fuente puede ser asíncrona (Fase 16): el probe de contención es I/O y se espera solo cuando
 * el arranque necesita el árbol. `--show` y el montaje consumen así el mismo veredicto.
 */
async function resolveRoot(
  source: RootOptionsSource,
  layout: LaunchLayout,
): Promise<RootOptions> {
  const root = typeof source === "function" ? await source(layout) : source
  // Carga las rutas y snapshots antes de consultar el default o montar cualquier modo.
  await root.providerAdmin?.list()
  return root
}

/** Las flags mandan sobre el default, pero nunca evitan verificar readiness y catálogo. */
async function usableSelection(root: RootOptions, selection: Selection): Promise<boolean> {
  const admin = root.providerAdmin
  if (admin === undefined) return true
  let resolved: Selection
  try {
    resolved = resolveSelectionModel(selection, root.models)
  } catch {
    return false
  }
  const ref = resolved.root.llm ?? root.models.default
  if (ref?.provider === undefined || ref.model === undefined) return false
  const view = await admin.list()
  const route = view.routes.find((entry) => entry.id === ref.provider)
  return route?.readiness.state === "ready" &&
    route.models.some((model) => model.ref.model === ref.model)
}

/**
 * Falla cerrado si el modo pedido no tiene backend, con la acción a mano.
 *
 * El store también rechaza el alta, pero su mensaje no sabe de plataformas ni de flags: aquí el
 * motivo del probe viaja tal cual y la salida sin contención se nombra explícitamente (D234, D237).
 */
function assertContainmentAvailable(root: RootOptions, mode: ExecutionMode): void {
  if (resolveContainment(mode, root.containment) !== undefined) return
  const reason = root.containmentVerdict?.reason ?? "this host provides no sandbox backend"
  throw new LauncherError(
    "unavailable",
    `execution mode "${mode}" is not available: ${reason}. ` +
      "Start with --execution-mode full to run without containment.",
  )
}

/**
 * Estado de las credenciales de cada ruta, para `providers list`.
 *
 * Solo se consulta cuando el host aporta el servicio: un despliegue sin almacén no inventa un
 * estado. La fuente nunca incluye el valor.
 */
async function credentialStatuses(
  root: RootOptions,
  providers: readonly ProviderCatalogInfo[],
): Promise<Readonly<Record<string, CredentialStatus>> | undefined> {
  const credentials = root.credentials
  if (credentials === undefined) return undefined
  const statuses: Record<string, CredentialStatus> = {}
  for (const provider of providers) {
    if (provider.credential === undefined) continue
    statuses[provider.route] = await credentials.status(provider.credential)
  }
  return statuses
}

/** Estado de la credencial del modelo que `--show` publica; ausente si la ruta no declara una. */
async function selectedCredential(
  root: RootOptions,
  selection: Selection,
): Promise<CredentialStatus | undefined> {
  const credentials = root.credentials
  if (credentials === undefined) return undefined
  const chosen = selection.root.llm
  const ref = chosen?.provider !== undefined && chosen.model !== undefined
    ? { provider: chosen.provider, model: chosen.model }
    : root.models.default
  if (ref === undefined) return undefined
  const provider = root.models.providers().find((candidate) => candidate.route === ref.provider)
  if (provider?.credential === undefined) return undefined
  return await credentials.status(provider.credential)
}

/**
 * `providers login`/`logout`: escribe o borra la entrada del almacén, nunca el workspace.
 *
 * `login` lee el secreto sin eco —es un puerto del host— y no lo imprime. La ruta debe declarar un
 * nombre de almacén; sin él, guardar no tendría dónde leerse y el comando falla cerrado.
 */
async function manageCredential<P extends LauncherPorts>(
  config: LaunchConfig<P>,
  root: RootOptions,
  command: "login" | "logout",
  id: string,
  output: (line: string) => void,
  report: (line: string) => void,
): Promise<number> {
  const provider = root.models.providers().find((candidate) => candidate.route === id)
  if (provider === undefined) {
    report(`${config.host}: unknown provider "${id}"`)
    return 1
  }
  const store = provider.credential?.store
  if (store === undefined) {
    report(`${config.host}: route "${id}" does not accept a stored credential; set its environment`)
    return 1
  }
  if (root.credentials === undefined) {
    report(`${config.host}: this deployment has no credential store`)
    return 1
  }
  if (command === "logout") {
    if (root.providerAdmin !== undefined) await root.providerAdmin.logout(id)
    else await root.credentials.remove(store)
    output(`credencial borrada para "${id}" (almacén "${store}")`)
    return 0
  }
  const readSecret = config.ports.readSecret
  if (readSecret === undefined) {
    report(`${config.host}: providers login needs a host that can read a secret without echo`)
    return 1
  }
  const secret = await readSecret(`Credential for "${id}": `)
  if (secret === undefined || secret.trim().length === 0) {
    report(`${config.host}: no credential was provided; nothing was stored`)
    return 1
  }
  if (root.providerAdmin !== undefined) await root.providerAdmin.login(id, secret)
  else await root.credentials.save(store, secret)
  output(`credencial guardada para "${id}" (almacén "${store}")`)
  return 0
}

function asLauncherError(error: unknown): LauncherError | undefined {
  return error instanceof LauncherError ? error : undefined
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Perfil implícito del modo seleccionado, si la línea trae uno.
 *
 * Solo mira el registro base: un modo de terceros que llega con el perfil no puede ser el que
 * decide qué perfil cargar (sería circular). Un modo sin `defaultProfile` conserva `minimal`.
 */
function defaultProfileFor<P extends LauncherPorts>(
  argv: readonly string[],
  registry: ModeRegistry<P>,
): string | undefined {
  const mode = readModeRequest(argv)
  return mode === undefined ? undefined : registry.get(mode)?.defaultProfile
}
