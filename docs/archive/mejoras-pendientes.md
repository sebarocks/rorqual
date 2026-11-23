# Mejoras pendientes — qué incorporar de la comparación con otros harness

> **Histórico.** Archivado por **D239**. Este documento fue el backlog vivo de M1–M24 y de la
> deuda P1–P40; acumuló el estado de cada mejora y por eso dejó de ser la fuente de verdad. El
> registro de decisiones es [`../development-log.md`](../development-log.md); el trabajo abierto se
> reparte en [`../ptc.md`](../ptc.md), [`../sdk.md`](../sdk.md) y
> [`../superficie-terminal.md`](../superficie-terminal.md). La deuda que contiene es la definición
> histórica: la viva está en el log y en la nota o fase que la abre. No se actualiza más. Las
> correcciones conocidas al archivar están en §0.

Documento de trabajo para decidir qué implementar. No implementa nada: ficha cada mejora con el
problema que resuelve, la evidencia, una propuesta mínima, el coste y las preguntas que hay que
responder antes de empezar. La evidencia sale de comparar Rorqual con cuatro harness: **DSH**
(DeepSeek Harness), **pi**, **OpenCode** y **Codex**.

## Metadatos

| Campo      | Valor                                                                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen     | Comparación con DSH, pi, OpenCode y Codex (octubre de 2026), contrastada con el código en noviembre de 2026                                                                                                                                                                                                                                 |
| Estado     | **Histórico (D239).** Etapas 0–4 cerradas; M10, M10b, M11, M12, M13, M14, M15, M16.1–M16.4, M18, M19, M20, M21, M22, M23 y M24 implementadas (D120–D232); la Fase 14 está cerrada (D173) y M16.5 queda fuera de alcance. Quedan M17 (REPL extensible, entrega (b) en curso: M17.1–M17.4 hechos) y la deuda P1–P40. **La Fase 16 (contención de procesos) está cerrada** (E16.1–E16.5, D233–D238): sandbox de procesos en Linux con `bwrap`; macOS queda en **P40**, Windows en **P37** y el backend de contenedor en **P39** |
| Alcance    | Veinticuatro mejoras (M1–M24; M16 en [`fase-14-plan.md`](fase-14-plan.md) y M24 en [`fase-15-plan.md`](fase-15-plan.md)) y veintiuna preguntas (Q1–Q21), varias ya respondidas                                                                                                                                                                                                     |
| Diseños    | [`modelo-extensiones.md`](../modelo-extensiones.md) — perfiles, artefactos y aprobación; [`lanzador.md`](../lanzador.md) — modos y selección; [`fase-14-plan.md`](fase-14-plan.md) — despliegue de extensiones (M16). Los planes de las fases cerradas están en [`archive/`](./)                                                    |
| Graduación | Al aprobarse, cada mejora entra como entrega o fase, con su `D` nueva y su deuda `P` en [`development-log.md`](../development-log.md)                                                                                                                                                                                                          |

---

## 0. Correcciones conocidas al archivar

El documento se conserva como se escribió. Al archivarlo se anotaron estas diferencias con el
código y con la tabla de §2; no se reescribió el cuerpo.

- **`Sandbox de sistema operativo`.** La tabla marca ✅ Linux y el párrafo de §2 dice que Rorqual
  «sigue fuera» del sandbox de sistema operativo. Lo correcto es «fuera de Linux»: macOS es **P40**
  y Windows **P37** (Fase 16, D233–D238).
- **`SDK o RPC para integrar`.** La celda «⚠️ sin SDK» mide SDK, no RPC. Rorqual tiene RPC
  (HTTP+SSE en `serve` y ACP v1 en `acp`) y una forma de librería; lo que falta es un SDK publicado
  (**P10.6**). La nota [`../sdk.md`](../sdk.md) separa las dos cosas.
- **`Ejecución de código del modelo`.** El rótulo mezcla dos capacidades: ejecutar un script suelto
  (posible con `run_command` si el despliegue permite un intérprete) y el modo código/PTC, que es
  el que tienen los cuatro comparados. La nota [`../ptc.md`](../ptc.md) desarrolla la segunda.
- **Recuento de comandos.** El texto dice «diecinueve built-ins» porque era el número en M17.1; hoy
  son 22 (`/deny`, `/skills` y `/skill` entraron después). La submejora de terminal vive en
  [`../superficie-terminal.md`](../superficie-terminal.md).

---

## 1. Cómo leer este documento

### Qué es una ficha

Cada mejora responde a las mismas preguntas, en el mismo orden:

```text
Problema    Qué no se puede hacer hoy, en una frase.
Evidencia   Qué hacen otros harness y qué código de Rorqual lo muestra.
Propuesta   El cambio mínimo que lo cierra, sin diseño completo.
Coste       Pequeña, mediana o grande (definidas abajo).
Riesgos     Qué puede salir mal o qué se pierde.
Preguntas   Qué hay que responder antes de empezar, con su código Q.
Depende de  Otras mejoras que la bloquean.
```

### Los códigos que usa el documento

- **M** = mejora. `M1` … `M23` son identificadores estables para citarlas sin repetir el título. No
  significan prioridad: el orden está en la sección 8.
- **Q** = pregunta abierta. `Q1` … `Q17` son decisiones que hay que tomar antes de implementar, no
  durante. Se responden y se registran con su decisión en el log de desarrollo.
- **`D`** y **`P`** no son de este documento: son los códigos que ya usa el proyecto para decisiones
  cerradas y deuda diferida en [`development-log.md`](../development-log.md). Aquí solo se citan.

### Qué significan los tamaños

No hay siglas de tamaño. Cada ficha dice una de estas tres palabras:

| Palabra     | Qué implica                                                      |
| ----------- | ---------------------------------------------------------------- |
| **Pequeña** | Cabe en una entrega, con sus tests y su documentación.           |
| **Mediana** | Una fase corta: plan propio, varias entregas, decisiones nuevas. |
| **Grande**  | Exige plan de fase completo, como la Fase 6 o la Fase 7.         |

### Reglas del documento

- **Nada se implementa sin responder sus preguntas.** Si una pregunta sigue abierta, la mejora
  espera.
- **Compatibilidad obligatoria.** Toda mejora debe caber en `deno task verify` y en
  `deno task check:no-host`; ninguna puede nombrar un host en el núcleo ni romper la portabilidad en
  silencio.
- **La verificación va primero.** Si una mejora toca el loop, el prompt o el formato de sesión, el
  replay de sesiones grabadas (M7) debe existir antes. Es la única dependencia transversal.
- **Aquí se cita, no se copia.** Una decisión cerrada vive en
  [`development-log.md`](../development-log.md) con su `D`; un diseño vive en su documento. Esta página
  solo refleja lo que cambia el orden, el alcance o el estado de una ficha.

---

## 2. Qué dice la comparación

Antes de las fichas, el patrón que justifica casi todas. La tabla refleja el estado del código en
noviembre de 2026: M1–M15, M16.1–M16.4, M18–M24 están implementadas y M17 en curso, así que la
columna de Rorqual cambió respecto de la primera versión de este documento. Se mantienen los cuatro
harness de la comparación original. De las cuatro herramientas comparadas, entre dos y cuatro
coinciden en cada fila; donde Rorqual sigue fuera es en ejecución de código del modelo, SDK publicado
y sandbox de sistema operativo, y su superficie principal sigue siendo un REPL de líneas donde los
otros tres tienen una TUI.

| Capacidad                         | DSH    | pi | OpenCode | Codex | Rorqual    |
| --------------------------------- | ------ | -- | -------- | ----- | ---------- |
| Streaming de la respuesta         | ✅     | ✅ | ✅       | ✅    | ✅          |
| Compactación de contexto          | ✅     | ✅ | ✅       | ✅    | ✅          |
| Sesión con formato versionado     | ✅     | ✅ | ✅       | ✅    | ✅          |
| System prompt y AGENTS.md         | ✅     | ✅ | ✅       | ✅    | ✅          |
| Escritura y edición de archivos   | ✅     | ✅ | ✅       | ✅    | ✅          |
| MCP                               | ✅     | ✅ | ✅       | ✅    | ✅          |
| Skills                            | ✅     | ✅ | ✅       | ✅    | ✅ M24     |
| Ejecución de código del modelo    | ✅     | ✅ | ✅       | ✅    | ❌          |
| SDK o RPC para integrar           | ✅     | ✅ | ✅       | ✅    | ⚠️ sin SDK |
| Subagentes                        | ✅     | ❌ | ✅       | ✅    | ✅          |
| Aprobaciones por llamada          | ✅     | ❌ | ✅       | ✅    | ✅          |
| Sandbox de sistema operativo      | ✅     | ❌ | ❌       | ✅    | ✅ Linux   |
| Reglas de permiso persistentes    | ❌     | ❌ | ✅       | ✅    | ✅          |
| Descubrimiento de tools           | ❌     | ✅ | ❌       | ✅    | ✅          |
| ACP (integración con editores)    | ✅     | ❌ | ✅       | ❌    | ✅ v1      |
| Superficie interactiva (terminal) | ⚠️ web | ✅ | ✅       | ✅    | ⚠️ REPL    |

Cuatro lecturas:

1. **El mínimo de categoría ya se alcanza, con dos huecos.** Escritura, MCP, subagentes, reglas
   persistentes y descubrimiento de tools entraron con M10, M12, M11, M4b y M12.3; skills entró con
   M24. Siguen fuera la ejecución de código del modelo y un SDK publicado; ACP ya cubre su
   subconjunto v1 (M21).
2. **La confianza tiene cuatro respuestas legítimas** y ninguna gratis: sandbox del sistema
   operativo (Codex), sandbox más aprobación (DSH), permisos con reglas guardadas (OpenCode), o
   confiar en el contenedor y no preguntar (pi). Rorqual tiene la política más explícita y, desde la
   Fase 16, un sandbox de procesos en Linux; la red (**P35**), las lecturas (**P36**) y la ejecución
   in-process (D216) siguen sin contención nativa, así que para trabajo hostil la frontera sigue
   siendo el contenedor.
3. **El tamaño no es el problema de Rorqual; el orden sí.** pi demuestra que un harness "mínimo"
   supera las 400 000 líneas rastreadas: el minimalismo se paga en infraestructura, no en features.
   La pregunta útil no es cuántas capacidades copiar sino cuáles van primero.
4. **La superficie de terminal converge, y Rorqual es la excepción.** Codex, OpenCode y pi ofrecen
   una TUI con comandos declarados en tabla, streaming, diffs y aprobación en pantalla; DSH apostó
   por la web y eliminó la suya. Rorqual ya separó comandos y presentación del bucle (M17.1) y
   añadió streaming, color y formato por tool (M17.2–M17.4), pero sigue sin TUI y sin cola de
   entrada: M17 pide los seams, no una TUI; la TUI sigue en **P16**.

---

## 3. Brechas estructurales

Las tres que cambian cómo está construido el harness. Postergarlas encarece todo lo demás.

### Streaming de la respuesta del modelo (M1)

- **Estado.** Implementada (D125): `Llm.stream?` con deltas de texto y cierre agregado, `run.delta`
  como evento de proceso —nunca persistido—, proveedor OpenAI compatible con ensamblado de tool
  calls partidos y cliente web con texto en vuelo. El transcript no cambia.

- **Problema.** `Llm.complete` devuelve el mensaje entero y el loop lo apunta por turno. El SSE
  publica eventos de ciclo (`run.started`, `run.message`), no deltas, así que el cliente solo ve
  mensajes cerrados: sin latencia percibida baja y sin contabilidad incremental de tokens.
