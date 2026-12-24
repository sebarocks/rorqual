/**
 * Primitivas interactivas mínimas de `@rorqual/webui/widgets` (D320, D330).
 *
 * Solo expone controladores genéricos y neutros independientes de dominio (`createTabs`). Los
 * paneles específicos de Ajustes (proveedores, buscador y selector de temas) viven en cada cliente
 * (`@rorqual/web-a2ui` y `@rorqual/web-basic`).
 */
import { createTabs as rawCreateTabs } from "../lib/tabs.js"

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
