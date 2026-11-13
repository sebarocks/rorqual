/**
 * Validador puro de los invariantes de arranque de la superficie (modo-serve.md, §7; D179).
 *
 * No ejecuta nada: recibe la composición como dato —rutas, `pipeline`, interceptores montados
 * y hechos del bind— y devuelve la lista de problemas, vacía cuando la composición es válida.
 * Cada problema nombra la key o el campo que falla. El carrier y la composición lo usan para
 * no arrancar; los tests lo ejercitan sin socket.
 */
import type { HttpAccess, HttpFacts, HttpSurfaceRoute } from "./contracts.ts"

/** Entrada de la composición a validar, como valor (§6). */
export interface SurfaceCompositionInput {
  readonly routes: readonly HttpSurfaceRoute[]
  /**
   * Orden de admisión. Admite el nombre corto del documento (`trust`, `identity`, …) o la
   * key completa (`http.trust`, …): ambas nombran el mismo eslabón.
   */
  readonly pipeline: readonly string[]
  /** Interceptores montados, con la misma regla de nombres que `pipeline`. */
  readonly interceptors: readonly string[]
  /** `http.wire` montado. Obligatorio (§7, regla 5). */
  readonly hasWire: boolean
  /** `http.trust` montado. Siempre, por la decisión A (§7, regla 6). */
  readonly hasTrust: boolean
  /** Hechos del bind: literal y puerto. */
  readonly facts: HttpFacts
  /** `trustedHosts` declarados por la composición. */
  readonly trustedHosts: readonly string[]
  /** `identity.none` montado: exige loopback y fence (§7, regla 8). */
  readonly identityNone?: boolean
  /** Nº de fallbacks registrados; debe ser 0 o 1 (§7, regla 9). */
  readonly fallbackCount?: number
  /** Paths de upgrade registrados; uno por path (§7, regla 9). */
  readonly upgradePaths?: readonly string[]
}

/**
 * Declara si una ruta tiene un `access` válido.
 *
 * En tiempo de ejecución un llamador puede registrar una ruta sin `access` (o con uno
 * mal formado) aunque el tipo lo prohíba: esta comprobación es la que convierte la
 * declaración total (§4.2, regla 1) en arranque, no solo en tipo.
 */
export function hasValidAccess(access: unknown): access is HttpAccess {
  if (access === "public" || access === "principal") return true
  return typeof access === "object" && access !== null &&
    typeof (access as { policy?: unknown }).policy === "string" &&
    (access as { policy: string }).policy.length > 0
}

/**
 * Comprueba una ruta en el registro; lanza nombrándola si no declara `access`.
 *
 * El carrier lo llama en `register`: sin declaración no se registra (§7, regla 2).
 */
export function assertSurfaceRoute(route: HttpSurfaceRoute): void {
  if (!hasValidAccess(route.access)) {
    throw new Error(
      `HTTP route ${route.method} ${route.path} declares no access: access is required`,
    )
  }
  if (typeof route.method !== "string" || route.method.length === 0) {
    throw new Error(`HTTP route at ${route.path} declares no method`)
  }
  if (typeof route.path !== "string" || !route.path.startsWith("/")) {
    throw new Error(`HTTP route ${route.method} declares no absolute path`)
  }
}

/** Nombre corto del eslabón: `http.trust` y `trust` nombran el mismo. */
function shortName(name: string): string {
  return name.startsWith("http.") ? name.slice("http.".length) : name
}

/** Si el literal nombra loopback: `127/8`, `::1`, `localhost` o sus formas mapeadas. */
export function isLoopbackHost(host: string): boolean {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
  if (bare === "localhost" || bare === "::1" || bare === "::ffff:127.0.0.1") return true
  const mapped = bare.startsWith("::ffff:") ? bare.slice("::ffff:".length) : bare
  return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(mapped)
}

/** Si el literal es wildcard: expone todos los interfaces a la vez. */
export function isWildcardHost(host: string): boolean {
  const bare = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host
  return bare === "*" || bare === "::" || bare === "0.0.0.0" || bare === "::ffff:0.0.0.0"
}

/**
 * Si una entrada de `trustedHosts` está mal formada.
 *
 * La entrada es una autoridad (`host` o `host:port`): sin esquema, sin path, sin espacios.
 * Una entrada mal formada no llega a atender (§9.1, regla 4 del fence).
 */
