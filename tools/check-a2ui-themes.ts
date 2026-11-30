/**
 * Comprueba que los clientes sirven el contrato de temas v2 sin divergir del generado (D291, D297).
 *
 * `web/a2ui/themes.css` y `web/basic/themes.css` son copias de `research/a2ui/temas/temas.css` —el
 * archivo que genera `generar.mjs` y valida `verificar.mjs`— porque los clientes se sirven sin
 * bundler y `research/` no se publica. `web/basic/themes.js` es la copia del catálogo generado que
 * alimenta la pestaña Tema. Este chequeo vive fuera de la suite compartida a propósito: el runner de
 * Node no importa CSS como texto, así que la comparación sería invisible para él. `verify` lo
 * ejecuta antes de las pruebas, igual que `check:version`.
 */
const copies = [
  { served: "../web/a2ui/themes.css", generated: "../research/a2ui/temas/temas.css" },
  { served: "../web/basic/themes.css", generated: "../research/a2ui/temas/temas.css" },
  { served: "../web/basic/themes.js", generated: "../research/a2ui/temas/temas.js" },
]

for (const copy of copies) {
  const served = await Deno.readTextFile(new URL(copy.served, import.meta.url))
  const generated = await Deno.readTextFile(new URL(copy.generated, import.meta.url))
  if (served !== generated) {
    console.error(
      `${copy.served.slice(3)} no coincide con ${
        copy.generated.slice(3)
      }: regenera el contrato v2 y vuelve a copiarlo`,
    )
    Deno.exit(1)
  }
}

const served = await Deno.readTextFile(new URL("../web/a2ui/themes.css", import.meta.url))
const themes = ["classic", "zenbones", "catppuccin", "nord", "rosepine"]
for (const id of themes) {
  for (
    const selector of [
      `:root[data-tema="${id}"]:not([data-theme="dark"])`,
      `:root[data-tema="${id}"][data-theme="dark"]`,
    ]
  ) {
    if (!served.includes(selector)) {
      console.error(`web/a2ui/themes.css no declara ${selector}`)
      Deno.exit(1)
    }
  }
}

const shell = await Deno.readTextFile(new URL("../web/basic/index.html", import.meta.url))
for (
  const needle of [
    'href="./themes.css"',
    'src="./themes.js"',
    'src="./theme.js"',
    'data-tema="classic"',
  ]
) {
  if (!shell.includes(needle)) {
    console.error(`web/basic/index.html no declara ${needle}`)
    Deno.exit(1)
  }
}

console.log(
  `a2ui themes: ${themes.length} temas × 2 modos, copias fieles en web/a2ui y web/basic`,
)
