# Markdown en el cliente web

> **Histórico.** Cerrada por D183 (M22). Se conserva como plan y decisión; el cliente actual está en
> [`../../web/basic/`](../../web/basic/).

| Campo             | Valor                                                                                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado            | **Hecha (D183).** M22.1–M22.3 cerradas; validación en la bitácora.                                                                                                                            |
| Ficha             | M22 de [`mejoras-pendientes.md`](mejoras-pendientes.md#L604).                                                                                                                                   |
| Ámbito           | Presentación del cliente `web/basic/`: un asset vendorizado, `web/basic/lib/markdown.js`, tres puntos de [`web/basic/app.js`](../../web/basic/app.js), estilos y el catálogo de assets.                                    |
| Contratos nuevos  | Ninguno. Ni harness, ni transporte, ni formato de sesión.                                                                                                                                      |
| No toca          | Servidor, SSE, CSP, formato de sesión y catálogo de plugins de `serve`/`web-basic`.                                                                                                                                     |
| Documentos        | La comparativa del modo web (P0 #2), [`cliente-web-borrador.md`](cliente-web-borrador.md) (histórico), [`modo-serve.md`](../modo-serve.md) (D179–D182), [`modelo-extensiones.md`](../modelo-extensiones.md) §7 (procedencia). |
| Verificación      | `deno task verify` en 0, pruebas puras del mapper y `smoke:web` con el asset nuevo.                                                                                                             |

Este documento fija la decisión y el plan de una presentación en markdown para los mensajes del
cliente web. **No se ha implementado nada.** Sustituye la línea de
[`cliente-web-borrador.md`](cliente-web-borrador.md#L77) que prometía markdown «como plugin de
cliente»: ese camino (roster `plugins.ui`) no se tomó en **D180**, así que la presentación es del
shell y no de un roster. La decisión **D183** se registra en
[`development-log.md`](../development-log.md) con la implementación pendiente.

---

## 1. El hueco

El cliente pinta el contenido de cada mensaje como **texto literal y sin formato** (`textContent`
escapa por construcción, pero no da párrafos, listas ni énfasis): `text` va a `textContent` en los
cuatro puntos donde nace un mensaje.

| Punto                   | Dónde                                                        |
| -------------- | --------------------------------------------- |
| assistant      | [`web/basic/app.js:591`](../../web/basic/app.js) |
| tool           | [`web/basic/app.js:598`](../../web/basic/app.js) |
| user           | [`web/basic/app.js:605`](../../web/basic/app.js) |
| texto en vuelo | [`web/basic/app.js:621`](../../web/basic/app.js) |

La comparación ya lo marcaba: `Markdown ❌ textContent, texto literal` en la matriz (la comparativa
del modo web) y, como primera brecha de producto, el ítem P0 #2 del backlog propuesto: «Markdown
mínimo… con escape y sin HTML» (la comparativa del modo web).

Dos aclaraciones para no confundir fichas:

- El «markdown incremental» pendiente de **M17**
  ([`mejoras-pendientes.md`](mejoras-pendientes.md#L546)) es del presenter del **REPL**, no
  de este cliente. No hay código compartido entre los dos.
- La ausencia de markdown no viene de una decisión: es lo que quedó del cliente básico de M19.1
  (D181), que se escribió para demostrar transporte, no presentación.

**Dato de uso.** Las sesiones guardadas en el repo (`.rorqual/sessions`, 12 archivos) son de humo:
19 mensajes de assistant, 1.179 caracteres en total, un fence y **cero** tablas, tachado o task
lists. No hay base para decidir por frecuencia real; por eso la decisión no se apoya en «cuánto GFM
aparece» sino en que el GFM llega incluido en el tokenizador prestado.

---

## 2. Restricciones

1. **Sin build.** El cliente se sirve tal cual; nada de bundler, JSX ni CSS modules
   ([`README.md`](../../README.md#L15)).
2. **Sin dependencias de runtime.** «No hay dependencias externas de runtime»
   ([`README.md`](../../README.md#L36)): un archivo vendorizado no está en `package.json`, pero sí es
   un tercero en el navegador.
3. **Escape por construcción.** Nada de `innerHTML` con contenido del modelo; el cliente ya lo dice
   en su propio código ([`web/basic/app.js:440`](../../web/basic/app.js)).
4. **Catálogo fail-closed.** Un archivo nuevo se declara en
   [`hosts/shared/assets.ts`](../../hosts/shared/assets.ts#L40) y en los hosts Deno y Bun, que importan
   cada texto; si falta en uno, la tabla no se construye.
5. **Sin infraestructura de DOM en pruebas.** La suite es pura (Deno), sin navegador headless; el
   backlog lo registra como P1 #14.
6. **CSP de mismo origen.** `default-src 'self'`, sin `unsafe-inline`, `img-src 'self' data:`,
   `base-uri 'none'`, `form-action 'self'`
   ([`hosts/shared/assets.ts:139-146`](../../hosts/shared/assets.ts)).
7. **El smoke recorre los imports relativos de todos los JS servidos**
   ([`examples/web-smoke.ts`](../../examples/web-smoke.ts)): hasta M22 solo miraba los de `app.js`, así
   que un import de segundo nivel no se verificaba.

---

## 3. Las opciones que había

### 3.1 De dónde sale el tokenizador

| Opción | Qué es | Coste | Veredicto |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------- |
| **A. Parser propio** | Tokenizador + mapper del subset P0 (párrafos, títulos, listas, cita, `hr`, fences, énfasis, code inline, enlaces) | 150–220 + 40–60 líneas; 0,5–1 día | Sin terceros y mínimo, pero el riesgo vive en la precedencia de énfasis y las listas anidadas |
| **B. marked completo** | `marked.parse()` → string HTML → `innerHTML` | 30–50 líneas; 0,5 día | marked **no sanea** (verificado abajo); rompe el escape por construcción |
| **C. B + sanitizer** | Lo anterior más DOMPurify | +50–60 líneas, +2–3 h | Sanea, pero son **dos** terceros en un cliente que hoy se lee entero |
| **D. marked con lexer** | `marked.lexer()` → tokens → mapper propio a nodos | 50 KB vendorizados + 120–180 líneas; ~1 día | Conserva el escape por construcción y el GFM llega gratis |

Verificación hecha sobre `marked@18.2.0` antes de decidir:

```text
parse("<img src=x onerror=alert(1)>") → <p><img src=x onerror=alert(1)> hola</p>
parse("[x](javascript:alert(1))")     → <p><a href="javascript:alert(1)">x</a></p>
lexer("a **b** `c`")                  → paragraph → [text, strong[text], text, codespan]
```

Es decir: el `parse` es un generador de HTML, no un saneador; el `lexer` entrega tokens anidados con
los que se puede construir DOM sin pasar por una cadena HTML.

### 3.2 Del renderizado mientras transmite

Ortogonal a lo anterior; se evaluó en la misma conversación y se decidió junto con D183.

| Opción | Qué es | Extra sobre la base | Veredicto |
| ----------------------------- | -------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------------------ |
| **1. Al cerrar** | Texto literal mientras el run vive; markdown al llegar `run.message` | 0 líneas | **Elegida** |
| **2a. Re-parse con throttle** | Reconstruir el nodo en vuelo cada ~50 ms | +40–70 líneas, +60–100 de test | Parpadeo de marcadores y anuncios repetidos de `aria-live` |
| **2b. Sellado por bloques** | Prefijo cerrado como markdown, cola abierta literal | +30–50 líneas | Incremento natural después de la 1 |
| **2c. Incremental real** | Congelar bloques y re-parsear la cola (lo que hace DSH) | +150–300 líneas | Su precio en DSH —360 líneas más 552 de test, con React y build— no se traslada aquí |

---

## 4. Decisión (D183)

**Se vendoriza `marked@18.2.0` y se usa solo su `lexer`; el mapper a nodos es propio; el render es
al cerrar el mensaje (opción 1).** El sellado por bloques (2b) queda como incremento posterior, no
como parte de este corte.

Ficha del vendor:

| Dato | Valor |
| ------------ | ------------------------------------------------------------------------------- |
| Archivo | `lib/marked.esm.js`, **50.508 B**, minificado, un solo módulo ESM |
| Versión | `18.2.0` exacta, sin rango |
| sha256 | `162194ea902a9d6eca6011bb42b5732991ca650e017d0375b76f4204810c6c14` |
| Licencia | MIT, con la cabecera de copyright dentro del archivo; se copia además `LICENSE` |
| Dependencias | Ninguna |
| DOM / eval | Ninguno: no usa `document`, `innerHTML`, `eval` ni `new Function` |
| API usada | `lexer` (y nada más: no se usa `parse`, ni `Renderer`, ni `use`) |

**Procedencia.** No se llama «auditable»: se registra como un `bundle` ajeno con la disciplina de
[`modelo-extensiones.md`](../modelo-extensiones.md) §7.1 y §7.3 —versión, hash, licencia y herramienta
de construcción—, en [`web/basic/lib/vendor/README.md`](../../web/basic/lib/vendor/README.md), y la
actualización es explícita, con los tests del mapper como red.

**Por qué no B ni C.** El contenido de los mensajes es del modelo y de las tools: un `http_fetch`
puede traer HTML ajeno. `marked.parse()` no sanea y la CSP es una línea; dejarla como única barrera
para pintar HTML inyectado no es un trato que este cliente deba aceptar. Con el `lexer` el HTML
llega como token y se decide allí: nunca se parsea.

**Por qué no 2c.** Sin build y sin React no hay reconciliación gratis: el incremental real exige
escribir a mano la identidad estable de los bloques congelados y su test de equivalencia de prefijo.
2b da casi todo el efecto con una fracción del coste.

**Reversión.** Si el vendor se rechaza —o si en uso real el GFM no aparece— solo cambia
`web/basic/lib/markdown.js`: pasa a tokenizador propio. El resto del plan (mapper, enganche,
estilos, catálogo, pruebas) no se mueve. Esa es la razón de que la decisión sea barata de deshacer.

---

## 5. Diseño

### 5.1 Flujo

```text
texto del mensaje
  → lexer(text)                    [vendor, una vez por mensaje cerrado]
  → tokens anidados
  → markdownNodes(text, create)    [nuestro mapper, puro, create inyectable]
  → nodos DOM                      [escape por construcción]
```

### 5.2 Contrato del mapper

`web/basic/lib/markdown.js` exporta una sola función pura:

```js
markdownNodes(text, create) → Node[]
```

`create(tag, props, children)` devuelve un elemento y se inyecta desde `app.js` con el `el()` que ya
existe; los nodos de texto salen de `create.text(value)`, porque `el()` solo construye elementos. El
mapper se prueba en Deno sin DOM, con un `create` que arma objetos planos.

Clases que emite el mapper y que los estilos de M22.3 usan: `md-table` (contenedor de la tabla),
`md-align-left|center|right` (celda), `md-image` (texto alternativo de una imagen) y `md-task`
(checkbox de task list).

| Bloque | Inline |
| ----------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `paragraph`, `heading`, `list`, `list_item`, `blockquote`, `code`, `fences`, `hr`, `table`, `space`, `html` | `text`, `strong`, `em`, `codespan`, `br`, `del`, `link`, `image`, `escape`, `html` |

Lo que no se mapea se degrada a texto (`raw`), nunca se pierde.

### 5.3 Seguridad

| Caso | Trato |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `text` | Nodo de texto |
| `html` / `escape` | Nodo de texto con el `raw` (se ve lo que el modelo escribió; **jamás** se parsea) |
| `link` | Solo `http:`, `https:`, `mailto:` y `#`; `target="_blank"` y `rel="noopener noreferrer"`; si el esquema no pasa, el enlace se degrada a texto |
| `image` | Fuera del primer corte: se pinta el `alt` como texto. La CSP ya bloquea imágenes externas (`img-src 'self' data:`) |
| `code` / `fences` | `<pre><code>` con la clase del lenguaje; sin resaltado (es otro P0) |
| `table` | `<table>` real dentro de un contenedor con `overflow-x` |
| `list_item` con `task` | Checkbox deshabilitado y sin nombre (inerte) |

### 5.4 Estilos

- `.message-content` **conserva** `white-space: pre-wrap` en el contenedor: el texto de párrafo lo
  hereda y un salto de línea simple se sigue viendo como antes; los bloques de código fijan `pre` y
  las tablas alinean por clase porque la CSP bloquea `style` en línea.
- Estilos nuevos para `p`, `h1`–`h6`, `ul`/`ol`, `blockquote`, `hr`, `pre`, `code`, `table` y `a`,
  más `md-table`, `md-align-*`, `md-task` y `md-image`, dentro de `.message-content`.

### 5.5 Enganche

- `messageContent(text)` en `app.js` sustituye el `<p>` de [`assistant`](../../web/basic/app.js#L591) y
  [`user`](../../web/basic/app.js#L605) por un `<div class="message-content">` con los nodos del
  mapper.
- El resultado huérfano de [`tool`](../../web/basic/app.js#L598) pasa a `<pre>`: no es markdown y su
  renderer por tool es P0 #3.
- El nodo del texto en vuelo ([`updateStreaming`](../../web/basic/app.js#L632)) no cambia: en la opción
  1 se ve markdown crudo hasta que el mensaje cierra.

---

## 6. Entregas

| Entrega | Qué | Aceptación |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| **M22.1** | **Hecho.** Vendor, licencia y procedencia ([`web/basic/lib/vendor/README.md`](../../web/basic/lib/vendor/README.md)); entrada en el catálogo y en los hosts Deno y Bun; `web/basic/lib/vendor/` excluido de `fmt` y `lint`                                                            | Los tres hosts sirven `/lib/vendor/marked.esm.js` con 200, `text/javascript` y 50.508 B; `assetTableFromTexts` no falla; `verify` en 0 |
| **M22.2** | **Hecho.** Mapper y pruebas puras ([`web/basic/lib/markdown.js`](../../web/basic/lib/markdown.js), [`web/tests/markdown.test.ts`](../../web/tests/markdown.test.ts)): párrafos, énfasis, fences, listas, tabla, enlaces peligrosos, token `html`, CRLF y el contrato de tokens de marked | 23 pruebas que corren sin DOM; ningún caso produce HTML parseado                                                                       |
| **M22.3** | **Hecho.** Enganche, estilos, catálogo del mapper, `smoke:web` y bitácora | Mensajes assistant y user con markdown; tool en `<pre>`; `verify` en 0 y `smoke:web` verde |

---

## 7. Verificación

- `deno task verify`: sin cambios de matriz; el asset nuevo entra en la suite existente.
- `web/tests/markdown.test.ts`: mapper puro con `create` falso —23 pruebas de bloques, inline,
  esquemas, `html` crudo, tabla y contrato de tokens—.
- `smoke:web`: recorre los imports relativos de todos los módulos servidos —el mapper y su vendor
  incluidos— y comprueba que cada uno está en el catálogo y responde 200.
- **No** cubre: el comportamiento en navegador real. No hay pruebas de DOM y no se introducen en
  esta mejora.

---

## 8. Riesgos y límites

| Riesgo | Mitigación |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Acoplamiento a la forma de tokens de marked | Versión exacta, sha256, y un fixture de tokens en las pruebas del mapper |
| El smoke no veía imports de segundo nivel | Resuelto en M22.3: el smoke recorre los imports relativos de todos los JS servidos, y se verificó que falla con un import roto |
| +50 KB sin compresión ni caché (`cache-control: no-store`) | Irrelevante en loopback; el modo `web-basic` escucha en `127.0.0.1` por defecto                                                |
| `aria-live="polite"` del transcript | La opción 1 anuncia una vez por mensaje; 2b revisaría esto |
| Tablas anchas en pantallas estrechas | Contenedor con `overflow-x: auto` |
| Fences sin resaltado | Declarado fuera de alcance; el bloque ya es legible en monoespaciado |

---

## 9. Fuera de alcance

- Resaltado de código (P0 #4), diffs y ANSI, renderers por tool (P0 #3).
- Imágenes y adjuntos, matemáticas, footnote.
- El sellado por bloques durante el streaming (opción 2b).
- El roster de plugins de cliente (camino 1, descartado en D180).
- Cualquier cambio en el servidor: `run.message` sigue llevando texto.

---

## 10. Relación

- **La comparativa del modo web:** origen de la brecha y del backlog P0; su estimación de ~150
  líneas para el markdown mínimo coincide con el orden de magnitud de esta mejora.
- **[`cliente-web-borrador.md`](cliente-web-borrador.md):** histórico; su §5 prometía markdown como
  plugin de cliente y queda superado por D180 y por este plan.
- **[`modo-serve.md`](../modo-serve.md):** fija el cliente de M19–M20 y el catálogo único de assets que
  esta mejora extiende.
- **[`modelo-extensiones.md`](../modelo-extensiones.md) §7:** la disciplina de procedencia que se
  aplica al vendor.
- **DSH**: referencia de diseño para 2b, no de stack; su incremental vive de React y de un build que
  este cliente no tiene.