function isMalformedTrustedHost(entry: string): boolean {
  if (entry.length === 0 || /\s/.test(entry) || entry.includes("://") || entry.includes("/")) {
    return true
  }
  const host = entry.startsWith("[") ? entry.slice(1, entry.indexOf("]")) : entry.split(":")[0]
  return host.length === 0
}

/**
 * Valida la composición completa contra los invariantes §7.
 *
 * Devuelve los problemas en orden determinista; una lista vacía significa que la
 * composición puede arrancar. No lanza: el llamador decide si el error nombra una key
 * (arranque) o se reporta como lista.
 */
export function validateSurfaceComposition(
  input: SurfaceCompositionInput,
): readonly string[] {
  const problems: string[] = []
  const pipeline = input.pipeline.map(shortName)
  const interceptors = input.interceptors.map(shortName)

  // Regla 2 y 9 (rutas): declaración total y unicidad de método+path.
  const seenRoutes = new Set<string>()
  for (const route of input.routes) {
    if (!hasValidAccess(route.access)) {
      problems.push(
        `route ${route.method} ${route.path} declares no access: access is required`,
      )
    }
    const routeKey = `${route.method} ${route.path}`
    if (seenRoutes.has(routeKey)) {
      problems.push(`duplicate route ${routeKey}: method and path must be unique`)
    }
    seenRoutes.add(routeKey)
    // Regla 3: una ruta principal o con policy exige identidad y acceso en el pipeline.
    if (
      route.access === "principal" || (typeof route.access === "object" && route.access !== null)
    ) {
      if (!pipeline.includes("identity")) {
        problems.push(
          `route ${routeKey} requires http.identity in pipeline: access is not public`,
        )
      }
      if (!pipeline.includes("access")) {
        problems.push(
          `route ${routeKey} requires http.access in pipeline: access is not public`,
        )
      }
    }
  }

  // Regla 4: pipeline e interceptores montados coinciden en ambas direcciones.
  for (const name of pipeline) {
    if (!interceptors.includes(name)) {
      problems.push(`pipeline names http.${name} but no interceptor is mounted for it`)
    }
  }
  for (const name of interceptors) {
    if (!pipeline.includes(name)) {
      problems.push(`interceptor http.${name} is mounted but missing from pipeline`)
    }
  }

  // Regla 5: el formato de la respuesta es contrato.
  if (!input.hasWire) problems.push("http.wire is required: the response format is contract")

  // Regla 6 (decisión A): el fence se monta siempre.
  if (!input.hasTrust) problems.push("http.trust is always mounted: bind does not enable it")

  // Regla 7: bind no loopback exige trustedHosts no vacíos.
  const { host } = input.facts
  if (isWildcardHost(host)) {
    problems.push(`bind host ${host} is wildcard: the operator must choose a concrete literal`)
  } else if (!isLoopbackHost(host) && input.trustedHosts.length === 0) {
    problems.push(
      `bind host ${host} is not loopback: trustedHosts must not be empty`,
    )
  }

  // Regla 8: identity.none exige loopback y fence.
  if (input.identityNone === true) {
    if (!isLoopbackHost(host)) {
      problems.push("identity.none requires a loopback bind: it is a development plugin")
    }
    if (!input.hasTrust) {
      problems.push("identity.none requires http.trust: fence is always mounted")
    }
  }

  // Regla 9 (fallback y upgrades): un solo fallback y un upgrade por path.
  if ((input.fallbackCount ?? 0) > 1) {
    problems.push("more than one fallback registered: there is a single fallback seat")
  }
  const seenUpgrades = new Set<string>()
  for (const path of input.upgradePaths ?? []) {
    if (seenUpgrades.has(path)) {
      problems.push(`duplicate upgrade path ${path}: one upgrade per path`)
    }
    seenUpgrades.add(path)
  }

  // Fence: trustedHosts se valida al arrancar (§9.1).
  for (const entry of input.trustedHosts) {
    if (isMalformedTrustedHost(entry)) {
      problems.push(`trustedHosts entry ${JSON.stringify(entry)} is malformed`)
    }
  }

  return problems
}
