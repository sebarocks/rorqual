# Log de desarrollo de Stroma y Rorqual

Log único del proyecto: lo construido y en qué orden. **No es el estado del proyecto ni el registro
de decisiones**: las menciona por su `D` y el texto completo se lee en
[`decisiones.md`](decisiones.md). El estado se lee de la salida de las tareas de verificación y del
`CHANGELOG` de cada release.

La tesis y el modelo del runtime están en la tesis archivada
([`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md)).

Cada fase conserva el resultado y sus decisiones históricas, no el relato de implementación. Lo
retirado se marca como retirado: no se reescribe la historia, pero tampoco se describe como vigente.

---

## Fase 1 — Context y efectos revertibles

Decisiones: D1–D7.

Queda implementado el contexto raíz y sus derivados por cadena de prototipos, con una fiber que
acumula los inversos de cada efecto. Todo efecto instalado desde cualquier contexto derivado se
atribuye automáticamente a su fiber y se revierte en orden inverso al registro, con los inversos de
cada scope en LIFO. El drenaje es idempotente, por etapas y con comprobación de epoch, y la
reentrancia se resuelve drenando hasta vaciar acumulador y pendientes. La propiedad que garantiza es
que ningún efecto queda sin inverso y que ningún inverso se omite porque otro falle.

## Fase 2 — Dependencias y componentes

Decisiones: D8–D19.

Queda implementado un mapa tipado de servicios, un registro con un proveedor por key e inserción
atómica, y componentes que se activan cuando todas sus dependencias requeridas están resueltas. El
acceso mediado y el reflexivo conviven sobre un único objeto Context, y `provide` es un efecto que
se revierte con la fiber. La propiedad que garantiza es que un conflicto de publicación no deja
efectos parciales ni una fiber declarada activa, y que un componente inactivo se activa en cadena
cuando aparece su dependencia.

## Fase 3 — Lifecycle reactivo

Decisiones: D20–D35.

Queda implementado el ejecutor de transiciones en ping-pong sobre el epoch: la pérdida de una
dependencia o el cambio de proveedor descarga la fiber y una resolución que vuelve a satisfacerse la
recarga. El estado se deriva de `uid`, fallo y epoch, con solo dos transitorios, y `restart()` y
`update()` son envoltorios del epoch. La propiedad que garantiza es que un cambio de epoch nunca se
pierde, que el proveedor se retira después de sus consumidores y que un fallo de activación se
reintenta en vez de quedar muerto.

## Fase 4 — Loader declarativo

Decisiones: D36–D44.

Queda implementado el loader declarativo: mantiene las entradas comprometidas, reconcilia con un
cambio mínimo por identidad y aplica el lote de forma transaccional por entrada, importando antes de
tocar el runtime y revirtiendo solo la entrada inconsistente. El asentamiento converge en un bucle
hasta que ninguna fiber cambie de estado, y el loader posee un subárbol propio cuyos componentes se
retiran en cascada. La propiedad que garantiza es que la configuración final determina la
composición quiescente y que reconciliar no reinicia componentes no afectados.

## Fase 5 — Agent harness mínimo

Decisiones: D45–D55.

El harness queda implementado como composición de servicios tipados: LLM, tools y sesión en memoria
publican sus contratos y el agente los consume y publica `agent.run` con cancelación cooperativa y
un límite configurable de turnos. El contrato de completion es neutral al proveedor y se resuelve
con un provider OpenAI-compatible sin SDK, de modo que el loop se prueba de forma determinista y sin
credenciales. La interactividad se desglosa en las fases 5.1 a 5.3 y las capacidades externas quedan
para la Fase 6.

## Fase 5.1 — Plugins interactivos locales

Decisiones: D56–D61.

La interactividad local queda implementada: un bus de eventos de harness, un store de sesiones con
transcript JSONL, una composición por sesión con su propio agente y un run manager con lock y
cancelación. La CLI consume esos servicios por `inject` y ofrece sesiones, historial, cancelación,
tools y borrado. Las garantías son el aislamiento entre sesiones, el rechazo de solapamientos, la
recuperación tolerante a archivos ilegibles y un borrado transaccional bajo ejecución activa.

## Fase 5.2 — API interactiva HTTP/SSE

Decisiones: D62–D74.

La API interactiva queda expuesta con un bus que ofrece stream acotado con secuencia y backlog,
lectura del transcript sin montar la sesión y un lease de lectura que impide borrar mientras se
transmite. El transporte HTTP es un registro de rutas con autenticación obligatoria, límites,
errores con código y una ruta de approval reservada; SSE consume el stream con heartbeat y
reanudación.

## Fase 5.3 — Cliente Web mínimo

Decisiones: D75–D85.

El cliente Web queda implementado como aplicación estática sin build ni dependencias que consume la
API HTTP y los eventos SSE desde su propio origen. Lee el detalle, abre el stream con `lastSeq` y
reanuda con `Last-Event-ID` y backoff, con parser SSE propio y credencial en `sessionStorage`.
Observa y opera sin componer componentes ni ejecutar el agente, y el harness no cambia ni sirve sus
assets.

## Fase 6 — Capacidades externas

Las capacidades externas se entregan en orden de riesgo creciente: filesystem de solo lectura,
approval, shell y web, más intercepción, metadata y reversibilidad. Cada capacidad vive en la
carpeta de capacidades, se monta por la composición de la sesión y pasa por puertas explícitas de
política antes de tocar un puerto externo. La fase se cierra con las seis entregas implementadas y
revisadas, D86–D96 confirmadas y la deuda P9.1–P9.12.

### Fase 6.0 — Infraestructura: modos de evento y registro de tools

Decisiones: D86–D87.

El bus gana la superficie de despacho que approval e intercepción necesitan, con hooks in-process en
modo serial, paralelo y waterfall, y `tools` pasa de lista fija a registro por efecto con alta y
retirada atribuidas a la fiber. Los hooks van por una vía distinta de la suscripción, así que el
backlog, el stream y el contrato SSE quedan intactos. El mapa de hooks nace cerrado, así que
despachar un nombre no declarado no compila, y `ok` significa ausencia de veto, nunca autorización.

### Fase 6.1 — `fs` de solo lectura

Decisiones: D88–D89.

La primera capacidad externa publica un servicio de filesystem de solo lectura y registra las tools
que lo consumen. La resolución canónica contra roots declarados es la frontera real: normaliza,
resuelve symlinks y rechaza escapes, con límites de bytes y entradas y decodificación UTF-8
estricta. No hay escritura, así que no hay operación sensible que autorizar y la mutación queda para
una entrega con approval.

### Fase 6.2 — `approval`

Decisiones: D90–D92.

La autorización llega como capacidad y como seam: un servicio por sesión decide por clase de
operación y la ejecución de tools pasa por un waterfall previo que exige un `allowed` explícito
cuando la tool declara autorización. La negativa se registra como resultado de tool, así que el run
no se rompe. Los ámbitos de hooks aíslan los observadores por sesión y los tres transportes
resuelven solicitudes, con la CLI y el cliente Web mostrando lo pendiente.

### Fase 6.3 — `shell`

Decisiones: D93.

Los procesos externos llegan como capacidad acotada: un servicio de shell y una tool de comando que
atraviesa cinco puertas antes de que el runner vea nada —entrada validada, allowlist, `cwd` dentro
de roots, autorización y límites—. La política de rutas de la entrega anterior se comparte entre
ambas capacidades y el puerto de procesos recibe `cwd` y entorno completos, así que no hereda nada.
El plazo y el tope de bytes acotan cada llamada y el aborto mata al hijo directo.

### Fase 6.4 — `web`

Decisiones: D94.

La red llega como capacidad acotada: un servicio web y una tool de petición HTTP en la que cada
salto —la URL pedida y cada redirect— atraviesa validación, normalización, allowlist de hosts y
autorización en los métodos que mutan. La URL parseada y normalizada es la primera frontera y los
límites se acortan pero no se amplían. La denegación de una mutación no manda nada al puerto.

### Fase 6.5 — intercepción, metadata y reversibilidad

Decisiones: D95–D96.

La política se vuelve viva por sesión, cada operación mediada declara y registra su clase de
reversibilidad y el pipeline de tools se completa con un waterfall de intercepción del resultado. La
actualización sustituye la política sin recargar la fiber y nace en cada montaje, así que no cruza
entre sesiones, mientras el registro de operaciones se persiste en el transcript con una cola
serializada. Con esta entrega cierra la Fase 6.

---

## Portabilidad — Fases 0, 1 y 2: Stroma y Rorqual sin Deno

Stroma y Rorqual dejan de depender de Deno: el núcleo de Stroma no nombra ningún host y Rorqual
concentra los defaults del runtime en una plataforma que el harness no importa. La dirección de la
dependencia queda comprobable —bundlear el harness para otro runtime no arrastra `Deno.*`— y un
chequeo de CI impide que vuelva a entrar un nombre de host. El trabajo se hizo en cinco entregas
sobre una sola rama y sin cambiar contratos de capacidad.

### Fase 1 — Stroma sin Deno

Decisiones: D97.

El loader deja de resolver contra el directorio de trabajo: sin base explícita resuelve contra el
directorio del módulo del loader, y con base el comportamiento no cambia. El núcleo no nombra ningún
host y la documentación del ejemplo se corrigió donde el permiso ya era necesario.

### Fase 2 — Rorqual con plataforma

Decisiones: D98–D99.

Los defaults de Deno salen de las capacidades y quedan en la plataforma, el único módulo que nombra
el host; el harness no la importa. Los puertos pasan a ser obligatorios y la entrada de la CLI se
cierra con cada invocación, de modo que ninguna capacidad depende del proceso.

### Fase 3 — Node y Bun

Decisiones: D100–D102.

Node y Bun implementan los mismos ocho puertos y una sola batería de conformidad corre en los tres
runtimes. La traducción de errores ocurre en el puerto, así que la política de rutas no cambia y
ninguna capacidad lee códigos del sistema. Bun 1.4.3 entra con el contrato en verde; su suite
completa sigue fuera por `@std/assert`.

### Plataformas como paquetes propios

Decisiones: D103.

Las tres plataformas pasan a ser paquetes del workspace y el harness queda sin una línea de host. La
dirección de la dependencia se puede comprobar: ni el grafo de `@rorqual/harness` ni el del núcleo
contienen un módulo de `platforms/`. Cada plataforma gana un ejemplo ejecutable que recorre
servidor, sesión y run por HTTP.

### Ejemplos y tests por plataforma

Decisiones: D104–D105.

Cada runtime tiene sus ejemplos de las cuatro formas de uso y sus propias pruebas con el runner
nativo, sin selector de runtime. Los assets del cliente web son del host: Deno y Bun los importan
como texto y Node los lee al arrancar, con un mapa de rutas fijo. El contrato de conformidad es una
sola copia con tres registradores.

## Portabilidad — postura agnóstica (fin del Deno-first)

Decisiones: D106–D107.

La portabilidad deja de ser cobertura opcional y pasa a ser la postura declarada del proyecto, sin
tocar contratos ni comportamiento. El chequeo se amplía a los entrypoints y a las formas que el
`grep` anterior dejaba pasar, y un solo comando ejecuta la matriz multi-runtime. El estado queda
escrito donde se busca y el README raíz explica la postura en la primera pantalla.

## Portabilidad — sintaxis erasable (Node 24 y 26)

Decisiones: D108.

Desaparece la última sintaxis TypeScript que Node no ejecuta en modo strip-only, y con ella la flag
de transformación. El único cambio de API es la forma de `FiberState`, que pasa a objeto constante
con tipo homónimo sin alterar `FiberState.ACTIVE` ni las anotaciones. El type-check falla si vuelve
a entrar un `enum`, un `namespace` con código o una parameter property.

## Fase 7 — Autoextensión de sesión (retirada)

Decisiones: D109–D114.

La Fase 7 conectaba «el agente escribe código» con «el loader lo activa»: un puerto `ExtensionStore`
por plataforma, un host por sesión con tres tools de gestión y un índice append-only que permitía
restaurar al reabrir. **Fue retirada por M16.1 y ya no existe**: no hay host de extensiones, ni
tools de instalación, ni restauración de artefactos en una sesión reabierta. Sus decisiones quedan
como registro histórico de lo que se decidió entonces, no como comportamiento vigente.

## Distribución — JSR y npm

Decisiones: D115.

Los paquetes se publican en JSR y en npm en pareja, desde el mismo tag y en una sola operación de
release, y el consumo desde Node o Bun deja de depender de un loader local. Se mantiene el nombre
`platform-*`, que nombra el paquete que implementa los puertos sobre un host, y `harness-*` queda
reservado para un bundle pre-compuesto que todavía no existe. P10.6 pasa de decisión a
implementación; la decisión no se cierra hasta que el primer release instale limpio en Deno, Node y
Bun.

## Operativa

El repositorio fija sus exclusiones —los clones de estudio y `.scratch/` nunca son código del
proyecto— y un solo comando, `deno task verify`, encadena type-check, chequeo de hosts y las cinco
suites. La suite completa corre además bajo Node 24.15 y 26.12 sin flags, y las pruebas de
plataforma se ejecutan aparte con el runner de cada runtime porque Deno pide permisos y Bun no
entiende `bun:test`. Los ejemplos y los smokes son el humo manual de lo que la suite no puede tocar
sin permisos: CLI, HTTP/SSE, cliente web cross-origin y los dos puertos reales de shell y web.

## Retiro — bloqueo de red privada de `web`

Decisiones: D116.

La capacidad `web` pierde el bloqueo de red privada y su puerto `WebResolver`, y con ellos la deuda
TOCTOU del DNS que arrastraba. La allowlist de hosts —con revalidación en los redirects— es el
control que sostiene la defensa, y las otras tres puertas de la política no cambian. Se retira como
peso muerto, no como deuda: si la allowlist deja de ser confiable, la comprobación vuelve a ser
load-bearing.

## Modelo de extensiones — decisiones de arranque

Decisiones: D117–D119.

Tres cuestiones fijaban la forma de los datos antes de tocar el registro de artefactos: dónde vive
el perfil, cómo convive el invariante I7 con la activación diferida y qué es un workspace cuando
deja de ser el almacenamiento. Se resuelven las tres sin implementación; el corte de código
—registro con `scope` e `intent`— empieza después.

---

## Etapa 2 — Confianza

La etapa se ordena M5 → M4a → M4b → M3. Cierra la pregunta de qué capacidades ofrece cada
plataforma, deja auditoría durable y reglas persistentes de aprobación, y estrena la frontera de
confianza: modo de ejecución por sesión con reporte y fallo cerrado.

### M5 — Portabilidad con capacidades opcionales

Decisiones: D120.

Cada plataforma declara qué capacidades ofrece y el contrato comprueba que lo declarado coincide con
los puertos entregados. Añadir una capacidad rompe las tres plataformas hasta que la declaren, y la
matriz de `platforms/README.md` pasa a ser una proyección de las declaraciones, no la fuente.

### M4a — Auditoría durable de aprobaciones

Decisiones: D121.

Cada aprobación resuelta deja un registro `approval` en el `.jsonl` con resumen, huella SHA-256 del
input y desenlace, escrito antes de que la operación continúe. El replay ve el registro antes del
resultado de la tool y el input sensible nunca se guarda completo.

### M4b — Reglas persistentes de aprobación

Decisiones: D122.

Las reglas se atan a `kind`, `tool` e `inputDigest` sobre un `rules.jsonl` por workspace, con
revocación por id y transporte para crearlas, listarlas y borrarlas. Sin huella no hay regla, y el
ámbito `session` queda como deuda declarada en vez de aceptarse en el contrato.

### M3 — Frontera de confianza y modos de ejecución

Decisiones: D123.

El modo de ejecución (`read-only`, `workspace-write`, `full`) es una opción de la sesión; el store
lo valida y publica el reporte `containment` en cada árbol. Sin backend que lo aplique el modo no
existe y el alta falla cerrada; la contención real disponible hoy es el contenedor, como postura
documentada y no como backend del contrato.

## Etapa 3 — Conversación

La etapa se ordena M2 v3 → M1 → M6. El formato registra workspace y modo en la cabecera, el
streaming baja la latencia sin tocar el transcript y la vista de sesión agrupa por workspace y sirve
a los transportes.

### M2 v3 — Workspace y modo en la cabecera

Decisiones: D124.

La cabecera v3 registra el workspace y el modo efectivo ya validado, con un migrador 2→3 de solo
versión y cuarentena para metadata inválida. Reabrir revalida el modo contra la composición actual,
y `fork`/`clone` heredan la cabecera de origen en vez de la del store.

### M1 — Streaming de la respuesta

Decisiones: D125.

`Llm.stream()` es opcional y devuelve deltas de texto más un único cierre con la respuesta agregada;
el loop los reenvía, publica `run.delta` y apunta solo el mensaje final. El streaming es transporte:
no se persiste, no cambia el `.jsonl` y el replay compara el mismo golden.

### M6 — Vista de sesión para los transportes

Decisiones: D126.

`SessionView` y `groups()` proyectan en el store lo que el transporte necesita —modo, contención,
historial, aprobaciones y `lastSeq`— sin materializar la sesión ni abrir el árbol. HTTP responde
`{groups, quarantined}` y la CLI y el cliente web agrupan por workspace.

## Etapa 4 — Contexto

La etapa se ordena M8 → M9 con estrategia plugin-first: lo que decide contenido o política es un
componente, y lo que garantiza formato, log, reconstrucción e invariantes es núcleo. El prompt es un
servicio con secciones durables, el uso del proveedor se guarda junto al mensaje y la compactación
es un contrato con registro propio.

### M8a — Servicio de prompt

Decisiones: D127.

El prompt es un servicio con `section()`, `context()`, `prepare()` y `snapshot()`, persistido como
mensajes `system` con parches por nombre y colapsado por el proveedor al construir la petición.
`defaultComposition` reúne prompt, entorno, instrucciones del workspace y agente, y las secciones
sobreviven a la compactación sin reinjectarse.

### M8b — Contabilidad de tokens

Decisiones: D128.

El `usage` del proveedor se copia en el mensaje `assistant` y se expone por `tokenMeter`; la
estimación de respaldo (4 chars/token) cubre solo la cola aún no medida. `SessionView.usage` y
`/usage` muestran el consumo sin montar la sesión.

### M9 — Compactación de contexto

Decisiones: D129.

La compactación es un contrato con backend por defecto: el store persiste
`{summary, firstKeptEntryId, tokensBefore, usage?}` y deriva el contexto desde ese corte.
`maybeCompact()` corre antes de cada petición con waterfall y hook, y los transportes ganan
`compact` y `prompt`.

## Etapa 5 — Capacidades

La etapa empieza por M10, que cierra el ciclo del agente sobre el workspace: leer, escribir y
probar. Añade escritura con guarda de contenido, revisa la directriz plugin-first, integra MCP como
capacidad portable y estrena el lanzador con arneses y bins.

### M10 — Escritura y edición de archivos

Decisiones: D130.

La capacidad `fs` escribe y edita con guarda de versión por contenido: registra el hash de cada
lectura correcta y exige `conflict` si el archivo cambió. `fsWriteTools` es un componente aparte,
así que montar lectura no concede escritura y una tool que siempre fallaría no se registra.

### Revisión — directriz plugin-first

Decisiones: D131.

La comparación con DSH muestra que la escritura no siguió la estrategia de la etapa 4: guarda,
autorización, modo y escritura viven en una sola capacidad, y solo las tools quedaron como
componentes. Se documenta el reparto por capas y un checklist por entrega, y la descomposición queda
registrada como P14. La decisión es plugin; el enforcement no.

### Revisión — M10b: contrato portable de `fs`

Decisiones: D132.

El contrato se separa en tres piezas: identidades opacas (`FsTarget`/`FsVersion`) y `FsBackend` en
el núcleo, filesystem local como backend con roots, hash y lock, y la política en la capacidad. La
guarda conserva su fundamento y deja de ser contrato el mecanismo.

### M12.1 — Protocolo y transportes del cliente MCP

Primera entrega del cliente MCP: framing JSON-RPC 2.0 con correlación por `id`, plazos y
cancelación, transportes stdio y HTTP con entorno del hijo filtrado, y cliente que negocia, descubre
y llama. Sin SDK ni dependencias nuevas: el protocolo se apoya en estándares Web y el handle no se
publica como servicio.

### M12.2 — Plataformas y cliente raíz de MCP

La capacidad `mcp` entra en el contrato de plataforma y las tres plataformas implementan el puerto
de proceso bidireccional; el cliente se monta en la composición raíz. `smoke:mcp` es el primer e2e
real de stdio, con un servidor de ejemplo al que hace `initialize`, descubre `echo` y llama.

### M12.3 — Tools MCP por sesión, contención y exposición

Las tools MCP se registran por sesión con aprobación por llamada, se someten al modo de ejecución,
proyectan el resultado a texto acotado y `tool_search` expone las diferidas. Un catálogo todavía
`idle` falla al montar en vez de registrar tools que siempre fallan.

### M12.4 — HTTP de extremo a extremo

`smoke:mcp-http` levanta un servidor MCP en loopback y recorre `initialize` (JSON con
`Mcp-Session-Id`), `tools/list` (SSE) y `tools/call` (JSON). El transporte HTTP deja de probarse
solo con `fetch` falso y el smoke demuestra que el cliente conserva la sesión.

### Cierre de M12 — decisiones D133–D136

Decisiones: D133–D136.

Cierra la fase: MCP entra como capacidad portable, con autorización por llamada, identidad
determinista y resultado acotado.

### M15.1 — Núcleo del lanzador

El paquete nuevo `@rorqual/launcher` (host-free) separa la selección como dato del ciclo de
arranque, con gramática, composición, lanzamiento y render, y los modos `repl` y `serve`. `--show`
imprime la selección sin montar, los secretos se redactan y los errores de uso devuelven código 2.

### M15.2 — Arneses, bins y migración de ejemplos

Los tres arneses (`hosts/{deno,node,bun}`), los bins y la retirada de los nueve ejemplos duplicados:
cada arnés declara sus modos y el contrato de modos comprueba que todos montan, que `--show` no
filtra secretos y que los puertos ausentes fallan cerrados. El bin solo construye las `RootOptions`
y el entorno heredado se traduce a flags.

### M15.3 — `serve --ui` por host

`serve --ui` monta API y cliente con el mismo bin: cada arnés publica su mapa de assets, admite
`--ui-port 0` para un puerto efímero e imprime la dirección real. Los seis archivos
`web.ts`/`web-assets.ts` se retiran y el cliente web deja de ser un proceso aparte.

### Cierre de M15 — decisiones D137–D140

Decisiones: D137–D140.

El arranque queda descrito como dato: selección versionada, registro de modos en código, árbol raíz
en el lanzador y secretos fuera de la selección.

## Etapa 5 — M13 (perfiles de despliegue)

El perfil de despliegue pasa de decisión a código: el home se resuelve como dato, el perfil se lee
como fuente de selección y las composiciones se registran por nombre, con una composición rica que
monta aprobación, `fs` escribible y extensiones.

### M13.1 — El home como dato

`resolveHome`, `homeLayout` y `localLayout` resuelven el home con precedencia `RORQUAL_HOME`, `HOME`
y `USERPROFILE`, y sin convención la respuesta es `undefined`: no hay raíz inventada. El lanzador
resuelve `--sessions` > `--local` > home, falla cerrado nombrando `RORQUAL_HOME` y `--local` nunca
mueve el perfil.

### M13.2 — El perfil como fuente de selección

`ProfileReader` lee el archivo de perfil con esquema cerrado y digest SHA-256 canónico, y
`--profile`/`--list-profiles` alimentan una semilla CLI > perfil > default. La selección sube a v2
con su procedencia (`source`) y los errores de perfil salen con código 2 en vez de romper el bin.

### M13.3 — Composiciones registradas y composición rica

Las composiciones de sesión se registran en código con nombre, descripción, validador de opciones,
clases de operación y `build`; `resolveComposition` busca por nombre y valida sin montar. La
composición `capabilities` monta aprobación, `fs` escribible con sus tools y extensiones, y
`shell`/`web` solo con allowlist declarada.

### Cierre de M13 — decisiones D141–D146

Decisiones: D141–D146.

El despliegue queda resuelto por un archivo de selección: home como dato, perfil con digest y
composiciones registradas que el perfil elige y fija.

### Modo `ask` — D147

Decisiones: D147.

`rorqual ask` es un modo one-shot: abre el prompt del puerto `terminal`, lee una línea y hace una
única llamada a `ctx.llm.complete` con `tools: []`. No monta agente, prompt durable ni sesión, y el
host sanea los datos del entorno que publica `TerminalPort`.

---

## Etapa 5 — M14 (artefactos de extensión por perfil)

M14 convierte el perfil en la unidad de despliegue: el índice declara ámbito e intent, el host
valida el intent, la sesión instancia lo que el perfil declara, la instalación sale de la sesión
(modo `profile` con aprobación durable) y el artefacto gana descriptor y formato. La generación y la
reproducción que se añadieron encima se retiraron en M16.1; quedan al final como registro.

### M14.1 — El índice declara ámbito e intent

Decisiones: D148.

El registro durable de una instalación deja de ser anónimo: `scope` dice dónde vive y `intent`
declara qué consume y qué produce. El host de sesión escribía entonces `scope: "session"`, y la
aprobación y el índice pasaron a hablar del mismo ámbito. Un índice anterior se lee como sesión y su
declaración se interpreta como `intent`; el índice es append-only y la normalización ocurre en
memoria.

### M14.2 — El intent se valida contra el árbol

I7 se aplica al instalar y al restaurar, y `PENDING` deja de ser un estado aceptable. Antes de
escribir, el host comprueba cada key de `inject` con `ctx.get`; si falta alguna, la instalación se
rechaza con `state: "failed"`, el `unresolved` con las keys y un error que las nombra, y no se
escribe módulo ni índice. El chequeo posterior al montaje queda como defensa, no como ruta normal.

### M14.3 — El perfil se monta por sesión

El nombre del perfil viaja en la selección y en el `SessionConfig`, y el host lee el índice del
perfil además del de la sesión, prepara cada artefacto con el store de su ámbito y lo monta en el
árbol de la sesión: una declaración, una instancia por conversación (S1, I11). La precedencia S5
daba a la sesión sobre el perfil con el mismo id; S5 quedó inerte al retirarse la declaración de
sesión. La sesión nunca edita el perfil y el índice tiene un solo ámbito.

### M14.6 — Aprobación de perfil e instalación fuera de sesión

Decisiones: D150.

La aprobación durable se ata a `id@version` y al ámbito del perfil, y se escribe en
`profiles/<name>/extensions/approvals.jsonl`. `installProfileArtifact` valida la entrada con el
mismo `readCreateInput` de `create_component`, escribe el módulo en el store del perfil, anota el
`install` con `scope: "profile"` y su `intent`, y registra la aprobación; no monta nada, porque la
declaración no monta (I11) y S2 se aplica al abrir la sesión.

### M14.7 — El canal de instalación: modo `profile`

`rorqual --profile <nombre> profile --install <manifiesto>` no monta componentes ni crea sesión: lee
el manifiesto con la forma de `create_component`, lo valida, calcula el `id@hash` con
`contentVersion` y solo con una respuesta `y`/`yes` en el terminal llama a `installProfileArtifact`.
Es un modo del lanzador y no un subcomando, que la gramática de M15 rechaza; sin atajo no
interactivo, porque la decisión se toma con la persona delante.

### M14.8 — Descriptor de publicación y rango de harness

`ProfileArtifactDescriptor` declara `id`, `version` legible, `harness` (rango), `bundleHash`,
`sourceHash?`, `builtWith?` y `provenance`; `version` no es la identidad, que sigue siendo el hash
de contenido. `assertProfileDescriptor` valida antes de escribir contra `HARNESS_VERSION` y el rango
admite el subconjunto exacto, `>=`, `>`, `<=`, `<`, `=`, `^`, `~` y `*`, sin `||` ni pre-releases.
El descriptor se escribe en `meta/<id>.json` y el loader nunca lo importa (I13).

### M14.9 — Retirar un artefacto del perfil

`removeProfileArtifact` anexa `{ type: "remove", id, createdAt }` al índice y **no borra el
módulo**: la declaración manda y la recolección espera a que ninguna sesión abierta lo tenga
montado. Retirar reduce privilegios, así que no lleva la aprobación de P1/P2; la confirmación por
terminal y el registro `remove` son la decisión y la auditoría. `--install` y `--remove` son
mutuamente excluyentes.

### M14.10 — Formato del artefacto: `source` o `bundle`

`format` declara `source` (escrito a mano) o `bundle` (construido, con dependencias inlineadas). En
ambos casos el registro acepta **un archivo**; el formato es metadata de auditoría y no cambia el
loader. La validación exige procedencia `authored` para `source` y `builtWith` más procedencia
`built` para `bundle`; quien publica aporta `sourceHash` y `builtWith`, porque no hay builder
todavía.

### M14.14 — Cierre: el kit de autoría no es objetivo

Decisiones: D155.

No se construyen el kit de conformidad ni el cargador de desarrollo que el apéndice B del modelo
dejaba pendientes. La comparación con DSH lo respalda: un harness con un ecosistema mucho mayor no
tiene kit de conformidad para terceros, valida al instalar, inspecciona la API viva y usa HMR. En
Rorqual el ciclo real ya existe repartido entre `profile --install` y `POST /sessions/:id/reload`;
el kit solo tendría sentido con autores externos, y no hay contrato de autoría publicado.

### Decisiones retiradas por M16.1

Decisiones: D149, D151–D154.

La generación por sesión y su reproducción dejaron de existir (D158, D162). Se conservan los
identificadores para que la numeración siga siendo auditable.

## Etapa 5 — M16 (despliegue de extensiones)

M16 convierte la extensión en despliegue de perfil: el agente instala con aprobación humana, el
artefacto se construye de forma determinista y una composición Creator lo escribe. M16.1 retiró el
régimen anterior.

### M16.1 — Retirada de la autoextensión de sesión

Decisiones: D156–D163.

La Fase 7 había dejado un segundo régimen junto al perfil: el agente creaba un `mod.js` en la
sesión, con su índice, su aprobación, su tope y su ciclo de vida. M14 añadió el perfil como unidad
de declaración, pero mantuvo la sesión como unidad de carga y, para reproducirla, la generación, el
snapshot y la declaración archivada. M16.1 retira ese régimen entero: la extensión es **despliegue
de perfil** (D156) y la sesión solo instancia.

**Qué se retira.** Las tools `create_component`, `remove_component` y `list_components`,
`extensionCleanupComponent` y el seam de aprobación de la instalación de sesión;
`ExtensionStoreFactory.forSession`, `listSessions` y el índice `<home>/extensions/<sesión>/`;
`Extensions.install`/`remove` (el servicio pasa a solo lectura con `list`); el tope
`EXTENSION_MAX_PER_SESSION` (pasa a `EXTENSION_MAX_PER_PROFILE`, 16, ajustable con
`extensions.maxExtensions`, y el exceso se reporta); `extensionGeneration`, `GenerationSnapshot`,
`verifyGeneration`, `archiveDeclaration`, `archiveGenerationEntries` y `readGenerationEntries`; el
registro `generation` del `.jsonl` y el `profileDigest` de la cabecera; y los tests y el smoke
`smoke:extension`, en cuyo lugar quedan el host de perfil y `smoke:deployment`.

**Contrato resultante.**

- Formato de sesión **v6**: `{ v, id, createdAt, workspace?, mode?, profile? }`. `profile` es
  **metadata informativa**: dice con qué perfil nació, pero el montaje lo decide el lanzamiento.
- v4 y v5 se rechazan con un motivo explícito («retired by M16 (D162)») y la cuarentena genérica; no
  hay migración. v0–v3 siguen migrando en memoria.
- El host lee el índice del perfil, verifica el hash de cada artefacto, valida el `intent` contra el
  árbol y publica `extensions`; `scope: "session"` queda reservado y una línea que lo declare es
  malformada.
- El camino humano y de CI no cambia: `profile --install`, `profile --remove`, el descriptor y la
  aprobación durable siguen en `installProfileArtifact`/`removeProfileArtifact`.

Decisiones: D156–D163.

### M16.2 — Contrato de despliegue (hecho)

Decisiones: D164–D167.

El despliegue desde el agente existe. El manifiesto se valida como dato inerte, la aprobación se ata
a `(perfil, id@hash)`, `install_extension` y `remove_extension` escriben en el perfil, y cada
despliegue deja su rastro en el log de la sesión que lo pidió. `list_extensions` es de solo lectura
y se monta también en la composición ordinaria.

**Qué se añade.**

- **`ExtensionManifest`** (contratos): `id`, `purpose`, `version?`, `format`, `scope`, `entry`,
  `provides`, `consumes`, `effects`, `deps`, `capabilities`, `builtWith?`, `sourceHash?`,
  `provenance?`, `descriptor?`. `entry` es el **texto** del módulo, no una ruta: el manifiesto no
  nombra archivos del host y el mismo documento vale en cualquier runtime.
- **`readExtensionManifest`**: valida cada campo y aplica el lint de portabilidad al `entry`.
  Rechaza `format: "package"` con `unsupported_format` y `scope: "session"` con `unsupported_scope`
  —dos códigos nuevos en `HarnessErrorCode`, mapeados a 400 en HTTP—. Un `bundle` exige `builtWith`
  y `provenance: built`; un `source` con procedencia `built` se rechaza. `capabilities` es opcional
  y, si falta, todo queda **`unverified`**: la tarjeta no puede decir «no se observó red» sin
  decirlo.
- **`CapabilityReport`** con sus tres estados (`verified`/`declared`/`unverified`) y
  `unverifiedReport` como valor por defecto.
- **`DeploymentApproval`** reemplaza a `ProfileArtifactApproval`:
  `{ id, hash, profile, scope,
  capabilities, at }`. La identidad aprobada es el **hash**, no la
  etiqueta del autor, y el informe que se mostró viaja con la aprobación para que la auditoría no
  dependa de lo que el artefacto declare después. Los stores de Deno y Node validan la forma y que
  `profile` coincida con el perfil del archivo.
- **Tools** `install_extension`, `remove_extension` y `list_extensions` (`extension-tools.ts`).
  Instalar calcula el hash, muestra la tarjeta y, con `allowed`, escribe módulo, índice y
  aprobación; retirar solo anexa `remove` y no pide la aprobación de instalación porque reduce
  privilegios.
- **Rastro en el log**: evento `extension.deployed` (hook `serial`) y registro
  `{ type: "extension.deploy", deployment }` en el `.jsonl`, saltado por el lector como auditoría.
  El sobre anidado existe por una razón dura: `id` en la raíz es el id de la **entrada** del árbol
  (v2), así que el de la extensión va dentro, igual que `approval` con su auditoría.
- **Índice compartido**: `readExtensionIndex` sale a su propio módulo y lo usan el host y la tool de
  instalación. Antes de la tool el host era el único lector; con dos caminos, una divergencia
  instalaría algo que el montaje rechaza o contaría de menos y se saltaría el tope.
- **Tope**: `EXTENSION_MAX_PER_PROFILE` acota también las instalaciones; reinstalar un `id` ya
  declarado es una versión nueva y no suma.
- **Un solo manifiesto**: el canal humano (`profile --install`) acepta la forma de despliegue y la
  forma corta anterior. La de despliegue se traduce al índice (`consumes` → `inject`, `provides` →
  `provide`) y su informe de capacidades se guarda con la aprobación durable, así que el camino
  humano y el del agente instalan lo mismo.

Decisiones: D164–D167.

- El registro del log es
  `{ type: "extension.deploy", deployment: { action, id, hash?, profile, at } }` y no
  `{ type: "extension.install", id, hash, profile, at }` (Q1): la colisión con el `id` de la entrada
  del árbol obliga a anidar, y un solo tipo con `action` cubre instalar y retirar.
- El manifiesto lleva `purpose`, que el plan (§4.1) no listaba: la tarjeta de D157 lo muestra y el
  registro `install` del índice ya lo exigía.
- La confirmación extra es una segunda tarjeta, no el nombre escrito (P20). El efecto de D157 —«no
  aprobar por inercia»— se conserva; la forma cambia.

**Pendiente.** M16.3 (`BuilderPort` y el análisis que produce `verified`), M16.4 (composición
Creator que monta instalar y retirar, recarga automática tras instalar, e2e) y M16.5 (publicación).
Hasta M16.4, la única vía de instalación con agente es montar las tools a mano; el camino humano
sigue siendo `profile --install`.

**Validación.** `deno task verify` en 0: **817** pruebas en Deno y en Node (19 nuevas: 17 de
despliegue, 1 de la regla de política y 1 del manifiesto en el camino humano), contratos
**27/28/27** y modos **17/17/17**. `deno fmt`, `deno lint`, `deno task check` y
`deno task check:no-host` limpios.

### M16.3 — Builder de autoría y análisis de capacidades (hecho)

Decisiones: D168–D170.

El builder existe como **puerto** y el informe de capacidades deja de ser una promesa del autor.

**Qué se añade.**

- **`BuilderPort`** con `BuildInput` (`entry`, `files?`, `externals?`, `target?`) y `BuildOutput`
  (`bundle`, `hash`, `sourceHash?`, `builtWith`, `capabilities`).
- **`staticBuilder`**: implementación de referencia **sin dependencias**. Valida el módulo con el
  lint, lo normaliza (sin espacios al final y con un único salto), calcula `hash` del bundle y
  `sourceHash` de las fuentes, y analiza el bundle final. `files` se rechaza con `not_implemented`:
  aceptar archivos y construir solo el primero produciría un bundle que no es el artefacto escrito.
- **`analyzeSource`**: análisis estático, no exhaustivo, con los tres estados de D160. `verified` es
  lo observado —incluida la ausencia—, `unverified` es lo que el escaneo no puede enumerar (un hook
  con nombre no literal, globals alcanzables por `globalThis`), y `declared` aparece al fusionar.
- **`mergeCapabilityReports`** y **`capabilityReportFor`**: lo observado manda; lo declarado solo
  rellena lo que el escaneo no determinó y entonces se muestra como `declared`.
- **El lint de portabilidad se completa** con la tabla de D160: `document`, `window`,
  `localStorage`, `indexedDB` y `WebSocket` directo se rechazan. El `globals` del informe documenta
  lo que se vio incluso cuando el artefacto se rechaza por ello.
- **El informe llega a la aprobación**: la tool y `profile --install` guardan y muestran
  `capabilityReportFor(entry, declarado)`, así que `approvals.jsonl` dice lo que el escaneo observó
  y no lo que el artefacto afirmó.

Decisiones: D168–D170.

### M16.4 — Creator, recarga automática y e2e (hecho)

Decisiones: D171–D172.

El ciclo completo funciona de punta a punta: el agente construye, instala en su perfil y la sesión
recarga sola al cerrar el turno.

**Qué se añade.**

- **Composición `creator`** (`creatorComposition`): entrada registrada, no un modo del lanzador
  (D161). Monta lo de `capabilities` —aprobación, `fs` escribible, `web`/`shell` si el despliegue
  los declara— más el host de extensiones, `install_extension`, `remove_extension`,
  `list_extensions` y `build_extension`, con el agente al final. Sin store falla donde se declara:
  no hay perfil donde desplegar.
- **`build_extension`** (`authoringTools`): valida el fuente con el lector del manifiesto, llama al
  builder y devuelve el **manifiesto listo para instalar** (`format: "bundle"`, procedencia `built`,
  `builtWith`, `sourceHash` y el informe fusionado). La salida se revalida con el mismo lector, así
  que lo que devuelve la acepta `install_extension`; construir no tiene efectos y no pide
  aprobación.
- **Recarga diferida tras instalar** (plan §3.3, paso 5): el árbol que corre la tool no puede
  remontarse a sí mismo —la sesión está `running` durante el turno y `reload` exige `idle`—, así que
  el despliegue en el perfil propio marca la sesión y la recarga ocurre al cerrar el run. Instalar
  en otro perfil no recarga.
- **Evento `run.settled`**: se publica después de liberar el lease. Es el aviso que necesita quien
  tenga que actuar sobre una sesión quieta; reaccionar a `run.completed` todavía encuentra la sesión
  ocupada.
- **Registro del Creator en los tres arneses**: el perfil elige `creator` por nombre y el entrypoint
  la registra junto a `capabilities` cuando hay home y store.

Decisiones: D171–D172.

### Cierre de la Fase 14 (D173)

Decisiones: D173.

La fase se cierra con **M16.5 fuera de alcance por ahora**. El ciclo funcional está completo y
probado: el agente construye con `build_extension`, la tarjeta se ata a `(perfil, id@hash)`, la
aprobación durable guarda el informe observado, la instalación escribe en el perfil y la sesión
recarga al cerrar el run para montar el artefacto. Publicar el paquete de autoría añade
distribución, no capacidad: `docs/distribucion.md` ya tiene el procedimiento y la guía de uso
documenta el manifiesto, el perfil `creator` y el canal humano.

---

## Etapa 6 — M17 (REPL extensible por plugins)

M17 nace de aplicar D131 al REPL: [`cli.ts`](../rorqual/src/cli.ts) mezclaba el bucle de entrada,
diecinueve comandos y presentación, `/help` era una cadena literal y la salida no se podía
sustituir. La entrega se parte en dos: **(a) seams**, hecha, y **(b) features**, en curso: el
streaming del texto en vuelo (M17.2, D176), el color ANSI (M17.3, D177) y el formato por tool
(M17.4, D178) están hechos; quedan el markdown, `/export`, `/status`, `/approvals` y la cola de
entrada.

### M17.1 — Comandos y presentación como componentes (hecho)

Decisiones: D174–D175.

**Qué cambia.**

- **`commands` como servicio.** [`commands.ts`](../rorqual/src/commands.ts) define el contrato
  (`CliCommand`, `Commands`, `CommandSurface`) y `commandsComponent`, que provee un registro con
  `add`/`list`/`resolve`. [`core-commands.ts`](../rorqual/src/core-commands.ts) registra los
  diecinueve built-ins en una tabla; el bucle solo resuelve y despacha.
- **`presenter` como servicio opcional.** [`presenter.ts`](../rorqual/src/presenter.ts) define el
  contrato y `linePresenter`, que reproduce **exactamente** la salida de M15 —prefijos, truncado a
  500 caracteres y detalle de aprobación—. El bucle usa `ctx.get("presenter", false)`: sin presenter
  montado cae en el de por defecto, y un componente que lo provea lo sustituye sin tocar la
  composición.
- **`/help` derivado y `requires`.** Cada comando declara los servicios que necesita. `/help` se
  construye desde el registro y **oculta** lo que la composición no monta (`/rules` y `/revoke` sin
  `approvalRules`); el despacho comprueba `requires` antes de ejecutar y falla cerrado nombrando la
  key. Ya no se anuncian comandos inexistentes.
- **Resolución por nombre, alias y prefijo.** `/he` resuelve `/help`; un prefijo ambiguo (`/st` con
  `/status` y `/stay`) no elige: la CLI lista los candidatos.
- **`RootOptions.plugins`.** El lanzador monta componentes raíz del host después del árbol base
  —`events`, `llm`, `tools`, `commands`, `sessionStore`, `runManager`— y antes del modo. Es el seam
  para añadir comandos o sustituir la presentación sin recomponer el modo.
- **Montaje.** El registro `commands` vive en la raíz; los built-ins los monta `repl`, así que
  `serve` no carga la CLI. `--show repl` declara `core-commands` y `cli`.

### M17.2 — Texto en vuelo en el REPL (hecho)

Decisiones: D176.

**Qué cambia.**

- **`OutputPort` con `write` opcional.** [`presenter.ts`](../rorqual/src/presenter.ts) define la
  salida de la CLI como una función de líneas que puede llevar `write` para trozos sin salto. Los
  tres arnesses lo adjuntan solo con un terminal interactivo (`stdin` y `stdout` TTY); una tubería
  no lo aporta y la salida no cambia.
- **`linePresenter` pinta `run.delta`.** Bajo el prefijo `Assistant:`, escribe cada delta según
  llega, cierra el renglón antes de cualquier otra línea (`flush`, idempotente) y no repite el texto
  cuando llega el `run.message` assistant, que sigue siendo el contenido canónico. Un delta vacío no
  abre renglón; sin `write` los deltas se ignoran.
- **El bucle cierra antes de sus líneas.** [`cli.ts`](../rorqual/src/cli.ts) llama a
  `presenter.flush()` antes de imprimir un mensaje propio o de un comando, y en `finally`, para que
  `/quit`, EOF o un comando a mitad de stream no dejen el renglón abierto.

### M17.3 — Color ANSI en la presentación (hecho)

Decisiones: D177.

**Qué cambia.**

- **`terminal` llega a `repl`.** `LauncherPorts.terminal` ya existía para `ask`; `repl` lo pasa a
  `CliOptions` y la presentación dispone de `interactive`, `columns` y hechos allowlisted.
- **`ansi.ts`.** Codifica SGR —énfasis y cinco colores, sin cursor— y decide capacidad con
  `supportsColor`: terminal interactivo, `TERM` distinto de `dumb` y sin `NO_COLOR` no vacío. El
  harness no lee el entorno: el hecho `no-color` lo aportan las tres plataformas.
- **Paleta del presenter.** `linePresenter` recibe un `Styler` ya decidido y colorea el prefijo del
  assistant, el nombre de la tool, el estado del run, la tarjeta de aprobación y su prompt. Sin
  `Styler` la salida es la de M15, así que tests y tuberías no cambian.
- **Alcance.** Sin `output.write` no hay streaming; sin terminal interactivo no hay ANSI. La
  combinación mantiene la paridad byte a byte en pipes y CI.

### M17.4 — Formato por tool: `read_file`, `write_file` y `run_command` (hecho)

Decisiones: D178.

**Qué cambia.**

- **`tool-view.ts`.** Contrato `ToolView` (`call`/`result`) que devuelve líneas de `Segment` con
  tono semántico, nunca ANSI: `name`, `target`, `dim`, `ok`, `fail`, `warn`, `add` y `remove`.
  Vistas para `read_file`, `write_file`, `edit_file` (reutiliza la de escritura) y `run_command`;
  `list_dir` y cualquier tool nueva caen en el formato anterior.
- **Gramática.** Una cabecera por llamada —`<tool> <objetivo>`— y un cuerpo sangrado dos espacios
  con los hechos del resultado. Sin cajas ni glifos: `ansi.ts` no dibuja y P16 sigue siendo la TUI.
- **`read_file`.** `326 lines · 12.1 KiB`; no vuelca el contenido, que es del modelo.
- **`write_file`/`edit_file`.** `created · 14 lines · 512 B` o `updated · 614 B · +2 -1` con el
  tramo cambiado (`-` rojo, `+` verde). El diff sale de `before`/`after` del backend; si no vienen o
  el tramo excede el presupuesto, se queda en el resumen.
- **`run_command`.** `exit 0 · 2 lines` en verde (rojo si `exit ≠ 0`) y la salida debajo; `stderr`
  va dim si el comando terminó bien y rojo si falló; `truncated` en amarillo.
- **Emparejamiento.** El presenter recuerda las llamadas por `toolCallId` para que el resultado sepa
  la ruta o el argv, y las olvida al terminar el run.
- **Presupuesto.** Diff de 12 líneas cambiadas, 10 de `stdout`, 4 de `stderr`, objetivo de 64
  caracteres y error de 160, con `… (N more)` para el resto.
- **Saneado.** La salida de una tool pierde secuencias CSI y controles C0/C1 (salvo tabulador y
  salto): ni el `\u001b[2J` de un comando ni el de un archivo leído pueden tocar la terminal.
- **CLI.** `linePresenter({ interactive })`; `cli.ts` lo deriva de `terminal.interactive`. Sin TTY
  no hay cabecera ni cuerpo: la salida de una tubería sigue siendo la de M15.

## Etapa 7 — M18 (serve y web como plugins)

### M18.0 — Registro de diseño (D179)

Decisiones: D179.

El diseño vigente es [`modo-serve.md`](modo-serve.md), que sustituye a `serve-plugin-first.md` y a
`cliente-web-borrador.md`. Esta entrada registra las decisiones cerradas en conversación y la deuda
que abre el cambio; la implementación sigue el orden del documento: contratos primero, después un
carrier mínimo con `health`, después superficies, admisión y cliente.

### M18.1 — Implementación (fases 0–8)

**Contratos y validación (fases 0–1).** `HttpCarrier`, `HttpSurfaceRoute`, `HttpFacts`,
`HttpAccess`, `HttpRequestContext`, `Principal`, `HttpInterceptor`, `HttpPipeline`, `HttpWire`,
`HttpObserve` en `rorqual/src/contracts.ts`; validador puro `validateSurfaceComposition` con los 9
invariantes de §7 (`http-validate.ts`, 16 pruebas por invariante).

**Carrier, wire y health (fase 2).** `jsonWireComponent` (`http-wire.ts`) con el sobre
`{ error: { code, message } }`; `carrierComponent` (`http-carrier.ts`) con
`register`/`upgrade`/`fallback`/`read`/`listen`/`close`, parámetros `:param` y pipeline `before` en
orden / `after` en inverso; `healthComponent` (`http-health.ts`). Eliminados
`httpComponent`/`HttpRuntime`/`HttpRoute`/`HttpServer`/`httpServer` sin shim (D179).

**Superficies (fase 3).** `sessionRoutesComponent`, `approvalRoutesComponent`,
`approvalRulesRoutesComponent` (`http-sessions.ts`) con `access: "principal"` y handlers
`(request, { params, principal, signal })`, JSON por `wire.json`; SSE migrado a
`inject: ["http", …]`.

**Admisión (fase 4).** `trustComponent` (fence siempre: Host/Origin/`sec-fetch-site` contra bind y
`trustedHosts`, validada al arrancar), `bearerIdentityComponent` y `noneIdentityComponent` (loopback
o deniega), `ownerAccessComponent` y `limitsComponent` (cuota por credencial, 429). `read()` en
proceso no corre el pipeline: quien llama ya admitió al principal. `serve` genera token si no se
pasa `--token` y rechaza `--anonymous` con bind no loopback.

**Protocolo y observación (fase 5).** `corsComponent` (preflight 204, cabeceras en peticiones
reales) y `observeComponent` (sumidero + `x-request-id` en toda respuesta por socket). El `Origin`
también pasa si está en `trustedHosts`.

**Composiciones `serve`/`web` (fase 6).** `serve`: bearer, sin cliente, sin `--ui`. `web` (nueva,
`launcher/src/modes/web.ts`): cookie + `POST /auth/exchange` (`http-auth.ts`,
`Set-Cookie HttpOnly; SameSite=Strict`), fallback SPA (`assetsUiComponent`, `http-assets.ts`) sobre
los assets del host en el mismo origen. Eliminado el servidor de assets por segundo puerto
(`launcher/src/modes/assets.ts`).

**Cliente (fase 7).** `web/lib/api.js`: `credentials: "include"` en todas las peticiones, canje
transparente ante 401 (una vez) con `exchange()` expuesto; `web/lib/sse.js` con
`credentials: "include"`. Frente a `serve` el canje no existe y el 401 se conserva.

**Retirada (fase 8, cierre de P21).** Sin restos de la implementación anterior: ni `httpComponent`,
ni `--ui`/`--ui-port`, ni segundo puerto de assets, ni key `httpServer`. Tareas `example:*:ui`
apuntan a `web`; guías actualizadas (`guia-uso`, `guia-node`, `guia-bun`, README).

**Verificación M18.** `deno task verify` en 0; suite **925** pruebas; `smoke:http` y `smoke:web` en
verde contra socket real (con admisión y CORS). La deuda P21 queda cerrada. Provisionales de D179
pendientes de uso real: `policy` (primer consumidor), `Principal` en `http.observe`, y el roster de
plugins (`plugins.ui`).

## Etapa 7 — M19 (`web` operable y decisión del replanteo)

### M19.0 — El replanteo es una bifurcación (D180)

Decisiones: D180.

El replanteo de `web` quedó registrado en `modo-serve.md` §11 como dos caminos: roster de cliente
(`plugins.ui`) y superficie por perfil (S3-lite). La revisión concluyó que **no son etapas de un
mismo trabajo**, y que la dependencia que sugería encadenarlos no existe.

### M19.1 — Enlace de lanzamiento, catálogo único y cliente básico (D181)

Decisiones: D181.

**Qué cambia.**

- **Enlace de lanzamiento.** `authLaunchComponent` registra `GET /auth/launch?t=…` como ruta
  `public`: si el token de un solo uso coincide, deja la cookie `HttpOnly; SameSite=Strict` y
  redirige a `/`; si no, sirve una página de enlace inválido con `401`. El token vive en memoria del
  proceso y se imprime con el puerto real en `onListen`, así que el token del operador no aparece en
  la barra de direcciones, ni en el historial, ni en `sessionStorage`. `POST /auth/exchange` se
  conserva para clientes de script.
- **Cliente básico.** `web/index.html` es de dos paneles —sesiones y conversación— sin formulario de
  conexión ni base URL: `app.js` usa el origen de la página y la cookie viaja sola. Un `401` ya no
  es un error genérico: el cliente dice que hay que abrir el enlace de lanzamiento. La lógica pura
  de `web/lib/` no cambió.
- **Catálogo único de assets.** `hosts/shared/assets.ts` es el único sitio donde viven rutas, tipos
  y CSP. Deno y Bun aportan textos; Node lee del disco. La tabla falla al construirse si a un host
  le falta un archivo del catálogo o si declara uno que no se sirve.
- **CSP y CORS.** La CSP pasa a `default-src 'self'` con `connect-src 'self'`: sin destinos externos
  no hay a dónde mandar la sesión. `web` deja de montar `http.cors` y pierde `--origins`; `serve`
  conserva ambos.
- **Fallo encontrado al cerrar el catálogo.** `app.js` importaba `./lib/streaming.js` y ningún host
  servía esa ruta: el cliente quedaba en blanco con un `404` de módulo. El smoke comprobaba una
  lista de rutas copiada a mano que tampoco lo incluía, así que nadie lo veía. Ahora el smoke deriva
  las rutas del catálogo y comprueba **cada import de `app.js`** contra él.

**Validación.** 5 pruebas del catálogo (rutas únicas, falta y sobra de archivos, 404/405/HEAD, CSP
de mismo origen), la prueba de composición `web` reescrita al flujo de lanzamiento —cookie,
redirección, un solo uso y ausencia del token del operador en la salida— y `smoke:web` con 36
comprobaciones, incluida la de imports contra catálogo. La suite queda en **930** pruebas y
`deno task verify` en 0.

### M20 — Superficie por perfil (S3-lite, D182)

Decisiones: D182.

El camino 2 de D180: que un artefacto de perfil alcance la superficie del proceso. Lo que se
implementa es el montaje, no un runtime nuevo: el artefacto sigue siendo un módulo de un archivo
aprobado por hash y el carrier sigue siendo el de M18.

**Qué cambia.**

- **`mount` en el despliegue.** `mount: "session" | "profile"` en `CreateComponentInput` y en
  `ExtensionManifest`, en la línea `install` del índice y en la aprobación durable. Omitido es
  `session`, así que los artefactos y las aprobaciones anteriores a M20 siguen valiendo. Un valor
  desconocido en el índice es una línea malformada: no se adivina el ámbito de montaje.
- **Host de superficie.** `profileExtensionHostComponent` lee el índice del perfil, verifica el hash
  del módulo, valida el `inject` contra el árbol del proceso y monta el artefacto con el `Loader`,
  una sola vez por proceso. `http` es una dependencia opcional del host: en un modo sin carrier el
  host arranca y reporta que el artefacto no puede activarse, en vez de que desaparezca en silencio.
  Los avisos de montaje y los fallos salen por la salida del modo.
- **Host de sesión.** Omite las entradas con `mount: "profile"`: una por conversación sería justo lo
  que S3-lite evita. Las de `session` siguen igual (S1).
- **Lanzador.** `Composition.mount` recibe la selección como quinto argumento; `serve` y `web`
  montan la superficie del perfil seleccionado después del carrier y solo con `--profile`. `repl` y
  `ask` no la montan: no tienen `http`, y un artefacto de superficie no corre en un modo sin
  superficie. `--show` la lista como `profile-extensions`.
- **Invariante 10.** Se aplica en ejecución, no en el validador estático: `carrier.register` rechaza
  una ruta sin `access` (`assertSurfaceRoute`) y el host verifica el hash del módulo contra la
  versión del índice antes de importarlo.
- **Tools de despliegue.** `install_extension` y `build_extension` aceptan `mount` en el esquema y
  lo devuelven en el resultado; la nota de la instalación distingue el artefacto de superficie —que
  arranca en el siguiente `serve`/`web`— del de sesión, que se monta al recargar.

## Etapa 8 — M22 (markdown en el cliente web)

### M22.0 — El tokenizador se presta y el mapper es propio (D183)

Decisiones: D183.

El cliente pinta los mensajes como texto literal en cuatro sitios de `web/app.js`
([`app.js`](../web/app.js#L591), `:598`, `:605` y `:621`), y la comparación lo tenía por la primera
brecha visible de producto (P0 #2 de la comparativa del modo web). El plan queda en
[`markdown-cliente-web.md`](archive/markdown-cliente-web.md), con las cuatro opciones de tokenizador
y las cuatro de streaming con sus costes; esta entrada registra la decisión, no la implementación.

**Qué cambia (cuando se implemente).** Un asset vendorizado —`marked@18.2.0`, 50.508 B, MIT, sha256
`162194ea902a9d6eca6011bb42b5732991ca650e017d0375b76f4204810c6c14`, sin dependencias, sin DOM ni
`eval`— del que se usa **solo** `lexer`; un mapper propio de tokens a nodos en
`web/lib/markdown.js`, con la fábrica de nodos inyectada para probarlo sin DOM; render al cerrar el
mensaje (opción 1); estilos acotados a `.message-content`; y una entrada en el catálogo más los dos
hosts que declaran cada archivo. Nada de servidor.

### M22.4 — El resultado de una tool nace plegado (hecho)

El cliente pintaba el resultado de cada tool como un `<pre>` completo dentro de la tarjeta
([`app.js`](../web/app.js#L663)): `read_file` devuelve el archivo entero, `write_file` un sobre con
`before` y `after` —el contenido anterior y el escrito— y `run_command` la salida del proceso. En
una sesión real eso llena el transcript y esconde la conversación; la comparación ya lo marcaba como
tarjeta genérica (la comparativa del modo web).

**Qué cambia.** El cuerpo del resultado va en un `<details>` que nace cerrado y el `<summary>` lleva
el resumen que produce [`web/lib/tool-result.js`](../web/lib/tool-result.js): líneas y bytes, el
código de salida de `run_command`, la operación y el tamaño de una escritura, o el fallo —en rojo,
porque esconder un error tras un clic sería lo peor que puede hacer el plegado—. El JSON de la
llamada sigue a la vista, y el resultado huérfano de un `tool` sin llamada en la ventana usa el
mismo bloque.

**Por qué el estado no vive en el nodo.** El transcript se repinta entero con cada mensaje
(`replaceChildren`), así que un `<details>` abierto se cerraría en el siguiente `run.message`:
`expandedResults` guarda las claves desplegadas y se vacía al cambiar de sesión, como ya hace la
confirmación de borrado (F4).

**Reconocimiento de formas.** Las del sobre de las tools —`{"error": "…"}`, `{code, stdout, stderr}`
y `{operation, bytes, after}`— se repiten aquí de [`tool-view.ts`](../rorqual/src/tool-view.ts), que
sigue siendo la presentación de la CLI: el cliente se sirve sin build y no comparte código con el
harness. Falla abierto como aquella: un resultado que no reconoce se resume con líneas y bytes y la
tarjeta no se rompe. Un texto de más de 4096 bytes no se intenta leer como error, para no confundir
un archivo leído con un fallo de la tool.

**Validación.** 13 pruebas puras nuevas en
[`web/tests/tool-result.test.ts`](../web/tests/tool-result.test.ts) —suite en **974**—, `smoke:web`
en verde con el asset nuevo en el catálogo y en los hosts Deno, Node y Bun, y `deno check`,
`deno fmt --check` y `deno lint` limpios. Sin pruebas de DOM: el `<details>` es del navegador y la
suite no tiene navegador.

**Queda.** El JSON de la llamada sigue visible entero —`write_file` lleva ahí el contenido que
escribe—; plegarlo o darle formato por tool es el P0 #3 de la comparativa del modo web.

## Etapa 8 — M21 (ACP para editores)

### M21.0–M21.3 — El subconjunto de ACP y sus tres decisiones (D184–D186)

Decisiones: D184–D186.

Un editor —Zed y cualquier cliente ACP— arranca un agente como proceso hijo y habla JSON-RPC por
`stdin`/`stdout`. Rorqual no podía ser ese hijo: sus transportes eran HTTP/SSE (`serve`/`web`) y
terminal (`repl`). El plan queda en [`modo-acp.md`](modo-acp.md), con el subconjunto congelado
contra el esquema v1 estable y el reparto entre harness y lanzador; estas tres decisiones lo cierran
y M21.1 + M21.3 lo implementan.

### M21.3 (revisión) — Zed reenvía sus MCP y el rechazo rompía el alta (D187)

Decisiones: D187.

La integración con Zed funcionó a la primera salvo un detalle que el plan no había previsto: Zed
manda **siempre** los servidores MCP configurados en el proyecto dentro de `session/new`, sin mirar
`mcpCapabilities`. Con un MCP cualquiera declarado en el editor, Rorqual respondía `-32602` y el
hilo no se creaba, con un error que el usuario no podía arreglar desde el agente.

## Etapa 9 — M23 (MCP por sesión)

### M23.1–M23.5 — El servidor MCP del cliente se monta en la sesión (D188–D190)

Decisiones: D188–D190.

Nace de integrar M21 con Zed: el editor reenvía sus servidores MCP en cada alta, y D187 los ignoraba
con aviso porque la conexión MCP se montaba una vez por proceso. Esta entrega los convierte en
estado de la sesión. El plan está en [`mcp-por-sesion.md`](archive/mcp-por-sesion.md).

### M21.6 (parte) — Reabrir un hilo reenvía la conversación (D191)

Decisiones: D191.

Al usar ACP desde un editor apareció el síntoma de D186: al reabrir un hilo, el editor avisaba «este
agente no puede ver mensajes anteriores». La sesión continuaba donde estaba —`session/resume` ya
montaba el árbol—, pero el panel no tenía nada que pintar porque `loadSession` estaba fuera de v1.

### M21.5–M21.6 (cierre) — Texto agrupado, id de llamada y ventana de contexto (D192)

Decisiones: D192.

Tres cabos del plan, cerrados con la integración en uso.

### Corrección — Los comandos de ejemplo conceden escritura en el workspace

Al usar ACP desde un editor apareció que `write_file` y `edit_file` fallaban con `NotCapable`: las
tareas `example:deno:*` y los comandos de la guía concedían `--allow-write` solo al home. El permiso
del runtime y la contención del harness son capas distintas: el primero acota el **proceso** y las
raíces de `fs` acotan al **agente**; un agente que edita necesita las dos. Se añade `.` —el
directorio de trabajo, que el lanzador usa como workspace— a `repl`, `serve`, `web`, `acp` y a los
ejemplos con perfil `dev`/`creator`. `ask` y el modo de mantenimiento `profile` lo dejan como
estaba: no montan tools ni escriben en el workspace. La receta de contenedor de
[`confianza.md`](confianza.md) §4 tampoco cambia: ahí el workspace es autoridad de solo lectura y el
estado vive en el home. La distinción queda escrita en §5 del mismo documento.

## Etapa 10 — M11 (subagentes)

### M11.0 — El ciclo del agente se pide sin montarlo (hecho)

`runLoop(options)` es ahora la unidad del ciclo: recibe `llm`, `tools`, `session`, `input`,
`maxTurns`, `prompt?`, `compaction?`, `signal?` y `onTextDelta?`, y devuelve
`{ output, stopReason }`. `agentComponent` queda como adaptador: conserva el `RangeError` de
`maxTurns` al construir y convierte `max-turns` en el mismo error de antes, así que el camino del
agente no cambia de comportamiento. El motivo no es la clave `agent` —un árbol derivado tiene
registro propio y no colisiona—: el ciclo solo existía como servicio montado y devolvía un `string`,
y el subagente necesita además la salida parcial y el uso. La salida parcial se conserva porque
agotar los turnos no es un fallo del bucle sino un resultado terminal.

**Validación.** 2 pruebas nuevas: el ciclo corre con un `ToolSet` y un `Session` inyectados sin
publicar `agent`, y agotar los turnos devuelve la salida parcial en vez de lanzarla. Suite en
**1037** y `deno task verify` en 0.

### M11.1 — El resolvedor de composición con techo (D194, D195, D198)

Decisiones: D194–D195, D198.

`compositionResolver` resuelve un preset contra el `AuthorityCeiling` del padre y devuelve
`{ name, kinds, tools, approval, mount }`. Todo lo que puede fallar falla **al resolver**: preset
desconocido, `kind` que el padre no produce, tool ausente del registro del padre, tool marcada con
`authority: "service"` y preset duplicado. La política del hijo no se copia: se degrada en cada
llamada, y `mount` monta la fase 2 en orden de declaración y devuelve su retirada.

### M11.2 — El árbol hijo, en dos fases (D193)

Decisiones: D193.

`subagentComponent` publica el servicio `subagent` y corre un preset en un `Context.create()`
propio. La **fase 1** monta la autoridad y el andamiaje —bus propio, `llm` del padre, tools
heredadas del seam, `Session` de memoria, `containment` heredado, `prompt` con la declaración de
ámbito y `approval` con la política degradada—; la **fase 2** monta el árbol del preset. El hijo
publica en su propio bus, así que ni el stream ni la auditoría del padre lo ven (P26).

La autoridad del padre se evalúa **con el `sessionId` del padre**: una política que mire la sesión
tiene que decidir sobre la sesión que delegó, no sobre el hijo. Sin `approval` montado en el padre
la autoridad es `deny` para todo, que es lo mismo que el padre podría conceder. `run` devuelve
salida, uso y motivo; abortar o fallar la ejecución son resultados, no excepciones, y el árbol se
retira en el `finally`. La profundidad se guarda dos veces: el resolvedor rechaza un nombre
`subagent*` y el montaje rechaza una tool `subagent*` registrada por el preset.

### M11.3 — Una tool por preset (D199)

Decisiones: D199.

`subagentTool({ name, preset, description? })` registra la tool que delega y el servicio hace el
resto. El `inputSchema` expone **solo** `prompt`: el preset lo fija la herramienta, y profundidad,
cupo, política, modelo y `cwd` no son decisiones del modelo. La tool no declara `approval` —no
ejecuta nada por sí misma y lo que el hijo haga pasa por su política degradada, más estricta que la
del padre—, así que delegar no abre una solicitud humana. El resultado se rinde con un pie de motivo
y uso (`[subagent_explore: completed · 7 in / 3 out]`) para que el padre vea por qué terminó el hijo
y cuánto costó, aunque el transcript del hijo sea efímero.

La profundidad se guarda también aquí: el resolvedor rechaza un nombre `subagent*` en la allowlist y
el montaje rechaza tanto una tool `subagent*` registrada por el preset como la propia capacidad
montada en el árbol hijo.

### M11.4 — La entrada `delegating` (D196)

Decisiones: D196.

`delegatingComposition` es `capabilities` con la capacidad `subagent` montada y una tool por preset:
`subagent_explore` (lectura) y `subagent_work` (escritura). Los tres hosts la registran junto a
`capabilities` y `creator`, así que un perfil la elige por nombre y ningún perfil existente cambia
de superficie. Los presets montan su propio `fs` con los puertos del despliegue y la misma raíz: la
capacidad corre en el árbol del hijo, de modo que su `authorize` lee el `approval` del hijo, delega
en `fsTools`/`fsWriteTools` y no hereda nada marcado `service`. Cada preset añade su sección de rol
y las instrucciones del proyecto si la composición las monta.

El tope vive en la entrada: `maxTurns: 20` y `maxConcurrent: 4` para los hijos, porque la
profundidad es fija en 1 y el cupo es la palanca de coste.

### M11.5 — Fan-out acotado

La tool acepta `tasks` (1 a 4) además de `prompt`, con exactamente una de las dos formas: mezclarlas
es ambiguo y se rechaza. Las tareas corren en paralelo y el resultado se agrega **en orden de
tarea**, con el uso sumado al final, aunque una tarea lenta termine la última.

El cupo pasa de rechazo a **cola**: un hijo espera turno en vez de fallar, así un fan-out no pierde
tareas porque otra llamada esté corriendo y el tope real de hijos vivos sigue siendo el declarado.
La cola no puede bloquearse: un hijo no puede delegar (profundidad 1).

**Validación.** 2 pruebas nuevas: el fan-out agrega en orden con la primera tarea más lenta, y más
de cuatro tareas o mezclar `prompt` con `tasks` fallan cerrado; la prueba del cupo pasa a comprobar
la cola. Suite en **1063** y `deno task verify` en 0.

### M11.6 — Documentación y cierre (D197, D200)

Decisiones: D197, D200.

[`confianza.md`](confianza.md) declara que un subagente **no mueve la frontera**: corre en el mismo
proceso, con el mismo `fs` y el mismo runner, hereda la contención del padre y su aprobación
degradada, y las capacidades que autorizan en su propio servicio se montan en el árbol del hijo.
También declara el hueco: sus operaciones no entran en la auditoría durable del padre, y el
resultado de la tool es el único registro, con su uso. [`README.md`](../README.md) anuncia la
capacidad y la entrada `delegating`, y [`subagentes.md`](subagentes.md) queda marcado como
implementado.

---

## Etapa 11 — Cierre de las decisiones del nivel 3 (D201–D225)

Decisiones: D201–D225.

[`nivel-3.md`](nivel-3.md) planteó 23 decisiones con identificador —más la N3-A16 que abrió la
revisión, 24 en total— y cuatro preguntas residuales, sin cerrar ninguna. Esta etapa las cierra una
a una, con el código como evidencia y no con el documento. El nivel 3 **sigue sin implementarse**:
lo que cambia es que su diseño deja de ser una propuesta.

El efecto de conjunto no es el que el documento anticipaba. Tres etapas se reducen a dos: la Etapa C
—rangos, registro y publicación— **sale del plan** porque sin registro los rangos no son
verificables (D205). Y el eje que ordena casi todo lo demás resulta no ser el loader sino la
**identidad**: el cierre de artefactos con hash es lo que hace verificable la composición, y es lo
que separa a Rorqual de DSH, que resuelve por rangos porque tiene npm detrás.

## Etapa 12 — A1. El perfil v2 y el cierre como dato (D209, D212, D225)

Primera entrega de la Etapa A1: el perfil deja de elegir una composición por nombre y pasa a
declarar plugins, y el lanzador gana el cierre como dato resuelto antes de montar. **No monta desde
el cierre todavía**: `--show` con el cierre, su `--json` y la composición de sesión montada como
entradas del loader son la entrega siguiente.

**El perfil es v2 y v1 se rechaza.** `plugins: [{ id, hash?, disabled? }]` sustituye a `composition`
(`launcher/src/profile.ts`). Tres reglas nuevas: la lista no puede estar vacía ni repetir un id;
exactamente un plugin omite `hash` —el incorporado, cuya identidad es el binario, y que por eso no
se deshabilita—; y un `hash` es de 16 hex, el del store. El mensaje de v1 nombra la reescritura con
la composición que la declaración usaba, porque un home sembrado por M13 se queda con su archivo
viejo y la siembra no pisa declaraciones. La siembra (`launcher/src/shipped.ts`) escribe v2 y
`seedFromProfile` deriva la composición del incorporado. Es la precisión §11.1.1 de
[`nivel-3.md`](nivel-3.md) aplicada: se rechaza, no se migra.

**El cierre es un módulo propio.** `launcher/src/closure.ts` resuelve
`declared + installed +
available` a nodos ordenados con huella. Traduce a código lo que las
decisiones dicen: un nodo declarado y no instalado es error del plan y no un deshabilitado (D225);
un `hash` declarado tiene que ser el instalado (D209); un `consumes` que el cierre no satisface es
error del plan, y el mensaje distingue si la clave la publica un nodo deshabilitado, uno instalado
que el perfil no declara, o nadie (D209); el orden es topológico con desempate por id y un ciclo es
error que nombra sus nodos (D225). La huella y el diff son el mismo objeto —el registro canónico de
nodos, con los nodos ordenados por id—, así que el orden de la declaración no cambia la huella y
comparar dos registros es el diff.

**Lo que no cambia.** La selección, los modos, `--show` y el montaje siguen como estaban: el cierre
todavía no los alimenta. `Composition` no gana `ports` ni `stop` —eso es la Etapa B (D201)— y el
store, el descriptor y el índice no se tocan —eso es A2 (D210, D224)—. La identidad sigue siendo el
hash de contenido de un módulo, como fija A1.

**Documentación.** [`guia-uso.md`](guia-uso.md) y [`modelo-extensiones.md`](modelo-extensiones.md)
describen el perfil v2 y sus tres reglas; el modelo deja de decir que el perfil elige una
composición por nombre, que es justo el cambio del nivel 3.

**Validación.** 18 pruebas nuevas: 13 del cierre —orden, desempate, completitud con proveedor
deshabilitado y con proveedor no declarado, ciclo, hash, duplicados, huella y diff— y 5 del perfil
—v1 rechazado, lista vacía o repetida, dos incorporados, incorporado deshabilitado, hash mal formado
y claves de más en la entrada—. La suite pasa de 1063 a **1081** y `deno task verify` está en 0 en
Deno, Node y Bun. Los tests de host y el contrato de plataforma migran sus perfiles a v2.

## Etapa 13 — A1. El cierre en `--show` y el montaje desde el cierre (D209, D211, D218, D225)

Cierra la Etapa A1: el árbol de sesión deja de ser una lista de componentes y pasa a ser un cierre
de nodos con claves, y `--show` imprime ese cierre.

**El árbol de sesión son nodos.** `SessionCompositionEntry.build()` devuelve `SessionNode[]` —id más
componente— en vez de componentes (`rorqual/src/composition.ts`). Las claves que ordenan son las del
componente, `inject`/`provide`, no una segunda declaración: el nodo no repite nada. Las tres
entradas registradas, `default`, `capabilities`, `creator` y `delegating`, dan id a cada nodo
—`approval`, `fs`, `fs-tools`, `prompt`, `compaction`, `extensions`, `agent`, …—, y el azúcar
`RootOptions.sessionComposition` envuelve un árbol suelto con ids `node-N`.

**El lanzador resuelve y monta en el orden del cierre.**
`resolveComposition(root, selection, ports,
layout)` construye los nodos, resuelve el cierre contra
las claves del árbol raíz más `SESSION_STORE_KEYS` —las que el store publica por sesión: `session`,
`audit`— y devuelve los componentes ya ordenados. `compose` monta esos. El desempate del orden
topológico es el **orden de declaración**, no el id: así el orden que el árbol escribía a mano se
conserva cuando ya es válido y el cierre solo mueve un nodo cuando una clave lo exige. Un `consumes`
que el cierre no satisface o un ciclo salen como `invalid_plan` (código 1) antes de montar nada.

**`--show` imprime el cierre y `--json` lo da como dato.** `--show` añade la huella del plan y una
línea por nodo con sus claves, y `--json` devuelve el mismo objeto —selección, layout, componentes
del modo, cierre con `fingerprint`, `keys` y nodos— serializado. `--json` solo vale con `--show`: en
un modo es error de uso. Los secretos siguen redactados en las dos formas.

**Lo que no cambia.** El orden de montaje observable, porque el desempate conserva la declaración;
la selección, los modos y el contrato de `Composition`; y el store, el descriptor y el índice, que
son A2. Las entradas del loader siguen siendo las de los artefactos: convertirlas en nodos del
cierre espera a que el nodo sea un árbol.

**Validación.** Cuatro pruebas nuevas: `--show` imprime huella y nodos y respeta el orden por
claves, `--json` devuelve el cierre como dato, un cierre irresoluble devuelve 1 sin montar, y
`--json` sin `--show` es error de uso. La suite pasa de 1081 a **1086** y `deno task verify` está en
0 en Deno, Node y Bun; contratos 28/29/28 y modos 20/20/20 en los tres hosts. Los tests de host
migran al árbol de nodos.

## Etapa 14 — A2.0. El plan de A2 y B, confirmado (D210, D214, D221, D224, D225)

Abrir A2 exigió revisar el código contra §7 y no contra el documento. La revisión confirma que A1
cerró su puerta y deja a la vista el hueco que A2 hereda: el perfil declara `plugins`, pero solo se
usa la entrada incorporada; los artefactos se siguen montando leyendo el índice, y la instalación no
escribe `profile.json`. Con D212, D214 y A6, el plan lo gobiernan los `plugins` y el agente declara
en el perfil; sin esa escritura, lo instalado no entra en la composición. Es el trabajo funcional
más grande de A2, más que el store.

**Cuatro elecciones de implementación, no decisiones nuevas.** El perfil manda y se escribe:
instalar o retirar escribe perfil, índice y cierre en la misma aprobación. La identidad del árbol va
primero y con raíz de **16 hex**, el mismo ancho que la identidad actual, para re-firmar una sola
vez. La sesión registra el plan con el que abre como un registro `plan`, sin subir la versión del
formato. Y B incluye el caso de uso real: el modo de mensajería de D221 con Telegram por long
polling y transporte inyectable para las pruebas.

**El plan.** A2 se trabaja en A2.1 (árbol, store global, `format`/`link`, `ctx.artifact` y montaje),
A2.2 (plan del perfil, escritura de la declaración, `--show`, `closure.json` y re-verificación) y
A2.3 (recolección con raíces y registro de sesión). B se trabaja en B.1 (`ports` y `stop`), B.2
(modo desde el store), B.3 (tarjeta de plan y diff) y B.4 (mensajería). El orden no cambia §7; lo
hace medible. Las precisiones que el código exige —plan declarado + instalado, dos cierres,
completitud por ámbito, el árbol canónico, los reservados, la re-verificación, el orden de escritura
y los límites del GC— están en §11.2 de [`nivel-3.md`](nivel-3.md#L800).

**Documentación.** [`nivel-3.md`](nivel-3.md) gana §7.1 y §11.2, corrige §2 —seguía describiendo el
perfil v1 y los artefactos montados desde el índice— y actualiza la suite a **1086**; el índice de
[`README.md`](README.md) refleja el plan.

**Estado.** Sin código todavía: esta etapa solo fija el plan. La suite sigue en **1086** y el árbol
de trabajo queda limpio para empezar A2.1.

## Etapa 15 — A2.1. La identidad del árbol (D210, D223)

Primera entrega de A2: el nodo deja de ser un módulo y pasa a ser un **árbol** content-addressed, el
store pasa a ser global y el artefacto lee sus archivos por `ctx.artifact`. **No incluye** el plan
del perfil, la escritura de `profile.json`, el cierre aprobado, la re-verificación ni la
recolección: eso es A2.2 y A2.3.

**El árbol es la identidad.** `rorqual/src/capabilities/artifact-tree.ts` valida rutas relativas con
`/` (sin `..`, sin `\`, sin rutas absolutas y sin colisión al pasar a minúsculas), contenidos de
texto y topes; ordena los archivos y calcula la raíz como los 16 hex de SHA-256 del manifiesto
canónico `{ v: 1, files: [{ path, hash }] }`. El orden de los archivos no cambia la raíz y dos
artefactos que comparten un archivo comparten su hash de archivo. `contentVersion` se movió a
`content-hash.ts` para que el árbol no dependa del lint de portabilidad entero.

**El store es global.** `ExtensionStoreFactory.objects` guarda los árboles en
`<home>/extensions/objects/<raíz>/`; `forProfile(name)` conserva índice, aprobaciones, descriptores,
declaración y cierre en `<home>/profiles/<name>/extensions/`. Dos perfiles que declaran el mismo
artefacto comparten un objeto y un hash. La raíz se calcula en el harness y el store la usa como
nombre: no pisa un objeto con otro contenido y el harness la vuelve a comprobar al leer. Deno y Node
implementan el puerto; Bun reutiliza Node. **No hay migración**: una línea de índice sin `hash` es
malformada y se reporta, como fija §11.1.3.

**Índice, manifiesto, descriptor y aprobación.** La línea `install` lleva `hash`, `format` y `link`;
`format` es `source | bundle | tree | wasm`, `link` es `inline | resolved`, `package` deja de ser un
formato y su error remite a `link: "resolved"`, y `tree`/`wasm`/`resolved` se rechazan como
reservados. El manifiesto gana `files` (los assets del árbol), `link` y `mount: "mode"`;
`manifestTree` construye el árbol y la instalación lo hashea. El descriptor cambia `bundleHash` por
`treeHash` e `entryHash`, y la aprobación guarda `format`/`link` además de la raíz. `ExtensionInfo`
expone `hash`, `format`, `link` y `mount` en lugar de `version`.

**`ctx.artifact` no es una key del registro.** El primer diseño publicaba `artifact` con `provide` y
fallaba al montar el segundo artefacto: `provide` está confinado a las keys declaradas y el registro
del árbol es compartido, así que dos artefactos chocaban con `key is already provided`. La entrega
resuelve el problema con un **contexto por artefacto**: `withArtifactKey` envuelve el componente y
le pasa un proxy que resuelve `artifact` a su lector y delega el resto en el contexto real. Cada
nodo tiene su espacio de rutas sin tocar el registro, y una clave ausente falla cerrado nombrando la
ruta. El importador del loader asocia cada URL de entrada con su árbol; los hosts leen el árbol,
verifican la raíz, exigen `mod.js` y montan desde él.

**El builder.** `staticBuilder` acepta assets: valida el árbol, normaliza el bundle, calcula la
raíz, `entryHash` y `sourceHash`, y devuelve los archivos. `externals` se rechaza con
`link: "inline"`: no hay nada que resolver en runtime (D222).

**Lo que no cambia.** El plan del perfil sigue sin gobernar el montaje (A2.2), no hay `closure.json`
ni re-verificación, no hay recolección (A2.3), `Composition` no gana `ports`/`stop` (B.1) y un modo
instalado no se activa (B.2). El cierre de componentes de sesión de A1 sigue siendo el árbol de la
sesión.

**Validación.** La suite pasa de 1086 a **1099** —12 pruebas del árbol y una de `ctx.artifact`, que
cubre el lector y la clave ausente—; el contrato de plataforma queda **26/27/26** en Deno, Node y
Bun (el store global, el dedup entre perfiles, la declaración/cierre y la escritura atómica) y los
modos siguen **20/20/20**. `deno task verify` está en 0 en los tres runtimes. Los tests de
extensión, despliegue, composición, modos y el smoke de superficie migran al árbol y al store
global.

**Documentación.** [`nivel-3.md`](nivel-3.md) marca A2.1 hecha y corrige §11.2 sobre `artifact`;
[`modelo-extensiones.md`](modelo-extensiones.md) y [`guia-uso.md`](guia-uso.md) describen el árbol,
el store global, `files` y `ctx.artifact`; [`README.md`](README.md) actualiza el estado del plan.

**Deuda.** P29 queda a medias: el store global y la identidad están, pero la recolección y la
re-verificación del cierre son A2.3/A2.2. A2.2 debe escribir `profile.json`, resolver el plan
declarado + instalado y re-firmar; el árbol ya tiene el servicio de claves que el plan necesita.

## Etapa 16 — A2.2. El plan del perfil y su cierre (D209, D212, D214, D224, D225)

Cierra el hueco funcional que A1 dejó abierto: el perfil deja de ser una declaración que solo elige
el incorporado y pasa a **gobernar el montaje**. El plan es el cruce de los `plugins` declarados con
el índice instalado; el cierre aprobado es su forma durable y el montaje se verifica contra él. A2.3
(recolección y registro del plan por sesión) queda pendiente.

**El esquema de los plugins es compartido.** `rorqual/src/profile-plugins.ts` lee y valida la lista
—un solo incorporado sin `hash`, hashes de 16 hex, sin duplicados— y edita la declaración
conservando el resto de claves. El lanzador lo usa en `validateProfile`; la instalación lo usa para
escribir `profile.json`. El id de un plugin admite `_`, como el del componente: el lector anterior
lo rechazaba y ningún artefacto con guion bajo podía declararse.

**Instalar y retirar escriben el perfil.** `installProfileArtifact` añade el plugin después del
índice; `removeProfileArtifact` lo retira antes del índice. La asimetría es deliberada: si falla la
segunda escritura, el artefacto queda instalado y no declarado —inactivo y recuperable—, no
declarado y no instalado, que sería error del plan. Una declaración ausente no impide instalar en un
store de prueba o en un home a medio sembrar: el artefacto queda instalado y no declarado.

**El plan es dato.** `rorqual/src/capabilities/profile-plan.ts` resuelve los plugins declarados
contra las líneas válidas del índice con el cierre de A2.1. El plan distingue ámbitos: un nodo
`session` ve las claves del árbol raíz, la sesión y `SESSION_STORE_KEYS`; uno `profile` o `mode`,
las del proceso más las que el modo declara en `Composition.provides`. Un declarado no instalado es
`invalid_plan`; un instalado no declarado no entra; `disabled` queda inactivo. El plan se serializa
en `<perfil>/extensions/closure.json` y `verifyApprovedClosure` compara su huella al montar.

**El lanzador resuelve el plan y lo imprime.** `LaunchPlan` lleva el cierre, las claves de base de
cada ámbito y el motivo de una aprobación pendiente. `resolveLaunchPlan` lee el índice, calcula las
claves y verifica el cierre; `--show` imprime el plan con su huella, sus nodos por ámbito y el
estado de aprobación, y `--json` lo da como dato. El modo `profile` arranca aunque el plan no cierre
—si no, no habría forma de arreglar un perfil desde la CLI— y conserva las claves de base para
sellar después de instalar o retirar.

**Los hosts montan el cierre.** La sesión recibe el plan en su `SessionConfig`; el host de sesión y
el de superficie lo verifican contra `closure.json` y montan solo sus nodos, en el orden del plan.
Si el cierre falta o no coincide, no montan ningún artefacto, lo reportan y la sesión sigue: el
fallo es del montaje, no del proceso. Sin plan —un host montado a mano o una prueba— se conserva el
camino del índice de A2.1.

**Consecuencia de ciclo de vida.** El plan lo fija el proceso (D225): un artefacto instalado durante
un run no entra en el plan de ese run y monta en el siguiente arranque, no en la recarga de M16.4.
El `install_extension` lo dice así; la recarga y su `pendingReload` quedan inertes para el plan y se
retiran cuando B toque la activación. Las aprobaciones anteriores a A2.2 no valen: el perfil tiene
que sellarse con el plan nuevo (instalar de nuevo o `profile --approve`, que entra con la tarjeta de
B.3).

**Validación.** La suite pasa de 1099 a **1115**: 6 del plan y de los plugins, 2 del montaje por
plan y de la re-verificación, 1 de la declaración del instalador, 3 del plan del lanzador y 1 del
sellado en el modo `profile`. El contrato de plataforma sigue **26/27/26** y los modos **20/20/20**;
`deno task verify` está en 0 en Deno, Node y Bun.

**Documentación.** [`nivel-3.md`](nivel-3.md) marca A2.2 hecha y corrige §11.2 sobre el plan sin el
incorporado y sobre `Composition.provides`; [`modelo-extensiones.md`](modelo-extensiones.md) y
[`guia-uso.md`](guia-uso.md) describen el plan, el cierre y la re-verificación.

**Deuda.** A2.3: la recolección con raíces y el registro `plan` de la sesión. B: `ports`/`stop`, el
modo desde el store, la tarjeta de plan con diff y privilegio, y el modo de mensajería.

## Etapa 17 — A2.3. Recolección y registro del plan (D224, D225)

Cierra A2. El store global ya no puede crecer sin límite: la recolección borra lo que ninguna raíz
nombra, y la sesión deja en su archivo el plan con el que se abrió. Con esto, A2 queda hecha y B es
lo único que falta.

**La recolección tiene raíces explícitas.** `rorqual/src/capabilities/artifact-gc.ts` reúne el
índice y el cierre aprobado de cada perfil y los planes de las sesiones vivas del proceso; borra los
objetos que ninguna raíz nombra. Si una raíz no se puede leer, **aborta sin borrar nada**: una
recolección con raíces incompletas rompería una sesión viva (C3). La primitiva `objects.list`/
`removeTree` ya estaba en el store; la política vive en el harness. `profile --gc` la ejecuta y
avisa de su límite: otro proceso con sesiones vivas no es una raíz conocida desde aquí; por eso no
hay recolección automática tras un despliegue.

**El plan se registra en la sesión.** `PlanRecord` es un registro nuevo del `.jsonl`, con la huella
y los nodos del plan. Se escribe al crear o abrir la sesión, detrás de la cabecera; la recarga no
anexa otro porque remonta el mismo plan. El lector lo acepta y lo salta: `entries()` filtra los
registros `plan`, `messagesOf` solo lee mensajes y el transcript no cambia. El registro es auditoría
y, sobre todo, la raíz que una sesión viva aporta cuando la recolección corre en su proceso. No sube
la versión del formato: un binario anterior lo pone en cuarentena, no lo pierde.

**El orden de escritura cambia para que el plan quede detrás de la cabecera.** `create` y `fork`
escriben la cabecera (y el prefijo) **antes** de montar el árbol; si el montaje falla, el archivo a
medio escribir se retira. Antes la cabecera se escribía después del montaje, así que un registro del
montaje habría quedado delante de ella. La carga de la sesión no cambia: el plan es un registro más
del árbol.

**Validación.** La suite pasa de 1115 a **1121**: 4 de la recolección —índice, cierre, plan vivo,
raíz ilegible—, 1 del registro `plan` en la sesión y 1 de `profile --gc`. El contrato de plataforma
sigue **26/27/26** y los modos **20/20/20**; `deno task verify` está en 0 en Deno, Node y Bun. Las
pruebas del formato de sesión y del replay siguen pasando: el registro nuevo no entra en el
transcript.

**Documentación.** [`nivel-3.md`](nivel-3.md) marca A2 hecha y ajusta la recolección de §11.2;
[`modelo-extensiones.md`](modelo-extensiones.md) y [`guia-uso.md`](guia-uso.md) documentan las
raíces, `profile --gc` y el registro `plan`.

**Siguiente.** B.1 (`ports` y `stop`), B.2 (modo desde el store), B.3 (tarjeta de plan con diff y
privilegio) y B.4 (modo de mensajería con Telegram).

## Etapa 18 — B.1. Puertos y stop del modo (D201)

Primera entrega de B: el contrato de modo gana las dos piezas que un modo de terceros necesita para
declararse de forma honesta. **No incluye** el modo desde el store, la tarjeta de plan ni el caso de
uso de mensajería; eso es B.2, B.3 y B.4.

**Los puertos se validan antes de montar.** `Composition.ports` es una lista de claves de
`LauncherPorts`; `compose` la recorre antes de resolver el layout y montar el árbol raíz. Un modo
que necesita `stdin` falla cerrado nombrando el puerto y el modo, no a mitad del montaje. Los seis
modos de primera parte declaran los suyos (`acp`/`repl` `stdin`, `ask` `terminal`, `profile`
`extensionStore`, `serve` `serve`, `web` `serve` y `assets`); `profile` deja `terminal` a la
operación porque `--gc` no lo necesita. `--show` y la ayuda del modo imprimen `puertos`.

**`stop` corre antes de `dispose` y una sola vez.** `Composition.stop` es el cierre de lo que vive
fuera del árbol de fibers —un listener, un socket—. El `Handle.stop` es idempotente, invoca `stop`,
revierte el contexto y solo después propaga el error de `stop`: un cierre que falla no deja fibers
vivas. Los modos de primera parte no lo necesitan (el carrier y los bucles ya cierran por el
contexto); B.4 lo usará para el listener de Telegram.

**Validación.** Tres pruebas nuevas: `stop` antes de `dispose` y una sola vez, un `stop` que falla
no impide `dispose` y propaga, y un puerto declarado se valida antes de montar. La suite pasa de
1121 a **1124** y `deno task verify` está en 0 en Deno, Node y Bun; contratos 26/27/26 y modos
20/20/20.

**Documentación.** [`nivel-3.md`](nivel-3.md) marca B.1 hecha y el estado de B; el resto de B sigue
en §7.1.

## Etapa 19 — B.2. El modo desde el store (D208, D213, D214, D219)

Segunda entrega de B: un modo instalado en el perfil se importa del store y se superpone al registro
del arnés. **No incluye** la tarjeta de plan (B.3) ni el modo de mensajería (B.4); el contrato que
los dos necesitan —`ports`, `stop`, registro y plan— ya está.

**El modo es un módulo que exporta una `Composition`.** `launcher/src/mode-plugin.ts` lee el árbol
del modo, verifica su raíz, importa el módulo con el **importador del host** y valida la forma:
nombre igual al id, descripción, flags legibles, `components`/`mount` funciones, `start`/`stop`/
`validate` opcionales, `ports`/`provides` listas. `default`, `composition` o el namespace son las
tres formas admitidas. El importador es un puerto (`LauncherPorts.importer`): el lanzador no usa
`import()` por su cuenta, y sin él un modo declarado falla cerrado.

**El perfil manda.** Solo se registra un modo declarado en `plugins`, instalado en el índice con
`mount: "mode"` y no deshabilitado. Un modo instalado y no declarado no está activo. Un artefacto
que se llame como un modo de primera parte es error del plan (D219): los seis modos del arnés son el
producto. Lo que la composición dice que publica tiene que estar en el manifiesto
(`intent.provide`): el plan ordena y comprueba con esa lista (D209).

**La línea de comandos conoce el modo antes de interpretarla.** `launch` carga el perfil y resuelve
el registro antes de `parse`, porque los flags del modo son parte de la gramática. `--list-modes` y
`--help <modo>` cargan el perfil cuando hay `--profile`; sin perfil siguen listando y ayudando a los
built-ins. El modo seleccionado se anuncia por `diagnostics`: «third-party and runs in-process with
the process's privileges; there is no sandbox» (D216). La activación es la del arranque siguiente
(D214): instalar no cambia el proceso vivo.

**El cierre aprobado es la puerta.** `compose` rechaza un modo `mount: "mode"` cuyo plan tenga la
aprobación pendiente: importar el módulo no basta; el cierre aprobado es lo que lo activa (D224). El
plan del modo cuenta las claves que su manifiesto publica como disponibles del proceso, para que una
superficie del perfil que las inyecte se resuelva.

**Validación.** Cinco pruebas nuevas del registro: importación y superposición, no registrar sin
instalar/declarar/deshabilitado, no pisar un built-in, nombre/mount/raíz/provides inválidos, y sin
importador o sin store. La suite pasa de 1124 a **1129** y `deno task verify` está en 0 en Deno,
Node y Bun; contratos 26/27/26 y modos 20/20/20.

**Documentación.** [`modelo-extensiones.md`](modelo-extensiones.md) y [`guia-uso.md`](guia-uso.md)
describen el modo como artefacto (`mount: "mode"`), la activación al arrancar y el anuncio de
privilegio; [`nivel-3.md`](nivel-3.md) marca B.2 hecha.

**Siguiente.** B.3 (tarjeta de plan con diff y privilegio) y B.4 (modo de mensajería con Telegram).

## Etapa 20 — B.3. La tarjeta de plan (D202, D217, D216)

Tercera entrega de B: la aprobación deja de ser «un archivo» y pasa a ser «un plan». La tarjeta
enseña el cierre resultante, su diff y el privilegio, y el `execute` no instala si el plan cambió
desde que se mostró. **No incluye** el modo de mensajería (B.4).

**Antes, después y diff.** `rorqual/src/capabilities/install-plan.ts` lee el estado durable —la
declaración y el índice—, resuelve el cierre vigente, le añade el nodo que se va a instalar,
resuelve el cierre resultante y calcula `diffClosures`. La tarjeta lleva `plan` (huella, nodos,
claves y ámbitos), `diff`, `privilege` y `effect`; el `ApprovalArtifact` gana `plan` para que la
auditoría ate la decisión a la huella sin releer el perfil. Sin declaración o sin claves base no se
inventa un grafo: la tarjeta conserva su forma por artefacto.

**El privilegio entra en la decisión.** `DeploymentApproval.privilege` es `process` para un modo o
una superficie y `session` para el árbol de cada conversación (D216). La tarjeta lo muestra y la
aprobación durable lo guarda; el contrato de plataforma valida el campo opcional.

**El plan aprobado es el que se instala.** La tarjeta recuerda la huella por input; el `execute`
vuelve a resolver el plan antes de escribir y, si no coincide, falla con `conflict` **sin
instalar**. El sellado (`sealProfilePlan`) acepta la huella esperada y no escribe un cierre
distinto: si el perfil cambió entre la decisión y la escritura, el arranque siguiente falla cerrado.
Es la mitad durable de D217/D224.

**La tarjeta se lee.** El presentador del REPL pinta huella, diff y **todos** los nodos con poder
(`mount !== "session"`); los de sesión se cuentan. El cliente web hace lo mismo en
`web/lib/approval.js`; el cierre completo sigue en `details` para la auditoría y `--show --json`. La
aprobación sigue siendo `y/n/a`: no se añade confirmación tipada (P20).

**Validación.** Seis pruebas nuevas: la tarjeta con plan, diff y privilegio; el `execute` que se
niega a instalar otro plan; el formato del plan en el presentador y en el cliente web; la aprobación
durable con `privilege`. La suite pasa de 1129 a **1135** y `deno task verify` está en 0 en Deno,
Node y Bun; contratos 26/27/26 y modos 20/20/20.

**Documentación.** [`nivel-3.md`](nivel-3.md) marca B.3 hecha;
[`modelo-extensiones.md`](modelo-extensiones.md) y [`guia-uso.md`](guia-uso.md) describen la tarjeta
de plan y la re-verificación.

**Siguiente.** B.4: el modo de mensajería con Telegram por long polling, el puerto de red y el
`stop` del listener.

## Etapa 21 — B.4. El modo de mensajería (D215, D216, D225)

Cierra B y el nivel 3: un modo de terceros puede hablar por red y convertir mensajes en turnos. El
modo de referencia vive en [`examples/modes/telegram.ts`](../examples/modes/telegram.ts) y usa
Telegram por **long polling**, sin webhook ni puerto público.

**El puerto de red es del host.** `LauncherPorts.fetch` es el `fetch` nativo; el lanzador sigue
host-free y los hosts lo inyectan. No sustituye al puerto de la capacidad `web` —que conserva su
allowlist—: un modo corre in-process con el privilegio del proceso (D216), y la decisión de a quién
llama es suya. La tarjeta de plan y el anuncio del arranque lo dicen.

**El modo de referencia.** Es un módulo sin imports que exporta una `Composition`: flags `chat`
(allowlist), `token` (secreto), `timeout` y `api`; `ports: ["fetch"]`; un componente que inyecta
`sessionStore` y `runManager`. El bucle llama a `getUpdates` con `timeout` (long polling), ignora
los chats que no son el autorizado, crea **una sesión por chat** la primera vez, arranca un run con
el texto y envía la respuesta con `sendMessage`. El `stop` del handle aborta el poll: no queda un
listener vivo. No hay webhook, no hay puerto de escucha y el token no entra en `Selection` ni en
`--show`.

**Los errores del modo se reportan, no revientan.** El registro envuelve `validate`, `mount`,
`start`, `stop` y `components` de un modo de terceros: un `--token` ausente o un `mount` que falla
salen como `usage`/`invalid_plan` con el id del artefacto, no como una traza del lanzador.

**Validación.** Dos pruebas nuevas del modo: un mensaje del chat autorizado se convierte en un turno
y la respuesta vuelve al chat con el token correcto; un chat ajeno no crea sesión ni contesta.
`examples/modes/telegram.ts` entra en `deno task check`. La suite pasa de 1135 a **1137** y
`deno task verify` está en 0 en Deno, Node y Bun; contratos 26/27/26 y modos 20/20/20.

**Documentación.** [`guia-uso.md`](guia-uso.md) y [`modelo-extensiones.md`](modelo-extensiones.md)
documentan el ejemplo, el puerto de red, el long polling y la allowlist de chat;
[`nivel-3.md`](nivel-3.md) marca B.4 y el nivel 3 completos.

**Cierre del nivel.** A (identidad y plan), A2 (recolección y registro) y B (modo de terceros,
tarjeta de plan y mensajería) están hechos. Queda deuda menor anotada en
[`mejoras-pendientes.md`](archive/mejoras-pendientes.md): P20 (confirmación tipada), la recolección
entre procesos y el kit de autoría.

## Cierre de M21 y respuestas a Q2 y Q8

Decisiones: D226–D227.

M21.4 se validó contra un editor real: `tool_call`/`tool_call_update`, `kind`/`title` por tool y el
`diff` reconstruido desde el `before`/`after` de `fs`. Con eso **M21 queda cerrada** (M21.1–M21.6,
D184–D192); `available_commands_update` sigue descartado por D186.

## Etapa 22 — M24.1. Núcleo de skills conforme a Agent Skills

Rorqual ya descubre, anuncia y activa skills con el formato del estándar. Una skill es un directorio
`<nombre>/SKILL.md` con frontmatter YAML y cuerpo Markdown; el componente lee por
`LocalFileSystemPort`, así que no aparece ningún host en el núcleo y sin puerto la composición sigue
siendo válida.

**El contrato es el estándar, y se cumple con indulgencia.** `skills-frontmatter.ts` es un
subconjunto documentado sin dependencias: BOM y CRLF, escalares sin comillas o entre comillas,
bloques `|` y `>`, `metadata` anidado y —lo que rompe a los parsers estrictos— la **primera**
aparición de `:` separa clave y valor, de modo que
`description: Use this when: the user asks about PDFs` se conserva entera. Un archivo sin
delimitadores o con YAML que el subconjunto no puede representar se **omite** con diagnóstico; un
valor fuera de las longitudes del estándar se **recorta** con aviso y la skill sigue viva. Las
claves desconocidas se ignoran: el frontmatter abierto queda del lado del archivo.

**Raíces y precedencia (D229).** Proyecto `.rorqual/skills` y `.agents/skills` desde el workspace
hacia arriba, con frontera en el primer ancestro que contiene `.git` —archivo o directorio, porque
los worktrees usan archivo—; **sin `.git` se escanea sólo el workspace**, que es la diferencia
deliberada con `instructions`: subir a `/` descubre skills ajenas al proyecto. Después, las raíces
de usuario. Gana el proyecto sobre el usuario, el directorio cercano sobre el ancestro y `.rorqual`
sobre `.agents`; la colisión deja un diagnóstico y no se resuelve por alias. El id de la skill es
**el nombre del directorio** (kebab, `^[a-z0-9]+(?:-[a-z0-9]+)*$`); el `name` del frontmatter se
valida pero no direcciona, y una discrepancia sólo avisa.

**Catálogo y activación (D230).** La sección `skills` (orden 200, entre instrucciones y extensiones)
lleva un párrafo de comportamiento y `<available_skills>` con `name` y `description` escapados, sin
cuerpos y sin rutas del host; se recorta por `maxSkills`, por bytes y por caracteres, con una línea
que dice cuántas quedaron fuera. `load_skill` es `seam`, `direct`, sin aprobación y relee el archivo
en cada llamada: el resultado envuelve el cuerpo en `<skill_instructions>` y añade el directorio
base y los recursos listados —no leídos— en `<skill_resources>`. Un nombre desconocido falla con
`not_found` y la lista acotada de los disponibles.

**Desviaciones respecto del plan, registradas antes de corregirlo.** (1) `contracts.ts` gana
`skills: SkillsService` en `Services`: `/skills` corre en el árbol raíz y necesita leer el servicio
por sesión, cosa que el plan no listaba en §5.2. (2) El servicio publica `reload()`, que el boceto
de §4.2 no tenía y que M24.2 usa. (3) La tool y el servicio se montan aunque el catálogo esté vacío;
sólo la sección se omite, para que una recarga pueda pasar de cero a algo. (4) `SkillDefinition`
añade `omittedResources`. (5) `paths.ts` centraliza `ancestorDirectories` y `parentPath`,
compartidos por instrucciones y skills, en vez de duplicarlos.

**Validación.** 48 pruebas nuevas: 19 del parser (delimitadores, comillas y escapes, bloques,
`metadata`, dos puntos sin comillas, BOM/CRLF, recortes y omisiones) y 29 del componente
(descubrimiento con las cuatro raíces y su precedencia, frontera en `.git`, layout por categorías,
colisión y omisiones con diagnóstico, catálogo y su escapado, presupuesto, activación con recursos,
`not_found`/`invalid_input`/`too_large`, edición del cuerpo sin recargar, montaje en composiciones y
perfil). La suite pasa de 1137 a **1185** y `deno task verify` está en 0 en Deno, Node y Bun;
contratos 26/27/26 y modos 20/20/20 sin cambios y `check:no-host` en verde.

## Etapa 23 — M24.2. La superficie `/skills` y la recarga visible

**`/skills` es una lectura del servicio de la sesión.** El comando inyecta `sessionStore` y resuelve
`session.service("skills")`, así que no monta nada: si la composición no trae el componente,
contesta que no hay servicio en vez de fallar. Lista el catálogo con la descripción recortada a 160
caracteres, añade una línea informativa por `allowed-tools` —con la nota de que no cambia la
política (D230)— y termina con los diagnósticos del descubrimiento, que no entran en el prompt
porque el modelo no puede arreglarlos. Sin sesión seleccionada o con un argumento que no es
`reload`, el comando dice la forma de uso.

**`/skills reload` vuelve a mirar el disco.** El catálogo, la sección y la tool viven de la misma
foto; recargar reemplaza la foto y el siguiente `prepare()` reescribe la sección porque el texto es
una función. Aquí apareció un hueco de M24.1: si el catálogo estaba vacío al montar, la sección no
se había registrado y una skill nueva no podía anunciarse. `reload()` ahora la registra cuando el
catálogo pasa de vacío a no vacío; la retirada no se atribuye a la fiber —`apply` ya terminó— y la
sección vive lo que vive el servicio de prompt de la sesión.

**Reparto de entregas, corregido.** Raíces de usuario, `resolveUserDirectory` y el listado de
recursos entraron con M24.1 por dependencia técnica: descubrir y activar sin ellos habría dejado el
catálogo a medias y obligado a rehacer las pruebas. M24.2 queda en la superficie de la CLI y la
recarga, que es donde estaba el valor que faltaba.

**Validación.** Cinco pruebas nuevas: `/skills` lista catálogo, `allowed-tools` y diagnósticos; sin
servicio lo dice; sin sesión y con argumento desconocido imprime el uso; `/help` lo anuncia; y
`/skills reload` sobre un catálogo vacío anuncia la skill nueva en el turno siguiente. La suite pasa
de 1185 a **1190** en Deno y Node.

## Etapa 24 — M24.3. `/skill`, subagentes y el alcance de web y ACP

**`/skill <nombre> [instrucciones]` activa desde la persona.** Lee el cuerpo con el mismo envoltorio
que la tool —cuerpo, directorio base y recursos— y arranca un turno con las instrucciones al final,
bajo el mismo chequeo de sesión inactiva que `/compact`. Un nombre desconocido lista los disponibles
y, sin servicio de skills, el comando lo dice en vez de fallar.

**El cuerpo entra como texto de usuario.** Un `tool` result sin su `assistant.tool_calls` previo
rompe a los proveedores que exigen `tool_call_id`, así que `/skill` no finge una llamada: compone el
mismo bloque que la tool y añade `<user_instructions>` al final. Es una diferencia deliberada con la
activación del modelo y se documenta junto al comando.

**Los subagentes trabajan con el mismo material.** `shared()` de los presets `explore` y `work`
monta `skillsComponent` con el puerto y las opciones del despliegue, así que el hijo descubre con el
mismo workspace y las mismas raíces de usuario que el padre y hereda `load_skill` —que es `seam`,
por eso puede ejecutarla sin saltarse política—. La prueba monta los presets **reales** de
`delegating` y comprueba que el hijo ve la tool, la ejecuta y recibe el cuerpo.

**Web y ACP no ganan nada.** D232 se sostiene: el cliente web no tiene comandos y en un editor el
modelo carga con la tool, que es el camino que importa. No se añade `available_commands_update`.

**Validación.** Cinco pruebas nuevas: `/skill` con y sin instrucciones, nombre desconocido, uso y
sesión en ejecución, y el subagente de punta a punta. La suite pasa de 1190 a **1195** en Deno y
Node y `deno task verify` está en 0; contratos 26/27/26 y modos 20/20/20 sin cambios.

## Etapa 25 — M24.4. Conformidad, ejemplo y cierre

**Una skill de ejemplo que se valida y se carga.** `examples/skills/release-notes/` es una skill
completa —frontmatter con `license`, `compatibility`, `metadata` y `allowed-tools`, cuerpo Markdown
y dos recursos: `references/format.md` y `scripts/collect.sh`— que pasa la herramienta de referencia
del estándar, `skills-ref validate` (paquete `skills-ref` de PyPI; el binario se llama
`agentskills`). La validación es manual a propósito: meter Python en `deno task verify` rompería la
invariante de cero dependencias y de un solo runtime para la suite.

**El smoke cruza el puerto real.** `deno task smoke:skills` monta `skillsComponent` con
`denoFileSystem` y `projectDirs: ["examples/skills"]`, comprueba que el catálogo anuncia la skill
sin filtrar el cuerpo y la activa con `load_skill`: el resultado trae el cuerpo, el directorio base
y los recursos listados, sin `SKILL.md` entre ellos. Entra en `deno task check`.

**Un ajuste del despliegue que salió al probarlo.** Las tareas `example:deno:*` no daban permiso de
lectura a `~/.agents`, así que la raíz cross-client se leía como «no se pudo listar» y dejaba un
aviso en cada sesión. Se añade `$HOME/.agents` a `--allow-read` en `repl`, `serve`, `ask` y `ui`: la
raíz la declara el despliegue, y el despliegue tiene que poder leerla. Con eso, una skill instalada
en `.rorqual/skills` o en `~/.agents/skills` aparece en `/skills` sin ruido, y una skill rota deja
su diagnóstico sin impedir que las demás carguen.

**La documentación refleja el estado.** Sección «Skills» en [`guia-uso.md`](guia-uso.md) con
ejemplo, raíces, comandos, límites y el anexo de conformidad; una línea de texto inerte en
[`confianza.md`](confianza.md) §2; la nota de que una skill **no** es un artefacto de perfil en
[`modelo-extensiones.md`](modelo-extensiones.md); la ficha M24 con Q18–Q21 respondidas y la deuda
P31–P34 en [`mejoras-pendientes.md`](archive/mejoras-pendientes.md); el plan movido a
[`archive/fase-15-plan.md`](archive/fase-15-plan.md) con su banner; y el índice de
[`docs/README.md`](README.md) al día (D1–D232).

## Cierre de M24 y respuestas a Q18–Q21

Decisiones: D228–D232.

M24 queda **cerrada** con las cuatro entregas hechas (M24.1–M24.4), 48 pruebas nuevas y
`deno task
verify` en 0 en Deno, Node y Bun. El formato de sesión no cambió (sigue v6), no hay
dependencias nuevas y el núcleo sigue sin hosts.

## Etapa 26 — Fase 16. Contención de procesos (P9.3)

**El contrato separa reporte y enforcement.** `ContainmentService` publica `confine` y las firmas de
denegación; `ContainmentReport` queda como la parte serializable que viajan la vista, el HTTP y la
CLI, así que un transporte no recibe funciones. `resolveContainment` valida el backend donde se
declara —nombre, `confine`, firmas no vacías— y normaliza `full` a `none` sin consultar al plugin:
el modo histórico no se puede romper desde un backend. El `shell` envuelve **después** de autorizar,
sobre el comando original, y solo clasifica una denegación con código distinto de cero. Sin backend,
`read-only` y `workspace-write` siguen sin montarse.

**El backend es un plugin, no un puerto.** `@rorqual/sandbox` es TypeScript puro con tipos del
harness, y el contrato lo deja fuera de `PlatformCapabilities`: `sandbox: false` sigue siendo
honesto porque la disponibilidad la publica el probe del host. `bwrapBackend` monta `/` en solo
lectura, un bind por raíz del `shell`, `/tmp` privado y namespaces de usuario y de PID con
`--die-with-parent` y `--cap-drop ALL`; fija `LC_ALL` porque el dialecto de denegación es el texto
de `EROFS` y el sistema lo traduce. `full` no se envuelve; `read-only` tiene perfil sin escrituras,
aunque el `shell` no lanza procesos en ese modo.

**El probe decide y se publica.** `probeSandbox` aplica el perfil real con el runner del host,
prueba el endurecimiento con `--disable-userns` y lo activa solo si ese segundo probe pasa. La
fuente de `RootOptions` puede ser asíncrona, así que el probe corre solo cuando el arranque necesita
el árbol: `--help`, `--version` y `--list-modes` no lo pagan. `--show` publica `contención: …` con
grado, backend y motivo, usando el mismo `resolveContainment` que el alta. Si el modo pedido no se
puede montar, el arranque falla cerrado con la acción (`bubblewrap`, `RORQUAL_BWRAP` o
`--execution-mode full`). El sandbox se suma a `distribucion.md` como paquete dual y los tres
arneses dependen de él.

**Seatbelt queda como deuda.** El backend de macOS está escrito en `sandbox/src/seatbelt.ts` con el
mismo contrato y un perfil `(deny default)`, pero **no se verificó en un Mac real y ningún host lo
monta**: prometerlo sería el reporte falso que D236 prohíbe. El probe del host devuelve el veredicto
cerrado con el motivo y `workspace-write` sigue fallando cerrado. La verificación, el ajuste de
`sysctl`/`mach-lookup`, el locale de las firmas, el wire en los hosts y el smoke de macOS pasan a
**P40**; Windows sigue en **P37**.

**Validación.** La suite pasa de 1195 a **1235** (40 nuevas: 7 del contrato, 17 del backend `bwrap`
—16 de `argv` y una de la puerta de código de la denegación— y 16 del probe y el lanzador), y el
contrato de modos pasa de 20 a **21** por host. `deno task verify` está en 0 en Deno, Node y Bun, y
`deno task smoke:containment` cruza el kernel con `bwrap` 0.12: escribe dentro, deniega fuera con
`[sandbox: bwrap]`, `read-only` no lanza procesos y el plazo mata el árbol; sin `bwrap` se omite con
el motivo, y el camino de omisión está probado con `RORQUAL_BWRAP` inexistente. El formato de sesión
no cambió (sigue v6) y no hay dependencias nuevas.

**La documentación refleja el estado.** [`confianza.md`](confianza.md) con lo que contiene y lo que
no, [`guia-uso.md`](guia-uso.md) con instalación, `--show` y el mensaje de denegación,
[`lanzador.md`](archive/lanzador.md) con la línea de `--show` y la fuente asíncrona,
[`mejoras-pendientes.md`](archive/mejoras-pendientes.md) con P9.3 cerrada y **P35–P40** abiertas,
[`nivel-3.md`](nivel-3.md) y [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md)
sin la deuda genérica, y el plan movido a [`archive/fase-16-plan.md`](archive/fase-16-plan.md) con
su banner.

## Cierre de la Fase 16: D233–D238

Decisiones: D233–D238.

La fase queda **cerrada** con E16.1–E16.3 implementadas y verificadas, y E16.4 entregada como código
básico sin verificar. El formato de sesión no cambió (v6) y el núcleo sigue sin hosts.

## Cierre documental — archivo del backlog (D239)

Decisiones: D239.

**El backlog dejó de ser un documento vivo.** `mejoras-pendientes.md` mezclaba tres cosas con ciclos
distintos: la comparación con otros harnesses, que es evidencia histórica; el estado de M1–M24, que
ya está en D120–D238; y la deuda P1–P40, que se reparte por frentes. El documento se movió a
[`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md) con un banner y una sección §0 de
correcciones. No se actualiza más. El estado vigente es este log; el trabajo abierto vive en notas
separadas para no mezclar frentes.

**Tres frentes separados.**

- [`ptc.md`](mejoras/ptc.md) — nota de diseño del modo código/PTC. No hay decisión ni entrega; cinco
  preguntas abiertas (**Q22–Q26**): intérprete y lenguaje, binding de tools, unidad de aprobación,
  auditoría y replay, y contención. La nota no compite con los otros dos: se discute ya, se
  implementa después.
- [`sdk.md`](mejoras/sdk.md) — nota del SDK de integración, atada a
  [`distribucion.md`](distribucion.md) y **P10.6**. No añade paquete hasta que la publicación se
  apruebe; cinco preguntas **SDK-1–SDK-5**.
- [`archive/m17b-plan.md`](archive/m17b-plan.md) — **plan de extensión de M17, no una `M` nueva ni
  una fase; cerrado por D263 y archivado.** Ordena la entrega (b) como **S1** (cola de entrada) y
  **S2** (`/status`, `/approvals`, `/export`). La edición, el historial, la multilínea y el markdown
  pasan a [`mejoras/modo-tui.md`](mejoras/modo-tui.md), una propuesta no comprometida.

El orden de implementación es **SDK/P10.6 → PTC**. M17b (S1–S2) es un plan pequeño y no crítico que
no compite con ellos; SDK es distribución y PTC es una fase grande que se decide después. La
propuesta de TUI es independiente y no entra en ese orden.

**Correcciones de deriva aplicadas.** La tabla y §2 del backlog se conservan como se escribieron,
pero §0 anota las diferencias: `Sandbox de sistema operativo` es Linux (macOS **P40**, Windows
**P37**); `SDK o RPC` mezcla SDK y RPC; `Ejecución de código` mezcla `run_command` con PTC; y el
recuento de comandos era 19 en M17.1, hoy son 22. En los documentos vivos se corrigieron los enlaces
al backlog, el estado de `modo-acp.md` en el índice —estaba como «plan, no implementado» y está
cerrado— y la versión del log en `README.md`, que aún decía D1–D173.

**Validación.** Solo documentación: no cambia código, contratos, formato de sesión ni tests. No se
ejecuta `deno task verify` porque no hay cambio de código; se comprueba que no quedan enlaces al
backlog en su ruta antigua y que `git diff --check` está limpio.

**Deuda viva: dónde vive ahora.** La definición histórica está en el backlog archivado; la viva, en
este log y en la nota o fase que la abre. Esta tabla es solo navegación.

| Grupo   | Dónde se sigue                                                                                                                                     |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| P10.6   | [`distribucion.md`](distribucion.md) y [`sdk.md`](mejoras/sdk.md)                                                                                  |
| P12     | [`mejoras/contexto.md`](mejoras/contexto.md) y D129                                                                                                |
| P13     | **cerrada** por D240–D261; contrato de M10b en [`archive/fase-10b-plan.md`](archive/fase-10b-plan.md) y cierre en este log                         |
| P14     | **cerrada** por D240–D261; [`plugin-first.md`](plugin-first.md) §9 y D131                                                                          |
| P15     | [`mejoras/mcp.md`](mejoras/mcp.md) y [`archive/fase-11-plan.md`](archive/fase-11-plan.md)                                                          |
| P16     | [`mejoras/modo-tui.md`](mejoras/modo-tui.md) para la TUI; [`distribucion.md`](distribucion.md) para los bins; el resto, cerrado o fuera de alcance |
| P17     | [`modelo-extensiones.md`](modelo-extensiones.md) y [`archive/fase-13-plan.md`](archive/fase-13-plan.md)                                            |
| P18     | [`archive/fase-12-plan.md`](archive/fase-12-plan.md) y este log                                                                                    |
| P19–P20 | [`modelo-extensiones.md`](modelo-extensiones.md) y este log                                                                                        |
| P22–P27 | [`subagentes.md`](subagentes.md)                                                                                                                   |
| P28–P30 | [`nivel-3.md`](nivel-3.md) y este log                                                                                                              |
| P31–P34 | [`archive/fase-15-plan.md`](archive/fase-15-plan.md) y este log                                                                                    |
| P35–P40 | [`confianza.md`](confianza.md), [`mejoras/contenedores.md`](mejoras/contenedores.md) y [`archive/fase-16-plan.md`](archive/fase-16-plan.md)        |
| P42–P48 | [`archive/fase-17-plan.md`](archive/fase-17-plan.md) §9 y este log                                                                                 |
| P49     | [`smoke-tests.md`](smoke-tests.md) y este log                                                                                                      |

## Etapa 27 — Fase 17. `fs` atómico, plugin-first y `apply_patch` (D240–D261)

Decisiones: D240–D261.

**La Fase 17 cerró P13 y P14 y retiró P41.** El plan está en
[`archive/fase-17-plan.md`](archive/fase-17-plan.md); este cierre registra las decisiones y el
resultado.

**Entregas.** E17.1: puerto atómico y acotado (`writeFileAtomic`, `readFile(path, maxBytes)`,
`makeDir`/`remove`/`rename`/`symlink`), backend que publica con `link`/`rename` y guarda por
descriptor, `locateCreatable`, `FsFeatures`, validación feature↔método y `fsBackend` inyectable.
E17.2: hooks `fs/observed`/`fs/write-intent`/`fs/edit-intent`, `fs-observation.ts`, capacidad sin
mapa y separación de `fs-tools.ts`. E17.3: `make_dir`, `remove_path`, `move_path`, `create_symlink`,
bytes, base64 del núcleo, familias por feature y `fs.delete`. E17.4: parser y aplicación de Codex en
`fs-patch.ts`, `applyPatch` con una sola aprobación `fs.patch` y resultado parcial. E17.5:
`modelResult`/`toolResult`, presentación de las operaciones nuevas, backend remoto falso,
documentación y este cierre.

## Etapa 28 — M17b se separa del REPL y de la TUI (D262)

Decisiones: D262.

**La entrega (b) de M17 dejó de mezclar dos cosas.** **S1** (cola de entrada) y **S2** (`/status`,
`/approvals`, `/export`) son un plan de extensión pequeño y no crítico; no abren fase ni `M`. **S3**
(edición, historial y multilínea) y **S4** (markdown) no son REPL: exigen modo crudo, control de
cursor y redibujo, y pasan a una propuesta de modo TUI no comprometida.

**Documentos.** [`archive/m17b-plan.md`](archive/m17b-plan.md) sustituye a `superficie-terminal.md`,
que se retira; conserva **T1** y **T5** y queda archivado al implementarse (D263).
[`mejoras/modo-tui.md`](mejoras/modo-tui.md) recoge S3/S4 y **T2–T4**. **P16** queda reducida a los
bins publicados, que es publicación.

## Etapa 29 — M17b: cola de entrada y comandos de consulta (D263)

Decisiones: D263.

**El REPL dejó de perder líneas.** Antes, una línea tecleada mientras corría un run se leía, se
descartaba con un `conflict` y solo se imprimía el error; en una tubería entraba únicamente la
primera. La entrega (b) de M17 cierra ese hueco con una cola por sesión y añade los dos comandos de
consulta que faltaban.

**S1 — cola de entrada.** Vive en [`cli.ts`](../rorqual/src/cli.ts), efímera y por sesión: no cambia
el formato de sesión ni el contrato de runs, y no hay `steer`. La línea que llega con un run vivo se
encola, se anuncia en el terminal (`queued N`) y sale al llegar `run.settled`; al cerrar por `EOF`
el bucle vacía la cola antes de salir, así que una tubería ejecuta N runs en orden. `/cancel`
cancela y vacía la cola avisando cuántas líneas descartó, `/use` cambia a la cola de la sesión
destino y `/new` deja la anterior intacta. La cola se publica por `CommandSurface`, que gana
`queued` y `discardQueue()` ([`commands.ts`](../rorqual/src/commands.ts)).

**S2 — `/status` y `/approvals`.** `/status` imprime id, estado, modo, modelo, tokens, `lastSeq`,
contención, aprobaciones pendientes y profundidad de la cola; `/approvals` lista las pendientes con
id corto, tipo y resumen ([`core-commands.ts`](../rorqual/src/core-commands.ts)). Ninguno monta la
sesión ni resuelve nada: leen `SessionView`. `/export` queda fuera.

## Etapa 30 — D264. Los ejemplos no son capacidades

Decisiones: D264.

**El modo de mensajería sale del camino del producto.** `examples/modes/telegram.ts` nació como la
prueba de B.4: un modo de terceros escrito por el usuario, no una capacidad de Rorqual. El cierre lo
dejó además como fixture de `launcher/tests` y en `deno task check`, así que la suite dependía de un
ejemplo y la guía lo presentaba junto a los modos del producto.

**Qué cambia.** El test de mensajería usa un modo falso en
[`launcher/tests/support/messaging-mode.ts`](../launcher/tests/support/messaging-mode.ts); Telegram
deja de estar en `deno task check` y queda en `deno task check:examples`; la documentación del
ejemplo vive en [`examples/README.md`](../examples/README.md) como «ejemplo de extensión de
usuario»; la guía de uso ya no lo presenta como una capacidad.

## Etapa 31 — Smoke de autoría y deuda P49

**La autoría con un proveedor real tiene un smoke propio, separado de la suite.** `smoke:authoring`
monta la composición `creator` con el store real de Deno sobre un home temporal en `.scratch/`,
siembra `profiles/creator/profile.json`, pide al modelo que escriba el fuente de una extensión, la
construya con `build_extension` y la instale con `install_extension`, y **exige** el recorrido
completo: índice, objeto, `session.reloaded`, y que `line_count` monte y responda. No está en
`verify`: gasta tokens, necesita red y no es determinista.

**El documento separa los dos mundos.** [`smoke-tests.md`](smoke-tests.md) explica qué es un smoke,
en qué se diferencia de `deno task test`, cómo se ejecutan, el catálogo completo y qué significa un
fallo de `smoke:authoring`. [`examples/README.md`](../examples/README.md) conserva la receta de cada
uno.

**Recorrido verificado con LLM guionizado.** Con el store real, el perfil sembrado y un LLM que
devuelve `build_extension` → `install_extension`, el smoke llega a `session.reloaded`, monta
`line_count`, la ejecuta (`2` para dos líneas) y actualiza `profiles/creator/profile.json`. Esa es
la prueba de que el recorrido completo funciona sin depender de un proveedor.

**Nota corregida.** `install_extension` decía que un artefacto `mount: "session"` del perfil propio
«mounts on the next launch», aunque `activeInSession` era verdadero y la recarga se difiere al
cierre del run (D172). Ahora dice que recarga al cerrar el run y que, si falla, monta en el
siguiente arranque.

**Deuda P49.** El smoke dice si el camino funciona **una vez**; no mide si un modelo escribe
extensiones bien en general. Un eval de autoría —varias tareas, varios modelos, tasa de instalación,
portabilidad del fuente, secuencia de tools, tokens y coste— queda como deuda. No se implementa
ahora y no entra en `verify`.

**Validación.** El ejemplo entra en `deno task check`; `deno task test` sigue en **1326** pruebas y
`deno task check:examples` en 0. Sin `OPENAI_API_KEY` y `OPENAI_MODEL` la tarea falla cerrado con un
mensaje antes de crear nada. Se ejerció el montaje con un endpoint inalcanzable
(`OPENAI_BASE_URL=http://127.0.0.1:9`): crea home y workspace, arranca el run, conserva
`transcript.txt` y `smoke.log` y sale con error. Una primera ejecución real completó
`build_extension` e `install_extension`, pero la versión reforzada —la que exige recarga y ejecución
de `line_count`— todavía no se ha ejecutado contra un proveedor real. El smoke conserva siempre
—también cuando pasa— el home, el workspace, `transcript.txt` y `smoke.log`.

## Etapa 32 — Smoke de capacidad: autoría sin fuente

**Dos smokes de autoría, dos preguntas.** `smoke:authoring` es el caso guiado: el prompt trae el
fuente exacto de `line_count`, así que prueba el cableado y aísla el harness del modelo.
`smoke:authoring-open` quita el fuente: el modelo lee `AUTHORING.md` del workspace y escribe una
extensión `slugify` que debe pasar cuatro casos fijos. Es un **smoke de capacidad**, no una puerta:
puede fallar por el modelo, el prompt, la documentación o el harness.

**Base común.** [`authoring-smoke-support.ts`](../examples/authoring-smoke-support.ts) monta el
`creator` con el store real, siembra el perfil, aprueba las tarjetas, espera la recarga y exige la
tool. Cada smoke aporta prompt, archivos y verificación. Los dos se ejecutan a mano con
`deno task smoke:authoring` y `deno task smoke:authoring-open`; ninguno entra en `verify`.

**Qué no es.** Un pase demuestra que el camino funciona **esa vez**, no que el modelo sea bueno en
general. El eval sigue siendo **P49**; el smoke de capacidad es el canario que dice si merece la
pena medirlo.

**Validación.** Los dos ejemplos entran en `deno task check`; `deno task test` sigue en **1326**
pruebas y `deno task check:examples` en 0. `smoke:authoring-open` se ejerció con un endpoint
inalcanzable: crea workspace con `AUTHORING.md`, arranca el run, conserva `transcript.txt` y
`smoke.log` y sale con error. No se ejecutó contra un proveedor real: la primera ejecución del caso
abierto queda pendiente y puede fallar por el modelo o por la documentación.

## Etapa 33 — Proveedores de modelo: decisiones (D265–D281)

Decisiones: D265–D281.

**El proveedor único sale del núcleo.** [`proveedores.md`](proveedores.md) deja de ser una nota
abierta: el diseño se acepta y con él se cierran las siete preguntas que bloqueaban el arranque. No
hay código todavía; la implementación es M0a–M0c y M1a–M4 de §10 y entra por M0a.

## Etapa 34 — M0a: kernel de proveedores (D265–D281)

**La raíz ya monta `models`, no `llm`.** [`models.ts`](../rorqual/src/models.ts) entra como kernel
del proveedor: `ModelRef`, `ModelInfo` y `ModelService`; los registros `llm.dialects`, `llm.routes`
y `llm.catalog`; el parser de refs; los errores `dialect_unsupported`, `duplicate_route`,
`unknown_provider`, `unknown_model` y `missing_credential`; y el dialecto directo que usan las
pruebas y el puente del lanzador. El kernel no nombra ningún proveedor: los valores los aportan los
plugins.

**La petición nombra el modelo.** `LlmRequest` gana `model?: ModelRef` (D275) y el store inyecta
`models` en lugar de `llm`: al abrir una sesión resuelve la ref, monta el `llm` atado a ella y
rellena `model` cuando el consumidor no lo pone. `ask` resuelve su propia ref y deja de leer un
`llm` ambiental. `RootOptions.models` reemplaza a `RootOptions.llm`; el `llm` directo sigue
existiendo como servicio que publica la sesión, no como raíz del proceso.

**El primer plugin todavía no existe.** `llm-openai` llega en M1a. Mientras tanto el lanzador trae
[`providers.ts`](../launcher/src/providers.ts): un puente que envuelve el adaptador compatible de
OpenAI en una ruta `openai`, una entrada de catálogo con `RORQUAL_CONTEXT_WINDOW` y un dialecto
directo. Los tres hosts usan ese puente, así que el flujo con `OPENAI_*` sigue igual; sin esas
variables no hay default y el primer mensaje dice qué configurar, como antes.

**Sin formato durable todavía.** El catálogo es una tabla estática y la ref de la sesión vive en
memoria: el snapshot pineado, `connect`, la cabecera y el perfil son M2. La política de versiones
también cambia en esta etapa: mientras no se publique la `0.1.0` no hay migraciones y cada formato
empieza en su primera versión (§11 de [`distribucion.md`](distribucion.md)); D276 se renumera en
consecuencia.

**Lo que se rompe a propósito.** `RootOptions.llm` desaparece; `ask`, los tres hosts, los ejemplos,
el contrato de plataforma y las pruebas con `llm` falso se ajustan con `staticModels`.
`SESSION_STORE_KEYS` declara `llm` porque el store lo publica por sesión.

**Validación.** `deno task check`, `check:no-host`, `check:examples`, `check:version`, `test` (1345
pruebas), `test:node`, `test:platform:{deno,node,bun}` y `test:modes:{deno,node,bun}` en 0. Dos
pruebas nuevas cubren el criterio de M0a: [`models.test.ts`](../rorqual/tests/models.test.ts)
resuelve `fake:modelo:free:nitro` contra la entrada `modelo:free`, y
[`models.test.ts`](../launcher/tests/models.test.ts) comprueba que una sesión y `ask` usan refs
distintas, sin red ni transporte.

## Etapa 35 — M0b: transporte, caché y superficie de proveedores

**El transporte es el único camino de red de la capa de modelo.**
[`transport.ts`](../rorqual/src/transport.ts) entrega `llm.transport`: exige origen compartido con
el `baseUrl` de la ruta —o con los orígenes auxiliares que la ruta declara—, inyecta la credencial
por referencia con el header y el esquema de la ruta, aplica timeout y abort, enmarca `sse`,
`ndjson` y `json`, escribe una línea de auditoría por petición sin el cuerpo y no reintenta (D280).
La credencial la resuelve el host; en M0b mira el entorno y M0c agrega almacén y archivo.
`aws-eventstream` queda con Bedrock (M4/P50).

**El caché es del kernel y la escritura la decide él.** [`cache.ts`](../rorqual/src/cache.ts) monta
`llm.cache` sobre el puerto de sesiones del host: namespaced, atómico y sin `..`. Los snapshots de
catálogo viven en `<home>/providers/<ruta>/models.json`.

**`connect` es explícito y valida antes de escribir.** `ModelService` gana `providers()` y
`connect(id)`; el plugin aporta las entradas y el kernel valida, hashea, diffea y persiste (D279).
Un fallo de red o de esquema no toca el snapshot anterior, y el snapshot conectado reemplaza al
pineado en `catalog()` y en `resolve()`. `providers list` y `providers connect <id>` son comandos
antes del modo; `providers` queda reservado como nombre de modo.

**La selección llega a la superficie.** `--provider`, `--model` y `--dialect` aterrizan en
`Selection.root.llm` (D275); `--model` sin `--provider` toma el proveedor del default y `--provider`
sin `--model` es error de uso. El store abre con la ref elegida y `--show` publica el modelo, su
origen, el dialecto, el hash del snapshot y la procedencia por campo, en texto y en JSON.
`--routing` queda para M3, con las variantes de OpenRouter.

**Los tres hosts** construyen el transporte con su `fetch` y su entorno, y el caché con la raíz del
home; el lanzador los publica antes de los plugins. El puente `openAiModels` no gana `connect`: eso
llega con `llm-openai` en M1a.

**Validación.** `deno task check`, `check:no-host`, `check:examples`, `check:version`, `test` (1375
pruebas), `test:node`, `test:platform:{deno,node,bun}` y `test:modes:{deno,node,bun}` en 0. Nuevas:
[`transport.test.ts`](../rorqual/tests/transport.test.ts) cubre frames, origen, credencial, timeout,
abort y auditoría; [`cache.test.ts`](../rorqual/tests/cache.test.ts) cubre namespace y escritura sin
parciales; [`connect.test.ts`](../rorqual/tests/connect.test.ts) cubre diff, hash, persistencia y
fallo sin escritura; [`providers.test.ts`](../launcher/tests/providers.test.ts) cubre los comandos y
`--show` con procedencia.

## Etapa 36 — M0c: credenciales por referencia (D278, D281)

**Una ruta declara una referencia, no un valor.** [`credentials.ts`](../rorqual/src/credentials.ts)
aporta `CredentialRef` resuelto en el orden `store → file → env`, un valor vacío cuenta como ausente
y el primero que existe gana. `CredentialStatus` publica `configured`, `source`, `store` y
`writable` sin el secreto; `Credentials` añade `save`/`remove` sobre el almacén. La resolución de
archivo admite contenido completo o una clave de un JSON plano; un archivo seleccionado que no es
JSON falla cerrado en vez de adivinar.

**El almacén es `<home>/credentials.json`, con `0600` y escritura atómica.** El kernel decide el
contenido y la fusión de entradas; cada plataforma aporta el puerto mínimo (`*CredentialFileSystem`)
con `writePrivateFile`: temporal nuevo con modo `0600`, `datasync` y `rename`. Un JSON corrupto no
se interpreta como vacío, y un fallo de publicación deja intacto el almacén anterior. La ruta vive
en el home, nunca en el workspace.

**El transporte resuelve con el mismo servicio.** Los tres hosts construyen
`RootOptions.credentials` desde su entorno, su filesystem y el home resuelto; el transporte recibe
`(ref) => credentials.resolve(ref)` y `providers list`/`--show` consultan `status`. El servicio **no
se publica como key de Stroma**, así que un artefacto no puede inyectarlo ni resolverlo; una prueba
monta el árbol y comprueba que `credentials` no existe en el contexto mientras `models` sí.

**`providers login`/`logout`.** `login <ruta>` exige que la ruta declare `store`, lee el secreto por
un puerto del host sin eco (`*ReadSecret`) y lo guarda; `logout` borra la entrada. `providers list`
publica `credencial=configurada(almacén|archivo|entorno) escribible=sí|no` o `credencial=ausente`, y
`--show` añade la misma línea al modelo elegido. Ninguna superficie imprime el valor.

**El puente de OpenAI deja de exigir la clave al arrancar.** `openAiModels` resuelve la credencial
cuando llega la petición y construye el adaptador con la clave resultante, así que un `login` con el
entorno vacío funciona sin esperar a `llm-openai` (M1a). La petición del puente todavía no pasa por
`llm.transport`: el plugin es el que cierra esa costura en M1a.

**Validación.** `deno task check`, `check:no-host`, `check:examples`, `check:version`, `test` (1393
pruebas), `test:node`, `test:platform:{deno,node,bun}` y `test:modes:{deno,node,bun}` en 0. Nuevas:
[`credentials.test.ts`](../rorqual/tests/credentials.test.ts) cubre el orden de fuentes, el estado,
el almacén atómico, el fallo de escritura, el transporte con el entorno vacío y el mensaje de
`missing_credential`; [`credentials.test.ts`](../launcher/tests/credentials.test.ts) cubre
`login`/`logout`, el estado en `list`, la línea de `--show`, la ausencia del almacén en el árbol y
el puente de OpenAI resolviendo la clave al usar; las pruebas de plataforma comprueban el modo
`0600` en Deno y Node.

## Etapa 37 — M1a: `llm-openai`, chat y dialecto explícito (D265–D281)

**El primer plugin es un paquete de primera parte.**
[`plugins/llm-openai`](../plugins/llm-openai/mod.ts) es un miembro del workspace
(`@rorqual/llm-openai`). Aporta tres dialectos (`openai-auto`, `openai-chat` y `openai-responses`),
las rutas `openai` y `openai-compatible`, y el snapshot de metadata. El puente `openAiModels` del
lanzador se retiró; los tres hosts montan el plugin con `modelService` y ya no construyen modelos en
código.

**El transporte llega al dialecto.** `DialectContext` gana `transport?` y el kernel lo entrega al
construir el `Llm`; el plugin no tiene `fetch` ni ve la credencial. La URL se calcula al enviar, así
que una ruta `openai-compatible` sin endpoint sigue registrada y su catálogo navegable, pero la
llamada falla cerrada con `invalid_input` (D278). Sin transporte, un dialecto que necesita red falla
con `not_implemented`.

**La tabla es dato y el operador gana.** La ruta `openai` tiene catálogo cerrado: la tabla pineada
(`llm-openai@0.1.0`) más el modelo del despliegue. `RORQUAL_CONTEXT_WINDOW` pisa la ventana y la
procedencia la marca como `deployment`; un modelo fuera de la tabla y del despliegue falla con
`unknown_model` en vez de inventar una ventana. `openai-compatible` no declara catálogo: cualquier
modelo del gateway resuelve con metadata vacía.

**Chat y `reasoning.*`.** `openai-chat` usa `POST /chat/completions` con `sse` para el stream y
`json` para la respuesta entera; traduce `reasoning.effort` a `reasoning_effort` y
`max_output_tokens` a `max_completion_tokens`. `chat.tools: false` es una capacidad del catálogo, no
un nombre de modelo: con tools en la petición el dialecto falla con `dialect_unsupported` nombrando
la ref y el dialecto alternativo (D271). La ruta automática elige responses cuando el modelo no
ofrece chat o no soporta tools en chat.

**`--dialect` manda.** `ModelService.resolve(ref, { dialect })` acepta la elección explícita y el
store la propaga a la ref de la sesión y a cualquier ref que pida un consumidor. Un dialecto no
registrado falla al resolver, no al llamar; no hay caída silenciosa al dialecto de la ruta.

**Validación.** `deno task check`, `check:no-host`, `check:examples`, `check:version`, `test` (1404
pruebas), `test:node`, `test:platform:{deno,node,bun}` (31/32/30) y `test:modes:{deno,node,bun}`
(21/21/21) en 0. Nuevas: [`llm-openai.test.ts`](../plugins/llm-openai/tests/llm-openai.test.ts)
cubre catálogo, chat sobre transporte, parámetros, credencial ausente, error de tools en chat y la
ruta compatible sin endpoint.

## Etapa 38 — M1b: `openai-responses` y sobre de replay (D272)

**Items en vez de mensajes.** `openai-responses` habla `POST /responses` con `input` de items:
`function_call` y `function_call_output` en lugar de `tool_calls`, `instructions` en vez de un
mensaje de sistema, eventos con nombre (`response.output_text.delta`, `response.completed`) y
`store: false` con `include: ["reasoning.encrypted_content"]`.

**El sobre es del mensaje, no del proceso.** `LlmResponse.replay` y `Message.replay` llevan
`{ dialect, model, responseId?, phase?, items? }`; el agente lo copia al mensaje `assistant` y el
turno siguiente reenvía los items de razonamiento antes del mensaje y de las `function_call` del
mismo paso. Un sobre de otro dialecto o de otro modelo exacto se descarta: las firmas no son
portables (D272). `items` es opaco para el kernel y el transcript solo valida su forma.

**El sobre sobrevive al `.jsonl`.** El lector de sesiones acepta `replay` solo en un mensaje
`assistant` y valida sus campos; nada más del formato cambia. Un modelo sin metadata de endpoints
usa chat, igual que antes.

**Validación.** La misma batería, 1404 pruebas en Deno y Node, con dos pruebas nuevas que cubren el
criterio de M1b: el stream de Responses entrega el sobre con `encrypted_content` y el segundo turno
del agente lo reenvía antes de `function_call_output`; con otro modelo en la ref, el sobre se
descarta.

## Etapa 39 — M2: catálogo, `connect` y cabecera con modelo (D270, D276, D279)

**models.dev completa huecos, no decide.** [`models.ts`](../rorqual/src/models.ts) aplica
[`models-dev.ts`](../rorqual/src/models-dev.ts) campo a campo: el catálogo del proveedor gana
siempre que reporte el valor, el operador gana porque sus overrides ya viven en la entrada y
models.dev solo rellena `contextWindow`, `maxOutput`, modalidades, soporte de tools y razonamiento,
estado, fecha y coste de referencia. La procedencia queda por campo
(`contextWindow: models.dev@2026-11`), el snapshot va pineado con su aviso MIT y el plugin declara
su mapping; sin mapping o sin coincidencia no se adivina. `ModelInfo` y `ModelCatalogEntry` ganan
los campos que models.dev puede aportar, y `catalog()`/`providers()`/`resolve()` aplican la misma
regla.

**`llm-openai` ya tiene snapshot y `connect`.** [`table.ts`](../plugins/llm-openai/src/table.ts)
publica el hash del snapshot pineado (`OPENAI_TABLE_HASH`) y una prueba del paquete comprueba que
corresponde a las filas actuales. [`connect.ts`](../plugins/llm-openai/src/connect.ts) baja
`GET /models` por `llm.transport`, exige `{ data: [{ id }] }`, cruza los ids con la tabla y con los
overrides del operador y entrega las entradas al kernel; un id desconocido viaja con solo su id y
models.dev completa lo que sepa. El kernel sigue siendo el único que valida, hashea, diffea y
escribe en `llm.cache`; un listado inválido no deja snapshot parcial y conserva el anterior.

**El perfil elige modelo.** [`profile.ts`](../launcher/src/profile.ts) admite la clave `llm` de
primer nivel —`provider`, `model` y `dialect` opcional—, con esquema cerrado y validada por la misma
gramática del kernel. `seedFromProfile` la lleva a la semilla y [`args.ts`](../launcher/src/args.ts)
la aplica como default: un flag explícito reemplaza la elección, no se mezcla con ella. La
precedencia queda flag → perfil → default del despliegue.

**La cabecera conserva el modelo y el hash.** El formato de sesión sube a **v7**: la cabecera graba
`model` y `catalog` (hash del snapshot de la ruta) al crear y al bifurcar, y el lector los valida y
los restaura. Reabrir usa la ref grabada, no el default vigente; dos sesiones del mismo store pueden
correr modelos distintos. `SessionInfo`, la vista y la sesión montada publican ambos campos. El
migrador 6→7 solo declara la versión: los archivos viejos no tienen los campos y siguen abriendo con
el default del store.

**Validación.** `deno task check`, `check:no-host`, `check:examples`, `check:version`, `test` (1415
pruebas), `test:node`, `test:platform:{deno,node,bun}` (31/32/30) y `test:modes:{deno,node,bun}`
(21/21/21) en 0. Nuevas: [`session-model.test.ts`](../rorqual/tests/session-model.test.ts) cubre
cabecera v7, dos modelos distintos y reapertura; [`models.test.ts`](../rorqual/tests/models.test.ts)
cubre el fallback campo a campo, el mapping de alias y la ausencia de mapping;
[`llm-openai.test.ts`](../plugins/llm-openai/tests/llm-openai.test.ts) cubre el hash pineado,
`connect`, el cruce con la tabla, models.dev y el listado inválido;
[`profile.test.ts`](../launcher/tests/profile.test.ts) y
[`args.test.ts`](../launcher/tests/args.test.ts) cubren la clave `llm` y su precedencia.

## Etapa 40 — M3: `llm-openrouter` y el turno en el transcript (D282–D284)

Decisiones: D282–D284.

**El segundo plugin es otro paquete de primera parte.**
[`plugins/llm-openrouter`](../plugins/llm-openrouter/mod.ts) (`@rorqual/llm-openrouter`) aporta el
dialecto `openrouter-chat`, la ruta `openrouter` y un snapshot con variantes de catálogo. No toca el
kernel ni el lanzador: usa los mismos registros, el mismo transporte y el mismo `connect`. La
traducción de mensajes y tools se **compone** de `llm-openai` —sus helpers de chat pasan a ser API
pública del paquete— y el plugin agrega solo el sobre propio: `reasoning` como objeto,
`max_completion_tokens`, `usage.cost`, `service_tier`, el id de generación y `openrouter_metadata`
para el proveedor servido.

**Variantes y presets son reglas del plugin.**
[`variants.ts`](../plugins/llm-openrouter/src/variants.ts) separa el string exacto en slug base,
preset y sufijos: conserva a lo sumo una variante de catálogo (`:free`, `:batch`, `:thinking`,
`:extended`) y descarta las de ruteo (`:nitro`, `:floor`, `:exacto`, `:online`). Un sufijo
desconocido falla con `invalid_input`; una variante de catálogo sin entrada no cae al modelo base
(`unknown_model`); `:online` y las variantes deprecadas se aceptan con aviso. Un preset puro
(`@preset/slug`) es un string opaco sin metadata; un preset combinado usa la metadata del base.
`:batch` no declara `chat`, así que una petición interactiva falla con `dialect_unsupported`.

**El kernel gana dos mecanismos, no dos proveedores.** `ModelCatalogSource.entryFor` puede devolver
`undefined` para un string que el plugin acepta **sin** entrada de catálogo, y `warnings(model)`
aporta avisos que no cambian la resolución; `--show` los publica. La resolución sigue cerrada para
cualquier id que el plugin mapee a una entrada inexistente. Con eso un preset no necesita una fila
falsa en el catálogo ni el kernel aprende qué es OpenRouter.

**El transcript sella el turno.** `LlmResponse.served` lo aporta el dialecto; el resolutor lo sella
en `LlmResponse.turn` con la ref pedida y el dialecto elegido, y el loop lo copia a `Message.turn`
(D283). El `.jsonl` gana un campo opcional por mensaje `assistant` —el formato no sube de versión:
un archivo viejo no lo tiene y el lector lo valida campo a campo—. El transcript registra así el
string exacto, el dialecto, el proveedor servido, el tier, el coste y el id de generación, sin que
el agente interprete nada. Un campo ausente es «no reportado», nunca cero.

**`connect` es público.** `GET /api/v1/models` no pide credencial: el plugin envía la ruta sin
credencial y el transporte sigue exigiendo el mismo origen. El listado se traduce a entradas
—contexto, salida máxima, modalidades, precio por millón, tools, razonamiento, rutas HTTP y estado
por `expiration_date`— y el kernel valida, hashea, diffea y persiste. Un cuerpo inválido no escribe.

**`--routing` es azúcar del lanzador.** Agrega sufijos al string de `--model` (D282) y exige ese
flag; el lanzador no conoce el conjunto cerrado, lo valida el plugin. El perfil puede escribir el
sufijo directamente en `llm.model`. Los tres hosts montan `openRouterProvider`, leen
`OPENROUTER_API_KEY`, `OPENROUTER_MODEL` y `OPENROUTER_BASE_URL`, y conservan a OpenAI como default
cuando `OPENAI_MODEL` está definido; sin él, `OPENROUTER_MODEL` elige la ruta nueva.

**Validación.** `deno task check`, `check:no-host`, `check:examples`, `check:version`, `test` (1431
pruebas), `test:node` (1431), `test:platform:{deno,node,bun}` (31/32/30) y
`test:modes:{deno,node,bun}` (21/21/21) en 0. Nuevas:
[`llm-openrouter.test.ts`](../plugins/llm-openrouter/tests/llm-openrouter.test.ts) cubre variantes,
presets, avisos, chat y stream sobre el transporte, `connect` público, el hash pineado, el turno en
el mensaje y la entrada de lote; [`models.test.ts`](../rorqual/tests/models.test.ts) cubre
`entryFor` sin entrada, los avisos y el sellado de `turn`;
[`session-model.test.ts`](../rorqual/tests/session-model.test.ts) cubre la procedencia en el
`.jsonl`; [`args.test.ts`](../launcher/tests/args.test.ts) cubre `--routing` y
[`providers.test.ts`](../launcher/tests/providers.test.ts) los avisos en `--show`.

## Etapa 41 — M4a: `llm-google` y el dialecto nativo de Gemini (D285, D286)

Decisiones: D285–D286.

**El cuarto paquete es otro plugin de primera parte.**
[`plugins/llm-google`](../plugins/llm-google/mod.ts) (`@rorqual/llm-google`) aporta el dialecto
`google-generate-content`, la ruta `google` y un snapshot pineado con su `connect`. No toca el
kernel: usa los mismos registros, el mismo transporte y el mismo `connect`. La credencial
`x-goog-api-key` cruda ya cabía en `RoutePreset.auth` y el id del modelo viaja en la ruta
(`:generateContent` o `:streamGenerateContent?alt=sse`), así que el contrato no gana ni un campo.

**Traducir Gemini no es cambiar la URL.** El `system` va en `systemInstruction`, los turnos son
`contents` con roles `user`/`model`, las tools son `functionDeclarations` con `parameters` y el
resultado de una tool es un `functionResponse` en un turno `user`; los mensajes `tool` consecutivos
se funden en un turno con varios `functionResponse`. El stream no manda `[DONE]`: cada frame es un
`GenerateContentResponse` completo y el cierre lo pone el dialecto. Las partes con `thought: true`
no son contenido y `usageMetadata` se queda con el último valor reportado.

**Gemini no siempre da id de tool call (D285).** Se usa el `id` del modelo cuando viene; si no, el
dialecto sintetiza `gcall_<n>`, empareja el resultado por `name` y **no** reenvía un id inventado.
Dos llamadas con el mismo nombre en un turno son ambiguas: es un límite del protocolo, y queda
documentado en vez de disimulado con heurísticas.

**El listado vivo sí trae la ventana.** `GET /v1beta/models` declara `inputTokenLimit`,
`outputTokenLimit`, `thinking` y `supportedGenerationMethods`; `connect` los usa, descarta lo que no
ofrece `generateContent`, toma el id de `baseModelId` y conserva la ventana de un id que la tabla no
conoce. Es el único de los cuatro plugins que refresca la ventana desde el proveedor, y el único
cuyo listado exige credencial. Un `nextPageToken` no se sigue: página única, documentado.

**El razonamiento sigue fuera de v1 (D286).** No se pide `thinkingConfig` ni se reenvían firmas de
pensamiento. Cuando llegue el replay (P54) el sobre tendrá que versionarse por modelo; adelantarlo
hoy rompería el turno siguiente con las tools.

**Validación.** `deno check`, `check:no-host`, `test` y `test:node` en 0; el paquete suma 14
pruebas: cuerpo y turnos fusionados, ids sintéticos, respuesta completa, stream con pensamientos,
bloqueos, `served`, estado no exitoso, credencial ausente, normalización del modelo, `connect`
válido e inválido y el hash pineado.

## Etapa 42 — M4b: `llm-anthropic`, la ruta de DeepSeek y el cierre de M4 (D287)

Decisiones: D287.

**El quinto paquete cierra M4.** [`plugins/llm-anthropic`](../plugins/llm-anthropic/mod.ts)
(`@rorqual/llm-anthropic`) aporta el dialecto `anthropic-messages`, la ruta `anthropic` y su
snapshot con `connect`. `anthropic-version` es cabecera no secreta de la ruta y la credencial viaja
cruda en `x-api-key`: otra vez sin tocar el kernel, el lanzador ni el formato de sesión.

**Tres diferencias obligan a un adaptador.** El `system` es de primer nivel; las tools usan
`input_schema`; y el resultado de una tool es un bloque `tool_result` **dentro de un turno `user`**,
con el resultado de todas las llamadas y antes que cualquier texto. Por eso los mensajes `tool`
consecutivos se funden en un solo turno: mandarlos sueltos rompe la petición en el segundo turno con
tools. Un mensaje `tool` sin `toolCallId` falla cerrado antes de salir.

**El stream se guía por el `type`, no por el nombre del evento.** Los eventos traen nombre y un
`type` dentro del JSON; un proveedor compatible puede mandar un error **sin** nombre cuando se agota
el tiempo, y ese caso también falla cerrado. El uso se lee de dos sitios —entrada en
`message_start`, salida final en `message_delta`— porque el cierre no repite la entrada; un evento
que no reporta un campo no lo pisa con cero. `max_tokens` es obligatorio: override, si no la salida
máxima del catálogo, si no 8192. El razonamiento se desactiva por defecto
(`thinking: { type: "disabled" }`, D286).

**La API Anthropic de DeepSeek es la forma de ejercitarlo.** Endpoint y modelo son dato del
despliegue, así que `ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic` con
`ANTHROPIC_MODEL=deepseek-flash` resuelve con el mismo dialecto; el modelo declarado entra al
catálogo con la ventana de `RORQUAL_CONTEXT_WINDOW` y la entrada gana para ese id. No hay una ruta
`deepseek-anthropic` aparte: sería una segunda ruta con el mismo protocolo y el mismo catálogo, y
hoy no aporta nada que el despliegue no pueda decir. La prueba contra el proveedor real la corre el
operador; las pruebas del paquete usan el `fetch` del transporte, como las de los otros tres.

**El catálogo no inventa la ventana.** `GET /v1/models` entrega id, `display_name` y `created_at`,
nada más: la tabla pineada es la única fuente de ventana y salida máxima, y `connect` solo refleja
altas y bajas. Es la regla de M2 aplicada sin excepciones.

**Bedrock no se implementa como paquete (D287).** La ruta `openai-compatible` contra un gateway
cubre Bedrock en v1 y ya existía desde M1a; el paquete nativo —SigV4, hosts regionales y framing
`aws-eventstream`— queda en P50, sin cuenta de AWS con la que validarlo. Así se cierra la
contradicción que arrastraban §10 y la deuda P50: el plan ya dice «por gateway» y la deuda ya no
promete un paquete que nadie va a poder probar.

**Validación.** `deno task check`, `check:no-host`, `check:version`, `test` (1461), `test:node`
(1461) y el contrato de modos (21/21/21) en 0. Nuevas: `llm-anthropic.test.ts` cubre cuerpo,
`tool_result` fusionados, respuesta completa, negativa, stream con `ping` y `thinking`, error con y
sin nombre de evento, estado no exitoso, guardas del catálogo, `connect`, proveedor compatible y el
hash pineado; `llm-google.test.ts` las catorce de la etapa anterior. La suite pasó de 1431 a 1461
(+30).

## Prototipo A2UI — contrato fijado (D288)

Decisiones: D288.

## Composición `a2ui` de primera parte (D289)

Decisiones: D289.

## Modos `web-basic` y `web-a2ui`; assets en `web/basic/` (D290)

Decisiones: D290.

## Prototipo A2UI — el renderer vanilla cierra el corte 2 (D291, D292)

Decisiones: D291–D292.

## Prototipo A2UI — `render_ui` y el cliente real (corte 3, D293, D294)

Decisiones: D293–D294.

## Prototipo A2UI — la acción de superficie (corte 4, D295)

Decisiones: D295.

## Prototipo A2UI — el snapshot congelado y el recibo de la acción (corte 5, D296)

Decisiones: D296.

## Ajustes y temas del kit en `web-basic` (D297)

Decisiones: D297.

## Onboarding y configuración de proveedores (D298–D300)

Decisiones: D298–D301.

## Etapa 43 — `llm-google`: Interactions stateless (D302)

Decisiones: D302.

**Una decisión de API tomada sin registro se corrige con código, no con un parche.** Google
considera `generateContent` legacy y recomienda Interactions para proyectos nuevos; el paquete
hablaba la API vieja. [`proveedor-google-interactions.md`](archive/proveedor-google-interactions.md)
fija el reemplazo y esta etapa lo implementa: `plugins/llm-google` aporta `google-interactions`
sobre `POST /v1/interactions` de la versión estable `v1` —la referencia de `v1` declara los mismos
campos que `v1beta` y es la que Google ya considera GA— y retira el dialecto anterior. No toca el
kernel, el transporte, las credenciales, el `.jsonl` ni las sesiones.

**El turno deja de ser `contents` y pasa a ser una lista de pasos.** El modo es stateless
(`store: false`): la historia completa viaja en `input` como `user_input`, `model_output`,
`function_call`, `function_result` y `thought`, y el transcript sigue siendo del harness. El sistema
es un `system_instruction` de primer nivel, las tools son `{ type: "function", parameters }` con el
esquema filtrado al subconjunto de `Schema`, y `generation_config` solo lleva lo que el despliegue
declara. `temperature`, `topP` y `topK` no viajan: la API no los declara y Google pide quitarlos
para Gemini 4 y 3.6+.

**Interactions siempre da id de tool call, así que D285 se retira.** El paso `function_call` trae
`id`, `name` y `arguments`, y el resultado es un `function_result` con `call_id`, `name` y el
resultado como bloque de texto. Ya no hay ids sintéticos ni emparejamiento por nombre; un mensaje
`tool` sin `toolCallId` falla cerrado antes de salir.

**El stream es el mismo endpoint con `stream: true`.** Los frames son eventos con nombre y el
`step.delta` reparte el texto y los fragmentos de `arguments_delta`; `interaction.completed` aporta
pasos, estado y uso. Si el cierre no trae pasos, el dialecto los reconstruye desde los deltas, y si
no hay cierre falla cerrado. Un `event_type: "error"` deja su cuerpo en el log del host y al run
solo le llega el mensaje, igual que un estado HTTP no exitoso.

**El razonamiento ya no queda fuera para Google (corrige D286).** En stateless los pasos `thought`
—con su `signature`— deben devolverse tal como llegaron. El sobre de replay guarda **solo** esos
pasos: el texto y las llamadas se reconstruyen desde el transcript, así que el `.jsonl` no duplica
el contenido. Un sobre de otro modelo se descarta, como en los demás dialectos.

**El catálogo se descubre en `v1` y el snapshot cambia de vocabulario.** `connect` lee
`GET /v1/models`, acepta el método viejo `generateContent` y los nombres nuevos de Interactions, y
conserva `inputTokenLimit`/`outputTokenLimit`; `endpoints` pasa a `["interactions"]` y el hash
pineado se regenera. Una `providers.json` con `dialect: "google-generate-content"` sigue cargando
—el plugin no intercepta la lectura del archivo sin tocar el kernel— pero el id queda registrado
como dialecto **retirado** que falla al resolver la ruta con un mensaje que dice borrar el campo o
usar `google-interactions`. La plantilla `google` y el modo `config` ya no ofrecen el viejo.

**Validación.** `deno task check`, `check:no-host`, `deno fmt --check plugins/llm-google`,
`deno lint`, `test` (1623) y `test:node` (1623) en 0. `llm-google.test.ts` pasa de 14 a 25 pruebas:
cuerpo stateless, pasos de tool con `call_id`, respuesta con uso e id, replay del paso `thought` sin
duplicar texto, stream con texto/argumentos/pensamiento, cierre faltante, argumentos inválidos,
errores HTTP y de evento, dialecto retirado, hash y `connect` sobre `v1`. El corte 4 —smoke real con
`gemini-4-hydrogen`— no se ejecutó: requiere una credencial real y `deno task smoke:providers` es el
camino opt-in.

## La auditoría del transporte es opt-in (D303)

Decisiones: D303.

**La línea de cada petición competía con la conversación.** El transporte del kernel acepta un
sumidero de auditoría y los tres hosts lo conectaban siempre a `console.error`, así que `repl`
mezclaba `llm: ruta=… origen=… modelo=… estado=…` con la respuesta del modelo. Se habilitó para
diagnosticar problemas con la API, y ese uso se conserva: ahora es un flag raíz del lanzador,
`--verbose`.

**El flag es de la raíz y viaja por el layout.** `ROOT_FLAGS` gana `--verbose` (booleano, `false`
por defecto) y `readRoot` lo deja en `Selection.root.verbose`; `resolveLayout` lo copia a
`LaunchLayout` y cada host decide con `layout.verbose` si pasa el sumidero a `llmTransport`. Sin
flag el kernel no recibe sumidero y no escribe nada, así que `--help`, `--show`, `repl`, `ask`,
`serve` y las superficies web recuperan su salida limpia. El formato de la línea y la vía de los
errores HTTP (`onResponseError`) no cambian.

**Validación.** `deno task check` en 0 para los tres hosts; `test` (1623) y `test:node` (1623) en 0;
`test:modes:deno` (26), `test:modes:node` (21) y `test:modes:bun` (21) en 0. Las pruebas fijan que
`--verbose` aterriza en `root` y en el layout, y `hosts/deno/tests/llm-audit.test.ts` cubre el
interruptor y el formato de la línea.

## Etapa 44 — M1c: OpenAI prefiere Responses (D304)

Decisiones: D304.

**El 400 de `repl`.** Con un `providers.json` que solo declara la ruta `openai` y un default
`gpt-6-luna`, un turno con tools salía a `POST /chat/completions` y la API lo rechazaba: «Function
tools with reasoning_effort are not supported for gpt-6-luna … use /v1/responses». El modelo trae
razonamiento por defecto, así que Chat Completions no admite function calling en esa combinación, y
la tabla del paquete no conocía la fila: el snapshot de `connect` la había guardado como un id
suelto.

**Responses es el camino por defecto.** `openai-auto` elige `/v1/responses` siempre que la ruta y el
modelo lo ofrezcan —items, tools junto a `reasoning_effort` y sobre cifrado— y cae a Chat
Completions cuando no, que es el caso de un gateway compatible. La ruta declara sus endpoints
(`openai` los dos, `openai-compatible` solo chat) y el dialecto intersecta techo y modelo: la ruta
puede ofrecer menos que el modelo, nunca más. `--dialect` explícito sigue mandando, así que el que
necesite chat lo pide. El mismo `--provider openai` deja de producir el 400 sin apagar el
razonamiento.

**La tabla aprende después del `connect`.** `ModelCatalogSource` gana `enrich`: completa una entrada
descubierta campo a campo con la tabla del plugin. Lo descubierto gana, el id no cambia y no se
agregan modelos. La resolución y los listados lo aplican antes de models.dev, así un snapshot viejo
no oculta `gpt-6-luna` —endpoints, `chat.tools: false`, ventana y razonamiento— ni obliga a un
`connect` nuevo.

**GPT-6 Luna queda en la tabla.** `gpt-6-luna` declara `endpoints: ["responses", "chat"]` y
`chat.tools: false`, con el 400 citado en el comentario de la fila; una petición sin tools sigue
yendo a chat y conserva `reasoning_effort: "medium"`. Con tools, el dialecto de chat falla cerrado y
nombra `openai-responses` en vez de esperar el 400. El hash pineado se regenera
(`8051ad19fa50038c0a2f66a93ba1902159333d3d9f8d789c8df23992a5054b04`).

**Validación.** `deno task check`, `check:no-host`, `check:version`, `deno fmt --check` sobre lo
tocado y `deno lint` en 0; `test` (1627) y `test:node` (1627) en 0; `test:modes:deno` (26) y
`test:modes:node` (21). Nuevas: la ruta automática prefiere Responses y el compatible conserva chat,
`gpt-6-luna` con y sin tools más el fallo cerrado de chat con tools, un snapshot viejo completado
por la tabla y `enrich` en el kernel sin agregar ids ni pisar lo descubierto. El doble del
despliegue del host Deno sirve también `/v1/responses`.

## Ajustes con pestaña Proveedores (D305)

Decisiones: D305.

**El proveedor no es una ventana aparte: es un ajuste.** El rediseño de proveedores había sacado la
configuración de Ajustes a un diálogo propio y había sumado dos entradas para lo mismo
—«Proveedores» en la barra lateral y «Configurar proveedores» en el pie de Ajustes—. Al retirar la
pestaña Modelos del marcado, Ajustes conservó el `grid` de dos columnas que esperaba pestañas: el
panel de tema cayó en la columna de 11rem y el modal quedó inutilizable. La corrección devuelve la
pestaña **Proveedores** a Ajustes, restaura su lista de pestañas y elimina las entradas sueltas.
`web-a2ui` gana la misma ventana, con Proveedores y Tema, y pierde los selectores de tema del
topbar.

**Lista y editor, no un formulario por ruta.** El panel (`createProviderPanel`) muestra el modelo
predeterminado arriba y una fila por proveedor: id monoespaciado, estado, endpoint, cantidad de
modelos y «Editar». El editor se abre inline, uno por vez; la API key es el único campo visible y el
endpoint y la referencia del almacén quedan detrás de «Avanzado». «Probar conexión» conserva el
editor; «Guardar» aplica solo lo cambiado y vuelve a la lista; «Eliminar» confirma dentro del propio
editor. El alta reutiliza un formulario mínimo —plantilla, identificador, clave y endpoint solo para
compatibles— y crea, guarda la credencial y conecta en una sola operación. La detección del entorno
corre una vez al arrancar, deja un aviso corto y no ocupa una sección propia. Cuando el servidor no
implementa `/onboarding/start`, el adaptador crea los candidatos detectados con `importEnv`.

**Primer arranque sin modal.** El cliente ya no abre Ajustes al cargar: el panel detecta, elige el
único modelo listo si no hay default y, cuando el agente queda deshabilitado, aparece un aviso sobre
la conversación con una acción que abre Ajustes en Proveedores. Cerrar Ajustes marca el onboarding
completado solo si ya hay un default; si no lo hay, el aviso sigue visible y el alta de sesiones
continúa deshabilitada.

**Una ventana y un panel compartidos.** `web/basic/lib/settings-window.css` estiliza la ventana con
los tokens del kit y `web/basic/lib/settings-tabs.js` resuelve las pestañas; ambos se sirven en
`/lib/` y los cargan los dos clientes. `web/basic/lib/provider-settings.css` queda solo con las
clases del panel. El catálogo de assets declara los tres archivos nuevos y los hosts de Deno y Bun
los importan; Node los lee del mismo catálogo.

**Validación.** `check`, `check:no-host`, `check:version`, `check:themes` y `deno lint` en 0;
`deno fmt --check` sobre el código tocado, en 0; `test` (1627) y `test:node` (1627);
`test:modes:deno` (26), `test:modes:node` (21) y `test:modes:bun` (21). `smoke:web-onboarding-cdp`
recorre el arranque sin modal, el aviso, el alta desde Ajustes, la prueba de conexión, el default,
el cierre, el alta de sesión y la recarga en los dos clientes, además de la detección desde el
entorno con importación al almacén `0600`. `smoke:web` en 0.

## Shell del cliente `web-a2ui` (D306)

Decisiones: D306.

## El agente de la sesión corre sin tope de turnos (D307)

Decisiones: D307.

## El subagente sube su tope a 250 turnos (D308)

Decisiones: D308.

## La sesión puede autorizar sin preguntar (D309)

Decisiones: D309.

## El alta de web-a2ui elige el modo de ejecución (D310)

Decisiones: D310.

## El kit de A2UI pasa a especificación; `research/` vuelve a ignorarse

Decisiones: ninguna (cambio de documentación y método).

El kit gráfico, el laboratorio de paletas y el contrato de temas vivían en una carpeta de estudio
ignorada por git, con una excepción en `.gitignore` que versionaba el kit a medias y lo convertía en
fuente de varios documentos. Ese material se borra antes de 0.1.0, así que el contrato que los dos
clientes ya sirven pasa a [`dev-docs/a2ui/kit.md`](a2ui/kit.md): dieciocho roles, invariantes de
contraste, procedencia y versionado. La evidencia son los artefactos servidos
—`web/a2ui/themes.css`, `web/basic/themes.css`, `web/basic/themes.js` y los tokens de
`web/*/styles.css`—, no la carpeta de estudio.

- `.gitignore` vuelve a ignorar `research/` entero y el kit sale del índice de git; sigue en disco
  hasta que se borre antes de 0.1.0.
- Se retiran `check:themes` y `tools/check-a2ui-themes.ts`: comparaban contra el generador, que se
  va con el kit. `deno task verify` deja de encadenar la tarea.
- `dev-docs/a2ui/README.md`, `prototipo.md`, `ui-generativa.md`, el índice de `dev-docs/`,
  `AGENTS.md` y los comentarios de los clientes dejan de citar el kit de exploración y apuntan a la
  especificación.
- La verificación del contrato pasa a ser de revisión, como fija §6 de la especificación.

**Validación.** `deno task verify` en 0 con el código real (`set -o pipefail`), `deno task check` en
0 y `deno fmt --check` de los archivos tocados en 0. Las dos copias de `themes.css` quedaron
idénticas byte a byte, y una auditoría de una vez en `.scratch/audit-temas.ts` contrastó los diez
juegos de `themes.js` con el CSS: dieciocho roles por modo, `focus === accent`, hex válidos y
ninguna divergencia de tokens.

## README y documentación de usuario

Decisiones: ninguna (cambio de documentación y método).

El README pasa a ser una portada técnica: qué es Rorqual, cómo arrancar, capacidades, superficies,
plataformas, arquitectura, límites y licencia. El detalle operativo que estaba en la portada se
reparte entre `docs/` (guías breves) y `dev-docs/guia-uso.md` (referencia completa). Se eliminan los
recuentos de pruebas y los identificadores internos de la portada.

- Se añade `LICENSE` con la licencia MIT.
- `docs/README.md` deja de ser un índice vacío; se añaden `docs/uso.md`, `docs/proveedores.md`,
  `docs/capacidades.md` y `docs/plataformas.md`.
- El ejemplo de perfil pasa a v2 y la disponibilidad de una extensión instalada se describe como es:
  el plan del proceso se fija al arrancar.
- `examples/README.md` deja de afirmar que `serve` falla sin token: el modo genera uno.
- `AGENTS.md`, `dev-docs/README.md` y la cabecera de `dev-docs/guia-uso.md` apuntan a la
  documentación de usuario nueva.
- Este cambio no entra en el `CHANGELOG`: es documentación y queda registrado aquí.

**Validación.** `deno task verify` en 0, `deno fmt --check` en 0 para `README.md` y `docs/`, y
comprobación de enlaces.

## SDK de integración — mejora propuesta

Decisiones: ninguna (cambio de documentación y método).

La nota de [`sdk.md`](mejoras/sdk.md) se amplía de cliente HTTP+SSE a una mejora con dos productos:
el cliente remoto (`@rorqual/client`) y el agente embebido (`@rorqual/agent`), con
`@rorqual/protocol` como tipos compartidos. La mejora fija el alcance V1 (opción C), el mapa de
paquetes, la API, los cambios en el repositorio y un orden de implementación. No decide ni publica:
SDK-1–SDK-10 siguen abiertas.

- El cliente remoto no necesita `platform-*`; el agente embebido sí, y ese es el consumidor que
  justifica la capa pública de plataforma.
- Se propone un bundle `Platform` por runtime (`denoPlatform`, `nodePlatform`, `bunPlatform`) para
  que `createAgent` no dependa de un host y para compartir `createHarness(platform)`.
- Se documenta la relación con P10.6 y con la separación `platform-*`/`harness-*`: si el SDK no se
  aprueba, la capa de plataforma puede plegarse en los arneses.
- Este cambio no entra en el `CHANGELOG`: es documentación y queda registrado aquí.

**Validación.** `deno fmt --check` en 0 para `dev-docs/sdk.md`, `dev-docs/README.md` y este log;
`deno task verify` en 0.

## Publicación: SDK embebido, Node+Bun y paquetes web

Decisiones: D311.

La revisión de publicación cierra tres decisiones que cambian el mapa de artefactos. El cliente
remoto y `@rorqual/protocol` salen del primer release: el SDK es embebido y la API HTTP de `serve`
se documenta con un `openapi.json`. `@rorqual/harness-node` cubre Node y Bun en un solo paquete npm,
así que `@rorqual/harness-bun` deja de existir como paquete. Los clientes web se separan en
`@rorqual/web-basic` y `@rorqual/web-a2ui`, con un diseño que queda como propuesta.

- [`sdk.md`](mejoras/sdk.md) se reescribe para el SDK embebido: `createAgent` como subpath de
  `@rorqual/harness`, bundle `Platform`, aprobaciones y `openapi.json`; las preguntas bajan a
  SDK-1–SDK-7.
- [`distribucion.md`](distribucion.md) pasa a diez paquetes y quince publicaciones. Con los dos
  paquetes web, el total provisional es doce y diecinueve.
- [`web-paquetes.md`](web-paquetes.md) separa el problema de los assets: hoy `hosts/*` importan
  `web/` desde fuera del paquete y JSR no los publica. La propuesta compara dos paquetes con
  `web-a2ui` dependiendo de `web-basic`, tres con `web-common` y uno con subpaths; no decide.
- D311 registra el alcance: SDK embebido, sin cliente remoto ni protocolo, Node+Bun juntos y web
  pendiente de diseño.
- Este cambio no entra en el `CHANGELOG`: es documentación y queda registrado aquí.

**Validación.** `deno fmt --check` en 0 para `dev-docs/sdk.md`, `dev-docs/distribucion.md`,
`dev-docs/web-paquetes.md`; `deno task verify` en 0 y comprobación de enlaces.

## Clientes web opcionales y descubiertos por el arnés (D312)

Decisiones: D312.

Los clientes web dejan de ser parte del CLI. `@rorqual/web-basic` y `@rorqual/web-a2ui` pasan a ser
paquetes opcionales de **modo y assets**; el arnés los descubre al arrancar y, si están instalados,
añade su comando. Los arneses dejan de depender de los web, así que el CLI base se puede publicar
antes. Los assets compartidos `/lib/*` se duplican en los dos paquetes por ahora; la comprobación de
igualdad evita que la copia derive y `@rorqual/webui` queda como deuda con su condición de cierre.

- [`web-paquetes.md`](web-paquetes.md) pasa de propuesta a diseño decidido: modo + assets, peer
  opcional en npm, `deno add` en Deno/JSR, `--list-modes`, colisiones de `/lib/*` y fases.
- [`distribucion.md`](distribucion.md) marca los web como opcionales: diez paquetes/quince
  publicaciones de base, doce/diecinueve con web y trece/veintiuna con `webui`. El orden de release
  pone los web después de los arneses.
- [`sdk.md`](mejoras/sdk.md) aclara que los web no son SDK ni dependencias; el CLI base no queda
  bloqueado por los assets.
- Los paquetes web **sí se publican en JSR**; la limitación de Deno/JSR es que no hay peer opcional
  de primera clase, y por eso el usuario tiene que `deno add` el paquete para que el arnés lo
  descubra.
- Este cambio no entra en el `CHANGELOG`: es documentación y queda registrado aquí.

**Validación.** `deno fmt --check` en 0 para `dev-docs/sdk.md`, `dev-docs/distribucion.md` y
`dev-docs/web-paquetes.md`; `deno task verify` en 0 y comprobación de enlaces.

## Implementación: paquetes web publicables (D312)

Decisiones: D312; W1–W4 resueltas en [`web-paquetes.md`](web-paquetes.md) §12.

Los clientes web dejan de vivir fuera de los paquetes. `web/basic` y `web/a2ui` son ahora paquetes
del workspace (`@rorqual/web-basic`, `@rorqual/web-a2ui`) que exportan `mode`, `assets` y `version`;
el arnés los descubre al arrancar y `defaultModes()` ya no los incluye.

- **Modos.** Las composiciones se mudaron a `web/basic/src/mode.ts` y `web/a2ui/src/mode.ts`. El
  lanzador no las importa; exporta las piezas que un modo empaquetado necesita (`usageError`,
  `missingPortError`, `profileSurfaceComponents`, `requireWebDefault`, `createToken`,
  `a2uiRoutesComponent`).
- **Assets.** `tools/generate-web-assets.ts` escribe `src/assets.generated.ts` en cada paquete y
  copia dentro de `web/a2ui` la porción de `/lib/*` que su shell importa, con la licencia de
  `marked`. `WebAsset`, `mergeWebAssets` y `createWebAssetHandler` viven en `@rorqual/harness`;
  `hosts/shared/assets.ts` se eliminó y los tres arneses solo componen tablas.
- **Descubrimiento.** `launcher/src/addons.ts` aporta `discoverAddons` y `mergeModes`. Los tres
  `bin` resuelven e importan los addons antes de lanzar: ausente deja pista, instalado con otra
  versión o roto falla cerrado. `launch` acepta `modeHints` y `--list-modes` muestra
  `(no instalado: …)`.
- **Lanzador.** `launcher/src/a2ui/` no puede importar el addon: su composición de sesión y su tool
  usan el núcleo A2UI del cliente. El generador copia `binding`, `catalog`, `protocol`, `surface`,
  `snapshot` y `tree` a `launcher/src/a2ui/lib/a2ui/` y una prueba de paridad los compara.
- **Arneses.** `createDenoHarness`, `createNodeHarness` y `createBunHarness` aceptan `addons`; sin
  ellos no hay puerto `assets` ni modos web.
- **Tests.** `web/tests/assets.test.ts` cubre composición, conflicto, CSP, paridad del mapa y la
  copia de `/lib/*`; `web/tests/modes.test.ts` conserva las pruebas de los dos modos;
  `launcher/tests/addons.test.ts` cubre descubrimiento y pistas; el contrato de los arneses prueba
  el registro sin web y con web. `check:version` compara los 18 manifiestos.
- **Documentación.** `web-paquetes.md` pasa a implementado con W1–W4 resueltas; `distribucion.md`,
  las guías de Node, Bun y uso, `modo-serve.md` y `nivel-3.md` dejan de citar el catálogo eliminado.
  D181 y D204 anotan que D312 mueve el empaquetado. No hay `CHANGELOG.md`: el primer release aún no
  existe.

**Lo que queda.** El build npm (JS y `.d.ts`), las peer dependencies opcionales de
`@rorqual/harness-node`, `@rorqual/webui`, la duplicación del núcleo A2UI en el lanzador, el
`--allow-slow-types` del arnés por la ampliación de `@stroma/core` y los imports de
`hosts/shared/provider-deployment.ts` y `llm-audit.ts` desde fuera de los paquetes de los arneses,
que no son parte de D312 pero siguen bloqueando su publicación real.

**Validación.** `deno task verify` en 0; `deno publish --dry-run` de los dos web y del launcher en 0
(el launcher deja de importar el addon tras copiar el núcleo A2UI); `npm pack` con los assets;
`--list-modes` con addons en Deno, Node y Bun; los modos `web-basic` y `web-a2ui` sirven `/`,
`/app.js`, `/a2ui/`, `/a2ui/app.js`, `/lib/api.js` y `/a2ui/catalog.json` con 200 en un arranque
real.

## Paquete de proveedores, un solo arnés Node+Bun y artefactos npm (D313)

Decisiones: D313 (reemplaza D266, completa D311).

El mapa de distribución deja de describir un estado que el árbol no tenía. Los cuatro paquetes
`llm-*` se pliegan en `@rorqual/providers` con un subpath por proveedor y la raíz exporta el
despliegue y la auditoría que vivían en `hosts/shared/`; `hosts/shared/` desaparece. `hosts/bun`
deja de ser paquete: `@rorqual/harness-node` publica la raíz (Node) y `./bun`, con los `bin`
`rorqual` y `rorqual-bun`. Los ocho paquetes npm construyen `dist/` con JavaScript y declaraciones.

- **Proveedores.** `plugins/providers/` contiene `openai/`, `openrouter/`, `anthropic/` y `google/`
  con sus tests; `mod.ts` exporta `providerDeployment`, `migrateProviderCache` y `llmAudit`.
  `openrouter` importa `../../openai/mod.ts`, sin paquete propio.
- **Arnés.** `hosts/node/src/platform.ts` tipa una vez los puertos de Node y Bun; `root.ts` y
  `harness.ts` se factorizan sobre ese bundle. `mod.ts` exporta el arnés de Node y `mod-bun.ts` el
  de Bun; `bin.ts` y `bin-bun.ts` son los dos `bin`. `hosts/bun` y su test de modos se mudan a
  `hosts/node/tests/bun`.
- **Publicación.** `platform-node`, `platform-bun` y `harness-node` declaran `"publish": false`;
  `check-version` falla si falta o sobra. El publish desde la raíz simula los nueve paquetes JSR y
  omite los tres npm-only. Todos los manifiestos declaran `license` MIT y cada paquete npm copia
  `LICENSE`. Tests y `dist/` quedan fuera del artefacto JSR.
- **Artefactos npm.** `package.json`, `tsconfig.build.json` y README en los ocho paquetes;
  `tools/build-npm.ts` compila en orden con `tsc` (`dist/` con JS y `.d.ts`), reescribe los
  especificadores `.ts` de las declaraciones y levanta su toolchain en `.scratch/npm-build`.
  `tools/packages.ts` es la fuente única del mapa para el build y para `check-version`.
- **Correcciones de portabilidad.** `HttpWire` tipa sus cabeceras con `HttpHeaders`; el transporte y
  `http-providers` tipan la lectura de stream con un alias local; `Request.json()` se castea a la
  forma esperada; `nodePathStyle` declara `PathStyle`. Así el fuente compila igual en Deno y en
  `tsc`.
- **Documentación.** `distribucion.md` actualiza estado, build, licencia, ausencias, slow types,
  procedimiento y deuda; `proveedores.md`, las guías de uso y de Bun, `docs/plataformas.md`,
  `examples/README.md` y `platforms/README.md` dejan de nombrar `hosts/bun` y `llm-*`.

**Validación.** `deno task verify` en 0; `deno task check:version` (12 paquetes, 9 JSR, 10 npm);
`deno task build:npm` con los ocho artefactos; `deno publish --dry-run` de los nueve paquetes JSR en
0, con `--allow-slow-types` en el arnés y en proveedores; publish desde la raíz con los nueve JSR y
los tres npm-only omitidos; `npm pack` de los ocho, instalación limpia en un directorio vacío, `tsc`
de un consumidor con `skipLibCheck: false`, imports de `@rorqual/harness`, `@rorqual/harness-node`,
`@rorqual/harness-node/bun` y los subpaths de proveedores, y `rorqual --help`, `--version` y
`--list-modes` desde el artefacto instalado.

**Lo que queda.** El script de release (la matriz de `distribucion.md` §8 se ejecuta a mano), el
build npm de los web (hoy TypeScript), `@rorqual/webui`, la duplicación del núcleo A2UI, el
`--allow-slow-types` del arnés y de proveedores mientras dure su causa, y SDK-1.

## SDK-1 cerrada, tipos de proveedores y deuda P61 (D314)

Decisiones: D314, P61.

SDK-1 queda cerrada con el **subpath**: `createAgent` es `@rorqual/harness/agent`, no un paquete. El
mapa se queda en diez paquetes y quince publicaciones (doce y diecinueve con web). El subpath se
declara en `exports` cuando exista la fachada; SDK-2–SDK-7 siguen abiertas.

- **Tipos de proveedores.** `providerDeployment` declara su retorno (`ProviderDeployment`, con
  `ModelService` y `ProviderAdmin`) y las cuatro plantillas se anotan con `ProviderAdminTemplate`.
  `deno publish --dry-run` de `@rorqual/providers` pasa **sin** `--allow-slow-types`.
- **Matriz de publicación.** `tools/publish-dry-run.ts` ejecuta el dry-run JSR en orden de
  dependencias con la política de flags: `--allow-slow-types` en `@rorqual/harness` y en
  `@rorqual/providers` (en proveedores por política, aunque ya no lo necesite); el resto sin flag.
  Se expone como `deno task publish:dry-run` y se documenta en `distribucion.md` §7 y §8.
- **P61.** El módulo ambiental `declare module "@stroma/core"` de `contracts.ts` queda registrado
  como deuda con su condición de cierre: la ampliación de servicios adopta una forma que JSR acepta
  y el dry-run del arnés termina en 0 sin `--allow-slow-types`. Mientras tanto el arnés publica con
  el flag.
- **Nombres.** `hosts/node/src/platform.ts` renombra sus bundles internos a `nodeHostPlatform` y
  `bunHostPlatform` para no chocar con el `Platform` que el SDK propondrá en `@rorqual/platform-*`.
- **Documentación.** `sdk.md` marca SDK-1 como resuelta; `distribucion.md` fija el mapa y la
  política de slow types; D311 y D313 quedan anotadas con D314 y P61.

**Validación.** `deno task verify` en 0; `deno task check:version`; `deno task publish:dry-run` con
los nueve paquetes JSR; `deno task build:npm` y la instalación limpia del consumidor se repiten
porque cambió la API pública de proveedores.

## Release 0.1.0: artefactos web, CLI Deno y procedimiento único

Sin decisión nueva: implementa la deuda de D313 y el procedimiento de `distribucion.md` §7.

- **Web npm.** `web/basic` y `web/a2ui` construyen `dist/` con `tsconfig.build.json`; `package.json`
  exporta JavaScript con declaraciones y `files` publica `dist/` más los assets. Node no procesa
  TypeScript dentro de `node_modules`, así que el artefacto anterior rompía el descubrimiento del
  addon. `npmBuild` desaparece del mapa: los diez paquetes npm se construyen.
- **CLI Deno.** `@rorqual/harness-deno` exporta `./bin`;
  `deno install -g -n rorqual …
  jsr:@rorqual/harness-deno/bin` instala el CLI. El mapa declara el
  subpath y `check:version` lo exige.
- **Release.** `tools/release.ts` (tarea `release`) chequea árbol y tag, construye, corre
  `smoke:artifacts`, hace los dry-runs de JSR y npm y publica por paquete en orden de dependencias.
  `tools/artifact-smoke.ts` empaqueta, instala en un directorio limpio, importa los addons web en
  Node, prueba el CLI con y sin addons, compila un consumidor con `skipLibCheck: false` y prueba
  `@rorqual/harness-node/bun`.
- **P61 cerrada.** Se eliminan los `declare module` de `contracts.ts` y
  `launcher/src/a2ui/service.ts`. `RorqualServices` y `LauncherServices` son mapas explícitos;
  `Context`/`Component` se especializan en fachadas y las importaciones internas pasan por ellas.
  Los nueve paquetes JSR publican sin `--allow-slow-types` (D316).
- **CI.** `.github/workflows/verify.yml` corre verificación, build y ensayo de release;
  `.github/workflows/release.yml` publica por tag con OIDC para JSR y npm.
- **Metadatos.** `check:version` exige README en los paquetes JSR, descripción, repositorio, README
  y LICENSE en los npm, y que los `exports` apunten a archivos existentes. Se agregan los README de
  `platforms/deno` y `hosts/deno`, el `CHANGELOG.md` y el smoke de artefactos.
- **Formato de sesión v1.** Se renumera `SESSION_FORMAT_VERSION` a 1 y se borran los migradores
  v0–v6, `chainEntries` y la retirada selectiva de v4/v5; el lector solo acepta `v: 1` y aparta el
  resto en cuarentena. Las fixtures de replay y las guías vivas pasan a v1. Es la línea base de §11.

**Validación.** `deno task verify` en 0 (incluye las suites de Deno, Node y Bun); `check:version` en
0 (12 paquetes, 9 JSR, 10 npm); `build:npm` con los diez artefactos; `smoke:artifacts` en 0 (addons
web en Node, CLI base sin modos, consumidor `tsc` con `skipLibCheck: false`, subpath de Bun);
`release --dry-run` en 0; `publish:dry-run` de los nueve JSR en 0 sin `--allow-slow-types`.

**Pendiente.** El primer publish de npm va con token y el trusted publishing se configura después.
El scope JSR `@stroma` no se usa.

## Stroma bajo el scope de Rorqual (D315)

- **Nombre.** `@stroma/core` pasa a `@rorqual/stroma` en código, tests, ejemplos, manifiestos,
  `tsconfig.npm.json`, el mapa de `tools/packages.ts` y la documentación viva. El directorio
  `stroma/packages/core` conserva su nombre.
- **Motivo.** La organización `stroma` de npm ya existe y no es del proyecto; un nombre distinto por
  registro rompería la identidad del paquete. La separación arquitectónica no cambia:
  `@rorqual/stroma` no depende de Rorqual ni importa un host.
- **Registro.** Se retira el uso del scope `@stroma`; el paquete se publica bajo `@rorqual` en JSR y
  npm. D315 queda en `decisiones.md`.

**Validación.** `deno task check:version` en 0; `build:npm` con los diez artefactos;
`smoke:artifacts` en 0; `publish:dry-run` de los nueve JSR en 0; `deno task verify` en 0.

## 0.1.0 publicado y 0.1.1 para el CLI de Deno

- **Registros.** `0.1.0` está en JSR y npm para los doce paquetes. En npm, cada paquete nuevo tiene
  además un placeholder `0.0.0-stage` de staged publishing; `latest` apunta a `0.1.0` y no hay
  versiones pendientes de aprobar. El primer publish fue con token, así que no lleva atestación de
  procedencia.
- **Smoke como usuario.** Node y Bun instalan y arrancan desde el registro; `web-basic` en npm se
  descubre y `/health` y `/` responden. Deno falla en el CLI base sin addons: `import.meta.resolve`
  devuelve `Import "@rorqual/web-basic" not a dependency and not in import map` y `isMissingModule`
  no lo reconocía.
- **Corrección.** `isMissingModule` acepta ese mensaje; la prueba de `addons.test.ts` fija el caso.
  Se sube la familia a `0.1.1` porque `0.1.0` es inmutable y el defecto afecta a todos los comandos
  del CLI de Deno.
- **Documentación.** README y `docs/uso.md` pasan a instalación publicada con versión exacta. Nuevo
  `dev-docs/instalacion-limpia.md` con el procedimiento y el registro de la primera pasada. §11 pasa
  a “desde la primera publicación”.
- **Workflow.** El run de `v0.1.0` falló en `deno task verify` por un test de moneda sensible al
  locale (`EUR` vs `€`). El test compara ahora contra `formatCurrency`; `v0.1.1` se movió a `HEAD`
  con el fix.

**Validación.** `0.1.1`: `deno task verify` en 0; build y smoke local; Deno base `--version` y
`--list-modes`, web-basic descubierto, `/health` y `/` en 200 desde JSR; Node y Bun desde npm.

## Documentación de uso por runtime

- **Guías por runtime.** La instalación y la desinstalación salen de `docs/uso.md` a tres guías:
  [`docs/uso-deno.md`](../docs/uso-deno.md), [`docs/uso-node.md`](../docs/uso-node.md) y
  [`docs/uso-bun.md`](../docs/uso-bun.md). Cada una abre con la **instalación global** —el caso de
  una herramienta de sistema—, documenta la instalación en un proyecto como alternativa, los modos
  web y la desinstalación. `docs/uso.md` queda como guía común —modos, cliente web, home, perfiles y
  sesiones— y `docs/README.md` indexa las cuatro.
- **Instalación global.** `deno install -g`, `npm install -g` y `bun add -g` dejan `rorqual` en el
  `PATH` sin depender de un proyecto. Las guías dicen dónde queda el bin (`~/.deno/bin`,
  `npm prefix -g`, `$BUN_INSTALL/bin`) y cómo sumar ese directorio al `PATH`.
- **Guías sin notas de la limitación.** Las guías presentan la instalación global y los addons con
  el flujo previsto, sin las advertencias del estado actual. El estado real vive en
  [`instalacion-global.md`](instalacion-global.md): el binario sin `npx`/`bunx` en los tres runtimes
  y la limitación del descubrimiento de addons con instalación global (npm anida el cierre del CLI y
  el addon no lo ve; el lanzador de Deno no hereda el import map del proyecto).
- **Deno: permisos.** La guía explica por qué el CLI pide permisos (Deno niega por defecto), qué
  habilita cada categoría y las tres alternativas: la lista del despliegue, `--allow-all` y
  responder los prompts al iniciar. Los permisos se fijan al instalar porque el lanzador de
  `deno install -g` los incorpora; Deno no guarda aprobaciones entre ejecuciones.
- **Sin instrucciones de repositorio.** Las guías de `docs/` describen la instalación publicada y no
  el arranque desde el clon: `git clone`, `deno task rorqual` y los ejemplos desde el repositorio se
  quedan en [`guia-uso.md`](guia-uso.md), que sigue siendo la referencia operativa.
- **Desinstalación.** Las tres guías separan el comando global (`deno uninstall -g`,
  `npm uninstall -g`, `bun remove -g`), las dependencias del proyecto, el addon y los datos del
  home. El home (`RORQUAL_HOME` o `~/.rorqual`) guarda perfiles, sesiones, reglas, extensiones y
  credenciales; la guía avisa que borrarlo es definitivo y nombra las rutas de `--local` y
  `--sessions`.
- **Motivo.** La publicación de `0.1.1` ya estaba registrada, pero la sección de Node y Bun seguía
  describiendo el estado previo a los paquetes publicados, la de clientes web solo nombraba
  `web-basic`, no había instrucciones de desinstalación y la instalación global se presentaba como
  una nota al margen.

**Validación.** `npx rorqual --version` y `--list-modes` con `@rorqual/harness-node@0.1.1` desde
npm; el detalle de la limitación y de los comandos de instalación global, en
[`instalacion-global.md`](instalacion-global.md); `rorqual-bun --version` con
`@rorqual/harness-node@0.1.1` desde npm; `jsr:@rorqual/harness-deno@0.1.1/bin --version` responde
`deno 0.1.1` y `--list-modes` marca el addon ausente como `(no instalado: …)`. Instalación global en
prefijos aislados, con `web-basic --anonymous` sirviendo `/health` y `/` en los tres casos:
`npm install -g` de `harness-node` + `web-basic` + `harness` + `launcher` + `stroma`; `bun add -g`
de `harness-node` + `web-basic`; `deno install -g --config ./deno.json` con el import map que
declara `web-basic`. También quedó comprobado el fallo cerrado: un CLI global de npm sin el cierre
de dependencias encuentra el addon y falla al importarlo (`Cannot find package '@rorqual/harness'`).
`deno uninstall -g` borra el lanzador y su configuración; `npm uninstall -g` retira los paquetes y
`bun remove -g` acepta varios en una orden. La tarea de `deno.json` documentada arranca el bin desde
JSR y lista `web-basic` como disponible; `bun pm cache rm` limpia la caché de Bun.

## Plan 0.2.0–0.4.0 para clientes web, `@rorqual/webui`, XDG y cierres (D317–D319)

- **Reevaluación de addons globales.** Tras comprobar en
  [`instalacion-global.md`](instalacion-global.md) que el descubrimiento dinámico de D312 falla en
  instalaciones globales de Deno y npm —y que declarar `@rorqual/launcher` como dependencia normal
  del addon en npm reproduciría el fallo de identidad `instanceof LauncherError` medido con el
  bundle en [`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md)— se acuerda separar
  la salida inmediata (`0.2.0`) de la arquitectura objetivo de paquetes (`0.3.0`–`0.4.0`).
- **Decisiones para `0.2.0`.** Se registran D317 (clientes web como paquetes puros de assets
  incluidos en los arneses CLI; retirada de addons opcionales y unificación del modo web en
  `@rorqual/launcher`), D318 (extracción de `@rorqual/webui` para cerrar la duplicación de `/lib/*`)
  y D319 (raíces XDG Base Directory con `RORQUAL_HOME` como override, adopción de `~/.rorqual` con
  aviso y migración explícita).
- **Hoja de ruta `0.3.0`–`0.4.0`.**
  [`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md) se alinea con el estado real
  (C y A-lite ya implementados en
  [`mejoras/plan-extensiones-0.1.0.md`](mejoras/plan-extensiones-0.1.0.md)) y parte la arquitectura
  objetivo en dos entregas: `0.3.0` para el motor de paquetes de extensiones (E7+E4, E1+E2+E9,
  E3+E6) y `0.4.0` para migrar los clientes web a cierres (E5) una vez resuelta la UX de activación.
- **Documentación actualizada.** [`decisiones.md`](decisiones.md),
  [`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md),
  [`web-paquetes.md`](web-paquetes.md), [`instalacion-global.md`](instalacion-global.md) y
  [`README.md`](README.md). Sin cambios de código ni de `docs/` de usuario hasta implementar
  `0.2.0`.

## Corte 1 de 0.2.0 — clientes web incluidos en los arneses CLI (D317)

- **Lanzador.** El cableado HTTP común de `web-basic` y `web-a2ui` pasa a
  `launcher/src/modes/web.ts` (`createWebComposition`, `webBasicComposition`, `webA2uiComposition`)
  y se registra en `defaultModes()`. Se retiran `launcher/src/addons.ts`,
  `launcher/tests/addons.test.ts`, `modeHints` y `hints` de `renderModes`.
- **Paquetes web puros de assets.** `@rorqual/web-basic` y `@rorqual/web-a2ui` eliminan
  `src/mode.ts`, sus `peerDependencies` y sus `imports` de `@rorqual/harness`/`@rorqual/launcher`;
  exportan solo `assets`, `type WebAsset` y `version`.
- **Arneses CLI y mapa.** `hosts/deno` y `hosts/node` (incluidos `bin.ts` y `bin-bun.ts`) importan
  directamente `@rorqual/web-basic` y `@rorqual/web-a2ui`, componen la tabla en
  `createAssetHandler()` y eliminan el descubrimiento al arrancar. En `tools/packages.ts` y
  `tsconfig.npm.json`, los dos paquetes web pasan antes de los arneses y `hosts/node/package.json`
  los declara en `dependencies`; `@rorqual/harness` sigue libre de UI.
- **Pruebas y smokes.** Se retira `tools/platform-contract/web.ts`; el contrato de modos verifica
  `web-basic`, `web-a2ui` y `ports.assets` directamente en Deno, Node y Bun.
  `web/tests/modes.test.ts` cubre que los paquetes web no exportan `mode` y que los modos fallan
  cerrado sin `assets`; `tools/artifact-smoke.ts` verifica los paquetes web puros, el CLI con UI
  incluida y el SDK `@rorqual/harness` sin UI.

**Validación.** `deno task verify` en 0; `deno fmt --check` y `deno lint` sobre lo tocado en 0;
`deno task smoke:web` en 0 (36 comprobaciones); `deno task build:npm` (10 paquetes),
`deno task publish:dry-run` (9 paquetes JSR) y `deno task smoke:artifacts` en 0.

## Corte 2 de 0.2.0 — paquete compartido `@rorqual/webui` (D318)

- **Nuevo paquete `web/ui/` (`@rorqual/webui`).** Reúne los 12 archivos compartidos de `/lib/*`
  (`api.js`, `approval.js`, `execution-modes.js`, `markdown.js`, `model-catalog.js`,
  `provider-settings.css`, `settings-tabs.js`, `settings-window.css`, `run-state.js`, `sse.js`,
  `streaming.js`, `vendor/marked.esm.js` junto con `marked.LICENSE` y su `README.md`) y publica
  `assets`, `type WebAsset` y `version` sin dependencias de runtime.
- **Fin de la copia de `/lib/*`.** `web/basic` conserva solo sus 10 assets propios (`confirm.js`,
  `tool-result.js`, `transcript.js` y su shell) y `web/a2ui` sus 16 assets de `/a2ui/*`; ambos
  dependen de `@rorqual/webui`. `tools/generate-web-assets.ts` deja de copiar archivos entre ambos y
  genera los tres mapas (`web/ui`, `web/basic`, `web/a2ui`).
- **Arneses, mapa y runners.** `hosts/deno/src/assets.ts` y `hosts/node/src/assets.ts` componen
  `webui`, `web-basic` y `web-a2ui` en `mergeWebAssets`. `tools/packages.ts` sube a 13 paquetes y 21
  publicaciones (10 JSR, 11 npm); se actualizan `tsconfig.npm.json`, `deno.json`,
  `tools/node/{register,examples}.mjs`, `tools/bun/tsconfig.json`, `web/tests/*`,
  `examples/web-smoke.ts`, `tools/artifact-smoke.ts` y `rorqual/src/web-assets.ts`.

**Validación.** `deno task verify` en 0 (`check:version`: 13 paquetes, 10 JSR, 11 npm);
`deno fmt --check` y `deno lint` sobre lo tocado en 0; `deno task smoke:web` en 0 (36
comprobaciones); `deno task build:npm` (11 paquetes), `deno task publish:dry-run` (10 paquetes JSR)
y `deno task smoke:artifacts` en 0.

## Mejoras a `@rorqual/webui` — temas unificados y copia de bloques de código

- **Sistema de temas unificado.** `themes.css`, `theme.js` y `themes.js` pasan a `web/ui/lib/` y se
  elimina la copia idéntica `web/a2ui/themes.css`. `web/ui/lib/theme-settings.js` y los estilos en
  `web/ui/lib/settings-window.css` unifican la pestaña Tema en `web-basic` y `web-a2ui`, dando a
  `web-a2ui` persistencia en `localStorage`, detección de `prefers-color-scheme` y carga sin
  parpadeo en `<head>`.
- **Copia rápida en bloques de código.** Se añaden `web/ui/lib/code-copy.js` y
  `web/ui/lib/markdown.css`: mantienen `markdown.js` puro y enriquecen cada `<pre><code>` montado
  con cabecera de lenguaje y botón «Copiar» («Copiado» / «Error») en ambos clientes.
- **Subpaths programáticos diferidos.** En
  [`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md) queda anotado abrir subpaths
  tipados (`@rorqual/webui/api`, `./sse`, `./markdown`, etc.) entre `0.3.0` y `0.4.0`, cuando el
  motor de cierres tenga consumidores externos.

**Validación.** `deno task generate:web` (`web/ui`: 18, `web/basic`: 7, `web/a2ui`: 15);
`web/tests/webui.test.ts` cubre panel de temas y copia de código; `deno task verify`,
`deno fmt --check`, `deno lint`, `deno task smoke:web`, `deno task build:npm` y
`deno task publish:dry-run` en 0.

## Corte 3 de 0.2.0 — raíces XDG, `migrate-home` y guías de usuario (D319)

- **Raíces por función.** El home separa configuración (perfiles, credenciales, proveedores e
  instrucciones globales), datos (sesiones, extensiones, reglas y skills) y caché (catálogo de
  modelos) siguiendo XDG en POSIX y `%APPDATA%`/`%LOCALAPPDATA%` en Windows. `RORQUAL_HOME`
  prevalece como raíz única, y `--local` sigue moviendo solo sesiones, extensiones y reglas al
  workspace.
- **Adopción sin sorpresas y migración explícita.** Si ya existe `~/.rorqual` con datos y los
  directorios XDG están vacíos, los arneses de Deno, Node y Bun lo adoptan y avisan por diagnóstico
  sin mover archivos. La orden `rorqual migrate-home [--dry-run]` copia cada entrada conocida a su
  raíz XDG, falla cerrado antes de escribir si hay colisiones y deja `~/.rorqual` intacto.
- **Permisos y guías de usuario.** Se actualizan las tareas de Deno y las guías en `docs/`, el
  README raíz y los README de los arneses para reflejar la instalación global con clientes web
  incluidos y las rutas XDG, y se añade [`../docs/versiones.md`](../docs/versiones.md) con el paso
  de `0.1.x` a `0.2.0`.

**Validación.** Pruebas unitarias de resolución XDG/Windows y migración, pruebas del lanzador y e2e
reales de adopción y `migrate-home` en Deno, Node y Bun; `deno task verify`, `deno fmt --check`,
`deno lint`, `deno task smoke:web`, `deno task build:npm`, `deno task publish:dry-run` y
`deno task smoke:artifacts` en 0.

## Corrección del abort de procesos en Deno y Bun

- `denoCommandRunner` usa `Deno.Command.spawn()` y cancela los lectores de `stdout`/`stderr` al
  abortar para no quedarse esperando EOF de nietos que hereden los pipes (`P9.9` sigue abierta por
  falta de grupos de procesos en `Deno.Command`).
- `bunCommandRunner` y `bunMcpStdio` delegan en `@rorqual/platform-node` (`detached` +
  `process.kill(-pid)`), cerrando `P10.5`.
- El contrato de plataforma usa `sleep 30; true` para forzar bifurcación también en `bash`.

**Validación.** `deno task verify`, `deno fmt --check` y `deno lint` en 0.

## Corrección de `nodeMcpStdio.exited` en Bun/Node y diagnóstico público en CI

- `nodeMcpStdio` (compartido por `bunMcpStdio`) resuelve `exited` con `child.once("exit")` en vez de
  `child.once("close")`, evitando el timeout observado en `ubuntu-latest` (`dash` + `cat` en Bun) y
  cuando quedan bytes sin leer en `stdout` al matar el proceso.
- Pruebas de regresión en `tools/platform-contract/contract.ts` (salida pendiente en `stdout` antes
  de `kill()`) y `platforms/bun/tests/platform.test.ts` (nieto que cierra `stdout` después del
  padre).
- `.github/workflows/verify.yml` y `.github/workflows/release.yml` publican la cola del log fallido
  como anotación `::error::` (legible vía API pública sin `gh` ni token), y `release.yml` retira el
  input inexistente `package-manager-cache` de `actions/setup-node@v4`. Incidencia registrada en
  [`ci.md`](ci.md).

**Validación.** `deno task verify`, `deno fmt --check`, `deno lint`, `deno task build:npm` y
`deno task publish:dry-run` en 0.

## Nota de CI sobre Trusted Publishing en npm y endurecimiento pendiente

- Se registra en [`ci.md`](ci.md) el fallo `403 OIDC permission denied for this action` de `v0.2.1`
  al publicar `@rorqual/stroma` en npm sin `npm publish` directo habilitado en el Trusted Publisher.
- Queda documentada como mejora pendiente en [`ci.md`](ci.md) la protección de tags `v*`, la
  política solo-OIDC en npm y el uso de un _GitHub Environment_ con _Required reviewers_ en
  `.github/workflows/release.yml` para tener una sola aprobación humana para los 11 paquetes.

## Generalización de `@rorqual/webui` en capas y subpaths tipados (D320)

- **Frontera general y desacoplamiento.** Se separa `@rorqual/webui` de los acoplamientos a chat y
  A2UI: `api.js` retira `sendAction` y expone `request(path, init)` genérico (`web/a2ui/app.js` lo
  usa para `/a2ui/sessions/:id/actions`); `sse.js` suma _jitter_ en backoff y omite `?since=` al
  tener `Last-Event-ID`; `tabs.js` generaliza `settings-tabs.js` con `Home`/`End` y `destroy()`;
  `provider-panel.js` se extrae de `model-catalog.js` con `doc` inyectable, filtro de modelos,
  traducción segura de códigos `ApiError` y corrección de `draft.advanced`; `markdown.css` usa
  clases neutras (`.rq-prose`, `.md-code`) y `code-copy.js` agrega respaldo sin
  `navigator.clipboard`.
- **Sistema de diseño general y temas v2.** Se añaden `tokens.css` (fuente única del bloque `:root`
  retirado de `web/basic/styles.css` y `web/a2ui/styles.css`), `kit.css` (primitivas neutras
  `.rq-*`) y `theme-settings.css` (separado de `settings-window.css`). `theme.js` y
  `theme-settings.js` suman preferencia `system` reactiva (`matchMedia`) y swatches de color
  CSP-safe mediante `[data-tema][data-theme]` en `themes.css`.
- **Capa headless y subpaths programáticos.** Se añade `session-stream.js`
  (`createSessionController`) sin DOM y cuatro subpaths tipados (`./client`, `./themes`,
  `./markdown`, `./widgets`) en `web/ui/src/*.ts`, manifiestos, `tools/packages.ts`, runners de
  Node/Bun y `tools/artifact-smoke.ts`.
- **Documentación y pruebas.** Nueva nota [`mejoras/webui.md`](mejoras/webui.md), actualización de
  [`a2ui/kit.md`](a2ui/kit.md), [`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md)
  y `web/ui/README.md`. `web/tests/themes.test.ts` verifica paridad `themes.css` ↔ `themes.js`,
  contrastes del contrato v2 y `theme.js`; `web/tests/webui.test.ts` cubre `session-stream.js`,
  `tabs.js`, `provider-panel.js`, swatches/modo sistema y los 4 subpaths.

**Validación.** `deno task generate:web` (`web/ui`: 24, `web/basic`: 7, `web/a2ui`: 15);
`deno task verify`, `deno fmt --check` y `deno lint` sobre lo tocado, `deno task smoke:web` (36
comprobaciones), `deno task build:npm` (11 paquetes), `deno task publish:dry-run` (10 paquetes JSR
sin `--allow-slow-types`) y `deno task smoke:artifacts` (consumidor TS estricto con los 4 subpaths)
en 0.

## Sandbox de procesos en Windows 11 24H2+ con Microsoft MXC (D321)

- **Backend puro en `@rorqual/sandbox`.** `sandbox/src/inputs.ts` incorpora validación y
  normalización de rutas Win32 (rechazando raíces de volumen `C:\`, rutas UNC `\\server\share` y
  rutas WSL `\\wsl.localhost\…`). `sandbox/src/mxc.ts` implementa `quoteWin32Argv`,
  `buildMxcRequest` (contrato `1.0.0`, `processcontainer`, UI básica sin clipboard ni inyección,
  `allowDaclMutation: false`, red abierta según D235, `captureDenials` en modo `"block"`),
  `mxcHostProbeCommand`/`readMxcHostProbeVerdict`, `mxcProbeCommand`/`readMxcVerdict`, `mxcBackend`
  (`enforcement: "partial"`, firma `[rorqual-mxc: denied]`) y `executeMxcRunner`.
- **Probe en dos pasos y entorno Windows.** `sandbox/src/probe.ts` despacha `"win32"` / `"windows"`
  a `wxc-exec.exe --probe` (rechazando fallback DACL y `wxc-host-prep`) seguido de una corrida real
  en `read-only` vía `mxc-runner`. `rorqual/src/capabilities/shell.ts` aplica coincidencia
  case-insensitive en `envAllowlist` cuando `pathStyle === "win32"`.
- **Puentes `mxc-runner`, resolución automática desde `@microsoft/mxc-sdk` y hosts.**
  `hosts/deno/src/mxc-runner.ts` y `hosts/node/src/mxc-runner.ts` aportan el puerto de I/O sobre
  `Deno.*` y `node:*` (Node y Bun). `@rorqual/harness-node` declara `@microsoft/mxc-sdk` (`^1.2.0`)
  en `optionalDependencies` y `@rorqual/harness-deno` declara
  `npm:@microsoft/mxc-sdk@^1.2.0/package.json` en `imports`; `hosts/node/src/mxc-resolve.ts` y
  `hosts/deno/src/mxc-resolve.ts` resuelven automáticamente `bin/<arch>/wxc-exec.exe`
  (`RORQUAL_MXC_EXEC` → `@microsoft/mxc-sdk` → `PATH`) sin cargar `koffi` ni `node-pty`. Los hosts
  añaden `SHELL_ENV_WINDOWS` y `findstr`/`where` en Windows, `denoCommandRunner` usa
  `taskkill /T /F` en Windows al abortar, y `tools/node/examples.mjs` resuelve rutas con URLs
  estándar compatibles con Windows.
- **Smoke cross-platform.** `examples/containment-smoke.ts` añade la rama de Windows 11 24H2+ con
  MXC (escritura permitida en workspace, escritura bloqueada fuera con `[sandbox: mxc]` y
  `[rorqual-mxc: denied]`, `%TEMP%` privado, fallo sin firma con código normal, `read-only`
  bloqueado y timeout con corte del árbol).

**Validación.** `sandbox/tests/mxc.test.ts`, `sandbox/tests/probe.test.ts`,
`rorqual/tests/shell.test.ts` y pruebas de `mxc-runner` y resolución de `@microsoft/mxc-sdk` en
Deno, Node y Bun; `deno task verify`, `deno fmt --check`, `deno lint`, `deno task build:npm` y
`deno task publish:dry-run` en 0 en Linux. En Windows 11 24H2+ real, `deno task smoke:containment`
pasó las 16 comprobaciones (reporte `workspace-write`/`partial`/`mxc`, escritura permitida en
workspace, bloqueo fuera con `[sandbox: mxc]` y `[rorqual-mxc: denied]`, `%TEMP%` aislado en
AppContainer, fallo normal `exit 7` sin firma tras filtrar lecturas incidentales y aperturas de
directorio con barra final en `extractMxcFileDenials`, `read-only` bloqueado y `timeout` cortando el
árbol en 736 ms). Cierra P37.

## Portabilidad de tareas Deno en Windows, `.gitattributes` y deuda P62

- **`.gitattributes`.** Normaliza los archivos de texto a `eol=lf` (con `eol=crlf` para `*.bat` y
  `*.cmd`) para que `web/tests/assets.test.ts` y el resto de pruebas no fallen por checkouts CRLF en
  Windows.
- **Flags de Deno sin rutas POSIX ni comandos Linux hardcodeados.** `deno.json` (`rorqual`,
  `example:deno:*`), el shebang de `hosts/deno/bin.ts` y la documentación (`README.md`,
  `hosts/deno/README.md`, `docs/uso-deno.md`, `dev-docs/guia-uso.md`, `dev-docs/confianza.md`) pasan
  a `--allow-env --allow-net --allow-read --allow-write --allow-run` (sin `--allow-run` en
  `example:deno:ask`). Así el CLI funciona en Windows sin rutas `$HOME/...` ni binarios POSIX en los
  flags de Deno, manteniendo la misma postura que Node y Bun; quien quiera una barrera extra de Deno
  puede acotar los flags al instalar.
- **Deuda P62.** La allowlist hardcodeada `SHELL_COMMANDS` en `hosts/deno/src/root.ts` y
  `hosts/node/src/root.ts` (D93, D145) no se modifica aquí y queda registrada como **P62** (S3) en
  [`confianza.md`](confianza.md) para resolverse en una decisión dedicada.

**Validación.** `deno fmt --check`, `deno lint` y `deno task verify` en 0.

## Deriva documental: una sola guía de uso y estado real del sandbox

- **Guías de `dev-docs` retiradas.** Se eliminan `dev-docs/guia-uso.md`, `dev-docs/guia-node.md` y
  `dev-docs/guia-bun.md`: conservaban copias operativas desactualizadas de `docs/` (flags Deno con
  rutas fijas, addons retirados, modo `web` inexistente y anclas a secciones que ya no existían).
  Las guías vigentes son `docs/uso.md`, `docs/uso-deno.md`, `docs/uso-node.md` y `docs/uso-bun.md`;
  los enlaces de la documentación viva se redirigieron y las menciones históricas de `archive/`,
  `development-log.md`, `metodologia-historica.md` y `serve-plugin-first.md` no se reescriben.
- **Sandbox documentado como es.** `README.md`, `docs/capacidades.md`, `docs/plataformas.md` y
  `dev-docs/confianza.md` reflejan `bwrap` en Linux (grado `full`) y Microsoft MXC en Windows 11
  24H2+ (grado `partial`, D321); macOS, Windows 10 y Windows 11 anteriores a 24H2 fallan cerrados.
  Se retira la afirmación de que Windows queda fuera (P37 cerrado por D321) y se describe el home
  con las raíces XDG (D319) en `confianza.md` y `modelo-extensiones.md`.
- **Otras correcciones.** `README.md` muestra la salida real de `examples/agent.ts`
  («Transcripción:») y anota la dependencia opcional `@microsoft/mxc-sdk`; `docs/versiones.md`
  incorpora la migración de permisos portables de Deno de `0.2.2`; `docs/uso-deno.md` aclara cuándo
  Deno pregunta permisos; `dev-docs/instalacion-limpia.md` se actualiza a `0.2.2` sin addons y con
  permisos portables; `dev-docs/distribucion.md` se alinea con `tools/packages.ts` (13 paquetes y 21
  publicaciones, clientes web incluidos en los arneses, `webui` compartido y MXC opcional);
  `examples/README.md` deja de nombrar el modo `web` y los addons, actualiza permisos, home XDG,
  perfiles y flujo de enlace de lanzamiento. Se actualizan enlaces de diseño y notas vivas, y
  `dev-docs/README.md` y `metodologia.md` fijan que las guías de uso viven solo en `docs/`.
- **Formato.** `deno fmt` se aplicó solo a los archivos tocados; el resto del repositorio conserva
  archivos sin formatear previos (historia, notas y decisiones no tocadas).

**Validación.** `deno task verify` en 0; enlaces relativos de la documentación viva comprobados;
`deno fmt --check` sobre los archivos tocados salvo `development-log.md` (el log no se reformatea)
en 0. `deno lint` conserva los dos avisos previos de `rorqual/tests/install-plan.test.ts` y
`rorqual/tests/http-admission.test.ts`.

## Endurecimiento de A2UI JSON directo y re-montaje de superficies congeladas (D322)

- **Prompt del catálogo y ejemplos (`launcher/src/a2ui/prompt.ts`).** Se documentan las claves de
  los cuatro sobres (`createSurface`, `updateComponents`, `updateDataModel` aclarando `path`/`value`
  y no `dataModel`, y `deleteSurface`), la forma de `@checks` (`{ condition, message? }`), la de
  `Action` y las props internas de arreglos de objetos (`KeyValue.rows`, `Select.options`) derivadas
  del esquema de `catalog.json`. `EXAMPLE_MESSAGES` incluye `@checks` en el `TextField` y se añade
  `EXAMPLE_UPDATE_MESSAGES` (`updateDataModel` + `updateComponents` parcial), ambos validados contra
  el store real.
- **Errores de validación accionables (`web/a2ui/lib/a2ui/protocol.js`, `surface.js`).** Los
  rechazos de claves no permitidas, tipos o funciones no declaradas, `@checks` y props dinámicas
  incluyen las claves permitidas, opciones disponibles o tipos esperados (`string, @path o @call`)
  para acortar el loop de autocorrección del modelo.
- **Re-montaje de congeladas y replay cronológico (`web/a2ui/lib/surfaces.js`, `web/a2ui/app.js`).**
  Se extrae el gestor puro `createSurfaceLifecycle` y se registra `/a2ui/lib/surfaces.js` en
  `tools/generate-web-assets.ts`. Cuando el agente actualiza un `surfaceId` ya congelado por una
  acción, el bloque congelado queda arriba como historial y el cliente monta una nueva instancia
  viva en el turno actual; `deleteSurface` retira una viva y solo desvincula una congelada.
  `renderTranscript` reconstruye el store y congela cada `uiSnapshot` en orden cronológico.
- **A2UI Express.** Queda documentado como alternativa futura a evaluar en `dev-docs/a2ui/`,
  manteniendo JSON directo como único formato de inferencia por ahora (**D322**).

**Validación.** `deno task generate:web`, `deno fmt --check` y `deno lint` sobre los archivos
tocados, y `deno task verify` en 0 (Deno, Node y Bun), incluyendo `web/tests/surfaces.test.ts` y los
nuevos casos de `launcher/tests/a2ui.test.ts` y `web/tests/a2ui.test.ts`.

## Colapsado uniforme de bloques y reubicación de superficies actualizadas en `web-a2ui` (D323)

- **Resúmenes en una línea (`web/a2ui/lib/calls.js`).** `callSummary` pasa a describir `render_ui`
  mediante `renderUiSummary` (`crear`/`actualizar`/`actualizar datos`/`eliminar` + `surfaceId`), y
  se añade `actionSummary` para resumir recibos de acción en una sola línea truncada con `…`.
- **Reubicación de superficies vivas (`web/a2ui/lib/surfaces.js`).** `planBatch` emite `relocate`
  con `previousRef` cuando llega un nuevo `render_ui` sobre una superficie aún viva, y conserva
  `previousRef` al reabrir una congelada (`mount` con `reopened: true`).
- **Tarjetas colapsables en el shell (`web/a2ui/app.js`, `web/a2ui/styles.css`).** Las tarjetas
  `render_ui` incorporan `Expandir`/`Contraer`, nacen expandidas cuando muestran una superficie viva
  o recién actualizada y se contraen automáticamente a una línea al congelarse (`congelada`) o ser
  reubicadas más abajo (`actualizada`); rechazos, borrados y recibos de acción exitosos nacen
  colapsados en una sola línea (los fallos de envío de acción nacen expandidos). Los mensajes de
  texto de usuario y agente no se colapsan (**D323**).

**Validación.** `deno task generate:web`, `deno fmt --check`, `deno lint` y `deno task verify` en 0
(Deno, Node y Bun), con pruebas actualizadas en `web/tests/calls.test.ts`,
`web/tests/surfaces.test.ts` y `web/tests/assets.test.ts`.

## Propuestas de perfil `chat` y búsqueda web `web_search`

- **Perfil `chat` (`dev-docs/mejoras/perfil-chat.md`).** Propuesta no comprometida para una
  composición y perfil sembrado sin workspace, sin `fs`, sin `shell`, sin `AGENTS.md` de proyecto y
  sin scratch temporal en v1, con `environment` solo de fecha y lectura web acotada (`http_fetch` y
  `web_search` cuando exista); fija preguntas abiertas **CH1–CH5**.
- **Búsqueda web transversal (`dev-docs/mejoras/web-search.md`).** Propuesta no comprometida para
  dotar de `web_search` a los perfiles con capacidades (`dev`, `a2ui`, `creator` y futuro `chat`),
  comparando server tools de proveedor, servicio pluggable sobre `WebFetchPort` y MCP, con clase de
  aprobación propia `web.search` y preguntas abiertas **WS1–WS5**.
- **Índice (`dev-docs/README.md`).** Se enlazan ambas propuestas en la tabla de notas y propuestas.

## Metodología simplificada y registro único de deuda

- **Método.** [`metodologia.md`](metodologia.md) se alinea con la práctica: se retiran los frentes y
  cortes como unidades obligatorias (nunca se crearon), la deuda pasa a un registro único y la
  cadencia fija de cuatro semanas se sustituye por publicar cuando hay un conjunto verificado. Se
  simplifican las unidades, el ciclo del cambio, la revisión por riesgo, la verificación, la
  documentación, el release, los rituales, las métricas, las plantillas y los apéndices. Es un
  cambio de método: no consume `D` ni va al `CHANGELOG`.
- **Registro de deuda.** Nuevo [`deuda.md`](deuda.md) con las deudas abiertas citadas por los
  documentos vivos, cada una con severidad, dueño, release objetivo y condición de cierre, más las
  tablas de cerradas y retiradas. Se cierran P9.3, P10.5, P10.6, P13, P14, P16, P21, P29, P30, P37 y
  P61 y se retira P41; el resto de referencias vivas quedan registradas. La ficha de P62 sale de
  [`confianza.md`](confianza.md) y las notas de diseño conservan el contexto y enlazan al registro.
- **Documentación auxiliar.** [`AGENTS.md`](../AGENTS.md), [`README.md`](../README.md) y el índice
  de [`dev-docs/`](README.md) apuntan a `deuda.md` y dejan de pedir frentes o cortes; el índice
  retira las filas de `frentes/` y `cortes/`.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `deno fmt --check` en `AGENTS.md`,
`README.md`, `dev-docs/README.md`, `dev-docs/confianza.md`, `dev-docs/deuda.md` y
`dev-docs/metodologia.md`, `git diff --check` limpio y enlaces relativos comprobados. No hay cambio
de código, contrato ni formato persistente. El log se añade sin reformatear entradas anteriores.

## Propuesta de evaluación general del agente

- **Evaluación general (`dev-docs/mejoras/eval-agente.md`).** Propuesta no comprometida de
  evaluación de extremo a extremo (tarea × modelo/proveedor × perfil/composición × repetición) con
  workspace y home aislados, comprobaciones ocultas, presupuesto y métricas de éxito, coste,
  seguridad y fiabilidad de sesión; opt-in fuera de `verify`, con preguntas abiertas **EA1–EA6**. Se
  distingue de P49, que cubre la autoría de extensiones, y propone compartir runner si se adopta.
- **Índice (`dev-docs/README.md`).** Se enlaza junto a las propuestas de perfil `chat` y
  `web_search`.

## Techo de modo de ejecución por despliegue (D324)

- **Decisión aceptada.** [`decisiones.md`](decisiones.md) registra D324 con el contrato completo:
  `--max-execution-mode`, el techo derivado de `--execution-mode`, el error de uso por conflicto de
  flags, el recorte con aviso de los defaults de perfil, el `403 mode_exceeds_ceiling` de las
  peticiones explícitas previo al `501` del backend, el `GET /execution-modes` enriquecido y las
  sesiones bloqueadas sin tocar el `.jsonl`. No hay cambio de código en este registro.
- **Documentación pendiente.** Al implementar, `docs/uso.md` y `docs/capacidades.md` deben explicar
  la jerarquía `read-only < workspace-write < full` y la lógica de restricciones del techo;
  `dev-docs/confianza.md` debe reemplazar «El selector no es un tope» por la política nueva y
  `docs/versiones.md` debe anotar el cambio de comportamiento de `--execution-mode`.

## Posicionamiento SDK-first y camino dorado web-a2ui (D325)

- **Decisión aceptada.** [`decisiones.md`](decisiones.md) registra D325: SDK/harness-first,
  `web-a2ui` como camino dorado de uso y dogfooding, `web-basic` como alternativa minimalista, ACP
  como integración con editores, CLI como automatización y A2UI como diferenciador. El camino dorado
  funciona al mismo nivel en Deno, Node y Bun.
- **Puerta de aceptación.** Se registra el recorrido de seis pasos (arranque limpio, sesión con
  perfil/modo/modelo, tarea real con streaming/tools/aprobaciones/`render_ui`, control y
  persistencia, resultado visible y dogfooding real) y lo que queda fuera de la puerta. No hay
  cambio de código en este registro.
- **Documentación futura.** El README, la presentación del repositorio y `docs/uso.md` deberán
  reflejar la jerarquía y el recorrido cuando se actualicen.

## Propuesta de API pública y contratos del SDK

- **API pública (`dev-docs/mejoras/api-publica.md`).** Propuesta no comprometida para delimitar la
  API pública de `@rorqual/harness`, implementar la fachada `createAgent` en `./agent` (D314),
  dividir `contracts.ts` por dominio con reexportación temporal, documentar la API de embebido y
  añadir una prueba de contrato de exports. Quedan abiertas **API1–API4**.
- **Índice (`dev-docs/README.md`).** Se enlaza junto a las demás propuestas pendientes.

## Núcleo estable, superficies en evolución y versionado en bloque (D326)

- **Decisión aceptada.** [`decisiones.md`](decisiones.md) registra D326: el núcleo estable es la
  librería publicada y los formatos persistentes; A2UI y `@rorqual/webui` quedan en evolución; las
  superficies de aplicación conservan su política; y todos los paquetes mantienen versionado en
  bloque. No hay cambio de código en este registro.
- **Documentación futura.** `docs/versiones.md` deberá publicar la clasificación y la regla de
  versionado cuando se actualice; la propuesta de API pública se apoya en esta decisión.

## Techo de modo de ejecución por despliegue (D324)

- **Flag y resolución (`launcher/src/args.ts`, `launcher/src/contracts.ts`,
  `launcher/src/launch.ts`, `launcher/src/compose.ts`, `launcher/src/render.ts`).** Se añade
  `--max-execution-mode`; sin él el techo es el modo de ejecución resuelto. El conflicto entre
  `--execution-mode` y el techo es error de uso con salida 2; el default implícito o de perfil por
  encima del techo se recorta con aviso por diagnóstico, sin que el perfil pueda elevarlo. El techo
  se transporta a la selección y al store; `--show` lo publica.
- **Núcleo y HTTP (`rorqual/src/sessions.ts`, `rorqual/src/http-sessions.ts`,
  `rorqual/src/errors.ts`, `rorqual/src/http-wire.ts`, `rorqual/src/contracts.ts`).** El store
  rechaza un modo explícito por encima del techo con `mode_exceeds_ceiling` (403) antes de consultar
  el backend, expone `ceiling` y `available: false` para los modos fuera del techo en
  `GET /execution-modes`, y marca las sesiones existentes por encima con
  `blocked: { reason, mode, ceiling }` en `list` y `view`. `open`, `run`, `reload`, `fork` y `clone`
  fallan cerrados sin tocar el `.jsonl`; `delete` sigue funcionando.
- **Pruebas.** `rorqual/tests/execution-ceiling.test.ts` cubre el rechazo explícito, el endpoint,
  las sesiones bloqueadas y el `.jsonl` intacto; `launcher/tests/args.test.ts` y
  `launcher/tests/launch.test.ts` cubren la matriz de flags, perfil y avisos; el contrato de
  plataforma añade la comprobación con bearer y cookie para `serve` y `web-basic`, que corre en
  Deno, Node y Bun.
- **Documentación.** `docs/uso.md` y `docs/capacidades.md` explican jerarquía, techo y diferencia
  con el sandbox; `docs/versiones.md` anuncia el cambio de comportamiento de `--execution-mode`;
  `dev-docs/confianza.md` reemplaza la postura anterior; `CHANGELOG.md` registra el flag y el
  cambio; `decisiones.md` actualiza el contrato de D324.

**Validación.** `deno task generate:web`, `deno fmt` sobre los archivos tocados, `deno lint` en los
TypeScript del cambio y `deno task verify` en 0 (Deno, Node y Bun), con pruebas nuevas de unidad,
contrato HTTP y contrato de plataforma.

## Implementación de D326: superficies y versionado en bloque

- **Documentación de usuario (`docs/versiones.md`).** Publica la clasificación entre núcleo estable
  (librería publicada y formatos persistentes), superficies de aplicación (CLI, HTTP/SSE, ACP y
  clientes web) y en evolución (contrato/kit A2UI y subpaths de `@rorqual/webui`), más la regla de
  versionado en bloque y la permanencia de la serie `0.MINOR.PATCH`. El índice de `docs/` y el
  README describen la guía con las superficies incluidas.
- **Método (`dev-docs/metodologia.md`).** §8.1 incorpora la clasificación de D326 y §8.2 registra el
  versionado en bloque de la familia.
- **Decisión (`dev-docs/decisiones.md`).** D326 pasa a cerrada con la verificación documentada. No
  hay cambio de código, contrato ni formato persistente.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), que incluye `check:version`;
`deno fmt --check` sobre `docs/versiones.md`, `docs/README.md`, `README.md` y
`dev-docs/metodologia.md`, y `git diff --check` limpio. `CHANGELOG.md` no cambia porque no hay
cambio de sistema ni de código.

## README y guía de uso alineados con el posicionamiento SDK-first (D325)

- **Presentación (`README.md`).** Declara la librería `@rorqual/harness` como superficie principal y
  añade la tabla de formas de uso: SDK, `web-a2ui` como camino dorado, `web-basic` como alternativa
  minimalista, `acp` como integración con editores, CLI (`repl`, `ask`, `serve`) para automatización
  y `@rorqual/webui` con el kit A2UI como base para interfaces propias. El arranque desde el
  repositorio usa `web-a2ui`, y la tabla de modos del CLI mantiene el papel de cada uno.
- **Guía de uso (`docs/uso.md`).** Presenta `web-a2ui` como recorrido de referencia y de dogfooding
  y `web-basic` como alternativa minimalista; aclara que ambos clientes sirven la API y el cliente
  en el mismo origen, que funcionan en Deno, Node y Bun sin runtime preferente y que en Bun el bin
  es `rorqual-bun`.
- **Alcance.** Es un cambio de documentación; no toca código, contratos, formato de sesión ni
  paquetes. Sigue pendiente la puerta del camino dorado en los tres runtimes y el registro del
  dogfooding real.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `deno fmt --check` sobre `README.md` y
`docs/uso.md`, y `git diff --check` limpio. `CHANGELOG.md` no cambia porque no hay cambio de sistema
ni de código.

## Verificación automatizable de la puerta D325

- **Onboarding y sesión (`smoke:web-onboarding-cdp`).** Pasó en `web-basic` y `web-a2ui`: alta
  manual y detección de credencial, persistencia, recarga, los tres modos de ejecución en el alta y
  la sesión A2UI en modo automático, sin excepciones de JavaScript.
- **Cliente web (`smoke:web`).** 36 comprobaciones en 0, incluidas stream, reconexión, aprobación y
  borrado de sesión.
- **ACP (`smoke:acp`).** En 0; el turno real se omite por ausencia de credenciales de proveedor.
- **Bloqueo para la puerta (P62).** La allowlist fija de `shell` en `hosts/deno` y `hosts/node` no
  incluye `deno`, `node` ni `bun`, así que el paso de ejecución de pruebas desde la web no se puede
  cumplir con el CLI publicado sin resolver antes P62.
- **Versión publicada.** El CLI vigente es 0.2.2; `master` conserva cambios sin publicar de A2UI
  (D322, D323), D324 y D326.

**Validación.** `deno task smoke:web`, `deno task smoke:acp` y
`BROWSER=... deno task smoke:web-onboarding-cdp` en 0. No hay cambio de código ni de contrato.

## D325: puerta manual sin pruebas automatizadas

- **Decisión (`decisiones.md`).** La puerta del camino dorado deja de exigir la ejecución de pruebas
  desde la web y el resultado de pruebas en la web. La verificación se hace de forma manual en Deno,
  Node y Bun, con registro del dogfooding real y comprobación de `web-basic` y ACP; no se automatiza
  el recorrido de extremo a extremo porque el modelo no es determinista.
- **Alcance.** P62 sigue abierta y sin cambios en [`deuda.md`](deuda.md); deja de bloquear la puerta
  de D325. Los smokes ya ejecutados siguen como evidencia diagnóstica, pero no son requisito de la
  puerta. No hay cambio de código, contrato ni paquete.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `git diff --check` limpio y
`deno fmt --check` sobre `README.md` y `docs/uso.md`. `CHANGELOG.md` no cambia porque no toca
sistema ni código.

## Protocolo manual del camino dorado

- **Nuevo documento (`dev-docs/camino-dorado.md`).** Fija el recorrido manual de D325 en Deno, Node
  y Bun: instalación aislada del CLI publicado, home limpio por runtime, onboarding, modelo y modo
  desde la interfaz, aprobación en modo `ask`, tarea real con `render_ui`, cancelación, recarga,
  reinicio con historial y registro de la evidencia y de las fricciones. No incluye pruebas
  automatizadas ni ejecución de pruebas desde la web.
- **Índice y decisión.** El índice de `dev-docs` ([`README.md`](README.md)) enlaza el protocolo y
  D325 apunta a él desde su verificación.
- **Alcance.** Es documentación de desarrollo; no toca código, contratos, formato de sesión ni
  paquetes.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `deno fmt --check` sobre
`dev-docs/camino-dorado.md` y `dev-docs/README.md`, y `git diff --check` limpio.

## Guía del camino dorado simplificada

- **Instalación y arranque (`dev-docs/camino-dorado.md`).** Reemplaza la instalación aislada y las
  variables `GATE_BASE`, `RORQUAL_BIN` y `RORQUAL_HOME` por los comandos de las guías de uso:
  instalación global del CLI publicado por runtime, `cd` a la raíz de Rorqual y `rorqual web-a2ui`
  (o `rorqual-bun`). La limpieza se delega a un estado limpio antes de cada runtime.
- **Recorrido.** El perfil de aprobación se edita en la ruta XDG estándar del usuario y los pasos de
  cancelación y reinicio usan solo el workspace, sin variables de entorno artificiales.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `deno fmt --check` sobre
`dev-docs/camino-dorado.md`, `deno fmt --check` sobre `README.md` y `docs/uso.md`, y
`git diff --check` limpio.

## Guía del camino dorado sin referencias al registro interno

- **Protocolo ([`camino-dorado.md`](camino-dorado.md)).** Se retiran las indicaciones de registrar
  el recorrido en [`development-log.md`](development-log.md) y de pasar las fricciones a
  [`deuda.md`](deuda.md) o [`mejoras/`](mejoras/); el protocolo solo pide anotar las fricciones
  encontradas.
- **Alcance.** Es documentación de desarrollo; no toca código, contratos, formato de sesión ni
  paquetes.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `deno fmt --check` sobre
`dev-docs/camino-dorado.md` y `git diff --check` limpio.

## Verificación manual de D325 en Deno, Node y Bun

- **Recorrido.** Se completó manualmente la puerta de D325 con el CLI 0.2.2 en Deno, Node y Bun:
  arranque limpio y onboarding desde la web, modelo y modo elegidos en la interfaz, sesión A2UI con
  aprobaciones, streaming, tool calls y `render_ui`, cancelación, recarga y reapertura tras
  reiniciar sin perder el historial.
- **Tareas reales.** Se usó el recorrido para un juego del ahorcado con A2UI y para escribir un HTML
  sobre la historia de Siracusa, hacer fact-checking con fuentes en internet —el run se detuvo y se
  reanudó— y borrar el archivo.
- **Aviso.** Apareció el aviso `string too long` en una respuesta HTTP 400 del LLM; no afectó el
  recorrido.
- **Cierre.** D325 pasa a cerrada en [`decisiones.md`](decisiones.md); no hay cambio de código,
  contrato ni paquete.

**Validación.** `deno task verify` en 0 (Deno, Node y Bun), `deno fmt --check` sobre
`dev-docs/deuda.md` y `git diff --check` limpio.

## Búsqueda web (`web_search`) con contrato único en cascada — Paso 1 (D327)

- **Contrato y servicio (`@rorqual/harness`).** Se añaden `WebSearchService`, `webSearchProvider`,
  `webSearchTools` y `formatWebSearchModelResult` en `rorqual/src/capabilities/web-search.ts`, más
  `Llm.capabilities.webSearch` y `LlmRequest.webSearch` en `rorqual/src/contracts.ts` (preservados
  en `projectLlm`, `stampLlm` y `boundLlm` de `rorqual/src/models.ts`). `runLoop` en
  `rorqual/src/agent.ts` reinicia el cupo por turno (`resetTurn`) y, en nivel 2 (`mode: "provider"`
  sin backend local), solicita `authorizeProviderSearch` antes de adjuntar `LlmRequest.webSearch`.
- **Adaptadores de nivel 1 (`rorqual/src/capabilities/web-search-backends.ts`).** Se implementan
  `braveSearchBackend`, `tavilySearchBackend` y `searxngSearchBackend` sobre `WebFetchPort`, con
  lectura por stream acotada (`maxResponseBytes`), rechazo de redirects y errores saneados sin fugas
  de credenciales ni cuerpo crudo, junto con `resolveWebSearchBackend` y
  `WEB_SEARCH_CREDENTIAL_REFS` (`credentials.json` → env + `RORQUAL_WEB_SEARCH`).
- **Composiciones, hosts y vistas.** `rorqual/src/composition.ts` monta `webSearch` en
  `capabilities` (y por extensión `a2ui`, `delegating` y `creator`, dejando `minimal` sin tools),
  añade `web.search` a `kinds` con postura por defecto `"allow"` y admite overrides por perfil en
  `approval.policy` y `webSearch`. `hosts/deno/src/root.ts` y `hosts/node/src/root.ts` cablean
  `resolveWebSearchBackend` de forma asíncrona sin exponer `Credentials` al árbol de Stroma. Se
  añaden vista CLI en `rorqual/src/tool-view.ts` y categoría `"search"` en
  `rorqual/src/acp/content.ts`.
- **Deuda registrada.** **P63** en [`deuda.md`](deuda.md) sigue el paso 2: conectar el respaldo de
  nivel 2 en `openrouter-chat`, `google-interactions`, `openai-responses` y `anthropic-messages`.
- **Sonda adversarial.** Ejecutada contra el harness real y servidor loopback local (9
  comprobaciones, guion temporal eliminado al cerrar): redirect con credencial (0 hits al atacante),
  401 con secreto en cuerpo, ausencia de secretos en `approval.requested`, flood de 2 MiB cortado
  con `too_large` en 4 ms, descarte de `javascript:`/`file:`/`data:`/credenciales en URL,
  neutralización de etiquetas `</web_search_results>` inyectadas, bloqueo de llamada directa bajo
  `deny` y carrera de 5 llamadas concurrentes contra `maxSearchesPerTurn: 2`. La sonda descubrió la
  carrera del contador por turno antes del primer `await`, cerrada con reserva sincrónica y
  devolución si la autorización falla o se cancela.
- **Validación.** `rorqual/tests/web-search.test.ts` (12 pruebas sin red en Deno y Node),
  `deno task smoke:web-search` (5 comprobaciones HTTP reales), `deno fmt --check`, `deno lint` y
  `deno task verify` en 0 (Deno, Node y Bun).

## Respaldo nivel 2 de búsqueda web en `@rorqual/providers` — Paso 2 (D328)

- **Dialectos oficiales (`plugins/providers/`).** Se conectan `openrouter-chat`
  (`openrouter:web_search` con `parameters.max_results`/`allowed_domains`), `openai-responses` y
  `openai-auto` (`web_search` con `filters.allowed_domains`), `google-interactions`
  (`google_search`) y `anthropic-messages` (`web_search_20250305` con `max_uses`/`allowed_domains`).
  Cada dialecto expone `capabilities.webSearch: true` únicamente cuando `route.baseUrl` apunta a su
  origen oficial y el modelo admite tools/endpoint, dejando fuera `openai-compatible`, DeepSeek
  sobre plantilla `anthropic` y proxies no oficiales.
- **Pruebas y smoke.** Se añaden pruebas de cable, guarda de origen y tolerancia de respuesta/stream
  en los cuatro paquetes
  (`plugins/providers/{openai,openrouter,google,anthropic}/tests/llm-*.test.ts`) y soporte opt-in de
  nivel 2 en `examples/web-search-smoke.ts` (`deno task smoke:web-search`). **P63** en
  [`deuda.md`](deuda.md) se acota a la corrida en vivo con credenciales reales (incluido Anthropic,
  implementado a ciegas hasta reactivar cuenta).
- **Validación.** `deno fmt --check`, `deno lint`, `deno task smoke:web-search`,
  `deno task publish:dry-run` (10 paquetes JSR) y `deno task verify` en 0 (Deno, Node y Bun).

## Pestaña Buscador en Ajustes de `web-a2ui` y administración `/web-search` (D329)

- **Almacén y administración (`@rorqual/harness`).** Se añaden `webSearchAdmin`,
  `fileWebSearchConfigStore`, `validateWebSearchConfig` y `parseWebSearchConfig` en
  `rorqual/src/web-search-admin.ts`, la ruta `homeLayout().webSearch` en `rorqual/src/home.ts` y la
  entrada `"web-search.json": "config"` en `rorqual/src/home-migrate.ts`. `webSearchProvider`
  (`rorqual/src/capabilities/web-search.ts`) incorpora `resolve` para leer backend y respaldo de
  nivel 2 al abrir cada nueva sesión respetando el endurecimiento del perfil.
- **Rutas HTTP y hosts.** Se implementa `webSearchRoutesComponent` en
  `rorqual/src/http-web-search.ts` (`GET/PUT/DELETE /web-search`,
  `PUT/DELETE /web-search/backends/:id/credential`, `POST /web-search/backends/:id/test`), cableado
  en `launcher/src/modes/web.ts`, `launcher/src/contracts.ts`, `launcher/src/compose.ts`,
  `hosts/deno/src/root.ts` y `hosts/node/src/root.ts`.
- **UI de `web-a2ui` y kit.** Se añade la primitiva `.rq-switch` a `web/ui/lib/kit.css` (único
  cambio en `@rorqual/webui`), se enlaza `/lib/kit.css` en `web/a2ui/index.html` y se agrega la
  pestaña **Buscador** mediante `web/a2ui/lib/web-search-panel.js` y estilos de disposición en
  `web/a2ui/styles.css`, regenerando assets con `deno task generate:web`.
- **Sonda adversarial.** Ejecutada contra el carrier HTTP real con cookies `HttpOnly` y servidor
  upstream local (7 comprobaciones, guion temporal eliminado): 401 sin cookie, canje de cookie,
  assets y `.rq-switch` servidos, credencial guardada en `0600` y ausente en respuestas HTTP y
  `web-search.json`, precedencia `web-search.json` > `RORQUAL_WEB_SEARCH`, rechazo 400 de
  credenciales embebidas/`file://`/CRLF/`__proto__`, y `testBackend` con 200 OK, redirect 302→403
  cerrado y upstream 500 sin fuga de cuerpo.
- **Validación.** `rorqual/tests/web-search-admin.test.ts` (7),
  `rorqual/tests/http-web-search.test.ts` (3), `web/tests/web-search-ui.test.ts` (4),
  `web/tests/assets.test.ts`, `deno fmt --check`, `deno lint` y `deno task verify` en 0 (Deno, Node
  y Bun).

## Recorte de `@rorqual/webui` a primitivas mínimas (D330)

- **Recorte en `@rorqual/webui`.** Se retiran de `web/ui/lib/` los paneles y hojas de Ajustes
  (`provider-panel.js`, `provider-settings.css`, `theme-settings.js`, `theme-settings.css`,
  `settings-window.css` y `settings-tabs.js`), se elimina la re-exportación de `provider-panel.js`
  en `web/ui/lib/model-catalog.js`, se incorporan inline los helpers puros `themeSourceLabel` y
  `activeThemeSummary` en `web/ui/src/themes.ts` y se acota `web/ui/src/widgets.ts` a `createTabs`.
- **Propiedad en los clientes.** Los 5 archivos de paneles/estilos de Ajustes pasan a vivir en
  `web/a2ui/lib/` (servidos bajo `/a2ui/lib/*`, actualizados `web/a2ui/index.html` y
  `web/a2ui/app.js`) y en `web/basic/lib/` (servidos bajo `/lib/*`), eliminando el import relativo
  de `ApiError` en `provider-panel.js` para mantenerlo autónomo. `tools/generate-web-assets.ts`
  regenera `web/ui` (18), `web/basic` (12) y `web/a2ui` (22) sin solapamiento de rutas.
- **Documentación y pruebas.** Se actualiza `tools/artifact-smoke.ts`, `web/tests/webui.test.ts`,
  `web/tests/providers-ui.test.ts`, `web/ui/README.md`, `dev-docs/a2ui/kit.md`,
  `dev-docs/mejoras/webui.md`, `docs/versiones.md` y `CHANGELOG.md` con la nota rupturista.
- **Validación.** `deno task generate:web`, `deno fmt --check`, `deno lint` y `deno task verify` en
  0 (Deno, Node y Bun).

## Ajuste documental: targets por `MINOR` sin fijar número de versión

- Se sustituyen las referencias rígidas a `0.3.0` y `0.4.0` en la documentación viva
  (`dev-docs/deuda.md`, `dev-docs/mejoras/web-como-extensiones.md`, `dev-docs/README.md` y la
  plantilla §13.2 de `dev-docs/metodologia.md`) por indicaciones de que ameritan un `MINOR` (o
  `MINOR` futuro/posterior), sin acoplar la planificación a un número concreto. Las decisiones
  cerradas (`dev-docs/decisiones.md`) y `dev-docs/archive/` no se reescriben.

## Borrado de sesiones en la barra lateral de `web-a2ui`

- Se añade `web/a2ui/lib/confirm.js` (confirmación en dos pasos con vencimiento de 3 s), el botón
  `.session-delete` / `.session-delete--armed` en `web/a2ui/styles.css` y `requestDelete` /
  `deleteSession` / `forgetSessionLocalState` en `web/a2ui/app.js`, cerrando el stream SSE antes del
  `DELETE` cuando se borra la sesión activa y limpiando borrador, pestaña, cola y salidas expandidas
  locales.
- **Validación.** `deno task generate:web`, prueba de confirmación en `web/tests/client.test.ts`,
  `deno fmt --check`, `deno lint` y `deno task verify` en 0.

## Preparación de release `0.3.0`

- **Versionado en bloque.** Se sube la versión de la familia de `0.2.2` a `0.3.0` en los 13 paquetes
  (`tools/packages.ts`, manifiestos `deno.json`/`package.json`, `version.ts`, `mod.ts`, `README.md`
  y `deno.lock`), y se cierran las secciones de `0.3.0` en `CHANGELOG.md` y `docs/versiones.md`.
- **Verificación.** `deno task check:version`, `deno task smoke:web`, `deno task smoke:web-search`,
  `deno task build:npm` y `deno task release --dry-run` (que incluye `verify`, `publish:dry-run` de
  JSR, `npm pack` y `smoke:artifacts` en Deno, Node y Bun) en 0.

## Nota de exploración de Cloudflare Workers (separada de navegador)

- Se crea [`dev-docs/mejoras/workers.md`](mejoras/workers.md) como propuesta no comprometida para
  `P48` (y el lado R2 de `P47`), separando explícitamente Cloudflare Workers (`workerd`) del target
  navegador (`P64`).
- Se documenta como enfoque principal la arquitectura modular multi-worker con Control Plane, panel
  de control y UI, Durable Object por sesión y módulos enchufables por Service Binding; se registra
  como posibilidad alternativa/complementaria un Dynamic Worker aislado por sesión mediante
  `env.LOADER` y Durable Object Facets, junto con preguntas abiertas (`W1–W6`) y glosario de
  referencia.
- Se actualiza [`dev-docs/deuda.md`](deuda.md) (`P48` acotado a Cloudflare Workers, `P64` abierto
  para navegador y enlaces a `mejoras/workers.md`), [`dev-docs/README.md`](README.md) y
  [`dev-docs/stroma-portabilidad.md`](stroma-portabilidad.md).

## Propuesta documental: traducción al inglés (Niveles 1 y 2)

- Se añade la propuesta no comprometida `dev-docs/mejoras/traduccion-ingles.md` (preguntas abiertas
  TR1–TR5) y se enlaza desde `dev-docs/README.md`. Propone traducir en inglés directo la cara
  pública (Nivel 1) y las superficies de runtime/UX —CLI, prompt/catálogo A2UI y clientes web—
  (Nivel 2), posponiendo el Nivel 3 (JSDoc público) al cierre de `api-publica.md` y dejando fuera
  `dev-docs/` e i18n. Sin cambios de código ni `D`.

## Nuevo tema `Rorqual Radio City` (`radiocity`) para `web-a2ui` y `web-basic`

- **Paleta y contrato v2.** Se añade la sexta paleta del contrato de temas v2 (`D297`, `D318`,
  `D320`, `dev-docs/a2ui/kit.md`) en `web/ui/lib/themes.css`, `web/ui/lib/themes.js`
  (`RORQUAL_TEMAS.version` sube a `2.1.0`), `web/ui/lib/theme.js` (`FALLBACK_TEMAS`) y
  `web/ui/src/themes.ts` (`THEME_IDS`). Inspirada en la paleta pastel de `sebarocks/radio-cittsb`
  (`#fefdca`, `#d6f2f1`, `#d6f9b5`, `#a5dee5`, `#70a1d7`, `#f47c7c`) bajo el nombre **Rorqual Radio
  City** (`radiocity`). Se añade `attribution?: string` en `ThemeEntry` y `themeSourceLabel`
  (`web/ui/src/themes.ts`, `web/a2ui/lib/theme-settings.js` y `web/basic/lib/theme-settings.js`)
  para mostrar «Inspirado en Radio CITTSB - Sebarocks» en la tarjeta del selector.
- **Claro y oscuro.** En claro se conservan `#fefdca` (`canvas`), `#d6f2f1` (`surface`) y `#d6f9b5`
  (`surface-2` y `success-weak`), ajustando `ink` (`#1e3a56`), `border` (`#abc8cc`), `border-strong`
  (`#86a2be`), `accent`/`focus` (`#3d6c9f`) y `danger` (`#b54347`) para cumplir WCAG AA (≥ 4,5:1)
  con bordes suaves y menos saturados. En oscuro se mantiene la separación en tres bloques
  cromáticos —oro oscuro `#292610` (`canvas`), cian petróleo `#103238` (`surface`) y verde lima
  profundo `#1b3b17` (`surface-2`)— con bordes apagados (`#354a4f`/`#4a6370`), mientras que
  `#a5dee5` (`muted`), `#70a1d7` (`accent`/`focus`), `#f47c7c` (`danger`), `#fefdca` (`warning`) y
  `#d6f9b5` (`success`) entran con sus hex originales sin retoques.
- **Clientes y documentación.** Ambos clientes (`web-a2ui` y `web-basic`) consumen la paleta
  automáticamente desde `RORQUAL_TEMAS` sin marcado adicional; se actualizan
  `web/a2ui/lib/theme-settings.js`, `web/basic/lib/theme-settings.js`, `web/ui/README.md`,
  `dev-docs/a2ui/kit.md`, `dev-docs/a2ui/ui-generativa.md`, `dev-docs/mejoras/webui.md` y
  `CHANGELOG.md`. Sin cambios en `deuda.md` ni nueva `D`.
- **Validación.** `deno task generate:web`, pruebas de paridad/contraste, atribución y
  `renderThemePanel` para `web-a2ui` y `web-basic` en `web/tests/themes.test.ts` y
  `web/tests/webui.test.ts`, `deno fmt --check`, `deno lint` y `deno task verify` en 0.

## Higiene documental y política de `CHANGELOG.md`

- **Archivo de documentos cerrados o superados.** Se mueven a `dev-docs/archive/` (con banner
  histórico, sin reescribir su contenido) `serve-plugin-first.md`, `instalacion-global.md`,
  `mejoras/sandbox-windows-mxc.md` y `mejoras/red-extensiones.md`, actualizando todos los enlaces
  entrantes en documentos vivos (`dev-docs/README.md`, `modo-serve.md`, `nivel-3.md`,
  `niveles-plugin-first.md`, `decisiones.md`, `windows.md`, `a2ui/prototipo.md`,
  `mejoras/web-como-extensiones.md`, `mejoras/extensiones-en-escala.md`, `mejoras/perfil-chat.md` y
  `mejoras/web-search.md`).
- **Alineación de documentos vivos y de usuario.** Se actualizan `README.md` (mención de
  `web_search`, `--max-execution-mode` y separación Cloudflare Workers / navegador),
  `docs/proveedores.md` (comandos `rorqual` neutrales al runtime), `docs/plataformas.md` (separación
  Workers y navegador), `dev-docs/README.md` (se añaden `confianza.md`, `modelo-extensiones.md` y
  `a2ui/README.md` al índice), `dev-docs/decisiones.md` (`Ámbito: D1–D330`),
  `dev-docs/distribucion.md` (`0.3.0` y `D330`), `dev-docs/a2ui/README.md` (seis temas v2 y recorte
  `D330`), `dev-docs/nivel-3.md` (deuda real `P20` y `P28`) y `dev-docs/mejoras/web-search.md`
  (mención de `D329`).
- **Enlaces a `research/` no versionado.** Se sustituyen los enlaces markdown rotos hacia
  `research/...` en documentos vivos (`dev-docs/proveedores.md`, `dev-docs/mejoras/perfil-chat.md` y
  `dev-docs/mejoras/web-search.md`) por referencias en texto/código que conservan la procedencia sin
  romper en clones limpios.
- **Cambios de método sobre `CHANGELOG.md` y verificación documental.** `CHANGELOG.md` pasa a
  registrar solo cambios de versión (al preparar una release), retirando la sección `Sin publicar`
  por commit (el trabajo en curso vive en este log). Además se aclara que los cambios puramente
  documentales no requieren `deno task check` ni `deno task verify` (basta revisar enlaces y
  claridad). Anotado en `AGENTS.md`, `dev-docs/README.md` y `dev-docs/metodologia.md` (§2, §3.3,
  §3.4, §6.3, §13.3, Apéndices A y C). Sin nueva `D` ni cambios de código.
- **Validación.** Chequeo de enlaces e índice en documentos vivos (0 enlaces rotos, 0 archivos
  sin indexar).

## Higiene documental (2.ª pasada) y retiro de «camino dorado» en docs de usuario

- **Lenguaje de usuario sin jerga interna.** Se retiran todas las menciones a «camino dorado» y
  «dogfooding» de `README.md` (el concepto permanece solo en `dev-docs/`), y se alinean los
  ejemplos de arranque de `docs/uso-deno.md`, `docs/uso-node.md` y `docs/uso-bun.md` priorizando
  `web-a2ui` frente a `web-basic` en coherencia con `README.md` y `docs/uso.md`.
- **Archivo de notas ya implementadas.** Se mueven a `dev-docs/archive/` (con banner histórico, sin
  reescribir su contenido) `mejoras/plan-extensiones-0.1.0.md` (C1–C5 y A1–A4 implementados; deuda
  residual en `P58`, `P59` y `P60`) y `mejoras/web-search.md` (adoptada e implementada en
  `D327`–`D329`; seguimiento en `P63` y `WS5` diferida), actualizando el índice y enlaces entrantes
  en `dev-docs/README.md`, `dev-docs/deuda.md`, `dev-docs/decisiones.md`,
  `dev-docs/mejoras/extensiones-en-escala.md`, `dev-docs/mejoras/web-como-extensiones.md`,
  `dev-docs/mejoras/perfil-chat.md` (que además actualiza `web_search` como ya existente) y
  `dev-docs/mejoras/eval-agente.md`.
- **Alineación de `sdk.md` e `instalacion-limpia.md`.** En `dev-docs/mejoras/sdk.md` se marcan como
  resueltas `SDK-3` (`D326`) y `SDK-6` (`@rorqual/harness-node`), se retiran referencias obsoletas a
  addons web `D312`, se coordina con `api-publica.md` y se alinean las referencias de preguntas
  abiertas (`SDK-2`, `SDK-4`, `SDK-5`, `SDK-7`) en `dev-docs/README.md`, `dev-docs/distribucion.md`
  y `dev-docs/mejoras/api-publica.md`. En `dev-docs/instalacion-limpia.md` se actualiza la versión
  de referencia de `0.2.2` a `0.3.0`. Sin cambios de código, `D` ni `CHANGELOG.md`.
- **Validación.** Chequeo de enlaces e índice en documentos vivos (0 enlaces rotos, 0 archivos sin
  indexar) y búsqueda global de «camino dorado»/«dogfooding» fuera de `dev-docs/` (0 coincidencias).

## Corrección del cálculo y corte de compactación (D331)

Decisiones: D331.

- **Corte incremental y sin no-op (`rorqual/src/compaction.ts`).** `selectCompactionCut` acota ahora
  el camino desde `firstKeptEntryId` de la última compactación (en lugar de recorrer el historial
  completo desde la entrada 0), evita repetir cortes sobre el mismo punto y permite cortar en una
  frontera segura `assistant` cuando el presupuesto cae dentro de un turno único largo o un turno
  final desbordado con llamadas a tools, sin dejar nunca resultados `tool` huérfanos. En
  `rorqual/src/capabilities/compaction.ts`, `keepRecentTokens` efectivo se acota a la mitad del
  umbral cuando hay ventana declarada.
- **Presupuesto del sumarizador (`rorqual/src/compaction.ts`, `rorqual/src/capabilities/compaction.ts`,
  `rorqual/mod.ts`).** `serializeConversation` trunca argumentos `call.input`
  (`MAX_TOOL_CALL_INPUT_CHARS = 2000`) y mensajes `user`/`assistant` (`MAX_MESSAGE_CHARS = 16_000`);
  `renderSummaryRequest` añade `maxChars` opcional (conservando cabecera y cola) y
  `defaultSummarizer` calcula un presupuesto conservador según la ventana del modelo (o
  `DEFAULT_MAX_SUMMARY_CHARS = 200_000` si no se conoce).
- **Descarte de `usage` pre-compactación (`rorqual/src/sessions.ts`).** `contextOf` omite `usage` en
  los mensajes conservados anteriores a la última entrada `compaction` para que `measureContext`,
  `tokenMeter` y `SessionView.usage.contextTokens` reflejen el tamaño compactado real sin alterar
  los totales del historial (`messagesOf` / `usageTotals`).
- **Validación.** 7 pruebas de regresión nuevas en `rorqual/tests/compaction.test.ts` (verificadas
  primero en rojo), `deno fmt --check`, `deno lint` y `deno task verify` en 0 (Deno, Node y Bun).
  Sin cambios en `deuda.md` (`P12` sigue abierta).

## Reescritura clara de `dev-docs/mejoras/extensiones-en-escala.md`

- Se reescribe [`dev-docs/archive/extensiones-en-escala.md`](archive/extensiones-en-escala.md) en
  lenguaje conciso y llano, añadiendo un glosario (§7), actualizando el estado real de **C** y
  **A-lite** (ya cerrados en `archive/plan-extensiones-0.1.0.md`) y conservando la numeración de
  secciones (`§2`–`§6`) enlazada desde otras notas.
- Se registra la postura de trabajo en estudio (sin crear `D` ni tocar código ni `CHANGELOG.md`):
  en **A**, eliminar la zona gris del regex eligiendo entre contención real o confianza explícita
  con explicación en lenguaje natural (estilo DSH); en **B**, mantener un solo nivel por extensión y
  evaluar reemplazar `session` a mediano plazo con PTC, skills y tools temporales; en **D**,
  adoptar flujo basado en archivos sobre el puerto portable `ctx.fs` (`editar` → `build` → `try` →
  `aprobar` → `install` por `buildId`); y en **§6**, documentar a grandes rasgos las dos opciones
  de implementación de paquetes con lockfile detrás de `BuilderPort`.
- **Validación.** Chequeo de enlaces en `extensiones-en-escala.md` (0 enlaces rotos) y revisión de
  claridad.

## Separación de paquetes de extensiones y actualización documental (A, B, D y §6)

- Se extrae la propuesta de paquetes de
  [`extensiones-en-escala.md`](archive/extensiones-en-escala.md) §6 a su propio documento
  [`dev-docs/mejoras/paquetes-extensiones.md`](mejoras/paquetes-extensiones.md), con las reglas
  base, comparativa detallada entre **Opción A (bundle autocontenido + lockfile)** y **Opción B
  (dependencias separadas en el store con `link: "resolved"`)**, preguntas abiertas `PK1–PK5` y
  glosario.
- Se actualizan [`dev-docs/README.md`](README.md) (índice), [`dev-docs/deuda.md`](deuda.md) (`P19`
  enlazada a `mejoras/paquetes-extensiones.md`),
  [`dev-docs/archive/extensiones-en-escala.md`](archive/extensiones-en-escala.md) (direcciones
  acordadas para A, B y D y referencia a `paquetes-extensiones.md`),
  [`dev-docs/modelo-extensiones.md`](modelo-extensiones.md) (límite explícito de nivel único por
  extensión y rol futuro de `mount: "session"` frente a PTC/skills/tools temporales) y
  [`dev-docs/mejoras/prompt-autoria.md`](mejoras/prompt-autoria.md) (enlaces actualizados). Sin
  cambios de código, `D` ni `CHANGELOG.md`.
- **Validación.** Chequeo de enlaces e índice en documentos vivos (0 enlaces rotos, 0 archivos sin
  indexar).

## Extensiones en escala: ejes B, D y A-1 (D332, D333)

Decisiones: D332, D333. Deuda: `P59` retirada en [`dev-docs/deuda.md`](deuda.md).

- **Eje B (diagnóstico de nivel único).** `verifyScopes` en `rorqual/src/capabilities/closure.ts`
  identifica cuándo una clave faltante en `consumes` existe en otro ámbito de montaje (`session`,
  `profile` o `mode`), informando el ámbito donde vive y la regla de un solo nivel por extensión.
- **Eje D (`D332`, autoría por archivos y `try_extension`).**
  - Nuevo caché por sesión `AuthoringBuildCache` en
    `rorqual/src/capabilities/extension-build-cache.ts` (tope FIFO de 32 entradas, limpieza en
    `dispose`) montado por sesión en `creatorComposition` (`rorqual/src/composition.ts`).
  - `build_extension` (`rorqual/src/capabilities/extension-authoring.ts`) acepta `entryPath` y
    `filePaths` vía `ctx.fs` opcional además del modo `entry` inline, registra el manifiesto en el
    caché de la sesión y devuelve `buildId` (omitiendo el blob completo en modo archivo salvo
    `includeManifest: true`).
  - Nueva tool `try_extension` (`rorqual/src/capabilities/extension-try.ts`, montada en
    `creatorComposition`) que ejecuta un ensayo en un árbol Stroma desechable usando import `data:`
    ESM portable (sin permisos de disco ni APIs de host), con `approval` cerrado, `fs` en solo
    lectura, `ctx.artifact`, `ctx.log` acotado, timeout configurable y `dispose()` garantizado.
  - `install_extension` (`rorqual/src/capabilities/extension-tools.ts`) acepta `{ buildId, profile? }`
    y rechaza mezclar `buildId` con campos inline.
- **Eje A-1 (`D333`, aprobación sin regex y retiro de `P59`).**
  - `ExtensionManifest` incorpora `needs` opcional (validado en `extension-manifest.ts` hasta 400
    caracteres).
  - La tarjeta de aprobación y el despliegue dejan de ejecutar escaneo regex de capacidades
    (`analyzeSource`, `mergeCapabilityReports`, `summarizeCapabilities` y `capabilityReportFor`
    quedan `@deprecated` en `extension-build.ts` por `D326`), muestran `needs`, la nota explícita de
    ejecución in-process sin sandbox (`EXTENSION_SURFACE_NOTE`) y un `sourceDiff` acotado contra la
    versión instalada cuando se actualiza un `id` existente.
  - Presentación actualizada en `rorqual/src/presenter.ts`, `web/ui/lib/approval.js` (con
    `deno task generate:web` regenerado) y `launcher/src/modes/profile.ts`.
  - `maskNonCode` en `rorqual/src/capabilities/extension-source.ts` enmascara literales regex
    (`/(?:)/`) respetando divisiones reales para evitar falsos positivos en `checkSource`.
- **Documentación y archivo.** Actualizados [`dev-docs/decisiones.md`](decisiones.md) (`D332`–`D333`),
  [`dev-docs/deuda.md`](deuda.md) (`P59` retirada),
  [`docs/capacidades.md`](../docs/capacidades.md) y [`dev-docs/README.md`](README.md). Se archiva
  [`dev-docs/archive/extensiones-en-escala.md`](archive/extensiones-en-escala.md) con banner
  histórico al quedar cerrados los ejes A–D y separado §6 en `mejoras/paquetes-extensiones.md`,
  actualizando sus enlaces entrantes en documentos vivos. Sin cambios en `CHANGELOG.md`.
- **Validación.** Pruebas nuevas en `rorqual/tests/extension-try.test.ts` (4),
  `rorqual/tests/extension-deploy.test.ts` (+2) y `web/tests/approval.test.ts` (+1). Sonda
  adversarial de 7 comprobaciones sobre `creatorComposition`, `denoFileSystem` y
  `denoExtensionStore` reales (path traversal `../outside.js`, bloqueo de escritura/borrado/patch y
  `approval` en `try_extension`, aborto por timeout con `dispose`, aislamiento de `buildId` entre
  sesiones, rechazo de manipulación `{ buildId, entry }` tras aprobación, bordes regex/división en
  `checkSource` y truncamiento de `sourceDiff` en 120 líneas): 7/7 en verde. `deno task verify` con
  código de salida **0** (Deno, Node y Bun; `check`, `check:no-host` y `check:version` en 0).

## Arreglo del ensayo de release con versiones ya publicadas

- **`tools/release.ts`.** `dryRunJsr` y `dryRunNpm` consultan ahora `alreadyPublishedJsr` y
  `alreadyPublishedNpm`, y omiten los paquetes cuya versión ya está en el registro, igual que la
  publicación real. Corrige el fallo del workflow `verify` posterior a `0.3.0`, donde
  `npm publish --dry-run` respondía `You cannot publish over the previously published versions`.
- **Documentación.** [`ci.md`](ci.md) registra la incidencia, la causa y que el paso no forma parte
  de `deno task verify`; [`distribucion.md`](distribucion.md) (§7) describe la omisión idempotente;
  se abre `P65` por la diferencia entre `verify` y la secuencia completa del workflow.
- **Validación.** `deno task release --dry-run --skip-build` en 0 (21 paquetes omitidos por versión
  ya publicada), `deno fmt --check tools/release.ts`, `deno lint tools/release.ts` y
  `deno task verify` en 0 (Deno, Node y Bun).

## Paridad entre `verify` local y el workflow de CI (`P65`)

- **Tarea `verify:ci`.** `deno.json` añade `verify:ci`, que encadena `check:version`, `verify`,
  `build:npm` y `release --dry-run --skip-build`.
- **Workflow.** `.github/workflows/verify.yml` sustituye sus cuatro pasos por un único paso que
  invoca `deno task verify:ci`; conserva la captura de log y la anotación de fallo. `P65` pasa a
  cerrada en [`deuda.md`](deuda.md).
- **Validación.** `deno task verify:ci` en 0, `deno fmt --check` y `deno lint`; YAML del workflow
  parseado.

## Sincronización documental tras `D327`–`D333` y `P65`

- **[`modelo-extensiones.md`](modelo-extensiones.md).** Se actualizan el encabezado, §9, §13 y el
  Apéndice B para reflejar el flujo por archivos sobre `ctx.fs`, `buildId`, `try_extension` y el
  diagnóstico de nivel único (`D332`), así como el retiro del análisis regex de capacidades (`D160`)
  en favor de la tarjeta en lenguaje natural (`needs`), `sourceDiff` en actualizaciones y aviso
  explícito in-process (`D333`), dejando citadas las deudas vigentes `P19` y `P58`.
- **[`confianza.md`](confianza.md).** Se añaden en §2 la postura de `web_search` / `web.search`
  (`D327`–`D329`) y el retiro del escaneo regex en extensiones (`D333`), y se alinean §5 y §7 con
  Windows 11 24H2+ MXC (`D321`) y las deudas `P28`/`P39`.
- **[`mejoras/prompt-autoria.md`](mejoras/prompt-autoria.md).** Se alinea el diagnóstico y la
  propuesta (§0, §1, §3.7–§3.9, §4, §5.1 y §8) al flujo vigente de `D332`–`D333`, distinguiendo lo
  que el harness ya implementa de lo que el literal de `examples/authoring-open-smoke.ts` aún no
  cubre.
- **[`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md).** Se sincroniza la hoja de
  ruta (§0, §2–§3, §4.5–§4.6, §6–§9) con el cierre de `D319`, `D320`, `D330`, `D332` (núcleo de
  `E7`) y `D333` (camino A-1, redefiniendo `E4`), y con el desglose de paquetes `P19` en
  [`mejoras/paquetes-extensiones.md`](mejoras/paquetes-extensiones.md).
- **[`mejoras/contexto.md`](mejoras/contexto.md).** Se registra el cierre de `D331` en §0 y se
  actualizan las constantes y el enlace de `rorqual/src/compaction.ts` en §2, manteniendo abiertas
  las diez piezas del menú `P12`.
- **[`README.md`](../README.md).** Se añade `deno task verify:ci` (`P65`) en la sección de
  desarrollo. Sin nueva `D`, sin cambios de código ni en `CHANGELOG.md`.
- **Validación.** Chequeo de enlaces en los documentos actualizados y en esta entrada (0 enlaces
  rotos) y `git diff --check` limpio.
