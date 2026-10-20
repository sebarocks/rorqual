import type { Component } from "../runtime/component.ts"
import { ErrorCode, StromaError } from "../runtime/errors.ts"
import { isObject } from "../runtime/utils.ts"

/** Un módulo puede exportar una fábrica que construye el componente a partir de su config. */
export type ComponentFactory = (config: unknown) => Component | Promise<Component>

/**
 * Normaliza las formas de módulo admitidas a un `Component`.
 *
 * Se aceptan, en este orden: un objeto que ya es un componente (tiene `apply`), la exportación
 * nombrada `component`, la exportación `default`, y —si lo anterior es una función— una fábrica
 * que recibe la config y devuelve el componente. El módulo namespace de cualquier host es un
 * objeto, así que un módulo que exporte `apply`/`inject`/`provide` en la raíz se usa tal cual.
 *
 * Los campos `inject` y `provide` ausentes se rellenan con listas vacías, de modo que el
 * componente normalizado satisface el contrato aunque el módulo los omita.
 */
export async function normalizeComponent(value: unknown, config?: unknown): Promise<Component> {
  const candidate = selectExport(value)
  if (typeof candidate === "function") {
    return await normalizeComponent(await (candidate as ComponentFactory)(config), config)
  }
  if (!isObject(candidate) || typeof (candidate as { apply?: unknown }).apply !== "function") {
    throw new StromaError(ErrorCode.INVALID_COMPONENT, "module does not export a component")
  }
  const component = candidate as Component
  return { ...component, inject: component.inject ?? [], provide: component.provide ?? [] }
}

/** Elige la exportación que representa el componente dentro de un módulo. */
function selectExport(value: unknown): unknown {
  if (!isObject(value)) return value
  const record = value as Record<string, unknown>
  if (typeof record.apply === "function") return value
  if (record.component !== undefined) return record.component
  if (record.default !== undefined) return record.default
  return value
}
