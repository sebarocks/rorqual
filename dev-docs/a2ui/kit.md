# Kit A2UI — sistema de diseño y contrato de temas v2

| Campo      | Valor                                                                                                                                        |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Vigente.** Especificación del sistema de diseño; el contrato de color está cerrado en v2.                                                  |
| Ámbito     | El cromo de `web-a2ui` y `web-basic`: tokens de forma, dieciocho roles de color, seis paletas y dos modos.                                   |
| No toca    | El renderer y el catálogo A2UI ([`prototipo.md`](prototipo.md)); el tema no viaja al servidor ni forma parte de `createSurface` (A2UI v1.0). |
| Artefactos | `web/ui/lib/tokens.css`, `web/ui/lib/themes.css`, `web/ui/lib/themes.js`, `web/ui/lib/theme.js`, `web/ui/lib/kit.css`.                       |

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

El color es el contrato (§3); todo lo demás es forma y no cambia con la paleta. Vive en un único
bloque `:root` en `web/ui/lib/tokens.css` (servido en `/lib/tokens.css`), que comparten `web-a2ui`,
`web-basic` y cualquier interfaz construida sobre `@rorqual/webui`.

| Familia    | Tokens y valores                                                                                                                                          |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Espaciado  | `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32, `--s7` 48 px                                                                              |
| Radios     | `--r1` 6 px (control), `--r2` 10 px (bloque), `--r3` 14 px (tarjeta), `--r-pill` 999 px                                                                   |
| Control    | `--control-h` 38 px, `--control-px` 14 px, `--card-pad` 20 px                                                                                             |
| Tipografía | `--text-xs` 12, `--text-sm` 13, `--text-md` 14, `--text-lg` 16, `--text-xl` 20, `--text-2xl` 26, `--text-3xl` 34 px; `--leading` 1,5; una sans y una mono |
| Sombras    | `--shadow-1` y `--shadow-2`, dos niveles                                                                                                                  |
| Movimiento | `--fast` 120 ms, `--med` 200 ms, una curva (`--ease`)                                                                                                     |

`tokens.css` incluye el respaldo de Classic claro para que la página nunca quede sin color si
`themes.css` no carga. Las primitivas visuales neutras (`.rq-*`: botones, campos, entradas,
selectores, interruptores `.rq-switch`, insignias, banners, tarjetas, diálogos y pestañas) viven
aparte en `web/ui/lib/kit.css`.

## 3. Contrato de temas v2

Seis paletas, dos modos y dieciocho roles. El contrato es **solo color**: qué significa cada rol y
qué invariantes debe cumplir.

### 3.1 Artefactos

Desde `D318` y `D320`, todos los artefactos del contrato viven una sola vez en `@rorqual/webui`:

| Archivo                 | Qué es                                                                                                 | Quién lo consume                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `web/ui/lib/tokens.css` | Tokens de forma, sombras y respaldo de Classic claro.                                                  | `/lib/tokens.css` en cualquier cliente.                |
| `web/ui/lib/themes.css` | Variables por `[data-tema][data-theme]` (sirve en `<html>` y en muestras `.theme-swatches`).           | `/lib/themes.css` en cualquier cliente.                |
| `web/ui/lib/themes.js`  | `RORQUAL_TEMAS`: roles, paletas con procedencia, tokens y retoques.                                    | `/lib/themes.js` en cualquier cliente.                 |
| `web/ui/lib/theme.js`   | Script clásico del `<head>`: aplica paleta y preferencia (`system` \| `light` \| `dark`) sin parpadeo. | `/lib/theme.js` en `web-basic`, `web-a2ui` y terceros. |

`themes.css` y los `tokens` de `themes.js` declaran los mismos hex y `web/tests/themes.test.ts`
verifica su paridad exacta en cada ejecución de `deno task test`.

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

1. **Dieciocho roles exactos** por tema y por modo. Los doce juegos (6 × 2) tienen las mismas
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
- Radio City: paleta pastel inspirada en Radio CITTSB
  (`attribution: "Inspirado en Radio CITTSB - Sebarocks"`); la variante oscura conserva los tres
  bloques cromáticos (oro oscuro, cian petróleo y verde lima profundo) con los cinco colores vivos
  originales (`#a5dee5`, `#70a1d7`, `#f47c7c`, `#fefdca` y `#d6f9b5`) sin retoques.

