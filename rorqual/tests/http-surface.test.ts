/**
 * Contratos de la superficie y validador de invariantes (modo-serve.md, §4.2, §4.3, §7; D179).
 *
 * El validador es puro: no abre socket ni monta componentes. Cada prueba fija una regla y
 * comprueba que el problema nombra la key o el campo que falla.
 */
import { assertEquals, assertThrows } from "@std/assert"
import {
  assertSurfaceRoute,
  hasValidAccess,
  isLoopbackHost,
  isWildcardHost,
  type SurfaceCompositionInput,
  validateSurfaceComposition,
} from "../src/http-validate.ts"
import type { HttpSurfaceRoute } from "../src/contracts.ts"

function route(
  overrides: Partial<HttpSurfaceRoute> = {},
): HttpSurfaceRoute {
  return {
    method: "GET",
    path: "/health",
    access: "public",
    handler: () => new Response("ok"),
    ...overrides,
  }
}

function composition(
  overrides: Partial<SurfaceCompositionInput> = {},
): SurfaceCompositionInput {
  return {
    routes: [route()],
    pipeline: ["trust"],
    interceptors: ["trust"],
    hasWire: true,
    hasTrust: true,
    facts: { host: "127.0.0.1", port: 8787 },
    trustedHosts: [],
    ...overrides,
  }
}

Deno.test("surface: una composición mínima válida no tiene problemas", () => {
  assertEquals(validateSurfaceComposition(composition()), [])
})

Deno.test("surface: una ruta sin access no se registra y el validador la nombra", () => {
  const broken = route({ access: undefined as unknown as HttpSurfaceRoute["access"] })
  assertEquals(hasValidAccess(broken.access), false)
  assertThrows(
    () => assertSurfaceRoute(broken),
    Error,
    "GET /health declares no access",
  )
  const problems = validateSurfaceComposition(composition({ routes: [broken] }))
  assertEquals(problems, ["route GET /health declares no access: access is required"])
})

Deno.test("surface: access con policy vacía o mal formado no es válido", () => {
  assertEquals(hasValidAccess({ policy: "" }), false)
  assertEquals(hasValidAccess({ policy: "owner" }), true)
  assertEquals(hasValidAccess("principal"), true)
  assertEquals(hasValidAccess("owner"), false)
  assertEquals(hasValidAccess(undefined), false)
})

Deno.test("surface: dos rutas con el mismo método y path son un error", () => {
  const problems = validateSurfaceComposition(
    composition({ routes: [route(), route()] }),
  )
  assertEquals(problems, ["duplicate route GET /health: method and path must be unique"])
})

Deno.test("surface: una ruta principal exige identity y access en el pipeline", () => {
  const problems = validateSurfaceComposition(
    composition({ routes: [route({ access: "principal" })] }),
  )
  assertEquals(problems, [
    "route GET /health requires http.identity in pipeline: access is not public",
    "route GET /health requires http.access in pipeline: access is not public",
  ])
})

Deno.test("surface: una ruta con policy exige identity y access en el pipeline", () => {
  const problems = validateSurfaceComposition(
    composition({ routes: [route({ access: { policy: "owner" } })] }),
  )
  assertEquals(problems.length, 2)
})

Deno.test("surface: pipeline e interceptores coinciden en ambas direcciones", () => {
  const missing = validateSurfaceComposition(
    composition({ pipeline: ["trust", "limits"], interceptors: ["trust"] }),
  )
  assertEquals(missing, ["pipeline names http.limits but no interceptor is mounted for it"])

  const extra = validateSurfaceComposition(
    composition({ pipeline: ["trust"], interceptors: ["trust", "cors"] }),
  )
  assertEquals(extra, ["interceptor http.cors is mounted but missing from pipeline"])
})

Deno.test("surface: los nombres cortos y completos nombran el mismo eslabón", () => {
  assertEquals(
    validateSurfaceComposition(
      composition({ pipeline: ["http.trust"], interceptors: ["trust"] }),
    ),
    [],
  )
})

Deno.test("surface: http.wire es obligatorio", () => {
  assertEquals(validateSurfaceComposition(composition({ hasWire: false })), [
    "http.wire is required: the response format is contract",
  ])
})

Deno.test("surface: http.trust se monta siempre, también en loopback", () => {
  assertEquals(validateSurfaceComposition(composition({ hasTrust: false })), [
    "http.trust is always mounted: bind does not enable it",
  ])
})

Deno.test("surface: bind no loopback exige trustedHosts no vacíos", () => {
  const problems = validateSurfaceComposition(
    composition({ facts: { host: "192.168.1.20", port: 8787 } }),
  )
  assertEquals(problems, [
    "bind host 192.168.1.20 is not loopback: trustedHosts must not be empty",
  ])
  assertEquals(
    validateSurfaceComposition(
      composition({
        facts: { host: "192.168.1.20", port: 8787 },
        trustedHosts: ["app.example"],
      }),
    ),
    [],
  )
})

Deno.test("surface: bind wildcard no arranca y nombra el host", () => {
  for (const host of ["0.0.0.0", "::", "*"]) {
    assertEquals(isWildcardHost(host), true)
    assertEquals(
      validateSurfaceComposition(composition({ facts: { host, port: 8787 } })),
      [`bind host ${host} is wildcard: the operator must choose a concrete literal`],
    )
  }
})

Deno.test("surface: identity.none exige loopback y fence", () => {
  const nonLoopback = validateSurfaceComposition(
    composition({
      facts: { host: "192.168.1.20", port: 8787 },
      trustedHosts: ["app.example"],
      identityNone: true,
    }),
  )
  assertEquals(nonLoopback, [
    "identity.none requires a loopback bind: it is a development plugin",
  ])

  const noFence = validateSurfaceComposition(
    composition({ hasTrust: false, identityNone: true }),
  )
  assertEquals(noFence, [
    "http.trust is always mounted: bind does not enable it",
    "identity.none requires http.trust: fence is always mounted",
  ])
})

Deno.test("surface: un solo fallback y un upgrade por path", () => {
  assertEquals(
    validateSurfaceComposition(composition({ fallbackCount: 2 })),
    ["more than one fallback registered: there is a single fallback seat"],
  )
  assertEquals(
    validateSurfaceComposition(
      composition({ upgradePaths: ["/ws", "/ws"] }),
    ),
    ["duplicate upgrade path /ws: one upgrade per path"],
  )
})

Deno.test("surface: una entrada mal formada de trustedHosts no llega a atender", () => {
  const problems = validateSurfaceComposition(
    composition({ trustedHosts: ["https://app.example/ui", ""] }),
  )
  assertEquals(problems, [
    'trustedHosts entry "https://app.example/ui" is malformed',
    'trustedHosts entry "" is malformed',
  ])
})

Deno.test("surface: loopback cubre 127/8, ::1 y localhost", () => {
  for (const host of ["127.0.0.1", "127.0.0.5", "::1", "localhost", "::ffff:127.0.0.1"]) {
    assertEquals(isLoopbackHost(host), true, host)
  }
  for (const host of ["192.168.1.20", "10.0.0.1", "::2", "example.com"]) {
    assertEquals(isLoopbackHost(host), false, host)
  }
})
