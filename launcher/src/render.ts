/** Presentación de la ayuda, las listas y la selección validada. */
import { resolveContainment } from "@rorqual/harness"
import type { CapabilityOptions } from "@rorqual/harness"
import type { Closure, ClosureNode, ContainmentEnforcement, ExecutionMode } from "@rorqual/harness"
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

/** Lista de modos con su descripción. */
export function renderModes(registry: ReadonlyMap<string, Described>): string {
  const names = modeNames(registry)
  const width = Math.max(...names.map((name) => name.length))
  return names
    .map((name) => `${name.padEnd(width)}  ${registry.get(name)?.description ?? ""}`)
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
  readonly plan?: LaunchPlan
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
    ...(plan === undefined ? {} : { plan }),
  }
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
): string {
  const data = showData(composition, selection, secrets, layout, capabilities, closure, root, plan)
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
): string {
  const data = showData(composition, selection, secrets, layout, capabilities, closure, root, plan)
  return JSON.stringify(
    {
      v: 2,
      mode: data.mode,
      origin: data.origin,
      composition: data.composition,
      root: data.root,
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
