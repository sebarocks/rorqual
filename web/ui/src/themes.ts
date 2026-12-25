/**
 * Contrato de temas v2 y utilidades de procedencia/estado (`@rorqual/webui/themes`).
 *
 * Independiente de cualquier layout de chat o ventana de Ajustes: describe las seis paletas, los
 * dieciocho roles de color y los helpers puros de etiqueta y resumen.
 */

/** Los dieciocho roles de color del contrato de temas v2 (`dev-docs/a2ui/kit.md`). */
export const THEME_ROLES: readonly string[] = Object.freeze([
  "canvas",
  "surface",
  "surface-2",
  "ink",
  "muted",
  "border",
  "border-strong",
  "accent",
  "accent-ink",
  "accent-weak",
  "danger",
  "danger-ink",
  "danger-weak",
  "warning",
  "warning-weak",
  "success",
  "success-weak",
  "focus",
])

/** Identificadores de las seis paletas integradas en el contrato v2. */
export const THEME_IDS: readonly string[] = Object.freeze([
  "classic",
  "zenbones",
  "nord",
  "catppuccin",
  "rosepine",
  "radiocity",
])

/** Modo de color resuelto en el DOM (`data-theme`). */
export type ThemeMode = "light" | "dark"

/** Preferencia de modo elegida por la persona (`system` sigue `prefers-color-scheme`). */
export type ThemePreference = "system" | ThemeMode

/** Procedencia de una paleta derivada o propia. */
export interface ThemeProvenance {
  readonly name: string
  readonly author: string
  readonly license: string
  readonly url?: string
  readonly variant?: string
}

/** Entrada de paleta en `RORQUAL_TEMAS.themes`. */
export interface ThemeEntry {
  readonly id: string
  readonly name: string
  readonly official?: boolean
  readonly attribution?: string
  readonly basedOn?: ThemeProvenance
}

/** Estado activo expuesto por `globalThis.rorqualTheme.actual()`. */
export interface ActiveThemeState {
  readonly tema: string
  readonly mode: ThemeMode | string
  readonly preference?: ThemePreference | string
}

/** API pública de `globalThis.rorqualTheme` (inyectada por `/lib/theme.js` en `<head>`). */
export interface ThemeController {
  readonly TEMA_KEY: string
  readonly MODO_KEY: string
  readonly temario: () => readonly string[]
  readonly normalizarTema: (value: unknown) => string
  readonly normalizarPreferencia?: (value: unknown) => ThemePreference
  readonly normalizarModo: (value: unknown) => ThemeMode
  readonly actual: () => ActiveThemeState
  readonly definir: (tema: string, preferencia: string) => void
  readonly suscribir?: (listener: (state: ActiveThemeState) => void) => () => void
}

/** Catálogo del contrato v2 expuesto por `/lib/themes.js` en `globalThis.RORQUAL_TEMAS`. */
export interface ThemeCatalog {
  readonly contract?: number
  readonly version?: string
  readonly roles?: readonly string[]
  readonly themes: readonly ThemeEntry[]
}

/** Devuelve la etiqueta legible de procedencia de una paleta. */
export function themeSourceLabel(
  entry: Pick<ThemeEntry, "official" | "attribution" | "basedOn">,
): string {
  if (typeof entry.attribution === "string" && entry.attribution !== "") return entry.attribution
  if (entry.official === true) return "paleta propia"
  if (entry.basedOn === undefined) return "derivado no oficial"
  return `derivado no oficial de ${entry.basedOn.name} · ${entry.basedOn.author} · ${entry.basedOn.license}`
}

/** Devuelve el resumen legible del tema y modo activos. */
export function activeThemeSummary(
  themes: readonly Pick<ThemeEntry, "id" | "name">[],
  active: ActiveThemeState,
): string {
  const nombre = themes.find((entry) => entry.id === active.tema)?.name ?? active.tema
  const modeLabel = active.mode === "dark" ? "oscuro" : "claro"
  const suffix = active.preference === "system" ? " (sistema)" : ""
  return `Activo: ${nombre} · ${modeLabel}${suffix}`
}
