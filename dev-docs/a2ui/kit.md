# Kit A2UI — sistema de diseño y contrato de temas v2

| Campo      | Valor                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Vigente.** Especificación del sistema de diseño; el contrato de color está cerrado en v2.                                                  |
| Ámbito     | El cromo de `web-a2ui` y `web-basic`: tokens de forma, dieciocho roles de color, cinco paletas y dos modos.                                  |
| No toca    | El renderer y el catálogo A2UI ([`prototipo.md`](prototipo.md)); el tema no viaja al servidor ni forma parte de `createSurface` (A2UI v1.0). |
| Artefactos | `web/a2ui/themes.css`, `web/basic/themes.css`, `web/basic/themes.js`, `web/basic/theme.js`, `web/a2ui/styles.css` y `web/basic/styles.css`.  |

## 1. Qué es

El kit es una **especificación**, no una librería ni un paquete: fija los tokens de forma y el
contrato de color, y los dos clientes los implementan en CSS plano porque se sirven sin bundler. No
se importa nada: los archivos viven en el cliente y se sirven como assets.

El kit no decide la autoría de lo que el agente dibuja. Las superficies A2UI usan las primitivas y
los tokens; el cromo del shell usa clases propias y los mismos tokens. Extender el sistema de diseño
es un cambio de esta especificación y de los artefactos que enumera, no una hoja suelta.

**Sustituye al kit de exploración.** El kit gráfico, el laboratorio de paletas y el generador que
llevaron hasta este contrato fueron material de estudio y no se versionan: la evidencia del contrato
es el CSS servido que se enumera en §3.1.

## 2. Tokens de forma

El color es el contrato (§3); todo lo demás es forma y no cambia con la paleta. Vive en el bloque
`:root` de `web/a2ui/styles.css`, que `web/basic/styles.css` repite.

