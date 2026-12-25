# Changelog

Los cambios de sistema o código se registran aquí. El detalle de desarrollo y las decisiones viven
en `dev-docs/`.

## Sin publicar

### Añadido

- **Tema `Rorqual Radio City` (`radiocity`) en `@rorqual/webui` (`web-a2ui` y `web-basic`).** Se
  añade la sexta paleta al contrato de temas v2 (`RORQUAL_TEMAS` sube a `2.1.0`, con soporte de
  `attribution` opcional en `ThemeEntry`/`themeSourceLabel` para mostrar «Inspirado en Radio CITTSB
  - Sebarocks»). Inspirada en la paleta pastel de Radio CITTSB (`#fefdca`, `#d6f2f1`, `#d6f9b5`,
    `#a5dee5`, `#70a1d7`, `#f47c7c`), con variante clara ajustada por OKLab para WCAG AA (≥ 4,5:1) y
    variante oscura en tres bloques cromáticos (oro oscuro, cian petróleo y verde lima profundo)
    donde los cinco colores vivos originales se usan sin retoques. Disponible automáticamente en el
    selector de temas de `web-a2ui` y `web-basic`.

## 0.3.0 — publicado

### Añadido

- **Borrado de sesiones en la barra lateral de `web-a2ui`.** Cada fila de sesión añade un botón
  `Borrar` con confirmación en dos pasos (`¿Seguro?`, ventana de 3 s en `web/a2ui/lib/confirm.js`),
  cierre previo del stream SSE si se borra la sesión abierta (con reapertura ante `409 conflict`) y
  limpieza del estado local de la sesión eliminada.
- **Pestaña Buscador en Ajustes de `web-a2ui` y administración `/web-search` (`D329`).**
  `@rorqual/harness` añade `webSearchAdmin`, `fileWebSearchConfigStore` (`<config>/web-search.json`,
  sin secretos, prevalece sobre `RORQUAL_WEB_SEARCH`) y `webSearchRoutesComponent`
  (`GET/PUT/DELETE /web-search`, `PUT/DELETE /web-search/backends/:id/credential` y
  `POST /web-search/backends/:id/test`). `@rorqual/webui` añade la primitiva `.rq-switch` en
  `kit.css`, y `web-a2ui` enlaza `/lib/kit.css` y monta la pestaña **Buscador** en Ajustes con
  soporte para Nivel 1 (Brave Search, Tavily y SearXNG con botón de prueba), Nivel 2 (respaldo
  nativo del proveedor LLM con diagnóstico del modelo predeterminado) y desactivado; los cambios se
  aplican en la próxima sesión.
- **Respaldo nivel 2 de búsqueda web en `@rorqual/providers` (`D328`).** Los cuatro dialectos
  oficiales (`openrouter-chat`, `google-interactions`, `openai-responses` vía `openai-auto` y
  `anthropic-messages`) declaran `capabilities.webSearch: true` exclusivamente sobre su origen
  oficial y traducen `LlmRequest.webSearch` a su server tool nativa (`openrouter:web_search`,
  `google_search`, `web_search` y `web_search_20250305`) junto a las function tools de Rorqual. Las
  rutas compatibles (`openai-compatible`, DeepSeek sobre plantilla `anthropic` y proxies no
  oficiales) quedan excluidas para evitar errores 400. `deno task smoke:web-search` incluye pruebas
  opt-in en vivo contra esos cuatro proveedores.
- **Búsqueda web (`web_search`) con contrato único en cascada (`D327`).** `@rorqual/harness`
  incorpora `WebSearchService`, `webSearchProvider`, `webSearchTools`, el contrato de respaldo de
  nivel 2 (`Llm.capabilities.webSearch` y `LlmRequest.webSearch` preservado en `projectLlm`,
  `stampLlm` y `boundLlm`) y tres adaptadores portables sobre `WebFetchPort`: `braveSearchBackend`,
  `tavilySearchBackend` y `searxngSearchBackend`, más el resolutor `resolveWebSearchBackend`
  (`credentials.json` y `BRAVE_API_KEY`/`TAVILY_API_KEY`/`SEARXNG_URL`/`RORQUAL_WEB_SEARCH`). Las
  composiciones con capacidades (`dev`, `a2ui`, `delegating`, `creator`) montan `webSearch` con la
  clase `web.search` en `allow` por defecto (configurable a `ask`/`deny`), excluyendo `minimal`.
  Incluye vistas CLI (`toolView`) y ACP (`kind: "search"`), proyección `modelResult` delimitada como
  datos externos no confiables y smoke opt-in `deno task smoke:web-search`.
