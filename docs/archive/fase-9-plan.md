# Plan de la Fase 9 — Contexto (M8, M9)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Origen       | Etapa 4 de [`mejoras-pendientes.md`](../mejoras-pendientes.md): **M8** (prompt, instrucciones y tokens) y **M9** (compactación)                                                            |
| Estado       | **Implementada (E4.1–E4.5).** D127, D128 y D129 registradas en el log; la suite está en 553 tests y `deno task verify` pasa completo                                                       |
| Decisiones   | Q9 y Q10 se responden aquí (D127, D128, D129); el detalle de la comparación está en `research/contexto-harnesses.md` (§10)                                                                 |
| Estrategia   | **Plugin-first**: lo que decide contenido o política es un componente; el formato, el log, la reconstrucción y las invariantes son núcleo                                                  |
| Verificación | `deno task verify` completo (check, no-host, suite Deno y Node, contratos de plataforma) y fixtures de replay nuevos                                                                       |
| Deuda        | **P12**: poda de tool results, offload de imágenes, overflow recovery, compactación asíncrona/nativa, watcher de instrucciones, resumen de rama, catálogo de modelos/coste, tokenizer real |

## 1. Punto de partida

La etapa 3 estaba cerrada (D120–D126): replay, sesión **v3** con árbol, workspace y modo, auditoría
durable, reglas persistentes, contrato de modos, streaming y `SessionView`. Al empezar esta etapa la
suite estaba en **512 tests**; al cerrarla está en **553**.

Lo que falta para esta etapa, tras revisar DSH, pi, OpenCode y Codex:

- El modelo recibe el historial sin instrucciones: no hay rol `system`, ni secciones, ni AGENTS.md,
  ni contexto de entorno/fecha.
- `LlmResponse` no lleva `usage`: no hay contabilidad de tokens ni decisión posible de cuándo
  cortar.
- No hay compactación: la sesión crece sin límite y el coste por turno se dispara.

La comparación muestra que los cuatro harnesses resuelven esto con **prompt durable en el log**,
**uso del proveedor junto al mensaje**, **estimación 4 chars/token** y **una frontera durable de
compactación** con resumen, cola reciente y umbral. La diferencia está en cómo lo componen: DSH lo
hace con plugins y servicios; Rorqual debe imitar esa estrategia sin copiar su infraestructura.

## 2. Objetivo y límites

**Objetivo.** Cerrar M8 y M9 con una implementación mínima pero **extensible por composición y por
autoextensión**: el prompt, los contextos, el medidor y la compactación son servicios públicos con
plugins pequeños; el store conserva el formato y las invariantes.

**Límites.**

- No se implementa un gestor de plugins en runtime ni un loader YAML. La fuente de verdad de la
  composición sigue siendo el código; los perfiles (M13) y el lanzador (M15) son posteriores.
- No se implementan los mecanismos que dependen de proveedor o de infraestructura ausente:
  compactación nativa/remota/asíncrona, poda de tool results, offload de imágenes, tokenizer real.
- No se introduce catálogo de modelos ni coste: la ventana se declara por proveedor u opción.

## 3. Estrategia plugin-first

**Regla.** Lo que decide **contenido o política** es un componente de la composición (en Rorqual,
«plugin» = componente). Lo que garantiza **formato, log, reconstrucción e invariantes** es núcleo:
`contracts.ts`, `sessions.ts` y `providers.ts`. La autoextensión (M14) hereda la estrategia: los
componentes generados pueden inyectar los servicios nuevos y registrar contenido, porque las keys
viven en `Services`. La directriz general, con el reparto por capas y el checklist de revisión, está
en [`plugin-first.md`](../plugin-first.md).

| Pieza de DSH                             | Equivalente en Rorqual                                                            |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| Fila de bundle + `config`                | Composición explícita del entrypoint; `defaultComposition()` la agrupa            |
| `SystemPrompt` + `section()`/`context()` | Servicio `prompt` con registro, orden y `prepare()` idempotente                   |
| `packages/context/agent-instructions`    | `instructionsComponent` (sección del system prompt)                               |
| `packages/context/time-context`          | `environmentContextComponent` (contexto durable user-role)                        |
| `dsh-token-meter`                        | Servicio `tokenMeter` sobre helpers puros                                         |
| `CompactionEngine` + `compaction-basic`  | Contrato `CompactionService` + `compactionComponent` (backend por defecto)        |
| `command-compact`                        | `/compact` de la CLI y `POST /sessions/:id/compact` (transporte)                  |
| Hooks `agent/pre-step`/`agent/request`   | Llamadas opcionales del loop y hooks `context.before_compact`/`context.compacted` |

