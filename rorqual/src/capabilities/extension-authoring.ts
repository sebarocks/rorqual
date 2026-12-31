/**
 * Plugin de autoría: la tool que construye un artefacto (M16.4, D159, D160; D332, D333).
 *
 * El builder es un **puerto** (`BuilderPort`) y el Creator lo inyecta; esta tool es la cara que ve
 * el modelo. Soporta dos vías de entrada:
 * - **Desde archivos del workspace (`entryPath` / `filePaths`, D332):** lee mediante el servicio
 *   portable `ctx.fs` (sin tocar APIs de host), guarda el manifiesto en la caché de sesión y
 *   devuelve un `buildId` corto para `try_extension` e `install_extension`, evitando reemitir el
 *   código completo en cada iteración.
 * - **Inline (`entry` / `files`):** respaldo retrocompatible cuando `ctx.fs` no está montado o se
 *   prefiere construir un módulo corto en memoria.
 */
import type {
  ArtifactFile,
  BuilderPort,
  Component,
  ExtensionManifest,
  FsService,
  ToolDefinition,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { AUTHORING_BUILD_CACHE_KEY, type AuthoringBuildCache } from "./extension-build-cache.ts"
import { readExtensionManifest, unverifiedReport } from "./extension-manifest.ts"

export interface AuthoringToolOptions {
  /** Builder del despliegue; el Creator pasa el de referencia si no hay otro (D168). */
  readonly builder: BuilderPort
  /** Caché explícita opcional (pruebas); si se omite se usa el servicio de sesión `authoringBuilds`. */
  readonly cache?: AuthoringBuildCache
}

/**
 * Tool `build_extension`: construye el manifiesto de despliegue desde archivos de `ctx.fs` o texto
 * inline.
 *
 * Valida la entrada con el mismo lector que la instalación y vuelve a validar la salida, así que un
 * manifiesto que la tool devuelve o cachea es, por construcción, uno que `install_extension` acepta.
 */
export function authoringTools(options: AuthoringToolOptions): Component {
  if (options.builder === undefined) {
    throw new TypeError("authoringTools requires a builder port")
  }
  const builder = options.builder
  const explicitCache = options.cache
  return {
    inject: ["tools"],
    optional: ["fs", AUTHORING_BUILD_CACHE_KEY],
    provide: [],
    apply: async function* (ctx) {
      const cache = explicitCache ??
        (ctx.get(AUTHORING_BUILD_CACHE_KEY) as AuthoringBuildCache | undefined)
      const tool: ToolDefinition = {
        name: "build_extension",
        description: BUILD_DESCRIPTION,
        inputSchema: BUILD_SCHEMA,
        execute: async (input) => {
          if (typeof input !== "object" || input === null || Array.isArray(input)) {
            throw new HarnessError(
              HarnessErrorCode.INVALID_INPUT,
              "build_extension requires an object input",
            )
          }
          const record = input as Record<string, unknown>
          const fs = ctx.get("fs") as FsService | undefined
          const resolved = await resolveBuildSources(record, fs)
          // Se valida como fuente para reutilizar las reglas del manifiesto (identidad, listas,
          // lint) y después el builder produce el bundle.
          const source = readExtensionManifest({
            ...record,
            entry: resolved.entry,
            ...(resolved.files === undefined ? {} : { files: resolved.files }),
            format: "source",
            scope: "profile",
          })
          const built = await builder.build({
            entry: source.entry,
            files: source.files,
            ...(record.target === "es2022" || record.target === "esnext"
              ? { target: record.target }
              : {}),
          })
          const inputs = resolved.sourceInputs.length > 0
            ? resolved.sourceInputs
            : [`${source.id}.js`]
          const manifest: ExtensionManifest = {
            id: source.id,
            ...(source.version === undefined ? {} : { version: source.version }),
            purpose: source.purpose,
            ...(source.needs === undefined ? {} : { needs: source.needs }),
            format: "bundle",
            link: "inline",
            scope: "profile",
            mount: source.mount,
            entry: built.bundle,
            files: [...built.files],
            provides: source.provides,
            consumes: source.consumes,
            effects: source.effects,
            // D333 (A-1): la aprobación no usa análisis regex de capacidades; se conserva el campo
            // en el contrato como declarado o `unverified`.
            capabilities: record.capabilities === undefined
              ? unverifiedReport()
              : source.capabilities,
            builtWith: built.builtWith,
            ...(built.sourceHash === undefined ? {} : { sourceHash: built.sourceHash }),
            provenance: { kind: "built", inputs },
            ...(source.descriptor === undefined ? {} : { descriptor: source.descriptor }),
          }
          // El manifiesto de salida se valida con el mismo lector que lo va a aceptar.
          const ready = readExtensionManifest(manifest)
          const cached = cache?.put({
            manifest: ready,
            hash: built.hash,
            entryHash: built.entryHash,
            ...(resolved.entryPath === undefined ? {} : { sourcePath: resolved.entryPath }),
          })
          const includeManifest = record.includeManifest === true ||
            (!resolved.fromFiles || cached === undefined)
          return {
            ...(cached === undefined ? {} : { buildId: cached.buildId }),
            ...(includeManifest ? { manifest: ready } : {}),
            id: ready.id,
            hash: built.hash,
            entryHash: built.entryHash,
            builtWith: built.builtWith,
            mount: ready.mount,
            files: ready.files.map((item) => item.path),
            ...(resolved.entryPath === undefined ? {} : { entryPath: resolved.entryPath }),
            note: cached !== undefined
              ? "Pass buildId to try_extension to dry-run or to install_extension to deploy."
              : "Pass this manifest to install_extension to deploy it.",
          }
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

interface ResolvedSources {
  readonly entry: string
  readonly files?: readonly ArtifactFile[]
  readonly fromFiles: boolean
  readonly entryPath?: string
  readonly sourceInputs: readonly string[]
}

async function resolveBuildSources(
  record: Record<string, unknown>,
  fs: FsService | undefined,
): Promise<ResolvedSources> {
  const hasEntry = record.entry !== undefined
  const hasEntryPath = record.entryPath !== undefined
  if (hasEntry && hasEntryPath) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "provide either entryPath (workspace file) or entry (inline text), not both",
    )
  }
  if (!hasEntry && !hasEntryPath) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "build_extension requires entryPath (preferred) or inline entry",
    )
  }
  if (record.files !== undefined && record.filePaths !== undefined) {
    throw new HarnessError(
      HarnessErrorCode.INVALID_INPUT,
      "provide either filePaths or inline files, not both",
    )
  }

  const sourceInputs: string[] = []
  let entry: string
  let entryPath: string | undefined
  if (hasEntryPath) {
    if (typeof record.entryPath !== "string" || record.entryPath.trim().length === 0) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "entryPath must be a non-empty workspace path",
      )
    }
    if (fs === undefined) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "entryPath requires the fs service; mount fs or pass inline entry text",
      )
    }
    entryPath = record.entryPath.trim()
    entry = await fs.readTextFile(entryPath)
    sourceInputs.push(entryPath)
  } else {
    entry = record.entry as string
  }

  let files: ArtifactFile[] | undefined
  if (record.filePaths !== undefined) {
    if (!Array.isArray(record.filePaths)) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "filePaths must be an array of { path, sourcePath } objects",
      )
    }
    if (fs === undefined) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        "filePaths requires the fs service; mount fs or pass inline files",
      )
    }
    files = []
    for (const item of record.filePaths) {
      if (typeof item !== "object" || item === null || Array.isArray(item)) {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          "each item in filePaths must be an object with path and sourcePath",
        )
      }
      const pair = item as Record<string, unknown>
      if (typeof pair.path !== "string" || pair.path.trim().length === 0) {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          "filePaths[].path must be a non-empty relative artifact path",
        )
      }
      if (typeof pair.sourcePath !== "string" || pair.sourcePath.trim().length === 0) {
        throw new HarnessError(
          HarnessErrorCode.INVALID_INPUT,
          "filePaths[].sourcePath must be a non-empty workspace path",
        )
      }
      const srcPath = pair.sourcePath.trim()
      const content = await fs.readTextFile(srcPath)
      files.push({ path: pair.path.trim(), content })
      sourceInputs.push(srcPath)
    }
  }

  return {
    entry,
    ...(files === undefined ? {} : { files }),
    fromFiles: hasEntryPath,
    ...(entryPath === undefined ? {} : { entryPath }),
    sourceInputs,
  }
}

