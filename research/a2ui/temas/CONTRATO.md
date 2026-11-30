# Contrato de temas v2

Cinco paletas, dos modos, dieciocho roles. Este documento fija qué significa cada rol, qué
invariantes se validan y de dónde sale cada color.

## Archivos

| Archivo | Qué es |
| --- | --- |
| `temas.css` | Variables CSS por `[data-tema][data-theme]`. Solo color. **Generado.** |
| `temas.js` | `window.RORQUAL_TEMAS`: tokens, procedencia y cambios. **Generado.** |
| `generar.mjs` | Regenera los dos anteriores desde `datos.js` + `motor.js`. |
| `verificar.mjs` | Valida estructura, metadata, contraste y que el CSS coincida. |
| `datos.js` | Paletas originales de cada familia. |
| `motor.js` | Mapeo a roles y ajustes. Fuente de verdad. |

No se editan `temas.css` ni `temas.js` a mano: se regeneran.

## Los 18 roles

| Rol | Uso | De dónde sale |
| --- | --- | --- |
| `canvas` | Fondo de página | Fondo publicado de la familia |
| `surface` | Tarjeta, panel | Paso de superficie publicado o derivado |
| `surface-2` | Campo, chip | Paso secundario o derivado |
| `ink` | Texto principal | Texto publicado |
| `muted` | Texto secundario | Paso tenue publicado o derivado |
| `border` | Línea de separación | Paso de borde publicado o estructural a 1,35:1 |
| `border-strong` | Borde de control | Paso fuerte o derivado |
| `accent` | Acción, enlace, foco | Acento publicado, corregido a 4,6:1 si hace falta |
| `accent-ink` | Texto sobre acento | Derivado por contraste |
| `accent-weak` | Fondo de acento tenue | Tinte del acento |
| `danger` | Estado de peligro: relleno sólido y texto de error | Color publicado de la familia, corregido a 4,6:1 sobre `surface` si hace falta |
| `danger-ink` | Texto sobre relleno de peligro | Derivado por contraste sobre `danger` (blanco, lienzo oscuro o negro) |
| `danger-weak` | Tinte de insignia | Tinte del peligro |
| `warning` | Aviso | Color publicado |
| `warning-weak` | Tinte de insignia | Tinte del aviso |
| `success` | Éxito | Color publicado (Rosé Pine usa `foam`) |
| `success-weak` | Tinte de insignia | Tinte del éxito |
| `focus` | Anillo de foco | Igual a `accent` |

## Invariantes

1. **Dieciocho roles exactos** por tema y por modo. Los diez juegos (5 × 2) tienen las mismas claves.
2. **Hex minúsculo** `#rrggbb` en todos los tokens.
3. **`focus === accent`.** Un solo color de foco.
4. **Contraste:** texto, tenue, acento, botón, **relleno de peligro** y **error** ≥ 4,5:1; borde ≥
   1,3:1; insignia ≥ 4,5:1.
5. **La insignia es tinta sobre el tinte:** el par auditado es `ink` sobre cada `*-weak`, no el color
   del estado como texto.
6. **El peligro tiene dos pares.** `danger-ink` sobre `danger` audita el relleno sólido; `danger`
   sobre `surface` audita el error de un campo. Ninguno queda fuera del contrato.
7. **El borde 1,3:1 es criterio del kit** para que la línea se vea, no el 3:1 de WCAG para
   componentes. No se presenta como AA.
8. **El contrato es solo color.** Sombras, densidad, tipografía, radios y movimiento son del kit y no
   cambian con la paleta.
9. **Procedencia obligatoria.** Ningún tema entra sin `basedOn`, `license`, `url` y `official`.

## Procedencia

Cada tema declara:

```json
{
  "id": "rorqual-zenbones",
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
- Los derivados se llaman **Rorqual + familia**; el crédito va en el kit y en la tabla de fuentes.
- `changes` documenta cada retoque: `mode`, `role`, `from`, `to`, `delta`, `reason`. Vacío en Classic
  y Zenbones.
- Nord: la variante clara es interpretación; Nord no publica tema claro oficial.
- Rosé Pine no tiene verde: `success` es `foam` y `warning`, `gold`.

## Tokens del kit

El color es el contrato; el resto de los tokens es del kit y no cambia con la paleta. Viven en el CSS
de [`../kit/index.html`](../kit/index.html) y se congelan con él:

| Familia | Valores |
| --- | --- |
| Espaciado | 4, 8, 12, 16, 24, 32, 48 px (`--s1`–`--s7`) |
| Radios | 6 px control, 10 px bloque, 14 px tarjeta, 999 px píldora |
| Control | 38 px cómodo, 32 px compacto; padding 14 / 10 px |
| Tipografía | 12, 13, 14, 16, 20, 26, 34 px; interlineado 1,5; una sans y una mono |
| Sombras | dos: `--shadow-1` y `--shadow-2` |
| Movimiento | 120 ms rápido, 200 ms medio, una curva |

## Versionado

- `contract: 2` identifica el **conjunto de roles**. v2 es v1 más `danger-ink`; cambiar, agregar o
  quitar otro rol exige `contract: 3` y migración.
- `version` (semver) identifica los **tokens**. Cualquier cambio de hex exige subir la versión y
  regenerar. La versión vigente es `2.0.0`.
- Los consumidores pueden comparar `contract` para rechazar un catálogo incompatible.

## Cómo lo consume el kit

```html
<html data-tema="classic">
  <link rel="stylesheet" href="../temas/temas.css" />
  ...
  <select id="tema">
    <option value="classic">Rorqual Classic</option>
    <!-- ... -->
  </select>
  <script src="../temas/temas.js"></script>
</html>
```

El kit:

1. aplica `data-tema` en `<html>` y lo guarda en `localStorage` (`rorqual-tema`);
2. mantiene `data-theme="light|dark"` independiente de la paleta;
3. muestra la procedencia del tema activo debajo del selector;
4. dibuja el relleno sólido de peligro con `background: var(--danger)` y
   `color: var(--danger-ink)`.

## Cómo agregar un tema

1. Agregar la paleta original en `datos.js`.
2. Agregar el tema en `motor.js` con `original`, `fix` si hace falta, `official`, `basedOn`, `license`,
   `url` y `note`.
3. `node generar.mjs`.
4. `node verificar.mjs` hasta que pase.
5. Agregar el `<option>` en `research/a2ui/kit/index.html`.
6. Actualizar `research/a2ui/temas/index.html` con la ficha y la tabla de fuentes.
7. Subir `version` y, si cambió el conjunto de roles, `contract`.

## Verificación

```sh
cd research/a2ui/temas
node generar.mjs
node verificar.mjs
```

Salida esperada: la tabla de los diez juegos y

```
OK · contrato 2 · tokens v2.0.0 · 5 temas × 2 modos × 18 roles · 10 retoques
```

El verificador también comprueba que el kit declare `data-tema="classic"`, cargue `temas.css` y
`temas.js`, tenga el selector `#tema` y use `--danger-ink` en el relleno de peligro.

## Rellenos y estados

- Un relleno sólido de estado usa el par `role`/`role-ink`. Hoy solo `danger` lo necesita; si
  aparece otro, se agrega su tinta con el contrato siguiente, no se improvisa con `#fff`.
- El estado como texto se audita contra `surface`. Nord y Rosé Pine Dawn no llegaban con el rojo
  publicado y se movió la luminosidad lo justo.
- Sin deudas de color abiertas: los dos usos que quedaban fuera del contrato están cubiertos por
  `danger-ink` y por el par de error.

## Estado

- Temas: **Rorqual Classic** (default), **Rorqual Zenbones**, **Rorqual Nord**, **Rorqual
  Catppuccin**, **Rorqual Rosé Pine**.
- Contrato 2 · tokens v2.0.0 · 18 roles.
- Original: 16 pares bajo el contrato; ajustado: 0. Diez retoques de color o borde y seis insignias.
- Nord: el peligro se corrige en los dos modos (`#bf616a` → `#a94e58` en claro y → `#f7949b` en
  oscuro, con tinta oscura). Rosé Pine Dawn: `#b4637a` → `#a95970`.
- Ficha comparativa: [`index.html`](index.html).
- Kit: [`../kit/index.html`](../kit/index.html).