Para reemplazar por completo el prompt o la compactación, un usuario monta su propio componente que
publique la misma key; no hace falta un waterfall de ensamblado (queda en P12).

## 4. Decisiones

**D127 · El prompt es un servicio con registro de secciones y contextos, persistido en el `.jsonl`
como mensajes `system` con parches por nombre; el proveedor los colapsa al construir la petición.**
Es la forma más barata de que el prompt sea durable, replayable y extensible: reutiliza el formato
v3, el árbol y el replay, y cualquier componente puede añadir contenido sin un registro nuevo.

**Q9 respondida.** Las secciones se persisten como **parches por nombre** (`set`/`remove` con
`null`), no como bloque: un cambio de fecha o de una sección no reescribe AGENTS.md ni obliga a
releer el prompt completo. El primer commit declara todas las secciones; los siguientes solo el
parche.

**D128 · El uso del proveedor se guarda junto al mensaje del asistente y se expone por un medidor de
tokens; la estimación de respaldo es 4 chars/token y la ventana la declara el proveedor u opción.**
No hay contadores separados ni tokenizer: el `usage` es el dato autoritativo y el medidor lo combina
con la estimación de la cola para decidir la compactación.

**D129 · La compactación es un contrato (`CompactionService`) con un backend por defecto; el store
persiste una entrada `compaction` con `summary` y `firstKeptEntryId` y deriva el contexto desde
ella.** Q10 se responde con la entrada única de pi: resumen estructurado, cola reciente por tokens y
umbral; no se copian las tres capas de DSH ni la historia de reemplazo de Codex.

**Decisiones de apoyo.**

- **Instrucciones como sección** (`project_context`) de un componente separado: mantiene autoridad
  de system prompt y sobrevive a la compactación sin re-inyectar. La variante DSH (contexto
  user-role) queda como puerta para un componente futuro.
- **Sin bump de versión del formato**: role `system`, `sections`, `source`, `usage` y el registro
  `compaction` son aditivos; mismo precedente que `operation` y `approval`. Un binario anterior
  aparta el archivo en cuarentena, no destructiva.
- **Prompt y compactación opt-in en la composición**: el default del store no cambia; los
  entrypoints montan `defaultComposition()`.
- **`prompt.assemble` y el prompt forzado quedan en P12**: reemplazar el servicio `prompt` por otro
  componente cubre el caso.
- **El alcance por agente queda para M11**: cuando existan subagentes, `section()`/`context()`
  necesitarán un ámbito; hoy basta el árbol de la sesión.

## 5. Contratos

Nuevos tipos en `rorqual/src/contracts.ts`:

```ts
export interface PromptSection {
  readonly name: string
  readonly order: number
  readonly text: string | (() => string)
}

export interface PromptContribution {
  readonly name: string
  readonly order: number
  readonly text: () => string
}

export interface PromptSnapshot {
  readonly sections: readonly {
    readonly name: string
    readonly order: number
    readonly text: string
  }[]
  readonly contributions: readonly {
    readonly name: string
    readonly order: number
    readonly text: string
  }[]
}

export interface PromptService {
  section(section: PromptSection): () => void
  context(contribution: PromptContribution): () => void
  prepare(): Promise<void>
  snapshot(): PromptSnapshot
}

export interface TokenMeasurement {
  readonly contextTokens: number
  readonly promptTokens: number
  readonly messagesTokens: number
  readonly toolTokens: number
  readonly limit?: number
  readonly lastUsage?: TokenUsage
}

export interface TokenMeter {
  measure(): TokenMeasurement
  totals(): { readonly input: number; readonly output: number }
}

export interface CompactionStatus {
  readonly enabled: boolean
  readonly contextTokens: number
  readonly threshold?: number
  readonly compaction?: CompactionInfo
}

export interface CompactionOutcome {
  readonly status: "completed" | "skipped" | "failed"
  readonly reason?: string
  readonly firstKeptEntryId?: string | null
  readonly tokensBefore?: number
  readonly summary?: string
}

export interface CompactionService {
  compact(options?: { readonly instructions?: string }): Promise<CompactionOutcome>
  maybeCompact(): Promise<CompactionOutcome | undefined>
  status(): CompactionStatus
}
```

