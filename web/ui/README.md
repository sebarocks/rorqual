# @rorqual/webui

Base general de cliente web, sistema de diseño, temas v2 y widgets del harness de Rorqual. Sin
dependencias de runtime y sin acoplamiento a un layout de chat: sirve para construir dashboards,
monitores de ejecuciones, paneles operativos, clientes A2UI o interfaces conversacionales sobre
`rorqual serve`.

## Instalación

```sh
npm install @rorqual/webui
# o en Deno / JSR
deno add jsr:@rorqual/webui
```

## Subpaths y capas

| Import                    | Qué expone                                                                                                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@rorqual/webui`          | Tabla pura de assets `/lib/*` (`assets`, `WebAsset`, `version`) para arneses HTTP                                                                                                                |
| `@rorqual/webui/client`   | Capa headless (sin DOM): `createApi`, `ApiError`, `SseParser`, `readFrames`, `streamEvents`, `createSessionController`, `run-state`, `streaming`, `approval`, `execution-modes`, `model-catalog` |
| `@rorqual/webui/themes`   | Contrato de temas v2 (`THEME_ROLES`, `THEME_IDS`, `themeSourceLabel`, `activeThemeSummary`, tipos)                                                                                               |
| `@rorqual/webui/widgets`  | Primitivas interactivas mínimas: `createTabs` (WAI-ARIA)                                                                                                                                         |
| `@rorqual/webui/markdown` | Utilidades opt-in de Markdown seguro sin HTML y copia de código: `markdownNodes`, `enhanceCodeBlocks`, `copyCodeText`, `extractCodeLanguage`                                                     |

## Hojas CSS en `/lib/*`

- `/lib/tokens.css` — tokens de forma del kit (espaciado, tipografía, radios, sombras, movimiento).
- `/lib/themes.css` — 18 roles de color × 6 paletas × 2 modos (compatible con swatches CSP-safe).
- `/lib/kit.css` — primitivas visuales neutras `.rq-*` (botones, campos, entradas, selectores,
  interruptores `.rq-switch`, badges, banners, tarjetas, diálogos, pestañas).
- `/lib/markdown.css` — tipografía GFM genérica (`.rq-prose`) y cabecera de bloques de código
  (`.md-code`).

Los paneles específicos de Ajustes (proveedores, buscador y selector de temas) viven en cada cliente
(`@rorqual/web-a2ui` y `@rorqual/web-basic`), no en `@rorqual/webui` (`D330`).

También se publica en JSR y npm. El artefacto npm publica JavaScript con declaraciones `.d.ts` en
`dist/` (compatibles con `strict` y `skipLibCheck: false` sin requerir `lib: ["DOM"]`).
