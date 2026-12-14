# Proveedores de modelo: kernel, plugins y variantes

| Campo      | Valor                                                                                                                                                                                                                       |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **M0a–M4 implementadas; el paquete nativo de Bedrock queda en P50.** Decisiones aceptadas (D265–D287).                                                                                                                      |
| Ámbito     | Capa de modelo de Rorqual: kernel, plugins de proveedor, catálogo, selección, credenciales y transcript.                                                                                                                    |
| Decisiones | D265–D287 (aceptadas; registradas en [`development-log.md`](development-log.md) como Etapas 33–42).                                                                                                                         |
| Deuda      | P50–P57 (registradas con las decisiones).                                                                                                                                                                                   |
| Documentos | [`plugin-first.md`](plugin-first.md), [`niveles-plugin-first.md`](niveles-plugin-first.md), [`nivel-3.md`](nivel-3.md), [`lanzador.md`](archive/lanzador.md), [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md). |
| Evidencia  | La [comparativa de harnesses](../research/comparativa-harnesses.md), DSH (apéndice); OpenRouter y OpenAI (apéndice).                                                                                                        |

Este documento reemplaza el proveedor único y hardcodeado por un **kernel de proveedores** con
plugins por proveedor. El objetivo no es «soportar más APIs»: es que agregar un proveedor sea
instalar un plugin, y que el núcleo no vuelva a saber de OpenAI, de OpenRouter ni de ningún
protocolo.

> **Rediseño de configuración (implementado).** Este documento conserva el contrato del kernel y de
> los plugins. La configuración de proveedores la fijan el onboarding web y el modo `config` —su
> diseño está en [`archive/onboarding.md`](archive/onboarding.md)—: no hay rutas built-in, el
> catálogo se descubre siempre por `connect`, la ventana de contexto se captura con el id y se
> completa desde models.dev cuando falta o es inválida, la detección de variables es explícita y se
> importa al almacén, y hay un modo `config` más onboarding web. Las secciones que describen
> `openai-compatible` o las rutas de los hosts como estado vigente se leen como el estado anterior
> al rediseño; la configuración actual vive en `<config>/providers.json`
> (`~/.config/rorqual/providers.json`).

> **Numeración.** Una versión anterior de esta propuesta usaba D233–D242. Esos números ya están
> tomados por el cierre de la Fase 16 (D233–D238) y por la etapa 27 (D240–D261), así que el diseño
> se renumera a **D265–D274** y las decisiones de colocación a **D275–D280**, a continuación de
> D264.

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

El resultado esperado: `@rorqual/providers` con un subpath por proveedor de primera parte (D313);
`google` y `bedrock` como paquetes posteriores que no tocan el kernel; un perfil que elige un modelo
sin poder elegir un endpoint ni una credencial; y un contrato que puede nombrar el modelo que pide
(D275).

## 2. Estado actual, con evidencia