`Message` se amplía de forma aditiva:

```ts
export interface Message {
  readonly role: "user" | "assistant" | "tool" | "system"
  readonly content: string
  readonly toolCallId?: string
  readonly name?: string
  readonly toolCalls?: readonly ToolCall[]
  /** Estado del prompt (solo `system`): parche de secciones por nombre; `null` retira. */
  readonly sections?: Readonly<Record<string, string | null>>
  /** Contexto durable (solo `user`): nombre de la contribución que lo emitió. */
  readonly source?: string
  /** Uso del proveedor para el paso que produjo el mensaje (solo `assistant`). */
  readonly usage?: TokenUsage
}
```

`Services` gana `prompt`, `tokenMeter` y `compaction`. `Session` gana dos lecturas opcionales:
`context?(): readonly Message[]` y `entries?(): readonly SessionEntryInfo[]`. `SessionEntryInfo`
gana `compaction?: CompactionInfo`. `SessionView` gana `usage?`, `compaction?` y `prompt?`.

`HarnessHookMap` gana `context.before_compact` (waterfall) y `context.compacted` (serial), con los
mismos datos que consume el store para persistir.

## 6. Núcleo: store y formato

`rorqual/src/sessions.ts` conserva el papel de dueño del `.jsonl`:

- `isMessage` valida role `system`, `sections` (nombres `[a-z][a-z0-9_-]*`, valores texto o `null`),
  `source` y `usage`; un mensaje malformado sigue apartando el archivo.
- La derivación del contexto se separa del transcript:
  - `messagesOf(entries)` sigue siendo el historial completo (mensajes del camino de la hoja).
  - `contextOf(entries)` aplica el corte de la última compactación y la re-inyección de contextos:
    system messages replegados + mensajes de contexto durables (último por `source`) + mensajes
    desde `firstKeptEntryId`.
- Registro nuevo `compaction`
  `{ type, id, parentId, summary, firstKeptEntryId: string | null,
  tokensBefore, usage? }`; el
  lector lo valida (el corte debe existir y ser un mensaje ancestro, o `null`), el escritor lo añade
  al árbol y `fork`/`clone` lo copian.
- `Session.entries?()` devuelve el árbol validado; lo consume la compactación para calcular el
  corte.
- `Session.context?()` devuelve el contexto del modelo; lo consume el agent loop.
- `SessionView.usage` se calcula en el store con los helpers puros (sin montar la sesión);
  `SessionView.compaction` expone `{ summary, firstKeptEntryId, tokensBefore }`;
  `SessionView.prompt` expone las secciones replegadas del historial.
- El store observa `context.compacted` y escribe la entrada; publica `session.compacted`
  `{ sessionId, firstKeptEntryId, tokensBefore }`.

## 7. Prompt service

`rorqual/src/prompt.ts` (puro) + `rorqual/src/capabilities/prompt.ts` (componente):

- Helpers puros: `replayPrompt(messages)`, `renderSystemPrompt(state)`,
  `diffPromptSections(previous, desired)`, validación de nombres y `PROMPT_ORDERS` (tabla exportada
  con posiciones: identidad, persona, reglas, instrucciones, extensiones).
- `promptComponent(options)` publica `prompt` y registra las secciones base (identidad y persona)
  desde sus opciones. `section()` y `context()` guardan en registros y devuelven el inverso, que el
  componente llamador cede como etapa de su efecto (mismo patrón que `tools.register`, D87).
- `prepare()`:
  1. Ensambla las secciones ordenadas (`order`, empate por nombre) y renderiza.
  2. Compara con el fold del historial; si el texto cambió, apoda un mensaje `system` con el parche
     (o con todas las secciones en el primer commit). Idempotente: sin cambio, no escribe.
  3. Renderiza los contextos registrados y, por cada uno que falte o haya cambiado en
     `session.context()`, apoda un mensaje `user` con `source` y su texto (contexto durable
     reemplazable por nombre).
