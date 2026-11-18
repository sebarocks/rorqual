/**
 * Plugin de autoría: la tool que construye un artefacto (M16.4, D159, D160).
 *
 * El builder es un **puerto** y el Creator lo inyecta; esta tool es la cara que ve el modelo. No
 * tiene efectos —construir es transformar texto— así que no pide aprobación: la decisión se toma al
 * instalar, con la tarjeta de `install_extension`, que ya muestra el hash del bundle y lo que el
 * análisis observó.
 *
 * La salida es el **manifiesto listo para instalar**: `format: "bundle"`, el bundle normalizado, la
 * procedencia con su builder y el informe de capacidades fusionado. Así el modelo no tiene que
 * reconstruir a mano los campos que el builder ya conoce, y el camino `build_extension` →
 * `install_extension` no puede desincronizarse del contrato.
 */
import type { Component } from "@stroma/core"
import type { BuilderPort, ExtensionManifest, ToolDefinition } from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { mergeCapabilityReports } from "./extension-build.ts"
import { readExtensionManifest } from "./extension-manifest.ts"

export interface AuthoringToolOptions {
  /** Builder del despliegue; el Creator pasa el de referencia si no hay otro (D168). */
  readonly builder: BuilderPort
}

/**
 * Tool `build_extension`: construye el manifiesto de despliegue de un fuente.
 *
 * Valida la entrada con el mismo lector que la instalación y vuelve a validar la salida, así que un
 * manifiesto que la tool devuelve es, por construcción, uno que `install_extension` acepta.
 */
export function authoringTools(options: AuthoringToolOptions): Component {
  if (options.builder === undefined) {
    throw new TypeError("authoringTools requires a builder port")
  }
  const builder = options.builder
  return {
    inject: ["tools"],
    provide: [],
    apply: async function* (ctx) {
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
          // Se valida como fuente para reutilizar las reglas del manifiesto (identidad, listas,
          // lint) y después el builder produce el bundle.
          const source = readExtensionManifest({ ...record, format: "source", scope: "profile" })
          const built = await builder.build({
            entry: source.entry,
            files: source.files,
            ...(record.target === "es2022" || record.target === "esnext"
              ? { target: record.target }
              : {}),
          })
          const manifest: ExtensionManifest = {
            id: source.id,
            ...(source.version === undefined ? {} : { version: source.version }),
            purpose: source.purpose,
            format: "bundle",
            link: "inline",
            scope: "profile",
            mount: source.mount,
            entry: built.bundle,
            files: [...built.files],
            provides: source.provides,
            consumes: source.consumes,
            effects: source.effects,
            deps: source.deps,
            capabilities: mergeCapabilityReports(source.capabilities, built.capabilities),
            builtWith: built.builtWith,
            ...(built.sourceHash === undefined ? {} : { sourceHash: built.sourceHash }),
            provenance: { kind: "built", inputs: [`${source.id}.js`] },
            ...(source.descriptor === undefined ? {} : { descriptor: source.descriptor }),
          }
          // El manifiesto de salida se valida con el mismo lector que lo va a aceptar.
          const ready = readExtensionManifest(manifest)
          return {
            manifest: ready,
            hash: built.hash,
            entryHash: built.entryHash,
            builtWith: built.builtWith,
            capabilities: ready.capabilities,
            note: "Pass this manifest to install_extension to deploy it.",
          }
        },
      }
      yield ctx.tools.register(tool)
    },
  }
}

const BUILD_DESCRIPTION =
  "Build the deployment manifest of an extension from its module text: validates it, bundles it, " +
  "computes the tree root and reports the capabilities the static analysis observed. Building has " +
  "no side effects and needs no approval; installing does. Returns a manifest ready for " +
  "install_extension."

const BUILD_SCHEMA = {
  type: "object",
  properties: {
    id: { type: "string", description: "Lowercase identifier: ^[a-z][a-z0-9_-]{0,63}$." },
    purpose: { type: "string", description: "What the extension is for (at most 200 chars)." },
    entry: { type: "string", description: "The JavaScript module text (mod.js)." },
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
      description: "Other files of the tree, read by the artifact through ctx.artifact(path).",
    },
    provides: { type: "array", items: { type: "string" }, description: "Services it publishes." },
    consumes: { type: "array", items: { type: "string" }, description: "Services it injects." },
    effects: { type: "array", items: { type: "string" }, description: "Observed effects." },
    deps: { type: "array", items: { type: "string" }, description: "Authoring dependencies." },
    capabilities: {
      type: "object",
      description: "Capabilities the author declares; the analysis fills in what it observed.",
    },
    version: { type: "string", description: "Author's version label." },
    mount: {
      type: "string",
      enum: ["session", "profile"],
      description:
        "Where the fiber runs: session (default) once per conversation; profile once per process on the HTTP surface.",
    },
    target: { type: "string", enum: ["es2022", "esnext"], description: "Output language level." },
  },
  required: ["id", "purpose", "entry"],
  additionalProperties: false,
} as const