const BUILD_DESCRIPTION =
  "Build an extension deployment manifest from workspace files (entryPath/filePaths via ctx.fs, " +
  "preferred to avoid re-sending full source) or inline text (entry/files). Validates portability, " +
  "normalizes the bundle, computes the tree hash, and caches a short buildId for try_extension " +
  "and install_extension. Building has no side effects and needs no approval."

const BUILD_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "Lowercase identifier: ^[a-z][a-z0-9_-]{0,63}$." },
    purpose: { type: "string", description: "What the extension is for (at most 200 chars)." },
    needs: {
      type: "string",
      description:
        "Plain-language explanation of what the extension needs and does, shown on the approval card (at most 400 chars).",
    },
    entryPath: {
      type: "string",
      description:
        "Preferred: workspace path to the JavaScript module (mod.js), read via ctx.fs. Mutually exclusive with entry.",
    },
    filePaths: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside the artifact tree." },
          sourcePath: { type: "string", description: "Workspace path to read via ctx.fs." },
        },
        required: ["path", "sourcePath"],
        additionalProperties: false,
      },
      description:
        "Auxiliary files read from the workspace via ctx.fs and stored for ctx.artifact(path). Mutually exclusive with files.",
    },
    entry: {
      type: "string",
      description:
        "Inline JavaScript module text (mod.js) fallback when not building from entryPath.",
    },
    files: {
      type: "array",
      items: {
        type: "object",
        properties: {
          path: { type: "string", description: "Relative path inside the tree." },
          content: { type: "string", description: "Text of the file." },
        },
        required: ["path", "content"],
        additionalProperties: false,
      },
      description:
        "Other inline files of the tree, read by the artifact through ctx.artifact(path).",
    },
    provides: { type: "array", items: { type: "string" }, description: "Services it publishes." },
    consumes: { type: "array", items: { type: "string" }, description: "Services it injects." },
    effects: { type: "array", items: { type: "string" }, description: "Observed effects." },
    capabilities: {
      type: "object",
      description: "Optional legacy capability declaration; prefer needs in plain language.",
    },
    version: { type: "string", description: "Author's version label." },
    mount: {
      type: "string",
      enum: ["session", "profile"],
      description:
        "Single mount level for this extension: session (default) once per conversation, or " +
        "profile once per process on the HTTP surface. Keys are not shared across mount levels.",
    },
    target: { type: "string", enum: ["es2022", "esnext"], description: "Output language level." },
    includeManifest: {
      type: "boolean",
      description: "If true, also include the full manifest object when building from entryPath.",
    },
  },
  required: ["id", "purpose"],
  additionalProperties: false,
} as const
