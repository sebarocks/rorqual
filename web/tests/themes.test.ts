/**
 * Pruebas del contrato de temas v2 (`dev-docs/a2ui/kit.md` §3) y del controlador `/lib/theme.js`.
 *
 * Verifica la paridad exacta entre `web/ui/lib/themes.css` y `web/ui/lib/themes.js` (6 paletas ×
 * 2 modos × 18 roles), el formato hex minúsculo, `focus === accent`, procedencia obligatoria,
 * invariantes de contraste WCAG/kit y el modo reactivo `system` de `theme.js`.
 */
import { assert, assertEquals } from "@std/assert"
import { THEME_IDS, THEME_ROLES } from "../ui/src/themes.ts"

interface ThemeCatalogRaw {
  readonly contract: number
  readonly version: string
  readonly roles: readonly string[]
  readonly themes: readonly {
    readonly id: string
    readonly name: string
    readonly official: boolean
    readonly license: string
    readonly basedOn: {
      readonly name: string
      readonly author: string
      readonly license: string
    }
    readonly tokens: {
      readonly light: Readonly<Record<string, string>>
      readonly dark: Readonly<Record<string, string>>
    }
  }[]
}

async function readSource(relative: string): Promise<string> {
  const url = new URL(relative, import.meta.url)
  const node =
    (globalThis as { readonly process?: { readonly versions?: { readonly node?: string } } })
      .process?.versions?.node
  if (node === undefined) {
    const module = await import(url.href, { with: { type: "text" } })
    return module.default as string
  }
  const { readFile } = await import("node:fs/promises")
  return await readFile(url, "utf8")
}

function loadThemesCatalog(source: string): ThemeCatalogRaw {
  const sandbox: { RORQUAL_TEMAS?: ThemeCatalogRaw } = {}
  new Function("globalThis", source)(sandbox)
  if (sandbox.RORQUAL_TEMAS === undefined) {
    throw new Error("themes.js did not publish RORQUAL_TEMAS")
  }
  return sandbox.RORQUAL_TEMAS
}

function parseThemesCss(css: string): Map<string, Record<string, string>> {
  const blocks = new Map<string, Record<string, string>>()
  const re =
    /\[data-tema="([^"]+)"\](:not\(\[data-theme="dark"\]\)|\[data-theme="dark"\])\s*\{([^}]*)\}/g
  for (const match of css.matchAll(re)) {
    const id = match[1]!
    const mode = match[2] === '[data-theme="dark"]' ? "dark" : "light"
    const body = match[3]!
    const tokens: Record<string, string> = {}
    for (const decl of body.matchAll(/--([a-z0-9-]+)\s*:\s*([^;\s]+)\s*;/g)) {
      tokens[decl[1]!] = decl[2]!
    }
    blocks.set(`${id}:${mode}`, tokens)
  }
  return blocks
}

function relativeLuminance(hex: string): number {
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a)
  const l2 = relativeLuminance(b)
  const [hi, lo] = l1 >= l2 ? [l1, l2] : [l2, l1]
  return (hi + 0.05) / (lo + 0.05)
}