- **Techo de modo de ejecución por despliegue (`D324`).** Nuevo flag `--max-execution-mode`
  (`read-only < workspace-write < full`). Sin el flag, el techo es el modo de ejecución resuelto; un
  default de perfil o implícito por encima se recorta con aviso y el perfil no puede elevarlo. Las
  peticiones explícitas por encima del techo fallan con `403 mode_exceeds_ceiling` antes de
  consultar el backend, y las sesiones existentes con un modo mayor quedan bloqueadas sin tocar su
  `.jsonl` (`list`/`view` publican `blocked`, `delete` sigue funcionando y
  `open`/`run`/`reload`/`fork`/`clone` fallan con `403`). `GET /execution-modes` publica el campo
  `ceiling` y marca `available: false` para los modos por encima del techo.

### Cambios

- **Recorte rupturista de `@rorqual/webui` a primitivas mínimas (`D330`).** Se retiran de
  `@rorqual/webui` los paneles y hojas específicos de Ajustes (`/lib/provider-panel.js`,
  `/lib/provider-settings.css`, `/lib/theme-settings.js`, `/lib/theme-settings.css`,
  `/lib/settings-window.css` y `/lib/settings-tabs.js`), la re-exportación de `provider-panel.js` en
  `model-catalog.js`, y los exports `createProviderPanel`, `providerDefaultReady`,
  `providerErrorMessage`, `renderThemePanel` y `createSettingsTabs` de `@rorqual/webui/widgets` (que
  conserva solo la primitiva genérica `createTabs`). Esos paneles pasan a vivir directamente en
  `@rorqual/web-a2ui` (bajo `/a2ui/lib/*`) y `@rorqual/web-basic` (bajo `/lib/*`).
  `@rorqual/webui/themes` conserva `themeSourceLabel` y `activeThemeSummary` como helpers puros.
- **`--execution-mode` pasa a fijar también el techo implícito (`D324`).** Un despliegue arrancado
  con `--execution-mode read-only` o `workspace-write` ya limita a los clientes autenticados en
  lugar de fijar solo el default de las sesiones nuevas. Sin flags el comportamiento sigue siendo
  `full`; para separar default y techo se usa `--max-execution-mode`. El formato `.jsonl` no cambia.
- **Colapsado uniforme de bloques y reubicación de superficies actualizadas en `web-a2ui`
  (`D323`).** Todas las tarjetas de tool (incluida `render_ui`) y los recibos de acción usan la
  misma fila compacta de una línea con resumen truncado y botón `Expandir`/`Contraer`; solo las
  respuestas de texto permanecen siempre abiertas. La superficie activa o recién actualizada queda
  expandida en el turno actual (reubicando el bloque vivo cuando el usuario respondió por chat, sin
  obligar a scrollear arriba), mientras que las tarjetas congeladas, reemplazadas, rechazadas y los
  recibos de acción exitosos se contraen automáticamente a una línea.
- **Endurecimiento del prompt y errores accionables en A2UI (`D322`).** `render_ui` documenta en su
  prompt los cuatro sobres del protocolo (`createSurface`, `updateComponents`, `updateDataModel` con
  `path`/`value`, y `deleteSurface`), el formato de `@checks`, la estructura de `Action` y los
  campos internos de `KeyValue.rows` y `Select.options` derivados de `catalog.json`, e incluye
  ejemplos validados de creación con `@checks` y actualización parcial. Los rechazos de
  `protocol.js` y `surface.js` informan claves permitidas, tipos/funciones disponibles y tipos
  dinámicos esperados.

