# `@rorqual/webui` — base general de cliente web, sistema de diseño y widgets

| Campo      | Valor                                                                                                                                                                                 |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Implementado (`D320`, recortado a primitivas mínimas en `D330`) y abierto a mejoras incrementales.**                                                                                |
| Origen     | Revisión de `@rorqual/webui` tras `D318`: el paquete había nacido como depósito de `/lib/*` compartidos entre `web-basic` y `web-a2ui`, con acoplamientos a chat y A2UI.              |
| Ámbito     | Frontera del paquete, separación en tres capas ortogonales, subpaths programáticos tipados, sistema de diseño general y temas v2.                                                     |
| Decisiones | **`D318`** (cerrada: extracción de `@rorqual/webui`), **`D320`** (generalización por capas y subpaths tipados), **`D330`** (recorte de paneles de Ajustes fuera de `@rorqual/webui`). |
| Documentos | [`../a2ui/kit.md`](../a2ui/kit.md), [`../web-paquetes.md`](../web-paquetes.md), [`web-como-extensiones.md`](web-como-extensiones.md), [`../decisiones.md`](../decisiones.md).         |

---

## 1. Principio rector: qué entra y qué no entra en `@rorqual/webui`

`@rorqual/webui` **no es una librería de chat** ni un depósito automático de código repetido entre
`web-basic` y `web-a2ui`.

- **Qué entra:** piezas fundacionales para construir **cualquier interfaz web** sobre Rorqual
  (dashboards, monitores de ejecuciones, paneles operativos, IDEs web, clientes A2UI o chats):
  transporte HTTP/SSE, estado de sesión, sistema de diseño base, temas v2 y primitivas interactivas
  neutras (`createTabs`).
- **Qué queda fuera:** lógica o layout específicos de conversación —burbujas de mensaje, composer,
  colas de chat, `followTail` de transcript, recibos de acciones A2UI— y paneles específicos de
  Ajustes de los clientes de Rorqual (proveedores, buscador, selector de temas y ventana de Ajustes,
  retirados de `@rorqual/webui` en `D330`), aunque dos clientes los compartan.
- **Qué entra solo como utilitario opt-in y neutro:** el renderizado Markdown seguro
  (`@rorqual/webui/markdown`) y la copia de bloques de código, desacoplados de clases de chat
  (`.rq-prose`, `.md-code` en lugar de `.message-content`).

---

## 2. Arquitectura en tres capas ortogonales

Cada capa se puede consumir por separado, tanto vía assets servidos en `/lib/*` como por subpaths
programáticos tipados (compatibles con navegador, Deno, Node y Bun, sin requerir `lib: ["DOM"]`):

| Capa                             | Subpath                                                                              | Qué contiene                                                                                                                                                                                                        | Dependencia de DOM                        |
| -------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Cliente y estado (headless)**  | `@rorqual/webui/client`                                                              | `createApi` (con `request()` genérico, sin rutas A2UI), `SseParser`, `streamEvents` (jitter + `Last-Event-ID`), `createSessionController`, `run-state`, `streaming`, `approval`, `execution-modes`, `model-catalog` | Ninguna                                   |
| **Sistema de diseño y temas v2** | `@rorqual/webui/themes` + CSS (`/lib/tokens.css`, `/lib/themes.css`, `/lib/kit.css`) | Tokens de forma del kit, 18 roles × 6 paletas × 2 modos, modo reactivo `system` (`prefers-color-scheme`), primitivas neutras `.rq-*`                                                                                | Solo navegador para CSS y `/lib/theme.js` |
| **Primitivas interactivas**      | `@rorqual/webui/widgets`                                                             | `createTabs` (WAI-ARIA con flechas, `Home`/`End` y `destroy()`); los paneles específicos de Ajustes viven en `@rorqual/web-a2ui` y `@rorqual/web-basic` (`D330`)                                                    | Estructural / inyectable                  |
| **Markdown (opt-in)**            | `@rorqual/webui/markdown` + `/lib/markdown.css`                                      | `markdownNodes`, `enhanceCodeBlocks`, `copyCodeText` (con respaldo sin `navigator.clipboard`), `.rq-prose` y `.md-code`                                                                                             | Estructural / inyectable                  |

