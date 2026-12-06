/** Presentación de la ayuda, las listas y la selección validada. */
import { resolveContainment } from "@rorqual/harness"
import type { CapabilityOptions } from "@rorqual/harness"
import type {
  CatalogDiff,
  Closure,
  ClosureNode,
  ContainmentEnforcement,
  CredentialStatus,
  ExecutionMode,
  ModelRef,
  ProviderCatalogInfo,
} from "@rorqual/harness"
import type {
  FlagSpec,
  LaunchLayout,
  LaunchPlan,
  RootOptions,
  Secrets,
  Selection,
} from "./contracts.ts"
import { flagKey, modeNames, ROOT_FLAGS } from "./args.ts"

/** Lo que la presentación necesita de un modo: no monta ni conoce sus puertos. */
type Described = {
  readonly name: string
  readonly description: string
}

type Showable = Described & {
  readonly flags: readonly FlagSpec[]
  readonly ports?: readonly string[]
  readonly components: (options: Readonly<Record<string, unknown>>) => readonly string[]
}

function signature(spec: FlagSpec): string {
  return spec.kind === "boolean" ? `--${spec.name}` : `--${spec.name} <valor>`
}

function formatValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(String).join(",")
  return String(value)
}

function flagLines(specs: readonly FlagSpec[], indent: string): string[] {
  const width = Math.max(...specs.map((spec) => signature(spec).length))
  return specs.map((spec) => {
    const fallback = spec.secret || spec.default === undefined
      ? ""
      : ` (por defecto: ${formatValue(spec.default)})`
    return `${indent}${signature(spec).padEnd(width)}  ${spec.description}${fallback}`
  })
}

/** Ayuda general: modos disponibles y flags del lanzador. */
export function renderHelp(registry: ReadonlyMap<string, Described>): string {
  const names = modeNames(registry)
  const width = Math.max(...names.map((name) => name.length))
  const lines = ["rorqual <modo> [opciones]", "", "Modos:"]
  for (const name of names) {
    lines.push(`  ${name.padEnd(width)}  ${registry.get(name)?.description ?? ""}`)
  }
  lines.push("", "Opciones del lanzador:", ...flagLines(ROOT_FLAGS, "  "))
  lines.push(
    "",
    "Comandos:",
    "  providers list              Catálogo por ruta con su snapshot y procedencia",
    "  providers connect <ruta>    Baja el listado vivo y muestra el diff",
    "  providers login <ruta>      Guarda la credencial en el almacén del home",
    "  providers logout <ruta>     Borra la credencial guardada de esa ruta",
  )
  lines.push("", 'Usa "rorqual <modo> --help" para los flags del modo.')
  return lines.join("\n")
}

/** Ayuda de un modo: sus flags más los del lanzador, y sus componentes. */
export function renderModeHelp(composition: Showable): string {
  const components = composition.components({})
  const lines = [
    `rorqual ${composition.name} [opciones]`,
    "",
    composition.description,
    "",
    "Opciones:",
    ...flagLines([...ROOT_FLAGS, ...composition.flags], "  "),
    "",
    `Componentes: ${components.length === 0 ? "ninguno" : components.join(", ")}`,
    ...(composition.ports === undefined || composition.ports.length === 0
      ? []
      : [`Puertos: ${composition.ports.join(", ")}`]),
  ]
  return lines.join("\n")
}

/**
 * Lista de modos con su descripción.
 *
 * `hints` son los modos que el host sabe que faltan —los addons web que no están instalados— y la
 * instrucción para instalarlos. Se listan junto a los instalados, en orden alfabético, para que
 * `--list-modes` explique la ausencia sin prometer que el paquete funcione. `--help` no las usa:
 * enumera solo lo que existe.
 */
export function renderModes(
  registry: ReadonlyMap<string, Described>,
  hints: Readonly<Record<string, string>> = {},
): string {
  const installed = modeNames(registry)
  const missing = Object.keys(hints).filter((name) => !registry.has(name)).sort()
  const names = [...installed, ...missing].sort()
  if (names.length === 0) return ""
  const width = Math.max(...names.map((name) => name.length))
  return names
    .map((name) => {
      const composition = registry.get(name)
      if (composition !== undefined) return `${name.padEnd(width)}  ${composition.description}`
      return `${name.padEnd(width)}  (no instalado: ${hints[name]})`
    })
    .join("\n")
}