### Correcciones

- **Re-montaje de superficies A2UI congeladas al actualizarse y replay cronológico (`D322`).** En
  `web-a2ui`, cuando el agente envía `updateComponents` o `updateDataModel` sobre un `surfaceId` ya
  congelado por una acción, el cliente conserva el bloque congelado en su turno como historial y
  monta una nueva instancia viva en el turno actual; `deleteSurface` retira una superficie viva pero
  preserva en el DOM los bloques congelados. Al recargar la sesión, los `uiSnapshot` se aplican en
  orden cronológico sobre la instancia de cada turno (`web/a2ui/lib/surfaces.js`).

## 0.2.2 — publicado

### Añadido

- **Subpaths programáticos tipados en `@rorqual/webui` (`D320`).** Se publican
  `@rorqual/webui/client` (capa headless con `createApi`, `streamEvents`, `createSessionController`,
  `run-state`, `streaming`, `approval`, `execution-modes` y `model-catalog`),
  `@rorqual/webui/themes`, `@rorqual/webui/widgets` (`createTabs`, `createProviderPanel`,
  `renderThemePanel`) y `@rorqual/webui/markdown` (opt-in), con tipos compatibles con JSR y
  TypeScript `strict` sin requerir `lib: ["DOM"]`.
- **Sistema de diseño general y temas v2 reactivos (`D320`).** Nuevas hojas `/lib/tokens.css`
  (fuente única de tokens de forma del kit), `/lib/kit.css` (primitivas neutras `.rq-*`) y
  `/lib/theme-settings.css` (desacoplado de `settings-window.css`). El gestor de temas añade modo
  **Sistema** reactivo (`prefers-color-scheme`) y swatches CSP-safe en las tarjetas de paleta;
  `web/tests/themes.test.ts` verifica automáticamente paridad `themes.css` ↔ `themes.js` y
  contrastes WCAG/kit.
- **Controlador headless de sesión y mejoras en widgets (`D320`).** Nuevo `session-stream.js`
  (`createSessionController`), `api.request(path, init)` genérico, _jitter_ en `sse.js`, teclas
  `Home`/`End` y `destroy()` en `tabs.js`, y `provider-panel.js` separado de `model-catalog.js` con
  `doc` inyectable, filtro de modelos y mensajes seguros por `ApiError.code`.
- **Backend de sandbox de Windows 11 24H2+ con Microsoft MXC (`D321`, `P37`).** `@rorqual/sandbox`
  incorpora validación de rutas Win32 (rechazando raíces de volumen, UNC y WSL), el backend `mxc`
  (`buildMxcRequest`, `quoteWin32Argv`, `mxcProbeCommand`, `readMxcVerdict`, `mxcBackend`,
  `executeMxcRunner`) con grado `partial`, telemetría desactivada y denegaciones deterministas vía
  `captureDenials` (`[rorqual-mxc: denied]`), y el probe en dos pasos en `probeSandbox`. Los arneses
  de Deno, Node y Bun incluyen su puente `mxc-runner`, empaquetan la dependencia
  `@microsoft/mxc-sdk` (`^1.2.0`) y resuelven automáticamente `bin/<arch>/wxc-exec.exe`
  (`RORQUAL_MXC_EXEC` → `@microsoft/mxc-sdk` → `PATH`) sin pasos manuales;
  `examples/containment-smoke.ts` cubre Windows MXC además de Linux `bwrap`.

### Cambios

- **Desacoplamiento de chat y A2UI en `@rorqual/webui` (`D320`).** `api.js` retira `sendAction` (que
  pasa a `web/a2ui/app.js` vía `api.request`), `markdown.css` usa clases neutras (`.rq-prose`,
  `.md-code`) aportando estilos GFM completos a `web-a2ui`, y `web-basic`/`web-a2ui` eliminan la
  duplicación de `:root` y de reglas markdown en favor de `/lib/tokens.css` y `/lib/markdown.css`.
