/**
 * Credenciales de proveedor (M0c; D278, D281).
 *
 * Una ruta declara una **referencia** —`store`, `file` y `env`, en ese orden—, nunca un valor. Este
 * módulo resuelve la referencia y expone el almacén como un puerto pequeño del host: el valor no
 * entra al perfil, al `.jsonl`, a `--show` ni al árbol de Stroma.
 *
 * El almacén vive en `<home>/credentials.json`, con permisos `0600` y escritura atómica. La
 * escritura atómica la aporta el host (`writePrivateFile`), porque crear el temporal con el modo
 * correcto es una operación del sistema de archivos y no del kernel: aquí solo se decide el
 * contenido, el orden de resolución y qué se informa.
 *
 * Lo que el kernel **no** hace: no publica el almacén como servicio del árbol (`ctx.provide`), así
 * que ningún artefacto puede inyectarlo ni resolverlo. El transporte recibe una función y el
 * lanzador recibe el servicio por `RootOptions`, que es dato del despliegue y no una key de Stroma.
 */
import type { CredentialRef } from "./contracts.ts"
import { HarnessError } from "./errors.ts"

/** De dónde salió la credencial; `undefined` cuando no hay ninguna configurada. */
export type CredentialSource = "store" | "file" | "env"

/** Estado de una referencia, sin el valor: lo que `providers list` y `--show` publican. */
export interface CredentialStatus {
  readonly configured: boolean
  readonly source?: CredentialSource
  /** Nombre del almacén que la ruta declara; informativo, nunca es el secreto. */
  readonly store?: string
  /** `true` si este despliegue puede guardar en el almacén (`login`/`logout`). */
  readonly writable: boolean
}

/**
 * Almacén de credenciales del host, por nombre.
 *
 * Es el puerto que los hosts implementan sobre `<home>/credentials.json`. El kernel lo recibe por
 * `CredentialsOptions`; nunca lo publica en el árbol.
 */
export interface CredentialStore {
  read(name: string): Promise<string | undefined>
  write(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
}

/**
 * Lo mínimo del filesystem que necesita el almacén de archivo.
 *
 * `writePrivateFile` es atómica y crea el archivo con permiso `0600`; la implementación es de cada
 * plataforma porque el modo del temporal es una operación del sistema. Un puerto falso para pruebas
 * puede guardar en memoria y comprobar el contenido.
 */
export interface CredentialFileSystem {
  ensureDirectory(path: string): Promise<void>
  readTextFile(path: string): Promise<string | undefined>
  writePrivateFile(path: string, content: string): Promise<void>
  remove(path: string): Promise<void>
}

export interface FileCredentialStoreOptions {
  /** Ruta absoluta del almacén, resuelta por el host (`<home>/credentials.json`). */
  readonly path: string
  readonly fileSystem: CredentialFileSystem
}

/** Nombre de la entrada del almacén: no vacío y sin controles; es una clave JSON, no una ruta. */
function assertStoreName(name: unknown): string {
  if (typeof name !== "string" || name.length === 0) {
    throw new HarnessError("invalid_input", "a credential store name must be a non-empty string")
  }
  if ([...name].some((char) => char.charCodeAt(0) < 0x20)) {
    throw new HarnessError(
      "invalid_input",
      `invalid credential store name: ${JSON.stringify(name)}`,
    )
  }
  return name
}

/** Lee el almacén como objeto de secretos; `{}` si el archivo todavía no existe. */
async function readStore(
  path: string,
  fileSystem: CredentialFileSystem,
): Promise<Record<string, string>> {
  const text = await fileSystem.readTextFile(path)
  if (text === undefined) return {}
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new HarnessError(
      "invalid_input",
      `credential store "${path}" is not valid JSON; fix or remove it before using credentials`,
    )
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new HarnessError(
      "invalid_input",
      `credential store "${path}" must be a JSON object of name → secret`,
    )
  }
  const secrets: Record<string, string> = {}
  for (const [name, secret] of Object.entries(value)) {
    if (typeof secret !== "string") {
      throw new HarnessError(
        "invalid_input",
        `credential store "${path}" has a non-string value for "${name}"`,
      )
    }
    secrets[name] = secret
  }
  return secrets
}

/** Publica el almacén completo de forma atómica; el temporal lo crea el host con `0600`. */
async function writeStore(
  path: string,
  fileSystem: CredentialFileSystem,
  secrets: Readonly<Record<string, string>>,
): Promise<void> {
  const slash = path.lastIndexOf("/")
  if (slash > 0) await fileSystem.ensureDirectory(path.slice(0, slash))
  await fileSystem.writePrivateFile(path, `${JSON.stringify(secrets, null, 2)}\n`)
}

/**
 * Almacén de archivo con permiso `0600`.
 *
 * Cada operación lee y reescribe el objeto completo: es un archivo chico, se cambia a mano con
 * `providers login`/`logout` y así dos credenciales no se pisan entre sí. Un archivo corrupto falla
 * cerrado —no se interpreta como vacío— para que un secreto mal escrito no pase por «ausente».
 */
