# marked (vendorizado)

Tercero de `vendor/` del cliente `web-basic`: **solo el `lexer`**, usado por
`web/ui/lib/markdown.js` (M22, D183, D290, D318). No se usa `parse`, ni `Renderer`, ni `use`: el render
—tokens a nodos— es propio, para no construir HTML del modelo.

| Dato         | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Paquete      | `marked` (npm)                                                        |
| Versión      | `18.2.0`, exacta (tag `v18.2.0` de `markedjs/marked`)                  |
| Archivo      | `marked.esm.js`, **50.508 B**, minificado, un solo módulo ESM         |
| sha256       | `162194ea902a9d6eca6011bb42b5732991ca650e017d0375b76f4204810c6c14`    |
| Licencia     | MIT; copia en `marked.LICENSE` y cabecera de copyright dentro del archivo |
| Dependencias | Ninguna                                                               |
| DOM / eval   | Ninguno: no usa `document`, `innerHTML`, `eval` ni `new Function`     |
| Origen       | <https://unpkg.com/marked@18.2.0/lib/marked.esm.js>                   |

## Reglas

- **No se edita.** Un cambio se trae con una versión nueva, no con un parche local.
- **No se formatea ni se lintea:** `deno.json` excluye `web/lib/vendor/`.
- **No se sirve nada más:** el catálogo de assets declara únicamente `marked.esm.js`; este README y
  la licencia viven en el repositorio y no llegan al navegador.
- **La licencia viaja con el archivo.** MIT exige conservar el aviso de copyright, que ya está en la
  cabecera del dist; `marked.LICENSE` es la copia íntegra.

## Actualizar

1. Descargar `lib/marked.esm.js` y `LICENSE` de la versión nueva desde el registro del paquete.
2. Comprobar el `sha256` y anotarlo aquí y en [`dev-docs/archive/markdown-cliente-web.md`](../../../../dev-docs/archive/markdown-cliente-web.md).
3. Ejecutar `deno task test`: los tests del mapper fallan si cambia la forma de los tokens.
4. Registrar la versión nueva en [`dev-docs/development-log.md`](../../../../dev-docs/development-log.md) (M22)
   si cambia el comportamiento observable.