- **Entorno de `shell` en Windows.** `shellProvider` compara `envAllowlist` de forma insensible a
  mayúsculas cuando `pathStyle === "win32"` (`Path`/`SystemRoot` → `PATH`/`SYSTEMROOT`), los hosts
  aportan la allowlist de entorno de Windows y `denoCommandRunner` usa `taskkill /T /F` al abortar
  en Windows.
- **Permisos portables del CLI en Deno y fin de línea LF en el repositorio.** `deno task rorqual`,
  las tareas `example:deno:*`, el shebang de `hosts/deno/bin.ts` y los comandos de instalación en la
  documentación pasan a usar `--allow-env --allow-net --allow-read --allow-write --allow-run` sin
  rutas `$HOME/...` ni lista fija de comandos Linux en los flags de Deno, para funcionar igual en
  Linux, macOS y Windows (la frontera sigue en `fs`, `shell`, `approval` y el sandbox del SO). Se
  añade `.gitattributes` con `eol=lf` (y `eol=crlf` para `*.bat`/`*.cmd`) para evitar fallos de
  checkouts CRLF en Windows.

## 0.2.1 — publicado

### Correcciones

- **`exited` en `nodeMcpStdio` / `bunMcpStdio` sin bloqueo por `stdout` pausado.** `nodeMcpStdio`
  resuelve `exited` con el evento `"exit"` del proceso en lugar de `"close"`, evitando timeouts al
  matar el proceso cuando quedan bytes sin leer en `stdout` o cuando un nieto (`dash` + `cat` en
  Ubuntu) cierra el pipe después del padre.

## 0.2.0 — publicado

### Añadido

- **Raíces XDG Base Directory y `rorqual migrate-home` (`D319`).** Las instalaciones nuevas separan
  configuración (`~/.config/rorqual`: `profiles/`, `credentials.json`, `providers.json`,
  `AGENTS.md`), datos (`~/.local/share/rorqual`: `sessions/`, `extensions/`, `rules/`, `skills/`) y
  caché (`~/.cache/rorqual`: `providers/<id>/models.json`), usando `%APPDATA%`/`%LOCALAPPDATA%` en
  Windows. `RORQUAL_HOME` prevalece sobre las cuatro raíces. Si existe `~/.rorqual` con datos y no
  hay directorios XDG poblados, se adopta con aviso en `stderr` sin mover archivos; el comando
  explícito `rorqual migrate-home [--dry-run]` copia cada entrada conocida a su raíz XDG, falla
  cerrado ante colisiones antes de escribir y conserva `~/.rorqual`.
- **Guía de compatibilidad `docs/versiones.md`.** Documenta la migración de `0.1.x` a `0.2.0`
  (retiro de addons globales y migración a XDG).
- **Paquete compartido `@rorqual/webui` (`D318`).** Reúne los 18 assets compartidos de `/lib/*`
  (incluyendo `marked.esm.js` con su licencia, el sistema de temas
  `themes.css`/`theme.js`/`themes.js`, el panel de temas `theme-settings.js` y la copia rápida de
  bloques de código `code-copy.js` + `markdown.css`) en un paquete puro de datos publicado en JSR y
  npm. `@rorqual/web-basic` y `@rorqual/web-a2ui` dependen de él y dejan de incluir copias
  duplicadas de `/lib/*` y `themes.css` (mapa actualizado a 13 paquetes y 21 publicaciones).
- **Temas persistentes en `web-a2ui` y botón «Copiar» en bloques de código.** Ambos clientes web
  comparten el panel de paletas v2 con persistencia en `localStorage`, detección de modo oscuro del
  sistema sin parpadeo y copia rápida en todos los bloques de código markdown.

### Cambios

- **Clientes web incluidos en los arneses CLI (`D317`).** `@rorqual/harness-deno` y
  `@rorqual/harness-node` dependen directamente de `@rorqual/web-basic` y `@rorqual/web-a2ui`, así
  que `rorqual web-basic` y `rorqual web-a2ui` están disponibles tras instalar el CLI globalmente en
  Deno, Node y Bun sin paquetes extra ni import maps manuales. `@rorqual/harness` sigue libre de UI.