/** Lo que imprime `--show`: la selección validada y el cierre, sin montar nada. */
interface ShowData {
  readonly mode: string
  readonly origin: string
  readonly composition: string
  readonly root: Readonly<Record<string, unknown>>
  readonly options: Readonly<Record<string, string>>
  readonly secrets: Readonly<Record<string, string>>
  readonly capabilities: readonly string[]
  readonly layout: Readonly<Record<string, string | null>>
  readonly components: readonly string[]
  readonly ports: readonly string[]
  readonly closure: Closure
  readonly containment: ContainmentView
  readonly model: ModelView
  readonly credential?: CredentialStatus
  readonly plan?: LaunchPlan
}

/** Lo que `--show` publica del modelo elegido: la ref, su origen y la procedencia del catálogo. */
interface ModelView {
  readonly ref?: ModelRef
  readonly source: "argv" | "default" | "none"
  readonly dialect?: string
  readonly catalogId?: string
  readonly contextWindow?: number
  readonly hash?: string
  readonly providerSource?: ProviderCatalogInfo["source"]
  readonly provenance?: Readonly<Record<string, string>>
  /** Avisos del plugin al resolver el string exacto (M3): variantes deprecadas, presets. */
  readonly warnings?: readonly string[]
  readonly error?: string
}

/** Lo que `--show` publica de la contención del modo seleccionado. */
interface ContainmentView {
  readonly mode: ExecutionMode
  readonly available: boolean
  readonly enforcement?: ContainmentEnforcement
  readonly backend?: string
  readonly reason?: string
}

/**
 * Reúne lo que `--show` presenta.
 *
 * Los secretos se redactan: `--show` se puede registrar o pegar en un informe. No se imprime el
 * árbol de sesión —lo decide la composición— sino sus nodos, que son el cierre.
 */
function showData(
  composition: Showable,
  selection: Selection,
  secrets: Secrets,
  layout: LaunchLayout,
  capabilities: CapabilityOptions,
  closure: Closure,
  root: RootOptions,
  plan?: LaunchPlan,
  credential?: CredentialStatus,
): ShowData {
  const flags = [...ROOT_FLAGS, ...composition.flags]
    .filter((spec) => !ROOT_FLAGS.includes(spec))
    .sort((left, right) => left.name.localeCompare(right.name))
  const options: Record<string, string> = {}
  const redacted: Record<string, string> = {}
  for (const spec of flags) {
    const key = flagKey(spec.name)
    if (spec.secret) {
      redacted[spec.name] = secrets[key] === undefined ? "<sin definir>" : "<redactado>"
      continue
    }
    const value = selection.options[key]
    options[spec.name] = value === undefined ? "<sin definir>" : formatValue(value)
  }
  return {
    mode: selection.mode,
    origin: selection.source.kind === "argv"
      ? "argv"
      : `perfil ${selection.source.name}@${selection.source.digest}`,
    composition: selection.composition,
    root: {
      executionMode: selection.root.executionMode,
      local: selection.root.local === true,
    },
    options,
    secrets: redacted,
    capabilities: Object.keys(capabilities).sort(),
    layout: {
      home: layout.home ?? null,
      sessions: layout.sessions,
      extensions: layout.extensions ?? null,
    },
    components: composition.components(selection.options),
    ports: [...(composition.ports ?? [])],
    closure,
    containment: containmentOf(root, selection.root.executionMode ?? "full"),
    model: modelOf(selection, root),
    ...(credential === undefined ? {} : { credential }),
    ...(plan === undefined ? {} : { plan }),
  }
}

/**
 * Resuelve el modelo elegido para `--show`.
 *
 * A diferencia del montaje, un fallo de resolución no tumba la presentación: `--show` existe para
 * contar qué pasa, así que publica el error en la línea del modelo. La procedencia sale del catálogo
 * y el hash del snapshot vigente de la ruta.
 */
