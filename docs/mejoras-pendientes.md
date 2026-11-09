# Mejoras pendientes — qué incorporar de la comparación con otros harness

Documento de trabajo para decidir qué implementar. No implementa nada: ficha cada mejora con el
problema que resuelve, la evidencia, una propuesta mínima, el coste y las preguntas que hay que
responder antes de empezar. La evidencia sale de comparar Rorqual con cuatro harness: **DSH**
(DeepSeek Harness), **pi**, **OpenCode** y **Codex**.

## Metadatos

| Campo      | Valor                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen     | Comparación con DSH, pi, OpenCode y Codex (octubre de 2026)                                                                                                                                                                                                                                                                                                                                                           |
| Estado     | **Abierto.** Etapas 0–4 cerradas; M10, M10b, M12, M15 y **M13** implementadas ([`fase-13-plan.md`](fase-13-plan.md)); M11 y M14 son fichas                                                                                                                                                                                                                                                                            |
| Alcance    | Quince mejoras (M1–M15) y quince preguntas (Q1–Q15), varias ya respondidas                                                                                                                                                                                                                                                                                                                                            |
| Diseños    | [`fase-9-plan.md`](fase-9-plan.md) — contexto (M8, M9); [`fase-11-plan.md`](fase-11-plan.md) — cliente MCP (M12); [`fase-12-plan.md`](fase-12-plan.md) — lanzador (M15); [`fase-13-plan.md`](fase-13-plan.md) — home, perfiles y composiciones (M13); [`modelo-extensiones.md`](modelo-extensiones.md) — almacenamiento, perfiles y artefactos (M13, M14); [`lanzador.md`](lanzador.md) — diseño de modos y selección |
| Graduación | Al aprobarse, cada mejora entra como entrega o fase, con su `D` nueva y su deuda `P` en [`development-log.md`](development-log.md)                                                                                                                                                                                                                                                                                    |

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

- **M** = mejora. `M1` … `M14` son identificadores estables para citarlas sin repetir el título. No
  significan prioridad: el orden está en la sección 8.
- **Q** = pregunta abierta. `Q1` … `Q14` son decisiones que hay que tomar antes de implementar, no
  durante. Se responden y se registran con su decisión en el log de desarrollo.
- **`D`** y **`P`** no son de este documento: son los códigos que ya usa el proyecto para decisiones
  cerradas y deuda diferida en [`development-log.md`](development-log.md). Aquí solo se citan.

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
  [`development-log.md`](development-log.md) con su `D`; un diseño vive en su documento. Esta página
  solo refleja lo que cambia el orden, el alcance o el estado de una ficha.

---

## 2. Qué dice la comparación

Antes de las fichas, el patrón que justifica casi todas. De las cuatro herramientas comparadas,
entre dos y cuatro coinciden en cada fila; Rorqual solo coincide en la de aprobaciones, y sin
sandbox detrás.

| Capacidad                       | DSH | pi | OpenCode | Codex | Rorqual |
| ------------------------------- | --- | -- | -------- | ----- | ------- |
| Streaming de la respuesta       | ✅  | ✅ | ✅       | ✅    | ✅      |
| Compactación de contexto        | ✅  | ✅ | ✅       | ✅    | ✅      |
| Sesión con formato versionado   | ✅  | ✅ | ✅       | ✅    | ✅      |
| System prompt y AGENTS.md       | ✅  | ✅ | ✅       | ✅    | ✅      |
| Escritura y edición de archivos | ✅  | ✅ | ✅       | ✅    | ❌      |
| MCP                             | ✅  | ✅ | ✅       | ✅    | ❌      |
| Skills                          | ✅  | ✅ | ✅       | ✅    | ❌      |
| Ejecución de código del modelo  | ✅  | ✅ | ✅       | ✅    | ❌      |
| SDK o RPC para integrar         | ✅  | ✅ | ✅       | ✅    | ❌      |
| Subagentes                      | ✅  | ❌ | ✅       | ✅    | ❌      |
| Aprobaciones por llamada        | ✅  | ❌ | ✅       | ✅    | ✅      |
| Sandbox de sistema operativo    | ✅  | ❌ | ❌       | ✅    | ❌      |
| Reglas de permiso persistentes  | ❌  | ❌ | ✅       | ✅    | ❌      |
| Descubrimiento de tools         | ❌  | ✅ | ❌       | ✅    | ❌      |
| ACP (integración con editores)  | ✅  | ❌ | ✅       | ❌    | ❌      |

