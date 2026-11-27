/**
 * Builder de autoría y análisis de capacidades del bundle (M16.3, D159, D160).
 *
 * El builder es un **puerto** (`BuilderPort`): el Creator inyecta uno y el runtime de producción no
 * monta ninguno. Aquí vive la implementación de referencia, sin dependencias externas, porque el
 * artefacto de esta fase es un único módulo y el lint ya prohíbe todo lo que habría que inlinear: no
 * queda nada que empaquetar. Un bundler real (esbuild, rolldown, wasm) puede sustituirla más adelante
 * sin cambiar el contrato (P19).
 *
 * **Determinismo.** El hash es el del contenido del bundle normalizado (D113): no depende del host,
 * del orden de un grafo ni de la hora. Misma entrada, misma versión de builder y mismo target
 * producen el mismo `hash` en Deno, Node y Bun; la normalización quita la diferencia que sí importa
 * —un salto final de más— para que el mismo fuente aprobado dos veces sea el mismo artefacto.
 *
 * **Análisis.** Es estático y **no exhaustivo**, y el informe lo dice con sus tres estados (D160): lo
 * que el escaneo **encontró** es `verified` —no la ausencia, que un escaneo de texto no puede
 * probar—, lo que el autor declaró y el escaneo no observó es `declared`, y lo que no se observó ni
 * se declaró es `unverified`. La tarjeta nunca puede decir «este artefacto no hace red»; dice qué se
 * observó y qué no.
 */
import type {
  BuilderPort,
  BuildInput,
  BuildOutput,
  CapabilityReport,
  CapabilityState,
  CapabilityValue,
} from "../contracts.ts"
import { HarnessError, HarnessErrorCode } from "../errors.ts"
import { ARTIFACT_ENTRY, artifactTreeHash, readArtifactTree } from "./artifact-tree.ts"
import {
  checkSource,
  contentVersion,
  EXTENSION_MAX_KEYS,
  maskNonCode,
  readSource,
} from "./extension-source.ts"
import { EXTENSION_BUNDLE_MAX_BYTES } from "./extension-manifest.ts"

/**
 * Identidad del builder de referencia: herramienta y versión.
 *
 * Entra en el descriptor (`builtWith`) y en el manifiesto. Cambiarla cambia el artefacto declarado
 * aunque el bundle sea idéntico, que es lo que exige una auditoría honesta de procedencia.
 */
export const STATIC_BUILDER = "rorqual-static@1"

/** Observado por el escaneo: el valor se encontró en el código. */
function observed<T>(value: T): CapabilityValue<T> {
  return Object.freeze({ value, state: "verified" as CapabilityState })
}

/** El escaneo no puede enumerarlo: el informe no finge que sí. */
function unknown<T>(value: T): CapabilityValue<T> {
  return Object.freeze({ value, state: "unverified" as CapabilityState })
}

/**
 * Analiza el bundle y devuelve lo que el escaneo **encontró**.
 *
 * Una ausencia no es una observación: `fs: false` significa «no se vio `ctx.fs`», no «no usa el
 * sistema de archivos». Por eso los negativos quedan `unverified` y la tarjeta no promete ausencia.
 * El escaneo de identificadores se hace sobre el código con comentarios y cadenas enmascarados: una
 * descripción que mencione «fetch» no declara red. Los nombres de hook, en cambio, viven en cadenas,
 * así que se leen del texto original con una expresión que fija su forma literal.
 */
