import { deepEqual } from "../runtime/utils.ts"
import type { ComponentEntry } from "./configuration.ts"

/** Un cambio de una entrada respecto de la configuración anterior. */
export type EntryChange =
  | { readonly kind: "add"; readonly entry: ComponentEntry }
  | { readonly kind: "remove"; readonly entry: ComponentEntry }
  | { readonly kind: "replace"; readonly entry: ComponentEntry; readonly previous: ComponentEntry }
  | { readonly kind: "update"; readonly entry: ComponentEntry; readonly previous: ComponentEntry }
  | { readonly kind: "enable"; readonly entry: ComponentEntry; readonly previous: ComponentEntry }
  | { readonly kind: "disable"; readonly entry: ComponentEntry; readonly previous: ComponentEntry }

/**
 * Calcula el cambio mínimo entre dos configuraciones.
 *
 * La identidad es `id`. Un cambio de `disabled` gana sobre `url` y `config` (una entrada
 * deshabilitada no se activa aunque cambie su módulo); un cambio de `url` gana sobre `config`
 * (reemplazar el módulo ya entrega la configuración nueva). Una entrada que no cambia no produce
 * cambio, así que el loader no la toca y su fiber no se reinicia.
 */
export function diffEntries(
  previous: readonly ComponentEntry[],
  next: readonly ComponentEntry[],
): EntryChange[] {
  const before = new Map(previous.map((entry) => [entry.id, entry]))
  const after = new Map(next.map((entry) => [entry.id, entry]))
  const changes: EntryChange[] = []

  for (const entry of next) {
    const prior = before.get(entry.id)
    if (!prior) {
      changes.push({ kind: "add", entry })
      continue
    }
    if (Boolean(prior.disabled) !== Boolean(entry.disabled)) {
      changes.push(
        entry.disabled
          ? { kind: "disable", entry, previous: prior }
          : { kind: "enable", entry, previous: prior },
      )
      continue
    }
    if (entry.disabled) continue
    if (prior.url !== entry.url) {
      changes.push({ kind: "replace", entry, previous: prior })
      continue
    }
    if (!deepEqual(prior.config, entry.config)) {
      changes.push({ kind: "update", entry, previous: prior })
    }
  }

  for (const entry of previous) {
    if (!after.has(entry.id)) changes.push({ kind: "remove", entry })
  }

  return changes
}
