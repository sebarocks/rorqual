# MCP

| Campo     | Valor                                                                                                                                                                                                   |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen    | Deuda **P15** de la etapa 5 (M12/M23): lo que quedó fuera al implementar el cliente MCP, sus tools y el montaje por sesión                                                                              |
| Estado    | **Documento de referencia.** Menú de piezas para mejorar o incorporar: no es un plan, no compromete orden, entregas ni fechas                                                                           |
| Ámbito    | Cliente MCP: transporte, sesión, reconexión, contenido del servidor, autenticación, capacidades inversas y observabilidad                                                                               |
| Evidencia | Código de Rorqual y de los sistemas comparados                                                                                                                                                          |
| Relación  | [`mejoras-pendientes.md`](../archive/mejoras-pendientes.md#L403-L421) (M12 y P15), [`mcp-por-sesion.md`](../archive/mcp-por-sesion.md) (M23), [`fase-11-plan.md`](../archive/fase-11-plan.md#L614-L625) |

## 0. Cómo leerlo

Cada pieza se cuenta con el mismo orden: **el hueco** en Rorqual, **cómo lo resuelven otros
sistemas** y **qué opciones hay**. No lleva veredicto ni prioridad: las piezas se pueden tomar por
separado y cada una dice su coste y sus dependencias. La §15 dice cuáles dan más por lo que cuestan
y cuáles conviene dejar fuera; la §16 agrupa combinaciones con sus entregables, sin compromiso; la
§17 recoge las preguntas que habría que responder antes de adoptar cualquiera. La escala de
implementación, al final de esta sección, sitúa a Rorqual y dice qué piezas hacen falta para cada
nivel.

La escala de coste es la de [`mejoras-pendientes.md`](../archive/mejoras-pendientes.md#L45-L53):
**pequeña** cabe en una entrega con tests y documentación; **mediana** es una fase corta con
decisiones nuevas; **grande** exige un plan de fase completo.

M12 cerró a propósito **solo tools**: los recursos, las plantillas de prompt, las instrucciones del
servidor, sampling, roots y elicitation quedaron fuera
([`fase-11-plan.md`](../archive/fase-11-plan.md#L76-L80)), y el plan también dejó escritos los
límites que este documento retoma: sin `GET` de servidor a cliente, sin OAuth, sin reconexión y sin
eventos ([`fase-11-plan.md`](../archive/fase-11-plan.md#L273-L283),
[`fase-11-plan.md`](../archive/fase-11-plan.md#L452-L454)). M23 añadió el montaje por sesión sin
tocar esa deuda. El plan archivado no se edita: es histórico, y lo que se decide ahora se registra
aquí y en el log.

No todo es deuda. El reparto de M12 —protocolo en el núcleo, transporte como puerto, cliente en la
composición, tools y aprobación por sesión— sigue siendo el correcto y no se propone rehacerlo. Lo
que falta son piezas de protocolo y de operación, no un cambio de arquitectura.

### La escala de implementación

Seis niveles, de 0 a 5. Miden **superficie** —qué sabe hacer el cliente—, no calidad ni esfuerzo: un
nivel no dice cuántas pruebas hay detrás. Cada uno presupone el anterior; las piezas de la §1 son
las que desbloquean los niveles que faltan.

| Nivel                          | Qué añade                                                            | Piezas que lo desbloquean     | Rorqual  |
| ------------------------------ | -------------------------------------------------------------------- | ----------------------------- | -------- |
| 0 · Sin cliente                | No habla MCP                                                         | —                             | Superado |
| 1 · Puente de tools            | JSON-RPC y `tools/*`, sin handshake ni sesión                        | —                             | Superado |
| 2 · Cliente de tools           | Handshake, paginación, `list_changed`, aprobación y límites          | M12 y M23, ya cerradas        | **Hoy**  |
| 3 · Cliente de contenido       | Instrucciones, recursos o prompts, con compuerta por capacidades     | 4, más 6, 7 u 8               | —        |
| 4 · Cliente de enlace completo | `GET`, `DELETE`, versión cerrada, reconexión, observabilidad y OAuth | 2, 3, 5, 9 y 10               | —        |
| 5 · Cliente de referencia      | Capacidades inversas y operación de producto                         | 11, más profundidad en 9 y 10 | —        |

Rorqual está en el **nivel 2** y lo cubre con margen: handshake real, identidad estable, paginación
con tope, resync de `list_changed`, aprobación por llamada, contención por modo, proyección acotada
y pruebas de protocolo, transporte y sesión. Lo que lo separa del 3 no es robustez sino contenido:
instrucciones (6) y recursos (7), con la compuerta de capacidades (4) como prerequisito; los prompts
(8) son opcionales. El 4 pide cerrar el enlace (2, 3 y 5), publicar estado (9) y entrar en OAuth
(10). El 5 depende de 11 y de una capa de operación que hoy no existe.

Dos precisiones. El nivel mide superficie, no calidad: no dice cuántas pruebas hay detrás ni cuánto
costó llegar. Y los niveles no se compran en bloque: 4 es prerequisito de 7 y 8, y 2 de 10 y 11; la
§16 agrupa combinaciones que se sostienen solas.

## 1. Índice de piezas

| Pieza                                     | Qué compra                                                     | Coste   |
| ----------------------------------------- | -------------------------------------------------------------- | ------- |
| 2. Canal servidor→cliente por HTTP        | Notificaciones y peticiones fuera de una respuesta             | Mediana |
| 3. Cierre de sesión y versión negociada   | Terminar sesiones y rechazar versiones que no se entienden     | Pequeña |
| 4. Capacidades declaradas por el servidor | No pedir lo que el servidor no ofrece                          | Pequeña |
| 5. Reconexión y estado                    | Sobrevivir a una caída sin recomponer la sesión                | Mediana |
| 6. Instrucciones del servidor             | Contexto de uso del servidor donde el modelo lo necesita       | Pequeña |
| 7. Recursos                               | Leer documentos y plantillas de URI bajo demanda               | Mediana |
| 8. Plantillas de prompt                   | Convertir un prompt del servidor en una acción del usuario     | Mediana |
| 9. Observabilidad y `/mcp`                | Ver el estado del catálogo y operarlo sin reiniciar            | Pequeña |
| 10. OAuth                                 | Servidores remotos que exigen autorización                     | Grande  |
| 11. Capacidades inversas                  | Roots, elicitation y sampling: el servidor pregunta al cliente | Grande  |
| 12. Búsqueda y exposición                 | Miles de tools sin gastar contexto en sus esquemas             | Mediana |
| 13. Oráculo de conformidad                | Contraste del cliente propio contra el SDK de referencia       | Pequeña |
| 14. Cabos sueltos                         | Lo que hoy se ignora o no se prueba                            | Pequeña |

## 2. Canal servidor→cliente por HTTP

**El hueco.** El transporte HTTP solo hace `POST` y procesa lo que llega dentro de esa respuesta; no
abre el `GET` persistente ni reanuda un stream con `Last-Event-ID`
([`mcp-transport.ts`](../../rorqual/src/mcp-transport.ts#L275-L327)). El propio código lo declara:
una respuesta `202` a una petición «acabará en plazo», porque el canal por el que el servidor
respondería no existe. La consecuencia no es solo perder `notifications/tools/list_changed` fuera de
una respuesta: sin ese canal no puede llegar ninguna petición del servidor, así que las piezas 10 y
11 no pueden existir sobre HTTP. Para un servidor que solo publica tools y responde por el mismo
`POST`, hoy funciona; para cualquier otro, no.

**En otros sistemas.**

- **pi** abre el `GET` después de `notifications/initialized`, interpreta `405` como «el servidor no
  ofrece stream» y lo abandona sin error, reanuda con `last-event-id`, respeta el campo `retry` que
  manda el servidor y reinicia el contador de intentos si el stream duró lo suficiente. También
  reanuda un stream de **respuesta** que recibió identificadores de evento, porque el servidor puede
  cerrarlo cuando quiera.
- **OpenCode** y **Kilo** lo delegan en el SDK; Kilo añade una normalización del sondeo: un `200`
  que no es `text/event-stream` se trata como `405`.
- **Codex** reenvía `last-event-id` en su adaptador y tolera `405`, pero no lleva libro de
  reanudación propio: el identificador lo aporta la librería.
- **DSH** lo delega en el SDK y su supervisor de reconexión deja HTTP explícitamente fuera, porque
  el transporte ya recupera su propio stream.
- **Hermes** lo delega en el SDK y conserva el transporte SSE legado como opción aparte.
- **Autolith** lo delega en su librería de MCP.

**Opciones.**

1. **`GET` con libro de reanudación.** Un cursor por stream con `lastEventId` y `retryMs`, tope de
   bytes por evento, `405` como «sin stream» y reanudación tanto del `GET` como de los streams de
   respuesta que traigan `id`. Es lo que hace pi y lo que hace falta para las piezas 10 y 11.
2. **`GET` sin reanudación.** Más simple, pero da una sensación falsa de resumibilidad: si el stream
   se corta, se pierden los eventos que el servidor había encolado.
3. **Sin `GET` hasta que haya una capacidad que lo necesite.** Deja el cliente como está y pospone
   el problema, pero entonces `list_changed` sigue dependiendo de que el servidor lo meta en una
   respuesta, y no se puede activar ninguna capacidad inversa.

**Coste y dependencias.** Mediana. No depende de ninguna decisión: el canal es parte del transporte
`2025-06-18`. Conviene hacerlo antes o a la vez que la pieza 5, porque la reconexión de un stream
sin reanudación no tiene nada que reanudar.

## 3. Cierre de sesión y versión negociada

**El hueco.** Tres cosas pequeñas del mismo borde:

- El cliente guarda `Mcp-Session-Id` pero nunca manda `DELETE` al retirar un servidor: `close()`
  solo cierra la cola local ([`mcp-transport.ts`](../../rorqual/src/mcp-transport.ts#L323-L327)). Un
  servidor remoto acumula sesiones hasta que expiren.
- No se envía `MCP-Protocol-Version` en las peticiones posteriores al `initialize`, que la revisión
  `2025-06-18` exige.
- Se acepta cualquier versión con forma de fecha
  ([`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L446-L459)) aunque solo se implementen las
  semánticas de `tools/*` de una. Una versión futura con otro transporte o con campos obligatorios
  nuevos se acepta en silencio.

**En otros sistemas.**

- **pi** declara una lista cerrada de cuatro versiones —`2025-11-25`, `2025-06-18`, `2025-03-26` y
  `2024-11-05`— y rechaza la que el servidor elija si no está; el `DELETE` es best-effort con un
  timeout de un segundo. Acepta la revisión antigua en el `initialize`, aunque no ofrece su
  transporte SSE: la tolerancia es de protocolo, no de transporte.
- **OpenCode** manda `DELETE` con timeout y se lo salta si la sesión ya se reportó expirada;
  **Kilo** solo cierra el cliente, sin `DELETE`, y no reconecta.
- **Codex** implementa `DELETE` y tolera `405`; usa `2025-06-18` por defecto y deja `2026-07-28`
  como opt-in explícito con rechazo de valores desconocidos.
- **Hermes** alterna modos `auto`, `stateless` y `legacy`, con `server/discover` para la revisión
  nueva y el `initialize` clásico como respaldo.
- **DSH** negocia automáticamente a través del SDK; **Autolith** pide `2025-11-25` y acepta
  `2025-06-18`.

**Opciones.**

1. **Conjunto cerrado `{2025-06-18, 2025-03-26}`.** Las dos comparten `tools/*` y no exigen
   transporte distinto. Rechazar `2024-11-05` con un diagnóstico que diga que requiere SSE legado.
2. **Solo `2025-06-18`.** Lo más honesto con lo implementado, pero un servidor que responda
   `2025-03-26` —habitual— se rechaza sin necesidad.
3. **Aceptar cualquier fecha y anunciarla en la cabecera.** Mantiene el comportamiento actual y
   convierte una incompatibilidad futura en un fallo de parseo más adelante.

**Coste y dependencias.** Pequeña. El `DELETE` necesita el `sessionId` que ya se captura; la
cabecera necesita la versión que ya se lee del `initialize`.

## 4. Capacidades declaradas por el servidor

**El hueco.** El cliente no lee `initialize.result.capabilities`: valida la versión y sigue
([`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L446-L459)), y después llama `tools/list` siempre
([`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L264-L340)). Hoy eso no rompe porque la mayoría
de servidores anuncian tools; el día que uno solo ofrezca recursos, el cliente pedirá una lista que
no existe y un servidor estricto devolverá un error en vez de una lista vacía. `McpServerInfo`
tampoco dice qué ofrece cada servidor: solo estado y número de tools
([`contracts.ts`](../../rorqual/src/contracts.ts#L311-L316)).

**En otros sistemas.**

- **OpenCode** consulta la capacidad antes de pedir y lo justifica por dos motivos: el resultado es
  el mismo y se evita la línea de depuración que el SDK imprime al pedir una capacidad no anunciada.
  **Kilo** hace lo mismo con `tools`, `prompts` y `resources`.
- **Hermes** filtra el registro por `initialize_result.capabilities`: «la verdad es lo que anuncia
  el servidor».
- **DSH** lo obtiene del SDK, que devuelve listas vacías para una capacidad no anunciada.
- **pi** gatea recursos y prompts, pero no tools.
- **Codex** y **Autolith** no muestran una compuerta explícita equivalente.

**Opciones.**

1. **Guardar un subconjunto normalizado** (`tools`, `resources`, `prompts`) en el estado del
   servidor, no pedir lo no anunciado y exponerlo en `McpServerInfo`. Es la opción con menos
   superficie nueva y desbloquea las piezas 7 y 8 sin ramas nuevas.
2. **Comprobarlo en cada llamada.** Sin estado nuevo, pero repite la comprobación y no permite que
   la UI sepa qué ofrece un servidor.
3. **No gatear y confiar en que el servidor devuelve una lista vacía.** Es lo que ocurre hoy: no se
   pierde nada con los servidores tolerantes, pero confunde «sin tools» con «no se pudo listar» y
   deja el error para el momento de la llamada.

**Coste y dependencias.** Pequeña, y es prerrequisito de 7 y 8. Ojo con un servidor **solo de
recursos**: hoy la composición lo montaría sin tools y sin nada que hacer; con la compuerta se puede
decidir si se monta igual y se anuncia.

## 5. Reconexión y estado

**El hueco.** Una conexión perdida cierra el peer y vacía el catálogo; no hay reintento
([`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L11-L12)). En el árbol raíz eso obliga a
recomponer el proceso; en MCP por sesión es peor: cerrar la sesión para recuperar el catálogo no es
una opción, y un servidor del editor que se cae deja la sesión sin sus tools para siempre.
`McpServerStatus` no tiene un estado intermedio (`idle`, `connecting`, `ready`, `failed`, `closed`,
[`contracts.ts`](../../rorqual/src/contracts.ts#L309)) y no hay forma de distinguir «murió» de
«reintentando».

**En otros sistemas.** No hay un patrón único, y la diferencia importa:

- **DSH** tiene un supervisor por conexión: presupuesto por corte (10 intentos), backoff de 500 ms a
  30 s, reset del presupuesto por uptime —la ventana de estabilidad se deriva del propio techo de
  backoff, no es un parámetro más—, conserva la generación anterior registrada durante el corte y
  desregistra solo al fallo final. HTTP queda fuera del supervisor.
- **pi** separa dos niveles: los streams reintentan con backoff (1 s a 30 s, cinco intentos) y la
  **sesión** se reconecta de forma perezosa en la llamada siguiente, no en segundo plano. Un `404`
  de sesión expirada reintenta una vez **sin** cerrar el cliente viejo, para que las llamadas
  hermanas en vuelo también reintenten. Ninguna `tools/call` se reintenta: «puede que ya se
  ejecutara».
- **OpenCode** solo recupera ante expiración de sesión, con un reintento de la misma llamada; un
  cierre inesperado pasa a `failed` sin reintento. **Kilo** no recupera nada: borra cliente, tools e
  instrucciones y marca `failed`.
- **Codex** tiene tres granularidades (reintentos fijos de `initialize`, re-handshake tras `404`,
  reconexión en segundo plano para su catálogo de apps) y ningún reconnect genérico por caída.
- **Hermes** reintenta cinco veces con jitter, techo de 60 s, y al agotar «aparca» el servidor y lo
  auto-prueba cada 300 s.
- **Autolith** reconecta a mano con `mcp.refresh`/`mcp.reload`.

**Opciones.**

1. **Dos niveles, perezoso.** Backoff en el transporte y reconexión de la sesión en la llamada
   siguiente; estado `reconnecting` mientras dura; generación anterior conservada; desregistro solo
   al fallo final; `404` como único reintento de una llamada. Es el modelo de pi y el que mejor
   encaja con el montaje por sesión.
2. **Supervisor con respawn inmediato.** El de DSH: más agresivo, útil cuando el cliente es de
   proceso y el servidor es un hijo que puede relanzarse. Con varios servidores por sesión
   multiplica el estado y compite con el cierre de la sesión.
3. **Solo manual.** Barato, correcto y suficiente para un REPL con `/mcp refresh`; deja a ACP sin
   recuperación, que es justo donde más se nota.

**Coste y dependencias.** Mediana. Depende de decidir qué pasa con las llamadas en vuelo (fallar con
error estable, nunca reintentar) y con la generación anterior. A favor: el peer ya expone `onClose`
y el catálogo ya tiene generaciones por servidor.

## 6. Instrucciones del servidor

**El hueco.** `initialize.result.instructions` se descarta: el cliente solo valida la versión. Es el
texto donde un servidor explica cómo se combinan sus operaciones, y hoy el modelo no lo ve. Hay un
detalle de Rorqual que condiciona la solución: las secciones de prompt viven en mensajes `system`
durables y replayables ([`contracts.ts`](../../rorqual/src/contracts.ts#L15-L22)), y `/prompt` las
muestra ([`core-commands.ts`](../../rorqual/src/core-commands.ts#L94-L107)).

**En otros sistemas.**

- **DSH** publica una sección literal por servidor, con tope de 32 KiB; si se pasa, **rechaza la
  conexión** en vez de truncar, y solo la publica tras un discovery correcto.
- **OpenCode** emite un bloque `<mcp_instructions>` por servidor con deltas por clave estable,
  filtrado por permisos; sin tope y sin marca de no confiable. **Kilo** re-renderiza el bloque
  completo en cada petición, también sin tope ni marca.
- **Codex** no las mete al system prompt: las usa como **descripción del namespace** de las tools de
  ese servidor, con un tope global muy alto. El texto queda al lado de lo que describe.
- **pi** solo publica la primera línea (250 caracteres por servidor, 4 096 de sección) y deja el
  texto completo disponible bajo demanda.
- **Hermes** no las consume en absoluto.
- **Autolith** las inyecta como **evidencia no confiable**, acotadas, con una frase que pide
  tratarlas como datos del servidor y no como instrucciones.

**Opciones.**

1. **Sección de prompt `mcp_server_instructions`.** Orden propio entre reglas e instrucciones del
   proyecto, tope global de 32 KiB con marcador —el mismo que ya usa
   [`instructions.ts`](../../rorqual/src/capabilities/instructions.ts#L20)—, una subsección por
   servidor, publicada solo tras discovery y con el marco de Autolith. Queda en el mensaje `system`
   durable y se ve con `/prompt`; el coste es que el texto de un tercero entra al prompt.
2. **Descripción del namespace de tools.** Como Codex: no toca el prompt, viaja con la definición de
   la tool y desaparece si el servidor se va. El coste es que no queda en el transcript y el modelo
   lo ve mezclado con el esquema.
3. **Tool bajo demanda.** Un `mcp_instructions` que devuelve el texto. Barato, pero el modelo tiene
   que saber que existe; sirve como complemento de 1 o 2, no como sustituto.

**Coste y dependencias.** Pequeña. Depende de la decisión de destino y del tope; no necesita
protocolo nuevo. Si se elige 1, conviene decidir también si un servidor que cambia sus instrucciones
entre arranques debe verse como cambio de prompt (lo es) y cómo se refleja en `/prompt`.

## 7. Recursos

**El hueco.** No hay `resources/list`, `resources/templates/list` ni `resources/read`. Un servidor
que solo ofrece documentos no aporta nada, y uno que ofrece ambos pierde la mitad. En el resultado
de una tool, un bloque `resource` con texto se incluye, pero es un caso accidental del mapeo de
resultados ([`mcp-tools.ts`](../../rorqual/src/capabilities/mcp-tools.ts#L190-L245)), no una vía de
acceso.

**En otros sistemas.** Casi todos los tienen, con dos modelos de exposición:

- **Tres tools compartidas** (`list`, `list_templates`, `read`) con argumento de servidor explícito:
  DSH, pi y Codex. Evita N×3 esquemas; el servidor se resuelve en ejecución y una lectura contra un
  servidor no disponible falla con un error claro. Hermes expone dos —lista y lectura— y deja fuera
  las plantillas. Codex las acompaña de una API y una vista en la TUI; no pasan por aprobación, solo
  por una compuerta de configuración. pi pagina hasta 1 000 páginas y manda los binarios a un
  archivo temporal en vez de inlinearlos.
- **Catálogo de servicio más tools**: OpenCode (dos tools) y Kilo (tres) publican además un catálogo
  que la UI y los comandos consumen, y piden permiso de lectura por tool.
- **Autolith** los expone a través de su librería, con redacción de credenciales en el
  descubrimiento.

Nadie usa suscripciones a recursos en producción: DSH las declara no implementadas y Hermes ignora
`resources/list_changed`.

**Opciones.**

1. **Tres tools compartidas, sin aprobación.** Lectura como la de `fs`, que tampoco declara
   aprobación ([`fs.ts`](../../rorqual/src/capabilities/fs.ts#L414)), con compuerta de capacidad y
   topes: 32 páginas, 128 entradas, resultado recortado a 64 KiB como el de una tool. Reutiliza el
   registro y el formato de sesión sin cambios.
2. **Tools por servidor.** Nombre estable y descubrimiento trivial, pero N×3 esquemas en el prompt y
   colisiones de nombre cuando hay varios servidores. DSH lo descartó por eso.
3. **Solo catálogo de servicio.** Mejor para una UI que para el modelo: sin tools, el agente no
   puede leer un recurso por su cuenta.
4. **Recursos como contexto automático.** Inyectar los documentos al conectar. Descartado por los
   que lo probaron: no se sabe qué documento necesita la tarea y se paga contexto por adelantado.

**Coste y dependencias.** Mediana. Depende de 4 (compuerta) y de decidir identidad, aprobación y
proyección de binarios. `resources/read` no muta, así que la aprobación por llamada no es el modelo
natural; el tope sí.

## 8. Plantillas de prompt

**El hueco.** No hay `prompts/list` ni `prompts/get`. Un servidor que publica prompts no puede
ofrecerlos, y el usuario no puede invocarlos.

**En otros sistemas.** Cuatro los tienen, con dos modelos opuestos:

- **OpenCode** los registra como comandos `servidor:prompt`, recargados por evento. **Kilo** los
  registra como comandos con `source: "mcp"` y plantilla perezosa, con argumentos `$1..$n`. En los
  dos los invoca el usuario.
- **Hermes** y **Autolith** los exponen como tools utilitarias, así que el modelo puede llamarlos.
  Es el modelo contrario: el prompt deja de ser una elección de quien conduce y pasa a ser una
  decisión del agente.
- **DSH**, **pi** y **Codex** no los implementan; DSH lo dice explícitamente.

**Opciones.**

1. **Comandos.** `/<server>:<prompt>` con argumentos posicionales, servidos por el registro de
   comandos ([`commands.ts`](../../rorqual/src/commands.ts#L56-L96)). Encaja con la naturaleza del
   prompt —una intención del usuario— y no gasta contexto en esquemas. Límite: en Rorqual los
   comandos son de la CLI; ACP no anuncia comandos arbitrarios, así que un editor no los vería.
2. **Tools.** El modelo puede invocarlos y quedan en el transcript como cualquier tool. Es lo
   contrario de para qué existen los prompts: el usuario elige, no el modelo.
3. **Ambos.** Máxima cobertura y doble superficie que mantener; solo si aparecen las dos demandas.

**Coste y dependencias.** Mediana. Depende de la superficie que se quiera cubrir: si el producto es
REPL y ACP, un comando resuelve la mitad y deja la otra; si es solo REPL, es pequeña.

## 9. Observabilidad y `/mcp`

**El hueco.** `McpCatalog` tiene `status(serverName)` y `onToolsChanged`, pero nada los publica: el
handle se pasa en código y no hay servicio, evento ni ruta. La única traza es el
`capability.operation` del montaje por sesión. Un servidor que no arranca se ve en el diagnóstico
del host, no en la sesión. No hay comando `/mcp`; existen `/tools` y `/prompt`
([`core-commands.ts`](../../rorqual/src/core-commands.ts#L229)).

**En otros sistemas.**

- **OpenCode** publica eventos de tools, recursos, prompts y **estado** por servidor, más una ruta
  HTTP de catálogo. **Kilo** publica eventos de tools y autenticación, sin transición de estado.
- **Codex** emite notificaciones de arranque por servidor (`starting`, `ready`, `failed` con motivo
  de reautenticación), métricas por operación y un `/mcp` que lista tools y estado de auth.
- **pi** tiene estado rico por servidor, una vista `/mcp`, un rango de atención y un archivo de log
  del servidor con rotación.
- **Hermes** tiene dashboard; **Autolith** un `mcp.status` con origen, transporte, estado,
  requisito, fallo y número de tools.
- **DSH** solo logs y lo documenta como límite.

**Opciones.**

1. **Evento `mcp.status`.** Añadir al union de
   [`HarnessEvent`](../../rorqual/src/contracts.ts#L1374) un evento con servidor, estado, intento y
   número de tools. Coste real: los consumidores con `switch` exhaustivo —presentadores, SSE y
   cliente web— hay que tocarlos.
2. **Servicio de solo lectura.** Un `mcp` en `Services` con `servers()`. Más útil para una UI, pero
   reabre la decisión M12-25 (el handle no se publica para que una extensión no llame al servidor) y
   hay que garantizar que el servicio no expone `call`.
3. **Solo comando `/mcp`.** Lo más barato y suficiente para el REPL; una UI seguiría sin ver nada.

**Coste y dependencias.** Pequeña si se limita a `/mcp`; mediana con evento o servicio. Depende de
la decisión de 5 (qué estados hay que publicar) y de si el evento viaja por SSE.

## 10. OAuth

**El hueco.** El transporte HTTP solo acepta cabeceras estáticas del operador
([`mcp-transport.ts`](../../rorqual/src/mcp-transport.ts#L37)). Un servidor remoto que exija el
flujo de autorización de MCP no se puede usar, y ya hay servidores que lo exigen.

**En otros sistemas.** La mayoría lo tiene, pero no todos:

- **pi** implementa descubrimiento de recurso protegido y de servidor de autorización, registro
  dinámico o documento de metadatos de cliente, PKCE `S256`, refresh proactivo por expiración y
  reactivo por `401`, single-flight y cerrojo entre procesos, y almacén propio de tokens.
- **OpenCode** sigue el mismo camino con almacén de credenciales por nombre y URL; **Kilo** añade
  cerrojo de archivo e invalidación condicional por huella del refresh rechazado, y documenta en el
  propio código el riesgo de guardar el verificador PKCE en un archivo compartido.
- **Codex** añade keyring del sistema, respaldo a archivo de credenciales y toda una capa de empresa
  (identidad, intercambio, cerrojos de refresh) que responde a un producto multiusuario.
- **Hermes** lo delega en el SDK y suma flujo de dispositivo.
- **DSH** y **Autolith** se quedan en cabeceras estáticas, como Rorqual.

**Opciones.**

1. **Seguir con cabeceras estáticas.** Correcto para stdio y para servidores locales o con token
   fijo; deja fuera el MCP remoto real.
2. **OAuth con el alcance de pi.** Descubrimiento, registro dinámico, PKCE, refresh con
   single-flight y almacén en el home del harness con permisos `0600`, nunca en el `.jsonl` ni en el
   perfil. Es la opción razonable si el objetivo es «MCP remoto usable».
3. **Delegar en una librería.** Rompe la regla de cero dependencias de runtime; como dependencia de
   desarrollo para el oráculo, sí.

**Coste y dependencias.** Grande. Depende de una decisión de producto —¿hay servidores remotos en el
caso de uso?— y de dónde viven las credenciales. No conviene mezclarlo con 2–5: es un borde de
seguridad y consentimiento, no de protocolo.

## 11. Capacidades inversas

**El hueco.** Las peticiones del servidor (`sampling/createMessage`, `roots/list`,
`elicitation/create`) se responden con `-32601` y el cliente declara `capabilities: {}`
([`mcp-jsonrpc.ts`](../../rorqual/src/mcp-jsonrpc.ts#L416-L433),
[`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L238-L249)). Es honesto: no se finge una
capacidad. Pero también cierra la puerta a servidores que la usan.

**En otros sistemas.** Las tres tienen adopción muy distinta:

- **Roots** es la más barata y la tienen tres: pi declara un root —el `cwd` como URL de archivo—;
  OpenCode y Kilo lo mismo. Es un handler que responde una lista.
- **Elicitation** la tienen tres: Codex la trata como capacidad central, con formulario y URL, y
  **declina por defecto** si no hay canal de eventos; Hermes la lleva a su callback de aclaración;
  OpenCode soporta formulario y URL. Requiere un puerto de UI que Rorqual no tiene.
- **Sampling** solo la tiene Hermes, con callback al modelo, límite de 10 peticiones por minuto y
  resultados con uso de tools. Es la más cara: el cliente MCP necesita acceso al modelo, aprobación
  y cuotas, y el modelo pasa a ejecutarse dentro de una llamada a una tool.

**Opciones.**

1. **Solo roots.** Pequeña, sin puerto nuevo, y desbloquea servidores que piden la raíz del
   proyecto. No cambia la postura de seguridad.
2. **Roots y elicitation.** Añade un puerto de UI y la obligación de declinar por defecto cuando no
   hay superficie interactiva; abre la puerta a que un servidor pregunte al usuario.
3. **Sampling.** Grande y con riesgo: un servidor de terceros podría consumir el modelo. Si entra,
   con aprobación por llamada, cuota y modelo fijo, no con el del usuario.
4. **Ninguna.** Dejar `-32601` y documentarlo; es lo que hace DSH con la elicitación.

**Coste y dependencias.** Roots, pequeña. Elicitation, mediana y depende de un puerto de interacción
que hoy no existe. Sampling, grande y depende de la postura de confianza.

## 12. Búsqueda y exposición

**El hueco.** `tool_search` es léxico —coincidencia exacta, prefijo, subcadena y tokens de la
descripción— con un máximo de ocho resultados
([`tool-search.ts`](../../rorqual/src/capabilities/tool-search.ts#L8-L65)). La exposición se decide
por **servidor**, no por tool: un servidor diferido oculta todas sus tools y uno directo las muestra
todas ([`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L62-L63)).

**En otros sistemas.**

- **pi** usa BM25 sobre nombre, descripción y esquema, con `k1=1.2`, `b=0.75`, refuerzo por nombre y
  una descripción de tool estable a propósito.
- **Codex** tiene `ToolExposure` con seis variantes —directa, diferida, diferida solo para el
  modelo, directa solo para el modelo, solo código y oculta— y búsqueda BM25; la visibilidad puede
  depender de metadatos del servidor.
- **Hermes** sustituye las tools por tres puentes —buscar, describir, invocar— y expone bajo
  demanda.
- **OpenCode** usa un modo «código» por defecto: las tools MCP no se listan, se invocan desde un
  catálogo; **Kilo** lo deja opt-in y lista por defecto.

**Opciones.**

1. **Seguir con el léxico y medir.** Con menos de ~50 tools diferidas el ranking no se nota; el
   coste de BM25 es un índice en memoria y una fórmula.
2. **BM25 con los parámetros de pi.** Sustituye `rank()` sin cambiar la tool ni el registro; el
   documento puede incluir nombre, descripción y claves del esquema.
3. **Exposición por tool.** Añadir `exposure` al descriptor y dejar que el operador marque tools
   concretas, en vez de todo el servidor. Es un cambio de contrato pequeño y útil cuando un servidor
   mezcla tools de lectura con herramientas caras.
4. **Modo código.** Potente para catálogos enormes, pero es una superficie nueva —ejecutar código
   del modelo— que hoy no existe.

**Coste y dependencias.** Mediana. Depende de medir primero: si la búsqueda léxica encuentra lo que
se pide, BM25 no compra nada.

## 13. Oráculo de conformidad

**El hueco.** El cliente es propio: framing JSON-RPC, SSE, paginación, errores y proyección son
código del repo, y no hay contraste contra una implementación de referencia. Un detalle del
protocolo mal leído se descubre con un servidor real.

**En otros sistemas.** La mayoría usa el SDK oficial como runtime (DSH, OpenCode, Kilo, Codex,
Hermes) o una librería de terceros (Autolith); pi es el único con cliente propio comparable y adaptó
de un SDK solo la parte de OAuth.

**Opciones.**

1. **Arnés de contraste dev-only.** El SDK como dependencia de desarrollo, un servidor de prueba y
   dos clientes —el propio y el de referencia— comparando handshake, paginación, errores y
   resultados. No entra en el artefacto ni en la matriz de `deno task verify`; es lo que ya decidió
   M12-27 ([`fase-11-plan.md`](../archive/fase-11-plan.md#L583),
   [`fase-11-plan.md`](../archive/fase-11-plan.md#L621-L625)).
2. **Adoptar el SDK como runtime.** Resuelve todo de golpe y rompe la regla de cero dependencias que
   el README declara; no es una mejora, es otro producto.
3. **Solo pruebas contra servidores reales.** Útil, pero no es un oráculo: no dice qué se desvía.

**Coste y dependencias.** Pequeña. Depende de fijar la versión y de mantenerla fuera de la matriz de
`verify`; el arnés se beneficia de las piezas 2, 3 y 4 porque son las que más fácil se desvían.

## 14. Cabos sueltos

**El hueco.** Detalles que no son una pieza pero hoy se ignoran o no se prueban:

- **`maxLineBytes` muerto.** `McpSessionOptions` lo acepta y lo pasa a `createMcpClient`
  ([`mcp-session.ts`](../../rorqual/src/capabilities/mcp-session.ts#L73)), que no lo declara ni lo
  lee ([`mcp-client.ts`](../../rorqual/src/mcp-client.ts#L71-L81)): el tope es siempre el de la
  constante.
- **La rama `202` sin prueba.** El transporte tolera que un servidor responda `202` a una petición
  ([`mcp-transport.ts`](../../rorqual/src/mcp-transport.ts#L311-L317)); el smoke solo devuelve `202`
  a notificaciones, que es el caso conforme.
- **MCP por HTTP en sesión.** El mapeo de ACP descarta los servidores `http` porque el agente
  anuncia `mcpCapabilities: { http: false }` ([`server.ts`](../../rorqual/src/acp/server.ts#L66),
  [`session.ts`](../../rorqual/src/acp/session.ts#L696)). Activarlo depende de cerrar la política de
  URL y cabeceras, no del protocolo.
- **Topes nuevos.** Instrucciones, recursos y prompts necesitan documentación propia en
  [`docs/capacidades.md`](../../docs/capacidades.md): hoy solo hay topes de tools y de resultado.
- **`McpServerInfo` corto.** Solo nombre, estado y número de tools
  ([`contracts.ts`](../../rorqual/src/contracts.ts#L311-L316)); con 4 y 6 conviene que diga también
  qué ofrece y si tiene instrucciones.
- **Deriva documental.** [`docs/capacidades.md`](../../docs/capacidades.md),
  [`archive/tesis-stroma-rorqual.md`](../archive/tesis-stroma-rorqual.md#L703) y
  [`plugin-first.md`](../plugin-first.md#L188-L189) remiten a P15 con distinto detalle; cuando
  alguna pieza se adopte, se actualizan con esta lista como fuente.

**Coste y dependencias.** Pequeña cada uno. Ninguno bloquea a otro; el de `maxLineBytes` se arregla
o se retira la opción, pero no se deja como está.

## 15. Qué merece la pena y qué no

**Alta relación entre lo que cuesta y lo que da.**

- **Capacidades declaradas (4).** Pequeña y desbloquea 7 y 8; evita pedir lo que no existe.
- **Cierre y versión (3).** Pequeña, sin decisión estructural, y convierte una sesión huérfana en
  una sesión cerrada.
- **Instrucciones del servidor (6).** Pequeña y es contexto que hoy se tira; la única decisión es el
  destino.
- **Observabilidad con `/mcp` (9).** Pequeña si se limita al comando, y sin ella la reconexión es
  invisible.
- **Canal `GET` (2).** Mediana, pero es la puerta de 10 y 11 y la diferencia entre un `202` que
  espera y un stream que entrega.

**Condicionales.**

- **Reconexión (5).** Merece la pena si ACP o una sesión larga importan; con REPL y `/mcp refresh`
  (opción 3) se cubre el caso básico. La decisión cara es qué hacer con las llamadas en vuelo, no el
  backoff.
- **Recursos (7).** Alta demanda —casi todos los sistemas los tienen— pero pide tres decisiones
  (identidad, aprobación, proyección) y una pieza nueva. Si el caso de uso son tools, espera.
- **Prompts (8).** Solo si la superficie de comandos es producto; como tool del modelo, dos sistemas
  lo hacen, pero convierte una elección del usuario en una decisión del agente.
- **BM25 (12).** Medir antes. Con pocas tools diferidas, el léxico es suficiente y más simple.

**Baja prioridad o fuera.**

- **Sampling.** Solo un sistema lo tiene; mete el modelo dentro de una tool de terceros y pide
  cuotas, aprobación y un modelo fijo. No es deuda de MCP: es una postura de confianza.
- **Elicitation.** Necesita un puerto de interacción que hoy no existe; sin él, declinar por defecto
  es la única respuesta honesta.
- **SSE legado.** Un solo sistema lo mantiene y el `2025-06-18` define streamable HTTP como
  reemplazo.
- **WebSocket.** Ninguno lo usa como transporte MCP; el que tiene WebSocket lo usa para servir su
  propia app, no para hablar con servidores.
- **Suscripciones a recursos.** Nadie las implementa en producción; el refresco por evento de tools
  ya cubre el 90 % del problema.
- **Modo código.** Es ejecución de código del modelo, otra capacidad, no una mejora de MCP.
- **MCP Apps y extensiones de UI.** Varios clientes las soportan, pero presuponen un host con
  interfaz y un contrato de extensiones que Rorqual no tiene; si algún día hay host, es una pieza
  propia.

## 16. Tramos sugeridos

No son fases ni un orden comprometido: son conjuntos que se sostienen solos, con sus entregables,
para elegir según el objetivo. Cada tramo deja fuera lo que no necesita.

**Tramo 0 — Oráculo.**

- **Piezas.** 13.
- **Entregables.** `tests/mcp-oracle.test.ts` con un servidor de prueba compartido; una tarea
  `mcp:oracle` fuera de `verify`; versión del SDK fijada en el manifiesto de desarrollo.
- **Deja.** El cliente propio y sus límites intactos; solo añade contraste.

**Tramo 1 — Protocolo y sesión.**

- **Piezas.** 2, 3, 4 y las partes de 14 que tocan transporte y cliente: `maxLineBytes`, la rama
  `202` y las filas nuevas de la tabla de límites.
- **Entregables.** `mcp-transport.ts` con `GET`, `Last-Event-ID`, `405`, tope por evento y `DELETE`;
  cabecera de versión; conjunto cerrado de versiones con rechazo; capacidades normalizadas en
  `McpServerInfo` y compuerta en `discover`; `maxLineBytes` conectado o retirado; pruebas de
  transporte con stream real y de cliente con versión no soportada y servidor sin tools; filas
  nuevas en la tabla de límites.
- **Deja.** Sin reconexión y sin contenido nuevo; es el tramo que abarata los demás.

**Tramo 2 — Robustez.**

- **Piezas.** 5 y 9.
- **Entregables.** Estado `reconnecting`, backoff con jitter y presupuesto, generación anterior
  conservada, error estable para llamadas en vuelo; evento `mcp.status` o `/mcp` (elegir uno);
  `refresh` manual; pruebas de caída y vuelta, llamada en vuelo, secuencia de estados y comando.
- **Deja.** Sin OAuth ni capacidades inversas; con 2 hecho, la reanudación del stream ya funciona.

**Tramo 3 — Contenido.**

- **Piezas.** 6, 7 y, opcionalmente, 8.
- **Entregables.** Sección de instrucciones con tope, marco de no confiable y publicación tras
  discovery; tres herramientas de recursos con compuerta, topes y proyección de binarios; si entra,
  los prompts como comandos con argumentos; pruebas de servidor solo de recursos, capacidad ausente,
  recurso de texto y blob, y paginación al tope.
- **Deja.** Prompts y ACP `http` aparte si la superficie no está decidida.

**Tramo 4 — Autenticación.**

- **Piezas.** 10.
- **Entregables.** Módulo de OAuth con descubrimiento, registro dinámico, PKCE, refresh con
  single-flight y almacén `0600` en el home; transporte con proveedor de auth; pruebas contra un
  servidor de autorización falso (descubrimiento, canje, refresh, `401`).
- **Deja.** Sampling y elicitation fuera: no las necesita OAuth.

## 17. Preguntas que abre

Si alguna pieza se adopta, su pregunta entra como `Q` nueva en
[`mejoras-pendientes.md`](../archive/mejoras-pendientes.md#L848-L936) y se responde con su `D`.

- **Canal.** ¿Reanudación completa o solo `GET`? ¿Tope por evento en bytes o en eventos? ¿La
  reanudación de streams de respuesta entra en el mismo tramo?
- **Cierre y versión.** ¿Conjunto `{2025-06-18, 2025-03-26}` o solo la primera? ¿Un servidor con
  `2024-11-05` se rechaza con diagnóstico o se acepta sin stream?
- **Capacidades.** ¿Subconjunto normalizado o el objeto crudo? ¿Un servidor sin tools se monta
  igual? ¿La ausencia de `resources` es error o lista vacía?
- **Reconexión.** ¿Dos niveles perezosos o supervisor? ¿Qué pasa con una llamada en vuelo: error
  estable, reintento o cancelación? ¿El presupuesto es por servidor o por composición?
- **Instrucciones.** ¿Sección de prompt o descripción de namespace? ¿Tope por servidor o global? ¿Se
  marcan como no confiables? ¿El cambio de instrucciones cuenta como cambio de prompt en `/prompt`?
- **Recursos.** ¿Tres tools compartidas o por servidor? ¿Identidad `mcp__server__resource`?
  ¿Aprobación de lectura o solo tope? ¿Binarios a archivo o diagnóstico?
- **Prompts.** ¿Comando, tool o ambos? Si es comando, ¿solo REPL o también ACP cuando haya
  `available_commands_update`?
- **Observabilidad.** ¿Evento, servicio o comando? Si es evento, ¿entra al union y a SSE? ¿Qué
  estados se publican: `reconnecting`, `failed`, `needs_auth`?
- **OAuth.** ¿Hay servidores remotos en el caso de uso? ¿Dónde viven los tokens? ¿Documento de
  metadatos de cliente o registro dinámico? ¿El refresh es single-flight dentro del proceso o
  también entre procesos?
- **Inversas.** ¿Roots entra sola? ¿Elicitation espera a un puerto de interacción? ¿Sampling se
  cierra como no objetivo?
- **Búsqueda.** ¿Se mide primero? ¿BM25 o exposición por tool? ¿La exposición se declara por
  servidor o por tool?