| Pieza           | Dónde                                                                                                                                                          | Qué fija hoy                                                                                                                                                                                                                           |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contrato        | [`contracts.ts`](../rorqual/src/contracts.ts#L378-L403)                                                                                                        | `Llm` con `model?`, `complete` y `stream?`; sin modelo ni proveedor en la petición.                                                                                                                                                    |
| Implementación  | [`providers.ts`](../rorqual/src/providers.ts#L22-L125)                                                                                                         | `openAiCompatibleLlm`: `POST /chat/completions`, `Bearer`, tools en `parameters`, `stream_options.include_usage`.                                                                                                                      |
| Instancia       | [`contracts.ts`](../launcher/src/contracts.ts#L329-L330), [`compose.ts`](../launcher/src/compose.ts#L421-L428)                                                 | `models` en la raíz; cada consumidor resuelve su ref y la sesión proyecta el `llm` atado a ella.                                                                                                                                       |
| Entorno         | [`root.ts`](../hosts/node/src/root.ts), [`deployment.ts`](../plugins/providers/deployment.ts)                                                                  | `providers.json` es la fuente de verdad; el entorno solo se consulta en `config` y en el onboarding web para detectar e importar credenciales.                                                                                         |
| Sesión          | [`sessions.ts`](../rorqual/src/sessions.ts#L1210), [`sessions.ts`](../rorqual/src/sessions.ts#L1461)                                                           | Cada sesión crea su árbol Stroma y republica el mismo `Llm`; la estructura permite resolver uno distinto por sesión, pero no se usa.                                                                                                   |
| Medidor         | [`meter.ts`](../rorqual/src/capabilities/meter.ts#L56-L58)                                                                                                     | Lee `llm.model.contextWindow`, que viene del catálogo descubierto o de models.dev.                                                                                                                                                     |
| Perfil          | [`profile.ts`](../launcher/src/profile.ts#L27-L37), [`profile.ts`](../launcher/src/profile.ts#L56-L70), [`composition.ts`](../rorqual/src/composition.ts#L106) | Claves de perfil cerradas y `capabilities` como opciones de la composición de sesión; sin sitio para proveedor, y el perfil no lleva rutas ni secretos (R2 de [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md#L113-L120)). |
| Formato durable | [`contracts.ts`](../rorqual/src/contracts.ts#L8-L41)                                                                                                           | `Message.content` es un string; sin bloques, imágenes ni estado opaco del proveedor.                                                                                                                                                   |

Las dos limitaciones que importan, y la decisión que las cierra:

- **El contrato no puede expresar una elección.** Quien implementa `Llm` ya está atado a un modelo
  en el constructor. Lo cierra **D275**: `LlmRequest` gana `model?: ModelRef` y la raíz monta
  `models`, no `llm`.
- **El store captura un valor, no un resolvedor.** Lo cierra **D275**: la sesión monta un `llm`
  atado a su ref y el store lo resuelve al abrir.

El formato durable es una tercera limitación, pero **no entra en v1**: un contenido con bloques e
imágenes exige cambiar `Message` y subir el formato de sesión, y ninguno de los dialectos de M0–M3
lo necesita para funcionar. Queda declarado como deuda (P51), no como requisito.

## 3. Evidencia de los harnesses comparados

| Harness  | Declaración                       | Protocolos                                                                    | Catálogo                            | Auth                                        |
| -------- | --------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------- | ------------------------------------------- |
| Codex    | `config.toml` `[model_providers]` | **Solo Responses** (`wire_api = "chat"` se rechaza)                           | `models.json` + `/models` con caché | env, comando, AWS SigV4, GCP, ChatGPT OAuth |
| DSH      | rutas de adaptadores + config     | DeepSeek Messages propio; pi-ai (chat, responses, anthropic, gemini, bedrock) | catálogo pi-ai + discovery          | _credential refs_ + OAuth                   |
| opencode | mapa `providers` con `package`    | ~40 protocolos propios                                                        | models.dev v2 (230 proveedores)     | SQLite + integraciones                      |
| kilocode | AI SDK por modelo (`api.npm`)     | vía AI SDK                                                                    | models.dev v1                       | `auth.json` + hooks                         |
| pi       | `createProvider` + `models.json`  | 10 APIs                                                                       | catálogo generado                   | `auth.json` + OAuth                         |
| hermes   | `ProviderProfile` por plugin      | 5 transports + Gemini nativo                                                  | models.dev cacheado + sondas        | pool multi-credencial                       |
| autolith | `register-provider` (código)      | 7 estilos, despacho por CLOS                                                  | models.dev por capas                | _authenticators_                            |
| UniiChat | unión cerrada de 2 vendors        | Anthropic Messages + OpenAI Responses                                         | tablas a mano                       | una variable por vendor                     |
| Cordis   | _Service / Provider / Consumer_   | ninguno                                                                       | ninguno                             | —                                           |

Lecciones que adopta esta propuesta:

- **Separar protocolo, ruta y modelo** es lo que hace que DeepSeek, Together y Cerebras reutilicen
  un mismo adaptador sin duplicar código (opencode lo llama `Protocol` / `Route` / `Model`).
- **El servicio es neutral y la selección es dato.** DSH monta `ctx.llm` una vez y cada llamada
  lleva `{ provider, model }`; un _default de despliegue_ y la selección por sesión son datos, no
  configuración del servicio. Es la forma que adopta D275.
- **La credencial es una referencia, no un valor.** DSH usa `apiKeyEnv` con rol de credencial; Codex
  usa `env_key`, comando o cadena de credenciales cloud. DSH falla al usar, no al montar (D278).
- **Duplicar una ruta falla.** DSH lanza `DUPLICATE_ADAPTER`; Codex cierra el enum de protocolos.
- **El catálogo es dato, no código.** Todos lo traen de models.dev, lo cachean o lo generan; ninguno
  adivina la ventana.
- **El reintento no vive en el servicio.** DSH lo aísla en `dsh-llm-retry`; el transporte de Rorqual
  tampoco reintenta (D280).
- **Compatibilidad como flags**, no como `if` por nombre de proveedor.

## 4. Los protocolos que no son OpenAI

No son «otra URL»: cambian dónde va el system, cómo se expresan tools y resultados, cómo se enmarca
el stream, cómo se cuenta el uso y qué estado hay que devolver en el turno siguiente.

| Protocolo        | Diferencia que obliga a un adaptador                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------- |
| OpenAI Chat      | Línea base: `messages`, tools en `parameters`, SSE anónimo con `[DONE]`.                                 |
| OpenAI Responses | Items en vez de mensajes; `function_call`/`function_call_output`; eventos con nombre; `phase`.           |
| Anthropic        | `system` de primer nivel, `tool_result` dentro de un turno `user`, `input_schema`, firmas de `thinking`. |
| Gemini           | `input` con pasos, `system_instruction`, `function` como tool, uso con `total_*` y eventos `step.*`.     |
| Bedrock Converse | Host regional, SigV4, framing binario de AWS, errores dentro del stream.                                 |
| Ollama nativo    | NDJSON en vez de SSE; argumentos ya como objeto; `prompt_eval_count`/`eval_count`.                       |

La consecuencia de diseño más importante: **el estado de razonamiento no es portable**. La firma de
Anthropic, el `encrypted_content` de Responses y el paso `thought` de Interactions solo valen para
el mismo modelo. O se guarda un sobre de replay, o se desactiva el razonamiento. Este documento
adopta el sobre para Responses y para los pasos `thought` de Google (D302), y deja el razonamiento
fuera del alcance de Anthropic en v1.

Para el detalle de cada protocolo y de sus costuras de adaptación, véase el apéndice y la
[comparativa de harnesses](../research/comparativa-harnesses.md).

## 5. Arquitectura

### 5.1 Kernel

```text
proceso
  models            resolver: ModelRef → { llm, info }
  llm.transport     HTTP con auth inyectada, timeouts, abort y framing (sse, ndjson, json; AWS con Bedrock)
  llm.dialects      registro de protocolos: id → { request, frames, finish }
  llm.routes        presets de endpoint/auth que aportan los plugins
  llm.catalog       modelos, metadata por campo y procedencia
  llm.cache         almacenamiento namespaced para snapshots (un artefacto no toca el filesystem)

sesión
  ModelRef          { provider, model }   string exacto, sin normalizar
  llm               atado a la ref de la sesión; rellena `model` en cada petición
```

El kernel no nombra ningún proveedor ni protocolo concreto. Lo único que trae es el **mecanismo**:
registros, transporte, resolución, caché y códigos de error.

**La raíz monta `models`, no `llm`** (D275). Cada consumidor resuelve su modelo: el store al abrir
la sesión, `ask` al arrancar, un artefacto de perfil cuando pide uno. El `llm` de la sesión es una
proyección atada a la ref: rellena `model` cuando el consumidor no lo pone y expone `LlmModelInfo`,
así que el agente, la compactación, el subagente y el medidor no cambian de firma.

### 5.2 Plugin de proveedor

Un plugin es un `Component` de Stroma, el mismo contrato de siempre. Consume los registros y aporta
hasta cinco cosas:

```ts
export interface ProviderContribution {
  readonly id: string
  readonly dialects?: readonly LlmDialect[]
  readonly routes?: readonly RoutePreset[]
  readonly catalog?: ModelCatalogSource
  connect?(ctx: ProviderConnectContext): Promise<ProviderConnectResult>
}

export interface RoutePreset {
  readonly id: string
  readonly dialect: string // el plugin puede componer varios bajo un id propio
  readonly baseUrl?: string
  readonly credential?: CredentialRef // referencia, nunca un valor (D281)
  readonly auth?: { header?: string; scheme?: "bearer" | "raw" }
  readonly headers?: Readonly<Record<string, string>>
  readonly defaults?: { params?: unknown; body?: unknown; timeoutMs?: number }
}
```

No hay `presets` en el contrato: un preset es un string opaco que el plugin resuelve por su cuenta
(D273); el kernel no gana una superficie que solo OpenRouter necesita. `ModelCatalogSource.entryFor`
puede devolver `undefined` para un string que el plugin acepta **sin** entrada de catálogo, que es
justo el caso de `@preset/slug` (D284).

El plugin no hace `fetch`: recibe `llm.transport`, que valida el origen contra el `baseUrl` de la
ruta e inyecta la credencial. Es obligatorio además porque un artefacto no puede importar ni usar
`fetch`, `process` ni `globalThis`
([`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L43-L67)). El plugin arma
el cuerpo; no puede mandar el transcript a otro host ni ver la clave.

### 5.3 Contratos

```ts
export interface LlmRequest {
  readonly messages: readonly Message[]
  readonly tools: readonly ToolSummary[]
  readonly signal?: AbortSignal
  readonly model?: ModelRef // D275: la petición puede nombrar el modelo
}

export interface ModelRef {
  readonly provider: string
  readonly model: string // exacto: "openai/gpt-5.2:nitro:exacto", "@preset/code-reviewer"
}

export interface ModelInfo {
  readonly ref: ModelRef
  readonly catalogId?: string // entrada de catálogo que resolvió la metadata
  readonly contextWindow?: number
  readonly maxOutput?: number
  readonly endpoints?: readonly string[] // "chat", "responses", "messages"
  readonly params?: Readonly<Record<string, unknown>>
  // Campos que models.dev puede completar cuando el proveedor no los declara (M2).
  readonly inputModalities?: readonly string[]
  readonly supportsTools?: boolean
  readonly supportsReasoning?: boolean
  readonly status?: string
  readonly releaseDate?: string
  readonly cost?: Readonly<Record<string, number>>
  readonly provenance?: Readonly<Record<string, string>> // campo → fuente
  readonly warnings?: readonly string[] // avisos del plugin al resolver el string exacto (M3)
}

export interface ModelService {
  readonly default?: ModelRef
  readonly missing?: string // qué configurar cuando no hay default (M0a)
  catalog(): readonly ModelInfo[]
  providers(): readonly ProviderCatalogInfo[] // ruta, dialecto, snapshot y modelos (M0b)
  resolve(
    ref: ModelRef,
    options?: { readonly dialect?: string }, // M1a: --dialect manda
  ): { readonly llm: Llm; readonly info: ModelInfo }
  connect?(id: string): Promise<CatalogDiff> // refresco explícito (M0b, D279)
}
```

`Llm` conserva sus métodos; lo único que gana el contrato es `LlmRequest.model`, que es la elección
que §2 decía imposible. La identidad y la metadata viven en `ModelInfo`, que es la fuente única
(D277); `llm.model` sigue siendo la proyección que el medidor ya lee (`name`, `contextWindow`) y
`maxOutput` no se duplica en `LlmModelInfo`.

El plegado del prompt sube al envoltorio común: un solo sitio aplana
`renderPrompt(replayPrompt(messages))` y cada dialecto decide dónde lo pone. Hoy ese plegado vive
dentro del adaptador de OpenAI ([`providers.ts`](../rorqual/src/providers.ts#L637-L645)).

**El sobre de replay es parte del contrato (M1b).** `LlmResponse.replay?: LlmReplay` y
`Message.replay?: LlmReplay` llevan `{ dialect, model, responseId?, phase?, items? }`; el loop lo
copia al mensaje `assistant` sin interpretarlo y el dialecto lo reenvía solo si coinciden dialecto y
modelo exacto. `items` es opaco: el kernel y el transcript no lo miran.

**La procedencia del turno también (M3, D283).** El dialecto aporta `LlmResponse.served` —proveedor
servido, tier, coste en USD e id de generación— y el resolutor lo sella en `LlmResponse.turn` con la
ref pedida y el dialecto elegido. `Message.turn` lo persiste en el `.jsonl`, así que el transcript
registra el string exacto (presets y variantes incluidos) y lo que la ruta cobró. El loop no
interpreta ni completa ningún campo: ausente significa «no reportado», no cero.

### 5.4 Transporte y confianza

`llm.transport.send()` acepta método, URL, headers no secretos y cuerpo; devuelve estado, headers y
un iterador de frames. El kernel:

- exige que la URL comparta origen con el `baseUrl` de la ruta (o con una allowlist declarada por la
  ruta, para proveedores con hosts auxiliares);
- inyecta la credencial resuelta por referencia con el header y el esquema que declara la ruta; el
  resolvedor del host combina almacén, archivo y entorno (M0c, D281);
- aplica timeout y abort; **no reintenta** (D280);
- ofrece framing `sse`, `ndjson` y `json`; `aws-eventstream` llega con Bedrock (M4/P50);
- escribe una línea de auditoría por petición —ruta, origen, modelo, estado— sin el cuerpo (D280),
  pero el host solo conecta ese sumidero con `--verbose` (D303): sin el flag no hay línea y la
  salida del modo queda limpia; el sumidero es un puerto del host y el kernel no escribe en `stdout`
  ni en el `.jsonl`.

Con eso, un dialecto de terceros puede traducir y parsear, pero no exfiltrar el transcript ni leer
la clave. Es la propiedad que hace defendible el nivel 3 en esta capa.

Ese transporte es un camino de red propio: **no pasa por la allowlist ni por la aprobación de
`web`**, porque la ruta la elige el operador y no el modelo. Su evidencia es el origen fijo, la
línea de auditoría y el transcript.

El almacén `llm.cache` es un servicio namespaced del kernel sobre un puerto de archivos del host: en
el despliegue, `<cache>/providers/<ruta>/models.json`
(`~/.cache/rorqual/providers/<ruta>/models.json`). La escritura es atómica (temporal y `rename`) y
la hace el kernel **después** de validar el listado; un fallo de red o de esquema deja intacto el
snapshot anterior y la superficie no escribe.

### 5.5 Credenciales

La ruta declara una referencia, nunca un valor:

```ts
export interface CredentialRef {
  readonly store?: string // nombre en el almacén del harness
  readonly file?: { readonly path: string; readonly key?: string } // archivo montado por el despliegue
  readonly env?: readonly string[] // variables, en orden
}
```

Se resuelve en ese orden —almacén, archivo, entorno— y gana el primero que exista; un valor vacío
cuenta como ausente. Sin ninguno de los tres, la llamada falla con `missing_credential` nombrando el
nombre del almacén y todas las variables probadas. La ruta sigue registrada y el catálogo navegable
(D278).

El almacén vive en `<config>/credentials.json` (`~/.config/rorqual/credentials.json`), con permisos
`0600` y escritura atómica, y **nunca en el workspace**, para que no se pueda commitear por
accidente. `rorqual providers login <ruta>` pide el secreto sin eco y lo guarda;
`providers logout
<ruta>` lo borra. `providers list` y `--show` dicen si está configurada, de dónde
viene —almacén, archivo o entorno— y si es escribible, nunca el valor (D281).

**El almacén no es un servicio del árbol.** Lo recibe la raíz como dato del despliegue
(`RootOptions.credentials`), lo usa el transporte y lo consultan `providers list` y `--show`; no se
publica como key de Stroma, así que ningún artefacto puede inyectarlo ni resolverlo, y el valor no
entra al perfil, al `.jsonl` ni a `--show`.

## 6. Los dos plugins de partida

### 6.1 `providers/openai`

- **Dialectos**: `openai-chat` y `openai-responses`.
- **Rutas**: preset `openai`; preset `openai-compatible` (sin endpoint por defecto, para vLLM, LM
  Studio, LiteLLM, Groq, DeepSeek, Together, Fireworks).
- **Catálogo**: `/v1/models` da ids, `created` y `owned_by`, nada más; la metadata (ventana, salida
  máxima, soporte de tools y razonamiento) sale de la tabla del paquete y de models.dev.
- **Parámetros**: `reasoning.effort`, `reasoning.mode`, `reasoning.context`, `reasoning.summary`,
  `max_output_tokens` y `phase`, con default por modelo y override por sesión. No son un eje de
  identidad del modelo.
- **Selección de dialecto**: Responses primero —items, continuidad del razonamiento cifrado y
  function tools junto a `reasoning_effort`—; Chat Completions cuando la ruta o el modelo no hablan
  Responses. La ruta declara su techo (`openai` habla los dos; `openai-compatible` solo chat, porque
  un gateway compatible no garantiza `/responses`) y el dialecto intersecta techo y modelo: la ruta
  puede ofrecer menos que el modelo, nunca más. `--dialect` explícito manda.
- **Snapshot y tabla**: `connect` cruza el listado con la tabla, pero un snapshot no se refresca
  solo; el plugin completa la entrada descubierta campo a campo (`enrich`) sin agregar ids ni pisar
  lo que el listado declaró. Así una fila que el paquete aprende después llega a la resolución y a
  `providers list` sin exigir un `connect` nuevo.
- **Sobre de replay**: para Responses guarda `phase`, ids de item y los items de razonamiento con
  `encrypted_content`; sin eso la continuidad de GPT-5.6/GPT-6 se rompe en el segundo turno.
- **Dato duro**: Chat Completions no soporta function calling con GPT-6 Astra, GPT-6.1 Sol ni GPT-6
  Luna junto a `reasoning_effort`
  ([OpenAI, _Function calling_](https://developers.openai.com/api/docs/guides/function-calling)). El
  plugin lo declara como capacidad del catálogo —`chat.tools: false`, no por nombre de modelo— y
  falla cerrado con `dialect_unsupported` en vez de degradar en silencio; GPT-6 Luna conserva chat
  para una petición sin tools.

### 6.2 `providers/openrouter`

- **Dialecto propio**: `openrouter-chat`, que compone la traducción de mensajes y tools de OpenAI y
  agrega el sobre de OpenRouter. Las diferencias no son solo headers: cuerpo (`provider`, `models`,
  `transforms`, `route`, `preset`, `reasoning`, `usage.include`), respuesta (`provider`,
  `usage.cost`, `usage.cost_details`, `reasoning_details`, `native_finish_reason`, `generation_id`),
  errores con `metadata` y líneas de comentario SSE (`: OPENROUTER PROCESSING`). Meter eso en la
  ruta obligaría a la ruta a tener hooks de cuerpo y respuesta, que es un dialecto con otro nombre.
- **Variantes de catálogo**: `:free` y `:batch` son entradas propias de `/api/v1/models`, con su
  contexto, precio y endpoints; `:thinking` y `:extended` también lo son, aunque estén deprecadas
  ([model variants](https://openrouter.ai/docs/guides/routing/model-variants/overview)). Se modelan
  como modelos, no como overlays. Si la entrada no existe, el modelo no está disponible: no hay
  fallback al base. La regla de resolución conserva la variante de catálogo presente —incluidas las
  deprecadas— y descarta las de ruteo.
- **Variantes de ruteo**: `:nitro`, `:floor` y `:exacto` se aceptan en cualquier modelo, no están en
  el catálogo y solo cambian el orden o la elegibilidad de proveedores. Se combinan, y si hay más de
  uno de orden gana el último. El plugin las valida contra el conjunto cerrado, avisa de `:online`
  deprecado y **las deja en el string exacto**, que es lo que OpenRouter entiende. La metadata se
  resuelve con la regla documentada: split por `:`, conservar la variante de catálogo, descartar las
  de ruteo.
- **Presets**: `@preset/slug` y `modelo@preset/slug` se aceptan como string opaco. No se listan, no
  aportan metadata (si hay modelo base, se usa el del base) y se registran en el transcript. La
  advertencia no es solo «puede llevar prompt»: un preset puede traer tools —incluidas las de
  servidor, como `openrouter:web_search`, `openrouter:advisor` y `openrouter:subagent`— y los tools
  del request se **unen** a los del preset, con override por identidad
  ([presets](https://openrouter.ai/docs/guides/features/presets)). Un preset puede hacer que el
  modelo llame tools que Rorqual no ve ni aprueba; se documenta como configuración de ruteo y
  parámetros, no de prompt ni de tools.
- **Costo y proveedor servido**: `usage.cost`, `provider`, `service_tier`/`tag` y el tier de
  servicio se registran en `Message.turn` (D283); con `:nitro`/`:floor` el precio cobrado puede
  diferir del base ([service tiers](https://openrouter.ai/docs/guides/features/service-tiers)).
  `provider` se lee de la raíz o de `openrouter_metadata` —la ruta pide el header
  `X-OpenRouter-Metadata: enabled`—, y `generationId` es el `id` de la respuesta.
- **`usage.include` y `stream_options.include_usage` no se envían**: OpenRouter los deprecó y el uso
  completo viaja siempre
  ([usage accounting](https://openrouter.ai/docs/cookbook/administration/usage-accounting)).
  `transforms` y `route` también están deprecados; el cuerpo base de la ruta (`defaults.body`) sigue
  siendo el sitio para `provider`/`models` y para cualquier campo que el despliegue quiera fijar.
- **`:batch`** se marca como no interactivo y no se ofrece en el selector. Ojo: una petición de lote
  viaja con el slug base, porque es la Batch API la que resuelve la entrada `:batch`; el string de
  lote no es el de una petición interactiva.

### 6.3 `providers/anthropic`

- **Dialecto**: `anthropic-messages`. La credencial viaja en `x-api-key` cruda y `anthropic-version`
  es cabecera no secreta de la ruta (`2023-06-01`), así que el dialecto no conoce ninguna de las
  dos.
- **Cuerpo**: el `system` sube a primer nivel desde el plegado común; las tools se declaran con
  `input_schema`; el resultado de una tool es un bloque `tool_result` **dentro de un turno `user`**,
  y los mensajes `tool` consecutivos se funden en un solo turno porque la API exige el resultado de
  todas las llamadas, y antes que cualquier texto. Un mensaje `tool` sin `toolCallId` falla cerrado
  en vez de mandar un id vacío.
- **Stream**: eventos con nombre (`message_start`, `content_block_start|delta|stop`,
  `message_delta`, `message_stop`, `ping`) y además un `type` dentro del JSON; el dialecto se guía
  por el `type`, así que un frame de error sin nombre —el que manda un proveedor compatible cuando
  se agota el tiempo— también falla cerrado. El uso se lee de dos sitios: la entrada en
  `message_start` y la salida final en `message_delta`; lo que un evento no repite no se pisa con un
  cero.
- **`max_tokens` es obligatorio**: override `max_tokens`, si no la salida máxima del catálogo, si no
  8192. `temperature`, `top_p` y `stop_sequences` viajan solo si el despliegue los declara.
- **Razonamiento fuera de v1** (D286): se envía `thinking: { type: "disabled" }` salvo override y no
  se produce sobre de replay; reenviar firmas de `thinking` sin sobre versionado rompería el segundo
  turno (P54).
- **Catálogo**: `GET /v1/models` entrega id, `display_name` y `created_at`; la ventana puede venir
  en un endpoint compatible (`max_input_tokens`, `context_window`, `context_length` o
  `max_model_len`), y si falta o no es creíble la completan la tabla pineada y models.dev. La salida
  máxima sigue viniendo de la tabla; `connect` no la inventa. El listado vivo refleja altas y bajas,
  y el diff del kernel las muestra antes de confiar en él.
- **Proveedor compatible**: crea una ruta con plantilla `anthropic` y `baseUrl`
  `https://api.deepseek.com/anthropic` desde `config` o el onboarding web, y elige como default uno
  de los modelos descubiertos. La ventana sale del listado o de models.dev; `RORQUAL_CONTEXT_WINDOW`
  ya no existe. Es la forma de ejercitar el dialecto sin cuenta de Anthropic.

### 6.4 `providers/google`

> **Error de diseño corregido.** La implementación usó GenerateContent, que Google considera legacy.
> Se elimina y se reemplaza por Interactions; la decisión y el plan están en
> [`proveedor-google-interactions.md`](archive/proveedor-google-interactions.md).

- **Dialecto**: `google-interactions`, `POST /v1/interactions` de la versión estable `v1` (D302). El
  id del modelo va **en el cuerpo**, no en la ruta; la credencial viaja en `x-goog-api-key` cruda y
  el origen es `https://generativelanguage.googleapis.com`.
- **Modo stateless**: `store: false` y la historia completa en `input`, como pasos (`user_input`,
  `model_output`, `function_call`, `function_result`, `thought`). El transcript sigue siendo del
  harness: no se manda `previous_interaction_id` y Google no retiene nada.
- **Cuerpo**: `system_instruction` desde el plegado común (un string, no partes), tools como
  `[{ type: "function", name, description, parameters }]` con el esquema filtrado al subconjunto de
  `Schema`, y `generation_config` solo con lo que el despliegue declara: `seed`, `stop_sequences`,
  `max_output_tokens` (o la salida máxima del catálogo), `thinking_level`, `thinking_summaries` y
  `tool_choice`. `temperature`, `topP` y `topK` **no viajan**: la API no los declara y Google pide
  quitarlos para Gemini 4 y 3.6+.
- **Tool calls con id del proveedor**: el paso `function_call` trae `id`, `name` y `arguments`, y
  `function_result` viaja con `call_id`, `name` y `result` como bloque de texto. Un mensaje `tool`
  sin `toolCallId` falla cerrado antes de salir. Esto retira D285: ya no hay ids sintéticos ni
  emparejamiento por nombre.
- **Stream**: el mismo endpoint con `stream: true`; los eventos llevan nombre
  (`interaction.created`, `step.start`, `step.delta`, `step.stop`, `interaction.completed`,
  `error`). Se traduce el `step.delta` de texto y los fragmentos de `arguments_delta`;
  `interaction.completed` aporta pasos, estado y uso, y un stream que termina sin ese cierre falla
  cerrado. Un `event_type: "error"` va al log del host con su cuerpo y al run solo le llega el
  mensaje.
- **Razonamiento**: los pasos `thought` llevan `signature` y hay que devolverlos tal como llegaron.
  El sobre de replay guarda **solo** esos pasos; el texto y las llamadas se reconstruyen desde el
  transcript, así que el `.jsonl` no duplica el contenido. Corrige D286 para Google.
- **Catálogo**: `GET /v1/models` declara `inputTokenLimit`, `outputTokenLimit`, `thinking` y
  `supportedGenerationMethods`; `connect` los usa, descarta lo que no genera texto —acepta el método
  viejo `generateContent` y los nombres nuevos de Interactions— y toma el id de `baseModelId`. Es el
  único de los dos plugins de M4 que refresca la ventana desde el proveedor.
- **Configuración vieja**: `dialect: "google-generate-content"` sigue registrado como dialecto
  retirado. No habla ninguna API: al resolver la ruta falla con `dialect_unsupported` y un mensaje
  que dice borrar el campo o usar `google-interactions`. La plantilla `google` y el modo `config` ya
  no lo ofrecen.

## 7. Catálogo

### 7.1 Snapshots y `connect`

Cada plugin trae un **snapshot pineado** de su listado de modelos, generado en el release y
commiteado con su hash. Es el piso: sin conexión, sin red y sin credencial, el catálogo existe.

`connect` es una operación explícita y **no es un modo** (D279):

1. `rorqual providers list` publica el catálogo por ruta con su procedencia y el hash del snapshot.
2. `rorqual providers connect <id>` (alias `refresh`) baja el listado vivo.
3. `models.connect(id)` valida el esquema, calcula el hash y persiste en `llm.cache`
   (`<cache>/providers/<id>/models.json` con `fetchedAt`, `etag` y `hash`); la superficie muestra el
   diff: modelos nuevos, retirados y cambios de contexto, precio o endpoints.
4. El arranque nunca bloquea ni falla por red: usa el mejor snapshot disponible.
5. La sesión registra el hash de catálogo en la cabecera, para que reabrirla no cambie de metadata
   sin que se note.

La superficie no escribe: si la red falla o el esquema no valida, se conserva el snapshot anterior y
no hay escritura parcial. La credencial se usa solo si la ruta la declara; si falta, el error
`missing_credential` nombra todas las variables y no se toca nada (D278). Un catálogo público —el de
OpenRouter lo es— funciona sin credencial.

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
- **Sin coincidencia, no se adivina.** El plugin declara su mapping de ids en su fuente de catálogo
  (`ModelCatalogSource.modelsDev`, con `canonical` cuando el id del proveedor es un alias); si no
  hay entrada, el campo queda ausente y el medidor cae a su heurística.
- **Procedencia por campo**, no por modelo: `contextWindow: 200000 (openrouter)`,
  `maxOutput: 64000 (models.dev@2026-11)`. `--show` la imprime; el `.jsonl` guarda el hash.

### 7.3 Qué no hace el catálogo

- No calcula coste por token en v1; models.dev puede aportar la tarifa de referencia, pero el coste
  de la sesión no se factura desde aquí (P55).
- No descubre modelos en el arranque.
- No inventa ventanas: si nadie la declara, no hay límite y la compactación usa su criterio
  conservador, igual que hoy ([`meter.ts`](../rorqual/src/capabilities/meter.ts#L9-L10)).

## 8. Selección, sesión y transcript

- **Ref**: `ModelRef { provider, model }`, con el string exacto del proveedor. No hay `variant`: las
  variantes de OpenRouter viven en el string y el plugin las entiende.
- **Perfil (primera versión)**: clave `llm` de primer nivel,
  `"llm": { "provider": "openai", "model": "gpt-5.2" }`, más `dialect` opcional (D276). No es una
  capacidad: `capabilities` sigue siendo opciones de la composición de sesión.
- **Superficies**: `--provider`, `--model` y `--dialect` (M0b); `--routing` (M3) agrega sufijos de
  ruteo al string exacto del modelo, p. ej. `--model openai/gpt-5.2 --routing nitro,exacto` produce
  `openai/gpt-5.2:nitro:exacto`. El lanzador no conoce el conjunto cerrado: solo compone el string y
  **el plugin valida**; `--routing` exige `--model` porque no hay otro string al que agregarlo. Los
  flags aterrizan en `Selection.root.llm`, que es dato JSON sin secretos; el perfil los siembra como
  default y un flag explícito gana. La forma combinada `provider:modelo#…` se evita: los ids de
  OpenRouter llevan `/` y `:`.
- **Sesión (primera versión)**: `SessionConfig.model?: ModelRef`; la cabecera lleva `model` y
  `catalog` (hash) como metadata, y cada mensaje `assistant` guarda la ref resuelta, el dialecto
  usado, el proveedor servido y el sobre de replay si lo hay (D272).
- **Resolución**: el store inyecta `models` y monta el `llm` atado a la ref de la sesión; un
  consumidor que quiere otro modelo lo pide en `LlmRequest.model` (D275). Un artefacto de perfil
  recibe `models`, no un `llm` ambiental.
- **Fallo cerrado**: ruta, dialecto o modelo inexistente falla nombrando la ref; no hay fallback
  silencioso a otro proveedor.

**Precedencia de la selección.** Flag explícito → perfil → default del despliegue (`models.default`,
que el host arma desde el entorno). `--model` sin `--provider` usa el proveedor por defecto;
`--provider` sin `--model` es error de uso, porque el par es atómico y el modelo no se adivina. Sin
ninguna de las tres fuentes, la sesión abre y el primer mensaje falla diciendo qué configurar, igual
que hoy; una ref que existe y no resuelve falla al abrir. Reabrir una sesión usa la ref de su
cabecera, no el default vigente.

**Sin migración.** El perfil y la cabecera pasan a su **primera versión** sin lectores de versiones
anteriores (D276 y §11 de [`distribucion.md`](distribucion.md)): `.rorqual` se puede descartar y el
proyecto todavía no publicó, así que no se escribe código de migración ni se conservan formatos
viejos. La primera versión publicada será la línea base para migrar de verdad.

## 9. Nivel 3

- **Ahora**: los plugins de proveedor son paquetes de primera parte que el host monta en el árbol de
  proceso, antes de las sesiones.
- **El grafo ya existe** (A1, A2 y B cerrados): el cierre resuelve `provides`/`consumes` y ordena
  los nodos. Un proveedor de primera parte entra en la composición base del despliegue y aparece en
  `--show` cuando se declara como nodo. Que el perfil elija entre varios proveedores de primera
  parte es un registro chico de plugins de proceso, no un cambio en el cierre.
- **Artefactos**: un dialecto de terceros es un artefacto con `mount: "profile"` que consume
  `llm.dialects` y registra el suyo. Hoy el host de perfil solo se monta en `serve` y los modos web
  ([`profile-surface.ts`](../launcher/src/profile-surface.ts#L1-L31)); para que funcione en `repl` y
  `acp` hay que montarlo en todos los modos (P52).
- **Reglas de confianza**: el artefacto no fija endpoint ni credencial; el transporte exige mismo
  origen; registrar un dialecto o una ruta ya existente es error, no _last-wins_; la tarjeta de
  aprobación declara la red y `--show` publica la procedencia.

Los códigos de error nuevos siguen el enum del repo ([`errors.ts`](../rorqual/src/errors.ts#L8)):
`dialect_unsupported`, `duplicate_route`, `unknown_provider`, `unknown_model`, `missing_credential`,
en minúsculas como el resto.

## 10. Plan

| Etapa | Contenido                                                                                                                                                                                                                                   | Criterio de aceptación                                                                                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0a   | Contrato y kernel: `ModelRef`, `ModelInfo`, `ModelService`, `LlmRequest.model`, registros (`llm.dialects`, `llm.routes`), errores con código, parser de refs, dialecto falso; `RootOptions.models` reemplaza `llm` y `ask` resuelve su ref. | Un test resuelve `fake:modelo:free:nitro` y verifica que la metadata sale de la entrada correcta; una sesión y `ask` usan modelos distintos; sin red y sin transporte.         |
| M0b   | `llm.transport` (origen, auth, timeout, abort, framing `sse`/`ndjson`/`json`), `llm.cache`, línea de auditoría y `--show` con ref y procedencia; `providers list`/`connect`.                                                                | Un dialecto falso sobre el transporte produce frames, propaga abort y no deja salir del origen; `connect` no escribe si falla y `--show` publica la procedencia.               |
| M0c   | Credenciales: `CredentialRef` con almacén, archivo y entorno; almacén `0600` con escritura atómica en el home; `providers login`/`logout`; `providers list` informa fuente sin valor.                                                       | `login` guarda y una petición funciona con el entorno vacío; `providers list` dice configurada y fuente sin mostrar el valor; un artefacto no puede resolver el almacén.       |
| M1a   | `llm-openai`: chat, rutas `openai` y `openai-compatible`, tabla de metadata, `reasoning.*`, validación de dialecto por modelo.                                                                                                              | El flujo con `OPENAI_*` sigue igual; error nombrado si el modelo no soporta tools en chat.                                                                                     |
| M1b   | `openai-responses`: items, `phase` y sobre de replay.                                                                                                                                                                                       | Tool calls en el segundo turno conservan continuidad; el sobre se descarta al cambiar de modelo.                                                                               |
| M1c   | `openai-auto` prefiere Responses; la ruta declara sus endpoints; `enrich` completa un snapshot viejo con la tabla; `gpt-6-luna` con `chat.tools: false`.                                                                                    | Un turno con tools sobre `gpt-6-luna` sale a `/v1/responses`; un compatible conserva chat; el snapshot no oculta una fila nueva.                                               |
| M2    | `connect` y catálogo: snapshot, refresco, diff, caché con hash, fallback a models.dev, procedencia en `--show`; perfil y cabecera en su primera versión.                                                                                    | Refrescar muestra el diff; reabrir conserva modelo y hash; dos sesiones con modelos distintos.                                                                                 |
| M3    | `llm-openrouter`: dialecto `openrouter-chat`, ruta, snapshot con variantes de catálogo, ruteo validado, presets como string opaco, `usage.cost`, `provider` y `service_tier` en el transcript.                                              | `openrouter:openai/gpt-5.2:nitro:exacto` resuelve contra `openai/gpt-5.2`; `:free` usa su entrada; `@preset/foo` se registra.                                                  |
| M4a   | `llm-google`: paquete aparte con dialecto `google-interactions`, ruta `google`, tabla pineada y `connect` sobre `/v1/models`.                                                                                                               | Un flujo con `GOOGLE_*` manda `system_instruction` e `input` con pasos y traduce `function_call`/`function_result`.                                                            |
| M4b   | `llm-anthropic`: paquete aparte con dialecto `anthropic-messages`, ruta `anthropic`, `tool_result` fusionados y `connect` sobre `/v1/models`.                                                                                               | Un flujo con `ANTHROPIC_*` —o la ruta apuntada a la API Anthropic de DeepSeek— usa `messages`, funde los `tool_result` y conserva `generationId`; el diff del kernel es vacío. |

M0a–M4 están implementadas (Etapas 34–42 del [`development-log.md`](development-log.md)) y M1c en la
Etapa 44. `providers/openai` vive en
[`plugins/providers/openai`](../plugins/providers/openai/mod.ts), `providers/openrouter` en
[`plugins/providers/openrouter`](../plugins/providers/openrouter/mod.ts), `providers/anthropic` en
[`plugins/providers/anthropic`](../plugins/providers/anthropic/mod.ts) y `providers/google` en
[`plugins/providers/google`](../plugins/providers/google/mod.ts), todos subpaths de primera parte;
el kernel y el lanzador no nombran a ninguno. El puente `openAiModels` del lanzador desapareció. Los
nombres `llm-*` se conservan en el registro histórico de etapas.

Bedrock no entra como paquete (D287): se usa la ruta `openai-compatible` contra un gateway
(bedrock-access-gateway, LiteLLM o similar), que ya existe desde M1a. El paquete nativo —SigV4 y
framing `aws-eventstream`— queda en P50, sin cuenta de AWS con la que validarlo.

## 11. Decisiones

| ID   | Decisión                                   | Contenido                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D265 | Núcleo sin protocolos                      | El kernel aporta registros, transporte, catálogo, caché y resolución; ningún dialecto ni proveedor concreto.                                                                                                                                                                                                                                                                              |
| D266 | Un plugin por proveedor                    | `llm-openai` y `llm-openrouter` como paquetes; cada uno aporta dialecto, ruta, catálogo y `connect`. D313 lo reemplaza por un solo `@rorqual/providers` con subpaths.                                                                                                                                                                                                                     |
| D267 | Dialectos base y dialecto de OpenRouter    | `openai-chat`/`openai-responses` base; `openrouter-chat` propio porque el sobre difiere del compatible.                                                                                                                                                                                                                                                                                   |
| D268 | Ref sin eje de variantes                   | `ModelRef { provider, model }` con string exacto; sin `variant`.                                                                                                                                                                                                                                                                                                                          |
| D269 | Variantes de OpenRouter                    | Catálogo = entradas propias (también las deprecadas); ruteo = sufijos validados; presets = string opaco con advertencia.                                                                                                                                                                                                                                                                  |
| D270 | Catálogo                                   | Snapshot pineado + `connect` explícito + `on-connect` opt-in; models.dev como fallback campo a campo.                                                                                                                                                                                                                                                                                     |
| D271 | Selección de dialecto                      | Chat por defecto; responses si el modelo lo permite o lo exige; `--dialect` explícito; sin fallback silencioso.                                                                                                                                                                                                                                                                           |
| D272 | Procedencia y transcript                   | Modelo, dialecto, proveedor servido, tier de servicio, hash de catálogo y replay en el `.jsonl`; cabecera en su primera versión.                                                                                                                                                                                                                                                          |
| D273 | Presets                                    | Aceptados como opacos; no se inspeccionan sin management key; se documenta que pueden traer tools que se unen a los del request.                                                                                                                                                                                                                                                          |
| D274 | Nivel 3                                    | Plugins de proceso y artefactos con transporte de mismo origen; duplicados fallan; aprobación con red.                                                                                                                                                                                                                                                                                    |
| D275 | El contrato lleva la elección              | `LlmRequest.model?: ModelRef`; la raíz monta `models` y la sesión un `llm` atado a su ref; `RootOptions.llm` desaparece en favor de `RootOptions.models`; `ask` resuelve la suya.                                                                                                                                                                                                         |
| D276 | Primera versión de perfil y sesión         | `llm: { provider, model }` de primer nivel en el perfil; cabecera con `model` y `catalog`; ambas en su primera versión, sin lectores de las anteriores.                                                                                                                                                                                                                                   |
| D277 | Una sola fuente de metadata                | `ModelInfo` es la fuente; `llm.model` es su proyección (`name`, `contextWindow`); `maxOutput` no se duplica.                                                                                                                                                                                                                                                                              |
| D278 | La credencial falla al usar                | `CredentialRef` con orden de variables; sin ninguna, `missing_credential` las nombra; la ruta sigue registrada y el catálogo navegable; reabrir sin plugin lee el historial y falla al correr.                                                                                                                                                                                            |
| D279 | `providers` es un comando, no un modo      | `providers list` y `providers connect <id>` antes del modo; posicionales acotados a comandos; la superficie no escribe: `models.connect` persiste en `llm.cache`.                                                                                                                                                                                                                         |
| D280 | El transporte no reintenta                 | Timeout, abort, framing y una línea de auditoría por petición, sin cuerpo ni aprobación por llamada; el reintento es una capacidad aparte. El sumidero de la línea es del host y solo se conecta con `--verbose` (D303).                                                                                                                                                                  |
| D281 | Credenciales guardadas                     | `CredentialRef { store?, file?, env? }` resuelta en ese orden; almacén en `<config>/credentials.json` con `0600` y escritura atómica; `providers login`/`logout`; el almacén es puerto del host y nunca servicio del árbol; `--show` y `providers list` no muestran el valor; keychain y OAuth quedan en P57.                                                                             |
| D282 | `--routing` es azúcar de línea de comandos | Agrega sufijos al string exacto de `--model` y no se persiste como campo aparte; el lanzador solo compone y el plugin valida el conjunto cerrado (D269). `--routing` sin `--model` es error de uso.                                                                                                                                                                                       |
| D283 | El transcript sella cada turno             | `LlmResponse.served` lo aporta el dialecto (proveedor servido, tier, coste, generación); el resolutor lo sella en `LlmResponse.turn` con la ref pedida y el dialecto, y el loop lo copia a `Message.turn`. Ausente es «no reportado», nunca cero; el coste no se recalcula con una tabla (P55).                                                                                           |
| D285 | Sin id de tool call en Gemini              | **Retirada por D302.** El dialecto usa el `id` del modelo cuando viene y si no sintetiza `gcall_<n>`; el `functionResponse` se empareja por `name`. Interactions siempre entrega `id` y la retira.                                                                                                                                                                                        |
| D286 | Razonamiento fuera de v1 en M4             | `anthropic-messages` envía `thinking: { type: "disabled" }` salvo override y no produce sobre de replay (P54). Google sale de esta decisión con D302: sus pasos `thought` sí viajan en un sobre.                                                                                                                                                                                          |
| D287 | Bedrock entra por gateway                  | La ruta `openai-compatible` contra un gateway cubre Bedrock en v1; el paquete nativo con SigV4 y `aws-eventstream` queda en P50 y no se promete. Cierra la contradicción entre §10 y la deuda P50.                                                                                                                                                                                        |
| D284 | El plugin puede resolver sin entrada       | `ModelCatalogSource.entryFor` devuelve `undefined` para un string que el plugin acepta sin metadata —un preset opaco— y `warnings(model)` aporta avisos que no cambian la resolución (`:online`, `:thinking`, `:extended`, presets). Sin esa vía, un preset fallaría con `unknown_model`; una variante de catálogo ausente sigue fallando cerrada.                                        |
| D302 | Google habla Interactions stateless        | `google-interactions` sobre `POST /v1/interactions`, `store: false` y la historia en `input` como pasos; tools `{type: "function"}`; `function_call`/`function_result` con id del proveedor; stream con `step.delta` e `interaction.completed`; replay solo con los pasos `thought`. Retira GenerateContent y D285; corrige D286.                                                         |
| D303 | La auditoría es opt-in                     | La línea de auditoría del transporte solo se imprime con `--verbose`: es un flag raíz del lanzador que llega al host por el layout. Sin él competía con la conversación en `repl`, `ask`, `serve` y el web. Los errores HTTP siguen yendo al log con `onResponseError`.                                                                                                                   |
| D304 | OpenAI: Responses primero                  | `openai-auto` prefiere `/v1/responses` —function tools con `reasoning_effort`, items y sobre de razonamiento— y cae a Chat Completions cuando la ruta o el modelo no lo hablan. La ruta declara sus endpoints (`openai` habla los dos; `openai-compatible` solo chat) y el dialecto intersecta techo y modelo: puede ofrecer menos que el modelo, nunca más. `--dialect` explícito manda. |

## 12. Riesgos

| Riesgo                                | Mitigación                                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Amplitud prematura                    | Solo dos plugins y dos dialectos base; el resto espera a M4.                                                                                                                    |
| Rotura deliberada de la raíz          | `RootOptions.models` reemplaza `llm`; `ask`, los tres hosts, los ejemplos y las pruebas con `llm` falso se ajustan en M0a con el ayudante `staticModels`.                       |
| Snapshot que envejece                 | `connect` muestra el diff; `enrich` completa la entrada con la tabla del paquete sin pisar lo descubierto; `--show` publica la procedencia; la invocación usa el string exacto. |
| models.dev se equivoca o falta        | Solo completa campos ausentes; el proveedor gana; sin coincidencia no se adivina.                                                                                               |
| Preset opaco con tools                | Se documenta el union de tools; se registra en el transcript; la inspección con management key queda como deuda (P53).                                                          |
| Variantes deprecadas                  | La resolución de metadata cubre `:free`, `:batch`, `:thinking` y `:extended`; las de ruteo se descartan.                                                                        |
| Deriva de OpenAI (chat sin tools)     | Capacidad en el catálogo (`chat.tools: false`) y error `dialect_unsupported`; Responses es el camino por defecto (D304).                                                        |
| Replay de razonamiento                | Sobre versionado por mensaje, descartado al cambiar de modelo; sin él, razonamiento desactivado.                                                                                |
| Transporte fuera del seam de `web`    | Origen fijo por ruta, línea de auditoría y registro en el transcript; sin aprobación por llamada porque la ruta la elige el operador.                                           |
| Secreto en disco                      | Almacén en el home con `0600`, escritura atómica y sin acceso desde artefactos; `--show` y `providers list` nunca muestran el valor; keychain del SO y OAuth en P57.            |
| Artefactos que solo corren en `serve` | Montar el host de perfil en todos los modos antes de prometer dialectos instalables (P52).                                                                                      |

## 13. Preguntas abiertas

Las preguntas de colocación, perfil, metadata, credenciales, superficie de `connect` y auditoría
—las siete que bloqueaban el arranque— quedaron cerradas en D275–D280. Quedan estas, de producto o
de alcance, que no bloquean M0:

1. **`:batch`**: se marca no interactivo y no se ofrece. ¿Se documenta como disponible solo por API
   de lote o se oculta por completo?
2. **models.dev**: ¿se refresca junto con `connect` o tiene su propio comando y su propio ciclo?
3. **Presets**: ¿alcanza con la advertencia —y el union de tools— o se quiere un comando con
   management key que los inspeccione antes de usarlos?
4. **OpenRouter responses**: ¿se agrega como dialecto en M4 o se espera a que el catálogo marque
   `responses` como recomendado para más modelos?
5. **Contenido multimodal**: `Message.content` sigue siendo un string. ¿Se confirma fuera de v1
   (P51) o entra en M1?

## 14. Deuda

| Deuda | Qué queda fuera                                                                                                             |
| ----- | --------------------------------------------------------------------------------------------------------------------------- |
| P50   | Paquete nativo de Bedrock: SigV4, hosts regionales y framing `aws-eventstream`. En v1 Bedrock entra por gateway (D287).     |
| P51   | Contenido multimodal en `Message` (bloques, imágenes) y el siguiente formato de sesión.                                     |
| P52   | Montar el host de perfil en `repl` y `acp`, para dialectos instalables en todos los modos.                                  |
| P53   | Inspección de presets de OpenRouter con management key.                                                                     |
| P54   | Replay de razonamiento para Anthropic; portabilidad del estado entre modelos. Google ya reenvía sus pasos `thought` (D302). |
| P55   | Coste por sesión y facturación desde el catálogo.                                                                           |
| P56   | Reintento de llamadas como capacidad aparte: el transporte no reintenta (D280).                                             |
| P57   | Keychain o secret service del SO y OAuth para credenciales; hoy el almacén es un archivo `0600`.                            |

## Apéndice. Evidencia

### Local

- Contrato y adaptador actuales: [`contracts.ts`](../rorqual/src/contracts.ts#L378-L403),
  [`providers.ts`](../rorqual/src/providers.ts#L22-L125),
  [`meter.ts`](../rorqual/src/capabilities/meter.ts#L56-L58).
- Montaje y sesión: [`compose.ts`](../launcher/src/compose.ts#L421-L428),
  [`sessions.ts`](../rorqual/src/sessions.ts#L1210),
  [`sessions.ts`](../rorqual/src/sessions.ts#L1461).
- Consumidores de `llm` que M0a debe ajustar: [`agent.ts`](../rorqual/src/agent.ts#L118),
  [`compaction.ts`](../rorqual/src/capabilities/compaction.ts#L95),
  [`subagent.ts`](../rorqual/src/capabilities/subagent.ts#L244),
  [`meter.ts`](../rorqual/src/capabilities/meter.ts#L50), y `ask` en
  [`ask.ts`](../launcher/src/modes/ask.ts#L37) — hoy lee un `llm` ambiental.
- Perfil y capacidades: [`profile.ts`](../launcher/src/profile.ts#L27-L37),
  [`profile.ts`](../launcher/src/profile.ts#L56-L70),
  [`composition.ts`](../rorqual/src/composition.ts#L106).
- Artefactos: [`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L43-L67),
  [`profile-extension-host.ts`](../rorqual/src/capabilities/profile-extension-host.ts#L1-L20),
  [`profile-surface.ts`](../launcher/src/profile-surface.ts#L1-L31).
- Comparativa: [`research/comparativa-harnesses.md`](../research/comparativa-harnesses.md).

### DSH

- Servicio neutral y selección por llamada:
  [`llm/README.md`](../research/deepseek-harness/packages/llm/llm/README.md).
- Default de despliegue y selección por sesión:
  [`agent-default-model`](../research/deepseek-harness/packages/core/agent-default-model/README.md),
  [`model-control.ts`](../research/deepseek-harness/packages/acp/acp/src/model-control.ts#L182).
- Resolución de la llamada:
  [`index.ts`](../research/deepseek-harness/packages/llm/llm/src/index.ts#L894).

### Externo

- OpenRouter, _Model Variants_: <https://openrouter.ai/docs/guides/routing/model-variants/overview>.
- OpenRouter, _Presets_: <https://openrouter.ai/docs/guides/features/presets>.
- OpenRouter, _Provider Selection_: <https://openrouter.ai/docs/guides/routing/provider-selection>.
- OpenRouter, _Service Tiers_: <https://openrouter.ai/docs/guides/features/service-tiers>.
- OpenAI, _Function calling_: <https://developers.openai.com/api/docs/guides/function-calling>.
- OpenAI, _Reasoning models_: <https://developers.openai.com/api/docs/guides/reasoning>.
- OpenAI, _Models_: <https://developers.openai.com/api/docs/models>.
- models.dev, catálogo y API: <https://models.dev>; licencia MIT:
  <https://github.com/sst/models.dev>.
