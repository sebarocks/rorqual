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
  summarizeCapabilities,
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
  // El escaneo no vio la capacidad; tampoco puede afirmar su ausencia (A1).
  assertEquals(report.network, { value: "none", state: "unverified" })
  assertEquals(report.timers, { value: false, state: "unverified" })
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

Deno.test("un fuente limpio deja las ausencias unverified", () => {
  const report = analyzeSource(SOURCE)
  // Una ausencia no es una observación: el escaneo no puede probar que no ocurre (A1).
  assertEquals(report.network, { value: "none", state: "unverified" })
  assertEquals(report.timers, { value: false, state: "unverified" })
  assertEquals(report.fs, { value: false, state: "unverified" })
  assertEquals(report.shell, { value: false, state: "unverified" })
  assertEquals(report.hooks, { value: [], state: "unverified" })
  assertEquals(report.globals, { value: [], state: "unverified" })
})

Deno.test("el análisis solo marca verified lo que encuentra (tabla de A1)", () => {
  const direct = analyzeSource(`
    export const component = {
      apply: async function* (ctx) {
        yield ctx.fs.readTextFile("a")
      },
    }
  `)
  assertEquals(direct.fs, { value: true, state: "verified" })

  const network = analyzeSource(`
    export const component = {
      apply: async function* () {
        const response = await fetch("https://example.test")
      },
    }
  `)
  assertEquals(network.network, { value: "direct", state: "verified" })

  // El destructuring y el acceso computado no se ven, y el informe no afirma su ausencia.
  for (
    const source of [
      "const { fs } = ctx\n",
      'const fs = ctx["fs"]\n',
      "const x = `${Deno.cwd()}`\n",
      "const x = `${await fetch(u)}`\n",
    ]
  ) {
    const report = analyzeSource(source)
    assertEquals(report.fs.state, "unverified", `fs de ${JSON.stringify(source)}`)
    assertEquals(report.network.state, "unverified", `network de ${JSON.stringify(source)}`)
    assertEquals(report.globals.state, "unverified", `globals de ${JSON.stringify(source)}`)
  }

  const computedNetwork = analyzeSource("const x = `${await fetch(u)}`\n")
  assertEquals(computedNetwork.network, { value: "none", state: "unverified" })
  const globalsTemplate = analyzeSource("const x = `${Deno.cwd()}`\n")
  assertEquals(globalsTemplate.globals, { value: [], state: "unverified" })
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

Deno.test("la fusión deja mandar a lo declarado sobre una ausencia no observada (A1)", () => {
  const declared: CapabilityReport = {
    ...unverifiedReport(),
    fs: { value: true, state: "declared" },
  }
  // El escaneo no vio `ctx.fs`: no puede afirmar su ausencia, así que lo declarado manda.
  const merged = mergeCapabilityReports(declared, analyzeSource(SOURCE))
  assertEquals(merged.fs, { value: true, state: "declared" })
  // Si el escaneo lo vio, lo observado manda aunque el autor declarara otra cosa.
  const seen = mergeCapabilityReports(declared, analyzeSource("ctx.fs.readTextFile('a')\n"))
  assertEquals(seen.fs, { value: true, state: "verified" })
})

Deno.test("el resumen de capacidades dice valor y estado de cada campo", () => {
  const text = summarizeCapabilities(analyzeSource(SOURCE))
  assertEquals(
    text,
    "network: none (unverified) · timers: false (unverified) · fs: false (unverified) · " +
      "shell: false (unverified) · hooks: [] (unverified) · globals: [] (unverified)",
  )
  const seen = summarizeCapabilities(analyzeSource("ctx.fs.readTextFile('a')\n"))
  assertEquals(seen.includes("fs: true (verified)"), true)
})