- **Evidencia.** Los cuatro comparados transmiten por streaming y separan el flujo vivo de lo
  durable. DSH publica `agent/assistant-stream` como evento de proceso y guarda el stream compacto
  dentro del mensaje; OpenCode publica eventos `llm.*` durables mientras ejecuta; pi emite eventos
  de run; Codex emite `ResponseEvent` (texto, tool-call y razonamiento) desde su bucle. En Rorqual,
  el loop está en [`agent.ts:23`](../../rorqual/src/agent.ts#L23) y el contrato en
  [`contracts.ts:76`](../../rorqual/src/contracts.ts#L76); el SSE, en
  [`sse.ts`](../../rorqual/src/sse.ts).
- **Propuesta.** Añadir `Llm.stream()` (`AsyncIterable` de deltas con cierre que incluye los tool
  calls), publicar un evento de proceso (`run.delta`, no persistido) y seguir apuntando el mensaje
  final como hoy. Los deltas son transporte; el transcript no cambia en esta entrega.
- **Coste.** Grande: toca `contracts`, `providers`, `agent`, `events`, `sse`, `http`, el cliente web
  y los tests.
- **Riesgos.** Doble fuente de verdad si los deltas se persisten; backpressure en el stream; orden
  entre deltas, `run.message` y resolución de tools; cancelación a mitad de stream.
- **Preguntas.** Q1.
- **Depende de.** M7 (replay) para poder verificar el loop sin red.

### Formato de sesión versionado y con ramas (M2)

- **Estado.** Implementada: `fab94fd` (v1, cabecera con `v`), `ae4b487` (v2, árbol) y **v3** (D124):
  `workspace` y `mode` en la cabecera, migrador 2→3 en memoria y revalidación del modo al abrir.
  Entró antes que M1, como pedía el orden.
- **Problema.** El `.jsonl` no declara versión. Un tipo desconocido manda el archivo a cuarentena,
  que es no destructiva pero es un callejón: cambiar el formato cuesta las sesiones existentes.
  Además la sesión es lineal: no hay fork ni ramas.
- **Evidencia.** Los cuatro versionan y migran. pi guarda un árbol con `id`/`parentId` y migra v1→v3
  automáticamente al cargar; OpenCode usa SQLite con decenas de migraciones y un `fork_boundary`;
  Codex guarda rollouts JSONL con revisión de historial; DSH encadena versiones v0→v4 sin reescribir
  el original. En Rorqual, el formato está en [`sessions.ts:61`](../../rorqual/src/sessions.ts#L61) y
  la auditoría en [`sessions.ts:79`](../../rorqual/src/sessions.ts#L79); la cuarentena es D59 y el
  último cambio de formato, D96.
- **Propuesta.** Dos entregas dentro de la misma mejora: **(a)** cabecera `session` con `v`, lectura
  de una cabecera sin `v` como `v0` y migradores puros `vN → vN+1` en memoria, sin reescribir el
  original; **(b)** `id`/`parentId` por entrada para ramificar, fork y clone, con el mismo lector.
  La cuarentena queda solo para lo ilegible.
- **Coste.** Mediana: (a) es pequeña y (b) añade superficie de store y transporte.
- **Riesgos.** Hay sesiones reales en `.rorqual/sessions`; una migración mal hecha las invalida. El
  árbol cambia la forma de listar, reanudar y exportar.
- **Preguntas.** Q2.
- **Depende de.** M7 para probar que una sesión `v0` sigue abriendo después de migrar.

### Frontera de confianza y modos de ejecución (M3)

- **Estado.** Implementada (D123): contrato de modos por sesión, validación y reporte en el store,
  `shell` sin procesos en `read-only`, postura en [`confianza.md`](../confianza.md) y plan en
  [`fase-8-plan.md`](fase-8-plan.md). La Fase 16 cerró **P9.3** en Linux con `bwrap`
  (D233–D238); macOS queda en **P40** y el backend de contenedor en **P39**.

- **Problema.** El confinamiento de hoy es política (allowlist, roots), no contención. Si la
  allowlist incluye `git` o `node`, el agente escribe dentro del mismo mundo que el harness; no hay
  fence de escritura ni de proceso, y el código que genera el agente no está aislado.
- **Evidencia.** Codex define tres modos (`read-only`, `workspace-write`, `danger-full-access`) y
  los aplica con Seatbelt, bubblewrap/landlock o un sandbox de Windows. DSH hace lo mismo y además
  reporta si la contención fue completa o parcial. pi no tiene sandbox y lo documenta: la frontera
  es el sistema operativo o un contenedor externo. OpenCode confía solo en permisos. En Rorqual la
  política está en [`shell.ts`](../../rorqual/src/capabilities/shell.ts) y en
  [`fs.ts:9`](../../rorqual/src/capabilities/fs.ts#L9).
- **Propuesta.** Separar dos cosas que hoy van juntas: **(a)** un contrato de modos por sesión
  (`read-only`, `workspace-write`, `full`) que declare qué se puede hacer, falle cerrado si no hay
  backend y reporte `full`/`partial`; **(b)** una postura escrita de confianza con un modo
  "contenedor" (ejecutar el harness dentro de Docker o similar) como opción de primera clase. Los
  backends de sistema operativo se implementan por plataforma cuando exista el contrato, no antes.
- **Coste.** Mediana con el contrato y la postura; grande si se implementan backends nativos.
- **Riesgos.** Choca con la portabilidad: un sandbox depende del SO. El diseño debe permitir
  "capacidad no disponible" sin convertirlo en fallo de portabilidad. Un contrato de modos que no
  diga qué queda fuera promete más de lo que da: los artefactos de extensión corren in-process y no
  están sujetos al modo, por decisión del modelo (§14).
- **Preguntas.** Q3 y Q4.
- **Depende de.** M5 (regla de capacidades opcionales).

---

## 4. Mejoras de operación y confianza

### Auditoría durable de aprobaciones y reglas persistentes (M4)

- **Estado.** **M4a y M4b implementadas** (D121, D122): registro `approval` en el `.jsonl`, hook
  `approval.settled`, replay, reglas persistentes por operación exacta, rutas HTTP y comandos de
  CLI. Queda diferido el ámbito `session`.
- **Problema.** Se persiste `{service, operation, reversibility}`, pero no la solicitud de
  aprobación, sus argumentos ni el desenlace. Las transiciones viven solo en el bus
  (`approval.requested` / `approval.resolved`). Tras un reinicio no se puede responder "quién aprobó
  este `run_command` y con qué comando". Tampoco se recuerda una decisión: lo que se aprobó ayer se
  vuelve a preguntar hoy.
- **Evidencia.** Codex clasifica las aprobaciones por categoría (`sandbox_approval`, `rules`,
  `skill_approval`, `request_permissions`, `mcp_elicitations`) y las trata como eventos de la
  sesión. OpenCode guarda las respuestas en una tabla de permisos por proyecto y recurso, y publica
  eventos durables. DSH audita cada solicitud y su desenlace en el log de sesión. En Rorqual, las
  transiciones se publican en [`approval.ts:228`](../../rorqual/src/capabilities/approval.ts#L228) y
  [`approval.ts:146`](../../rorqual/src/capabilities/approval.ts#L146), pero no se escriben.
- **Propuesta.** Dos entregas: **(a)** un registro `approval` en el `.jsonl` (o extender
  `operation`) con `approvalId`, `kind`, `outcome`, `reason` y el resumen del input, más `id@hash` y
  `scope` cuando la operación instala un artefacto (P2 e I9 del modelo), escrito al resolver y
  saltado por el lector; **(b)** reglas persistentes por proyecto y operación (`allow`/`deny`/`ask`)
  que la política consulte antes de preguntar. Los dos últimos campos de (a) son lo que permite atar
  la aprobación a una versión concreta sin otro cambio de formato.
- **Coste.** Pequeña con M2 hecho; mediana con las reglas.
- **Riesgos.** Volumen y datos sensibles en el input (hay que decidir si se guarda completo, el
  resumen o un hash). Una regla persistente mal guardada se convierte en un permiso permanente.
- **Preguntas.** Q5.
- **Depende de.** M2 (recomendado para el registro).

### Portabilidad con capacidades opcionales (M5)

- **Estado.** Implementada (D120). La regla vive en [`platforms/README.md`](../../platforms/README.md);
  cada plataforma declara `xxxCapabilities` y el contrato comprueba que lo declarado es lo
  implementado.
- **Problema.** Las capacidades que faltan (PTY, ripgrep, LSP, MCP, sandbox) se resuelven en la
  industria con binarios dependientes de la plataforma. Rorqual aún no paga ese precio porque no las
  tiene; sin una regla explícita, la primera capacidad urgente romperá `check:no-host` "solo por
  esta vez".
- **Evidencia.** DSH, pi y OpenCode asumen Node; Codex asume un binario por plataforma. Rorqual es
  el único que corre el mismo núcleo en Deno, Node y Bun, y el único con un contrato de conformidad
  por plataforma. Ese contrato ya resuelve el patrón correcto: un puerto por plataforma y una prueba
  por runtime.
- **Propuesta.** Regla escrita: toda capacidad nueva entra por puerto y contrato de plataforma; si
  un runtime no puede, **declara la capacidad no disponible** y el contrato lo verifica. Añadir una
  matriz de capacidades por runtime.
- **Coste.** Pequeña la regla y la matriz; el coste real llega con cada capacidad.
- **Riesgos.** La regla se respeta hasta la primera prisa; conviene un test que la haga cumplir, no
  solo un párrafo.
- **Preguntas.** Q6.
- **Depende de.** Nada. Condiciona M3 y M12.

### Vista de sesión para los transportes (M6)

- **Estado.** Implementada (D126): `SessionView` y `groups()` en el store, `GET /sessions` agrupado
  por workspace, `GET /sessions/:id` servido desde la vista y `service(key)` reducido a escape
  interno. La cuenta explícita de workspace (D119) sigue diferida.

- **Problema.** Los transportes viven en el árbol raíz y leen servicios del árbol de sesión por
  `ManagedSession.service(key)`. Con cinco capacidades es una puerta elegante; con treinta, el
  transporte depende de la forma interna de la composición.
- **Evidencia.** OpenCode es el caso extremo: servidor y clientes separados por un protocolo, un
  único feed SSE codificado una vez y una cola por conexión, e inbox durable para `steer`/`queue`.
  DSH usa proyecciones y remotes tipados. Codex sirve TUI, IDE y SDK desde un app-server JSON-RPC.
  En Rorqual la puerta está en [`contracts.ts:124`](../../rorqual/src/contracts.ts#L124) y la usa
  [`http-sessions.ts`](../../rorqual/src/http-sessions.ts).
- **Propuesta.** Una vista de sesión explícita que el transporte consume: historial, estado del run,
  aprobaciones pendientes, cola de eventos y agrupación por workspace con el estado «sin agrupar».
  `service(key)` queda como escape interno.
- **Coste.** Mediana: toca `contracts`, `sessions`, `http`, `sse` y cliente.
- **Riesgos.** Duplicar estado; la vista debe ser proyección de lo que ya existe, no un segundo
  almacén. La cuenta explícita de pertenencia (D119, diferida) sigue perteneciendo a esta vista: sin
  ella la agrupación se deriva de la cabecera y una ruta reutilizada agrupa historial ajeno. Queda
  declarado como límite, no como comportamiento resuelto.
- **Preguntas.** Q7.
- **Depende de.** M1 y M4, cuando ya se sabe qué necesita el transporte.

### Replay de sesiones grabadas (M7)

- **Estado.** Implementada (`02c7f38`); al cerrarla la suite quedó en 512 tests.
- **Problema.** No hay forma de reproducir una sesión real contra un modelo falso. Tocar prompt,
  loop o formato no tiene red de seguridad más allá de tests unitarios, y el comportamiento no
  determinista no se verifica nunca.
- **Evidencia.** DSH reproduce sesiones grabadas como suite de snapshot; OpenCode guarda eventos
  durables y puede reproducir el log; pi exporta la sesión completa en JSONL y HTML; Codex conserva
  rollouts y los indexa para reanudar y auditar. Rorqual tenía 429 tests y ninguno de replay cuando
  se escribió esta ficha.
- **Propuesta.** Fixture = `.jsonl` real + modelo determinista que devuelve respuestas por turno;
  correr el loop y comparar el `.jsonl` resultante normalizado. Empezar con tres escenarios: tool
  simple, aprobación denegada y extensión instalada.
- **Coste.** Mediana: runner, fixtures y normalizador.
- **Riesgos.** Un golden demasiado rígido convierte cada cambio legítimo en falso positivo; hay que
  normalizar ids, fechas y orden de campos.
- **Preguntas.** Q8.
- **Depende de.** Nada. Debe preceder a M1 y M2.

---

## 5. Capacidades que la comparación vuelve obligatorias

Ya no son "candidatas": los cuatro comparados las tienen y sin ellas el harness no se usa a diario.

### System prompt, instrucciones y contabilidad de tokens (M8)

- **Estado.** Implementada (D127, D128): servicio `prompt` con registro de secciones y contextos,
  instrucciones por `LocalFileSystemPort`, `environmentContextComponent`, `defaultComposition`, uso
  del proveedor en `Message.usage` y servicio `tokenMeter`. El waterfall de ensamblado y el prompt
  forzado quedan en P12.

- **Problema.** No existe rol `system`: el modelo recibe el historial sin instrucciones, sin
  AGENTS.md y sin fecha. Tampoco hay contabilidad de tokens, así que no se puede decidir cuándo
  compactar.
- **Evidencia.** pi persiste el prompt como parches de secciones dentro de la sesión (`sections`,
  `toolsAdded`, `toolsRemoved`), de modo que el replay reconstruye el prompt exacto. DSH tiene un
  registro de secciones y un medidor de tokens. OpenCode compone el prompt por archivos y modelos.
  Codex lo resuelve desde el catálogo del modelo y añade contexto de entorno y fecha en UTC.
- **Propuesta.** Un registro de secciones con nombre y orden, cargador de AGENTS.md/CLAUDE.md,
  contexto de fecha y un medidor de tokens por paso. Persistir las secciones en la sesión como
  parches.
- **Coste.** Mediana.
- **Riesgos.** Un prompt que no se registra rompe el replay; el presupuesto de tokens puede recortar
  instrucciones sin avisar si no se diseña explícito.
- **Preguntas.** Q9.
- **Depende de.** M2 (para persistir secciones) y M7.

### Compactación de contexto (M9)

- **Estado.** Implementada (D129): contrato `CompactionService` con backend por defecto, registro
  `compaction` con `summary` y `firstKeptEntryId`, corte por turno, hooks `context.before_compact` y
  `context.compacted`, `/compact` y `POST /sessions/:id/compact`, y replay del corte. La poda de
  tool results y la compactación asíncrona/nativa quedan en P12.

- **Problema.** La sesión crece sin límite. En cuanto haya herramientas que devuelvan archivos o
  resultados largos, la ventana se llena y el coste por turno se dispara.
- **Evidencia.** pi corta por `keepRecentTokens` y resume ramas al navegar el árbol; DSH combina
  resumen, poda de resultados de tools y offload de imágenes; OpenCode usa resumen rodante con
  buffer del 15 % de la ventana; Codex compacta de forma asíncrona y especulativa con presupuesto de
  tokens.
- **Propuesta.** Empezar por lo mínimo que ya está probado: una entrada de compactación con
  `summary` y `firstKeptEntryId`, disparada por umbral, con `/compact` manual. Después, la poda de
  resultados grandes.
- **Coste.** Grande.
- **Riesgos.** El resumen puede perder información que el modelo necesita; hay que decidir qué se
  preserva y cómo se avisa.
- **Preguntas.** Q10.
- **Depende de.** M1 y M8.

### Escritura y edición de archivos (M10)

- **Estado.** Implementada y corregida (D130/D132): `write_file` y `edit_file` con guarda de versión
  opaca, aprobación por llamada, consulta del modo de ejecución y auditoría irreversible. M10b
  separó el contrato (`FsTarget`/`FsVersion` opacos, `FsBackend`) y bajó el filesystem local a
  `localFileSystemBackend`, con SHA-256 y lock por `targetKey`. `apply_patch`, `mkdir`/`rm`/`mv`,
  binarios y publicación atómica quedan en P13. La revisión plugin-first (D131) deja pendiente la
  descomposición de la política en plugins (**P14**). El plan de M10 está en
  [`fase-10-plan.md`](fase-10-plan.md) y el de M10b, con las decisiones cerradas, en
  [`fase-10b-plan.md`](fase-10b-plan.md).

- **Problema.** El agente solo puede leer. No puede cambiar código, que es la mitad del trabajo para
  el que existe un harness de codificación.
- **Evidencia.** DSH exige leer antes de editar y guarda la versión observada; pi usa `edit` de
  reemplazo exacto con cola de mutaciones; OpenCode aplica `edit`/`patch` con formateadores; Codex
  usa `apply_patch` con gramática propia y registra el delta aunque la aprobación llegue después.
- **Propuesta.** `write` y `edit` con guarda de versión (leer antes de escribir) y auditoría del
  delta; la escritura pasa por M3 para el confinamiento.
- **Coste.** Mediana.
- **Riesgos.** Escrituras parciales sin auditoría; conflictos entre ediciones concurrentes.
- **Preguntas.** Q11.
- **Depende de.** M3 y M4.

### Subagentes (M11)

- **Estado.** **Implementada y cerrada (M11.0–M11.6, D193–D200).** Diseño en
  [`subagentes.md`](../subagentes.md): entregas M11.0–M11.6, decisiones D193–D200 y Q12 respondida.
  Deuda nueva: **P22** (aprobación `ask` de un hijo), **P23** (profundidad configurable), **P24**
  (presets instalables por artefacto), **P25** (`shell`, `web` y extensiones en un preset), **P26**
  (auditoría durable del hijo) y **P27** (modelo y `cwd` por invocación).
- **Problema.** Todo el trabajo ocurre en un solo hilo: no hay delegación ni paralelismo real de
  investigación.
- **Evidencia.** DSH tiene seis backends de subagente; OpenCode incluye un subagente general y
  profundidad máxima configurable; Codex tiene multiagente con mensajes entre agentes. pi decidió no
  tenerlos y lo documenta, así que también es una decisión legítima no hacerlo.
- **Propuesta.** Un subagente en proceso con profundidad máxima 1 y ciclo de vida atado a la sesión
  padre; sin backends externos. El plan añade las precisiones que la evidencia impone: el hijo **no
  amplía autoridad** (contención y aprobación se heredan, con techo y leyendo la política viva),
  **no hay sandboxing** en esta entrega, porque un hijo en proceso no crea frontera nueva, la
  capacidad vive en una entrada **opt-in** para no cambiar la superficie de los perfiles existentes,
  y cada preset monta en el árbol del hijo las capacidades que autorizan en su propio servicio —v1:
  `fs`— para que decidan con `approval` del hijo; `shell`, `web` y extensiones quedan como **P25**,
  igual que la auditoría (**P26**).
- **Coste.** Grande.
- **Riesgos.** Coste de tokens y sesiones huérfanas; el modelo puede delegar en bucle; que el hijo
  escale privilegio por composición, que es lo que el techo del resolvedor impide; y que una tool
  heredada autorice fuera del seam, que el resolvedor rechaza al resolver.
- **Preguntas.** Q12, respondida en [`subagentes.md`](../subagentes.md#11-preguntas-abiertas):
  profundidad fija en 1.
- **Depende de.** M1, M6 y M9.

### MCP y descubrimiento de tools (M12)

- **Estado.** **Implementada y cerrada** (D133–D136): cliente MCP por stdio y HTTP, tools por sesión
  con aprobación por llamada, contención y exposición diferida. El diseño y las decisiones están en
  [`fase-11-plan.md`](fase-11-plan.md); la reconexión, los recursos, OAuth y el SDK como
  oráculo de pruebas quedan en **P15**.
- **Problema.** El agente solo tiene las tools que el harness compila; no puede usar el ecosistema
  MCP.
- **Evidencia.** Los cuatro comparados tienen MCP. pi y Codex además no declaran todas las tools: pi
  las descubre por búsqueda BM25 y las expone por modos; Codex usa `ToolExposure` con cuatro modos y
  un `tool_search`.
- **Propuesta.** Cliente MCP con transporte stdio y HTTP, tools con nombre de servidor y una
  política de exposición (directa o diferida) desde el principio, para no rehacer el registro
  después.
- **Coste.** Mediana.
- **Riesgos.** Un servidor MCP es código de terceros con acceso a tools; hay que decidir si pasa por
  aprobación.
- **Preguntas.** Q13, respondida en el plan de M12.
- **Depende de.** M5 (capacidad opcional) y M4 (aprobar tools externas).

### Lanzador y modos de arranque (M15)

- **Estado.** **Implementada y cerrada** (D137–D140): lanzador host-free en `launcher/`, arneses
  `@rorqual/harness-{deno,node,bun}` con sus bins, modos `repl`, `serve` y `serve --ui` (este último
  retirado por M18: hoy es `web`), contrato de modos (11/11/11 al cerrar; hoy 20/20/20) y los
  ejemplos duplicados retirados. Después del cierre se añadió el modo `ask` como extensión (D147),
  con el puerto `TerminalPort` en el harness y la deuda **P18**. La deuda de arranque es **P16**. No
  viene de la comparación: viene del estado de los entrypoints —tres formas por runtime, con el
  árbol raíz repetido en cada una.
- **Problema.** El modo de arranque no tiene nombre ni lugar: es el archivo que se ejecuta. `repl`,
  `serve` y el servidor de assets se escriben una vez por plataforma, y añadir una TUI o ACP exige
  tres archivos nuevos.
- **Evidencia.** DSH redujo su lanzador a un binario con perfiles: `dsh <nombre>` elige la
  composición, el lanzador interpreta solo sus flags y entrega el resto al modo
  ([`apps/cli/src/args.ts`](../../research/deepseek-harness/apps/cli/src/args.ts)). Un despliegue
  cambia de composición por bundle, no por binario
  ([`packages/bundle/acp-app/README.md`](../../research/deepseek-harness/packages/bundle/acp-app/README.md)).
  En Rorqual, antes de M15.2, `platforms/*/examples/` repetía el árbol raíz en cada forma; hoy lo
  monta el lanzador y cada host aporta su bin.
- **Propuesta.** Un lanzador host-free con la selección como dato, la composición registrada en
  código y el driver por host; `repl` y `serve` (con `--ui`, hoy `web`) como modos; tres arneses
  `@rorqual/harness-*` con su registro y su bin. Ver [`lanzador.md`](../lanzador.md) §5 y §9.
- **Coste.** Pequeña el núcleo; mediana con los tres arneses y la migración de los ejemplos.
- **Riesgos.** Que `--show` o el perfil prometan más de lo que el lanzador sabe; duplicación
  mientras conviven ejemplos y bins.
- **Preguntas.** Las de la §16 de [`lanzador.md`](../lanzador.md); ninguna `Q` de este documento.
- **Relación.** Es el huésped de M13: el perfil aporta una fuente de selección, no un arranque
  propio. No depende de M13 y conviene antes; no la bloquea.
- **Depende de.** Nada.

### Perfiles de despliegue (M13)

- **Estado.** **Implementada y cerrada** (D141–D146): el home de D117, el perfil como fuente de
  selección con `Selection` v2, las composiciones registradas y la composición `capabilities`, según
  [`fase-13-plan.md`](fase-13-plan.md). La deuda de perfiles es **P17**; la parte de
  artefactos es M14.
- **Problema.** La composición es código: cambiar qué corre exige recompilar o reescribir el
  entrypoint.
- **Evidencia.** DSH tiene perfiles, bundles y parches en capas; Codex tiene `config.toml` por capas
  con perfiles con nombre; OpenCode tiene `opencode.json` con precedencia por proyecto. pi usa
  settings sin perfiles, que también es una opción.
- **Propuesta.** Un archivo de perfil que seleccione componentes y capacidades, encima de la
  composición que ya existe; nunca como fuente de verdad del código.
- **Coste.** Mediana.
- **Riesgos.** Que el YAML sustituya al código y se pierda la auditabilidad de la composición
  explícita.
- **Preguntas.** Q14.
- **Relación.** [`modelo-extensiones.md`](../modelo-extensiones.md) desarrolla esta mejora y responde
  Q14: el perfil selecciona una composición registrada en código y fija opciones por capacidad; no
  añade ni retira capacidades. El perfil vive en el home del harness (D117), no en el workspace. El
  lanzador (M15) es su huésped: M13 aporta una fuente de selección, no un arranque propio.
- **Depende de.** M6 y M3.

### Extensiones declarativas por perfil (M14, cerrada)

- **Estado.** **Cerrada**, y redefinida por M16.1. El perfil es la unidad de despliegue: índice con
  `scope` e `intent` (M14.1, D148), validación del `intent` (M14.2, D118), instanciación por sesión
  (M14.3, S1), instalación con aprobación durable (M14.6, D150), modo `profile` (M14.7), descriptor
  con rango de `harness` (M14.8), retirada (M14.9), formato `source`/`bundle` (M14.10) y cierre sin
  kit de autoría (M14.14, D155). La generación, el snapshot y la reproducción que M14 añadió encima
  **se retiraron en M16.1** (D158, D162): el perfil vigente es la verdad y la sesión solo instancia.
- **Problema.** Las extensiones solo existían por sesión: el agente las instalaba desde la sesión y
  vivían en el store de esa sesión. No había forma de declarar un conjunto de extensiones para todos
  los proyectos, ni de aprobarlo una vez y montarlo en cada sesión.
- **Evidencia.** La comparación de los cuatro harness está en el modelo (§12 y apéndice A): DSH
  propaga en vivo porque comparte árbol; Claude Code carga al inicio y recarga por comando; pi
  reemplaza el runtime del proceso; OpenCode cambia en la siguiente activación.
- **Propuesta.** Índice con `scope` e `intent`, factory por ámbito, descriptor de publicación y un
  canal de instalación fuera de la sesión. El orden de los pasos está en el apéndice B del modelo.
- **Coste.** Grande: tocó contratos, los tres stores de plataforma, el host de sesión, el formato de
  sesión y la suite.
- **Riesgos.** El código corre in-process: sin M3 no hay contención (§14 del modelo). Sin M4 la
  aprobación no queda atada a `id@hash` (P2 e I9). Y un artefacto no hereda privilegios: usa las
  capacidades por sus servicios.
- **Preguntas.** Las de la §15 del modelo, que no se duplican aquí.
- **Depende de.** M13 (declaración), M4 (aprobación durable) y M5 (capacidad opcional).
- **Sigue.** M16: tools del agente con aprobación por `(perfil, hash)` (M16.2, hecho), builder
  determinista (M16.3) y composición Creator (M16.4). Ver
  [`fase-14-plan.md`](fase-14-plan.md).

### REPL extensible por plugins: comandos, presentación y tools (M17)

- **Estado.** **En curso.** Entrega (a) hecha en **M17.1** (D174–D175); de la entrega (b) están
  hechos el **streaming del texto en vuelo** (M17.2, D176), el **color ANSI** (M17.3, D177) y el
  **formato por tool** (M17.4, D178), y quedan el markdown, tres comandos y la cola de entrada. Nace
  de revisar la superficie de `repl` (M15) contra la directriz plugin-first (D131) y de compararla
  con las TUI de Codex, OpenCode y pi. DSH queda fuera de la comparación de terminal: su TUI se
  eliminó y la interacción vive en la web.
- **Hecho (M17.1).** `commands` y `presenter` son keys de `Services`; `coreCommandsComponent`
  registra los diecinueve built-ins en una tabla, `/help` se deriva de ella y `requires` se
  comprueba al despachar; `RootOptions.plugins` monta componentes raíz; el presenter por defecto
  conserva la paridad con M15 y uno montado lo sustituye; el bucle de
  [`cli.ts`](../../rorqual/src/cli.ts) ya no conoce ningún comando ni imprime eventos. Queda la entrega
  (b).
- **Hecho (M17.2–M17.3).** `OutputPort.write` pinta el texto en vuelo (`run.delta`) solo con
  terminal interactivo, sin duplicar el mensaje final; `repl` recibe `terminal` y `ansi.ts` colorea
  prefijo, tool, estado, aprobación y prompt, con `NO_COLOR`/`TERM=dumb` y sin ANSI en tuberías.
  Ambos respetan la paridad de la salida no interactiva.
- **Hecho (M17.4).** `tool-view.ts` da formato a `read_file`, `write_file`, `edit_file` y
  `run_command` como cabecera más cuerpo: `read_file README.md` y `326 lines · 12.1 KiB`; escritura
  con diff (`updated · 614 B · +2 -1`); comando con `exit 0`/`exit ≠ 0` y su salida. La paleta sigue
  siendo del presenter (D177) y el saneado quita ANSI y controles de la salida de las tools. Solo
  con terminal interactivo (D178); sin él, `Tool call:`/`Tool result:` no cambian.
- **Hecho (aprobaciones del REPL).** `/approve` y `/deny` ya no piden el id: contestan la última
  solicitud anunciada, y el REPL añade un prompt modal `y`/`n`/`a` como el de `apt`. Comandos y
  prompt comparten la resolución (`resolveApproval`), una línea que no es respuesta vuelve a pedir
  la decisión en vez de arrancar un run, y `/quit` y Ctrl-C cancelan la aprobación pendiente. Para
  eso `run_command` y `http_fetch` reenvían la señal de aborto al servicio; antes la perdían y el
  cierre esperaba el plazo de cinco minutos de la solicitud. El marcador (`>` o `y/n/a>`) llega por
  un `write` opcional que solo aporta un host interactivo, y el texto en vuelo por `output.write`
  (M17.2), que también es interactivo. Los tres hosts montan el almacén de reglas sobre
  `layout.rules` (`<home>/rules` por defecto; `<workspace>/.rorqual/rules` con `--local`), así que
  `a` ya está disponible en `repl`.
- **Problema.** El modo `repl` funciona, pero no se puede extender sin editar el núcleo.
  [`cli.ts`](../../rorqual/src/cli.ts) mezcla bucle de entrada, despacho de diecinueve comandos y
  presentación en un archivo; `/help` es una cadena literal y el formato de resultados —prefijos y
  truncado a 500 caracteres— está fijo. De ahí cuatro consecuencias visibles: la CLI **ignoraba
  `run.delta`** aunque el evento existe y el cliente web lo pinta (resuelto en M17.2); **no se puede
  añadir un comando** sin tocar el núcleo, y un artefacto de perfil tampoco puede; **no hay formato
  por tool** (resuelto en M17.4); y el REPL **anuncia comandos que la composición no monta**
  (`/approve` y `/rules` sin `approval`). Es la misma desviación que **P14** registra para `fs`:
  contrato, política y presentación en un módulo.
- **Evidencia.** Codex declara 65 comandos en un enum con `description()` y visibilidad condicionada
  ([`slash_command.rs`](../../research/codex/codex-rs/tui/src/slash_command.rs)) y los despacha aparte,
  con streaming markdown y overlay de aprobación. OpenCode usa comandos con `slash.name`/aliases y
  "queueable" en el registro, pestañas de sesión y panel Allow once / Always allow / Reject. pi
  tiene `BUILTIN_SLASH_COMMANDS` como tabla y footer con tokens y coste. DSH conserva `ctx.commands`
  (seis comandos) pero **ningún adaptador de terminal lo consume**: un registro sin consumidor no es
  una superficie. En Rorqual, `run.delta` ya se publica ([`runs.ts`](../../rorqual/src/runs.ts)) y el
  cliente web lo reduce ([`streaming.js`](../../web/lib/streaming.js)). Antes de M17, `Services` no
  tenía `commands` ni `presenter`, `RootOptions` no admitía componentes raíz y el checklist de
  [`plugin-first.md`](../plugin-first.md) fallaba en los puntos 5 (presentación) y 8 (seams); M17.1 los
  cerró.
- **Propuesta.** Dos entregas, sin dependencias nuevas ni puertos de plataforma: **(a) Seams — hecha
  (M17.1).** `RootOptions.plugins` para componentes raíz; key `commands` en `Services` con un
  `coreCommandsComponent` que mueve los diecinueve built-ins, deriva `/help` de la tabla (con
  `requires`) y resuelve nombres por prefijo; key `presenter` con un presenter por defecto de
  **paridad exacta** con la salida actual. **(b) Features — en curso.** Streaming de `run.delta` con
  `output.write` y color ANSI con `terminal`, **hechos** (M17.2–M17.3, D176–D177); formato por tool
  **hecho** (M17.4, D178), con la gramática de cabecera y cuerpo y su presupuesto de recorte. Quedan
  `/export`, `/status` y `/approvals` como comandos, markdown incremental en el presenter y cola de
  entrada cuando hay un run, con aviso de `/cancel`. Los **artefactos de perfil siguen aportando
  solo tools**: se montan por sesión (S1/S3 de [`modelo-extensiones.md`](../modelo-extensiones.md)), no
  alcanzan `cli` ni la salida, y un comando afecta a la CLI entera; no es una unidad por perfil
  (Q16). **Fuera de alcance:** TUI (sigue en P16), puerto `interrupt` (Ctrl-C sigue saliendo; el run
  se cancela al cerrar y `/cancel` es el camino explícito) y montar `fs`/`shell`/`web`/MCP en los
  hosts (es M10/M12 y composición, no plugin).
- **Coste.** Mediana: la primera entrega —hecha— fueron contratos y dos componentes de núcleo
  (comandos y presenter de paridad, con test de paridad); la segunda es el presenter enriquecido,
  tres comandos y el puerto de escritura.
- **Riesgos.** Que el presenter rompa pipes y CI: paridad obligatoria, streaming y color solo en
  interactivo. Que un registro de comandos por sesión (Q16) añada una segunda fuente de verdad: D174
  lo deja en la raíz. Y que un artefacto se acople a `commands` cuando el montaje en contexto de
  perfil no existe (S3): no se promete. El despacho viejo se retiró en M17.1; no conviven dos.
- **Preguntas.** Q16 y Q17, respondidas por D174.
- **Relación.** Aplica D131 al REPL como P14 a `fs` y como M16 al despliegue. Continúa M15 (lanzador
  y modos), usa M1 (deltas, hecha) y M6 (vista de sesión, hecha), y deja el camino de tools a
  M13/M14. No compite con P16: si llega una TUI, reutiliza el presenter y los comandos.
- **Depende de.** M1 y M6, ambas hechas. Nada más.

### ACP como transporte de editores (M21)

- **Estado.** **Cerrada.** M21.1–M21.6 hechas (D184–D192): el modo `acp` y el plugin de transporte
  —`rorqual/src/acp/` y [`launcher/src/modes/acp.ts`](../../launcher/src/modes/acp.ts)—, con
  `deno task verify` en 0 y el smoke `deno task smoke:acp`. Tools y diffs (M21.4) se validaron contra
  un editor real; `available_commands_update` quedó descartado. Ficha y plan en
  [`modo-acp.md`](../modo-acp.md). Sale de «sin ficha todavía», donde estaba junto a `execpolicy`, la
  aprobación de red por host, la ejecución de código del modelo y el PTY. La comparación ya la
  marcaba como carencia frente a DSH y OpenCode, y el lanzador la anticipó como modo futuro
  ([`lanzador.md`](../lanzador.md#L17), §6).
- **Problema.** Rorqual no puede ser el proceso hijo que arranca un editor: sus transportes son
  HTTP/SSE (`serve`/`web`) y terminal (`repl`). Un editor no puede mostrar sesiones, streaming,
  tools ni aprobaciones. No falta protocolo: falta el modo.
- **Evidencia.** El harness ya es neutral al transporte —las superficies de `serve` viven en el
  harness y hablan con `sessionStore`, `runManager`, `events` y el `approval` de cada sesión
  ([`http-sessions.ts`](../../rorqual/src/http-sessions.ts#L1), [`sse.ts`](../../rorqual/src/sse.ts#L1))—
  y el framing JSON-RPC por líneas ya existe para MCP
  ([`mcp-jsonrpc.ts`](../../rorqual/src/mcp-jsonrpc.ts#L146)). `StdinPort` y `OutputPort` ya son de
  líneas, que es exactamente lo que pide ACP. DSH publica un servidor ACP con `session/new`,
  `session/list`, `session/resume`, `session/close`, `prompt`, `cancel`, `update` y
  `request_permission`
  ([`packages/acp/acp`](../../research/deepseek-harness/packages/acp/acp/README.md)).
- **Propuesta.** Un modo `acp` del lanzador (~100 líneas) y un plugin de transporte en el harness
  (`rorqual/src/acp/`) que habla ACP v1 estable sobre `stdin`/`stdout`, sin HTTP y sin token. Cada
  método mapea a un servicio existente; el plan fija el subconjunto, las siete invariantes del modo
  y las entregas M21.0–M21.6. Fuera de v1: `loadSession` (existe en el protocolo, pero exige
  reenviar el historial), `fork` (no existe en ACP v1), `systemPrompt` (se rechaza con
  `invalid_params`), MCP del cliente, `cwd` por sesión, `modes` y `configOptions`. El Anexo A del
  plan evalúa, como hipótesis, empezar desde el nivel 3.
- **Coste.** Mediana. 3–4 días para un hito usable (protocolo + permisos) y 6–10 días para la
  superficie completa con tests. El modo es barato; el trabajo es la proyección de eventos y la
  correlación de aprobaciones.
- **Riesgos.** Que algo escriba en `stdout` y rompa el protocolo (mitigado con un puerto
  `diagnostics` que cubre también al lanzador, y una prueba de pureza); que el editor espere un
  `cwd` libre y el proceso solo tenga uno; que el texto del turno se duplique por emitir `run.delta`
  y el mensaje final; y que la deriva del protocolo al implementarlo a mano rompa la
  interoperabilidad.
- **Preguntas.** Las seis de la §11 del plan, respondidas en **D184** (`cwd`, ubicación y forma de
  plugin), **D185** (`diagnostics` y plazo de aprobación) y **D186** (protocolo propio y
  `loadSession` fuera de v1). No consumen numeración `Q`.
- **Relación.** Aplica D179/D182 al `stdio`: el transporte es un plugin del harness y el modo es una
  entrada del lanzador. Usa M6 (vista de sesión), M4 (aprobación y reglas) y M1 (deltas), todas
  hechas. No compite con M17: ACP no monta `cli` ni presenter. No depende del nivel 3 y no lo
  compromete (Anexo A).
- **Depende de.** Nada. M21.6 opcional depende de decidir el replay de historial.

### Markdown en los mensajes del cliente web (M22)

- **Estado.** **Hecha (D183).** Plan en [`markdown-cliente-web.md`](../markdown-cliente-web.md): vendor
  con procedencia, mapper con 23 pruebas puras, enganche en `app.js` y estilos. El sellado por
  bloques durante el streaming (2b) queda como incremento futuro, no como entrega.
- **Problema.** El cliente pinta cada mensaje como texto literal —`text` va a `textContent` en
  [`web/app.js`](../../web/app.js#L591), `:598`, `:605` y `:621`—, así que no hay párrafos, listas,
  énfasis ni bloques de código. La comparación lo marca como
  `Markdown ❌ textContent, texto
  literal`
  (comparativa-modo-web.md, documento histórico que ya no está en `research/`) y como la primera
  brecha visible de producto (la misma comparativa). No es
  una decisión tomada: es lo que quedó del cliente básico de M19.1 (D181).
- **Evidencia.** `marked@18.2.0` se verificó antes de decidir: su `lexer` entrega tokens anidados y
  el módulo no usa DOM, `innerHTML` ni `eval` (50.508 B, MIT, sin dependencias); su `parse` **no
  sanea** —`<img onerror>` y `href="javascript:"` pasan tal cual—, así que se descarta la vía
  `parse` → `innerHTML`.
- **Propuesta.** Vendorizar marked **solo por `lexer`**, con procedencia registrada (versión,
  sha256, licencia) según [`modelo-extensiones.md`](../modelo-extensiones.md) §7, y escribir el mapper
  a nodos en `web/lib/markdown.js`. Render al cerrar el mensaje (opción 1); el sellado por bloques
  (opción 2b) queda como incremento posterior. Sin cambios de servidor ni de contrato.
- **Coste.** ~1 día y +50 KB de cliente; nada en `package.json`.
- **Riesgos.** Acoplamiento a la forma de tokens (mitigado con versión exacta y un fixture en las
  pruebas del mapper); que el smoke no vea imports de segundo nivel (el mapper es un módulo único);
  y el peso sin caché, irrelevante en loopback.
- **Preguntas.** Ninguna abierta. Revertir a parser propio es una decisión nueva que solo cambia
  `web/lib/markdown.js`: el resto del plan no se mueve.
- **Relación.** Continúa D180/D181 (el cliente es producto, no roster de plugins) y el P0 #2 de la
  comparación. No compite con M17: el markdown incremental del REPL es otro presenter y no comparte
  código.
- **Depende de.** Nada.

### MCP por sesión (M23)

- **Estado.** **Implementada (D188–D190).** Plan en [`mcp-por-sesion.md`](../mcp-por-sesion.md). Nace
  de integrar M21 con un editor: Zed reenvía sus servidores MCP en cada alta y D187 los ignoraba.
- **Problema.** La conexión MCP se monta una vez por proceso con una lista decidida en código, así
  que un servidor que llega con la sesión no tenía dónde vivir: o se ignoraba, o rompía el alta.
- **Evidencia.** DSH monta MCP por sesión y valida comando, argumentos y entorno antes de
  publicarla; los clientes ACP reenvían sus servidores en `session/new`. En Rorqual el catálogo era
  del árbol raíz ([`mcp.ts`](../../rorqual/src/capabilities/mcp.ts#L14)) y las tools sí eran por
  sesión.
- **Propuesta.** `SessionMcpServer` en el alta y la apertura, `SessionConfig` sin persistencia,
  `mcpSessionComponent` con catálogo propio y `optional: true`, y `--client-mcp` como decisión del
  despliegue en `acp`.
- **Coste.** Mediana: store, composición, capacidad nueva, tres arneses y el mapeo de ACP.
- **Riesgos.** Ejecutar un proceso que elige el cliente; por eso el flag es explícito y cada llamada
  sigue pasando por aprobación. Sin persistencia, reabrir una sesión sin el cliente deja la sesión
  sin MCP, que es el comportamiento correcto pero hay que documentarlo.
- **Preguntas.** Ninguna abierta; las tres decisiones están en el log. Queda `http` cuando
  `mcpCapabilities.http` se anuncie.
- **Depende de.** M12 (cliente MCP) y M21 (ACP), ambas hechas.

### Skills conforme a Agent Skills (M24)

- **Estado.** **Implementada (D228–D232).** Plan en
  [`fase-15-plan.md`](fase-15-plan.md), entregas M24.1–M24.4. Rorqual consume el estándar
  como **cliente**: descubre, anuncia y activa las skills de otros clientes sin conversión, y no
  publica skills ni un registro.
- **Problema.** M8 implementó las instrucciones (`AGENTS.md`/`CLAUDE.md`) y M12.3 la exposición
  diferida de tools; skills quedó fuera de las dos. Era uno de los tres huecos que comparten los
  cuatro harnesses de referencia, y la tabla de §2 lo marcaba en rojo desde octubre de 2026.
- **Evidencia.** DSH, pi, OpenCode y Codex tienen skills; pi exige confianza para las del proyecto,
  OpenCode pide permiso al activar, Codex mantiene deshabilitada una capa de proyecto y DSH y Hermes
  no gatean. La convención cross-client es `.agents/skills`, y el formato es el de la especificación
  [Agent Skills](https://agentskills.io/specification).
- **Decisión.** Capacidad de **contexto** con puerto opcional —no artefacto de perfil: una skill es
  dato, no código—; raíces de proyecto con frontera en `.git` más raíces de usuario, con precedencia
  explícita; id = nombre del directorio; catálogo de `name` y `description` en la sección 200 del
  prompt; activación con `load_skill` (`seam`, sin aprobación); `allowed-tools` se conserva y **no**
  se aplica; compactación con marcador de recarga en el resumen.
- **Coste.** Pequeña: ~1.200 líneas de producción y ~840 de pruebas, sin dependencias nuevas.
- **Riesgos.** El parser es el riesgo mayor (subconjunto documentado, con diagnóstico en cada
  omisión); inyección en el catálogo (escapado XML y efectos bajo aprobación); crecimiento del
  contexto (`maxSkills`, bytes y recorte); barrido de rutas (frontera `.git`); symlinks (aceptado, la
  contención es del backend); catálogo obsoleto sin watcher (P31); scripts de skill (P34).
- **Preguntas.** Q18–Q21, respondidas en §9.
- **Relación.** Abre **P31–P34**. Se apoya en D127 (secciones del prompt) y en la contención de `fs`.
- **Depende de.** Nada.

### Deuda que abre M24 (P31–P34)

**P31 — Recarga en caliente de skills.**
- **Problema.** Sin watcher, una skill nueva no aparece hasta `/skills reload` o hasta abrir otra
  sesión; el catálogo es una foto del montaje o de la última recarga explícita.
- **Hoy.** `reload()` y el comando existen; el cuerpo se relee en cada activación, así que una
  edición del cuerpo sí se ve. La sección se refresca en el turno siguiente.
- **Qué falta.** Observar las raíces con un puerto que no existe —`readDir` no notifica— y refrescar
  sin intervención. El estándar lo recomienda y ningún harness del corpus lo resuelve igual.

**P32 — Confianza de proyecto y activación aprobada.**
- **Problema.** Rorqual no tiene noción de «workspace confiable»: descubrir una skill no ejecuta
  nada, así que no hay gate, igual que con `AGENTS.md`. Codex deshabilita la capa de proyecto y pi
  pide confianza; OpenCode pide permiso al activar.
- **Qué falta.** Un `skills.requireTrust` de composición y/o un `kind: "skill.load"` en la tabla de
  política, para cuando exista una noción de confianza. La invariante de D230 no cambia.

**P33 — Protección del cuerpo en la compactación.**
- **Problema.** El catálogo sobrevive porque es una sección `system`, pero el cuerpo es un tool result
  normal y puede quedar resumido a mitad de tarea.
- **Hoy.** La sección incluye la instrucción de recargar y el resumen gana `## Loaded Skills` con los
  nombres activados; recargar es barato e idempotente.
- **Qué falta.** Una exención por nombre de tool en el corte, al estilo de Kilo, si la evidencia
  muestra degradación real.

**P34 — Providers remotos, empaquetados y scripts.**
- **Problema.** Una skill de usuario con `scripts/` no puede ejecutarlos: `run_command` exige `cwd`
  dentro de `cwdRoots`, y sus recursos tampoco son legibles con `read_file`.
- **Hoy.** `compatibility` es el sitio donde la skill lo declara y la guía lo explica.
- **Qué falta.** Raíces por URL, skills empaquetadas como assets del despliegue y un runtime para los
  scripts. `SkillsService` ya tiene la forma para admitirlos sin tocar al consumidor.

### Deuda que abre la Fase 16 (P35–P40)

La Fase 16 cierra **P9.3** para Linux: el sandbox de procesos contiene los efectos de archivo de
`shell` con `bwrap`, el host lo prueba al arrancar y sin backend el modo falla cerrado. Lo que queda
fuera se abre como deuda con decisión propia, no como una rama del backend.

**P35 — Contención de red.**
- **Problema.** El proceso conserva la red del host: un comando puede hablar con cualquier destino y
  exfiltrar lo que leyó. D235 dejó la red fuera de la v1 a propósito.
- **Opciones.** `--unshare-net` (aislado total, rompe el proveedor del modelo y cualquier descarga),
  allowlist por proxy autenticado (Kilo) o un backend de contenedor con política de red (pi; ver
  **P39**). Cada una tiene coste de producto y un agujero distinto.
- **Qué falta.** Decidir el caso de uso antes de construir: el proxy con SNI y DNS del lado
  confiable no es una tarde de trabajo.

**P36 — Contención de lecturas.**
- **Problema.** `shell` sigue leyendo todo el sistema y `fs` acota por roots; si el objetivo es la
  exfiltración, el eje que falta es un perfil de lecturas o reglas de `deny-read`.
- **Qué falta.** Un perfil que monte solo lo necesario (raíces del `fs` más lo que el comando
  declare) o reglas de lectura del backend. Cambia la compatibilidad de las herramientas.

**P37 — Backend de Windows.**
- **Problema.** No hay jaula: AppContainer, token restringido o Job Object exigen un helper nativo
  que JSR no publica. El probe del host declara la ausencia y `workspace-write` falla cerrado.
- **Qué falta.** El helper, su build por arquitectura y el empaquetado de **P38**.

**P38 — Empaquetado de binarios y fallback Landlock.**
- **Problema.** Hoy `bwrap` es un binario del sistema: un host que no lo tenga —o que no permita
  namespaces de usuario— no tiene sandbox. Landlock no necesita privilegios y sería el fallback
  natural.
- **Qué falta.** Bundle con hash por plataforma o un launcher Landlock; los dos son binarios nativos
  y un release que el registro no publica hoy.

**P39 — Backend de contenedor (Docker/Podman).**
- **Problema.** `workspace-write` contiene los efectos de archivo de `shell` con `bwrap`, pero el
  proceso conserva la red del host (**P35**) y puede leer todo el sistema (**P36**). Un contenedor
  por comando cierra los dos de paso: la imagen es el rootfs visible, `--network=none` corta la red
  y el workspace se monta como única escritura.
- **Hoy.** Nada: el contenedor está documentado como postura externa
  ([`confianza.md`](../confianza.md) §4), no como backend. El contrato ya admite el caso sin tocar el
  núcleo: es `argv` + probe + firmas (`SandboxBackend`).
- **Spike (noviembre de 2026, host de desarrollo).** Docker 29.10 con `debian:bookworm-slim` en
  caché: ~330 ms por comando con imagen caliente (~5–10 ms con `bwrap`); la escritura fuera da el
  mismo dialecto EROFS (`Read-only file system`); `--user 1000:1000` escribe con el uid del host;
  `--network=none` funciona y no afecta al LLM, que es in-process; SIGTERM al cliente detiene el
  contenedor y **SIGKILL lo deja vivo**; la imagen slim no trae `git`, `rg` ni `python3`.
- **De dónde salen los 330 ms.** En el mismo host: `docker version` 22 ms (CLI↔daemon), `docker ps`
  17 ms, `create` 89–154 ms (overlay2, cgroups v2/systemd, netns), `start -a` 275–307 ms (runc,
  montajes, arranque y desmontaje), `rm` 26–29 ms; `docker exec` en un contenedor caliente 62–65 ms;
  `bwrap` 7–9 ms. El coste es el **ciclo de vida completo** —crear, arrancar, desmontar—, no el CLI;
  por eso reutilizar un contenedor por sesión con `exec` baja a ~60 ms, a cambio de compartir estado
  y árbol de procesos. `--network=none` es más barato que la red por defecto (sin veth ni iptables).
- **Cómo lo hacen los otros.** Ninguno del corpus crea un contenedor por comando: DSH, Kilo, Codex
  (`external-sandbox` asume que ya estás dentro) y Autolith hacen sandbox de SO **por comando**; pi
  corre **todo el proceso** en Docker o manda las tools a una microVM Gondolin; Hermes usa un
  contenedor **por agente/sesión** (`docker run -d … sleep infinity` + `docker exec`, con reaper y
  proxy de egreso). El contenedor por comando es la forma menos común y la más cara.
- **Propuesta.** `containerBackend` en `@rorqual/sandbox` (`docker` o `podman`; imagen por digest;
  `network: "none" | "host"`), probe con `image inspect` + `run --pull=never … true`, perfil
  `--rm --init --read-only --tmpfs /tmp --user uid:gid -v raíz:raíz… -w cwd`, firma EROFS. Selección
  opt-in en los hosts (`RORQUAL_SANDBOX=container`, `RORQUAL_CONTAINER_IMAGE`); `bwrap` sigue el
  default de Linux. El reporte diría `full` para efectos de archivo y documentaría el alcance extra
  (lecturas y red) en vez de fingir que el modo lo promete. **La primera decisión es la forma**: un
  contenedor por comando encaja en el contrato actual pero paga el ciclo completo; un contenedor
  por sesión con `exec` es lo que hace Hermes y baja a ~60 ms, pero pide un seam de **entorno de
  ejecución** con ciclo de vida, no un `SandboxBackend` puro.
- **Decisiones que exige.** Limpieza al abortar (`--cidfile` + `rm -f`, o un gancho de limpieza en
  el contrato del runner); imagen de sandbox del despliegue con las herramientas de la allowlist;
  Podman rootless como postura recomendada (el socket de Docker es root-equivalente); qué hace el
  backend cuando la imagen no trae la herramienta (fallo del comando, no denegación).
- **Coste.** Dos o tres entregas, ~400–600 líneas de backend más tests, smoke y documentación; sin
  cambios de núcleo.
- **Riesgos.** Latencia por comando; `HOME`/cachés escribibles (git, npm, deno), SELinux y `.git`
  escribible (Q2); el socket da poder de root al proceso del harness, y los artefactos in-process
  quedan fuera igual (D216).
- **Depende de.** Nada del núcleo; conviene después de cerrar la Fase 16.
- **Estudio.** La matriz de granularidad, las mediciones completas, la postura de seguridad y los
  experimentos pendientes están en [`mejoras/contenedores.md`](../mejoras/contenedores.md); es un
  estudio, no un plan.

**P40 — Seatbelt funcional en macOS.**
- **Problema.** `sandbox/src/seatbelt.ts` existe con el contrato, el perfil `(deny default)` y el
  probe, pero **no se verificó en un Mac real y ningún host lo monta**. `probeSandbox` devuelve el
  veredicto cerrado en darwin y `workspace-write` falla cerrado con el motivo.
- **Hoy.** El arnés de macOS sigue sin sandbox; `full` funciona como siempre y el arranque con
  `workspace-write` dice qué falta.
- **Qué falta.** Verificar el perfil en macOS (escritura dentro y fuera, herramientas reales),
  ajustar `mach-lookup` y `sysctl`, fijar el locale de las firmas de denegación —no hay `--setenv`—,
  conectar `probeSandbox` al backend y correr `smoke:containment` en darwin (manual, sin CI).
  **Q4** también se decide aquí: sin Job Object, el *reaping* de descendientes es más débil; si el
  perfil no cubre el árbol, el grado baja a `partial` y se documenta.

### Deuda que abre el cierre de decisiones del nivel 3 (P28–P30)

[`nivel-3.md`](../nivel-3.md) cerró sus 24 decisiones y sus cuatro preguntas residuales en **D201–D225**.
Tres deudas salen de ahí; las tres están **fuera del plan del nivel 3** y ninguna lo bloquea.

**P28 — Contención de artefactos por WASM.**
- **Problema.** Un artefacto corre in-process con el poder del proceso, y D216 aceptó ese privilegio y
  lo declaró en la tarjeta en lugar de prometer contención. El sandbox de procesos de la Fase 16 no
  cubre artefactos in-process (D216).
- **Propuesta.** Un nodo `format: "wasm"` que el **host** instancia, con el objeto de imports como
  superficie de capacidades declarada: el artefacto solo usa las puertas que el host le abre. Es la
  única contención real disponible sin sandbox nativo, y la que haría tratable un modo de terceros con
  privilegio.
- **Coste.** Grande: cada servicio que un modo usa —sesiones, eventos, presenter, store, socket— hay
  que exponerlo como import, y un nodo WASM no es un `Component` de Stroma sin adaptador.
- **Riesgos.** Vender más de lo que da: la contención la da el host, no el formato. Un artefacto que
  instancie su propio WASM sigue corriendo in-process. `WebAssembly` no está en la lista de globals
  prohibidos (`extension-source.ts`), así que hoy la puerta está entreabierta sin decidir.
- **Depende de.** D210 (nodo como árbol, que es donde cabe el `.wasm`).

**P29 — Store global con recolección de raíces (D224).**
- **Problema.** `forProfile(name)` duplica cada artefacto una vez por perfil, y no hay recolección: hoy
  no existe forma de retirar un módulo que ninguna sesión referencia.
- **Propuesta.** Store content-addressed único —el hash ya es el nombre, así que el dedup es
  automático— con raíces por perfil **más los cierres de las sesiones vivas**, y escritura del cierre
  aprobado para re-verificarlo al montar.
- **Coste.** Mediana: store, índice, cálculo de raíces y el registro del cierre por sesión.
- **Riesgos.** Recolectar bajo una sesión viva si las raíces se limitan a los índices: es lo que C3
  prohíbe. Y desde D210 el nodo es un árbol, así que el store guarda árboles y no archivos.
- **Plan.** A2.1 (hecha) construye el store global y la identidad del árbol (raíz de 16 hex); A2.2
  (hecha) escribe el cierre aprobado y lo re-verifica al montar; A2.3 (hecha) añade la recolección con
  raíces y el registro del plan por sesión. Límite: otro proceso con sesiones vivas no es una raíz
  conocida; `profile --gc` lo avisa.
- **Depende de.** D210 y D224.

**P30 — Modo de mensajería, el caso de uso de C4 (D221).**
- **Problema.** El nivel 3 se justifica por C4 —un caso de uso real de modo instalable— y hoy no
  existe; sin él el ejercicio es simetría.
- **Propuesta.** Un modo que atiende una plataforma de mensajería: escucha permanente, una sesión por
  conversación y `stop` que cierra el listener. Es el primer consumidor real de `ports`, `stop`, de la
  activación al arrancar, del plan y de la tarjeta con privilegio escrito.
- **Coste.** Grande: transporte de la plataforma, mapeo de conversación a sesión y despliegue propio.
- **Riesgos.** Es el caso que más abusa del privilegio aceptado en D216: si la tarjeta no dice con
  claridad que corre con acceso al proceso, el producto miente en el único sitio donde importa.
- **Plan.** B.4 (**hecha**): Telegram por long polling y transporte inyectable para las pruebas, como
  modo de referencia en [`examples/modes/telegram.ts`](../../examples/modes/telegram.ts); dependía de B.1
  (`ports` y `stop`), B.2 (modo desde el store) y B.3 (tarjeta con privilegio).
- **Depende de.** Etapa B del nivel 3.

### Sin ficha todavía

Estas aparecen en la comparación y no merecen ficha hasta que una mejora las desbloquee. No tienen
código porque no están aprobadas: `execpolicy` declarativo para comandos (Codex), aprobación de red
por host (Codex), ejecución de código del modelo sobre las tools (los cuatro) y PTY persistente (DSH
y Codex).

---

## 6. Criterios de adopción

Filtros para decidir qué copiar y qué no. Valen para todas las fichas.

**Qué tomar de cada harness.**

- **De DSH**: el vocabulario turno/paso con cabecera de petición reconstruible, el replay de
  sesiones y la política de leer antes de editar.
- **De pi**: el árbol de sesión, el prompt persistido como parches de secciones y la entrada de
  compactación con punto de corte.
- **De OpenCode**: las reglas de permiso persistentes, el feed SSE codificado una vez y el inbox con
  `steer`/`queue`.
- **De Codex**: los modos de sandbox, las aprobaciones por categoría y la separación entre lo que el
  sandbox permite y lo que la aprobación pregunta.

**Qué no tomar de ninguno.**

- La escala: 363 paquetes en DSH, 632 000 líneas en OpenCode, 164 crates en Codex. Son consecuencia
  de un equipo y un producto, no de la arquitectura.
- Dependencias que atan el núcleo: Effect-TS, Typert, React, un runtime de JavaScript embebido.
- Un sistema de plugins en proceso como sustituto de la contención: pi y OpenCode demuestran que se
  puede vivir así, y también que una extensión maliciosa tiene los permisos del proceso.

**Regla de oro.** Ninguna idea entra si no cabe en `deno task verify` y en `check:no-host`. Si una
idea obliga a nombrar un host en el núcleo, se implementa por puerto o no se implementa.

**Directriz plugin-first (D131).** Toda capacidad nueva reparte su implementación como DSH: el
contrato, el formato durable, el punto de enforcement y las invariantes quedan en el núcleo; la
política, el backend, las tools y la presentación son plugins reemplazables. La regla, el checklist
y la deuda pendiente de `fs` (`shell` y `web` comparten la forma) están en
[`plugin-first.md`](../plugin-first.md).

---

## 7. Preservar lo diferencial

Al adoptar ideas de otros, hay tres cosas que no deberían degradarse.

1. **Reversibilidad de primera clase.** `reversible`, `compensable` e `irreversible` como contrato
   (D96). DSH solo la tiene como lenguaje del revisor experimental; Codex la sustituye por
   categorías de riesgo. Si se adopta un modelo de aprobaciones nuevo, la clase se conserva.
2. **Cero dependencias de runtime y `check:no-host`.** No son una restricción: son el producto.
3. **Composición explícita en código.** Si se añaden perfiles (M13), que sean capa de despliegue, no
   fuente de verdad.

---

## 8. Orden propuesto

El orden cambió respecto al plan anterior por lo que muestra la comparación: el replay va primero
porque protege todo lo demás, y el formato de sesión se agrupó en dos cambios con motivo propio: la
versión y el árbol (v1→v2) y la cabecera de workspace y modo (v3), que entró antes que M1 para no
encadenar versiones seguidas.

| Etapa | Mejoras                                    | Por qué en este punto                                                                                                                                                         |
| ----- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Replay (M7)                                | No depende de nada y permite verificar las etapas siguientes.                                                                                                                 |
| 1     | Sesión (M2)                                | Un solo cambio de formato: versión, migración y árbol.                                                                                                                        |
| 2     | Confianza (M3, M4, M5)                     | Antes de escribir archivos: qué se permite, qué se pregunta y qué se recuerda.                                                                                                |
| 3     | Conversación (M1, M6)                      | Streaming y vista de sesión, con el transporte ya desacoplado. **Hecha.**                                                                                                     |
| 4     | Contexto (M8, M9)                          | Prompt, instrucciones y compactación; sin esto no hay sesiones largas. **Hecha.**                                                                                             |
| 5     | Capacidades (M10, M12, M11, M15, M13, M14) | Escritura, MCP, lanzador, perfiles, artefactos y subagentes (hechos); el kit de autoría quedó fuera de alcance (M16.5).                                                       |
| 6     | Superficie (M17)                           | Datos en el bus; seams hechos (M17.1) y features M17.2–M17.4 (streaming, color, formato por tool); quedan comandos y cola de entrada.                                         |
| 7     | Transporte (M18)                           | `serve` y `web` como composiciones de plugins; hecha (D179). El replanteo de `web` se cerró en M19 (D180–D181): el cliente es producto simple y el camino 1 no se compromete. |
| 8     | Editores (M21)                             | Un modo y un transporte más sobre servicios que ya existen; no añade capacidades ni infraestructura. **Cerrada** (M21.1–M21.6).                                                  |
| 9     | Cliente y MCP por sesión (M22, M23)        | Cierran lo que M19 y M21 dejaron abierto: markdown en el cliente y servidores MCP que llegan con el editor. **Hechas** (D183, D188–D190).                                     |

**Estado.** Las etapas 0 a 4 están cerradas: M7 (replay), M2 (formato v3 con workspace y modo),
D120–D123 (confianza), D125–D126 (streaming y vista de sesión) y D127–D129 (prompt, tokens y
compactación). La etapa 5 lleva hechos M10 (D130), M12 (D133–D136), M15 (D137–D140), M13
(D141–D146), M14 (D148–D155), M16.1 (D156–D163, que retiró la autoextensión de sesión), M16.2
(D164–D167, manifiesto y tools con aprobación por hash), M16.3 (D168–D170, builder y análisis) y
M16.4 (D171–D172, Creator y recarga diferida). La Fase 14 se cerró con **D173** y M16.5 (publicación
del paquete de autoría) quedó fuera de alcance. La etapa 7 cerró **M18** (D179): `serve` y `web` son
composiciones de plugins sobre el carrier y P21 quedó cerrada. **M19** (D180–D181) cerró el corte
provisional de `web` —enlace de lanzamiento, cliente básico, catálogo único de assets— y decidió el
replanteo como bifurcación: se toma el camino 2 y el camino 1 no se compromete. **M20** (D182)
implementó ese camino: `mount: "profile"`, host de superficie e invariante 10. **M21** (D184–D192)
dejó el modo `acp`, los permisos, las tools y los diffs, con su smoke. Queda el backlog: **M17 (REPL
extensible, entrega (b))** y la deuda de cada ficha (**P10.6**, **P14**, **P16**, **P17**,
**P19**, **P20**, **P22–P30** y **P35–P40**). **M11** cerró los subagentes (D193–D200), **M22** el
markdown del cliente (D183) y **M23** el MCP por sesión (D188–D190).

Por qué así y no de otra forma:

- **M7 primero** porque el replay es la única red de seguridad para los cambios de formato y de
  loop; sin él, M2 y M1 se prueban a ciegas.
- **M2 antes que M1** porque el streaming va a proponer deltas durables, y esa decisión (Q1) no
  debería tomarse sobre un formato sin versión. Con M2 hecho, la pregunta tiene una respuesta
  barata.
- **M2 incluye el árbol** porque hacer dos migraciones de formato (una para versión, otra para
  ramas) cuesta más que una, y el árbol desbloquea fork, clone y comparación de ramas sin event
  sourcing.
- **M3 antes que M10** porque escribir archivos sin frontera de confianza es exactamente el error
  que Codex y DSH evitaron separando sandbox de aprobación.
- **M4 antes que M1** porque la auditoría de aprobaciones es pequeña una vez que hay formato
  versionado, y el streaming añade eventos que también habrá que decidir si se persisten.
- **M9 después de M8** porque compactar sin contabilidad de tokens es adivinar cuándo cortar.
- **M11 al final** porque es la mejora más cara y la que menos valor da con un solo hilo de trabajo;
  pi demuestra que se puede vivir sin ella.
- **M17 al final** porque no añade capacidades: ordena la superficie. Depende de que existan los
  datos que presenta (`run.delta`, vista de sesión, servicios por sesión) y de que las tools tengan
  dónde montarse (M10/M12/M14).
- **M21 después de M18/M20** porque reutiliza la lección del transporte como plugin sin su coste: no
  hay carrier, ni token, ni admisión que montar. Es el transporte más barato que queda y el que más
  usuarios potenciales tiene fuera de la terminal.

---

## 9. Preguntas abiertas

Se responden antes de abrir cada etapa y se registran con su decisión en el log de desarrollo. `Q`
es pregunta, no prioridad.

| Código | Pregunta                                                                                          | Mejora |
| ------ | ------------------------------------------------------------------------------------------------- | ------ |
| Q1     | ¿Los deltas de streaming son solo de transporte o también durables?                               | M1     |
| Q2     | ¿Migración al abrir o al siguiente append? ¿El árbol entra en la misma versión o en otra?         | M2     |
| Q3     | ¿La frontera de confianza se declara por sesión o por composición?                                | M3     |
| Q4     | ¿El modo "contenedor" es una postura documentada o un backend más del contrato?                   | M3     |
| Q5     | ¿La aprobación se guarda como registro propio o dentro de `operation`? ¿Qué detalle?              | M4     |
| Q6     | ¿Qué capacidad estrena la regla de puertos opcionales?                                            | M5     |
| Q7     | ¿Vista de sesión como contrato nuevo o como proyección de eventos?                                | M6     |
| Q8     | ¿Golden del `.jsonl` completo o de los mensajes derivados?                                        | M7     |
| Q9     | ¿El prompt se persiste como parches de secciones o como bloque?                                   | M8     |
| Q10    | ¿Compactación con una entrada de corte o con las tres capas de DSH?                               | M9     |
| Q11    | ¿Guarda de versión por hash del contenido o por fecha de modificación?                            | M10    |
| Q12    | ¿Profundidad de subagente uno o configurable desde el principio?                                  | M11    |
| Q13    | ¿Las tools MCP pasan por aprobación o se permiten por servidor?                                   | M12    |
| Q14    | ¿El perfil puede desactivar capacidades o solo elegir entre composiciones completas?              | M13    |
| Q15    | ¿El perfil es un documento (entrada de build) o un archivo (fuente de selección en el home)?      | M13    |
| Q16    | ¿Los comandos viven en la raíz o en la sesión? ¿Un artefacto puede aportar comandos o solo tools? | M17    |
| Q17    | ¿El presenter es de la raíz o de la sesión? ¿Puede reemplazarlo un artefacto?                     | M17    |
| Q18    | ¿`metadata` anidado entra en v1?                                                                  | M24    |
| Q19    | ¿El catálogo incluye `<location>`?                                                                | M24    |
| Q20    | ¿Se aceptan archivos planos `<nombre>.md` en la raíz?                                             | M24    |
| Q21    | ¿La sintaxis es `/skill <nombre>` o `/skill:<nombre>`?                                            | M24    |

Q1 queda respondida por **D125**: los deltas son solo de transporte, no se persisten y el mensaje
final sigue siendo el único contenido del transcript.

Q2 queda respondida por **D226**: la migración ocurre **al abrir, en memoria**, y el archivo no se
reescribe nunca: cada sesión conserva la versión con la que nació y sus registros nuevos siguen
siendo válidos para esa versión. El árbol entró en su **propia versión (v2)**, no en la de v1:
añadir ids y cambiar el contenido de la cabecera son dos cambios de formato distintos. Una sesión
v0/v1 sigue escribiendo sin ids y una bifurcación nace en la versión actual.

Q7 queda respondida por **D126**: la vista es una **proyección** de lo que el store ya sabe, no un
segundo almacén ni un contrato de eventos nuevo; `service(key)` queda como escape interno y la
agrupación por workspace es parte de la vista, con «sin agrupar» como estado.

Q3 y Q4 quedan respondidas por **D123**: la **disponibilidad de backends** es de la composición y el
**modo efectivo** de la sesión; el contenedor es una **postura documentada**, no un backend del
contrato. Sin backend, `read-only`/`workspace-write` no se crean.

Q5 queda respondida por **D121**: registro `approval` propio, con el resumen y la huella SHA-256 del
input (nunca el input completo) y `artifact` con `id@hash` cuando la operación instala uno.

Q6 queda respondida por **D120**: la primera capacidad nueva que estrena la regla es el **sandbox de
M3**; `extensions` —un runtime que no puede importar archivos no exporta el store— es el precedente
ya existente.

Q8 queda respondida por **D227**: el golden es el **`.jsonl` completo normalizado**, no los mensajes
derivados. El fixture es guion del modelo y golden a la vez; antes de comparar se sustituyen ids de
sesión, fechas e ids de tool call por marcas estables. Comparar solo los mensajes derivados dejaría
invisibles el orden de los registros y la auditoría.

Q9 queda respondida por **D127**: el prompt se persiste como **parches de secciones por nombre** en
mensajes `system`, no como bloque; el primer commit declara todas las secciones y los siguientes
solo lo que cambia, con `null` para retirar. Las partes volátiles (fecha, entorno) no reescriben el
prompt: viajan como contexto durable o como parche de su sección.

Q10 queda respondida por **D129**: la compactación usa **una entrada de corte** con `summary` y
`firstKeptEntryId`, cola reciente por tokens y umbral sobre la ventana. No se copian las tres capas
de DSH ni la historia de reemplazo completa de Codex; ambas quedan como deuda P12.

Q11 queda respondida por **D130**: la guarda de versión es el **hash SHA-256 del contenido leído**,
no la fecha de modificación, y la observación la registra la capacidad —no el modelo— en cada
lectura correcta. Un archivo existente que no se leyó en la sesión, o que cambió desde entonces,
falla con `conflict`; uno nuevo se crea sin guarda.

Q12 quedó respondida por [`subagentes.md`](../subagentes.md) §11 y registrada como **D196** al
implementar: profundidad **fija en 1**, no configurable, con el tope en la entrada de composición y
el cupo de concurrencia como palanca de coste. Ninguno de los harnesses comparados encontró valor en
más profundidad sin una capa de orquestación encima. Configurarla queda como **P23**.

Q13 queda respondida por **D134** y por [`fase-11-plan.md`](fase-11-plan.md) §7: las tools
MCP pasan por autorización **por llamada**, no por servidor; las anotaciones MCP no son autoridad y
`readOnlyTools` es una lista explícita del operador.

Q14 queda respondida por [`modelo-extensiones.md`](../modelo-extensiones.md) y ejecutada en M13: el
perfil selecciona y fija opciones, no añade ni retira capacidades (D144, D145).

Q15 queda respondida por **D142** y por [`fase-13-plan.md`](fase-13-plan.md) §3: el perfil
es un **archivo** de selección en el home, no un documento de entrada de build. Un despliegue que
necesite lo contrario serializa una `Selection` y la pasa como dato.

Q18–Q21 quedan respondidas en el plan de M24 y registradas en el log al cerrar la fase:

- **Q18 — sí.** `metadata` anidado entra en v1: el ejemplo del estándar lo usa y cuesta unas 40
  líneas. Un mapa de string a string; números y booleanos se convierten.
- **Q19 — no.** El catálogo no lleva `<location>`: el directorio base viaja en el resultado del tool
  y así el prompt no carga rutas del home.
- **Q20 — no en v1.** Los archivos planos `<nombre>.md` no son el formato del estándar; DSH y
  OpenCode los aceptan por legado y amplían la superficie de escaneo.
- **Q21 — con espacio.** `/skill <nombre>` es lo que el resolvedor de comandos ya entiende sin
  tocarlo; los dos puntos son una necesidad de las consolas que resuelven por prefijo.

Las cuestiones de la §15 del modelo no son `Q` y no se duplican aquí: se quedan en su documento
salvo que cambien una ficha. Hoy tocan M4 (§15.3 y §15.9) y la recarga de M14 (§15.4 y §15.7).

---

## 10. Próximos pasos

Lo que sigue, en el orden de la sección 8.

1. **M11 — subagentes.** Hecha y cerrada (M11.0–M11.6, D193–D200): `subagent_explore` y
   `subagent_work` en la composición `delegating`, autoridad heredada y degradada, profundidad fija
   en 1. La deuda (**P22–P27**) está en [`subagentes.md`](../subagentes.md).
2. **M17 — REPL extensible (plugin-first).** Entrega (a) hecha (M17.1, D174–D175): comandos y
   presentación fuera del bucle, `/help` derivado y `RootOptions.plugins`. De (b) están hechos el
   streaming (M17.2), el color (M17.3) y el formato por tool (M17.4, D176–D178). Pendiente:
   `/export`, `/status`, `/approvals`, markdown incremental y cola de entrada.
3. **M16.2 — despliegue desde el agente** (hecho). Manifiesto, aprobación por `(perfil, id@hash)` y
   las tools `install_extension`/`remove_extension`/`list_extensions`, con la tarjeta de aprobación
   y su evento en el log.
4. **M16.3 — builder y capacidades** (hecho). `BuilderPort` determinista y `CapabilityReport` con
   tres estados.
5. **M16.4 — Creator y documentación** (hecho). Composición `creator`, plantilla de perfil, recarga
   automática y cierre de la poda documental.
6. **M18 — `serve` y `web` como plugins** (hecho, Fase 17 cerrada). Carrier, superficies, admisión y
   las dos composiciones; la deuda P21 de retirada quedó cerrada.
7. **M19 — `web` operable** (hecho, D180–D181). Cerró el corte provisional: enlace de lanzamiento de
   un solo uso, cliente básico de dos paneles y de mismo origen, catálogo único de assets para los
   tres arneses, CSP de mismo origen y CORS fuera de `web`. Al cerrar el catálogo apareció el fallo
   que dejaba la página en blanco (`lib/streaming.js` no se servía); el smoke ya lo impide. Ver
   [`modo-serve.md`](../modo-serve.md) §8 y §11.
8. **El replanteo se decidió como bifurcación: gana el camino 2 (D180).** El **camino 1 — roster de
   cliente (`plugins.ui`)** **no se compromete**: el cliente es producto, no host de plugins, y un
   artefacto de navegador exigiría decidir un tipo de artefacto y un mecanismo de servicio que el
   catálogo actual no tiene (un archivo, `source`/`bundle`). Su borrador sigue en
   [`cliente-web-borrador.md`](../cliente-web-borrador.md) como documento histórico.
9. **Camino 2 — superficie por perfil (S3-lite)** (hecho, M20, D182). Un artefacto con
   `mount: "profile"` corre una sola vez por proceso en el árbol del proceso y registra rutas en el
   carrier; `serve` y `web` montan el host después del carrier y el host de sesión lo omite. El
   `mount` se guarda en el índice y en la aprobación, y el invariante 10 se aplica en
   `carrier.register` (toda ruta declara `access`) y en la verificación del hash antes de importar.
   El efecto llega en el siguiente arranque, sin HMR. S3-full (sesiones hijas del contexto de
   perfil) queda fuera de alcance, igual que el roster del cliente (camino 1).
10. **M21 — ACP para editores** (cerrada: M21.1–M21.6, D184–D192). Modo `acp` y plugin de transporte
    sobre ACP v1 estable: `stdin`/`stdout`, sin HTTP ni token, con cada método mapeado a
    `sessionStore`, `runManager`, `events` y el `approval` de la sesión. El plan está en
    [`modo-acp.md`](../modo-acp.md) y las decisiones en **D184–D192**. M21.4 (tools y diffs) se validó
    contra un editor real; `available_commands_update` quedó descartado.
11. **M22 — markdown en los mensajes del cliente web** (hecha, D183). Vendor de `marked` solo por
    `lexer` con procedencia registrada, mapper propio a nodos y render al cerrar el mensaje; el
    sellado por bloques durante el streaming queda como incremento. Plan en
    [`markdown-cliente-web.md`](../markdown-cliente-web.md).
12. **Deuda abierta.** La contención nativa (**P9.3** cerrada para Linux con `bwrap`; macOS en
    **P40** y Windows en **P37**), la red y las lecturas (**P35**, **P36**), el empaquetado de
    binarios (**P38**) y el backend de contenedor (**P39**), la descomposición plugin-first de `fs`
    (**P14**), la publicación dual (**P10.6**), los perfiles (**P17**), las extensiones (**P19** y la
    confirmación tipada **P20**) y la deuda de subagentes (**P22–P27**) se siguen en las fichas de
    cada mejora. **M16.5** (publicación del paquete de autoría) queda fuera de alcance por **D173**;
    reabrirlo es una decisión nueva.
13. **Nivel 3: cerrado.** [`nivel-3.md`](../nivel-3.md) cerró sus
    24 decisiones y sus cuatro preguntas residuales en **D201–D225**. Las etapas **A1** (perfil v2 y
    cierre como dato), **A2** (identidad, plan y recolección) y **B** (modo de terceros, tarjeta y
    mensajería) están hechas; la Etapa C (rangos, registro y publicación) salió por **D205**. Quedan
    **P28** (contención WASM) y la recolección del store entre procesos; **P30** quedó cerrada con el
    modo de referencia de Telegram. **P20** sigue abierto y pasa a ser la condición de D207 si alguna
    vez se adopta la activación en el mismo run.
