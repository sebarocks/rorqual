/**
 * Instalación de un artefacto en el ámbito de un perfil (M14.6, D150; M16.2; D210).
 *
 * La decisión de instalar se toma **fuera** de una sesión y la aporta quien llama; esta función no
 * pregunta ni monta nada: valida la entrada, materializa el árbol, anota el `install` en el índice
 * del perfil y registra la aprobación durable por `(perfil, id, hash)`. La validación del `intent`
 * contra un árbol no ocurre aquí: la declaración no monta (I11) y S2 se aplica al abrir una sesión
 * (D118).
 */
import type {
  ArtifactTree,
  CapabilityReport,
  CreateComponentInput,
  DeploymentApproval,
  ExtensionFormat,
  ExtensionLink,
  ExtensionMount,
  ExtensionStoreFactory,
  ProfileArtifactDescriptor,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { assertProfileDescriptor } from "../descriptor.ts"
import { addProfilePlugin, removeProfilePlugin } from "../profile-plugins.ts"
import { ARTIFACT_ENTRY, artifactTreeHash, readArtifactTree } from "./artifact-tree.ts"
import { contentVersion, readCreateInput } from "./extension-source.ts"
import { unverifiedReport } from "./extension-manifest.ts"

const COMPONENT_ID = /^[a-z][a-z0-9_-]{0,63}$/

export interface ProfileInstallOptions {
  /** Factory del despliegue; el ámbito se resuelve con `forProfile`. */
  readonly store: ExtensionStoreFactory
  /** Nombre del perfil, ya validado por el lector del entrypoint. */
  readonly profile: string
  /** Manifiesto de instalación: id, purpose, inject, provide, source y, desde D210, files. */
  readonly input: CreateComponentInput
  /** Descriptor de publicación opcional; se valida contra la raíz del árbol antes de escribir. */
  readonly descriptor?: ProfileArtifactDescriptor
  /**
   * Informe de capacidades que se mostró en la tarjeta (D160). Por defecto todo `unverified`.
   *
   * Se guarda con la aprobación para que la auditoría diga qué se aprobó, no lo que el artefacto
   * declare después.
   */
  readonly capabilities?: CapabilityReport
  /** Reloj para la marca de la declaración y de la aprobación. Por defecto `new Date()`. */
  readonly now?: () => Date
}

/** Lo que la instalación dejó escrito; no hay estado de fiber porque no se monta. */
export interface ProfileInstallResult {
  readonly id: string
  readonly purpose: string
  readonly scope: "profile"
  /** Dónde correrá la fiber: `session` por omisión, `profile` para la superficie (M19). */
  readonly mount: ExtensionMount
  /** Raíz del árbol: la identidad `id@hash` que se aprobó. */
  readonly hash: string
  readonly format: ExtensionFormat
  readonly link: ExtensionLink
  /** `process` para modo/superficie; `session` para el árbol de cada conversación (D216). */
  readonly privilege: "process" | "session"
  readonly createdAt: string
  /** Ruta legible del objeto en el store global. */
  readonly path: string
  /** URL del módulo de entrada que el loader importará. */
  readonly entryUrl: string
  /**
   * `true` si el perfil tenía declaración y se escribió el `plugins` con el nodo nuevo.
   *
   * Un perfil sin declaración instala el artefacto y lo deja inerte: no hay nada que sellar y quien
   * llama no debe intentarlo (C4).
   */
  readonly declared: boolean
}

/**
 * Persiste un artefacto de perfil aprobado.
 *
 * El orden es el de la declaración: árbol, descriptor (si hay), índice y aprobación. Un descriptor
 * inválido se rechaza antes de escribir nada. Si el índice no se puede escribir, la instalación no
 * está declarada aunque el árbol exista; si falla solo la aprobación, la declaración queda en pie y
 * el error se propaga para que quien llama lo reporte.
 */
export async function installProfileArtifact(
  options: ProfileInstallOptions,
): Promise<ProfileInstallResult> {
  const valid = readCreateInput(options.input)
  const mount = valid.mount ?? "session"
  const format = valid.format ?? "source"
  const link = valid.link ?? "inline"
  const tree = readTreeOf(valid)
  const hash = await artifactTreeHash(tree)
  const entryHash = await contentVersion(valid.source)
  if (options.descriptor !== undefined) {
    assertProfileDescriptor(options.descriptor, valid.id, hash, entryHash)
    if (options.descriptor.format !== format || options.descriptor.link !== link) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "the descriptor format and link must match the artifact",
      )
    }
  }
  const createdAt = (options.now ?? (() => new Date()))().toISOString()
  const privilege = mount === "session" ? "session" : "process"
  const store = options.store.forProfile(options.profile)
  const artifact = await options.store.objects.putTree(tree, hash)
  if (options.descriptor !== undefined) {
    await options.store.writeProfileDescriptor(options.profile, options.descriptor)
  }
  await store.appendIndex(JSON.stringify({
    type: "install",
    id: valid.id,
    purpose: valid.purpose,
    hash,
    format,
    link,
    scope: "profile",
    mount,
    intent: { inject: [...valid.inject], provide: [...valid.provide] },
    createdAt,
  }))
  // El perfil declara lo instalado (D212, A6). El índice lo deja disponible; la declaración lo
  // activa en el siguiente arranque. Si el perfil no tiene declaración —un store de prueba o un
  // home a medio sembrar—, el artefacto queda instalado y no declarado: inactivo y recuperable.
  const declaration = await store.readDeclaration()
  const declared = declaration !== undefined
  if (declaration !== undefined) {
    await store.writeDeclaration(addProfilePlugin(declaration, { id: valid.id, hash }))
  }
  const approval: DeploymentApproval = {
    id: valid.id,
    hash,
    profile: options.profile,
    scope: "profile",
    mount,
    format,
    link,
    capabilities: options.capabilities ?? unverifiedReport(),
    privilege,
    at: createdAt,
  }
  await options.store.recordProfileApproval(options.profile, approval)
  return {
    id: valid.id,
    purpose: valid.purpose,
    scope: "profile",
    mount,
    hash,
    format,
    link,
    privilege,
    createdAt,
    path: artifact.path,
    entryUrl: artifact.entryUrl,
    declared,
  }
}