- `snapshot()` expone el estado efectivo para transporte y pruebas.
- El agent loop inyecta `prompt` como opcional y llama `prepare()` **antes** de apendar el input del
  usuario y **antes de cada petición**; así el primer commit queda antes del primer mensaje `user` y
  los refrescos de fecha/entorno aparecen donde toca.
- `openAiCompatibleProvider` colapsa los system messages del request en un único mensaje cabeza
  (contenido + secciones renderizadas en orden) y deja los mensajes normales intactos.

## 8. Plugins de contexto

- `environmentContextComponent(options)` (`{ now?, cwd?, mode?, date? }`): registra un contexto
  `environment` con cwd, modo de ejecución y fecha; `prepare()` lo re-emite cuando cambia (por
  ejemplo, al cruzar la medianoche o al cambiar de sesión). Sobrevive a la compactación porque
  `prepare()` detecta que falta y lo vuelve a apodar.
- `instructionsComponent(options)` (`{ fileSystem, fileNames?, maxBytes?, globalFile? }`): descubre
  AGENTS.md/CLAUDE.md del workspace hacia los ancestros, lee con `LocalFileSystemPort` (UTF-8
  estricto), trunca a `maxBytes` con marcador y registra la sección `project_context`. Sin puerto,
  no aporta sección (falla suave); un archivo ilegible se omite, no rompe la sesión.
- `defaultComposition(options)` devuelve
  `[promptComponent, environmentContextComponent, instructionsComponent, tokenMeterComponent,
  compactionComponent, agentComponent]`;
  los entrypoints de plataforma y los ejemplos la usan.

## 9. Token meter

- `TokenUsage` (`input`, `output`, `total?`, `cachedInput?`, `reasoning?`) viaja en
  `LlmResponse.usage` y se apoda en el mensaje `assistant`; el proveedor lo lee de `usage` en
  `complete` y del chunk final del stream (`stream_options.include_usage`, configurable).
- Helpers puros en `rorqual/src/tokens.ts`: `estimateMessageTokens` (4 chars/token),
  `estimateContextTokens(messages, tools?)` (último uso medido + cola estimada) y `usageTotals`.
- `tokenMeterComponent(options)` publica `tokenMeter`; inyecta `session`, `tools` y `llm`; usa
  `llm.model?.contextWindow` o la opción `contextWindowTokens`; el estimador es inyectable.
- `SessionView.usage` usa los mismos helpers puros sobre el historial y el contexto; la CLI añade
  `/usage`.

## 10. Compactación

- `compactionComponent(options)` publica `compaction` e inyecta `session`, `events`, `llm` y
  `tokenMeter`; opciones `{ enabled?, reserveTokens?, keepRecentTokens?, summarize? }`.
- `compact()`:
  1. Calcula el corte: camina el contexto del modelo hacia atrás acumulando tokens hasta
     `keepRecentTokens`, y avanza hasta una frontera de turno (`user`); nunca corta un `tool`.
  2. Dispara el waterfall `context.before_compact` (cancelar o aportar
     `summary`/`firstKeptEntryId`); sin resultado propio, resume con `llm` y plantilla fija
     (variante _update_ con el resumen previo, que lee de `session.compaction?.()`).
  3. Dispara `context.compacted`; el store valida el corte, escribe el registro y publica
     `session.compacted`.
  4. Devuelve `CompactionOutcome`; un fallo del resumen no escribe registro y el run continúa.
- `maybeCompact()` decide por umbral (`enabled`, ventana y `reserveTokens`) y lo llama el agent loop
  entre turnos; `compact()` es la puerta manual de `/compact` y de `POST /sessions/:id/compact`
  (rechaza 409 si la sesión está ejecutando).
- El contexto del modelo se reconstruye en el store: system prompt replegado + resumen como mensaje
  `user` sintético (derivado del registro, nunca persistido) + mensajes desde el corte.

## 11. Transportes y cliente

- HTTP: `POST /sessions/:id/compact` con `{ instructions? }`; `GET /sessions/:id` añade `usage`,
  `compaction` y `prompt`.
- CLI: `/compact [instrucciones]`, `/usage` y `/prompt`; `/history` etiqueta los mensajes `system` y
  los de contexto (`source`).