export function analyzeSource(source: string): CapabilityReport {
  const code = maskNonCode(source)
  const hookNames = readHookNames(source)
  const globals = readGlobals(code)
  // `globalThis`, `eval` y `new Function` cierran la enumeración: lo que se alcance por ahí ya no es
  // observable. Los dos primeros son además violaciones del lint, así que un artefacto instalable no
  // los lleva; el estado existe para no mentir cuando el informe se calcula antes de rechazarlo.
  const opaque = /(?<![.\w$])(globalThis|eval)\s*\(|\bnew\s+Function\b|(?<![.\w$])globalThis\b/
    .test(code)
  const network = networkOf(code)
  const timers = /(?<![.\w$])set(?:Timeout|Interval)\s*\(/.test(code)
  const fs = /(?<![.\w$])ctx\.fs\b/.test(code)
  const shell = /(?<![.\w$])ctx\.shell\b/.test(code)
  return Object.freeze({
    network: network === "none" ? unknown(network) : observed(network),
    timers: timers ? observed(timers) : unknown(timers),
    fs: fs ? observed(fs) : unknown(fs),
    shell: shell ? observed(shell) : unknown(shell),
    hooks: hookNames.unresolved || hookNames.names.length === 0
      ? unknown(hookNames.names)
      : observed(hookNames.names),
    globals: opaque || globals.length === 0 ? unknown(globals) : observed(globals),
  })
}

/**
 * Fusiona lo declarado por el autor con lo observado por el builder (D160).
 *
 * Lo observado manda: si el escaneo vio `fetch`, la tarjeta dice `verified` aunque el autor no lo
 * declarara. Lo declarado solo rellena lo que el escaneo no pudo determinar, y entonces el estado es
 * `declared`: es una afirmación del autor, no una observación.
 */
export function mergeCapabilityReports(
  declared: CapabilityReport,
  observed: CapabilityReport,
): CapabilityReport {
  return Object.freeze({
    network: mergeValue(declared.network, observed.network),
    timers: mergeValue(declared.timers, observed.timers),
    fs: mergeValue(declared.fs, observed.fs),
    shell: mergeValue(declared.shell, observed.shell),
    hooks: mergeValue(declared.hooks, observed.hooks),
    globals: mergeValue(declared.globals, observed.globals),
  })
}

function mergeValue<T>(
  declared: CapabilityValue<T>,
  observed: CapabilityValue<T>,
): CapabilityValue<T> {
  if (observed.state === "verified") return observed
  if (declared.state === "unverified") return observed
  return Object.freeze({ value: declared.value, state: "declared" as CapabilityState })
}

/**
 * Línea legible con el informe completo que muestra la tarjeta y guarda la aprobación.
 *
 * Cada campo lleva su valor y su estado; una ausencia dice `unverified`, porque el escaneo no la vio
 * y la tarjeta no puede afirmarla.
 */
export function summarizeCapabilities(report: CapabilityReport): string {
  return [
    `network: ${report.network.value} (${report.network.state})`,
    `timers: ${report.timers.value} (${report.timers.state})`,
    `fs: ${report.fs.value} (${report.fs.state})`,
    `shell: ${report.shell.value} (${report.shell.state})`,
    `hooks: ${JSON.stringify(report.hooks.value)} (${report.hooks.state})`,
    `globals: ${JSON.stringify(report.globals.value)} (${report.globals.state})`,
  ].join(" · ")
}

/**
 * Informe que acompaña a una tarjeta y a la aprobación durable: lo observado, completado con lo
 * declarado.
 *
 * Es el mismo por los dos canales de instalación (la tool del agente y `profile --install`) para que
 * la aprobación no dependa de por dónde entró el manifiesto (D160).
 */
export function capabilityReportFor(
  entry: string,
  declared?: CapabilityReport,
): CapabilityReport {
  const observed = analyzeSource(entry)
  return declared === undefined ? observed : mergeCapabilityReports(declared, observed)
}

/**
 * Builder de referencia: valida, normaliza y calcula la identidad del árbol.
 *
 * No empaqueta porque no hay nada que empaquetar: el lint prohíbe imports, así que un artefacto es
 * un módulo autocontenido. Los `files` del autor son los demás archivos del árbol y se validan con
 * el mismo lector que la instalación: el builder no acepta un asset que el montaje rechazaría. Con
 * `link: "inline"` no hay especificadores que resolver, así que `externals` se rechaza en vez de
 * ignorarse (D222).
 */
export const staticBuilder: BuilderPort = {
  async build(input: BuildInput): Promise<BuildOutput> {
    if (input.externals !== undefined && input.externals.length > 0) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        'externals are not supported with link "inline" (D222): the artifact cannot import',
      )
    }
    // El builder no inventa un externo que no puede resolver: el artefacto no importa nada.
    const entry = readSource(input.entry, EXTENSION_BUNDLE_MAX_BYTES)
    const violations = checkSource(entry)
    if (violations.length > 0) {
      throw new HarnessError(
        HarnessErrorCode.INVALID_INPUT,
        `the bundle is not portable: ${violations.join("; ")}`,
      )
    }
    const bundle = normalize(entry)
    const tree = readArtifactTree({
      files: [{ path: ARTIFACT_ENTRY, content: bundle }, ...(input.files ?? [])],
    })
    const [hash, entryHash, sourceHash] = await Promise.all([
      artifactTreeHash(tree),
      contentVersion(bundle),
      contentVersion(entry),
    ])
    return Object.freeze({
      bundle,
      files: Object.freeze(tree.files.filter((file) => file.path !== ARTIFACT_ENTRY)),
      hash,
      entryHash,
      sourceHash,
      builtWith: STATIC_BUILDER,
      capabilities: analyzeSource(bundle),
    })
  },
}

