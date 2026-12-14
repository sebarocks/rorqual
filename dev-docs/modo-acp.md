# Modo ACP: Rorqual como agente de un editor

| Campo            | Valor                                                                                                                                                                                                                                                                                                              |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado           | **Cerrada.** M21.0–M21.6 hechos (D184–D192): `acp.server`, el modo, los permisos, **tools y diffs** (M21.4, validado contra un editor real), endurecimiento (M21.5) y `session/load` (M21.6). `available_commands_update` queda descartado. Ficha M21 en [`mejoras-pendientes.md`](archive/mejoras-pendientes.md). |
| Ficha            | M21 de [`mejoras-pendientes.md`](archive/mejoras-pendientes.md#L566).                                                                                                                                                                                                                                              |
| Ámbito           | Un modo `acp` del lanzador y una superficie de transporte del harness; nada de `@rorqual/stroma`.                                                                                                                                                                                                                  |
| Contratos nuevos | `AcpServer` (componente), `diagnostics` (puerto opcional del lanzador) y, si se aprueba, `toolCallId` en `ToolExecutionRequest`/`ApprovalRequest`.                                                                                                                                                                 |
| No toca          | `@rorqual/stroma`, el formato de sesión, el pipeline de tools y el catálogo de plugins de `serve` y los modos web.                                                                                                                                                                                                 |
| Documentos       | [`lanzador.md`](archive/lanzador.md) (modos y costuras), [`plugin-first.md`](plugin-first.md) (D131), [`niveles-plugin-first.md`](niveles-plugin-first.md) (nivel 3, Anexo A), [`modo-serve.md`](modo-serve.md) (transporte como plugins).                                                                         |
| Verificación     | `deno task verify` en 0, contrato de modos extendido y un smoke que habla JSON-RPC crudo contra un `acp` real.                                                                                                                                                                                                     |

Este documento es la ficha de M21: fija el subconjunto del protocolo, el reparto entre harness y
lanzador, las decisiones tomadas y las entregas. Las seis preguntas de §11 están respondidas desde
M21.0 y registradas en [`development-log.md`](development-log.md) como **D184–D186**; las preguntas
propias no consumen numeración `Q`.

---

## 1. Propósito

Un editor (Zed y cualquier cliente ACP) arranca un agente como proceso hijo y habla con él JSON-RPC
por `stdin`/`stdout`. Rorqual hoy no puede ser ese hijo: sus transportes son `serve` y los modos web
(`web-basic`/`web-a2ui`, HTTP y SSE) y `repl` (terminal). El objetivo es que un editor muestre
sesiones, streaming, llamadas de tools, diffs y aprobaciones de Rorqual sin que el usuario abra una
terminal.

La comparación de [`mejoras-pendientes.md`](archive/mejoras-pendientes.md#L94) marca ACP como una
carencia frente a DSH y OpenCode, y el lanzador lo anticipó como modo futuro
([`lanzador.md`](archive/lanzador.md#L17), §6). La conclusión de este plan es que **es la
integración más barata que le queda al producto**, porque el 80 % de la superficie ya existe en
servicios.

---

## 2. Qué subconjunto del protocolo se implementa

ACP v1 es grande (el esquema del SDK 1.4.0 tiene 265 definiciones), pero la base obligatoria es
pequeña y DSH ya demuestra que un servidor útil cabe en un subconjunto estándar sin extensiones
propias. Se implementa **solo ACP v1 estable**, sin extensiones `unstable` y sin métodos de cliente
que Rorqual no necesita.

| Punto del protocolo                                                 | Decisión                                                                                                                           |
| ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `session/new`, `session/prompt`, `session/cancel`, `session/update` | Obligatorias de la base.                                                                                                           |
| `sessionCapabilities.list`                                          | Sí (`sessionStore.groups()`).                                                                                                      |
| `sessionCapabilities.resume`                                        | Sí (`sessionStore.open`).                                                                                                          |
| `sessionCapabilities.close`                                         | Sí (`ManagedSession.dispose`); idempotente, como pide el protocolo.                                                                |
| `sessionCapabilities.delete`                                        | Sí (`sessionStore.remove`).                                                                                                        |
| `sessionCapabilities.fork`                                          | **No existe en ACP v1**: el protocolo no tiene `session/fork`. `fork` y `clone` del store siguen siendo de `repl` y los modos web. |
| `sessionCapabilities.additionalDirectories`                         | No: una raíz por proceso (§4.1).                                                                                                   |
| `sessionCapabilities.systemPrompt`                                  | No: un `systemPrompt` no nulo se rechaza con `invalid_params`.                                                                     |
| `loadSession`                                                       | Sí: `session/load` monta la sesión y **reenvía** el historial como actualizaciones antes de responder (M21.6, D191).               |
| `promptCapabilities.embeddedContext`                                | Sí: `resource_link` y recursos embebidos se aplanan a texto.                                                                       |
| `promptCapabilities.image` / `audio`                                | **No**: el mensaje es `content: string`.                                                                                           |
| `mcpCapabilities`                                                   | **No**: MCP se monta en la raíz, no por sesión; los `mcpServers` del cliente se ignoran con aviso (§4.2, D187).                    |
| `session/set_mode`                                                  | No: el modo de ejecución es fijo al crear la sesión.                                                                               |
| `session/set_config_option`                                         | No: no hay catálogo de modelos (la ruta del LLM la fija el arranque).                                                              |

Las claves de `agentCapabilities` viajan como objetos
—`{ close: {}, list: {}, resume: {}, delete: {} }` y
`promptCapabilities: { image: false, audio: false, embeddedContext: true }`—, nunca como `true` ni
como `false` en el caso de `sessionCapabilities`: la ausencia de la clave es «no soportado». Un
método de un modo no anunciado —`session/fork`, `session/load`, `session/set_mode`— se rechaza con
`-32601`, que es lo que el cliente espera de una capacidad ausente.

Los métodos de cliente (`fs/read_text_file`, `fs/write_text_file`, `terminal/*`,
`elicitation/create`) **no se llaman**: Rorqual tiene su propio `fs` y su propio `shell`, y
delegarlos al editor cambiaría la política de contención, que es una invariante y no una comodidad
del cliente. Un cliente puede anunciarlos; Rorqual no los usa.

---

## 3. El encaje: cada método contra un servicio que ya existe

| ACP (lado agente)            | Rorqual hoy                                                                                                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initialize`                 | Constante: `protocolVersion: 1`, capacidades de §2, `agentInfo` con `VERSION` del arnés.                                                                                              |
| `authenticate`               | Éxito inmediato: `stdio` local, el editor es el dueño del proceso; no hay segundo principal.                                                                                          |
| `session/new`                | `sessionStore.create({ workspace })` ([`contracts.ts`](../rorqual/src/contracts.ts#L616)).                                                                                            |
| `session/prompt`             | `runManager.start(id, texto)` + `handle.done` ([`runs.ts`](../rorqual/src/runs.ts#L22)).                                                                                              |
| `session/cancel`             | `runManager.cancel(id)`; el run publica `run.cancelled` ([`contracts.ts`](../rorqual/src/contracts.ts#L1157)).                                                                        |
| `session/update`             | `events.subscribe` → `run.delta`, `run.message`, `run.completed`, `run.failed` ([`events.ts`](../rorqual/src/events.ts#L74)).                                                         |
| `session/request_permission` | `approval.requested` → `ManagedSession.service("approval").resolve(id, decisión)` ([`approval.ts`](../rorqual/src/capabilities/approval.ts#L337)).                                    |
| `session/list`               | `sessionStore.groups()` y `view()`; el `workspace` grabado es el filtro `cwd` ([`sessions.ts`](../rorqual/src/sessions.ts#L812)).                                                     |
| `session/resume`             | `sessionStore.open(id)`; el `cwd` se valida contra el `workspace` de la cabecera.                                                                                                     |
| `session/close`              | `ManagedSession.dispose()` ([`contracts.ts`](../rorqual/src/contracts.ts#L597)); sobre una sesión desconocida o ya cerrada responde `{}`, no error.                                   |
| `session/delete`             | `sessionStore.remove(id)`.                                                                                                                                                            |
| `tool_call`                  | `run.message` con `toolCalls: ToolCall[]` → un `tool_call` por llamada, con `status: "in_progress"` y antes de que la tool corra ([`contracts.ts`](../rorqual/src/contracts.ts#L35)). |
| `tool_call_update`           | Mensaje `role: "tool"` con `toolCallId` → `tool_call_update` con `status` y `content`/`diff`.                                                                                         |
| `usage_update`               | Medición del medidor de tokens; se emite solo si el modelo declara su ventana en el catálogo descubierto (o la completa models.dev), porque sin denominador no hay porcentaje.        |
| `available_commands_update`  | Servicio `commands` (opcional, M21.6).                                                                                                                                                |

No hay que inventar almacenamiento, ni formato, ni auditoría: ACP es **otra vista** de lo que el
harness ya publica. Esa es la razón de fondo de la viabilidad.

---

## 4. Los desajustes y la decisión de cada uno

### 4.1 Un workspace por proceso (dificultad alta, decisión acotada)

La raíz de `fs` y el `cwd` de `shell` salen de `layout.workspace` cuando se construye la composición
([`root.ts`](../hosts/deno/src/root.ts#L139)); `SessionCreateOptions.workspace` solo graba metadata
para agrupar. `session/new { cwd }` puede por tanto pedir un directorio que el proceso no puede
honrar.

**Decisión (D184).** `acp` = un proceso por workspace. En `session/new`, `session/resume` y
`session/load`, un `cwd` que no coincida —resuelto con `realPath` y comparación canónica— se rechaza
con `invalid_params` y un mensaje que dice cuál es el workspace del proceso. `additionalDirectories`
se rechaza igual mientras no exista una composición por sesión.

El backend de `fs` **ya** acepta varios roots y un root adicional es alcanzable por nombre relativo
([`fs-local.ts`](../rorqual/src/capabilities/fs-local.ts#L92),
[`paths.ts`](../rorqual/src/capabilities/paths.ts#L1)): el trabajo de soportar varias raíces no está
en la política, está en la costura `SessionCompositionEntry.build`, que hoy recibe solo opciones
([`composition.ts`](../rorqual/src/composition.ts#L83)). Cambiarla a `build(options, session)` es
una entrega propia, no un detalle de ACP.

### 4.2 `mcpServers` del cliente (dificultad alta: se ignoran con aviso)

Un editor pasa sus servidores MCP en `session/new`. En Rorqual MCP se monta en el **árbol raíz** con
un catálogo construido en código antes de que existan sesiones
([`mcp.ts`](../rorqual/src/capabilities/mcp.ts#L1)); no hay montaje por sesión. La conexión se abre
una vez por proceso y lo que sí es por sesión son las tools
([`mcp.ts`](../rorqual/src/capabilities/mcp.ts#L14)), que reciben un cliente ya construido.

**Decisión (D187).** `mcpCapabilities` en `false` y los `mcpServers` del cliente **se ignoran con un
aviso por `diagnostics`**, no con `-32602` — salvo que el despliegue arranque con `--client-mcp`,
que los monta por sesión como describe [`mcp-por-sesion.md`](archive/mcp-por-sesion.md) (M23,
D188–D190). El motivo es de interoperabilidad, no de comodidad: un editor reenvía **siempre** sus
servidores configurados —Zed lo hace sin mirar la capacidad—, así que rechazarlos deja el alta de
sesión rota en cualquier instalación con un servidor MCP declarado, con un error que el usuario no
puede arreglar desde Rorqual. Ignorar el campo mantiene la invariante que importa —este proceso no
ejecuta el servidor MCP del editor— y la hace visible, que es lo que D184 buscaba con el rechazo.

**Montarlos de verdad es una capacidad, no un transporte**: está en M23, fuera de este plan, y
`--client-mcp` es la puerta. Lo que exigió:

1. **Llevar los servidores a la sesión**: un campo en `SessionCreateOptions` que viaje a
   `SessionConfig`, sin persistirse nunca —`env` y `headers` son credenciales—.
2. **Montar el cliente por sesión**: hoy el catálogo es del proceso; hace falta un cliente con ciclo
   de vida de sesión o un multiplexor que abra y cierre conexiones por sesión.
3. **Aprobarlo**: un servidor MCP del cliente es una operación nueva (`mcp.mount`, irreversible, con
   el comando completo en la tarjeta), como `extension.install`; sin eso el editor se auto-concede
   procesos.
4. **Decidir alcance**: `stdio` obligatorio, `http` tras `mcpCapabilities.http`, y qué pasa si el
   servidor no arranca (DSH retira la sesión no publicada).

Las piezas 1 y 2 son la misma costura que bloquea el `cwd` por sesión y M13.3; la 3 es trabajo de
aprobación. Hasta entonces, el despliegue sigue siendo quien declara MCP.

### 4.3 Ciclo de vida de tools (dificultad baja: el orden ya sirve)

El bus no tiene `tool.started`/`tool.finished`: el ciclo se deriva de los roles del transcript
([`sse.ts`](../rorqual/src/sse.ts#L1) lo dice explícitamente). Lo que importa para ACP es **cuándo**
llega cada rol, y el orden del loop ya es el bueno: `agent.ts` apunta el mensaje `assistant` —con
sus `toolCalls`— **antes** de ejecutar las tools ([`agent.ts`](../rorqual/src/agent.ts#L68) frente a
[`agent.ts`](../rorqual/src/agent.ts#L71)), y `session.append` avisa a sus oyentes de forma síncrona
([`sessions.ts`](../rorqual/src/sessions.ts#L1219)), así que `run.message` sale antes de que la tool
empiece. `tool_call` se emite por tanto al empezar la tool, con `status: "in_progress"`, y
`tool_call_update` al cerrarla, con `completed` o `failed`. Un `status: "pending"` —el que ACP prevé
mientras el input aún se streamea— no es alcanzable, porque `Llm.stream` ensambla los tool calls al
cerrar y no hay deltas parciales: se pasa directo a `in_progress`, que el protocolo admite.

Queda una carencia real, y es pequeña: `ToolExecutionRequest` y `ApprovalRequest` **no llevan el
`toolCallId`** ([`contracts.ts`](../rorqual/src/contracts.ts#L1302)), así que la solicitud de
permiso se correlaciona por posición y `inputDigest`, no por id. Basta en v1 porque las tools se
ejecutan en secuencia y el mensaje `assistant` fija el orden, pero depende de ese invariante.

**Decisión (D184).** En v1 se deriva, con una llamada en vuelo por sesión como invariante declarada.
M21.6 puede añadir `toolCallId` al seam —ampliación opcional del contrato, sin cambio de
comportamiento, que además mejora el cliente web, que hoy hace la misma deducción—. Dos eventos
nuevos en el bus (`tool.started`, `tool.finished`) quedan como entrega separada porque tocan el
contrato de eventos y el replay.

### 4.4 Pureza de `stdout` (dificultad baja, rompe todo si falla)

`stdout` debe llevar solo frames. Hoy `ports.output` y `console.log` son el mismo canal y no hay
puerto de diagnóstico; los procesos hijos no contaminan porque se capturan con `stdout: "piped"`
([`platform.ts`](../platforms/deno/src/platform.ts#L119)).

El riesgo no está solo en el modo: **el lanzador también escribe texto humano en `output`** —la
ayuda, `--show` y, sobre todo, todos los errores de arranque y de driver
([`launch.ts`](../launcher/src/launch.ts#L52), [`launch.ts`](../launcher/src/launch.ts#L122)). Con
un `diagnostics` que solo use el modo, un fallo de composición o un `--profile` ilegible se
imprimiría en medio del protocolo antes de que exista una conexión.

**Decisión (D185).** Un puerto opcional `diagnostics?: (line: string) => void` en `LauncherPorts`,
que los tres arneses resuelven a `console.error`, y **es el canal de todo el lanzador**: `launch.ts`
lo prefiere y cae en `output` cuando no está, así que `repl`, `serve` y los modos web no cambian ni
una línea. El modo `acp` aporta `diagnostics` y deja `output` para frames. `--help` y `--show`
siguen por `output` en todos los modos: un editor no los pasa, y esconderlos rompería la CLI. Una
prueba compara `stdout` exacto durante un turno completo con tools y aprobación, y falla si aparece
una línea que no sea JSON-RPC válido.

### 4.5 Plazos de aprobación (dificultad baja)

El default de la capacidad es cinco minutos
([`approval.ts`](../rorqual/src/capabilities/approval.ts#L83)). Un editor puede dejar el diálogo
abierto, y no se le puede pedir al usuario que escriba un perfil para que su agente no se rinda a
los cinco minutos.

**Decisión (D185).** El puente sube el plazo él mismo al montar la sesión, con
`ApprovalService.update({ timeoutMs })` ([`contracts.ts`](../rorqual/src/contracts.ts#L2204)), hasta
`MAX_TIMEOUT_MS` (2³¹−1 ms, el techo de la plataforma). Es autoridad por sesión y no un global, así
que no afecta a otra sesión ni a otro modo. Un perfil puede seguir fijando el plazo; el puente solo
lo alarga si es menor. Una cancelación del run abandona la petición saliente y la respuesta tardía
del cliente se descarta.

### 4.6 Menores

- **Permisos y ámbitos.** Las cuatro opciones de ACP tienen equivalente exacto: `allow_once` →
  `{ allowed, scope: "once" }`; `allow_always` → `{ allowed, scope: "workspace" }`; `reject_once` →
  `{ denied, scope: "once" }`; `reject_always` → `{ denied, scope: "workspace" }`. Los dos `always`
  solo se ofrecen si `service.scopes()` incluye `workspace` (requiere almacén de reglas montado;
  [`approval.ts`](../rorqual/src/capabilities/approval.ts#L134)), porque sin él la decisión se
  rechaza en vez de fingir que se recuerda. El almacén ya admite reglas `allow` y `deny` y
  `authorize` consulta las dos, así que no hace falta capacidad nueva. Un `cancelled` del cliente
  resuelve como `cancelled` y no crea regla.
- **`loadSession` y replay (hecho, D191).** `session/load` reenvía el camino de la hoja con las
  mismas reglas que el vivo: el mensaje `user` como `user_message_chunk`, el `assistant` como
  `agent_message_chunk` (el mensaje cerrado, no sus deltas), y cada tool como `tool_call` ya
  `completed` más su `tool_call_update` con el resultado y el diff. Los mensajes `system` —el prompt
  y la compactación— no se reenvían: son contexto del modelo, no conversación del editor. El reenvío
  ocurre **antes** de responder, que es lo que el cliente necesita para reconstruir el hilo en
  orden.
- **Deltas (hecho).** `run.delta` llega por token; el puente acumula y envía un frame cada ~16 ms,
  antes de cualquier otro evento del turno y antes de la respuesta, con un tope de 4 KiB que fuerza
  el envío sin esperar la ventana.
- **Tamaño del diff.** El `diff` de ACP lleva `oldText`/`newText` completos y el resultado de
  escritura los trae hasta el límite de `fs` (1 MiB por defecto). Hace falta un tope: por encima, un
  resumen textual, como el recorte de 12 líneas que ya hace
  [`tool-view.ts`](../rorqual/src/tool-view.ts#L42).
- **`session/update` antes de la respuesta.** El `prompt` no puede responder antes de haber escrito
  los updates de su turno: hace falta una cadena de escritura por sesión y drenarla antes de cerrar.
- **El mensaje final no se reenvía.** Con `run.delta` emitiendo `agent_message_chunk`, el mensaje
  `assistant` de `run.message` solo aporta `usage`, las tool calls y el cierre: volver a emitirlo
  como chunk duplicaría el texto en el cliente. Es la misma regla que el cliente web ya aplica desde
  M17.2, y merece una prueba propia.
- **Los mensajes `system` no se proyectan.** El prompt se persiste como parches de secciones en
  mensajes `role: "system"` ([`prompt.ts`](../rorqual/src/capabilities/prompt.ts#L159)), que pasan
  por `session.append` y por tanto por `run.message`. El puente los ignora: ACP solo conoce `user`,
  `assistant` y `tool`.
- **`usage_update` casi siempre se omite.** Lleva `used` y `size`, y `size` es la ventana del
  modelo, que Rorqual no conoce (no hay catálogo de modelos). Se emite solo si
  `TokenMeasurement.limit` existe —el medidor ya lo expone
  ([`contracts.ts`](../rorqual/src/contracts.ts#L64))—, como hace DSH.
- **`session/close` es idempotente.** Sobre una sesión desconocida o ya cerrada responde `{}`; el
  protocolo dice que el cliente debe tratar `-32002` como cierre correcto y no conviene hacerle
  distinguir los dos casos.
- **`systemPrompt` se rechaza.** `session/new`, `session/resume` y `session/load` pueden traerlo,
  pero no se anuncia `sessionCapabilities.systemPrompt`: un valor no nulo se rechaza con
  `invalid_params` en vez de ignorarlo, para no fingir que se aplicó.
- **Tope de línea en la entrada.** `LineFramer` acota la línea antes de decodificar
  ([`mcp-jsonrpc.ts`](../rorqual/src/mcp-jsonrpc.ts#L146)), pero `StdinPort` entrega líneas ya
  partidas y sin tope. El puente impone un máximo por línea de mensaje entrante y una línea que lo
  exceda cierra la conexión con `-32700`, en vez de acumularla en memoria.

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

**`JsonRpcPeer` no se reutiliza**, aunque sea el vecino más cercano: está escrito del lado cliente y
responde `-32601` a toda petición entrante ([`mcp-jsonrpc.ts`](../rorqual/src/mcp-jsonrpc.ts#L414)),
que es justo lo que un servidor ACP tiene que atender. `connection.ts` comparte el framing y la
correlación de ids, no la clase. Extraer un núcleo común para los dos peers es una refactorización
razonable, pero no se hace por adelantado: el peer de MCP no la necesita y tocaría su suite.

### 5.2 El flujo de un turno

1. `session/prompt` valida el contenido, crea o reutiliza el registro de la sesión y llama
   `runManager.start(id, texto)`. Un segundo prompt sobre la misma sesión se rechaza: el run manager
   lanza `conflict` al adquirir el lease ([`sessions.ts`](../rorqual/src/sessions.ts#L957)).
2. `events.subscribe` —síncrono y sin descartes, a diferencia del stream acotado— alimenta la cola
   de la sesión: `run.delta` → `agent_message_chunk`; `run.message` con `toolCalls` → `tool_call`;
   `run.message` con `role: "tool"` → `tool_call_update`; `run.message` `assistant` → solo `usage`;
   `run.message` `system` → nada; `run.completed` → drena y responde `{ stopReason: "end_turn" }`.
3. `approval.requested` → `session/request_permission` con el `toolCall` de la llamada en vuelo —las
   tools corren en secuencia, así que es una por sesión—, `title`/`kind` de la llamada y
   `summary`/`details` de la solicitud; la respuesta del cliente resuelve la aprobación y
   `approval.resolved` cierra el `tool_call_update`.
4. `run.cancelled` → `{ stopReason: "cancelled" }` (obligatorio en ACP, aunque la cancelación venga
   de `session/cancel` o de `$/cancel_request`). `run.failed` → error JSON-RPC correlacionado con el
   prompt.
5. `session/close` → cancelar, drenar, `dispose()`; el `.jsonl` queda disponible para `list` y
   `resume`. `EOF` en `stdin` termina el proceso como un cierre limpio.

### 5.3 Arranque

`rorqual acp` aplica el perfil `dev` sin `--profile`. El perfil `capabilities` es el que monta
`approval`, `fs` y, si el despliegue los declara, `shell` y `web`; `--profile minimal` no tiene nada
que aprobar, así que el modo avisa por `diagnostics` cuando la composición de sesión no publica
`approval`: es un despliegue sin permisos, no un fallo de ACP. El modo en sí no abre red ni
procesos: necesita lectura y escritura sobre el home y el workspace, y hereda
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
7. **Cada mensaje del transcript se proyecta una vez.** `run.delta` es la fuente de
   `agent_message_chunk`; el mensaje `assistant` cerrado solo aporta `usage` y el cierre, y los
   mensajes `system` no se proyectan. Un byte de más aquí se ve como texto duplicado en el editor.

---

## 6. Protocolo propio, no el SDK

El SDK oficial (`@agentclientprotocol/sdk`, Apache-2.0, ESM, sin `node:*` en el núcleo) es viable,
pero arrastra validadores generados y rompe la regla del repo de cero dependencias de runtime
([`README.md`](../README.md#L36)). El subconjunto de §2 no requiere el esquema completo.

**Decisión (D186).** Tipos propios en `protocol.ts` (congelados contra el esquema v1) y un smoke que
hable JSON-RPC crudo, como ya hace el stub MCP
([`mcp-server-stub.ts`](../examples/mcp-server-stub.ts#L1)). Si se quiere verificar contra el SDK,
que sea dependencia de un smoke opcional, nunca del harness.

---

## 7. Entregas

El modo son cien líneas; el trabajo es la superficie. Cada entrega cierra con `deno task verify`
en 0.

| Entrega | Contenido                                                                                                                                                                                                                                                | Coste    |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| M21.0   | Este plan, ficha y decisiones D184–D186. **Hecho.**                                                                                                                                                                                                      | 0,5 día  |
| M21.1   | `connection.ts`, `protocol.ts`, `initialize`, `session/new`, `prompt` (texto), `cancel`, updates de mensajes y el modo `acp` con `--show`. **Hecho**, con `diagnostics` (D185) y el smoke real.                                                          | 2–3 días |
| M21.2   | `list`, `resume`, `close`, `delete`, `$/cancel_request`. **Hecho** junto a M21.1: comparten registro y transporte, y separarlos dejaba media API sin probar.                                                                                             | 1–2 días |
| M21.3   | Permisos: `request_permission`, las cuatro opciones (los `always` condicionados a `scopes()`), cancelación y plazos. **Hecho.**                                                                                                                          | 1 día    |
| M21.4   | Tools y diffs: `tool_call`/`tool_call_update`, `kind`/`title` por tool y `diff` desde el `before`/`after` que ya devuelve `fs` (el mismo dato que consume [`tool-view.ts`](../rorqual/src/tool-view.ts#L1)). **Hecho y validado contra un editor real.** | 1–2 días |
| M21.5   | Endurecimiento: `diagnostics`, pureza de `stdout`, coalescer de deltas y límites de línea **hechos**; el smoke real existe.                                                                                                                              | 1–2 días |
| M21.6   | `loadSession` con replay **hecho** (D191) y `toolCallId` en el seam **hecho** (D192). `available_commands_update` queda **descartado**: sin interceptar `/comando` en el prompt, el texto iría al modelo.                                                | 3–5 días |

**Hito usable.** M21.1 + M21.3 ya permite conversar con tools y aprobar dentro de un editor. Lo
demás es fidelidad.

Al cerrar M21.1–M21.3, el código es [`rorqual/src/acp/`](../rorqual/src/acp/) —`protocol.ts`,
`connection.ts`, `content.ts`, `session.ts`, `server.ts`— y
[`launcher/src/modes/acp.ts`](../launcher/src/modes/acp.ts), con 46 pruebas nuevas en
[`rorqual/tests/acp-connection.test.ts`](../rorqual/tests/acp-connection.test.ts),
[`acp-content.test.ts`](../rorqual/tests/acp-content.test.ts) y
[`acp-server.test.ts`](../rorqual/tests/acp-server.test.ts), más el smoke
[`examples/acp-smoke.ts`](../examples/acp-smoke.ts) en `deno task smoke:acp`.

---

## 8. Pruebas

1. **Unitarias del harness** con puertos falsos: `stdin` como lista de líneas y un colector de
   `stdout`; el LLM simulado de [`examples/agent.ts`](../examples/agent.ts) hace el resto
   determinista. Cubren negociación de versión, prompt, cancelación, orden de updates y errores.
2. **Contrato de modos.**
   [`tools/platform-contract/modes.ts`](../tools/platform-contract/modes.ts#L53) enumera hoy cuatro
   modos en su aserción y cinco en su mensaje; gana `acp`, monta con los puertos falsos —que ya
   traen `stdin`— y falla cerrado sin él.
3. **Sesiones y permisos:** dos sesiones concurrentes en una conexión, prompt sobre sesión ocupada,
   aprobación `once` y `workspace`, cierre con prompt en vuelo.
4. **Pureza de `stdout`:** un turno con tool y aprobación produce solo líneas JSON-RPC válidas, y un
   error de arranque del lanzador sale por `diagnostics` y no por `output`.
5. **Smoke** (`examples/acp-smoke.ts`): arranca el bin, hace `initialize`/`new`/`prompt` con un LLM
   simulado o uno real por entorno, y comprueba la secuencia de updates. **Hay que añadirlo a la
   lista de archivos de `deno task check`**, que es explícita ([`deno.json`](../deno.json#L38)); si
   no, el ejemplo no se verifica.

Sin dependencias nuevas, salvo el cliente crudo del smoke, que se escribe en el mismo archivo.

---

## 9. Riesgos

| Riesgo                                                | Mitigación                                                                               |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Algo escribe en `stdout` y rompe el protocolo         | Puerto `diagnostics` (lanzador incluido) y prueba de pureza línea a línea.               |
| El editor espera `cwd` libre y Rorqual lo rechaza     | Mensaje explícito y documentado; un proceso por workspace.                               |
| El texto del turno se duplica en el cliente           | `run.delta` es la única fuente de `agent_message_chunk`; el mensaje final no se reenvía. |
| La aprobación se ata a la tool equivocada             | Una llamada en vuelo por sesión; `toolCallId` en el seam es M21.6.                       |
| Deriva del protocolo al implementarlo a mano          | Subconjunto congelado en `protocol.ts` y smoke contra el esquema.                        |
| Fatiga de aprobación en el editor                     | `summary` y `details` ya existen; no volcar el input completo.                           |
| Se cuela `mount: "profile"` en un modo sin superficie | `acp` no monta `profileExtensionHostComponent`: no tiene carrier.                        |

---

## 10. No objetivos

- Servir HTTP desde `acp`: no hay segundo principal ni API remota; para eso están `serve` y los
  modos web.
- Delegar `fs` o `terminal` al cliente: la contención es una invariante, no una preferencia.
- MCP por sesión, `cwd` por sesión y catálogo de modelos: son capacidades, no transporte.
- Sustituir el cliente web: ACP es un cliente de terceros, no un reemplazo.
- Un protocolo propio sobre `stdout`: se habla ACP v1.

---

## 11. Preguntas, ya respondidas

Cerradas en M21.0. Se registran como `D` en [`development-log.md`](development-log.md) al cerrar
M21.1–M21.3, y no consumen numeración `Q`.

1. **Alcance de v1 (M21.1–M21.3).** Texto, permisos, `list`, `resume`, `close` y `delete`. `fork` no
   entra porque ACP v1 no lo tiene; `loadSession` queda para M21.6.
2. **`cwd` (D184).** Rechazo con `invalid_params`, un proceso por workspace. La composición por
   sesión arrastra `SessionCompositionEntry.build` y con ella M13.3: es una entrega propia, no un
   detalle de ACP.
3. **Dónde vive el código (D184).** Plugin del harness (`rorqual/src/acp/`), coherente con
   D179/D182; el modo, en el lanzador.
4. **SDK o propio (D186).** Protocolo propio con smoke crudo. El SDK queda como dependencia opcional
   de un smoke, nunca del harness.
5. **Forma de plugin (D184).** Se escribe con la forma del Anexo A.5 desde el principio: puertos
   declarados y fallo cerrado, conexión en el componente y no en el árbol de sesiones, sin montar
   nada de perfil. Coste: ninguna línea extra.
6. **`loadSession` (D186, ampliada por D191).** En v1 solo `resume`; M21.6 añadió `session/load` con
   el historial reenviado, sin la compactación —un resumen es contexto del modelo, no conversación—.

---

## Anexo A. Qué cambia si se empezara desde el nivel 3

Este anexo es **hipotético**: cuando se escribió, el nivel 3 era una dirección no comprometida
(D163, P19) y [`niveles-plugin-first.md`](niveles-plugin-first.md#L273) recomendaba no
comprometerlo. Hoy es el vigente, así que la pregunta sigue teniendo sentido como ejercicio de
diseño: si el modo ACP se diseñara suponiendo que el nivel 3 existe, ¿qué sería distinto y qué
costaría?

### A.1 Qué significa «empezar desde el nivel 3» para ACP

En el nivel 3 el perfil deja de ser una **selección** y pasa a ser una **composición**: una lista de
plugins con dependencias que el loader resuelve
([`niveles-plugin-first.md`](niveles-plugin-first.md#L113)). Para ACP eso significa que no hay un
archivo `launcher/src/modes/acp.ts` registrado en código: hay un plugin `acp` que **aporta** un modo
y un transporte, declara lo que consume y se instala en un perfil como cualquier otro artefacto.

| Eje                       | Con este plan (nivel 2)                                                     | Con nivel 3                                                                         |
| ------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **Unidad de composición** | Código: `defaultModes()` ([`modes.ts`](../launcher/src/modes/modes.ts#L1)). | Lista de plugins con dependencias; el loader resuelve.                              |
| **El modo ACP es…**       | Una entrada de `ModeRegistry`.                                              | Un plugin con contrato propio: puertos, `start`, `stop`, transporte.                |
| **Quién compone**         | El lanzador, desde el código y el perfil.                                   | El loader, desde el perfil.                                                         |
| **El perfil…**            | Elige la composición de sesión y el modo.                                   | Define el grafo: `acp` + `fs` + `approval` + tools.                                 |
| **Arranque**              | `rorqual --profile dev acp`.                                                | `rorqual acp` resolviendo un perfil sembrado, o `--profile <grafo>`.                |
| **Aprobación**            | Tarjeta `(perfil, id@hash)` por artefacto.                                  | Tarjeta con grafo de dependencias y su diff.                                        |
| **Lo que se instala**     | Artefactos que aportan servicios y tools a la sesión.                       | También modos y transportes: el agente podría instalar el que expone las sesiones.  |
| **Hot reload**            | Recarga diferida de la sesión al cerrar el run (D172).                      | Recomposición del grafo sin reiniciar: hay que decidir qué pasa con la conexión.    |
| **Configuración**         | Flags del modo y opciones de capacidad del perfil.                          | `config` del plugin en el perfil; de ahí podrían salir `session/set_config_option`. |
| **Auditabilidad**         | Se lee el modo y el índice.                                                 | Hay que componer el grafo.                                                          |
| **Distribución**          | Modo incluido en el bin del arnés.                                          | El modo es un artefacto publicado y versionado.                                     |
| **Estado**                | Plan (este documento).                                                      | No comprometido (P19).                                                              |

El bin del arnés y el loader siguen siendo **núcleo** en los dos niveles: el nivel 3 mueve los
modos, el transporte y el cliente al grafo, no el arranque. Sin esa distinción, «todo es plugin» se
lee como un sistema que se levanta a sí mismo; en el modelo del nivel 3 el resolvedor es
precisamente quien compone el grafo ([`niveles-plugin-first.md`](niveles-plugin-first.md#L113)).

### A.2 Las cinco consecuencias que ACP introduce

**1. Puertos declarados y exclusividad de `stdout`.** Hoy los puertos los pasa el arnés al `mount`
en código; el modo ACP no puede pedirlos con un tipo. En nivel 3 el plugin tiene que **declarar**
los puertos que consume (`stdin`, `stdout`, `serve`, `assets`, `terminal`) y el loader tiene que
resolverlos contra el host. Y hay que decidir la exclusividad: dos plugins que reclamen `stdout`
—`repl` y `acp`— no pueden coexistir, y esa comprobación tiene que ser una invariante del loader, no
una convención del código. **ACP es el caso que fuerza esta pieza**, porque es el único modo donde
un byte suelto en `stdout` destruye el producto. Es un cambio a mejor: convierte una disciplina en
contrato.

**2. Una clase nueva de operación: `transport.expose`.** `instalar_extension` hoy puede aportar
servicios y tools a la sesión; un plugin que aporta un transporte puede **exponer el proceso**. Debe
ser una clase de operación propia, con su fila en la tabla de política, y no aprobable desde el
perfil en la dirección de D167 (un perfil no se sube el privilegio a sí mismo). La tarjeta tiene que
mostrar los `consumes` del plugin —`sessionStore`, `runManager`, `events`, `approval`— porque quien
puede leer todas las sesiones y resolver todas las aprobaciones puede también **concederse**
permisos sin pasar por el editor.

**3. Recomposición sin cortar la conexión.** El editor mantiene el `stdio` abierto mientras el
proceso viva; Rorqual no decide cuándo termina la conexión, la decide el cliente. Instalar un plugin
en el perfil de un proceso ACP en marcha obliga a recomponer el grafo **sin cerrar el transporte**.
Eso exige que la conexión JSON-RPC viva en el núcleo del modo —fuera del grafo recomponible— y que
lo sustituible sean los plugins de sesión y de perfil. Es literalmente el criterio 3 de
[`niveles-plugin-first.md`](niveles-plugin-first.md#L263) aplicado al caso más duro: sesiones vivas,
cliente externo y un proceso que no puede reiniciarse sin cerrar el editor.

**4. La matriz de pruebas de modos se parte.** El contrato actual monta **todos** los modos con
puertos falsos ([`modes.ts`](../tools/platform-contract/modes.ts#L70)). Con modos en el perfil, esa
prueba deja de tener sentido tal cual: nace un contrato de **grafo** (dependencias resolubles,
ciclos, exclusividad de puertos, hash por nodo) y el de modos queda para los modos compilados. Es
coste de tests y documentación que hay que sumar al del transporte.

**5. La distribución pasa a ser precondición.** Un modo publicado tiene que resolverse, versionarse
y verificarse; M16.5 (publicación) está fuera de alcance por D173 y el `format: "package"` está
reservado y rechazado. Empezar desde el nivel 3 convierte esa deuda ajena en **bloqueante del
producto**: sin resolvedor y sin paquete multi-archivo no hay modo instalable.

### A.3 Qué se gana y qué se pierde

|                              | Nivel 2 (este plan)                       | Nivel 3 (hipotético)                                                |
| ---------------------------- | ----------------------------------------- | ------------------------------------------------------------------- |
| **Primer frame ACP**         | 3–4 días (M21.1 + M21.3).                 | Después de P19: paquete, resolvedor, grafo, recomposición. Semanas. |
| **Auditabilidad**            | Alta: un archivo y un perfil.             | Media: hay que componer el grafo y mirar hashes.                    |
| **Trust del transporte**     | Un modo más del bin, revisado en el repo. | Un artefacto que puede exponer el proceso; hay que aprobarlo.       |
| **Configuración del modo**   | Flags.                                    | `config` del plugin: `set_config_option` sale gratis.               |
| **Añadir otro transporte**   | Un modo nuevo de ~100 líneas.             | Instalar un plugin; misma ceremonia que un modo.                    |
| **Ecosistema**               | Ninguno.                                  | Editores que instalan su agente sin tocar el bin.                   |
| **El modo es «el producto»** | Sí: el bin de cada host lo incluye.       | No: el bin es un loader y el producto es un grafo.                  |

La lectura es incómoda para el nivel 3 en este caso concreto: **ACP se beneficia poco de ser
instalable** —su público es el editor, que arranca un comando concreto— y aporta a cambio el
problema de trust más serio del modelo. Es la asimetría que no aparece con una tool.

### A.4 Qué habría que construir antes

Por orden de dependencia, y ninguno es de ACP:

1. `format: "package"` y bundle multi-archivo
   ([`niveles-plugin-first.md`](niveles-plugin-first.md#L192)).
2. Resolvedor de grafo en runtime con detección de ciclos y conflictos de versión.
3. Contrato de **puerto declarado** y exclusividad.
4. Grafo en la tarjeta de aprobación, con `transport.expose` como clase propia.
5. Recomposición con transporte vivo (o la decisión explícita de reiniciar el proceso del editor).
6. Contrato de grafo en `tools/platform-contract/` y la poda documental correspondiente.

Es el coste de P19 más el de §A.2, y todo eso antes de la primera línea de ACP. La parte ACP no
cambia: el mapeo de §3, el subconjunto de §2 y las invariantes de §5.4 son los mismos.

### A.5 La opción intermedia: escribir ACP «con forma de nivel 3» hoy

Si el nivel 3 no se compromete pero se quiere no rehacerlo, el modo se puede escribir con la forma
del contrato futuro sin pagar el loader:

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
conversión es de empaquetado —un manifiesto con `provides: ["mode"]`, `consumes` y `effects`— y no
de diseño.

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