export function fileCredentialStore(options: FileCredentialStoreOptions): CredentialStore {
  const path = options.path
  if (typeof path !== "string" || path.length === 0) {
    throw new TypeError("fileCredentialStore requires a non-empty path")
  }
  return {
    async read(name) {
      const secrets = await readStore(path, options.fileSystem)
      return secrets[assertStoreName(name)]
    },
    async write(name, value) {
      const key = assertStoreName(name)
      if (typeof value !== "string" || value.trim().length === 0) {
        throw new HarnessError("invalid_input", "a credential cannot be empty")
      }
      const secrets = await readStore(path, options.fileSystem)
      secrets[key] = value
      await writeStore(path, options.fileSystem, secrets)
    },
    async remove(name) {
      const key = assertStoreName(name)
      const secrets = await readStore(path, options.fileSystem)
      if (!(key in secrets)) return
      delete secrets[key]
      await writeStore(path, options.fileSystem, secrets)
    },
  }
}

export interface CredentialsOptions {
  /** Almacén; sin él, `save`/`remove` fallan cerrados y `writable` es `false`. */
  readonly store?: CredentialStore
  /** Archivos de `CredentialRef.file`; sin él, esa fuente cuenta como ausente. */
  readonly fileSystem?: Pick<CredentialFileSystem, "readTextFile">
  /** Variables de entorno, en el orden que declare cada referencia. */
  readonly environment?: Readonly<Record<string, string | undefined>>
}

/**
 * Servicio de credenciales del despliegue.
 *
 * Resuelve `store → file → env` y gana el primero que exista; un valor vacío o solo espacios cuenta
 * como ausente (D281). `status` devuelve la fuente sin el valor, y `save`/`remove` solo escriben en
 * el almacén: nunca en el workspace.
 */
export interface Credentials {
  resolve(ref: CredentialRef): Promise<string | undefined>
  status(ref: CredentialRef): Promise<CredentialStatus>
  save(name: string, value: string): Promise<void>
  remove(name: string): Promise<void>
}

/** Construye el servicio sobre un almacén, un lector de archivos y el entorno del host. */
export function credentialService(options: CredentialsOptions = {}): Credentials {
  const environment = options.environment ?? {}
  const store = options.store

  const fromFile = async (
    file: NonNullable<CredentialRef["file"]>,
  ): Promise<string | undefined> => {
    if (options.fileSystem === undefined) return undefined
    const text = await options.fileSystem.readTextFile(file.path)
    if (text === undefined) return undefined
    if (file.key === undefined) return nonEmpty(text)
    let value: unknown
    try {
      value = JSON.parse(text)
    } catch {
      throw new HarnessError(
        "invalid_input",
        `credential file "${file.path}" is not valid JSON but the reference selects a key`,
      )
    }
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      throw new HarnessError(
        "invalid_input",
        `credential file "${file.path}" must be a JSON object to select "${file.key}"`,
      )
    }
    const selected = (value as Record<string, unknown>)[file.key]
    return typeof selected === "string" ? nonEmpty(selected) : undefined
  }

  const fromEnv = (names: readonly string[]): string | undefined => {
    for (const name of names) {
      const value = environment[name]
      if (value !== undefined) {
        const trimmed = nonEmpty(value)
        if (trimmed !== undefined) return trimmed
      }
    }
    return undefined
  }

  const look = async (
    ref: CredentialRef,
  ): Promise<{ readonly value: string; readonly source: CredentialSource } | undefined> => {
    if (ref.store !== undefined && store !== undefined) {
      const value = await store.read(ref.store)
      if (value !== undefined) {
        const trimmed = nonEmpty(value)
        if (trimmed !== undefined) return { value: trimmed, source: "store" }
      }
    }
    if (ref.file !== undefined) {
      const value = await fromFile(ref.file)
      if (value !== undefined) return { value, source: "file" }
    }
    const value = fromEnv(ref.env ?? [])
    if (value !== undefined) return { value, source: "env" }
    return undefined
  }

  const writable = store !== undefined
  return {
    async resolve(ref) {
      return (await look(ref))?.value
    },
    async status(ref) {
      const found = await look(ref)
      return {
        configured: found !== undefined,
        ...(found === undefined ? {} : { source: found.source }),
        ...(ref.store === undefined ? {} : { store: ref.store }),
        writable,
      }
    },
    async save(name, value) {
      if (store === undefined) {
        throw new HarnessError(
          "not_implemented",
          "this deployment has no credential store; run from a host with a home",
        )
      }
      await store.write(name, value)
    },
    async remove(name) {
      if (store === undefined) {
        throw new HarnessError(
          "not_implemented",
          "this deployment has no credential store; run from a host with a home",
        )
      }
      await store.remove(name)
    },
  }
}

/** Un valor en blanco no es una credencial: se trata como ausente, igual que en el transporte. */
function nonEmpty(value: string): string | undefined {
  return value.trim().length === 0 ? undefined : value
}