El entrypoint raíz `@rorqual/webui` conserva sin cambios `{ assets, WebAsset, version }` para los
arneses CLI (`D317`–`D318`).

---

## 3. Qué se resolvió en `D320`

1. **Desacoplamiento de chat y A2UI:**
   - `api.js` retira `sendAction` (específico de A2UI) y expone `request(path, init)` genérico.
   - `markdown.css` deja de exigir `.message-content` y define `.rq-prose` + `.md-code`, dando a
     `web-a2ui` tablas GFM, citas, reglas, task lists e imágenes degradadas sin duplicar CSS.
   - `settings-window.css` se separa de `theme-settings.css`; `tabs.js` generaliza
     `settings-tabs.js` (que queda como alias); `provider-panel.js` se separa de `model-catalog.js`.
2. **Sistema de diseño unificado y contrato verificado:**
   - `tokens.css` centraliza los tokens de forma del kit y elimina la duplicación de `:root` en
     `web/basic/styles.css` y `web/a2ui/styles.css`.
   - `kit.css` añade primitivas neutras `.rq-*` listas para construir apps web fuera del chat.
   - `theme.js` y `theme-settings.js` suman preferencia `system` reactiva y swatches compatibles con
     la CSP `style-src 'self'` mediante `[data-tema][data-theme]` en `themes.css`.
   - `web/tests/themes.test.ts` verifica automáticamente paridad `themes.css` ↔ `themes.js`,
     procedencia e invariantes de contraste de [`../a2ui/kit.md`](../a2ui/kit.md) §3.3.
3. **Capa headless y subpaths tipados:**
   - Nuevo `session-stream.js` (`createSessionController`) para conectar cualquier interfaz web a
     una sesión sin reimplementar `lastSeq`, generaciones de stream, aprobaciones ni manejo de
     `401`/`404`.
   - Subpaths `./client`, `./themes`, `./markdown` y `./widgets` publicados en JSR y npm con tipos
     explícitos (sin `--allow-slow-types`, compatibles con `skipLibCheck: false` sin
     `lib: ["DOM"]`).

---

## 4. Mejoras pendientes para próximos cortes

- **Validación estática (`checkJs`) sobre `web/ui/lib/*.js` (`P8.12`):** hoy `deno task check` y
  `tsc` validan los entrypoints `.ts` de `web/ui/src/`, pero los módulos fuente en `web/ui/lib/*.js`
  siguen sin chequeo estricto de JSDoc.
- **Migración interna de `web-basic` sobre `createSessionController`:** `web-basic/app.js` aún
  mantiene su propio manejo manual de `openStream`/`handleFrame`; adoptarlo reduciría el shell de
  `web-basic` y ejercitaría el controlador en el camino real del navegador.
- **Canje de cookie (`POST /auth/exchange`) en `sse.js` ante `401`:** hoy solo `api.js` realiza el
  intercambio automático; añadir un callback opcional `onUnauthorized` o soporte de canje en
  `streamEvents` cerraría la asimetría al caducar la cookie con el stream abierto.
- **Peso del artefacto npm:** `web/ui/package.json` publica tanto `dist/` (que incluye
  `assets.generated.js` y `dist/lib/*.js`) como `lib/` crudo; revisar si `lib/` debe mantenerse como
  archivos CSS/JS servibles desde disco o si conviene empaquetar solo `dist/` + CSS.
- **Retirada de helpers legados en un próximo `MINOR`:** `settings-tabs.js` quedó retirado en
  `D330`; los helpers de `rorqual.model.v1` en `model-catalog.js` siguen por compatibilidad y pueden
  deprecarse con aviso cuando no tengan consumidores.
