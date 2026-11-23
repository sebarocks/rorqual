# Proveedores de modelo: kernel, plugins y variantes

| Campo          | Valor                                                                                                                                  |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Estado         | **Propuesta de diseño.** No implementado. Las decisiones D233–D242 se registran en el log cuando se acepten; aquí se numeran de forma provisional. |
| Ámbito         | Capa de modelo de Rorqual: kernel, plugins de proveedor, catálogo, selección y transcript.                                              |
| Decisiones     | D233–D242 (propuestas).                                                                                                                |
| Documentos     | [`plugin-first.md`](plugin-first.md), [`niveles-plugin-first.md`](niveles-plugin-first.md), [`nivel-3.md`](nivel-3.md), [`lanzador.md`](lanzador.md), [`modelo-extensiones.md`](modelo-extensiones.md). |
| Evidencia      | [`../research/comparativa-harnesses.md`](../research/comparativa-harnesses.md); OpenRouter y OpenAI (apéndice).                          |

Este documento propone reemplazar el proveedor único y hardcodeado por un **kernel de proveedores**
con plugins por proveedor. El objetivo no es «soportar más APIs»: es que agregar un proveedor sea
instalar un plugin, y que el núcleo no vuelva a saber de OpenAI, de OpenRouter ni de ningún
protocolo.

---

## 1. Propósito

Hoy la capa de modelo tiene tres cosas soldadas:

1. un contrato que no puede expresar qué modelo se quiere;
2. una única implementación que conoce el protocolo de chat de OpenAI;
3. un host que traduce variables de entorno a esa implementación.

La propuesta separa tres ejes que hoy son uno:

- **protocolo** (dialecto): cómo se traduce un turno a un cable y cómo se lee su stream;
- **ruta** (proveedor): endpoint, credencial, headers y defaults;
- **modelo** (selección): el string exacto que el proveedor entiende.

El resultado esperado: `llm-openai` y `llm-openrouter` como paquetes de primera parte; `anthropic`,
`google` y `bedrock` como paquetes posteriores que no tocan el kernel; y un perfil que elige un
modelo sin poder elegir un endpoint ni una credencial.

## 2. Estado actual, con evidencia