Tres lecturas:

1. **Hay un mínimo de categoría que Rorqual no alcanza.** Streaming, compactación, sesión
   versionada, prompt, escritura de archivos, MCP y ejecución de código son condiciones de uso
   diario, no extras.
2. **La confianza tiene cuatro respuestas legítimas** y ninguna gratis: sandbox del sistema
   operativo (Codex), sandbox más aprobación (DSH), permisos con reglas guardadas (OpenCode), o
   confiar en el contenedor y no preguntar (pi). Rorqual tiene la política más explícita y la
   contención más débil.
3. **El tamaño no es el problema de Rorqual; el orden sí.** pi demuestra que un harness "mínimo"
   tiene 182 000 líneas: el minimalismo se paga en infraestructura, no en features. La pregunta útil
   no es cuántas capacidades copiar sino cuáles van primero.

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
  el loop está en [`agent.ts:23`](../rorqual/src/agent.ts#L23) y el contrato en
  [`contracts.ts:76`](../rorqual/src/contracts.ts#L76); el SSE, en
  [`sse.ts`](../rorqual/src/sse.ts).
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
  el original. En Rorqual, el formato está en [`sessions.ts:61`](../rorqual/src/sessions.ts#L61) y
  la auditoría en [`sessions.ts:79`](../rorqual/src/sessions.ts#L79); la cuarentena es D59 y el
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
  `shell` sin procesos en `read-only`, postura en [`confianza.md`](confianza.md) y plan en
  [`fase-8-plan.md`](fase-8-plan.md). Los backends nativos quedan en **P9.3**; la contención real de
  hoy es el contenedor.

- **Problema.** El confinamiento de hoy es política (allowlist, roots), no contención. Si la
  allowlist incluye `git` o `node`, el agente escribe dentro del mismo mundo que el harness; no hay
  fence de escritura ni de proceso, y el código que genera el agente no está aislado.
- **Evidencia.** Codex define tres modos (`read-only`, `workspace-write`, `danger-full-access`) y
  los aplica con Seatbelt, bubblewrap/landlock o un sandbox de Windows. DSH hace lo mismo y además
  reporta si la contención fue completa o parcial. pi no tiene sandbox y lo documenta: la frontera
  es el sistema operativo o un contenedor externo. OpenCode confía solo en permisos. En Rorqual la
  política está en [`shell.ts`](../rorqual/src/capabilities/shell.ts) y en
  [`fs.ts:9`](../rorqual/src/capabilities/fs.ts#L9).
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
  transiciones se publican en [`approval.ts:228`](../rorqual/src/capabilities/approval.ts#L228) y
  [`approval.ts:146`](../rorqual/src/capabilities/approval.ts#L146), pero no se escriben.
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

- **Estado.** Implementada (D120). La regla vive en [`platforms/README.md`](../platforms/README.md);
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
  En Rorqual la puerta está en [`contracts.ts:124`](../rorqual/src/contracts.ts#L124) y la usa
  [`http.ts:247`](../rorqual/src/http.ts#L247).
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

- **Estado.** Implementada (`02c7f38`); la suite está en 512 tests.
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

- **Problema.** Todo el trabajo ocurre en un solo hilo: no hay delegación ni paralelismo real de
  investigación.
- **Evidencia.** DSH tiene seis backends de subagente; OpenCode incluye un subagente general y
  profundidad máxima configurable; Codex tiene multiagente con mensajes entre agentes. pi decidió no
  tenerlos y lo documenta, así que también es una decisión legítima no hacerlo.
- **Propuesta.** Un subagente en proceso con profundidad máxima 1 y ciclo de vida atado a la sesión
  padre; sin backends externos.
- **Coste.** Grande.
- **Riesgos.** Coste de tokens y sesiones huérfanas; el modelo puede delegar en bucle.
- **Preguntas.** Q12.
- **Depende de.** M1, M6 y M9.

### MCP y descubrimiento de tools (M12)

- **Estado.** **Implementada y cerrada** (D133–D136): cliente MCP por stdio y HTTP, tools por sesión
  con aprobación por llamada, contención y exposición diferida. El diseño y las decisiones están en
  [`fase-11-plan.md`](fase-11-plan.md); la reconexión, los recursos, OAuth y el SDK como oráculo de
  pruebas quedan en **P15**.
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
  `@rorqual/harness-{deno,node,bun}` con sus bins, modos `repl`, `serve` y `serve --ui`, contrato de
  modos (11/11/11 al cerrar; hoy 17/17/17) y los ejemplos duplicados retirados. Después del cierre
  se añadió el modo `ask` como extensión (D147), con el puerto `TerminalPort` en el harness y la
  deuda **P18**. La deuda de arranque es **P16**. No viene de la comparación: viene del estado de
  los entrypoints —tres formas por runtime, con el árbol raíz repetido en cada una.
- **Problema.** El modo de arranque no tiene nombre ni lugar: es el archivo que se ejecuta. `repl`,
  `serve` y el servidor de assets se escriben una vez por plataforma, y añadir una TUI o ACP exige
  tres archivos nuevos.
- **Evidencia.** DSH redujo su lanzador a un binario con perfiles: `dsh <nombre>` elige la
  composición, el lanzador interpreta solo sus flags y entrega el resto al modo
  ([`apps/cli/src/args.ts`](../research/deepseek-harness/apps/cli/src/args.ts)). Un despliegue
  cambia de composición por bundle, no por binario
  ([`packages/bundle/acp-app/README.md`](../research/deepseek-harness/packages/bundle/acp-app/README.md)).
  En Rorqual, antes de M15.2, `platforms/*/examples/` repetía el árbol raíz en cada forma; hoy lo
  monta el lanzador y cada host aporta su bin.
- **Propuesta.** Un lanzador host-free con la selección como dato, la composición registrada en
  código y el driver por host; `repl` y `serve` (con `--ui`) como modos; tres arneses
  `@rorqual/harness-*` con su registro y su bin. Ver [`lanzador.md`](lanzador.md) §5 y §9.
- **Coste.** Pequeña el núcleo; mediana con los tres arneses y la migración de los ejemplos.
- **Riesgos.** Que `--show` o el perfil prometan más de lo que el lanzador sabe; duplicación
  mientras conviven ejemplos y bins.
- **Preguntas.** Las de la §16 de [`lanzador.md`](lanzador.md); ninguna `Q` de este documento.
- **Relación.** Es el huésped de M13: el perfil aporta una fuente de selección, no un arranque
  propio. No depende de M13 y conviene antes; no la bloquea.
- **Depende de.** Nada.

### Perfiles de despliegue (M13)

- **Estado.** **Implementada y cerrada** (D141–D146): el home de D117, el perfil como fuente de
  selección con `Selection` v2, las composiciones registradas y la composición `capabilities`, según
  [`fase-13-plan.md`](fase-13-plan.md). La deuda de perfiles es **P17**; la parte de artefactos es
  M14.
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
- **Relación.** [`modelo-extensiones.md`](modelo-extensiones.md) desarrolla esta mejora y responde
  Q14: el perfil selecciona una composición registrada en código y fija opciones por capacidad; no
  añade ni retira capacidades. El perfil vive en el home del harness (D117), no en el workspace. El
  lanzador (M15) es su huésped: M13 aporta una fuente de selección, no un arranque propio.
- **Depende de.** M6 y M3.

### Extensiones declarativas por perfil (M14)

- **Estado.** **Cerrada.** Diseño cerrado en [`modelo-extensiones.md`](modelo-extensiones.md).
  **M14.1 —registro con `scope` e `intent`— está hecho** (D148), **M14.2 —validación del `intent`
  contra el árbol— también** (D118), **M14.3 —instanciación por sesión de la declaración del perfil
  (S1/S5)— también** (D118), **M14.4 —la generación en la cabecera— también** (D149, ratificada),
  **M14.5 —la copia `declarations/<hash>.json`— también**, **M14.6 —la instalación de perfil con
  aprobación durable— también** (D150, §15.9 resuelta), **M14.7 —el modo `profile` que pregunta por
  terminal— también**, **M14.8 —el descriptor y el rango de `harness`— también**, **M14.9 —la
  retirada— también**, **M14.10 —el formato `source`/`bundle`— también**, **M14.11 —el mapeo
  generación→conjunto— también**, **M14.12 —la reproducción al abrir— también** (D151–D153),
  **M14.13 —la recarga explícita— también** (D154) y **M14.14 —el cierre— también** (D155): el kit
  de conformidad y el cargador de desarrollo quedan como no objetivos, no como deuda.
- **M14.4 — la generación (hecho, D149 ratificada; cabecera v5 en M14.12).** `extensionGeneration`
  calcula el SHA-256 del conjunto declarado —digest del perfil (D142) y entradas efectivas del
  índice, en orden—; el host la publica al montar, `create` la escribe en la cabecera v5 junto con
  el perfil y su digest, y reabrir no la sobrescribe (I6). Los descriptores no entran en el hash
  (D153). La reproducción de la generación grabada está hecha en M14.12:
  `declarations/<hash>.entries.json` se verifica y se monta al abrir, en vez del índice vigente.
- **M14.6 — aprobación de perfil e instalación (hecho, §15.9 resuelta por D150).** La aprobación
  cubre la instalación y la ejecución; cada operación pasa por su costura y la tabla
  `approval.policy` del perfil es la palanca por clase. `installProfileArtifact` valida la entrada,
  escribe el módulo, el `install` con `scope: "profile"` y `approvals.jsonl`; la instalación se
  decide fuera de sesión.
- **M14.7 — el canal de instalación (hecho).** `--profile <nombre> profile --install <manifiesto>`
  lee el manifiesto, muestra `id@hash`, pregunta por el terminal y solo con `y`/`yes` llama a
  `installProfileArtifact`; una negativa no escribe. `LauncherPorts` gana `extensionStore`, los tres
  arneses lo construyen sobre el home y `Composition.start` recibe la selección para leer el perfil.
  No hay `--yes`; `--remove` llega con M14.9.
- **M14.8 — descriptor y rango de harness (hecho, paso 5).** `ProfileArtifactDescriptor` con
  `version` del autor, `harness`, `bundleHash`, `sourceHash?`, `builtWith?` y `provenance`;
  `assertProfileDescriptor` valida `id`/`bundleHash`, el rango contra `HARNESS_VERSION` y la
  procedencia antes de escribir, y el instalador lo deja en `meta/<id>.json`. El rango es un
  subconjunto de semver (exacto, comparadores, `^`, `~`, `*`; sin `||` ni pre-releases).
- **M14.9 — la retirada (hecho).** `removeProfileArtifact` anexa el `remove` al índice y conserva el
  módulo para las generaciones vivas; el modo `profile --remove` confirma por terminal. No pide la
  aprobación de instalación (retirar reduce privilegios) y la recolección queda pendiente.
- **M14.10 — formato y procedencia (hecho, paso 6).** El descriptor declara
  `format: "source" | "bundle"`; `source` exige procedencia `authored` y `bundle` exige `builtWith`
  y procedencia `built` con entradas. El registro sigue aceptando un archivo; el formato es metadata
  de auditoría.
- **M14.12 — reproducción al abrir (hecho, D151–D153).** La cabecera v5 graba `profile` y
  `profileDigest`; el host verifica `declarations/<hash>.entries.json` y monta ese conjunto, no el
  índice vigente. Si falta o no coincide, la sesión abre degradada sin artefactos de perfil y lo
  reporta; no se cae al índice vigente. Las v4 no se reproducen.
- **M14.13 — recarga explícita (hecho, D154).** `SessionStore.reload` y `POST /sessions/:id/reload`
  desmontan y remontan el árbol contra la generación vigente, anexan un registro `generation` y
  publican `session.reloaded`; sin vuelta atrás ni desalojo de sesiones ociosas. Exige el mismo
  perfil en el lanzamiento y una sesión sin ejecución en curso.
- **Problema.** Las extensiones solo existen por sesión: el agente las instala con
  `create_component` y viven en el store de esa sesión. No hay forma de declarar un conjunto de
  extensiones para todos los proyectos, ni de identificarlo por contenido, ni de aprobarlo una vez y
  reconstruirlo.
- **Evidencia.** La comparación de los cuatro harness está en el modelo (§12 y apéndice A): DSH
  propaga en vivo porque comparte árbol; Claude Code carga al inicio y recarga por comando; pi
  reemplaza el runtime del proceso; OpenCode cambia de generación en la siguiente activación.
- **Propuesta.** Cuatro piezas sobre M13: índice con `scope` e `intent`, factory por ámbito,
  generación de contenido y descriptor. Los invariantes, el contrato de autoría y el orden de los
  pasos están en el modelo (secciones 5 a 13 y apéndice B).
- **Coste.** Grande: toca contratos, los tres stores de plataforma, el host de sesión, el formato de
  sesión y la suite.
- **Riesgos.** El código corre in-process: sin M3 no hay contención (§14 del modelo). Sin M4 la
  aprobación no queda atada a `id@hash` (P2 e I9). Y una extensión no hereda privilegios: usa las
  capacidades por sus servicios.
- **Preguntas.** Las de la §15 del modelo, que no se duplican aquí.
- **Depende de.** M13 (declaración), M4 (aprobación durable) y M5 (capacidad opcional).

### Sin ficha todavía

Estas aparecen en la comparación y no merecen ficha hasta que una mejora las desbloquee. No tienen
código porque no están aprobadas: ACP como transporte de editores (DSH y OpenCode), `execpolicy`
declarativo para comandos (Codex), aprobación de red por host (Codex), ejecución de código del
modelo sobre las tools (los cuatro) y PTY persistente (DSH y Codex).

---

## 6. Criterios de adopción

Filtros para decidir qué copiar y qué no. Valen para las trece mejoras.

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
[`plugin-first.md`](plugin-first.md).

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

| Etapa | Mejoras                                    | Por qué en este punto                                                                  |
| ----- | ------------------------------------------ | -------------------------------------------------------------------------------------- |
| 0     | Replay (M7)                                | No depende de nada y permite verificar las etapas siguientes.                          |
| 1     | Sesión (M2)                                | Un solo cambio de formato: versión, migración y árbol.                                 |
| 2     | Confianza (M3, M4, M5)                     | Antes de escribir archivos: qué se permite, qué se pregunta y qué se recuerda.         |
| 3     | Conversación (M1, M6)                      | Streaming y vista de sesión, con el transporte ya desacoplado. **Hecha.**              |
| 4     | Contexto (M8, M9)                          | Prompt, instrucciones y compactación; sin esto no hay sesiones largas. **Hecha.**      |
| 5     | Capacidades (M10, M12, M11, M15, M13, M14) | Escritura, MCP, lanzador, perfiles y artefactos (hechos); kit de autoría y subagentes. |

**Estado.** Las etapas 0 a 4 están hechas: M7 en `02c7f38`, M2 en `fab94fd` (v1), `ae4b487` (v2) y
D124 (v3, workspace y modo), la etapa 2 en D120–D123, la etapa 3 en D125 (streaming) y D126 (vista
de sesión), la etapa 4 en D127 (servicio de prompt), D128 (tokens) y D129 (compactación) y la etapa
5 se abrió con M10 en D130 (escritura y edición de archivos) y sigue con M12 (D133–D136), M15
(D137–D140) y **M13 cerrada** (D141–D146): el home del harness, el perfil como fuente de selección y
las composiciones registradas. De M14, el registro con `scope` e `intent` (M14.1, D148), la
validación del `intent` (M14.2, D118), la instanciación por sesión (M14.3, S1/S5), la generación en
la cabecera v5 (M14.4 y M14.12, I5/I6), la copia de la declaración (M14.5), la instalación con
aprobación (M14.6, D150), el modo `profile` (M14.7), el descriptor (M14.8), la retirada (M14.9), el
formato (M14.10), el mapeo generación→conjunto (M14.11), la reproducción desde el snapshot (M14.12,
D151–D153) y la recarga explícita (M14.13, D154) están hechos; **M14 cerró (M14.14, D155)** sin kit
de autoría. Sigue M11 (subagentes).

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

---

## 9. Preguntas abiertas

Se responden antes de abrir cada etapa y se registran con su decisión en el log de desarrollo. `Q`
es pregunta, no prioridad.

| Código | Pregunta                                                                                     | Mejora |
| ------ | -------------------------------------------------------------------------------------------- | ------ |
| Q1     | ¿Los deltas de streaming son solo de transporte o también durables?                          | M1     |
| Q2     | ¿Migración al abrir o al siguiente append? ¿El árbol entra en la misma versión o en otra?    | M2     |
| Q3     | ¿La frontera de confianza se declara por sesión o por composición?                           | M3     |
| Q4     | ¿El modo "contenedor" es una postura documentada o un backend más del contrato?              | M3     |
| Q5     | ¿La aprobación se guarda como registro propio o dentro de `operation`? ¿Qué detalle?         | M4     |
| Q6     | ¿Qué capacidad estrena la regla de puertos opcionales?                                       | M5     |
| Q7     | ¿Vista de sesión como contrato nuevo o como proyección de eventos?                           | M6     |
| Q8     | ¿Golden del `.jsonl` completo o de los mensajes derivados?                                   | M7     |
| Q9     | ¿El prompt se persiste como parches de secciones o como bloque?                              | M8     |
| Q10    | ¿Compactación con una entrada de corte o con las tres capas de DSH?                          | M9     |
| Q11    | ¿Guarda de versión por hash del contenido o por fecha de modificación?                       | M10    |
| Q12    | ¿Profundidad de subagente uno o configurable desde el principio?                             | M11    |
| Q13    | ¿Las tools MCP pasan por aprobación o se permiten por servidor?                              | M12    |
| Q14    | ¿El perfil puede desactivar capacidades o solo elegir entre composiciones completas?         | M13    |
| Q15    | ¿El perfil es un documento (entrada de build) o un archivo (fuente de selección en el home)? | M13    |

Q1 queda respondida por **D125**: los deltas son solo de transporte, no se persisten y el mensaje
final sigue siendo el único contenido del transcript.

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

Q13 queda respondida por **D134** y por [`fase-11-plan.md`](fase-11-plan.md) §7: las tools MCP pasan
por autorización **por llamada**, no por servidor; las anotaciones MCP no son autoridad y
`readOnlyTools` es una lista explícita del operador.

Q14 queda respondida por [`modelo-extensiones.md`](modelo-extensiones.md) y ejecutada en M13: el
perfil selecciona y fija opciones, no añade ni retira capacidades (D144, D145).

Q15 queda respondida por **D142** y por [`fase-13-plan.md`](fase-13-plan.md) §3: el perfil es un
**archivo** de selección en el home, no un documento de entrada de build. Un despliegue que necesite
lo contrario serializa una `Selection` y la pasa como dato.

Las cuestiones de la §15 del modelo no son `Q` y no se duplican aquí: se quedan en su documento
salvo que cambien una ficha. Hoy tocan M4 (§15.3 y §15.9) y la recarga de M14 (§15.4 y §15.7).

---

## 10. Próximos pasos

Lo que sigue, en el orden de la sección 8.

1. **Etapa 2 — Confianza (M5, M4, M3).** **Cerrada**: M5 (D120), M4a (D121), M4b (D122) y M3 (D123).
   Desbloqueó el resto de M14: sin M4 la aprobación no queda atada a `id@hash`, y sin M3 la postura
   de contención no cubre el código que el agente instala. Los backends nativos siguen en **P9.3**.
2. **Etapa 3 — Conversación (M2 v3, M1, M6).** **Cerrada**: M2 v3 (D124), M1 (D125) y M6 (D126). El
   formato quedó estable antes de tocar el loop, y el transporte ya consume una vista en vez del
   árbol de la sesión.
3. **Etapa 4 — Contexto (M8, M9).** **Cerrada**: D127 (servicio de prompt plugin-first), D128
   (contabilidad de tokens) y D129 (compactación con contrato y backend). La suite está en 553 tests
   y el plan está en [`fase-9-plan.md`](fase-9-plan.md).
4. **Etapa 5 — Capacidades (M10, M12, M11, M15, M13, M14).** **Avanzada**: M10 (D130) cerró la
   escritura y edición de archivos con guarda de versión. **M12 está cerrada** (cliente MCP por
   stdio/HTTP, tools por sesión, aprobación y exposición) según
   [`fase-11-plan.md`](fase-11-plan.md). **M15 está cerrada** (lanzador, arneses, bins y
   `serve --ui`) según [`fase-12-plan.md`](fase-12-plan.md). **M13 está cerrada** (home, perfiles y
   composiciones registradas) según [`fase-13-plan.md`](fase-13-plan.md). **M14 está cerrada**
   (D148–D155): del registro (M14.1, D148) a la recarga (M14.13, D154), con la reproducción desde el
   snapshot (M14.12, D151–D153), y el cierre de M14.14 (D155) que descartó el kit de autoría y el
   cargador de desarrollo. Quedan los subagentes (M11, al final por coste).
5. **M14.1 a M14.14 están hechos** (D148, D118, S1/S5, D149, D150, D151–D155): registro, validación
   del `intent`, montaje por sesión, generación, copia de la declaración, instalación con
   aprobación, modo `profile` con terminal, descriptor con rango de harness, retirada, formato,
   mapeo generación→conjunto, reproducción, recarga y cierre. El kit de conformidad y el cargador de
   desarrollo no son objetivo (D155): el ciclo de desarrollo es `profile --install` más
   `POST /sessions/:id/reload`. La recolección de módulos y el barrido de perfiles huérfanos siguen
   en P17; la subida de formato a v5 no afecta a las sesiones v4, que se leen igual pero no se
   reproducen.

La etapa 5 ya puede seguir: escritura de archivos (M10) y compactación (M9) están en pie, que era la
condición para empezarla.