Deno.test("themes v2: paridad exacta entre themes.css y themes.js e invariantes de contraste", async () => {
  const [cssText, jsText] = await Promise.all([
    readSource("../ui/lib/themes.css"),
    readSource("../ui/lib/themes.js"),
  ])
  const catalog = loadThemesCatalog(jsText)
  const cssBlocks = parseThemesCss(cssText)

  assertEquals(catalog.contract, 2)
  assertEquals(catalog.roles, [...THEME_ROLES])
  assertEquals(catalog.themes.map((t) => t.id), [...THEME_IDS])
  assertEquals(cssBlocks.size, THEME_IDS.length * 2)

  for (const theme of catalog.themes) {
    assertEquals(theme.official, theme.id === "classic", `official mismatch for ${theme.id}`)
    assert(typeof theme.basedOn?.name === "string" && theme.basedOn.name.length > 0)
    assert(typeof theme.basedOn?.author === "string" && theme.basedOn.author.length > 0)
    assert(typeof theme.basedOn?.license === "string" && theme.basedOn.license.length > 0)

    for (const mode of ["light", "dark"] as const) {
      const tokens = theme.tokens[mode]
      const cssTokens = cssBlocks.get(`${theme.id}:${mode}`)
      assert(cssTokens !== undefined, `missing CSS block for ${theme.id}:${mode}`)
      assertEquals(Object.keys(tokens).sort(), [...THEME_ROLES].sort())
      assertEquals(cssTokens, tokens, `CSS and JS tokens diverged for ${theme.id}:${mode}`)

      for (const [role, value] of Object.entries(tokens)) {
        assert(/^#[0-9a-f]{6}$/.test(value), `${theme.id}:${mode} --${role} invalid hex: ${value}`)
      }
      assertEquals(tokens.focus, tokens.accent, `${theme.id}:${mode} focus must equal accent`)

      // Contraste WCAG AA (≥ 4.5:1) y borde estructural del kit (≥ 1.3:1) según kit.md §3.3.
      const pairs: readonly [string, string, number, string][] = [
        [tokens.ink!, tokens.canvas!, 4.5, "ink/canvas"],
        [tokens.ink!, tokens.surface!, 4.5, "ink/surface"],
        [tokens.muted!, tokens.canvas!, 4.5, "muted/canvas"],
        [tokens.accent!, tokens.canvas!, 4.5, "accent/canvas"],
        [tokens["accent-ink"]!, tokens.accent!, 4.5, "accent-ink/accent"],
        [tokens["danger-ink"]!, tokens.danger!, 4.5, "danger-ink/danger"],
        [tokens.danger!, tokens.surface!, 4.5, "danger/surface"],
        [tokens.ink!, tokens["accent-weak"]!, 4.5, "ink/accent-weak"],
        [tokens.ink!, tokens["danger-weak"]!, 4.5, "ink/danger-weak"],
        [tokens.ink!, tokens["warning-weak"]!, 4.5, "ink/warning-weak"],
        [tokens.ink!, tokens["success-weak"]!, 4.5, "ink/success-weak"],
        [tokens.border!, tokens.canvas!, 1.3, "border/canvas"],
      ]
      for (const [fg, bg, min, label] of pairs) {
        const ratio = contrastRatio(fg, bg)
        assert(
          ratio >= min,
          `${theme.id}:${mode} ${label} contrast ${ratio.toFixed(2)} < ${min}`,
        )
      }
    }
  }
})

Deno.test("theme.js: soporta preferencia system reactiva, persistencia y suscripción", async () => {
  const source = await readSource("../ui/lib/theme.js")
  const storage = new Map<string, string>()
  let prefersDark = false
  const mediaListeners: Array<() => void> = []
  const dataset: Record<string, string> = {}

  const fakeGlobal: Record<string, unknown> = {
    document: { documentElement: { dataset } },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    },
    matchMedia: () => ({
      get matches() {
        return prefersDark
      },
      addEventListener: (_event: string, fn: () => void) => mediaListeners.push(fn),
    }),
  }

  new Function("globalThis", source)(fakeGlobal)
  const theme = fakeGlobal.rorqualTheme as {
    actual(): { tema: string; mode: string; preference: string }
    definir(tema: string, preferencia: string): void
    suscribir(fn: (state: { tema: string; mode: string; preference: string }) => void): () => void
  }

  // Sin valores guardados: classic + system resuelto a light.
  assertEquals(theme.actual(), { tema: "classic", mode: "light", preference: "system" })
  assertEquals(dataset, { tema: "classic", theme: "light" })

  const seen: Array<{ tema: string; mode: string; preference: string }> = []
  const off = theme.suscribir((state) => seen.push(state))

  // Cambio del SO en modo system actualiza el DOM y notifica.
  prefersDark = true
  for (const fn of mediaListeners) fn()
  assertEquals(theme.actual(), { tema: "classic", mode: "dark", preference: "system" })
  assertEquals(dataset.theme, "dark")
  assertEquals(seen.length, 1)

  // Fijar modo explícito ignora cambios posteriores del SO.
  theme.definir("nord", "light")
  assertEquals(theme.actual(), { tema: "nord", mode: "light", preference: "light" })
  assertEquals(storage.get("rorqual-tema"), "nord")
  assertEquals(storage.get("rorqual-tema-modo"), "light")
  prefersDark = false
  for (const fn of mediaListeners) fn()
  assertEquals(theme.actual(), { tema: "nord", mode: "light", preference: "light" })

  // Volver a system reengancha la preferencia del SO.
  prefersDark = true
  theme.definir("nord", "system")
  assertEquals(theme.actual(), { tema: "nord", mode: "dark", preference: "system" })
  assertEquals(storage.get("rorqual-tema-modo"), "system")

  off()
  prefersDark = false
  for (const fn of mediaListeners) fn()
  assertEquals(theme.actual().mode, "light")
  // Tras `off()`, el último cambio no entra en `seen`.
  assertEquals(seen.length, 3)

  // La paleta Radio City está en el temario de respaldo incluso sin RORQUAL_TEMAS cargado.
  theme.definir("radiocity", "dark")
  assertEquals(theme.actual(), { tema: "radiocity", mode: "dark", preference: "dark" })
  assertEquals(dataset, { tema: "radiocity", theme: "dark" })
})

