/**
 * Comprueba que el cliente A2UI sirve el contrato de temas v2 sin divergir del generado (D291).
 *
 * `web/a2ui/themes.css` es una copia de `research/a2ui/temas/temas.css` —el archivo que genera
 * `generar.mjs` y valida `verificar.mjs`— porque el cliente se sirve sin bundler y `research/` no se
 * publica. Este chequeo vive fuera de la suite compartida a propósito: el runner de Node no importa
 * CSS como texto, así que la comparación sería invisible para él. `verify` lo ejecuta antes de las
 * pruebas, igual que `check:version`.
 */
const served = await Deno.readTextFile(new URL("../web/a2ui/themes.css", import.meta.url))
const generated = await Deno.readTextFile(
  new URL("../research/a2ui/temas/temas.css", import.meta.url),
)

if (served !== generated) {
  console.error(
    "web/a2ui/themes.css no coincide con research/a2ui/temas/temas.css: regenera el contrato v2 y vuelve a copiarlo",
  )
  Deno.exit(1)
}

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
console.log(`a2ui themes: ${themes.length} temas × 2 modos, copia fiel del contrato v2`)
