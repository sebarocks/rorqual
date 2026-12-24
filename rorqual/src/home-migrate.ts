/**
 * Migración explícita del home heredado (`~/.rorqual`) a las raíces XDG (D319).
 *
 * La adopción de `~/.rorqual` en el arranque nunca mueve archivos en silencio: esta operación la
 * invoca la persona (`rorqual migrate-home [--dry-run]`). Copia cada entrada conocida a su raíz
 * XDG (`config`, `data` o `cache`), falla cerrado antes de escribir si ya existe alguna colisión en
 * el destino y conserva `~/.rorqual` como respaldo hasta que el usuario decida borrarlo.
 */
import { childPath, type PathStyle } from "./capabilities/paths.ts"
import type { HomeRoots } from "./home.ts"

/** Entrada del directorio raíz de `~/.rorqual` que el puerto inspecciona. */
export interface HomeMigrationEntry {
  readonly name: string
  readonly kind: "file" | "directory" | "other"
}

/** Puerto mínimo del filesystem del host para inspeccionar y copiar el home heredado. */
export interface HomeMigrationFs {
  /** ¿Existe la ruta (archivo o directorio)? */
  exists(path: string): Promise<boolean>
  /** Entradas directas de un directorio; vacío si el directorio no existe. */
  listEntries(directory: string): Promise<readonly HomeMigrationEntry[]>
  /** Crea el directorio y sus padres. */
  ensureDirectory(directory: string): Promise<void>
  /** Copia recursivamente un archivo o directorio conservando permisos cuando el host los soporta. */
  copyEntry(from: string, to: string): Promise<void>
}

/** Destino XDG de una entrada del home heredado. */
export type HomeMigrationBucket = "config" | "data" | "cache"

/** Una copia planificada o ejecutada. */
export interface HomeMigrationItem {
  readonly name: string
  readonly kind: "file" | "directory"
  readonly bucket: HomeMigrationBucket
  readonly from: string
  readonly to: string
}

/** Resultado de la migración (o de `--dry-run`). */
export interface HomeMigrationReport {
  readonly dryRun: boolean
  readonly source: string
  readonly target: HomeRoots
  readonly items: readonly HomeMigrationItem[]
  /** Entradas en `source` que no pertenecen al esquema conocido; se dejan intactas. */
  readonly skipped: readonly string[]
}

export interface MigrateHomeOptions {
  readonly source: string
  readonly target: HomeRoots
  readonly fileSystem: HomeMigrationFs
  readonly pathStyle?: PathStyle
  readonly dryRun?: boolean
}

/** Mapa canónico de entradas de `~/.rorqual` hacia las raíces XDG (D319). */
const BUCKETS: Readonly<Record<string, HomeMigrationBucket>> = Object.freeze({
  profiles: "config",
  "credentials.json": "config",
  "providers.json": "config",
  "web-search.json": "config",
  "AGENTS.md": "config",
  sessions: "data",
  extensions: "data",
  rules: "data",
  skills: "data",
  providers: "cache",
})

/**
 * Planifica y, salvo con `dryRun`, copia el home heredado a las raíces XDG.
 *
 * Reglas de seguridad:
 * - Si `target` usa override (`RORQUAL_HOME`) o alguna raíz destino coincide con `source`, falla
 *   cerrado: no tiene sentido migrar un directorio sobre sí mismo.
 * - Si `source` no existe, falla cerrado con un mensaje accionable.
 * - Si cualquier destino ya existe, falla cerrado **antes de copiar nada** nombrando las colisiones.
 * - `source` nunca se borra: al terminar, las raíces XDG quedan pobladas y `~/.rorqual` queda como
 *   respaldo que la persona puede revisar y eliminar cuando quiera.
 */
export async function migrateHome(options: MigrateHomeOptions): Promise<HomeMigrationReport> {
  const style = options.pathStyle ?? "posix"
  const dryRun = options.dryRun === true
  const { source, target, fileSystem } = options

  if (
    target.source === "override" ||
    target.config === source || target.data === source || target.cache === source
  ) {
    throw new Error(
      `cannot migrate "${source}" onto itself; unset RORQUAL_HOME to migrate to the XDG roots`,
    )
  }

  if (!(await fileSystem.exists(source))) {
    throw new Error(`legacy home "${source}" does not exist; nothing to migrate`)
  }

  const entries = [...(await fileSystem.listEntries(source))].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0
  )
  const items: HomeMigrationItem[] = []
  const skipped: string[] = []

  for (const entry of entries) {
    const bucket = BUCKETS[entry.name]
    if (bucket === undefined || entry.kind === "other") {
      skipped.push(entry.name)
      continue
    }
    const base = target[bucket]
    items.push({
      name: entry.name,
      kind: entry.kind,
      bucket,
      from: childPath(source, entry.name, style),
      to: childPath(base, entry.name, style),
    })
  }

  const collisions: string[] = []
  for (const item of items) {
    if (await fileSystem.exists(item.to)) collisions.push(item.to)
  }
  if (collisions.length > 0) {
    throw new Error(
      `refusing to overwrite existing XDG paths: ${collisions.join(", ")}. ` +
        "Move or remove them before running migrate-home.",
    )
  }

  if (!dryRun) {
    for (const item of items) {
      await fileSystem.ensureDirectory(target[item.bucket])
      await fileSystem.copyEntry(item.from, item.to)
    }
  }

  return {
    dryRun,
    source,
    target,
    items,
    skipped,
  }
}
