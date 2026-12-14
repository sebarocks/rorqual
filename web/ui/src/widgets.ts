/**
 * Widgets y controladores composables de infraestructura del harness (`@rorqual/webui/widgets`).
 *
 * Incluye pestañas accesibles WAI-ARIA (`createTabs`), panel de administración de proveedores
 * (`createProviderPanel`) y selector de temas v2 (`renderThemePanel`), utilizables en cualquier
 * interfaz web sin asumir una ventana de Ajustes ni un cliente de chat.
 */
import {
  createProviderPanel as rawCreateProviderPanel,
  providerDefaultReady as rawProviderDefaultReady,
  providerErrorMessage as rawProviderErrorMessage,
} from "../lib/provider-panel.js"
import { createTabs as rawCreateTabs } from "../lib/tabs.js"
import { renderThemePanel as rawRenderThemePanel } from "../lib/theme-settings.js"
import type { ModelChoice, ProvidersApi } from "./client.ts"
import type { ThemeCatalog, ThemeController } from "./themes.ts"

/** Pestaña compatible con `createTabs` (satisfecho por `HTMLButtonElement` y mocks). */
export interface TabTriggerLike {
  tabIndex: number
  setAttribute(name: string, value: string): void
  focus?: () => void
  addEventListener(type: string, listener: (event: unknown) => void): void
  removeEventListener?: (type: string, listener: (event: unknown) => void) => void
}

/** Panel compatible con `createTabs` (satisfecho por `HTMLElement` y mocks). */
export interface TabPanelLike {
  hidden: boolean
}

/** Par `{ tab, panel }` gestionado por `createTabs`. */
export interface TabEntry {
  readonly tab: TabTriggerLike
  readonly panel: TabPanelLike
}

/** Opciones para `createTabs`. */
export interface CreateTabsOptions {
  readonly tabs: Readonly<Record<string, TabEntry>>
  readonly orientation?: "vertical" | "horizontal" | "both"
  readonly onSelect?: (name: string) => void
}

/** Controlador devuelto por `createTabs`. */
export interface TabsController {
  readonly select: (name: string, focus?: boolean) => void
  readonly active: () => string | undefined
  readonly destroy: () => void
}

/** Crea un controlador WAI-ARIA de pestañas con navegación por flechas, `Home` y `End`. */
export function createTabs(options: CreateTabsOptions): TabsController {
  return rawCreateTabs(options as never) as TabsController
}

/** Alias compatible de `createTabs` para ventanas de Ajustes. */
export const createSettingsTabs: (options: CreateTabsOptions) => TabsController = createTabs

/** Estado notificado por `createProviderPanel` al cambiar proveedores o default. */
export interface ProviderPanelChange {
  readonly ready: boolean
  readonly defaultModel?: ModelChoice
}

/** Opciones para `createProviderPanel`. */
export interface CreateProviderPanelOptions {
  readonly api: ProvidersApi
  readonly onChange?: (state: ProviderPanelChange) => void
  readonly doc?: unknown
  readonly filterThreshold?: number
}

/** Instancia devuelta por `createProviderPanel`. */
export interface ProviderPanel {
  readonly element: unknown
  readonly init: () => Promise<void>
  readonly refresh: () => Promise<void>
  readonly ready: () => boolean
  readonly completeOnboarding: () => Promise<void>
}

/** Indica si una proyección de proveedores tiene un modelo predeterminado listo. */
export function providerDefaultReady(snapshot: unknown): boolean {
  return rawProviderDefaultReady(snapshot)
}

/** Traduce un error de la API de proveedores a un mensaje seguro sin secretos. */
export function providerErrorMessage(error: unknown): string {
  return rawProviderErrorMessage(error)
}

/** Crea el panel composable de administración de proveedores y modelo predeterminado. */
export function createProviderPanel(options: CreateProviderPanelOptions): ProviderPanel {
  return rawCreateProviderPanel(options as never) as ProviderPanel
}

/** Contenedor mínimo compatible con `renderThemePanel` (satisfecho por `Element` y mocks). */
export interface ThemeSlotLike {
  textContent: string | null
  replaceChildren(...nodes: unknown[]): void
}

/** Opciones para `renderThemePanel`. */
export interface RenderThemePanelOptions {
  readonly grid: ThemeSlotLike
  readonly mode: ThemeSlotLike
  readonly current: ThemeSlotLike
  readonly theme?: ThemeController
  readonly catalogo?: ThemeCatalog
  readonly createElement?: (
    tag: string,
    props?: Record<string, unknown>,
    children?: unknown[],
  ) => unknown
}

/** Pinta las tarjetas de paleta (con swatches) y el selector de modo Sistema/Claro/Oscuro. */
export function renderThemePanel(options: RenderThemePanelOptions): void {
  rawRenderThemePanel(options as never)
}