- Cliente web: ignora en la conversación los mensajes `system` y los de contexto, muestra el uso y
  marca de compactación, y recarga el detalle al recibir `session.compacted`.
- Replay: el runner admite mensajes `system`/contextos en el fixture y en el guion; los escenarios
  nuevos fijan el reloj y el contenido de instrucciones para que el golden sea determinista.

## 12. Entregas

1. **E4.0 — Plan y decisiones.** Este documento; D127, D128 y D129 declaradas; Q9 y Q10 respondidas.
2. **E4.1 — Núcleo y servicio de prompt.** Contratos de prompt, `Message` ampliado, helpers puros,
   `promptComponent` con registro y `prepare()`, store (role `system`/`sections`/`source` y
   derivación del contexto sin compactación), colapso en el proveedor, llamada del agente, replay y
   pruebas.
3. **E4.2 — Plugins de contexto.** `environmentContextComponent`, `instructionsComponent`,
   `defaultComposition`, ejemplos de plataforma y pruebas de las puertas de registro.
4. **E4.3 — Token meter.** `TokenUsage`, lectura del proveedor, `tokenMeterComponent`,
   `SessionView.usage`, `/usage` y pruebas.
5. **E4.4 — Compactación.** Contrato, registro `compaction`, `Session.entries?()`,
   `Session.context?()`, corte, backend por defecto, hooks, `/compact`, ruta HTTP, evento y fixture
   de replay.
6. **E4.5 — Transportes, cliente y documentación.** Web, CLI, guía de uso, tesis, README, recuentos
   y sección «Etapa 4» del log de desarrollo.

## 13. Pruebas

- **Prompt**: fold/render/diff, orden por `order`, nombres inválidos, duplicados, commit
  idempotente, parches con `null`, retirada de una sección al descargar la fiber, colapso del
  proveedor.
- **Contextos**: entorno con reloj inyectado, refresco al cambiar la fecha, reconciliación tras
  compactar, instrucciones con archivo presente/ausente/ilegible y truncado.
- **Tokens**: lectura de `usage` en `complete` y en stream, persistencia en el mensaje, estimación,
  medición del contexto y totales.
- **Compactación**: corte por tokens y frontera de turno, nunca en `tool`; umbral; `/compact` y ruta
  HTTP; hooks (veto y resultado propio); fallo del resumen sin registro; compactaciones sucesivas;
  `fork` con compactación; replay.
- **Transportes**: vista con `usage`/`compaction`/`prompt`; cliente que ignora system y contextos y
  reacciona a `session.compacted`.
- **Puertas de extensión**: un componente de prueba que publica `prompt` y registra una sección; una
  extensión generada (M14) que inyecta `prompt` y `tokenMeter` sin cambios en el host.

## 14. Riesgos y límites

- **Replay determinista**: el prompt y los contextos dependen del reloj y de las instrucciones; los
  escenarios deben inyectarlos. Es el punto más delicado de la etapa.
- **Commit y reconciliación**: un `prepare()` no idempotente duplicaría mensajes en el `.jsonl`; las
  pruebas lo cubren y el commit compara texto, no intención.
- **Superficie pública**: `defaultComposition`, las tablas de orden y los contratos nuevos quedan
  como API; un cambio posterior exige recomponer.
- **Sin gestor de plugins**: todas las puertas se ejercen por composición; la autoextensión llega
  con M14 y las pruebas de E4.1–E4.4 simulan el componente generado.
- **Umbral heurístico**: 4 chars/token y ventana declarada a mano; configurable y con `/compact`
  siempre disponible.

## 15. Deuda nueva (P12)

Poda de tool results, offload de imágenes, overflow recovery, compactación asíncrona/nativa, watcher
y recarga de instrucciones, resumen de rama, `prompt.assemble` y prompt forzado, catálogo de modelos
y coste, tokenizer real y _scoping_ por agente (M11).

## 16. No objetivos

- Un gestor de plugins en runtime o un loader declarativo de composición (M13/M15).
- Un sistema de comandos como plugins (el `/compact` de DSH pertenece a una mejora posterior).
- Compactación nativa del proveedor, remota o asíncrona.
- Tokenizer real, catálogo de modelos o coste.