| Pieza            | Dónde                                                                                       | Qué fija hoy                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Contrato         | [`contracts.ts`](../rorqual/src/contracts.ts#L349-L393)                                     | `Llm` con `model?`, `complete` y `stream?`; sin modelo ni proveedor en la petición. |
| Implementación   | [`providers.ts`](../rorqual/src/providers.ts#L22-L125)                                      | `openAiCompatibleLlm`: `POST /chat/completions`, `Bearer`, tools en `parameters`, `stream_options.include_usage`. |
| Instancia        | [`contracts.ts`](../launcher/src/contracts.ts#L330), [`compose.ts`](../launcher/src/compose.ts#L421-L427) | Un `llm` obligatorio por proceso, montado en la raíz.                        |
| Entorno          | [`bin.ts`](../hosts/node/bin.ts#L60-L70), [`root.ts`](../hosts/node/src/root.ts#L112-L156)  | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_BASE_URL`, `RORQUAL_CONTEXT_WINDOW`. |
| Sesión           | [`sessions.ts`](../rorqual/src/sessions.ts#L1216), [`sessions.ts`](../rorqual/src/sessions.ts#L1461) | Cada sesión crea su árbol Stroma y republica el mismo `Llm`; la estructura permite resolver uno distinto por sesión, pero no se usa. |
| Medidor          | [`meter.ts`](../rorqual/src/capabilities/meter.ts#L49-L57)                                  | Lee `llm.model.contextWindow`; no hay catálogo.                              |
| Perfil           | [`profile.ts`](../launcher/src/profile.ts#L26-L70), [`composition.ts`](../rorqual/src/composition.ts#L189-L200) | `capabilities` con claves cerradas; sin sitio para proveedor, y R1/R2 prohíben rutas y secretos. |
| Formato durable  | [`contracts.ts`](../rorqual/src/contracts.ts#L8-L33)                                       | `Message.content` es un string; sin bloques, imágenes ni estado opaco del proveedor. |

Las dos limitaciones que importan:

- **El contrato no puede expresar una elección.** Quien implementa `Llm` ya está atado a un modelo en
  el constructor, así que un `ModelRef` no tiene dónde viajar.
- **El store captura un valor, no un resolvedor.** Cambiar de modelo por sesión exige cambiar ese
  contrato, aunque el árbol de cada sesión ya sea independiente.

## 3. Evidencia de los harnesses comparados

| Harness     | Declaración                         | Protocolos                                                              | Catálogo                                  | Auth                                      |
| ----------- | ----------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------- |
| Codex       | `config.toml` `[model_providers]`   | **Solo Responses** (`wire_api = "chat"` se rechaza)                     | `models.json` + `/models` con caché       | env, comando, AWS SigV4, GCP, ChatGPT OAuth |
| DSH         | rutas de adaptadores + config       | DeepSeek Messages propio; pi-ai (chat, responses, anthropic, gemini, bedrock) | catálogo pi-ai + discovery                | *credential refs* + OAuth                 |
| opencode    | mapa `providers` con `package`      | ~40 protocolos propios                                                  | models.dev v2 (230 proveedores)           | SQLite + integraciones                    |
| kilocode    | AI SDK por modelo (`api.npm`)       | vía AI SDK                                                              | models.dev v1                             | `auth.json` + hooks                       |
| pi          | `createProvider` + `models.json`    | 10 APIs                                                                 | catálogo generado                         | `auth.json` + OAuth                       |
| hermes      | `ProviderProfile` por plugin        | 5 transports + Gemini nativo                                            | models.dev cacheado + sondas              | pool multi-credencial                     |
| autolith    | `register-provider` (código)        | 7 estilos, despacho por CLOS                                            | models.dev por capas                      | *authenticators*                          |
| UniiChat    | unión cerrada de 2 vendors          | Anthropic Messages + OpenAI Responses                                   | tablas a mano                             | una variable por vendor                   |
| Cordis      | *Service / Provider / Consumer*     | ninguno                                                                 | ninguno                                   | —                                         |

Lecciones que adopta esta propuesta:

- **Separar protocolo, ruta y modelo** es lo que hace que DeepSeek, Together y Cerebras reutilicen un
  mismo adaptador sin duplicar código (opencode lo llama `Protocol` / `Route` / `Model`).
- **La credencial es una referencia, no un valor.** DSH usa `apiKeyEnv` con rol de credencial; Codex
  usa `env_key`, comando o cadena de credenciales cloud.
- **Duplicar una ruta falla.** DSH lanza `DUPLICATE_ADAPTER`; Codex cierra el enum de protocolos.
- **El catálogo es dato, no código.** Todos lo traen de models.dev, lo cachean o lo generan; ninguno
  adivina la ventana.
- **Compatibilidad como flags**, no como `if` por nombre de proveedor.

## 4. Los protocolos que no son OpenAI

No son «otra URL»: cambian dónde va el system, cómo se expresan tools y resultados, cómo se enmarca
el stream, cómo se cuenta el uso y qué estado hay que devolver en el turno siguiente.

| Protocolo        | Diferencia que obliga a un adaptador                                                        |
| ---------------- | ------------------------------------------------------------------------------------------- |
| OpenAI Chat      | Línea base: `messages`, tools en `parameters`, SSE anónimo con `[DONE]`.                    |
| OpenAI Responses | Items en vez de mensajes; `function_call`/`function_call_output`; eventos con nombre; `phase`. |
| Anthropic        | `system` de primer nivel, `tool_result` dentro de un turno `user`, `input_schema`, firmas de `thinking`. |
| Gemini           | `contents`/`parts`, `systemInstruction`, `functionResponse`, sufijo `generateContent`, uso con *thoughts* aparte. |
| Bedrock Converse | Host regional, SigV4, framing binario de AWS, errores dentro del stream.                    |
| Ollama nativo    | NDJSON en vez de SSE; argumentos ya como objeto; `prompt_eval_count`/`eval_count`.          |

La consecuencia de diseño más importante: **el estado de razonamiento no es portable**. La firma de
Anthropic, el `encrypted_content` de Responses y el `thoughtSignature` de Gemini solo valen para el
mismo modelo. O se guarda un sobre de replay, o se desactiva el razonamiento. Este documento adopta
el sobre para Responses y deja el razonamiento fuera del alcance de los demás dialectos en v1.

Para el detalle de cada protocolo y de sus costuras de adaptación, véase el apéndice y
[`../research/comparativa-harnesses.md`](../research/comparativa-harnesses.md).

## 5. Arquitectura

### 5.1 Kernel

```text
proceso
  llm.transport     HTTP con auth inyectada, timeouts, abort y framing (sse, ndjson, json, aws-eventstream)
  llm.dialects      registro de protocolos: id → { request, frames, finish }
  llm.routes        presets de endpoint/auth que aportan los plugins
  llm.catalog       modelos, metadata por campo y procedencia
  llm.cache         almacenamiento namespaced para snapshots (un artefacto no toca el filesystem)
  models            resolver: ModelRef → { llm, info }

sesión
  ModelRef          { provider, model }   string exacto, sin normalizar
  llm               resuelto por el store al abrir, no capturado por el proceso
```

El kernel no nombra ningún proveedor ni protocolo concreto. Lo único que trae es el **mecanismo**:
registros, transporte, resolución, caché y códigos de error.

### 5.2 Plugin de proveedor

Un plugin es un `Component` de Stroma, el mismo contrato de siempre. Consume los registros y aporta
hasta cinco cosas:

```ts
export interface ProviderContribution {
  readonly dialects?: readonly LlmDialect[]
  readonly routes?: readonly RoutePreset[]
  readonly catalog?: CatalogSource
  readonly connect?: (ctx: ProviderConnectContext) => Promise<CatalogDiff>
  readonly presets?: PresetSupport
}

export interface RoutePreset {
  readonly id: string
  readonly dialect: string | "auto"
  readonly baseUrl: string
  readonly credential: CredentialRef                 // { env: [...] } — nunca un valor
  readonly headers?: Readonly<Record<string, string>>
  readonly defaults?: { params?: unknown; body?: unknown; timeoutMs?: number }
  readonly modelsDev?: ModelsDevMapping               // cómo mapear ids a models.dev
}
```

El plugin no hace `fetch`: recibe `llm.transport`, que valida el origen contra el `baseUrl` de la
ruta e inyecta la credencial. Es obligatorio además porque un artefacto no puede importar ni usar
`fetch`, `process` ni `globalThis` ([`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L43-L67)).
El plugin arma el cuerpo; no puede mandar el transcript a otro host ni ver la clave.

### 5.3 Contratos

```ts
export interface ModelRef {
  readonly provider: string
  readonly model: string        // exacto: "openai/gpt-5.2:nitro:exacto", "@preset/code-reviewer"
}

export interface ModelInfo {
  readonly ref: ModelRef
  readonly catalogId?: string   // entrada de catálogo que resolvió la metadata
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly endpoints?: readonly string[]   // "chat", "responses", "messages"
  readonly params?: Readonly<Record<string, unknown>>
  readonly provenance?: Readonly<Record<string, string>>  // campo → fuente
}

export interface ModelService {
  readonly default?: ModelRef
  catalog(): readonly ModelInfo[]
  resolve(ref: ModelRef): { readonly llm: Llm; readonly info: ModelInfo }
}
```

`Llm` no cambia. `LlmModelInfo` gana `ref` y `maxOutput`; el medidor y la compactación siguen
leyendo `contextWindow`. El plegado del prompt sube al envoltorio común: un solo sitio aplana
`renderPrompt(replayPrompt(messages))` y cada dialecto decide dónde lo pone. Hoy ese plegado vive
dentro del adaptador de OpenAI ([`providers.ts`](../rorqual/src/providers.ts#L633-L641)).

### 5.4 Transporte y confianza

`llm.transport.send()` acepta método, URL, headers no secretos y cuerpo; devuelve estado, headers y
un iterador de frames. El kernel:

- exige que la URL comparta origen con el `baseUrl` de la ruta (o con una allowlist declarada por la
  ruta, para proveedores con hosts auxiliares);
- inyecta la credencial resuelta por referencia;
- aplica timeout, abort y reintentos;
- ofrece framing `sse`, `ndjson`, `json` y `aws-eventstream`.

Con eso, un dialecto de terceros puede traducir y parsear, pero no exfiltrar el transcript ni leer
la clave. Es la propiedad que hace defendible el nivel 3 en esta capa.

## 6. Los dos plugins de partida

### 6.1 `llm-openai`

- **Dialectos**: `openai-chat` y `openai-responses`.
- **Rutas**: preset `openai`; preset `openai-compatible` (sin endpoint por defecto, para vLLM, LM
  Studio, LiteLLM, Groq, DeepSeek, Together, Fireworks).
- **Catálogo**: `/v1/models` da ids, `created` y `owned_by`, nada más; la metadata (ventana, salida
  máxima, soporte de tools y razonamiento) sale de la tabla del paquete y de models.dev.
- **Parámetros**: `reasoning.effort`, `reasoning.mode`, `reasoning.context`, `reasoning.summary`,
  `max_output_tokens` y `phase`, con default por modelo y override por sesión. No son un eje de
  identidad del modelo.
- **Selección de dialecto**: chat por defecto; responses cuando el modelo no ofrece chat o cuando la
  petición lleva tools y el modelo no las soporta en chat. `--dialect` explícito manda.
- **Sobre de replay**: para Responses guarda `phase`, ids de item y los items de razonamiento con
  `encrypted_content`; sin eso la continuidad de GPT-5.6/GPT-6 se rompe en el segundo turno.
- **Dato duro**: Chat Completions no soporta function calling con GPT-6 Astra ni GPT-6.1 Sol; el
  plugin falla cerrado con `DIALECT_UNSUPPORTED` en vez de degradar en silencio.

### 6.2 `llm-openrouter`

- **Dialecto propio**: `openrouter-chat`, que compone la traducción de mensajes y tools de OpenAI y
  agrega el sobre de OpenRouter. Las diferencias no son solo headers: cuerpo (`provider`, `models`,
  `transforms`, `route`, `preset`, `reasoning`, `usage.include`), respuesta (`provider`,
  `usage.cost`, `usage.cost_details`, `reasoning_details`, `native_finish_reason`,
  `generation_id`), errores con `metadata` y líneas de comentario SSE (`: OPENROUTER PROCESSING`).
  Meter eso en la ruta obligaría a la ruta a tener hooks de cuerpo y respuesta, que es un dialecto
  con otro nombre.
- **Variantes de catálogo**: `:free` y `:batch` son entradas propias de `/api/v1/models`, con su
  contexto, precio y endpoints. Se modelan como modelos, no como overlays. Si la entrada no existe,
  el modelo no está disponible: no hay fallback al base.
- **Variantes de ruteo**: `:nitro`, `:floor` y `:exacto` se aceptan en cualquier modelo, no están en
  el catálogo y solo cambian el orden o la elegibilidad de proveedores. Se combinan, y si hay más de
  uno de orden gana el último. El plugin las valida contra el conjunto cerrado, avisa de `:online`
  deprecado y **las deja en el string exacto**, que es lo que OpenRouter entiende. La metadata se
  resuelve con la regla documentada: split por `:`, conservar la variante de catálogo, descartar las
  de ruteo.
- **Presets**: `@preset/slug` y `modelo@preset/slug` se aceptan como string opaco. No se listan, no
  aportan metadata (si hay modelo base, se usa el del base) y se registran en el transcript. Un
  preset puede llevar system prompt y tools que Rorqual no puede inspeccionar sin management key; se
  documenta como configuración de ruteo y parámetros, no de prompt ni de tools.
- **Costo y proveedor servido**: `usage.cost`, `provider` y el tier de servicio se registran; con
  `:nitro`/`:floor` el precio cobrado puede diferir del base.
- **`:batch`** se marca como no interactivo y no se ofrece en el selector.

## 7. Catálogo

### 7.1 Snapshots y `connect`

Cada plugin trae un **snapshot pineado** de su listado de modelos, generado en el release y
commiteado con su hash. Es el piso: sin conexión, sin red y sin credencial, el catálogo existe.

`connect` es una operación explícita:

1. `rorqual providers connect <id>` (alias `refresh`) baja el listado vivo.
2. Valida el esquema, calcula el hash, escribe `<home>/providers/<id>/models.json` con `fetchedAt`,
   `etag` y `hash`, y muestra el diff: modelos nuevos, retirados y cambios de contexto, precio o
   endpoints.
3. El arranque nunca bloquea ni falla por red: usa el mejor snapshot disponible.
4. La sesión registra el hash de catálogo en la cabecera, para que reabrirla no cambie de metadata
   sin que se note.

La política de refresco se configura por ruta: `"manual"` (por defecto), `"on-connect"` (primera vez
que la ruta se monta con credencial en el proceso, en segundo plano y sin bloquear) o `"auto"` (en
cada arranque, desaconsejado). `on-connect` es la recomendación para uso diario; `manual` para CI y
reparto reproducible.

### 7.2 models.dev como fallback

Cuando el proveedor no entrega un dato clave, el catálogo lo completa desde **models.dev**, con
snapshot pineado en el kernel (MIT; el aviso de licencia se incluye en el paquete) y refresco
opcional junto a `connect`. La resolución es **campo a campo**:

```text
valor = override del operador
     ?? snapshot del proveedor (pineado o refrescado)
     ?? models.dev (pineado o refrescado)
     ?? ausente
```

Reglas:

- **Qué se completa**: `contextWindow`, `maxOutput`, modalidades de entrada, soporte de tools y de
  razonamiento, `status`, `releaseDate` y coste de referencia. Nada de endpoints, de variantes de
  ruteo ni de presets: eso es del proveedor y models.dev no lo sabe.
- **El proveedor gana siempre que reporte el campo.** models.dev nunca pisa un dato del snapshot.
- **El operador gana sobre los dos**, y la procedencia lo muestra.
- **Sin coincidencia, no se adivina.** El plugin declara su mapping de ids (y usa `canonical_model_id`
  cuando el id del proveedor es un alias); si no hay entrada, el campo queda ausente y el medidor cae
  a su heurística.
- **Procedencia por campo**, no por modelo: `contextWindow: 200000 (openrouter)`,
  `maxOutput: 64000 (models.dev@2026-11)`. `--show` la imprime; el `.jsonl` guarda el hash.

### 7.3 Qué no hace el catálogo

- No calcula coste por token en v1; models.dev puede aportar la tarifa de referencia, pero el coste
  de la sesión no se factura desde aquí.
- No descubre modelos en el arranque.
- No inventa ventanas: si nadie la declara, no hay límite y la compactación usa su criterio
  conservador, igual que hoy ([`meter.ts`](../rorqual/src/capabilities/meter.ts#L9-L10)).

## 8. Selección, sesión y transcript

- **Ref**: `ModelRef { provider, model }`, con el string exacto del proveedor. No hay `variant`: las
  variantes de OpenRouter viven en el string y el plugin las entiende.
- **Superficies**: `--provider`, `--model`, `--dialect`, `--routing` (azúcar que agrega sufijos) y,
  en el perfil, `"capabilities": { "llm": { "provider": "...", "model": "..." } }`. La forma
  combinada `provider:modelo#...` se evita: los ids de OpenRouter llevan `/` y `:`.
- **Sesión**: `SessionConfig.model?: ModelRef`; la cabecera pasa a **v7** con `model` y
  `catalog` (hash) como metadata, y cada mensaje `assistant` guarda la ref resuelta, el dialecto
  usado, el proveedor servido y el sobre de replay si lo hay.
- **Resolución**: el store inyecta `models` y resuelve por sesión; sin `models`, cae al `llm` del
  host. `RootOptions.llm` queda como shim de compatibilidad, no como arquitectura.
- **Fallo cerrado**: ruta, dialecto o modelo inexistente falla nombrando la ref; no hay fallback
  silencioso a otro proveedor.

## 9. Nivel 3

- **Ahora**: los plugins de proveedor son paquetes de primera parte que el host monta en el árbol de
  proceso, antes de las sesiones.
- **El grafo ya existe** (A1, A2 y B cerrados): el cierre resuelve `provides`/`consumes` y ordena los
  nodos. Un proveedor de primera parte entra en la composición base del despliegue, como `events` o
  `llm` hoy, y aparece en `--show` cuando se declara como nodo. Que el perfil elija entre varios
  proveedores de primera parte es un registro chico de plugins de proceso, no un cambio en el cierre.
- **Artefactos**: un dialecto de terceros es un artefacto con `mount: "profile"` que consume
  `llm.dialects` y registra el suyo. Hoy el host de perfil solo se monta en `serve`/`web`
  ([`profile-surface.ts`](../launcher/src/profile-surface.ts#L1-L30)); para que funcione en `repl` y
  `acp` hay que montarlo en todos los modos.
- **Reglas de confianza**: el artefacto no fija endpoint ni credencial; el transporte exige mismo
  origen; registrar un dialecto o una ruta ya existente es error, no *last-wins*; la tarjeta de
  aprobación declara la red y `--show` publica la procedencia.

## 10. Plan

| Etapa | Contenido                                                                                                                                 | Criterio de aceptación                                                                                                              |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| M0    | Kernel: `ModelRef`, `ModelInfo`, registros, `llm.transport`, `llm.cache`, `models`, errores con código, parser de refs y `--show`. Dialecto falso para tests. | Un test resuelve `fake:modelo:free:nitro` y verifica que la metadata sale de la entrada correcta; sin red.                          |
| M1    | `llm-openai`: chat + responses, rutas `openai` y `openai-compatible`, tabla de metadata, `reasoning.*`, `phase`, sobre de replay, validación de dialecto por modelo. | El flujo con `OPENAI_*` sigue igual; chat y responses; error nombrado si el modelo no soporta tools en chat.                        |
| M2    | `connect` y catálogo: snapshot, refresco, diff, caché con hash, fallback a models.dev, procedencia en `--show`; sesión con ref y cabecera v7. | Refrescar muestra el diff; reabrir conserva modelo y hash; dos sesiones con modelos distintos.                                      |
| M3    | `llm-openrouter`: dialecto `openrouter-chat`, ruta, snapshot con variantes de catálogo, ruteo validado, presets como string opaco, `usage.cost` y `provider` en el transcript. | `openrouter:openai/gpt-5.2:nitro:exacto` resuelve contra `openai/gpt-5.2`; `:free` usa su entrada; `@preset/foo` se registra.       |
| M4    | `llm-anthropic` como paquete aparte, sin tocar el kernel. Después `llm-google`; Bedrock por gateway.                                      | El diff del kernel al agregar Anthropic es vacío.                                                                                   |

## 11. Decisiones propuestas

| ID   | Decisión                                    | Recomendación                                                                                                 |
| ---- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| D233 | Núcleo sin protocolos                       | El kernel aporta registros, transporte, catálogo, caché y resolución; ningún dialecto ni proveedor concreto.  |
| D234 | Un plugin por proveedor                     | `llm-openai` y `llm-openrouter` como paquetes; cada uno aporta dialecto, ruta, catálogo y `connect`.           |
| D235 | Dialectos base y dialecto de OpenRouter     | `openai-chat`/`openai-responses` base; `openrouter-chat` propio porque el sobre difiere del compatible.        |
| D236 | Ref sin eje de variantes                    | `ModelRef { provider, model }` con string exacto; sin `variant`.                                              |
| D237 | Variantes de OpenRouter                     | Catálogo = entradas propias; ruteo = sufijos validados; presets = string opaco con advertencia.               |
| D238 | Catálogo                                    | Snapshot pineado + `connect` explícito + `on-connect` opt-in; models.dev como fallback campo a campo.         |
| D239 | Selección de dialecto                       | Chat por defecto; responses si el modelo lo permite o lo exige; `--dialect` explícito; sin fallback silencioso. |
| D240 | Procedencia y transcript                    | Modelo, dialecto, proveedor servido, hash de catálogo y replay en el `.jsonl`; cabecera v7.                   |
| D241 | Presets                                     | Aceptados como opacos; no se inspeccionan sin management key; se documenta que no deben llevar prompt ni tools. |
| D242 | Nivel 3                                     | Plugins de proceso y artefactos con transporte de mismo origen; duplicados fallan; aprobación con red.         |

## 12. Riesgos

| Riesgo                                | Mitigación                                                                                     |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Amplitud prematura                    | Solo dos plugins y dos dialectos base; el resto espera a M4.                                   |
| Snapshot que envejece                 | `connect` muestra el diff; `--show` publica la procedencia; la invocación usa el string exacto. |
| models.dev se equivoca o falta        | Solo completa campos ausentes; el proveedor gana; sin coincidencia no se adivina.              |
| Preset opaco con tools                | Se documenta; se registra en el transcript; la inspección con management key queda como deuda. |
| Deriva de OpenAI (chat sin tools)     | Validación por modelo y error `DIALECT_UNSUPPORTED`; responses como camino recomendado.        |
| Replay de razonamiento                | Sobre versionado por mensaje, descartado al cambiar de modelo; sin él, razonamiento desactivado. |
| Artefactos que solo corren en `serve` | Montar el host de perfil en todos los modos antes de prometer dialectos instalables.           |

## 13. Preguntas abiertas

1. **`:batch`**: se marca no interactivo y no se ofrece. ¿Se documenta como disponible solo por API
   de lote o se oculta por completo?
2. **models.dev**: ¿se refresca junto con `connect` o tiene su propio comando y su propio ciclo?
3. **Presets**: ¿alcanza con la advertencia o se quiere un comando con management key que los
   inspeccione antes de usarlos?
4. **OpenRouter responses**: ¿se agrega como dialecto en M4 o se espera a que el catálogo marque
   `responses` como recomendado para más modelos?

## Apéndice. Evidencia

### Local

- Contrato y adaptador actuales: [`contracts.ts`](../rorqual/src/contracts.ts#L349-L393),
  [`providers.ts`](../rorqual/src/providers.ts#L22-L125), [`meter.ts`](../rorqual/src/capabilities/meter.ts#L49-L57).
- Montaje y sesión: [`compose.ts`](../launcher/src/compose.ts#L421-L427),
  [`sessions.ts`](../rorqual/src/sessions.ts#L1216), [`sessions.ts`](../rorqual/src/sessions.ts#L1461).
- Perfil y capacidades: [`profile.ts`](../launcher/src/profile.ts#L26-L70),
  [`composition.ts`](../rorqual/src/composition.ts#L189-L200).
- Artefactos: [`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L43-L67),
  [`profile-extension-host.ts`](../rorqual/src/capabilities/profile-extension-host.ts#L1-L20),
  [`profile-surface.ts`](../launcher/src/profile-surface.ts#L1-L30).
- Comparativa: [`../research/comparativa-harnesses.md`](../research/comparativa-harnesses.md).

### Externo

- OpenRouter, *Model Variants*: <https://openrouter.ai/docs/guides/routing/model-variants/overview>.
- OpenRouter, *Presets*: <https://openrouter.ai/docs/guides/features/presets>.
- OpenRouter, *Provider Selection*: <https://openrouter.ai/docs/guides/routing/provider-selection>.
- OpenAI, *Reasoning models*: <https://developers.openai.com/api/docs/guides/reasoning>.
- OpenAI, *Models*: <https://developers.openai.com/api/docs/models>.
- models.dev, catálogo y API: <https://models.dev>; licencia MIT: <https://github.com/sst/models.dev>.