/**
 * Normaliza el bundle: sin espacios ni saltos al final y con un único salto de cierre.
 *
 * Es la única transformación que aplica el builder de referencia, y existe para que el mismo fuente
 * escrito con o sin salto final sea el mismo artefacto: dos hashes del mismo código harían que cada
 * editor pidiera su propia aprobación.
 */
function normalize(source: string): string {
  return `${source.replace(/\s+$/, "")}\n`
}

/** Red: `direct` si toca `fetch`, `ctx` si usa el servicio `web`, `none` si no se observó. */
function networkOf(code: string): "none" | "ctx" | "direct" {
  if (/(?<![.\w$])fetch\s*\(/.test(code)) return "direct"
  if (/(?<![.\w$])ctx\.web\b/.test(code)) return "ctx"
  return "none"
}

/**
 * Nombres de hook que el artefacto observa.
 *
 * `unresolved` es `true` cuando hay una suscripción con un nombre no literal: hay hooks, pero el
 * informe no puede enumerarlos y no puede afirmar que no hay más.
 */
function readHookNames(source: string): {
  readonly names: readonly string[]
  readonly unresolved: boolean
} {
  const names = new Set<string>()
  let unresolved = false
  const literal =
    /\bevents\.(?:on|serial|parallel|waterfall)\s*\(\s*["'`]([A-Za-z][A-Za-z0-9_.:-]{0,63})["'`]/g
  for (const match of source.matchAll(literal)) {
    const name = match[1]
    if (name !== undefined) names.add(name)
  }
  const anyCall = /\bevents\.(?:on|serial|parallel|waterfall)\s*\(/g
  const literals = source.match(literal)?.length ?? 0
  const calls = source.match(anyCall)?.length ?? 0
  if (calls > literals) unresolved = true
  return {
    names: Object.freeze([...names].sort().slice(0, EXTENSION_MAX_KEYS)),
    unresolved,
  }
}

/** Globals del host que el escaneo vio; el lint los rechaza, así que documentan un rechazo. */
function readGlobals(code: string): readonly string[] {
  const labels: ReadonlyArray<readonly [RegExp, string]> = [
    [/(?<![.\w$])globalThis\b/, "globalThis"],
    [/(?<![.\w$])document\b/, "document"],
    [/(?<![.\w$])window\b/, "window"],
    [/(?<![.\w$])localStorage\b/, "localStorage"],
    [/(?<![.\w$])indexedDB\b/, "indexedDB"],
    [/(?<![.\w$])WebSocket\b/, "WebSocket"],
    [/(?<![.\w$])process\b/, "process"],
    [/(?<![.\w$])Deno\b/, "Deno"],
    [/(?<![.\w$])Bun\b/, "Bun"],
  ]
  return Object.freeze(labels.filter(([pattern]) => pattern.test(code)).map(([, label]) => label))
}
