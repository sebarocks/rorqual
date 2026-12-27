# Búsqueda web (`web_search`) transversal a los perfiles

> **Histórico.** Adoptada e implementada (`D327`, `D328`, `D329`). La guía de usuario vive en
> [`../../docs/capacidades.md`](../../docs/capacidades.md#búsqueda-web), la validación en vivo en
> [`../deuda.md`](../deuda.md) (`P63`) y `WS5` (limpieza HTML en `http_fetch`) quedó diferida. Se
> conserva como registro de diseño.

| Campo        | Valor                                                                                                                                                                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Adoptada (`D327`, `D328`, `D329`).** Nivel 1 (Brave, Tavily y SearXNG), nivel 2 (`openrouter-chat`, `google-interactions`, `openai-responses` y `anthropic-messages`) y administración web (`<config>/web-search.json`, `/web-search*` y pestaña Buscador en `web-a2ui`) implementados; validación en vivo con claves reales seguida en **P63**; **WS5** diferida a otro cambio. |
| Origen       | Necesidad de búsqueda web real más allá de `http_fetch` —tanto en el perfil `chat` propuesto como en `dev`, `a2ui` y `creator`— para consultar documentación, incidencias y datos actuales sin depender de URLs conocidas de antemano.                                                                                                                                             |
| Ámbito       | Capacidad de búsqueda web (`web_search`) disponible en todos los perfiles con capacidades: contrato de puerto/proveedor, convivencia con server tools de proveedores LLM, aprobación, saneo y límites.                                                                                                                                                                             |
| Decisiones   | **D327**, **D328** y **D329** (cierran **WS1–WS5** y añaden administración web). Deuda de seguimiento: **P63** en [`../deuda.md`](../deuda.md).                                                                                                                                                                                                                                    |
| Evidencia    | [`rorqual/src/capabilities/web-search.ts`](../../rorqual/src/capabilities/web-search.ts), [`web-search-backends.ts`](../../rorqual/src/capabilities/web-search-backends.ts), [`rorqual/tests/web-search.test.ts`](../../rorqual/tests/web-search.test.ts), [`examples/web-search-smoke.ts`](../../examples/web-search-smoke.ts).                                                   |
| Verificación | `deno task verify` y `deno task smoke:web-search` en 0.                                                                                                                                                                                                                                                                                                                            |

Rorqual cuenta hoy con `http_fetch` ([`web.ts`](../../rorqual/src/capabilities/web.ts)), que lee una
URL concreta bajo política de aprobación, plazos y tope de bytes. Sin embargo, **`http_fetch` no
sustituye a `web_search`**: si el modelo no conoce la URL exacta, termina adivinando rutas o
quedándose en su fecha de corte.

Esta nota propone incorporar `web_search` como capacidad transversal a todos los perfiles con
herramientas (`dev`, `a2ui`, `creator` y el futuro `chat`), manteniendo el núcleo libre de APIs de
host y sin atar el producto a un único buscador comercial.

---

## 1. Problema y objetivo

En todos los perfiles operativos (programación, autoría, A2UI y chat general), buscar información
actualizada sigue un patrón de dos pasos:

1. **Descubrir (`web_search`):** emitir una consulta y recibir resultados acotados (título, URL,
   extracto breve y fecha si existe).
2. **Leer (`http_fetch`):** abrir solo las URLs relevantes cuando hace falta el contenido completo.

Hoy el paso 1 no existe como capacidad de Rorqual. La única mención vigente es el aviso de
deprecación del sufijo `:online` en OpenRouter apuntando a la server tool `openrouter:web_search`
([`proveedores.md`](../proveedores.md#L370)), que depende de un proveedor concreto y no cubre
Anthropic, OpenAI, Google, modelos locales ni otros endpoints compatibles de forma uniforme.

---

## 2. Tres arquitecturas posibles

### Opción 1 — Server tools nativas del proveedor LLM

Delegar la búsqueda al proveedor del modelo (`openrouter:web_search`, búsqueda nativa de Google
Gemini, `web_search` de OpenAI Responses / Anthropic).

- **A favor:** cero API keys adicionales para el usuario; latencia baja; sin código de scraping ni
  mantenimiento de adaptadores en Rorqual.
- **En contra:** no existe en modelos locales ni en todos los modelos/endpoints de OpenRouter; cada
  proveedor factura y formatea resultados distinto; la llamada ocurre dentro del proveedor, fuera de
  la política de `approval` y auditoría de capacidades de Rorqual.

### Opción 2 — Capacidad `web_search` pluggable en `@rorqual/harness`

Añadir un servicio `WebSearchService` y la tool `web_search` en `rorqual/src/capabilities/` (junto a
`web`), apoyado en `WebFetchPort` (100 % portable en Deno, Node y Bun) y en un proveedor de búsqueda
configurable (por ejemplo Tavily, Brave Search, Exa, Serper o una instancia propia de SearXNG).

- **A favor:** contrato idéntico en todos los modelos y proveedores; pasa por `approval`, auditoría,
  límites de resultados/bytes y `AbortSignal`; respeta la arquitectura _plugin-first_ y
  `check:no-host`.
- **En contra:** casi todos los buscadores con API estable requieren una clave propia (salvo SearXNG
  autoalojado o endpoints públicos frágiles sujetos a rate-limit/CAPTCHA).

### Opción 3 — Solo vía MCP o extensión externa

No añadir nada al núcleo y dejar que cada usuario instale un servidor MCP o extensión de búsqueda.

- **A favor:** cero mantenimiento en el núcleo.
- **En contra:** contradice el objetivo de que `web_search` esté disponible de forma homogénea en
  todos los perfiles desde el primer arranque, y exige configurar servidores externos antes de poder
  buscar.

### Dirección recomendada a evaluar: **contrato único con respaldo en cascada**

Separar el **contrato** (`WebSearchService` + tool `web_search` en los perfiles) del **backend** que
lo cumple:

1. Si el usuario configuró un backend de búsqueda (clave de Brave/Tavily/Exa o URL de SearXNG en su
   home XDG, o un proveedor MCP registrado), `web_search` lo usa de forma uniforme en cualquier
   modelo y con plena auditoría/aprobación de Rorqual.
2. Si no hay backend configurado y el proveedor LLM activo soporta búsqueda de servidor (p. ej.
   OpenRouter/Google/OpenAI/Anthropic), se puede optar por habilitar su server tool (ver **WS2**) o
   degradar limpiamente sin registrar una tool que siempre fallaría.

Así no se incrusta scraping frágil contra buscadores con CAPTCHA en el núcleo ni se rompe la
experiencia multi-modelo.

---

## 3. Qué hacen los otros harnesses en `research/`

| Sistema            | Enfoque de búsqueda web                                                                                | Notas relevantes para Rorqual                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| **`hermes-agent`** | Pareja `web_search` + `web_extract` dentro del toolset `web` (incluido en `coding`, `safe` y bundles). | Separa descubrimiento (`web_search`) de lectura limpia (`web_extract`); limita tamaño de extracto.            |
| **`UniiChat`**     | Búsqueda acotada por turno (`SEARCHES = 10` en `research/UniiChat/Tools.ts`, no versionado).           | Pone un tope explícito de búsquedas por turno para evitar bucles de consultas repetidas.                      |
| **`opencode`**     | Tool de búsqueda junto a `webfetch`, con permisos por acción y conversión de HTML a texto/markdown.    | Recuerda la importancia de no volcar HTML crudo de 1 MiB en la ventana de contexto tras buscar.               |
| **`codex`**        | Búsqueda ligada a la política de red del entorno (`network_access`) y al backend del proveedor.        | Refuerza que búsqueda y egreso de red comparten frontera de confianza, aunque el riesgo de lectura sea menor. |

---

## 4. Contrato propuesto (si se implementa)

### Interfaz de la tool `web_search`

- **Entrada mínima:** `query` (obligatorio, longitud acotada), `maxResults` (entero acotado, p. ej.
  1–10, default 5), opcionalmente `domains` (allowlist de dominios para esa consulta) y `recency`
  (`day` | `week` | `month` | `year`, si el backend lo soporta).
- **Salida estructurada y compacta:** lista acotada de `{ title, url, snippet, publishedAt? }`, con
  proyección textual limpia al modelo y tope estricto de bytes/caracteres por snippet para no inflar
  el contexto.
- **Límites y cancelación:** `timeoutMs`, `maxResults`, tope de búsquedas por turno y propagación de
  `AbortSignal`, igual que `http_fetch`.

### Seguridad y aprobación

- **Clase de operación propia:** `web.search` (separada de `web.fetch` y `web.mutate`), para que un
  perfil pueda permitir búsquedas (`web.search: "allow"`) sin abrir mutaciones HTTP ni lecturas
  arbitrarias a hosts internos.
- **Auditoría:** cada búsqueda emite `capability.operation` (`service: "web"`,
  `operation: "search"`, `reversibility: "reversible"`).
- **Inyección de prompt:** los snippets y títulos devueltos por terceros son **datos no
  confiables**; la proyección debe marcarlos como contenido externo sin mezclar instrucciones.
- **Privacidad:** `query` sale del host hacia el motor configurado; en perfiles sensibles sobre
  código privado, poder poner `web.search: "ask"` o `"deny"` en `approval.policy` da control
  explícito al operador.

---

## 5. Preguntas abiertas

### WS1 — ¿Qué backend funciona «sin configurar nada» o debe ser opt-in con credencial?

- **Opción A (opt-in con credencial o URL):** `web_search` solo se registra cuando hay un proveedor
  de búsqueda configurado (Tavily, Brave, Exa, SearXNG) o server tool activa. Cero roturas por
  CAPTCHA o scraping bloqueado, pero requiere un paso de configuración.
- **Opción B (backend público sin clave por defecto):** mejora el primer uso, pero cualquier
  endpoint público sin clave (scraping HTML, instancias públicas de SearXNG) es inestable y suele
  acabar bloqueado por anti-bot.

**Qué decide.** La fiabilidad en producción frente a la fricción del primer arranque.

### WS2 — ¿Cómo conviven la tool local `web_search` y las server tools de proveedor?

Si el usuario usa OpenRouter o Gemini con búsqueda nativa y además tiene `web_search` montada en la
sesión, el modelo vería dos mecanismos distintos de búsqueda.

- **Opción A:** precedencia explícita (si hay backend propio configurado, domina la tool de Rorqual
  y se desactiva la server tool; si no hay backend propio y el proveedor ofrece búsqueda nativa, se
  habilita esa vía).
- **Opción B:** exponerlas como dos capacidades separadas elegibles en el perfil/proveedor.

**Qué decide.** Cómo se evita duplicación, cómo se refleja en la trayectoria/uso y cómo aplica la
política `web.search` cuando la búsqueda ocurre en el proveedor.

### WS3 — ¿Cuál es la política por defecto de `web.search` en cada perfil?

- En `chat` y `a2ui`: previsiblemente `allow` (flujo conversacional sin interrupciones).
- En `dev` y `creator`: decidir si nace en `allow` (como búsqueda de solo lectura de documentación)
  o en `ask` (por privacidad: una query mal formulada podría incluir nombres internos del repo).

### WS4 — ¿Entra también en `minimal` o «todos los perfiles» excluye `minimal`?

Hoy `minimal` se define por contrato como **cero herramientas** (`shipped.ts`: _"vuelta explícita al
árbol mínimo"_). Incluir `web_search` en `dev`, `a2ui`, `creator` y `chat`, dejando `minimal` sin
tools, preserva esa garantía de escape limpio. Conviene confirmar si esa es la intención.

### WS5 — ¿Hace falta mejorar `http_fetch` para leer páginas HTML tras `web_search`?

Hoy `http_fetch` devuelve el cuerpo crudo hasta 1 MiB. Si un modelo busca con `web_search` y luego
abre una página web moderna con `http_fetch`, recibirá cientos de KB de HTML/JS/CSS en vez del texto
del artículo. Conviene decidir si el corte de `web_search` incluye una proyección opcional a texto
limpio/markdown en `http_fetch` (al estilo `web_extract` de Hermes / `webfetch` de OpenCode) o se
separa en otro corte.

---

## 6. Criterios si se aprueba

- Funciona sobre `WebFetchPort` sin APIs específicas de host (`deno task check:no-host` en 0 en
  Deno, Node y Bun).
- Pasa por `approval.authorize` con clase `web.search` y queda registrada en auditoría y
  trayectoria.
- Respeta `AbortSignal`, `timeoutMs`, `maxResults` y tope de bytes/snippets.
- Las pruebas unitarias corren 100 % sin red usando puertos falsos; las pruebas contra buscador real
  viven como smoke opt-in (`dev-docs/smoke-tests.md`).
- Sin backend configurado, falla cerrado o no registra la tool (nunca hace scraping oculto ni simula
  resultados).

## 7. Fuera de alcance

- Scraping con navegador headless / CDP o resolución de CAPTCHAs.
- Indexación local o RAG sobre el workspace.
- Comprar, empaquetar o regalar cuotas de API de búsqueda desde Rorqual.
- Cambiar el protocolo de sesiones `.jsonl` o romper la compatibilidad de `http_fetch`.

## 8. Coste y riesgos

- **Coste.** Mediano: definir el contrato `WebSearchService` + `web_search` + almacén de
  credenciales de búsqueda (reutilizando `credentials.json` de XDG) + 1 o 2 adaptadores iniciales
  (p. ej. Brave y SearXNG) + pruebas de contrato y smoke.
- **Riesgos.**
  - **Fuga de contexto privado:** el modelo podría meter fragmentos de código propietario en `query`
    si `web.search` está en `allow` dentro de `dev`.
  - **Inyección de prompt indirecta:** resultados web maliciosos con instrucciones embebidas en
    snippets.
  - **Inflado de contexto:** combinar `web_search` con `http_fetch` devolviendo HTML sin limpiar
    puede consumir decenas de miles de tokens en un solo turno (**WS5**).

## 9. Relación

- [`perfil-chat.md`](perfil-chat.md) — perfil conversacional sin workspace que se apoya en red y
  búsqueda.
- [`red-extensiones.md`](../archive/red-extensiones.md) — política de red, `web.fetch`/`web.mutate`
  y control por aprobación.
- [`../proveedores.md`](../proveedores.md) — plugins de proveedores y server tools
  (`openrouter:web_search`).
- [`../confianza.md`](../confianza.md) — modelo de confianza y clases de aprobación.
- [`../smoke-tests.md`](../smoke-tests.md) — convención de pruebas opt-in contra servicios reales.