### 3.5 Versionado

- `contract` identifica el **conjunto de roles**. El vigente es `2`, que es v1 más `danger-ink`;
  cambiar, agregar o quitar otro rol exige `contract: 3` y migración.
- `version` (semver) identifica los **tokens**. Cualquier cambio de hex exige subir la versión y
  actualizar `themes.js`. La versión vigente se lee de `RORQUAL_TEMAS.version`.
- Un consumidor puede comparar `contract` para rechazar un catálogo incompatible, pero hoy ningún
  cliente lo hace: el catálogo lo consume la pestaña Tema para nombres y procedencia.

## 4. Consumo en los clientes

- El par se aplica en `<html data-tema="classic" data-theme="light">`: `data-tema` elige la paleta y
  `data-theme` el modo resuelto, que son decisiones independientes (D297).
- **`web-basic` y `web-a2ui`.** Ambos cargan `/lib/theme.js` en `<head>` —la CSP no permite scripts
  en línea—, leen `rorqual-tema` y `rorqual-tema-modo` (`system` | `light` | `dark`) y aplican el
  par antes del primer pintado; en modo `system` reaccionan en vivo a `prefers-color-scheme`. Cada
  cliente monta su propio selector `renderThemePanel` con swatches CSP-safe (`D330`).
- El tema no viaja al servidor: el estado es local del cliente.

## 5. Cómo cambia

**Un color.** Editar el hex en `web/ui/lib/themes.css` y en `tokens` de `web/ui/lib/themes.js`;
correr `deno task generate:web` y `deno test --allow-read web/tests/themes.test.ts` para validar
paridad y contrastes de §3.3, anotar el retoque en `changes`, subir `version` y registrar el cambio
en el log de desarrollo.

**Una paleta.** Escribir sus dieciocho roles × dos modos en `web/ui/lib/themes.css`, agregar la
entrada con `tokens` y procedencia en `web/ui/lib/themes.js` y añadir el id en `THEME_IDS`
(`web/ui/src/themes.ts`) y `FALLBACK_TEMAS` (`web/ui/lib/theme.js`). Los clientes no necesitan
marcado propio: sus tarjetas salen del catálogo.

**Un rol.** Subir `contract` a `3`, migrar los doce juegos, `THEME_ROLES` y las entradas de
`themes.js`, adaptar los consumidores y actualizar esta especificación. No se improvisa con un hex
suelto.

**Retirar una paleta.** Quitarla de `themes.css`, `themes.js`, `THEME_IDS` y `FALLBACK_TEMAS`.

## 6. Verificación

`web/tests/themes.test.ts` corre dentro de `deno task test` (y `test:node`) y verifica
automáticamente:

1. Paridad exacta entre `web/ui/lib/themes.css` y `web/ui/lib/themes.js` en las 6 paletas × 2 modos.
2. Los dieciocho roles exactos de §3.2 en hex minúsculo `#rrggbb`.
3. `focus === accent`, procedencia obligatoria (`official: true` solo en `classic`) y todos los
   contrastes WCAG AA (≥ 4,5:1) y borde estructural (≥ 1,3:1) de §3.3.
4. Preferencia `system` reactiva, persistencia y suscripción en `web/ui/lib/theme.js`.

## 7. Relación

- [`prototipo.md`](prototipo.md) — contrato de datos del prototipo, catálogo y congelado.
- [`ui-generativa.md`](ui-generativa.md) — visión de producto, shell y sistema de diseño en capas.
- [`../modo-serve.md`](../modo-serve.md) — `serve` y `web-basic` como composiciones de plugins.
- [`../README.md`](../README.md) — índice de los documentos de desarrollo.
