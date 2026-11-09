/** Presentación de la ayuda, las listas y la selección validada. */
import type { CapabilityOptions } from "@rorqual/harness"
import type { FlagSpec, LaunchLayout, Secrets, Selection } from "./contracts.ts"
import { flagKey, modeNames, ROOT_FLAGS } from "./args.ts"

/** Lo que la presentación necesita de un modo: no monta ni conoce sus puertos. */
type Described = {
  readonly name: string
  readonly description: string
}

type Showable = Described & {
  readonly flags: readonly FlagSpec[]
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

/**
 * Selección validada y componentes del modo, sin montar nada.
 *
 * Los secretos se redactan: `--show` se puede registrar o pegar en un informe. No se imprime el
 * árbol de sesión, que lo decide `SessionStoreOptions.composition`.
 */
export function renderShow(
  composition: Showable,
  selection: Selection,
  secrets: Secrets,
  layout: LaunchLayout,
  capabilities: CapabilityOptions,
): string {
  const flags = [...ROOT_FLAGS, ...composition.flags]
    .filter((spec) => !ROOT_FLAGS.includes(spec))
    .sort((left, right) => left.name.localeCompare(right.name))
  const options = flags.map((spec) => {
    const key = flagKey(spec.name)
    if (spec.secret) {
      return `${spec.name}=${secrets[key] === undefined ? "<sin definir>" : "<redactado>"}`
    }
    const value = selection.options[key]
    return `${spec.name}=${value === undefined ? "<sin definir>" : formatValue(value)}`
  })
  const extensions = layout.extensions === undefined ? "" : ` extensions=${layout.extensions}`
  const origin = selection.source.kind === "argv"
    ? "argv"
    : `perfil ${selection.source.name}@${selection.source.digest}`
  const mounted = Object.keys(capabilities).sort()
  const components = composition.components(selection.options)
  return [
    "selección v2",
    `modo: ${selection.mode}`,
    `origen: ${origin}`,
    `composición: ${selection.composition}`,
    `raíz: execution-mode=${selection.root.executionMode} local=${selection.root.local === true}`,
    `opciones: ${options.join(" ")}`,
    `capacidades: ${mounted.length === 0 ? "ninguna" : mounted.join(", ")}`,
    `resuelto: home=${layout.home ?? "<sin home>"} sessions=${layout.sessions}${extensions}`,
    `componentes: ${components.length === 0 ? "ninguno" : components.join(", ")}`,
  ].join("\n")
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