/** Árbol del input: el módulo de entrada más sus assets. */
function readTreeOf(input: CreateComponentInput): ArtifactTree {
  return readArtifactTree({
    files: [{ path: ARTIFACT_ENTRY, content: input.source }, ...(input.files ?? [])],
  })
}

export interface ProfileRemoveOptions {
  /** Factory del despliegue; el ámbito se resuelve con `forProfile`. */
  readonly store: ExtensionStoreFactory
  /** Nombre del perfil. */
  readonly profile: string
  /** Identificador del artefacto que se retira. */
  readonly id: string
  /** Reloj del registro `remove`. Por defecto `new Date()`. */
  readonly now?: () => Date
}

export interface ProfileRemoveResult {
  readonly id: string
  readonly scope: "profile"
  readonly createdAt: string
}

/**
 * Retira un artefacto del perfil anexando un `remove` al índice (M14.9, §5.2).
 *
 * Solo se anexa la retirada: la declaración es la que manda y una sesión que reabra después no
 * monta el artefacto, pero el árbol **no se borra** en el acto. La recolección espera a que ninguna
 * generación viva lo referencie (§5.2, D224); borrarlo ahora rompería la reproducción de esas
 * sesiones. Quitar reduce privilegios y no concede ninguno, así que no lleva la aprobación de
 * instalación (P1/P2); la confirmación es del canal.
 */
export async function removeProfileArtifact(
  options: ProfileRemoveOptions,
): Promise<ProfileRemoveResult> {
  const id = options.id
  if (typeof id !== "string" || !COMPONENT_ID.test(id)) {
    throw new HarnessError(HarnessErrorCode.INVALID_INPUT, `invalid component id: "${String(id)}"`)
  }
  const createdAt = (options.now ?? (() => new Date()))().toISOString()
  const store = options.store.forProfile(options.profile)
  // La declaración se retira antes que el índice: si el índice falla, el artefacto queda instalado
  // y no declarado —inactivo—, que es recuperable; el orden inverso declararía algo no instalado,
  // que es error del plan.
  const declaration = await store.readDeclaration()
  if (declaration !== undefined) {
    await store.writeDeclaration(removeProfilePlugin(declaration, id))
  }
  await store.appendIndex(JSON.stringify({ type: "remove", id, createdAt }))
  return { id, scope: "profile", createdAt }
}