Deno.test("renderThemePanel: web-a2ui y web-basic renderizan Rorqual Radio City desde el catálogo", async () => {
  const [themesSource, themeSource] = await Promise.all([
    readSource("../ui/lib/themes.js"),
    readSource("../ui/lib/theme.js"),
  ])
  const catalog = loadThemesCatalog(themesSource)

  interface FakeNode {
    readonly tag: string
    readonly props: Record<string, unknown>
    readonly children: FakeNode[]
    textContent: string
    replaceChildren(...nodes: FakeNode[]): void
  }

  const makeNode = (
    tag: string,
    props: Record<string, unknown> = {},
    children: unknown[] = [],
  ): FakeNode => {
    const node: FakeNode = {
      tag,
      props,
      children: children.filter((c): c is FakeNode => typeof c === "object" && c !== null),
      textContent: typeof props.text === "string" ? props.text : "",
      replaceChildren(...nodes: FakeNode[]) {
        node.children.length = 0
        node.children.push(...nodes)
      },
    }
    return node
  }

  type RenderThemePanelFn = (options: {
    readonly grid: FakeNode
    readonly mode: FakeNode
    readonly current: FakeNode
    readonly theme: unknown
    readonly catalogo: unknown
    readonly createElement: typeof makeNode
  }) => void

  const clients: readonly [string, { readonly renderThemePanel: RenderThemePanelFn }][] = [
    ["web-a2ui", await import("../a2ui/lib/theme-settings.js")],
    ["web-basic", await import("../basic/lib/theme-settings.js")],
  ]

  for (const [label, mod] of clients) {
    const dataset: Record<string, string> = {}
    const fakeGlobal: Record<string, unknown> = {
      document: { documentElement: { dataset } },
      RORQUAL_TEMAS: catalog,
    }
    new Function("globalThis", themeSource)(fakeGlobal)
    const theme = fakeGlobal.rorqualTheme as {
      actual(): { tema: string; mode: string; preference: string }
      definir(tema: string, preferencia: string): void
    }

    const grid = makeNode("div")
    const mode = makeNode("div")
    const current = makeNode("p")
    mod.renderThemePanel({
      grid,
      mode,
      current,
      theme,
      catalogo: catalog,
      createElement: makeNode,
    })

    assertEquals(grid.children.length, THEME_IDS.length, `${label} card count`)
    const radioCard = grid.children.find((card) =>
      card.children.some((child) =>
        child.children.some((nested) => nested.textContent === "Rorqual Radio City")
      )
    )
    assert(radioCard !== undefined, `${label} must render Rorqual Radio City card`)
    const sourceText = radioCard.children.find((c) => c.props.class === "theme-card-source")
      ?.textContent
    assertEquals(sourceText, "Inspirado en Radio CITTSB - Sebarocks")

    const onClick = radioCard.props.onclick as () => void
    onClick()
    assertEquals(theme.actual().tema, "radiocity", `${label} click selects radiocity`)
    assert(
      current.textContent.includes("Rorqual Radio City"),
      `${label} summary mentions Rorqual Radio City`,
    )
  }
})
