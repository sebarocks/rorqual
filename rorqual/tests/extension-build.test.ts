/**
 * Pruebas del builder de autoría y del análisis de capacidades (M16.3, D159, D160).
 *
 * Fijan lo que el contrato promete: un hash de contenido determinista que no depende del host, una
 * normalización que evita dos artefactos para el mismo fuente, y un informe que distingue lo
 * observado de lo declarado y de lo que el escaneo no puede enumerar.
 */
import { assertEquals, assertRejects } from "@std/assert"
import {
  analyzeSource,
  artifactTreeHash,
  type CapabilityReport,
  contentVersion,
  HarnessError,
  mergeCapabilityReports,
  readArtifactTree,
  STATIC_BUILDER,
  staticBuilder,
  unverifiedReport,
} from "../mod.ts"

const SOURCE =
  "export const component = { inject: [], provide: [], apply: async function* () {} }\n"

Deno.test("el análisis observa red directa, timers, fs, shell y hooks", () => {
  const report = analyzeSource(`
    export const component = {
      apply: async function* (ctx) {
        const response = await fetch("https://example.test")
        setTimeout(() => {}, 10)
        await ctx.fs.read("a.txt")
        ctx.shell.run({ command: "ls" })
        yield ctx.events.on("tools.pre_execute", (event) => event)
        yield ctx.events.serial("capability.operation", {})
      },
    }
  `)
  assertEquals(report.network, { value: "direct", state: "verified" })
  assertEquals(report.timers, { value: true, state: "verified" })
  assertEquals(report.fs, { value: true, state: "verified" })
  assertEquals(report.shell, { value: true, state: "verified" })
  assertEquals(report.hooks, {
    value: ["capability.operation", "tools.pre_execute"],
    state: "verified",
  })
})

Deno.test("una descripción que menciona fetch no declara red", () => {
  const report = analyzeSource(`// usa fetch y setTimeout cuando haga falta\n${SOURCE}`)
  assertEquals(report.network, { value: "none", state: "verified" })
  assertEquals(report.timers, { value: false, state: "verified" })
})

Deno.test("ctx.web se informa como red por servicio", () => {
  const report = analyzeSource(`
    export const component = {
      apply: async function* (ctx) {
        yield ctx.web.fetch({ url: "https://example.test" })
      },
    }
  `)
  assertEquals(report.network, { value: "ctx", state: "verified" })
})

Deno.test("un hook con nombre dinámico queda unverified", () => {
  const report = analyzeSource(`
    export const component = {
      apply: async function* (ctx, config) {
        yield ctx.events.on(config.name, (event) => event)
      },
    }
  `)
  assertEquals(report.hooks, { value: [], state: "unverified" })
})

Deno.test("globalThis deja los globals unverified", () => {
  const report = analyzeSource(`
    export const component = {
      apply: async function* () {
        const reach = (globalThis as never as { x?: unknown }).x
      },
    }
  `)
  assertEquals(report.globals, { value: ["globalThis"], state: "unverified" })
})

Deno.test("un fuente limpio deja los negativos observados", () => {
  const report = analyzeSource(SOURCE)
  assertEquals(report.network, { value: "none", state: "verified" })
  assertEquals(report.timers, { value: false, state: "verified" })
  assertEquals(report.fs, { value: false, state: "verified" })
  assertEquals(report.shell, { value: false, state: "verified" })
  assertEquals(report.hooks, { value: [], state: "verified" })
  assertEquals(report.globals, { value: [], state: "verified" })
})

Deno.test("el builder normaliza el salto final y es determinista", async () => {
  const once = await staticBuilder.build({ entry: SOURCE })
  const twice = await staticBuilder.build({ entry: SOURCE })
  assertEquals(once, twice)
  assertEquals(once.bundle, SOURCE)
  assertEquals(once.builtWith, STATIC_BUILDER)
  // El mismo fuente sin salto final es el mismo artefacto: un hash por editor rompería la
  // aprobación durable.
  const withoutNewline = await staticBuilder.build({ entry: SOURCE.trimEnd() })
  assertEquals(withoutNewline.hash, once.hash)
  // La procedencia sí distingue el archivo de entrada: el `hash` identifica el artefacto y el
  // `sourceHash` las fuentes exactas que se pasaron.
  assertEquals(withoutNewline.sourceHash, await contentVersion(SOURCE.trimEnd()))
})

Deno.test("el builder da la raíz del árbol y el hash de la entrada", async () => {
  const output = await staticBuilder.build({ entry: SOURCE })
  // La entrada sigue siendo el bundle: `entryHash` es su hash de contenido.
  assertEquals(output.entryHash, "5588153b5803ee30")
  assertEquals(output.entryHash, await contentVersion(SOURCE))
  assertEquals(output.sourceHash, await contentVersion(SOURCE))
  // La identidad del artefacto es la raíz del árbol, no el hash del módulo.
  assertEquals(
    output.hash,
    await artifactTreeHash(readArtifactTree({
      files: [{ path: "mod.js", content: output.bundle }],
    })),
  )
  assertEquals(output.files, [])
})

Deno.test("el builder rechaza lo no portable y los externals", async () => {
  const notPortable = await assertRejects(
    () => staticBuilder.build({ entry: "const fs = await import('node:fs')\n" }),
    HarnessError,
  )
  assertEquals(notPortable.code, "invalid_input")
  assertEquals(notPortable.message.includes("not portable"), true)

  const external = await assertRejects(
    () => staticBuilder.build({ entry: SOURCE, externals: ["react"] }),
    HarnessError,
  )
  assertEquals(external.code, "invalid_input")
  assertEquals(external.message.includes("externals"), true)
})

Deno.test("el builder incluye los archivos del árbol en la identidad", async () => {
  const withAsset = await staticBuilder.build({
    entry: SOURCE,
    files: [{ path: "assets/logo.svg", content: "<svg/>\n" }],
  })
  const withoutAsset = await staticBuilder.build({ entry: SOURCE })
  assertEquals(withAsset.files.map((file) => file.path), ["assets/logo.svg"])
  assertEquals(withAsset.hash === withoutAsset.hash, false)
  // Un asset que el lector del árbol rechazaría no se construye.
  const bad = await assertRejects(
    () =>
      staticBuilder.build({
        entry: SOURCE,
        files: [{ path: "../escape.svg", content: "x" }],
      }),
    HarnessError,
  )
  assertEquals(bad.code, "invalid_input")
})

Deno.test("la fusión respeta lo observado y marca lo declarado", () => {
  const declared: CapabilityReport = {
    network: { value: "none", state: "declared" },
    timers: { value: true, state: "declared" },
    fs: { value: true, state: "declared" },
    shell: { value: false, state: "unverified" },
    hooks: { value: [], state: "unverified" },
    globals: { value: [], state: "unverified" },
  }
  const observed: CapabilityReport = {
    ...unverifiedReport(),
    network: { value: "direct", state: "verified" },
    timers: { value: false, state: "unverified" },
  }
  const merged = mergeCapabilityReports(declared, observed)
  // Lo que el escaneo vio manda, aunque el autor dijera otra cosa.
  assertEquals(merged.network, { value: "direct", state: "verified" })
  // Lo que el escaneo no pudo determinar y el autor declaró es una afirmación, no una observación.
  assertEquals(merged.timers, { value: true, state: "declared" })
  assertEquals(merged.fs, { value: true, state: "declared" })
  assertEquals(merged.shell, { value: false, state: "unverified" })
})