- **Modos web unificados en `@rorqual/launcher`.** `webBasicComposition`, `webA2uiComposition` y
  `createWebComposition` viven en `@rorqual/launcher` (`defaultModes()`). `@rorqual/web-basic` y
  `@rorqual/web-a2ui` pasan a ser paquetes puros de assets (`assets`, `WebAsset`, `version`), sin
  dependencias de `@rorqual/harness` ni `@rorqual/launcher`.

### Correcciones

- **Abort de `CommandRunner` en Deno y Bun con descendientes que retienen pipes.**
  `denoCommandRunner` pasa a `spawn()` y cancela los lectores de `stdout`/`stderr` al abortar la
  señal para asentar la promesa aunque un nieto conserve los pipes abiertos. `bunCommandRunner` y
  `bunMcpStdio` delegan en `@rorqual/platform-node` (`detached` + `kill(-pid)`), matando el grupo
  completo.

### Retirado

- **Addons opcionales de D312 (`D317`).** Se retiran `discoverAddons`, `WEB_ADDON_SPECS`,
  `WebAddon`, `mergeModes`, `LaunchConfig.modeHints`, el parámetro `hints` de `renderModes`, las
  `peerDependencies` de `@rorqual/web-basic`/`@rorqual/web-a2ui` y sus exports `mode`.

## 0.1.1 — publicado

Corrige el arranque del CLI en Deno cuando no hay ningún addon web instalado.

### Correcciones

- `discoverAddons` reconoce el error de import map de Deno
  (`Import "…" not a dependency and not in import map`) como «addon no instalado». Antes, el CLI
  base fallaba al arrancar en una instalación limpia de JSR.

## 0.1.0 — publicado

Primer release de la familia. Publica Stroma y Rorqual en JSR y npm desde el mismo tag y la misma
versión.

### Paquetes

- `@rorqual/stroma`, `@rorqual/harness`, `@rorqual/launcher`, `@rorqual/sandbox` y
  `@rorqual/providers` en JSR y npm.
- Stroma se publica como `@rorqual/stroma` (D315): el scope `@stroma` no se usa y la separación con
  Rorqual queda en el código, no en el namespace.
- `@rorqual/platform-deno` y `@rorqual/harness-deno` en JSR; `@rorqual/platform-node`,
  `@rorqual/platform-bun` y `@rorqual/harness-node` en npm.
- `@rorqual/harness-node` cubre Node y Bun con la raíz y el subpath `./bun`, y publica los `bin`
  `rorqual` y `rorqual-bun`.
- `@rorqual/providers` reúne OpenAI, OpenRouter, Anthropic y Google en un solo paquete con un
  subpath por proveedor.

### Clientes web

- `@rorqual/web-basic` y `@rorqual/web-a2ui` son addons opcionales que el arnés descubre al
  arrancar; no son dependencias de los arneses.
- Los artefactos npm de los clientes publican JavaScript con declaraciones en `dist/`; los assets
  viajan en el paquete y la tabla que los sirve se genera en el build.

### Distribución

- El formato de sesión se publica como **v1**, sin migradores ni lectores de versiones previas.
- `@rorqual/harness-deno` exporta `./bin`, así que el CLI se instala desde JSR con
  `deno install -g`.
- `tools/release.ts` implementa el procedimiento de release: chequeo de árbol y tag, build npm,
  dry-runs de ambos registros y publicación en orden de dependencias.
- `tools/artifact-smoke.ts` empaqueta, instala en un directorio limpio y prueba el CLI, los addons
  web y un consumidor TypeScript.
- `check:version` comprueba además que los `exports` apunten a archivos existentes, que todo paquete
  JSR tenga README y que los paquetes npm declaren descripción, repositorio canónico, README y
  LICENSE.
- Workflows de verificación y de release en GitHub Actions; el release usa OIDC para JSR y npm.