| Familia    | Tokens y valores                                                                                                                         |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Espaciado  | `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32, `--s7` 48 px                                                             |
| Radios     | `--r1` 6 px (control), `--r2` 10 px (bloque), `--r3` 14 px (tarjeta), `--r-pill` 999 px                                                  |
| Control    | `--control-h` 38 px, `--control-px` 14 px, `--card-pad` 20 px                                                                            |
| Tipografía | `--text-xs` 12, `--text-sm` 13, `--text-md` 14, `--text-lg` 16, `--text-xl` 20, `--text-2xl` 26 px; `--leading` 1,5; una sans y una mono |
| Sombras    | `--shadow-1` y `--shadow-2`, dos niveles                                                                                                 |
| Movimiento | `--fast` 120 ms, `--med` 200 ms, una curva (`--ease`)                                                                                    |

`web/basic/styles.css` agrega `--text-3xl` (34 px) y un fallback de Classic claro para que la página
nunca quede sin color si el contrato no carga. Esa diferencia es de forma, no de paleta.

## 3. Contrato de temas v2

Cinco paletas, dos modos y dieciocho roles. El contrato es **solo color**: qué significa cada rol y
qué invariantes debe cumplir.

### 3.1 Artefactos

| Archivo                | Qué es                                                                        | Quién lo consume                            |
| ---------------------- | ----------------------------------------------------------------------------- | ------------------------------------------- |
| `web/a2ui/themes.css`  | Variables por `[data-tema][data-theme]`. Solo color.                          | `web-a2ui`, enlazado en `/a2ui/themes.css`. |
| `web/basic/themes.css` | Copia **idéntica** del anterior.                                              | `web-basic`, enlazado en `./themes.css`.    |
| `web/basic/themes.js`  | `RORQUAL_TEMAS`: roles, paletas con procedencia, tokens y retoques.           | La pestaña Tema de Ajustes de `web-basic`.  |
| `web/basic/theme.js`   | Script clásico del `<head>`: aplica el par guardado antes del primer pintado. | `web-basic`.                                |

Los dos `themes.css` y los `tokens` de `themes.js` repiten los mismos hex: un cambio de color se
hace en los tres archivos o queda fuera de contrato.

### 3.2 Los dieciocho roles

| Rol             | Uso                                                | De dónde sale                                                         |
| --------------- | -------------------------------------------------- | --------------------------------------------------------------------- |
| `canvas`        | Fondo de página                                    | Fondo de la familia de origen                                         |
| `surface`       | Tarjeta, panel                                     | Paso de superficie de la familia o derivado                           |
| `surface-2`     | Campo, chip                                        | Paso secundario o derivado                                            |
| `ink`           | Texto principal                                    | Texto de la familia                                                   |
| `muted`         | Texto secundario                                   | Paso tenue de la familia o derivado                                   |
| `border`        | Línea de separación                                | Paso de borde de la familia o estructural a 1,35:1 (mínimo 1,3:1)     |
| `border-strong` | Borde de control                                   | Paso fuerte o derivado                                                |
| `accent`        | Acción, enlace, foco                               | Acento de la familia, corregido a 4,6:1 si hace falta                 |
| `accent-ink`    | Texto sobre acento                                 | Derivado por contraste                                                |
| `accent-weak`   | Fondo de acento tenue                              | Tinte del acento                                                      |
| `danger`        | Estado de peligro: relleno sólido y texto de error | Color de la familia, corregido a 4,6:1 sobre `surface` si hace falta  |
| `danger-ink`    | Texto sobre relleno de peligro                     | Derivado por contraste sobre `danger` (blanco, lienzo oscuro o negro) |
| `danger-weak`   | Tinte de insignia                                  | Tinte del peligro                                                     |
| `warning`       | Aviso                                              | Color de la familia                                                   |
| `warning-weak`  | Tinte de insignia                                  | Tinte del aviso                                                       |
| `success`       | Éxito                                              | Color de la familia (Rosé Pine usa `foam`)                            |
| `success-weak`  | Tinte de insignia                                  | Tinte del éxito                                                       |
| `focus`         | Anillo de foco                                     | Igual a `accent`                                                      |

### 3.3 Invariantes

1. **Dieciocho roles exactos** por tema y por modo. Los diez juegos (5 × 2) tienen las mismas
   claves.
2. **Hex minúsculo** `#rrggbb` en todos los tokens.
3. **`focus === accent`.** Un solo color de foco.
4. **Contraste:** texto, tenue, acento, botón, **relleno de peligro** y **error** ≥ 4,5:1; borde ≥
   1,3:1; insignia ≥ 4,5:1.
5. **La insignia es tinta sobre el tinte:** el par auditado es `ink` sobre cada `*-weak`, no el
   color del estado como texto.
6. **El peligro tiene dos pares.** `danger-ink` sobre `danger` audita el relleno sólido; `danger`
   sobre `surface` audita el error de un campo. Ninguno queda fuera del contrato.
7. **El borde 1,3:1 es criterio de este sistema de diseño** para que la línea se vea, no el 3:1 de
   WCAG para componentes. No se presenta como AA.
8. **El contrato es solo color.** Sombras, densidad, tipografía, radios y movimiento son de §2 y no
   cambian con la paleta.
9. **Procedencia obligatoria.** Ningún tema entra sin `basedOn`, `license`, `url` y `official`.

### 3.4 Procedencia

Cada entrada de `RORQUAL_TEMAS.themes` declara:

```json
{
  "id": "zenbones",
  "name": "Rorqual Zenbones",
  "flag": null,
  "official": false,
  "basedOn": {
    "name": "Zenbones",
    "author": "mcchrish",
    "license": "MIT",
    "url": "https://github.com/mcchrish/zenbones.nvim",
    "variant": "default / dark"
  },
  "license": "MIT",
  "url": "https://github.com/mcchrish/zenbones.nvim",
  "tokens": { "light": {}, "dark": {} },
  "changes": []
}
```

- `official: true` solo para Rorqual Classic.
- Los derivados se llaman **Rorqual + familia**; la tarjeta de la pestaña Tema muestra autor,
  licencia y variante tomados de `basedOn`.
- `changes` documenta cada retoque: `mode`, `role`, `from`, `to`, `delta`, `reason`. Vacío en
  Classic y Zenbones.
