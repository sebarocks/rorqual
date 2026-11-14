# Modo ACP: Rorqual como agente de un editor

| Campo             | Valor                                                                                                                                                                                                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado            | **Plan (propuesta).** No implementado; sin decisiones registradas. Promovido desde «sin ficha todavía» a la ficha M21 ([`mejoras-pendientes.md`](mejoras-pendientes.md#L566)).                                                       |
| Ficha             | M21 de [`mejoras-pendientes.md`](mejoras-pendientes.md#L566).                                                                                                                                             |
| Ámbito            | Un modo `acp` del lanzador y una superficie de transporte del harness; nada de `@stroma/core`.                                                                                                            |
| Contratos nuevos | `AcpServer` (componente), `DiagnosticsPort` (puerto opcional del lanzador) y, si se aprueba, `toolCallId` en `ToolExecutionRequest`/`ApprovalRequest`.                                                   |
| No toca           | `@stroma/core`, el formato de sesión, el pipeline de tools y el catálogo de plugins de `serve`/`web`.                                                                                                     |
| Documentos        | [`lanzador.md`](lanzador.md) (modos y costuras), [`plugin-first.md`](plugin-first.md) (D131), [`niveles-plugin-first.md`](niveles-plugin-first.md) (nivel 3, Anexo A), [`modo-serve.md`](modo-serve.md) (transporte como plugins). |
| Verificación      | `deno task verify` en 0, contrato de modos extendido y un smoke que habla JSON-RPC crudo contra un `acp` real.                                                                                           |

Este documento es un plan: fija el subconjunto del protocolo, el reparto entre harness y lanzador, las
decisiones que hay que tomar y las entregas. **No se ha implementado nada.** Las decisiones se
proponen con la numeración siguiente a D182 y se registran en [`development-log.md`](development-log.md)
solo al cerrar cada entrega; las preguntas propias no consumen numeración `Q` hasta que la ficha se
apruebe.

---

## 1. Propósito

Un editor (Zed y cualquier cliente ACP) arranca un agente como proceso hijo y habla con él JSON-RPC
por `stdin`/`stdout`. Rorqual hoy no puede ser ese hijo: sus transportes son `serve`/`web` (HTTP y
SSE) y `repl` (terminal). El objetivo es que un editor muestre sesiones, streaming, llamadas de
tools, diffs y aprobaciones de Rorqual sin que el usuario abra una terminal.

La comparación de [`mejoras-pendientes.md`](mejoras-pendientes.md#L94) marca ACP como una carencia
frente a DSH y OpenCode, y el lanzador lo anticipó como modo futuro
([`lanzador.md`](lanzador.md#L17), §6). La conclusión de este plan es que **es la integración más
barata que le queda al producto**, porque el 80 % de la superficie ya existe en servicios.

---

## 2. Qué subconjunto del protocolo se implementa

ACP v1 es grande (el esquema del SDK 1.4.0 tiene 265 definiciones), pero la base obligatoria es
pequeña y DSH ya demuestra que un servidor útil cabe en un subconjunto estándar sin extensiones
propias ([`packages/acp/acp/README.md`](../research/deepseek-harness/packages/acp/acp/README.md)).
Se implementa **solo ACP v1 estable**, sin extensiones `unstable` y sin métodos de cliente que
Rorqual no necesita.

| Punto del protocolo                                       | Decisión                       |
| --------------------------------------------------------- | ------------------------------ |
| `session/new`, `session/prompt`, `session/cancel`, `session/update` | Obligatorias de la base. |
| `sessionCapabilities.list`                                | Sí (`sessionStore.groups()`).  |
| `sessionCapabilities.resume`                              | Sí (`sessionStore.open`).      |
| `sessionCapabilities.close`                               | Sí (`ManagedSession.dispose`). |
| `sessionCapabilities.delete` / `fork`                     | Sí (`remove` / `fork`).        |
| `sessionCapabilities.additionalDirectories`              | No: una raíz por proceso (§4.1). |
| `loadSession`                                             | **No en v1**: exige replay de historial; entrega M21.6. |
| `promptCapabilities.embeddedContext`                      | Sí: `resource_link` y recursos embebidos se aplanan a texto. |
| `promptCapabilities.image` / `audio`                      | **No**: el mensaje es `content: string`. |
| `mcpCapabilities`                                         | **No**: MCP se monta en la raíz, no por sesión (§4.2). |
| `session/set_mode`                                        | No: el modo de ejecución es fijo al crear la sesión. |
| `session/set_config_option`                               | No: no hay catálogo de modelos (la ruta del LLM la fija el arranque). |
| `session/fork` de una sesión en ejecución                 | Rechazo `conflict`, como ya hace el store. |

Los métodos de cliente (`fs/read_text_file`, `fs/write_text_file`, `terminal/*`, `elicitation/create`)
**no se llaman**: Rorqual tiene su propio `fs` y su propio `shell`, y delegarlos al editor cambiaría
la política de contención, que es una invariante y no una comodidad del cliente. Un cliente puede
anunciarlos; Rorqual no los usa.

---

## 3. El encaje: cada método contra un servicio que ya existe

| ACP (lado agente)        | Rorqual hoy                                                                                                              |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `initialize`             | Constante: `protocolVersion: 1`, capacidades de §2, `agentInfo` con `VERSION` del arnés.                                  |
| `authenticate`           | Éxito inmediato: `stdio` local, el editor es el dueño del proceso; no hay segundo principal.                              |
| `session/new`            | `sessionStore.create({ workspace })` ([`contracts.ts`](../rorqual/src/contracts.ts#L616)).                                |
| `session/prompt`         | `runManager.start(id, texto)` + `handle.done` ([`runs.ts`](../rorqual/src/runs.ts#L22)).                                  |
| `session/cancel`         | `runManager.cancel(id)`; el run publica `run.cancelled` ([`contracts.ts`](../rorqual/src/contracts.ts#L1157)).            |
| `session/update`         | `events.subscribe` → `run.delta`, `run.message`, `run.completed`, `run.failed` ([`events.ts`](../rorqual/src/events.ts#L74)). |
| `session/request_permission` | `approval.requested` → `ManagedSession.service("approval").resolve(id, decisión)` ([`approval.ts`](../rorqual/src/capabilities/approval.ts#L337)). |
| `session/list`           | `sessionStore.groups()` y `view()`; el `workspace` grabado es el filtro `cwd` ([`sessions.ts`](../rorqual/src/sessions.ts#L812)). |
| `session/resume`         | `sessionStore.open(id)`; el `cwd` se valida contra el `workspace` de la cabecera.                                          |
| `session/close`          | `ManagedSession.dispose()` ([`contracts.ts`](../rorqual/src/contracts.ts#L597)).                                           |
| `session/delete`         | `sessionStore.remove(id)`.                                                                                                 |
| `session/fork`           | `sessionStore.fork(id, entryId)` o `clone(id)`.                                                                            |
| `tool_call`              | `run.message` con `toolCalls: ToolCall[]` → un `tool_call` por llamada ([`contracts.ts`](../rorqual/src/contracts.ts#L35)). |
| `tool_call_update`       | Mensaje `role: "tool"` con `toolCallId` → `tool_call_update` con `status` y `content`/`diff`.                              |
| `usage_update`           | `usage` del mensaje `assistant` y la medición del medidor de tokens.                                                       |
| `available_commands_update` | Servicio `commands` (opcional, M21.6).                                                                                  |

No hay que inventar almacenamiento, ni formato, ni auditoría: ACP es **otra vista** de lo que el
harness ya publica. Esa es la razón de fondo de la viabilidad.

---

## 4. Los desajustes y la decisión de cada uno

### 4.1 Un workspace por proceso (dificultad alta, decisión acotada)

La raíz de `fs` y el `cwd` de `shell` salen de `layout.workspace` cuando se construye la
composición ([`root.ts`](../hosts/deno/src/root.ts#L139)); `SessionCreateOptions.workspace` solo
graba metadata para agrupar. `session/new { cwd }` puede por tanto pedir un directorio que el proceso
no puede honrar.

**Decisión propuesta.** `acp` = un proceso por workspace. En `session/new`, `session/resume` y
`session/load`, un `cwd` que no coincida —resuelto con `realPath` y comparación canónica— se rechaza
con `invalid_params` y un mensaje que dice cuál es el workspace del proceso. `additionalDirectories`
se rechaza igual mientras no exista una composición por sesión.

El backend de `fs` **ya** acepta varios roots y un root adicional es alcanzable por nombre relativo
([`fs-local.ts`](../rorqual/src/capabilities/fs-local.ts#L92), [`paths.ts`](../rorqual/src/capabilities/paths.ts#L1)):
el trabajo de soportar varias raíces no está en la política, está en la costura
`SessionCompositionEntry.build`, que hoy recibe solo opciones
([`composition.ts`](../rorqual/src/composition.ts#L83)). Cambiarla a
`build(options, session)` es una entrega propia, no un detalle de ACP.

### 4.2 `mcpServers` del cliente (dificultad alta, se rechaza en v1)

Un editor pasa sus servidores MCP en `session/new`. En Rorqual MCP se monta en el **árbol raíz** con
un catálogo construido en código antes de que existan sesiones
([`mcp.ts`](../rorqual/src/capabilities/mcp.ts#L1)); no hay montaje por sesión.

**Decisión propuesta.** `mcpCapabilities` en `false` y `invalid_params` si llega un `mcpServers` no
vacío. La alternativa —montar MCP por sesión— es una capacidad, no un transporte, y no debe entrar
por la puerta de ACP. El editor que quiera sus servidores tendrá que esperar a que el despliegue los
declare, como hoy.

### 4.3 Sin eventos de ciclo de vida de tools (dificultad media, degradación aceptada)

El bus no tiene `tool.started`/`tool.finished`: el ciclo se deriva de los roles del transcript
([`sse.ts`](../rorqual/src/sse.ts#L1) lo dice explícitamente). El mensaje `assistant` se apunta antes
de ejecutar las tools ([`agent.ts`](../rorqual/src/agent.ts#L60)), así que el `tool_call` de ACP
llega cuando terminó el paso, no cuando empieza la tool. Además `ToolExecutionRequest` y
`ApprovalRequest` **no llevan el `toolCallId`** ([`contracts.ts`](../rorqual/src/contracts.ts#L1302)),
así que la aprobación no se puede correlacionar con la llamada concreta.

**Decisión propuesta.** En v1 se deriva (las tools se ejecutan en secuencia, y `inputDigest`
desambigua), y M21.6 añade `toolCallId` al seam: es una ampliación opcional del contrato, sin cambio
de comportamiento, que además mejora el cliente web, que hoy hace la misma deducción. Dos eventos
nuevos en el bus (`tool.started`, `tool.finished`) quedan como entrega separada porque tocan el
contrato de eventos y el replay.

### 4.4 Pureza de `stdout` (dificultad baja, rompe todo si falla)

`stdout` debe llevar solo frames. Hoy `ports.output` y `console.log` son el mismo canal y no hay
puerto de diagnóstico; los procesos hijos no contaminan porque se capturan con `stdout: "piped"`
([`platform.ts`](../platforms/deno/src/platform.ts#L119)).

**Decisión propuesta.** Un puerto opcional `diagnostics?: (line: string) => void` en
`LauncherPorts`, que los tres arneses resuelven a `console.error`. `acp` no escribe líneas humanas:
usa `output` para frames y `diagnostics` para avisos. Una prueba compara `stdout` exacto durante un
turno completo con tools y aprobación, y falla si aparece un byte fuera de frame.

### 4.5 Plazos de aprobación (dificultad baja)

El default de la capacidad es cinco minutos ([`approval.ts`](../rorqual/src/capabilities/approval.ts#L83)).
Un editor puede dejar el diálogo abierto. **Decisión propuesta.** `acp` exige un perfil con
`approval.timeoutMs` alto (el perfil lo puede fijar hasta `MAX_TIMEOUT_MS`, 2³¹−1 ms; por encima la
plataforma desborda el temporizador, [`approval.ts`](../rorqual/src/capabilities/approval.ts#L93)), y
una cancelación del run abandona la petición saliente: la respuesta tardía del cliente se descarta.

### 4.6 Menores

- **Permisos y ámbitos.** Las cuatro opciones de ACP tienen equivalente exacto: `allow_once` →
  `{ allowed, scope: "once" }`; `allow_always` → `{ allowed, scope: "workspace" }`; `reject_once` →
  `{ denied, scope: "once" }`; `reject_always` → `{ denied, scope: "workspace" }`. Los dos `always`
  solo se ofrecen si `service.scopes()` incluye `workspace` (requiere almacén de reglas montado;
  [`approval.ts`](../rorqual/src/capabilities/approval.ts#L134)), porque sin él la decisión se
  rechaza en vez de fingir que se recuerda. El almacén ya admite reglas `allow` y `deny` y
  `authorize` consulta las dos, así que no hace falta capacidad nueva. Un `cancelled` del cliente
  resuelve como `cancelled` y no crea regla.
- **`loadSession` y replay.** `session/load` exige reenviar la conversación como updates. Rorqual
  tiene `history(id)` y `entries(id)`, así que es posible, pero hay que decidir qué se hace con la
  compactación (un resumen es un mensaje `system`) y con los `toolCalls` históricos. Fuera de v1.
- **Deltas.** `run.delta` llega por token; conviene coalescer (~16 ms o al cerrar línea) para no
  emitir un frame por token.
- **Tamaño del diff.** El `diff` de ACP lleva `oldText`/`newText` completos y el resultado de
  escritura los trae hasta el límite de `fs` (1 MiB por defecto). Hace falta un tope: por encima, un
  resumen textual, como el recorte de 12 líneas que ya hace [`tool-view.ts`](../rorqual/src/tool-view.ts#L42).
- **`session/update` antes de la respuesta.** El `prompt` no puede responder antes de haber escrito
  los updates de su turno: hace falta una cadena de escritura por sesión y drenarla antes de cerrar.

---

## 5. Diseño

### 5.1 Reparto

Coherente con D179/D182: **el protocolo vive en el harness** (como SSE y MCP) y **el modo vive en el
lanzador**. Nada de esto nombra un host, así que `check:no-host` sigue pasando.

```
rorqual/src/acp/
  protocol.ts     tipos del subconjunto v1, capacidades, códigos de error     (~200)
  connection.ts   peer JSON-RPC bidireccional: dispatch, ids salientes,
                  $/cancel_request, cierre ordenado                          (~250)
  content.ts      prompt[] → texto; Message → session/update; diffs          (~250)
  session.ts      registro por sesión: cadena de updates, slot de prompt,
                  puente de aprobación, close                                (~400)
  server.ts       componente `acp.server`: initialize y session/*            (~350)
launcher/src/modes/acp.ts   Composition con los puertos `stdin` y `output`   (~100)
```

Reutiliza lo que ya está probado: `LineFramer`, `readJsonRpcMessage` y `encodeJsonRpcMessage`
([`mcp-jsonrpc.ts`](../rorqual/src/mcp-jsonrpc.ts#L78)), el `StdinPort` por líneas
([`cli.ts`](../rorqual/src/cli.ts#L24), [`platform.ts`](../platforms/deno/src/platform.ts#L183)) y
`OutputPort` por líneas ([`presenter.ts`](../rorqual/src/presenter.ts#L33)). No hace falta ningún
puerto nuevo para el canal.

### 5.2 El flujo de un turno

1. `session/prompt` valida el contenido, crea o reutiliza el registro de la sesión y llama
   `runManager.start(id, texto)`. Un segundo prompt sobre la misma sesión se rechaza: el run manager
   lanza `conflict` al adquirir el lease ([`sessions.ts`](../rorqual/src/sessions.ts#L957)).
2. `events.subscribe` —síncrono y sin descartes, a diferencia del stream acotado— alimenta la cola de
   la sesión: `run.delta` → `agent_message_chunk`; `run.message` → `tool_call`/`tool_call_update` y
   mensaje final; `run.completed` → drena y responde `{ stopReason: "end_turn" }`.
3. `approval.requested` → `session/request_permission` con el `toolCall` reconstruido de `kind`,
   `tool`, `summary` y `details`; la respuesta del cliente resuelve la aprobación y
   `approval.resolved` cierra el `tool_call_update`.
4. `run.cancelled` → `{ stopReason: "cancelled" }` (obligatorio en ACP, aunque la cancelación venga de
   `session/cancel` o de `$/cancel_request`). `run.failed` → error JSON-RPC correlacionado con el
   prompt.
5. `session/close` → cancelar, drenar, `dispose()`; el `.jsonl` queda disponible para `list` y
   `resume`. `EOF` en `stdin` termina el proceso como un cierre limpio.

### 5.3 Arranque

`rorqual --profile dev acp`. El perfil `capabilities` es el que monta `approval`, `fs` y, si el
despliegue los declara, `shell` y `web`; el perfil `default` no tiene nada que aprobar. El modo en sí
no abre red ni procesos: necesita lectura y escritura sobre el home y el workspace, y hereda
`--allow-run`/`--allow-net` solo si el perfil declara `shell` o `web`, como cualquier otro modo.

### 5.4 Invariantes del modo

1. **`stdout` es solo protocolo.** Todo aviso va por `diagnostics`.
2. **Una sesión, un workspace.** `cwd` distinto se rechaza; no se finge.
3. **Nada de estado fuera del store.** El modo no guarda historial ni aprobaciones; los lee de los
   servicios del árbol.
4. **El modo no monta el árbol raíz** ni conoce el host: recibe dos puertos y devuelve componentes
   ([`compose.ts`](../launcher/src/compose.ts#L222)).
5. **Quiescencia antes de responder.** Un `prompt` no cierra antes de haber escrito sus updates.
6. **El cliente es el único principal.** No hay token, ni CORS, ni fence: el proceso es del editor.

---

## 6. Protocolo propio, no el SDK

El SDK oficial (`@agentclientprotocol/sdk`, Apache-2.0, ESM, sin `node:*` en el núcleo) es viable,
pero arrastra validadores generados y rompe la regla del repo de cero dependencias de runtime
([`README.md`](../README.md#L36)). El subconjunto de §2 no requiere el esquema completo.

**Decisión propuesta.** Tipos propios en `protocol.ts` (congelados contra el esquema v1) y un smoke
que hable JSON-RPC crudo, como ya hace el stub MCP ([`mcp-server-stub.ts`](../examples/mcp-server-stub.ts#L1)).
Si se quiere verificar contra el SDK, que sea dependencia de un smoke opcional, nunca del harness.

---

## 7. Entregas

El modo son cien líneas; el trabajo es la superficie. Cada entrega cierra con `deno task verify` en 0.

| Entrega | Contenido                                                                                                  | Coste    |
| ------- | ---------------------------------------------------------------------------------------------------------- | -------- |
| M21.0   | Este plan, ficha y decisiones propuestas.                                                                  | 0,5 día  |
| M21.1   | `connection.ts`, `protocol.ts`, `initialize`, `session/new`, `prompt` (texto), `cancel`, updates de mensajes y el modo `acp` con `--show`. | 2–3 días |
| M21.2   | `list`, `resume`, `close`, `delete`, `fork`, `$/cancel_request`.                                            | 1–2 días |
| M21.3   | Permisos: `request_permission`, las cuatro opciones (los `always` condicionados a `scopes()`), cancelación y plazos. | 1 día    |
| M21.4   | Tools y diffs: `tool_call`/`tool_call_update`, `kind`/`title` por tool y `diff` desde el `before`/`after` que ya devuelve `fs` (el mismo dato que consume [`tool-view.ts`](../rorqual/src/tool-view.ts#L1)). | 1–2 días |
| M21.5   | Endurecimiento: `diagnostics`, pureza de `stdout`, coalescer de deltas, límites de línea, smoke real.       | 1–2 días |
| M21.6   | Opcional: `loadSession` con replay, `available_commands_update`, `toolCallId` en el seam.                   | 3–5 días |

**Hito usable.** M21.1 + M21.3 (3–4 días) ya permite conversar con tools y aprobar dentro de un
editor. Lo demás es fidelidad.

---

## 8. Pruebas

1. **Unitarias del harness** con puertos falsos: `stdin` como lista de líneas y un colector de
   `stdout`; el LLM simulado de [`examples/agent.ts`](../examples/agent.ts) hace el resto
   determinista. Cubren negociación de versión, prompt, cancelación, orden de updates y errores.
2. **Contrato de modos.** [`tools/platform-contract/modes.ts`](../tools/platform-contract/modes.ts#L53)
   afirma hoy que hay cinco modos; gana `acp` y una prueba de fallo cerrado sin `stdin`.
3. **Sesiones y permisos:** dos sesiones concurrentes en una conexión, prompt sobre sesión ocupada,
   aprobación `once` y `workspace`, cierre con prompt en vuelo.
4. **Pureza de `stdout`:** un turno con tool y aprobación produce solo líneas JSON-RPC válidas.
5. **Smoke** (`examples/acp-smoke.ts`): arranca el bin, hace `initialize`/`new`/`prompt` con un LLM
   simulado o uno real por entorno, y comprueba la secuencia de updates.

Sin dependencias nuevas, salvo el cliente crudo del smoke, que se escribe en el mismo archivo.

---

## 9. Riesgos

| Riesgo                                                     | Mitigación                                                              |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| Algo escribe en `stdout` y rompe el protocolo              | Puerto `diagnostics` y prueba de pureza byte a byte.                    |
| El editor espera `cwd` libre y Rorqual lo rechaza          | Mensaje explícito y documentado; un proceso por workspace.              |
| `tool_call` tardío y sin `in_progress`                     | Degradación aceptada en v1; `toolCallId` y eventos en M21.6.            |
| Deriva del protocolo al implementarlo a mano               | Subconjunto congelado en `protocol.ts` y smoke contra el esquema.       |
| Fatiga de aprobación en el editor                          | `summary` y `details` ya existen; no volcar el input completo.          |
| Se cuela `mount: "profile"` en un modo sin superficie      | `acp` no monta `profileExtensionHostComponent`: no tiene carrier.       |

---

## 10. No objetivos

- Servir HTTP desde `acp`: no hay segundo principal ni API remota; para eso están `serve`/`web`.
- Delegar `fs` o `terminal` al cliente: la contención es una invariante, no una preferencia.
- MCP por sesión, `cwd` por sesión y catálogo de modelos: son capacidades, no transporte.
- Sustituir el cliente web: ACP es un cliente de terceros, no un reemplazo.
- Un protocolo propio sobre `stdout`: se habla ACP v1.

---

## 11. Preguntas abiertas

Sin numeración `Q` hasta que la ficha se apruebe; se registran como decisiones al cerrar M21.1–M21.3.

1. **Alcance de v1.** ¿Texto + permisos + `list`/`resume`/`close`, o también `fork` y `delete`?
   Recomendación: lo primero.
2. **`cwd`.** ¿Rechazo (recomendado) o composición por sesión desde el principio? La segunda arrastra
   `SessionCompositionEntry.build` y con ella M13.3.
3. **Dónde vive el código.** ¿Plugin del harness (recomendado, coherente con D179/D182) o paquete
   aparte?
4. **SDK o propio.** ¿Protocolo propio con smoke crudo (recomendado) o dependencia del SDK?
5. **Forma de plugin.** ¿Se escribe el modo con la forma de un plugin de nivel 3 desde el principio
   (Anexo A.5) o se acepta reescribirlo si el nivel 3 se decide?
6. **`loadSession`.** ¿Replay de historial con compactación y tools históricas, o solo `resume`?
   Recomendación: solo `resume` en v1.

---

## Anexo A. Qué cambia si se empezara desde el nivel 3

Este anexo es **hipotético**: el nivel 3 es una dirección no comprometida (D163, P19) y
[`niveles-plugin-first.md`](niveles-plugin-first.md#L273) recomienda no comprometerlo. La pregunta que
responde es: si el modo ACP se diseñara suponiendo que el nivel 3 existe, ¿qué sería distinto y qué
costaría?

### A.1 Qué significa «empezar desde el nivel 3» para ACP

En el nivel 3 el perfil deja de ser una **selección** y pasa a ser una **composición**: una lista de
plugins con dependencias que el loader resuelve ([`niveles-plugin-first.md`](niveles-plugin-first.md#L113)).
Para ACP eso significa que no hay un archivo `launcher/src/modes/acp.ts` registrado en código: hay un
plugin `acp` que **aporta** un modo y un transporte, declara lo que consume y se instala en un perfil
como cualquier otro artefacto.

| Eje                       | Con este plan (nivel 2)                                           | Con nivel 3                                                                       |
| ------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| **Unidad de composición** | Código: `defaultModes()` ([`modes.ts`](../launcher/src/modes/modes.ts#L1)). | Lista de plugins con dependencias; el loader resuelve.                   |
| **El modo ACP es…**       | Una entrada de `ModeRegistry`.                                    | Un plugin con contrato propio: puertos, `start`, `stop`, transporte.               |
| **Quién compone**         | El lanzador, desde el código y el perfil.                        | El loader, desde el perfil.                                                       |
| **El perfil…**            | Elige la composición de sesión y el modo.                         | Define el grafo: `acp` + `fs` + `approval` + tools.                                |
| **Arranque**              | `rorqual --profile dev acp`.                                      | `rorqual acp` resolviendo un perfil sembrado, o `--profile <grafo>`.               |
| **Aprobación**            | Tarjeta `(perfil, id@hash)` por artefacto.                        | Tarjeta con grafo de dependencias y su diff.                                       |
| **Lo que se instala**     | Artefactos que aportan servicios y tools a la sesión.             | También modos y transportes: el agente podría instalar el que expone las sesiones. |
| **Hot reload**            | Recarga diferida de la sesión al cerrar el run (D172).            | Recomposición del grafo sin reiniciar: hay que decidir qué pasa con la conexión.   |
| **Configuración**         | Flags del modo y opciones de capacidad del perfil.                | `config` del plugin en el perfil; de ahí podrían salir `session/set_config_option`. |
| **Auditabilidad**         | Se lee el modo y el índice.                                       | Hay que componer el grafo.                                                        |
| **Distribución**          | Modo incluido en el bin del arnés.                                | El modo es un artefacto publicado y versionado.                                   |
| **Estado**                | Plan (este documento).                                            | No comprometido (P19).                                                            |

El bin del arnés y el loader siguen siendo **núcleo** en los dos niveles: el nivel 3 mueve los modos,
el transporte y el cliente al grafo, no el arranque. Sin esa distinción, «todo es plugin» se lee como
un sistema que se levanta a sí mismo; en el modelo del nivel 3 el resolvedor es precisamente quien
compone el grafo ([`niveles-plugin-first.md`](niveles-plugin-first.md#L113)).

### A.2 Las cinco consecuencias que ACP introduce

**1. Puertos declarados y exclusividad de `stdout`.** Hoy los puertos los pasa el arnés al `mount` en
código; el modo ACP no puede pedirlos con un tipo. En nivel 3 el plugin tiene que **declarar** los
puertos que consume (`stdin`, `stdout`, `serve`, `assets`, `terminal`) y el loader tiene que
resolverlos contra el host. Y hay que decidir la exclusividad: dos plugins que reclamen `stdout`
—`repl` y `acp`— no pueden coexistir, y esa comprobación tiene que ser una invariante del loader, no
una convención del código. **ACP es el caso que fuerza esta pieza**, porque es el único modo donde un
byte suelto en `stdout` destruye el producto. Es un cambio a mejor: convierte una disciplina en
contrato.

**2. Una clase nueva de operación: `transport.expose`.** `instalar_extension` hoy puede aportar
servicios y tools a la sesión; un plugin que aporta un transporte puede **exponer el proceso**. Debe
ser una clase de operación propia, con su fila en la tabla de política, y no aprobable desde el
perfil en la dirección de D167 (un perfil no se sube el privilegio a sí mismo). La tarjeta tiene que
mostrar los `consumes` del plugin —`sessionStore`, `runManager`, `events`, `approval`— porque quien
puede leer todas las sesiones y resolver todas las aprobaciones puede también **concederse**
permisos sin pasar por el editor.

**3. Recomposición sin cortar la conexión.** El editor mantiene el `stdio` abierto mientras el proceso
viva; Rorqual no decide cuándo termina la conexión, la decide el cliente. Instalar un plugin en el
perfil de un proceso ACP en marcha obliga a recomponer el grafo **sin cerrar el transporte**. Eso
exige que la conexión JSON-RPC viva en el núcleo del modo —fuera del grafo recomponible— y que lo
sustituible sean los plugins de sesión y de perfil. Es literalmente el criterio 3 de
[`niveles-plugin-first.md`](niveles-plugin-first.md#L263) aplicado al caso más duro: sesiones vivas,
cliente externo y un proceso que no puede reiniciarse sin cerrar el editor.

**4. La matriz de pruebas de modos se parte.** El contrato actual monta **todos** los modos con
puertos falsos ([`modes.ts`](../tools/platform-contract/modes.ts#L70)). Con modos en el perfil, esa
prueba deja de tener sentido tal cual: nace un contrato de **grafo** (dependencias resolubles, ciclos,
exclusividad de puertos, hash por nodo) y el de modos queda para los modos compilados. Es coste de
tests y documentación que hay que sumar al del transporte.

**5. La distribución pasa a ser precondición.** Un modo publicado tiene que resolverse, versionarse y
verificarse; M16.5 (publicación) está fuera de alcance por D173 y el `format: "package"` está
reservado y rechazado. Empezar desde el nivel 3 convierte esa deuda ajena en **bloqueante del
producto**: sin resolvedor y sin paquete multi-archivo no hay modo instalable.

### A.3 Qué se gana y qué se pierde

|                              | Nivel 2 (este plan)                       | Nivel 3 (hipotético)                                                |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------- |
| **Primer frame ACP**         | 3–4 días (M21.1 + M21.3).                 | Después de P19: paquete, resolvedor, grafo, recomposición. Semanas. |
| **Auditabilidad**            | Alta: un archivo y un perfil.             | Media: hay que componer el grafo y mirar hashes.                    |
| **Trust del transporte**     | Un modo más del bin, revisado en el repo. | Un artefacto que puede exponer el proceso; hay que aprobarlo.        |
| **Configuración del modo**   | Flags.                                    | `config` del plugin: `set_config_option` sale gratis.                |
| **Añadir otro transporte**   | Un modo nuevo de ~100 líneas.             | Instalar un plugin; misma ceremonia que un modo.                    |
| **Ecosistema**               | Ninguno.                                  | Editores que instalan su agente sin tocar el bin.                   |
| **El modo es «el producto»** | Sí: el bin de cada host lo incluye.       | No: el bin es un loader y el producto es un grafo.                  |

La lectura es incómoda para el nivel 3 en este caso concreto: **ACP se beneficia poco de ser
instalable** —su público es el editor, que arranca un comando concreto— y aporta a cambio el
problema de trust más serio del modelo. Es la asimetría que no aparece con una tool.

### A.4 Qué habría que construir antes

Por orden de dependencia, y ninguno es de ACP:

1. `format: "package"` y bundle multi-archivo ([`niveles-plugin-first.md`](niveles-plugin-first.md#L192)).
2. Resolvedor de grafo en runtime con detección de ciclos y conflictos de versión.
3. Contrato de **puerto declarado** y exclusividad.
4. Grafo en la tarjeta de aprobación, con `transport.expose` como clase propia.
5. Recomposición con transporte vivo (o la decisión explícita de reiniciar el proceso del editor).
6. Contrato de grafo en `tools/platform-contract/` y la poda documental correspondiente.

Es el coste de P19 más el de §A.2, y todo eso antes de la primera línea de ACP. La parte ACP no
cambia: el mapeo de §3, el subconjunto de §2 y las invariantes de §5.4 son los mismos.

### A.5 La opción intermedia: escribir ACP «con forma de nivel 3» hoy

Si el nivel 3 no se compromete pero se quiere no rehacerlo, el modo se puede escribir con la forma del
contrato futuro sin pagar el loader:

- `acpComposition` declara **explícitamente** los puertos que consume (`stdin`, `output`,
  `diagnostics`) y falla cerrado si falta alguno, como ya hacen los modos
  ([`contracts.ts`](../launcher/src/contracts.ts#L35)).
- El componente `acp.server` no conoce el host, no escribe en `stdout` por su cuenta y declara en su
  JSDoc la exclusividad del canal.
- La conexión se guarda en el propio componente y **no** en el árbol de sesiones, para que una
  recomposición futura no la arrastre.
- La configuración se lee al montar y no se consulta por globals.
- El modo no monta nada de perfil: así ninguna extensión puede depender de él ni al revés.

Coste: unas pocas decisiones de forma, ninguna línea extra. Beneficio: si el nivel 3 se decide, la
conversión es de empaquetado —un manifiesto con `provides: ["mode"]`, `consumes` y `effects`— y no de
diseño.

### A.6 Criterios de parada

El anexo no hay que reabrirlo salvo que se cumpla alguno de estos hechos, que son la evidencia del
criterio 4 de [`niveles-plugin-first.md`](niveles-plugin-first.md#L263):

- un editor pide **configurar** el agente en su propio almacén (no en un perfil del home);
- se quiere **cambiar el transporte con la sesión viva** (pasar de `repl` a `acp` sin perder la
  conversación);
- aparece un tercero que publica un transporte para Rorqual y hay que ejecutarlo sin recompilar el
  bin;
- el número de modos crece más rápido que el bin puede publicarse (el indicio real de que la matriz
  de pruebas se congeló).

Ninguno de los cuatro es ACP. Mientras no se den, empezar desde el nivel 3 no es una ventaja: es
posponer ACP para pagar una infraestructura cuyo primer cliente sería el que menos la necesita.