function modelOf(selection: Selection, root: RootOptions): ModelView {
  const chosen = selection.root.llm
  const ref = chosen === undefined || chosen.provider === undefined || chosen.model === undefined
    ? root.models.default
    : { provider: chosen.provider, model: chosen.model }
  const source = chosen === undefined ? "default" : "argv"
  const dialect = chosen?.dialect
  if (ref === undefined) return { source: "none", ...(dialect === undefined ? {} : { dialect }) }
  try {
    const { info } = root.models.resolve(
      ref,
      dialect === undefined ? {} : { dialect },
    )
    const route = root.models.providers().find((provider) => provider.route === ref.provider)
    return {
      ref,
      source,
      ...(dialect === undefined ? {} : { dialect }),
      ...(info.catalogId === undefined ? {} : { catalogId: info.catalogId }),
      ...(info.contextWindow === undefined ? {} : { contextWindow: info.contextWindow }),
      ...(route?.hash === undefined ? {} : { hash: route.hash }),
      ...(route === undefined ? {} : { providerSource: route.source }),
      ...(info.provenance === undefined ? {} : { provenance: info.provenance }),
      ...(info.warnings === undefined ? {} : { warnings: info.warnings }),
    }
  } catch (error) {
    return {
      ref,
      source,
      ...(dialect === undefined ? {} : { dialect }),
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/** Una línea con la procedencia por campo: `contextWindow=openrouter, maxOutput=models.dev`. */
function provenanceLine(model: ModelView): string {
  const fields = Object.entries(model.provenance ?? {})
    .map(([field, source]) => `${field}=${source}`)
  return fields.length === 0 ? "procedencia: sin datos" : `procedencia: ${fields.join(", ")}`
}

/** Línea legible del modelo elegido; sin modelo, lo dice. */
function modelLines(model: ModelView, credential?: CredentialStatus): readonly string[] {
  if (model.ref === undefined) {
    return [
      `modelo: <sin definir>${model.dialect === undefined ? "" : ` dialecto=${model.dialect}`}`,
    ]
  }
  const ref = `${model.ref.provider}:${model.ref.model}`
  if (model.error !== undefined) {
    return [`modelo: ${ref} (origen: ${model.source})`, `  error: ${model.error}`]
  }
  const details: string[] = [`origen=${model.source}`]
  if (model.dialect !== undefined) details.push(`dialecto=${model.dialect}`)
  if (model.catalogId !== undefined) details.push(`catálogo=${model.catalogId}`)
  if (model.contextWindow !== undefined) details.push(`contexto=${model.contextWindow}`)
  if (model.hash !== undefined) {
    details.push(`hash=${model.hash.slice(0, 12)}`)
    if (model.providerSource !== undefined) details.push(`snapshot=${model.providerSource}`)
  }
  const lines = [`modelo: ${ref} (${details.join(" ")})`, `  ${provenanceLine(model)}`]
  for (const warning of model.warnings ?? []) lines.push(`  aviso: ${warning}`)
  if (credential !== undefined) lines.push(`  credencial: ${credentialDetail(credential)}`)
  return lines
}

/**
 * Reporte de contención del modo que se va a montar.
 *
 * Usa el mismo `resolveContainment` que el alta de sesión, así que `--show` no puede prometer un
 * grado que el store rechazaría. El motivo solo aparece cuando el probe del host falló: un
 * `workspace-write` disponible no necesita explicación.
 */
function containmentOf(root: RootOptions, mode: ExecutionMode): ContainmentView {
  const report = resolveContainment(mode, root.containment)
  const verdict = root.containmentVerdict
  const reason = verdict !== undefined && verdict.available === false
    ? verdict.reason ?? "the sandbox probe did not pass"
    : report === undefined
    ? "this host provides no sandbox backend"
    : undefined
  return {
    mode,
    available: report !== undefined,
    ...(report === undefined ? {} : { enforcement: report.enforcement, backend: report.backend }),
    ...(reason === undefined ? {} : { reason }),
  }
}

/** Una línea legible del reporte de contención. */
function containmentLine(view: ContainmentView): string {
  const head = view.enforcement === undefined
    ? `contención: ${view.mode} no disponible`
    : `contención: ${view.mode} (${view.enforcement}, backend ${view.backend})`
  return view.reason === undefined ? head : `${head} · ${view.reason}`
}

/** Una línea del cierre: el id y, si los tiene, sus aristas y su identidad. */
/** Una línea del plan: el ámbito, la identidad y el estado del nodo. */
function planLine(entry: ClosureNode, width: number): string {
  const parts: string[] = [`ámbito=${entry.mount}`]
  if (entry.hash !== undefined) parts.push(`hash=${entry.hash}`)
  if (entry.format !== undefined) parts.push(`formato=${entry.format}`)
  if (entry.link === "resolved") parts.push("enlace=resolved")
  if (entry.consumes.length > 0) parts.push(`consume=${entry.consumes.join(",")}`)
  if (entry.provides.length > 0) parts.push(`proporciona=${entry.provides.join(",")}`)
  if (entry.disabled) parts.push("deshabilitado")
  return `  ${entry.id.padEnd(width)}${"  "}${parts.join(" ")}`
}

function closureLine(entry: ClosureNode, width: number): string {
  const parts: string[] = []
  if (entry.consumes.length > 0) parts.push(`consume=${entry.consumes.join(",")}`)
  if (entry.provides.length > 0) parts.push(`proporciona=${entry.provides.join(",")}`)
  if (entry.hash !== undefined) parts.push(`hash=${entry.hash}`)
  if (entry.link === "resolved") parts.push("enlace=resolved")
  if (entry.disabled) parts.push("deshabilitado")
  return `  ${entry.id.padEnd(width)}${parts.length === 0 ? "" : `  ${parts.join(" ")}`}`
}

/**
 * Selección validada y cierre del plan, sin montar nada (D218).
 *
 * El cierre se imprime entero porque es lo que audita un despliegue; `--json` da la misma
 * información a una máquina.
 */
export function renderShow(
  composition: Showable,
  selection: Selection,
  secrets: Secrets,
  layout: LaunchLayout,
  capabilities: CapabilityOptions,
  closure: Closure,
  root: RootOptions,
  plan?: LaunchPlan,
  credential?: CredentialStatus,
): string {
  const data = showData(
    composition,
    selection,
    secrets,
    layout,
    capabilities,
    closure,
    root,
    plan,
    credential,
  )
  const options = [
    ...Object.entries(data.options).map(([name, value]) => `${name}=${value}`),
    ...Object.entries(data.secrets).map(([name, value]) => `${name}=${value}`),
  ]
  const extensions = data.layout.extensions === null ? "" : ` extensions=${data.layout.extensions}`
  const width = Math.max(0, ...closure.nodes.map((node) => node.id.length))
  return [
    "selección v2",
    `modo: ${data.mode}`,
    `origen: ${data.origin}`,
    `composición: ${data.composition}`,
    `raíz: execution-mode=${data.root.executionMode} local=${data.root.local === true}`,
    containmentLine(data.containment),
    ...modelLines(data.model, data.credential),
    `opciones: ${options.join(" ")}`,
    `capacidades: ${data.capabilities.length === 0 ? "ninguna" : data.capabilities.join(", ")}`,
    `resuelto: home=${
      data.layout.home ?? "<sin home>"
    } sessions=${data.layout.sessions}${extensions}`,
    `componentes: ${data.components.length === 0 ? "ninguno" : data.components.join(", ")}`,
    `puertos: ${data.ports.length === 0 ? "ninguno" : data.ports.join(", ")}`,
    `cierre: ${closure.fingerprint} (${
      closure.nodes.length === 0 ? "sin nodos" : `${closure.nodes.length} nodos`
    })`,
    ...closure.nodes.map((node) => closureLine(node, width)),
    ...planLines(data.plan),
  ].join("\n")
}

/** El plan del perfil y su estado de aprobación; sin perfil, una línea que lo dice. */
function planLines(plan: LaunchPlan | undefined): readonly string[] {
  if (plan === undefined) return ["plan: sin perfil"]
  const closure = plan.closure
  if (closure === undefined) {
    return [
      `plan: no resoluble (${plan.approval ?? "sin cierre"})`,
      ...(plan.errors.length === 0 ? [] : [`índice: ${plan.errors.length} línea(s) malformada(s)`]),
    ]
  }
  const nodes = [...closure.nodes, ...closure.inactive]
  const width = Math.max(0, ...nodes.map((node) => node.id.length))
  return [
    `plan: ${closure.fingerprint} (${closure.nodes.length} activos, ${closure.inactive.length} inactivos)`,
    `aprobación: ${plan.approval === undefined ? "aprobada" : `pendiente (${plan.approval})`}`,
    ...(plan.errors.length === 0 ? [] : [`índice: ${plan.errors.length} línea(s) malformada(s)`]),
    ...nodes.map((node) => planLine(node, width)),
  ]
}

/** El mismo `--show`, como JSON para una máquina (D218). */
export function renderShowJson(
  composition: Showable,
  selection: Selection,
  secrets: Secrets,
  layout: LaunchLayout,
  capabilities: CapabilityOptions,
  closure: Closure,
  root: RootOptions,
  plan?: LaunchPlan,
  credential?: CredentialStatus,
): string {
  const data = showData(
    composition,
    selection,
    secrets,
    layout,
    capabilities,
    closure,
    root,
    plan,
    credential,
  )
  return JSON.stringify(
    {
      v: 2,
      mode: data.mode,
      origin: data.origin,
      composition: data.composition,
      root: data.root,
      model: {
        ...(data.model.ref === undefined ? {} : { ref: data.model.ref }),
        source: data.model.source,
        ...(data.model.dialect === undefined ? {} : { dialect: data.model.dialect }),
        ...(data.model.catalogId === undefined ? {} : { catalogId: data.model.catalogId }),
        ...(data.model.contextWindow === undefined
          ? {}
          : { contextWindow: data.model.contextWindow }),
        ...(data.model.hash === undefined ? {} : { hash: data.model.hash }),
        ...(data.model.providerSource === undefined
          ? {}
          : { providerSource: data.model.providerSource }),
        ...(data.model.provenance === undefined ? {} : { provenance: data.model.provenance }),
        ...(data.model.error === undefined ? {} : { error: data.model.error }),
      },
      ...(data.credential === undefined ? {} : { credential: data.credential }),
      containment: data.containment,
      options: data.options,
      secrets: data.secrets,
      capabilities: data.capabilities,
      layout: data.layout,
      components: data.components,
      ports: data.ports,
      closure: {
        fingerprint: closure.fingerprint,
        keys: closure.keys,
        nodes: [...closure.nodes, ...closure.inactive].map((node) => ({
          id: node.id,
          mount: node.mount,
          link: node.link,
          ...(node.hash === undefined ? {} : { hash: node.hash }),
          ...(node.format === undefined ? {} : { format: node.format }),
          provides: node.provides,
          consumes: node.consumes,
          disabled: node.disabled,
        })),
      },
      ...(data.plan === undefined ? {} : {
        plan: data.plan.closure === undefined
          ? {
            resolved: false,
            ...(data.plan.approval === undefined ? {} : { approval: data.plan.approval }),
            available: data.plan.available,
            errors: data.plan.errors,
          }
          : {
            resolved: true,
            fingerprint: data.plan.closure.fingerprint,
            approved: data.plan.approval === undefined,
            ...(data.plan.approval === undefined ? {} : { approval: data.plan.approval }),
            available: data.plan.available,
            errors: data.plan.errors,
            nodes: [...data.plan.closure.nodes, ...data.plan.closure.inactive].map((node) => ({
              id: node.id,
              mount: node.mount,
              link: node.link,
              ...(node.hash === undefined ? {} : { hash: node.hash }),
              ...(node.format === undefined ? {} : { format: node.format }),
              provides: node.provides,
              consumes: node.consumes,
              disabled: node.disabled,
            })),
          },
      }),
    },
    null,
    2,
  )
}

/** Una línea de `--list-profiles`: la declaración legible, o el motivo de que no lo sea. */
export interface ProfileLine {
  readonly name: string
  readonly composition?: string
  readonly platform?: string
  readonly error?: string
}

/**
 * Lista de perfiles: nombre, composición y plataforma.
 *
 * No muestra capacidades ni contenido: `--list-profiles` es para elegir, y el detalle se lee en el
 * archivo o en `--show`. Un perfil ilegible se lista con su error en lugar de omitirse.
 */
export function renderProfiles(lines: readonly ProfileLine[]): string {
  if (lines.length === 0) return "no profiles in the home"
  const width = Math.max(...lines.map((line) => line.name.length))
  return lines.map((line) => {
    if (line.error !== undefined) return `${line.name.padEnd(width)}  <inválido: ${line.error}>`
    const platform = line.platform ?? "inherit"
    return `${line.name.padEnd(width)}  ${line.composition ?? "<sin composición>"}  ${platform}`
  }).join("\n")
}

/**
 * `providers list`: rutas, dialecto, snapshot, credencial y modelos con su procedencia.
 *
 * El estado de la credencial es un valor ya resuelto por el lanzador —nunca el secreto—: la fuente
 * (almacén, archivo o entorno) y si el almacén admite escritura (D281).
 */
export function renderProviders(
  providers: readonly ProviderCatalogInfo[],
  statuses?: Readonly<Record<string, CredentialStatus>>,
): string {
  if (providers.length === 0) return "proveedores: ninguno registrado en este despliegue"
  const lines: string[] = ["proveedores:"]
  for (const provider of providers) {
    const details = [`dialecto=${provider.dialect}`, `origen=${provider.source}`]
    if (provider.hash !== undefined) details.push(`hash=${provider.hash.slice(0, 12)}`)
    if (provider.fetchedAt !== undefined) details.push(`bajado=${provider.fetchedAt}`)
    if (provider.credential !== undefined) {
      const status = statuses?.[provider.route]
      details.push(status === undefined ? "credencial=?" : credentialLine(status))
    }
    lines.push(`  ${provider.route}  ${details.join(" ")}`)
    for (const model of provider.models) {
      const extra: string[] = []
      if (model.contextWindow !== undefined) {
        const source = model.provenance?.contextWindow
        extra.push(`contexto=${model.contextWindow}${source === undefined ? "" : ` (${source})`}`)
      }
      if (model.maxOutput !== undefined) extra.push(`salida=${model.maxOutput}`)
      if (model.endpoints !== undefined) extra.push(`endpoints=${model.endpoints.join(",")}`)
      lines.push(`    ${model.ref.model}${extra.length === 0 ? "" : `  ${extra.join(" ")}`}`)
    }
  }
  return lines.join("\n")
}

/**
 * Una línea de estado de credencial: configurada o ausente, su fuente y si el almacén es escribible.
 *
 * Nunca imprime el valor: `providers list` y `--show` se pueden registrar o pegar en un informe.
 */
export function credentialLine(status: CredentialStatus): string {
  return `credencial=${credentialDetail(status)}`
}

/** El estado sin la etiqueta, para la línea propia de `--show`. */
export function credentialDetail(status: CredentialStatus): string {
  const labels: Readonly<Record<string, string>> = {
    store: "almacén",
    file: "archivo",
    env: "entorno",
  }
  const source = status.source === undefined ? "?" : labels[status.source] ?? status.source
  const state = status.configured ? `configurada(${source})` : "ausente"
  return `${state} escribible=${status.writable ? "sí" : "no"}`
}

/** Resultado de `providers connect`: el diff que el operador revisa antes de confiar en el snapshot. */
export function renderCatalogDiff(diff: CatalogDiff): string {
  const lines = [
    `conectado: ${diff.provider} (hash ${diff.hash})`,
    `  nuevos: ${diff.added.length === 0 ? "ninguno" : diff.added.join(", ")}`,
    `  retirados: ${diff.removed.length === 0 ? "ninguno" : diff.removed.join(", ")}`,
    `  cambios: ${
      diff.changed.length === 0
        ? "ninguno"
        : diff.changed.map((change) => `${change.id} (${change.fields.join(",")})`).join(", ")
    }`,
  ]
  return lines.join("\n")
}