- Nord: la variante clara es interpretación; Nord no publica tema claro oficial.
- Rosé Pine no tiene verde: `success` es `foam` y `warning`, `gold`.

### 3.5 Versionado

- `contract` identifica el **conjunto de roles**. El vigente es `2`, que es v1 más `danger-ink`;
  cambiar, agregar o quitar otro rol exige `contract: 3` y migración.
- `version` (semver) identifica los **tokens**. Cualquier cambio de hex exige subir la versión y
  actualizar `themes.js`. La versión vigente se lee de `RORQUAL_TEMAS.version`.
- Un consumidor puede comparar `contract` para rechazar un catálogo incompatible, pero hoy ningún
  cliente lo hace: el catálogo lo consume la pestaña Tema para nombres y procedencia.

## 4. Consumo en los clientes

- El par se aplica en `<html data-tema="classic" data-theme="light">`: `data-tema` elige la paleta y
  `data-theme` el modo, que son decisiones independientes (D297).
- **`web-a2ui`.** Ajustes > Tema ofrece los dos selectores (`#tema` y `#modo`); `applyTheme` escribe
  los datasets y el modo inicial sigue la preferencia del sistema. La elección no se guarda en
  `localStorage`: al recargar se vuelve a Classic y al modo preferido.
- **`web-basic`.** `theme.js` corre desde el `<head>` —la CSP no permite scripts en línea—, lee
  `rorqual-tema` y `rorqual-tema-modo` y aplica el par antes del primer pintado; si no hay nada
  guardado cae a Classic claro. Ajustes > Tema pinta una tarjeta por entrada de `RORQUAL_TEMAS` con
  su procedencia y botones de modo.
- El tema no viaja al servidor: el estado es local del cliente.

## 5. Cómo cambia

**Un color.** Editar el hex en `web/a2ui/themes.css`, copiar el archivo en `web/basic/themes.css` y
actualizar `tokens` en `web/basic/themes.js`; auditar el par que toca según §3.3, anotar el retoque
en `changes`, subir `version` y registrar el cambio en el log de desarrollo.

**Una paleta.** Escribir sus dieciocho roles × dos modos en los dos `themes.css` (idénticos),
agregar la entrada con `tokens` y procedencia en `web/basic/themes.js`, sumar el `<option>` en el
selector `#tema` de `web/a2ui/index.html` y, si el id debe resolverse antes de que cargue el
catálogo, en el `FALLBACK_TEMAS` de `web/basic/theme.js`. `web-basic` no necesita marcado: sus
tarjetas salen del catálogo.

**Un rol.** Subir `contract` a `3`, migrar los diez juegos y las entradas de `themes.js`, adaptar
los consumidores y actualizar esta especificación. No se improvisa con un hex suelto.

**Retirar una paleta.** Quitarla de los tres archivos y del selector de `web-a2ui`, y dejar el
fallback de `theme.js` coherente.

## 6. Verificación

No hay tarea que compruebe el contrato: `check:themes` se retiró con el generador y `verify` ya no
la ejecuta. La comprobación es de revisión:

1. Los dos `themes.css` son idénticos byte a byte.
2. Cada uno de los diez juegos declara los dieciocho roles de §3.2, en hex minúsculo.
3. `focus === accent` y los contrastes de §3.3 se cumplen; el relleno de peligro se dibuja con
   `var(--danger)` y `var(--danger-ink)`.
4. `themes.js` declara las mismas paletas, tokens y versiones, con procedencia y `changes`.

Las pruebas de los clientes siguen cubriendo el renderer y las superficies; el contrato de color no
tiene prueba automática.

## 7. Relación

- [`prototipo.md`](prototipo.md) — contrato de datos del prototipo, catálogo y congelado.
- [`ui-generativa.md`](ui-generativa.md) — visión de producto, shell y sistema de diseño en capas.
- [`../modo-serve.md`](../modo-serve.md) — `serve` y `web-basic` como composiciones de plugins.
- [`../README.md`](../README.md) — índice de los documentos de desarrollo.
