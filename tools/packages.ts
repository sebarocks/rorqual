/**
 * El mapa de paquetes de la familia (D313, `distribucion.md` §1).
 *
 * Es la fuente única para el chequeo de versión y para el build npm: si un paquete entra o sale del
 * mapa, se cambia aquí y los dos tools lo ven. `jsr` y `npm` dicen a qué registros va cada uno; las
 * ausencias son deliberadas y las explica `distribucion.md` §5.
 */

/** Un paquete del mapa y los registros en los que se publica. */
export interface PackageSpec {
  /** Directorio del paquete, relativo a la raíz del repositorio. */
  readonly dir: string
  /** Nombre publicado. */
  readonly name: string
  /** Si publica en JSR. */
  readonly jsr: boolean
  /** Si publica en npm. */
  readonly npm: boolean
  /** Dependencias npm de runtime, con la versión exacta de la familia. */
  readonly npmDependencies?: Readonly<Record<string, string>>
  /** Dependencias npm opcionales (instaladas por defecto, no bloquean plataformas sin ellas). */
  readonly npmOptionalDependencies?: Readonly<Record<string, string>>
  /** Subpaths de `exports` además de `"."`. */
  readonly subpaths?: readonly string[]
  /** Si el paquete aporta un `bin` de npm. */
  readonly bin?: Readonly<Record<string, string>>
}

const V = "0.2.1"

/**
 * Los paquetes del mapa, en orden de dependencias: un paquete solo depende de los anteriores, así
 * que este orden es también el del build npm y el del release.
 */
export const PACKAGES: readonly PackageSpec[] = Object.freeze([
  Object.freeze({ dir: "stroma/packages/core", name: "@rorqual/stroma", jsr: true, npm: true }),
  Object.freeze({
    dir: "rorqual",
    name: "@rorqual/harness",
    jsr: true,
    npm: true,
    npmDependencies: { "@rorqual/stroma": V },
  }),
  Object.freeze({
    dir: "launcher",
    name: "@rorqual/launcher",
    jsr: true,
    npm: true,
    npmDependencies: { "@rorqual/harness": V },
  }),
  Object.freeze({
    dir: "sandbox",
    name: "@rorqual/sandbox",
    jsr: true,
    npm: true,
    npmDependencies: { "@rorqual/harness": V },
  }),
  Object.freeze({
    dir: "plugins/providers",
    name: "@rorqual/providers",
    jsr: true,
    npm: true,
    npmDependencies: { "@rorqual/harness": V },
    subpaths: ["./openai", "./openrouter", "./anthropic", "./google"],
  }),
  Object.freeze({
    dir: "platforms/deno",
    name: "@rorqual/platform-deno",
    jsr: true,
    npm: false,
  }),
  Object.freeze({
    dir: "platforms/node",
    name: "@rorqual/platform-node",
    jsr: false,
    npm: true,
    npmDependencies: { "@rorqual/harness": V },
  }),
  Object.freeze({
    dir: "platforms/bun",
    name: "@rorqual/platform-bun",
    jsr: false,
    npm: true,
    npmDependencies: { "@rorqual/platform-node": V, "@rorqual/harness": V },
  }),
  Object.freeze({
    dir: "web/ui",
    name: "@rorqual/webui",
    jsr: true,
    npm: true,
    subpaths: ["./client", "./themes", "./markdown", "./widgets"],
  }),
  Object.freeze({
    dir: "web/basic",
    name: "@rorqual/web-basic",
    jsr: true,
    npm: true,
    npmDependencies: { "@rorqual/webui": V },
  }),
  Object.freeze({
    dir: "web/a2ui",
    name: "@rorqual/web-a2ui",
    jsr: true,
    npm: true,
    npmDependencies: { "@rorqual/webui": V },
  }),
  Object.freeze({
    dir: "hosts/deno",
    name: "@rorqual/harness-deno",
    jsr: true,
    npm: false,
    subpaths: ["./bin"],
  }),
  Object.freeze({
    dir: "hosts/node",
    name: "@rorqual/harness-node",
    jsr: false,
    npm: true,
    npmDependencies: {
      "@rorqual/launcher": V,
      "@rorqual/harness": V,
      "@rorqual/platform-node": V,
      "@rorqual/platform-bun": V,
      "@rorqual/sandbox": V,
      "@rorqual/providers": V,
      "@rorqual/webui": V,
      "@rorqual/web-basic": V,
      "@rorqual/web-a2ui": V,
    },
    npmOptionalDependencies: {
      "@microsoft/mxc-sdk": "^1.2.0",
    },
    subpaths: ["./bun"],
    bin: { rorqual: "dist/bin.js", "rorqual-bun": "dist/bin-bun.js" },
  }),
])

/** Los paquetes que publican en npm, en orden de build. */
export const NPM_PACKAGES: readonly PackageSpec[] = PACKAGES.filter((spec) => spec.npm)

/** Los paquetes que publican en JSR, en orden de publicación. */
export const JSR_PACKAGES: readonly PackageSpec[] = PACKAGES.filter((spec) => spec.jsr)

/** La versión de la familia. */
export const FAMILY_VERSION = V

/** Repositorio canónico de la familia; npm exige esta URL para la procedencia. */
export const FAMILY_REPOSITORY = "git+https://github.com/sebarocks/rorqual.git"
