# Decisiones

| Campo  | Valor                                                       |
| ------ | ----------------------------------------------------------- |
| Estado | **Vigente.** Texto completo de las decisiones del proyecto. |
| Ámbito | D1–D333.                                                    |
| Fuente | `development-log.md` y los documentos de cada frente.       |

Cada decisión se lee aquí, ordenada por etapa y por identificador. El log solo las menciona.

## Fase 1 — Context y efectos revertibles

**D1 · Estructura de paquetes.** `stroma/` agrupa los paquetes del runtime y `rorqual/` es el
harness; Deno 2.9 no admite workspaces anidados, así que la raíz lista los miembros con un glob.

**D2 · Acumulador único por fiber con sub-scope.** Una entrada por efecto en el acumulador de la
fiber, con inversos propios por scope, para cumplir a la vez el orden inverso entre hermanos y la
reversión del anidado antes que su contenedor.

**D3 · `ctx.effect` y el runner aceptan más formas que el paper.** Además de `void`, efectos y
promesas aceptan iterables y generadores: un superconjunto del `EffectSetup` que permite compartir
un único runner.

**D4 · Factory en lugar de constructor.** `Context.create()` permite construir contexto raíz y fiber
mutuamente referenciados y envolver el raíz en su proxy.

**D5 · Desviación: `fiber.dispose()` devolvía `Promise<TeardownResult>`.** Devolvía el resultado del
teardown para observar errores; cerrada por D33, que restaura `Promise<void>` y publica el resultado
por el evento de disposición.

**D6 · El epoch es un token reemplazable, expuesto como `_epoch()` / `_setEpoch()`.** Se expone con
prefijo porque en la fase no hay proveedores que lo muevan y las pruebas necesitan provocarlo; la
Fase 3 lo deriva de los proveedores resueltos.

**D7 · El drenaje no cierra el iterador.** Cerrar el generador dispararía los bloques `finally` de
etapas que el paper exige no ejecutar ni revertir.

## Fase 2 — Dependencias y componentes

**D8 · Acceso mediado con la semántica de Cordis (walk por la cadena de fibers).** El acceso recorre
la cadena y devuelve el primer valor aportado; una key de la cadena sin resolver da error de
inactividad y solo si nadie la aporta es no declarada. Consecuencia: `inject` decide activación y
fallo rápido, no visibilidad.

**D9 · Las fibras de infraestructura no están confinadas.** Sin componente no pueden declarar
`inject`, publican cualquier key y leen sin comprobación estricta, lo que hace utilizable el
contexto raíz; el confinamiento es una regla de los componentes.

**D10 · `ctx.set` y `ctx.provide` sí están confinados a `provide`.** La escritura exige que la key
la publique esta misma fiber; las fibras de infraestructura están exentas pero tampoco escriben keys
ajenas.

**D11 · `await()` no propaga el fallo de activación.** El fallo queda observable en `state` y
`errors`, porque un rechazo en un flujo desatendido se convierte en unhandled rejection y `PENDING`
es un estado legítimo.

**D12 · `fiber.unresolved` como diagnóstico.** Lista las keys requeridas sin resolver y es la forma
de observar por qué una fiber sigue inactiva, incluido el ciclo de dependencias requeridas.

**D13 · Criterio único de disponibilidad: el proveedor debe estar `ACTIVE`.** La disponibilidad se
decide con un solo criterio, y el proveedor notifica al alcanzar `ACTIVE` las keys que publicó
durante su activación.

**D14 · `#inertia` se publica antes de arrancar la transición.** La transición publica una puerta
antes de arrancar y solo la limpia si sigue siendo la suya, evitando una segunda transición y un
conflicto espurio. Reemplazada por D24.

**D15 · `dispose()` espera la transición en vuelo.** El teardown espera el asentamiento antes de
drenar, para no revertir un scope vacío ni declarar activa una fiber ya dispuesta.

**D16 · `await()` re-comprueba tras el settle.** El bucle vuelve a comprobar la transición,
corrección defensiva para cumplir el contrato de esperar el asentamiento de la fiber.

**D17 · El sink es el canal único de errores de teardown.** El drenaje devuelve `void` y el log de
errores es la única lectura, porque la lista devuelta era incompleta para los scopes anidados.

**D18 · El acceso mediado de una fiber de infraestructura distingue la key ausente.** La lectura
comprueba la existencia y lanza error de acceso no declarado si la key es desconocida; si existe,
devuelve el valor sin comprobar el lifecycle del proveedor.

**D19 · `Fiber.state` y `Fiber.uid` son de solo lectura.** Pasan a campos privados con getters, sin
cambiar el comportamiento: se sigue el paper antes que el código de referencia de Cordis.

## Fase 3 — Lifecycle reactivo

**D20 · El ejecutor son dos transiciones en ping-pong sobre el epoch.** Cada transición captura el
epoch al arrancar y al terminar converge o encadena la contraria; como el epoch se graba antes de
mirar la transición en vuelo, ningún cambio se pierde.

**D21 · `#unload` no es terminal.** Drena, vacía store y publicaciones y conserva `uid`, resolución
y sello; el sello terminal queda en el teardown, de modo que `restart()` reutiliza la descarga.

**D22 · El estado se publica en un único punto y se deriva en reposo.** El estado en reposo se
deriva de `uid`, fallo y epoch; la publicación añade el transitorio pedido y notifica a los
consumidores al cruzar el límite activo en ambos sentidos.

**D23 · Una activación fallida queda `PENDING`; `FAILED` se reserva a la descarga que no pudo
revertir.** (desviación) Una activación fallida revierte y reintenta cuando cambia la resolución;
`FAILED` queda para una descarga con inversos fallidos. Cordis marca `FAILED` la activación; se
sigue el paper.

**D24 · El callback del componente corre fuera del prefijo sincrónico.** El callback se invoca tras
un microtask, así que la transición en vuelo ya está publicada y la reentrada no arranca otra;
reemplaza el truco de D14 y conserva su invariante.

**D25 · Las publicaciones propias no entran en el epoch.** La resolución ignora las dependencias que
provee la propia fiber, que las ve por su store; sin eso publicar una key autoinyectada oscilaba.
Una self-dependencia requerida sigue siendo un ciclo diagnosticable.

**D26 · `restart()` y `update()` no añaden primitivas.** (desviación) Son «limpiar el fallo,
recalcular y esperar» y «asignar la config y delegar»; no validan la config ni pasan por un evento
vetable, capas que aún no existen.

**D27 · Las dependencias opcionales no componen el epoch.** Solo las keys de `inject` componen el
epoch; una key opcional se resuelve al activarse pero su aparición no dispara transición, lo que
cierra la oscilación de los ciclos con arista opcional.

**D28 · El proveedor se retira después de sus consumidores.** El inverso de `provide` retira la
entrada, notifica y espera el asentamiento de sus consumidores requeridos antes de borrar su store,
sin riesgo de bloqueo mutuo.

**D29 · Un cambio en vuelo sobrevive a una activación fallida.** Solo se fuerza la inactividad si el
epoch sigue siendo el que falló, así que un cambio llegado durante la activación se conserva y se
reintenta en vez de quedar `PENDING`.

**D30 · `Fiber.config` es de solo lectura.** La config pasa a campo privado con getter y `update()`
queda como única vía de cambio, evitando que store y efectos describan una composición distinta de
la declarada; el veto lo cierra D34.

**D31 · Bus de eventos único por árbol, fusionado en el `Context`.** (desviación) `on` es un efecto
que se retira con la fiber, `emit` es sincrónico y `bail` asíncrono y vetable; los nombres son
cadenas y el tipado por mapa de eventos queda pendiente.

**D32 · Catálogo `internal/*`.** Seis eventos publican inserción, estado, servicio, teardown, error
y actualización vetable, así que todo error de instalación o reversión es observable además de por
el log de errores.

**D33 · `dispose()` vuelve a `Promise<void>` (cierra D5).** El resultado del teardown se publica por
el evento de disposición después de drenar, así que el observador debe vivir en un contexto estable;
los eventos terminales conservan el `uid` para identificar la fiber.

**D34 · `update()` es vetable por `internal/update`; sin esquema formal.** Un observador que
devuelve `false` cancela el reemplazo y deja config y resolución intactas; es el punto de validación
del MVP y el esquema formal queda para la Fase 8.

**D35 · La descarga en cascada es un efecto de `use()`.** La retirada del hijo se registra como
efecto del padre, así que retirar el padre retira a sus hijos y un reload los recrea; revierte antes
que los efectos propios del padre.

## Fase 4 — Loader declarativo

**D36 · El loader es un paquete de Stroma con un contexto derivado propio.** (desviación) No conoce
keys de dominio y posee un contexto derivado cuya vida cuelga del padre; `ComponentEntry` omite
`isolate` e `intercept` (Fase 8) y conserva los campos desconocidos al normalizar.

**D37 · La identidad de reconciliación es `id` y el cambio mínimo gana.** Un único cambio por
entrada: `disabled` gana sobre `url` y `config`, y `url` sobre `config`; una entrada sin cambios no
reinicia su fiber.

**D38 · Reconciliación transaccional por entrada, con importación previa.** Importar antes de tocar
el runtime evita destruir la fiber anterior por un fallo de importación; retirar antes de crear
libera las keys. Una entrada inconsistente se revierte a su estado anterior.

**D39 · El asentamiento del lote es un bucle, no un `await` único.** Se repiten pasadas hasta que
ninguna fiber cambie de estado ni quede transitoria, porque una activación notifica a sus
consumidores después de su propia espera; un límite de pasadas acota una divergencia en error.

**D40 · La consistencia se mide por estado y errores nuevos.** Es inconsistente una fiber `FAILED` o
`PENDING` con errores nuevos; una `PENDING` sin errores solo espera una dependencia. Un veto de
actualización se detecta comparando la config con la pedida.

**D41 · El importador recibe la `url` tal como está escrita.** La resolución contra la base la hace
el importador por defecto, así un importador propio ve la misma URL y el loader se prueba sin tocar
el sistema de ficheros.

**D42 · Formato de configuración versionado; persistencia durable diferida.** (abierta) La
configuración versionada con parseo y serialización cumple el formato del paper, pero la escritura
atómica a disco queda diferida: el MVP mantiene la configuración en memoria.

**D43 · `deepEqual` estructural para comparar configuraciones.** Primitivos por identidad, arrays
elemento a elemento y objetos planos por clave, con el resto por referencia; permite detectar
cambios de config y vetos sin reemplazar el módulo.

**D44 · Contrato de retirada: administrativa por defecto, auto-retirada permitida fuera de la propia
activación.** (abierta) La retirada es administrativa y un componente puede retirarse a sí mismo,
pero no esperarlo dentro de su propia activación; la reacción del loader queda diferida.

## Fase 5 — Agent harness mínimo

**D45 · Contrato del LLM inyectable y neutral al proveedor.** Se define el contrato de completion y
tool calls sin adoptar SDK ni protocolo propietario, así que el backend queda como provider
intercambiable y el loop se prueba de forma determinista.

**D46 · La sesión en memoria es el provider inicial.** Conserva el transcript durante la vida del
provider; la persistencia durable y las políticas de truncado quedan fuera del alcance mínimo.

**D47 · El agente es un servicio publicado por un consumidor.** `agentComponent` espera a `llm`,
`tools` y `session` y publica `agent`; cada `run` es explícito, recibe cancelación cooperativa y
tiene límite de turnos.

**D48 · El provider LLM real usa el protocolo OpenAI-compatible sin SDK.** Usa `fetch` nativo contra
`/chat/completions` con `apiKey`, `model` y `baseUrl` opcional, con `fetch` inyectable, así que el
harness no queda acoplado a OpenAI.

**D49 · Las respuestas del LLM pueden no tener contenido textual.** El contenido es opcional y
nullable porque una respuesta que solo pide tools puede no traer texto; el loop conserva el
transcript con contenido vacío.

**D50 · La sesión en memoria acepta un límite de historial.** Acepta `initialMessages` y
`maxMessages` y descarta los mensajes más antiguos; la persistencia durable y el truncado por tokens
quedan fuera de la fase.

**D51 · `calculate` es la tool de referencia de la Fase 5.** Evalúa solo números, operadores básicos
y paréntesis con un parser restringido, sin `eval` ni recursos externos, y permite probar tool
calling real sin las políticas de la Fase 6.

**D52 · La interactividad sigue el modelo plugin-first.** CLI, HTTP/SSE y Web no implementan
variantes del agent loop; los componentes de sesiones, ejecuciones y eventos publican las
operaciones y cada transporte las consume por `inject`.

**D53 · La interactividad se entrega en tres subfases.** La 5.1 entrega componentes interactivos
locales, la 5.2 los plugins HTTP y SSE y la 5.3 un cliente Web externo; WebSocket completo, replay,
fork y migraciones quedan para la Fase 8.

**D54 · SSE precede a WebSocket.** SSE cubre la observación servidor-cliente con un transporte
simple; WebSocket solo entra cuando approval bidireccional, streaming o control interactivo
demuestren que SSE no basta.

**D55 · El bootstrap es la única capa no componible.** El arranque crea el Context raíz, carga la
configuración e instala la composición inicial; todo lo que tenga lifecycle, dependencias o recursos
externos es provider o componente sujeto al teardown de Stroma.

## Fase 5.1 — Plugins interactivos locales

**D56 · Cada sesión interactiva usa un árbol Stroma raíz propio — desviación abierta.** `derive()`
admite un provider por key, así que cada sesión usa `Context.create()` y el store es dueño de esos
árboles; la vuelta es `isolate` en P8.4.

**D57 · La composición de una sesión es configuración, no código del store — aprobada.** El store
recibe un `Component` y monta cada sesión con `id` y `createdAt`, dejando de decidir qué es una
sesión, sin factory ni key nueva.

**D58 · La autoridad del borrado vive en el dueño de las sesiones — cerrada.** Una máquina
`idle | running | removing` con leases hace el borrado transaccional mediante `rename`, `dispose` y
`unlink`, sin ventana TOCTOU y con limpieza de tumbas huérfanas.

**D59 · Un `.jsonl` ilegible se aparta en cuarentena y nunca impide arrancar — cerrada.** El archivo
se mueve a `.corrupt` de forma best-effort, se publica `session.corrupt` y la última línea sin salto
se descarta como escritura truncada.

**D60 · Un único canal de eventos para el transcript — cerrada.** `run.message` es el único canal
canónico: `tool.call` y `tool.result` se eliminan y el ciclo de una tool se deriva de los roles;
`publish` queda sincrónico.

**D61 · La composición de una sesión es configuración y las sesiones se abren bajo demanda —
cerrada.** Las sesiones se abren con `open(id)` y caché, así que arrancar con N sesiones no
construye N árboles; el store publica el transcript y deja de decidir qué es una sesión.

## Fase 5.2 — API interactiva HTTP/SSE

**D62 · El bus gana un stream acotado para transportes y `publish` sigue sincrónico — cerrada.**
`stream({ sessionId, since })` reproduce el backlog con secuencia y encola sin esperar a nadie; un
cliente lento pierde eventos antiguos en vez de frenar el agent loop.

**D63 · El estado de sesión se lee sin montarla y se observa con lease — cerrada.** `history(id)`
devuelve el transcript del disco o el vivo sin montar el árbol, y `acquireRead` impide borrar
mientras un stream observa; los leases de lectura y ejecución son independientes.

**D64 · El transporte HTTP es un registro de rutas y no conoce el LLM — cerrada.** `httpComponent`
inyecta el store, los leases, el run manager y los eventos, nunca `llm`: la ausencia de esa
dependencia es la garantía estructural de que la API key no sale por una respuesta.

**D65 · Autenticación obligatoria, límites y errores con código — cerrada.** Exige `Bearer` salvo
`/health`, escucha en `127.0.0.1` por defecto, corta el cuerpo con 413, limita por credencial con
429 y devuelve errores con el código de dominio.

**D66 · SSE consume el stream y toma el lease de lectura — cerrada.** El endpoint escribe `id`,
`event` y `data`, manda `ready` y heartbeat, empieza en vivo sin `since` o reproduce el backlog, y
libera el lease al cerrar, vencer o abortar.

**D67 · Approval se reserva en el transporte y se implementa en la Fase 6 — cerrada.** El contrato
reserva `POST /sessions/:id/approvals/:approvalId`, que responde 501; el servicio y la política de
approval siguen siendo de la Fase 6 y el cliente futuro no cambia.

**D68 · El límite cubre la credencial inválida y el cuerpo tiene plazo — cerrada.** El límite corre
antes de autenticar y cobra los intentos fallidos a una cubeta compartida; el cuerpo tiene plazo de
30 s y responde 408 al vencer.

**D69 · La sesión publica su marca de secuencia — cerrada.** Cada sesión mantiene su última
secuencia, el detalle la devuelve como `lastSeq` y el stream la lee antes de abrirse, así que ningún
evento cae en el hueco.

**D70 · El error del proveedor se sanea en la frontera — cerrada.** El provider ya no adjunta el
cuerpo crudo del upstream al error que viaja por SSE: propaga el status y entrega el cuerpo por un
hook que se queda en el proceso.

**D71 · Los errores de dominio siempre llevan código — cerrada.** Apertura y creación lanzan
`HarnessError` con `invalid_input` o `conflict`, un parámetro mal codificado se mapea y el 500 queda
solo para lo interno.

**D72 · El stream SSE tiene presupuesto de bytes y tope de streams — cerrada.** La respuesta se mide
en bytes con 1 MiB por defecto y el frame que no cabe cierra con `stream_overflow` liberando el
lease; el tope de 8 streams por credencial corta la multiplicación de conexiones.

**D73 · El `ready` informa la marca de la sesión — cerrada.** El frame lleva la marca de la sesión y
el `since` pedido; el valor autoritativo para reanudar sigue siendo el `id` del último frame
recibido o el `lastSeq` del detalle.

**D74 · Mismo origen por defecto y allowlist explícita — cerrada.** Sin `allowedOrigins` no se
emiten cabeceras CORS; con allowlist, el origen que coincide las recibe y el preflight responde por
las rutas registradas y sus métodos.

## Fase 5.3 — Cliente Web mínimo

**D75 · Cliente externo cross-origin; el harness no sirve assets — cerrada.** El cliente vive en su
origen y usa la allowlist de D74; servir el shell habría exigido rutas públicas en el transporte,
así que el paquete queda intacto.

**D76 · SSE por `fetch` y credencial en `sessionStorage` — cerrada.** `EventSource` no acepta
cabeceras, así que el cliente implementa el parser y la reconexión; el token no viaja en la URL ni
en cookies y la reanudación usa `Last-Event-ID`.

**D77 · Assets nativos sin build, servidos por el servidor de desarrollo — cerrada.** Los archivos
planos se importan como texto, sin paso de generación, sin dependencia nueva y sin `--allow-read`;
el mapa de rutas es fijo y no hay resolución de disco. La entrega de assets es hoy por arnés
(M15.3).

**D78 · `lastSeq` como punto de unión y sin polling — cerrada.** El stream se abre con el `lastSeq`
del detalle, que garantiza no perder eventos, y la lista solo se refresca por estado, sin gastar el
límite por credencial.

**D79 · Approval reservado, no implementado — cerrada.** La ruta responde 501 y el cliente la trata
como `not_implemented`; no se inventa el contrato de eventos de approval y los eventos desconocidos
se ignoran sin romper la vista.

**D80 · El preflight CORS permite `last-event-id` — cerrada.** La cabecera no es safelisted, así que
el preflight la anuncia junto a `authorization` y `content-type` para que la reanudación sobreviva
en un navegador real.

**D81 · El cliente corta el stream antes de borrar y reintenta el conflicto — cerrada.** El stream
retiene un lease de lectura, así que el cliente cierra primero y reintenta solo el `conflict`, con
espera inyectable; si el borrado falla, reabre el stream.

**D82 · El estado del run se siembra desde el detalle de la sesión — cerrada.** Un `status` en
ejecución siembra `running` al seleccionar, así que la cancelación está disponible sin esperar al
siguiente evento y el terminal cierra el estado aunque no se conozca el `runId`.

**D83 · La confirmación de borrado vive en el modelo, no en el botón — cerrada.** El estado de
confirmación se guarda con vencimiento e `isArmed` porque la vista reemplaza los nodos en cada
refresco; con reloj inyectable se prueba sin DOM.

**D84 · La insignia de conexión sigue el ciclo de vida del stream — cerrada.** Cada stream lleva una
generación que el cierre invalida, el estado terminal se conserva y el cierre del servidor marca
reconexión, sin estados pisados entre caminos.

**D85 · Plazos del cliente, token normalizado y reconexión probada — cerrada.** El token se recorta
y se limpia ante un 401, las peticiones JSON tienen plazo de 30 s y el smoke corta y reabre un
stream sin perder mensajes ni terminal; `checkJs` queda en P8.12.

## Fase 6.0 — Infraestructura: modos de evento y registro de tools

**D86 · Los modos de evento son hooks del bus, no eventos del stream.** Viven fuera de `subscribe` y
del stream, sin marcar eventos internos ni ampliar `HarnessEvent`; un ámbito por sesión aísla el
registro de observadores (precisión de la implementación).

**D87 · `tools` es un registro por efecto.** `register` devuelve la retirada idempotente, que el
teardown revierte; duplicar un nombre es error de composición y la sesión copia las definiciones,
autorización incluida (precisión de la implementación).

## Fase 6.1 — `fs` de solo lectura

**D88 · `fs` se monta por composición, no por sesión.** Roots, `maxBytes`, `maxEntries` y caché son
de la composición y los comparten todas sus sesiones, no de cada sesión como decía la entrega
(precisión de la revisión).

**D89 · La resolución canónica contra los roots es la frontera de `fs`.** Las rutas relativas se
buscan en orden de roots y las absolutas deben caer dentro de uno; el listado se construye sobre el
directorio canónico, los roots se memorizan solo si resuelven y las reglas de ruta de Windows solo
aplican en Windows (precisiones de la implementación y la revisión).

## Fase 6.2 — `approval`

**D90 · El servicio de approval es por sesión y la política por composición.** `scope` solo admite
`once` y `defaultOutcome` solo `denied` o `cancelled`; `authorize` aplica la política y `request`
queda como consulta sin política (precisión de la implementación).

**D91 · La autorización se inserta en el waterfall del registro de tools.** No vive en el agent
loop, el payload lleva la declaración de la tool y no una clasificación por nombre, y el seam sigue
siendo su única vía (precisión de la implementación).

**D92 · La ruta HTTP de approval se cablea a la sesión.** Valida el cuerpo antes de resolver y
responde 404 cuando no hay nada que resolver, porque una decisión es de un solo uso.

## Fase 6.3 — `shell`

**D93 · La autorización de `shell` vive en el servicio.** La allowlist se comprueba antes de
autorizar por comparación exacta, `approval` es dependencia opcional que deniega en su ausencia y el
`cwd` por defecto es el primer root declarado (precisión de la revisión).

## Fase 6.4 — `web`

**D94 · El bloqueo de red privada se comprueba por nombre y por dirección resuelta.** Denegar sin
direcciones es parte de la garantía, la autorización cubre la cadena de redirects y
`allowPrivateNetworks` solo se concede al montar (precisión de la revisión). El bloqueo se retira
después en D116.

## Fase 6.5 — intercepción, metadata y reversibilidad

**D95 · La intercepción es política de capacidad en Rorqual.** Vive en los seams de tools y en la
política de approval, no se implementa `ctx.intercept` de Stroma y la vuelta queda como deuda P9.1.

**D96 · El hook de auditoría es serial y no veta.** Bloquear sigue siendo de approval y de
`post_execute`, nadie reetiqueta la clase de un efecto y `update` distingue política de identidad
(precisión de la revisión).

## Fase 1 — Stroma sin Deno

**D97 · Base explícita con fallback `import.meta.url` (abierta).** El default del loader pasa del
`cwd` del proceso al directorio del módulo; `base` sigue opcional y pasarla es el patrón
documentado. Un chequeo de CI más estricto que el plan busca también `process.`, `node:` y `Bun.`,
así que ningún host vuelve a entrar por comentario o alias.

## Fase 2 — Rorqual con plataforma

**D98 · El harness no importa ninguna plataforma; los puertos son obligatorios (abierta).** Se
descarta la ventana de deprecación; el bundle `Platform` queda aplazado hasta que repetir los
puertos en cada entrypoint sea el coste real.

**D99 · `pathStyle` vive en el puerto de rutas (abierta).** Las reglas de separador, ruta absoluta,
contención y normalización se eligen por `pathStyle`, y una sola fuente de verdad evita mezclar un
`fs` POSIX con un `cwd` win32. Un valor desconocido lanza.

## Fase 3 — Node y Bun

**D100 · El adaptador de Node vive en `src/platform/node.ts` y traduce en el puerto (abierta).** Se
publica como subpath que el harness no importa y convierte `code` en `name`; una capacidad que
leyera códigos del sistema dejaría de ser portable.

**D101 · La suite se corre con el grafo de Deno, no con un import map paralelo (abierta).** El grafo
real usa el mismo código que Deno ejecuta, que es lo que hace válida la comparación; instalar JSR
por npm o reimplementar `@std/assert` se descartan.

**D102 · La plataforma de Bun reutiliza `node:*` donde Bun lo implementa (abierta).** Solo sustituye
proceso, servidor, entrada y entorno; copiar `node:fs` duplicaría la frontera de fs y sesiones para
no ganar nada.

## Plataformas como paquetes propios

**D103 · Cada plataforma es un paquete del workspace, no un subpath del harness (abierta).**
Revierte esa parte de D100: un subpath obligaría a que el paquete del harness contenga código de
host y arrastre los tres runtimes. El coste es un `deno.json` por plataforma.

## Ejemplos y tests por plataforma

**D104 · Los ejemplos se repiten por runtime, no se abstraen (abierta).** La repetición documenta lo
que cambia entre hosts y deja cada paquete autocontenido; una abstracción compartida escondería
justo esa diferencia.

**D105 · Un contrato, tres runners nativos (abierta).** Copiarlo tres veces dejaría tres sitios
donde una corrección no llega a los otros; lo específico de cada host va en su propia prueba.

## Portabilidad — postura agnóstica (fin del Deno-first)

**D106 · Deno es runtime de desarrollo y de referencia, no runtime del núcleo (cerrada).** Ningún
contrato, provider ni entrypoint depende de él; Deno conserva su paquete de plataforma y sigue
siendo target de primera clase. Lo que se abandona es la idea de que el proyecto **sea** Deno.

**D107 · El chequeo se llama no-host y cubre los entrypoints (cerrada).** Mira entrypoints y `src/`,
porque `mod.ts` es la superficie publicada; `check:no-deno` queda como alias para no romper comandos
ni documentación histórica.

## Portabilidad — sintaxis erasable (Node 24 y 26)

**D108 · Sintaxis erasable en el núcleo y los tests (cerrada).** Node 26 eliminó la flag, así que se
elimina la sintaxis en vez de subir el mínimo: Node 24 LTS sigue de referencia y Node 26.12 es
target verificado. Publicar transpilado se descarta.

## Fase 7 — Autoextensión de sesión (retirada)

**D109 · `mod.js` — cerrada.** El artefacto se escribe en JavaScript ESM, que corre sin flags ni
transpilador en los tres runtimes y no exige validar sintaxis erasable; `mod.ts` habría exigido un
validador.

**D110 · Por sesión con índice append-only — cerrada.** Cada sesión tenía su store, su índice y su
loader, y la restauración al reabrir salía del índice; global y efímera se descartaron.

**D111 · Aprobación obligatoria — cerrada.** `extension.install` siempre, política `ask` por defecto
y fallo cerrado sin `approval`; la aprobación no era un sandbox.

**D112 · Validación de portabilidad — cerrada.** Rechazaba imports de runtime y globals de host y se
documentó como lint, no como barrera; la barrera real era la aprobación.

**D113 · Versión por contenido — cerrada.** SHA-256 corto de 16 hex en un path versionado y nunca
`?v=`, porque Bun reutiliza el módulo si solo cambia el query string.

**D114 · Workers fuera — cerrada.** El puerto quedaba preparado, pero no se implementó host de
Workers.

## Distribución — JSR y npm

**D115 · Publicación dual, siempre en pareja — decidida, implementación pendiente.** Cinco paquetes
y siete publicaciones en la misma versión y desde el mismo tag: `@stroma/core` y `@rorqual/harness`
en ambos registros, `platform-deno` en JSR, `platform-node` y `platform-bun` en npm.

## Retiro — bloqueo de red privada de `web`

**D116 · Se retira el bloqueo de red privada de `web` (6.4) y su puerto `WebResolver`.** El control
que carga el peso es la allowlist, y la ventana TOCTOU dejaba medio abierto el único escenario donde
el bloqueo añadía valor.

## Modelo de extensiones — decisiones de arranque

**D117 · El almacenamiento vive en el home del harness; el workspace es autoridad, no
almacenamiento.** Perfiles, sesiones y artefactos viven bajo `~/.rorqual` o `RORQUAL_HOME`; el
workspace aporta `roots`, `cwd` y `hosts`, y `.rorqual/` pasa a excepción declarada.

**D118 · I7 se aplica en la instalación y en la restauración; se retira la activación diferida.** Un
`inject` que el ámbito de montaje no publica rechaza el registro también al reabrir, y la extensión
abre en `failed`; `PENDING` deja de ser estado aceptable.

**D119 · Las sesiones son planas bajo el home, el workspace va en la cabecera y «sin agrupar» es un
estado.** No hay clave ni directorio por workspace: agrupar es una proyección y el modo local existe
como opción explícita que nunca mueve el perfil.

## M5 — Portabilidad con capacidades opcionales

**D120 · Una plataforma declara qué capacidades ofrece y el contrato comprueba que lo declarado es
lo implementado.** La lista cerrada obliga a las tres plataformas y una plataforma no puede declarar
`true` sin entregar el puerto ni `false` con el puerto presente.

## M4a — Auditoría durable de aprobaciones

**D121 · Cada aprobación resuelta deja un registro `approval` en el `.jsonl`, con la huella del
input y el desenlace, escrito antes de que la operación continúe.** El input se guarda como huella,
nunca completo, y `decidedBy` no atribuye a la persona una decisión que no tomó.

## M4b — Reglas persistentes de aprobación

**D122 · Una aprobación puede recordarse como regla del workspace, atada a la operación exacta y con
la política de código por encima.** La política de código manda, `deny` gana entre reglas y un
almacén ilegible no autoriza nada: se vuelve a preguntar.

## M3 — Frontera de confianza y modos de ejecución

**D123 · El modo de ejecución es una opción de la sesión, el store lo valida y publica el reporte, y
sin backend que lo aplique el modo no existe.** La disponibilidad de backends es de la composición,
el modo efectivo es de la sesión y el reporte es una garantía del árbol.

## M2 v3 — Workspace y modo en la cabecera

**D124 · La cabecera v3 registra el workspace y el modo ya validado; reabrir revalida el modo y
falla cerrado.** Una sesión `read-only` reabierta sin backend falla con `not_implemented` en vez de
montarse como `full`, y el workspace es opcional porque el replay no lo tiene.

## M1 — Streaming de la respuesta

**D125 · Los deltas son transporte: `Llm.stream()` es opcional, se publica `run.delta` como evento
de proceso y el transcript no cambia.** Un `Llm` que solo responde entero sigue siendo válido, así
que el streaming no se vuelve requisito de portabilidad.

## M6 — Vista de sesión para los transportes

**D126 · La vista de sesión es una proyección del store y la agrupación por workspace vive en
ella.** El transporte consume la vista entera y `service(key)` queda como escape interno de
capacidades, no como camino del transporte.

## M8a — Servicio de prompt

**D127 · El prompt es un servicio con registro de secciones y contextos, persistido en el `.jsonl`
como mensajes `system` con parches por nombre; el proveedor los colapsa al construir la petición.**
El primer commit declara todas las secciones, los siguientes solo lo que cambia y `null` retira;
reemplazar el prompt es montar otro componente con la misma key.

## M8b — Contabilidad de tokens

**D128 · El uso del proveedor se guarda junto al mensaje del asistente y se expone por un medidor de
tokens; la estimación de respaldo es 4 chars/token y la ventana la declara el proveedor u opción.**
El `usage` del proveedor es el dato autoritativo, sin tokenizer ni catálogo de modelos.

## M9 — Compactación de contexto

**D129 · La compactación es un contrato (`CompactionService`) con un backend por defecto; el store
persiste una entrada `compaction` con `summary` y `firstKeptEntryId` y deriva el contexto desde
ella.** Se elige una entrada de corte estilo pi, no las tres capas de DSH ni la historia de
reemplazo de Codex.

## M10 — Escritura y edición de archivos

**D130 · La guarda de versión es el hash SHA-256 del contenido leído, no la fecha de modificación;
la capacidad guarda la versión observada por ruta y canoniza el destino antes de escribir.** La
guarda la aporta el servicio, no el modelo, así que una extensión que llame a `ctx.fs` tampoco se la
salta.

## Revisión — directriz plugin-first

**D131 · La directriz plugin-first es norma del proyecto: el núcleo posee el contrato, el formato
durable, el punto de enforcement y las invariantes; la política, los backends, las tools, la
presentación y la composición son plugins.** El enforcement sigue en la capacidad y sin política
montada la operación falla cerrada, a diferencia del default incondicional de DSH.

## Revisión — M10b: contrato portable de `fs`

**D132 · El contrato de `fs` es un mundo de ejecución: `FsTarget`/`FsVersion` opacos, `FsBackend`
como puerto y el filesystem local como backend.** El backend local usa SHA-256 porque Deno solo
expone milisegundos; el token es opaco, así que puede cambiar sin tocar la política ni las tools.

## Cierre de M12 — decisiones D133–D136

**D133 · MCP entra como capacidad portable: protocolo propio en el núcleo, transporte como puerto y
tools por sesión.** El cliente se pasa en código, no se publica como servicio, y no hay SDK ni
dependencias nuevas.

**D134 · Q13: la autorización de una tool MCP es por llamada; `readOnlyTools` es una lista explícita
del operador y las anotaciones del servidor no son autoridad.** En `read-only` el resto no existe
para el modelo, y las reglas de M4b fijan una llamada exacta.

**D135 · Identidad y exposición de tools MCP: `mcp__<serverName>__<rawName>` normalizado,
`serverName` de configuración y exposición diferida con `ToolSet.expose`.** La exposición es estado
de la sesión y no se persiste, así que un fork no la hereda.

**D136 · El resultado MCP se proyecta a texto acotado y `isError` es error de tool.** El transcript
no guarda binarios y la aprobación durable es la traza: no hay registro `operation` propio.

## Cierre de M15 — decisiones D137–D140

**D137 · El arranque es un dato y no un archivo: selección versionada, registro de modos en código y
driver por host.** Un modo deja de ser el archivo que se ejecuta y la vida del proceso la decide un
`Driver` que aporta el host.

**D138 · El árbol raíz vive en el lanzador y las decisiones de despliegue viajan en `RootOptions`.**
Lo que no puede ser genérico se construye en código por el arnés, nunca se lee de la selección ni de
un archivo.

**D139 · Los arneses son paquetes propios y los bins no componen.** El contrato de modos hereda la
portabilidad de los ejemplos y corre con `deno test`, `node:test` y `bun:test`.

**D140 · Los secretos no entran en la selección y el token de `serve` no es una excepción.** `parse`
separa los flags secretos, `--show` imprime `<redactado>` y `httpComponent` sigue fallando cerrado
sin credencial.

## Cierre de M13 — decisiones D141–D146

**D141 · El home del harness es un dato del entrypoint; el workspace sigue siendo autoridad.**
Sesiones, extensiones, reglas y perfiles viven en `<home>`, y `.rorqual/` en el workspace es la
excepción declarada de D119.

**D142 · El perfil es un archivo de selección en el home, con esquema cerrado y digest canónico
(Q15).** La declaración nunca contiene rutas, módulos, allowlists ni secretos, y el digest es la
canonicalización de D121.

**D143 · La selección es v2 y lleva su procedencia; la gramática no conoce perfiles.** El lanzador
extrae `--profile` antes de interpretar la línea y la precedencia es CLI > perfil > default.

**D144 · Las composiciones de sesión se registran en código; el perfil elige y fija, no define.**
Una composición o una capacidad que el registro no declara es un error que la nombra.

**D145 · La composición rica monta aprobación, `fs` escribible y extensiones; `shell` y `web` solo
con allowlist del entrypoint.** El modo de la sesión y la aprobación por llamada siguen siendo las
puertas de la escritura.

**D146 · La política de aprobación del perfil es una tabla por clase, y la política decide
primero.** Una clase omitida decide `ask` y un `deny` del perfil no lo revierte una regla
persistente.

## Modo `ask` — D147

**D147 · El asistente de terminal es un modo one-shot, no un agente con tools.** No declara flags ni
recibe la pregunta en `argv`; la garantía de «sin `calculate`» es la lista de tools vacía, no un
filtro del registro.

## M14.1 — El índice declara ámbito e intent

**D148 · El registro declara ámbito e intent; la identidad sigue llamándose `version`.** `version`
es el nombre vigente de la identidad y no se renombra a `hash`: el modelo llama `hash` al campo y el
código llama `version` al mismo hash desde D113, que es el valor de `id@hash` de la aprobación.
Renombrarlo tocaría tres stores y su contrato sin cambiar comportamiento.

## Decisiones retiradas por M16.1

**D149 · La generación se registra en la cabecera v4 y la calcula el host.** Sustituida: la cabecera
v4 se retiró con el resto del régimen.

**D151 · La sesión graba su perfil y las generaciones que carga; el formato sube a v5.** Retirada:
la v5 se rechaza (D162) y `profile` queda como metadata informativa (D158).

**D152 · La reproducción monta el snapshot verificado y, si falta, abre degradada (Q5).** Retirada
con el snapshot.

**D153 · Los descriptores no entran en el hash de generación (Q12).** Sin generación no hay hash del
que excluirlos; el descriptor sigue siendo metadata inerte (I13).

**D154 · La recarga es explícita, de árbol completo y sin vuelta atrás (Q4, Q6, Q7).** La recarga
sigue existiendo, pero contra el índice vigente y sin registro `generation`.

`extensionGeneration`, `GenerationSnapshot`, `verifyGeneration`, `archiveDeclaration`,
`archiveGenerationEntries` y `readGenerationEntries` se borraron en M16.1, junto con
`declarations/<hash>.json` y `declarations/<hash>.entries.json`.

## M14.6 — Aprobación de perfil e instalación fuera de sesión

**D150 · La aprobación de perfil cubre la instalación y la ejecución; cada operación se autoriza por
su costura (Q9).** La aprobación autoriza el artefacto y su ejecución, **no** las operaciones que
declara su `intent`: cada llamada de `fs.write`, `shell` o `web.mutate` pasa por su costura con la
política de la sesión y las reglas, y la tabla `approval.policy` del perfil (D146) decide por clase.
Se descarta que la aprobación cubra el `intent`: declara servicios, no operaciones, y concedería de
golpe más de lo necesario.

## M14.14 — Cierre: el kit de autoría no es objetivo

**D155 · El kit de conformidad y el cargador de desarrollo no son objetivos (M14.14).** Eran dos
piezas admisibles, no obligatorias. La conformidad se comprueba montando el artefacto en una sesión
real o con las pruebas del harness. Si algún día se publica un contrato para terceros, se reabre
como fase propia con el modelo de DSH como referencia.

## M16.1 — Retirada de la autoextensión de sesión

**D156 · La extensión es despliegue de perfil.** El perfil es la unidad de carga; la sesión solo
instancia. La autoextensión de sesión se retira.

**D157 · El agente despliega con aprobación humana.** Tarjeta por `(perfil, id@hash)`, alcance
«todas las sesiones del perfil», cada hash se aprueba y otro perfil exige confirmación extra. Las
tools llegan en M16.2 (hecho: D164–D167); M16.1 solo retira las de sesión.

**D158 · Sin generación.** El perfil vigente es la verdad; `profile` queda como metadata
informativa; la auditoría es el evento del log, el índice del perfil y `approvals.jsonl`.

**D159 · Builder de autoría determinista.** `BuilderPort` del harness, implementado por la
plataforma; el runtime no lo monta; misma entrada y versión producen el mismo hash (M16.3).

**D160 · `CapabilityReport` con tres estados.** `verified`/`declared`/`unverified`; no es
exhaustivo; `fetch` directo permitido y `ctx.web` recomendado en la guía (M16.3).

**D161 · Creator como composición.** No es un modo del lanzador; el perfil lo elige (M16.4).

**D162 · Formato de sesión v6 sin compatibilidad.** Se borran los lectores v4/v5; el producto
empieza en 1.0.0.

**D163 · Nivel 3 como dirección no comprometida.** El manifiesto y la aprobación se preparan para el
grafo, pero no se implementa la pluginización total.

**Deuda P19 (nueva).** Resolución de paquetes en runtime (`format: "package"` está reservado y se
rechaza), multi-archivo, despliegue en browser/workers, HMR de perfil, UI de extensiones,
recolección de módulos que ninguna sesión referencia y nivel 3 de pluginización.

**Validación.** `deno task verify` en 0: **798** pruebas en Deno y en Node, contratos **27/28/27** y
modos **17/17/17**. `deno task smoke:deployment` recorre instalar en el perfil → montar → usar →
reabrir → retirar → recargar. `deno fmt`, `deno lint`, `deno task check` y `deno task check:no-host`
limpios.

## M16.2 — Contrato de despliegue (hecho)

**D164 · El rastro del despliegue va al log de la sesión.** Registro `extension.deploy` anidado,
hook `extension.deployed` en modo `serial`, sin subir la versión del formato (precedente de
`operation`, `approval` y `compaction`). Es auditoría: el transcript no cambia y el replay ve los
mismos mensajes.

**D165 · La confirmación de otro perfil es una segunda tarjeta.** La del artefacto la resuelve el
seam; si el destino no es el perfil de la sesión, la tool pide otra sin huella de input, de modo que
una regla de workspace no la absorbe. Escribir el nombre del perfil queda como deuda **P20**: el
transporte de approval no tiene hoy un campo de confirmación tipada.

**D166 · Sin perfil no hay destino.** La instalación falla con `invalid_input` y pide `--profile` o
un `profile` explícito; no se inventa un perfil por defecto ni se escribe fuera de `profiles/` (el
nombre se valida con `PROFILE_NAME`).

**D167 · El perfil no puede permitirse su propio despliegue.** `approval.policy` admite
`extension.install: ask` o `deny`, no `allow`: permitirlo haría que el artefacto se aprobara a sí
mismo. La regla vive en el validador de opciones de la composición.

**Deuda P20 (nueva).** Confirmación tipada en el transporte de aprobación: la tarjeta de otro perfil
se acepta hoy con la misma forma que cualquier otra (`allowed`/`denied`), y escribir el nombre del
perfil exigiría un campo nuevo en `ApprovalDecision`, en la ruta HTTP y en el cliente web.

**Desviaciones del plan.**

## M16.3 — Builder de autoría y análisis de capacidades (hecho)

**D168 · El builder es un puerto y el harness trae la implementación de referencia.** Es una
desviación de D159 en la letra —«implementado por la plataforma»— y no en el fondo: el análisis es
texto más Web Crypto, no necesita APIs del host, y un paquete de plataforma que importara código del
harness en runtime dejaría de cargarse bajo `node --test` y `bun:test`. Un bundler real (esbuild,
rolldown, wasm) entra por el mismo puerto sin tocar el contrato ni el Creator.

**D169 · El hash es el del bundle normalizado.** La identidad es de contenido (D113) y la
normalización quita la única diferencia que no es del autor: un salto final de más. `sourceHash`
distingue las fuentes exactas que se pasaron; `hash` identifica el artefacto.

**D170 · Lo que se aprueba es lo observado.** La tarjeta y la aprobación durable llevan el informe
del escaneo completado con lo declarado, y el mismo en los dos canales de instalación: una
aprobación no puede valer más por haber entrado por la terminal.

**Deuda.** El bundler real y el multi-archivo siguen en **P19**; `format: "package"` sigue
rechazado. El puerto ya tiene la forma que necesita el grafo de D163.

**Validación.** 10 pruebas nuevas del builder y el análisis, una más del contrato de plataforma por
runtime (el mismo hash del mismo fixture en Deno, Node y Bun) y las expectativas de capacidad
actualizadas en la instalación.

## M16.4 — Creator, recarga automática y e2e (hecho)

**D171 · El Creator es una composición y el builder es una opción.** `creatorComposition` monta el
despliegue y la autoría; el despliegue puede inyectar otro `BuilderPort` y el Creator no necesita
saberlo (D168). La composición ordinaria sigue sin montar installer ni builder: consultar es de
todos, desplegar es del Creator (Q3).

**D172 · La recarga se difiere al cierre del run.** `run.settled` es el primer momento en que la
sesión puede remontarse. La recarga es best-effort: si falla, el perfil conserva la instalación y la
sesión sigue viva con el artefacto en `failed` en el próximo montaje (plan §3.3, paso 6).

**e2e.** Una sesión del perfil propio instala, recarga al cerrar el run y ejecuta la tool del
artefacto; el transcript no cambia y el rastro `extension.deploy` sigue en el árbol. Instalar en
otro perfil escribe el índice y **no** recarga. El manifiesto que produce `build_extension` se
instala con el hash del builder, y un fuente no portable se rechaza antes de escribir nada.

**Validación.** 6 pruebas nuevas (dos de recarga, dos del plugin de autoría, una de composición y la
del perfil `creator` en cada arnés).

## Cierre de la Fase 14 (D173)

**D173 · Fase 14 cerrada; la publicación queda fuera de alcance.** Se archivó el plan con banner y
se movió al histórico de [`docs/README.md`](README.md). Reabrir M16.5 es una decisión nueva, no un
pendiente olvidado: lo que falta es `pnpm`/JSR/npm y una versión, y nada del producto depende de
ello. Lo que sí queda abierto es la deuda **P19** (bundler real, multi-archivo, browser/workers, HMR
de perfil, UI de extensiones y recolección) y **P20** (confirmación tipada).

**Lo que sigue.** **M11 (subagentes)**, la mejora más cara y la última del backlog por coste, y la
deuda de cada ficha en [`mejoras-pendientes.md`](archive/mejoras-pendientes.md). Con la Fase 14
cerrada, el proyecto no tiene fases abiertas: lo que queda son mejoras del backlog que se gradúan en
su momento.

## M17.1 — Comandos y presentación como componentes (hecho)

**D174 · Los comandos y la presentación viven en la raíz; un artefacto de perfil no los aporta.**
Responde Q16 y Q17. Un comando afecta a la CLI entera y la presentación es de la invocación, no de
una sesión; un artefacto se monta por sesión (S1/S3) y sigue aportando solo tools. El seam para
extender la CLI es un componente raíz en código (`RootOptions.plugins`), no un artefacto aprobado.
Si algún día el artefacto alcanza la superficie —S3-lite de
[`serve-plugin-first.md`](archive/serve-plugin-first.md)— esa decisión se revisa: hoy no se promete.

**D175 · Un comando declara `requires` y `/help` se deriva del registro.** La tabla es la única
fuente: no puede quedar obsoleta como la cadena de M15. `requires` se comprueba al despachar y
filtra `/help`; los servicios de sesión (`approval`, `compaction`) no se declaran ahí porque se
resuelven al abrir la sesión.

**Validación.** 10 pruebas nuevas del harness —registro, alias, prefijo, ambigüedad, duplicados,
`requires`, `/help`, presenter sustituido, paridad línea por línea y retirada de los built-ins— y 2
del lanzador —un plugin raíz añade un comando y otro sustituye el presenter—. La suite queda en
**844** y `deno task verify` está en 0.

## M17.2 — Texto en vuelo en el REPL (hecho)

**D176 · El texto en vuelo es de la superficie, no del transcript.** `run.delta` ya era transporte
(M1, D125) y el bus lo publicaba; lo que faltaba era una salida que pudiera escribirlo sin salto de
línea. El permiso lo da el host con `output.write`: en una tubería no existe y la CLI se comporta
como antes. El mensaje final no se duplica: los deltas y `run.message` son la misma respuesta, y
solo el segundo es historial. `flush` es del presenter y opcional, para que un presenter montado por
un plugin no herede estado que no pidió.

**Validación.** 9 pruebas del harness —prefijo y cierre, no duplicación, paridad sin `write`, delta
vacío, `flush` idempotente, cierre ante una aprobación, dos turnos del assistant y `run.delta` en un
presenter montado— y 2 del lanzador —REPL con y sin `output.write`—. La suite queda en **871** y
`deno task verify` está en 0.

## M17.3 — Color ANSI en la presentación (hecho)

**D177 · El color es mecanismo del núcleo y paleta del presenter.** `ansi.ts` no lee `Deno.env`,
`process.env` ni `isatty`: recibe el `TerminalPort`. El presenter por defecto elige una paleta
mínima, pero sigue siendo sustituible; una paleta, un markdown o una tarjeta de diff propios son un
presenter de plugin (D131/D174), no una rama del núcleo. `NO_COLOR` y `TERM=dumb` son hechos del
host, no variables globales del harness. El color nunca cruza a una tubería.

**Validación.** 4 pruebas de `ansi` —identidad, SGR, TTY y `NO_COLOR`/`TERM`—, 3 del presenter
—texto en vuelo coloreado, ausencia total de ESC y paleta de tool/fallo/aprobación—, 2 de la CLI
—terminal y `NO_COLOR`— y 2 del lanzador —REPL coloreado y sin ANSI—. La suite queda en **882** y
`deno task verify` está en 0.

## M17.4 — Formato por tool: `read_file`, `write_file` y `run_command` (hecho)

**D178 · El formato por tool es de la superficie interactiva; el color sigue siendo del presenter.**
La vista aporta el tono y la paleta la decide `linePresenter` (D177), así que un presenter de plugin
puede reutilizar las vistas o repintarlas. El formato no sustituye a la línea de tubería: sin
terminal, `Tool call:`/`Tool result:` se quedan como estaban, porque son el contrato de quien lee
por pipe o por CI. La vista solo lee el resultado; no cambia lo que ve el modelo.

**Validación.** 26 pruebas nuevas: 3 de `read_file`, 6 de escritura (crear, actualizar, `edit_file`,
sin `before`/`after`, fallo y recorte del diff), 5 de `run_command` (cabecera, éxito, fallo, sin
salida y recorte por flujo), 3 de diff y saneado, 7 del presenter (TTY con y sin color, paridad sin
`interactive`, tool desconocida, diff coloreado y ANSI de la salida) y 2 de la CLI (formato con
terminal y paridad sin él). La suite queda en **909** y `deno task verify` está en 0.

**Lo que queda (entrega b).** Markdown incremental; `/export`, `/status` y `/approvals`; y cola de
entrada cuando hay un run, con aviso de `/cancel`. `list_dir` y las tools que aporte un artefacto
siguen con el formato anterior hasta que se les dé vista propia.

## M18.0 — Registro de diseño (D179)

**D179 · `serve` sin cliente, `web` hermana; contrato HTTP conservado; fence siempre; ruptura
directa sin TLS.** Decisiones 1–5 y A de `modo-serve.md`: (1) `serve` no monta cliente y `web` es
una composición hermana sobre el mismo catálogo; (2) cookie en `web`, bearer en `serve`, `none` solo
explícito como plugin de desarrollo; (3) los paths y el JSON del contrato HTTP no cambian; (4) el
fence `http.trust` se monta siempre, antes de la identidad; (5) el roster de `plugins.ui` entra por
inyección de índice. Dos aclaraciones de implementación: la ruptura es directa —`httpComponent`,
`HttpRuntime`, `HttpRoute`/`HttpServer` y la key `httpServer` se eliminan sin shim ni alias, y la
implementación anterior de `serve` es totalmente descartable— y TLS no forma parte del diseño: el
invariante 7 solo exige `trustedHosts` en bind no loopback, sin material de certificado ni
terminación en el harness. Quedan provisionales los nombres de keys de §5, los campos de
`Principal`, `Responder`, `UpgradeHandler` y `Address`, y el nombre del modo `web`; se fijan en la
entrega de contratos. El diseño del cliente (shell, regiones, roster) se escribe contra el contrato,
no antes.

**Deuda P21 (nueva).** Retirada de la implementación anterior de `serve`: `httpComponent` y su
`HttpRuntime`, el servidor de assets por host con su mapa triplicado, `--ui`, el segundo puerto y la
allowlist de orígenes del producto. Se retira al migrar superficies y admisión al carrier nuevo;
hasta entonces convive con los contratos nuevos sin alias entre ambos.

## M19.0 — El replanteo es una bifurcación (D180)

**D180 · Los caminos son una bifurcación, y se toma el camino 2.** Dos mecanismos distintos de
extensión para el mismo hueco: uno extiende la superficie del proceso (rutas HTTP desde un artefacto
de perfil) y el otro la página del cliente (regiones con plugins). El roster no necesita el contexto
de perfil: necesita el índice inyectado, y el índice ya existe y se lee desde la composición (la
propia decisión 5 de D179 lo dice así). La sinergia es real —un artefacto de perfil podría servir su
bundle de cliente desde una ruta— pero no es un prerrequisito, y presentarla como orden fue un error
de lectura.

Se toma el **camino 2**: cierra S3 (hoy «sin implementar», `modelo-extensiones.md` §6.1), activa el
invariante 10 de `modo-serve.md` §7 y es el único de los dos que se puede empezar sin abrir un
contrato nuevo: `provides`/`consumes` ya están reservados (D163), `ctx.derive()` existe en Stroma y
`register` es dinámico. El **camino 1 no se compromete**: el cliente es producto, no host de
plugins, y un artefacto de navegador exigiría decidir un tipo de artefacto y un mecanismo de
servicio que el catálogo actual (un archivo, formato `source`/`bundle`) no tiene.

**Consecuencia de alcance.** El roster no se implementa ahora ni queda como deuda con fecha: es una
decisión futura, no un pendiente heredado. Siguen sin consumidor `policy` y `Principal` en
`http.observe`.

## M19.1 — Enlace de lanzamiento, catálogo único y cliente básico

**D181 · Enlace de lanzamiento, catálogo único y cliente básico.** El enlace de lanzamiento registra
`GET /auth/launch?t=…` como ruta pública: valida el token de un solo uso, deja la cookie
`HttpOnly; SameSite=Strict` y redirige a `/`; el token vive en memoria del proceso y se imprime con
el puerto real en `onListen`. El cliente básico usa el origen de la página y la cookie, sin
formulario de conexión ni base URL. `hosts/shared/assets.ts` es el catálogo único de rutas, tipos y
CSP; la CSP pasa a `default-src 'self'` con `connect-src 'self'` y `web` deja de montar CORS. La
prueba del catálogo y `smoke:web` cubren imports y rutas. (D312 mueve el catálogo a
`@rorqual/web-basic` y `@rorqual/web-a2ui` y el handler genérico a `@rorqual/harness`; el archivo
`hosts/shared/assets.ts` se eliminó.)

## M20 — Superficie por perfil (S3-lite, D182)

**D182 · El montaje es una decisión del despliegue; el hash sigue siendo el código.** El `mount` se
guarda en el índice y en la aprobación, no dentro del hash de contenido: el hash es la identidad del
módulo y las aprobaciones existentes siguen siendo válidas con `session`. Editar el índice para
mover un artefacto a la superficie exige la misma autoridad que instalar —el índice también declara
`intent` y ya era la declaración vigente—, y la tarjeta muestra el `mount` que se aprueba. Se
implementa **S3-lite**: el artefacto no comparte servicios con las sesiones; S3-full (sesiones hijas
del contexto de perfil) queda fuera de alcance, igual que el HMR: el efecto llega en el siguiente
arranque.

**Validación.** 6 pruebas nuevas en `rorqual/tests/extensions.test.ts` —`mount` en manifiesto,
índice y aprobación; el host de sesión no monta superficie; el host de superficie monta y su ruta
responde; un `inject` que el proceso no publica se reporta—, 2 en `launcher/tests/modes.test.ts`
—`serve` monta la superficie del perfil seleccionado y no la monta sin perfil— y `smoke:surface` con
5 comprobaciones contra un `serve` real. La suite queda en **938** pruebas y `deno task verify`
en 0.

## M22.0 — El tokenizador se presta y el mapper es propio (D183)

**D183 · El tokenizador se presta y el render se escribe.** Se descarta `marked.parse()` → HTML
porque marked **no sanea** —`<img src=x onerror=…>` y `href="javascript:"` pasan tal cual,
verificado contra la versión pineada— y dejar la CSP como única barrera para HTML del modelo no es
el trato que este cliente acepta; con `lexer` el HTML crudo llega como token y se neutraliza en el
mapper. Se descarta el parser propio porque el mapper se escribe igual en los dos caminos y el
riesgo real está en el tokenizador —precedencia de énfasis, listas anidadas—, no en el mapeo. Se
descarta el incremental real (2c) porque su precio en DSH —360 líneas de incremental más 552 de
test, con React y build— no se traslada a un cliente que no tiene ninguno de los dos: el sellado por
bloques (2b) queda como incremento posterior. El vendor se registra con la disciplina de procedencia
de [`modelo-extensiones.md`](modelo-extensiones.md) §7 —versión, hash y licencia— y no se llama
«auditable». La decisión es barata de deshacer: revertir a parser propio solo cambia
`web/lib/markdown.js`.

**Hecho (M22.1).** `web/lib/vendor/marked.esm.js` —`18.2.0`, 50.508 B, sha256
`162194ea902a9d6eca6011bb42b5732991ca650e017d0375b76f4204810c6c14`— y `marked.LICENSE`, con la
procedencia y el procedimiento de actualización en `web/lib/vendor/README.md`. La ruta
`/lib/vendor/marked.esm.js` se declara en el catálogo y en los hosts Deno y Bun —Node la lee del
catálogo, como el resto— y `web/lib/vendor/` queda excluido de `fmt` y `lint` para que la
herramienta no reescriba el dist. Los tres hosts responden 200 con `text/javascript` y 50.508 B, la
tabla sigue fallando cerrada si un host no declara el archivo, la suite queda en **938** pruebas y
`smoke:web` en verde.

**Hecho (M22.2).** `web/lib/markdown.js` mapea los tokens de marked a nodos con la fábrica inyectada
—`create(tag, props, children)` más `create.text(value)`, que es lo que `el()` no construye— y no
toca el DOM: los `html` crudos salen como texto, los enlaces solo admiten `http:`, `https:`,
`mailto:` y `#`, las imágenes quedan en su texto alternativo, el lenguaje de un fence se sanea antes
de ir a la clase y la alineación de tabla va por clase porque la CSP bloquea `style` en línea.
`web/tests/markdown.test.ts` añade **23 pruebas** puras, con un `create` falso, incluida una que
fija el contrato de tokens de `marked@18.2.0` para que un bump que lo cambie falle ahí y no en el
render.

**Hecho (M22.3).** `app.js` gana `messageContent(text)` —un `<div class="message-content">` con los
nodos del mapper— en assistant y user, y el resultado huérfano de tool pasa a `<pre>`; el texto en
vuelo sigue literal hasta que el mensaje cierra (opción 1). `lib/markdown.js` entra en el catálogo y
en los hosts Deno y Bun, y `styles.css` añade los bloques del markdown —párrafos, títulos, listas,
cita, `hr`, `pre`/`code`, tabla con scroll y `md-align-*`/`md-task`/`md-image`—, con `pre-wrap` en
el contenedor para conservar los saltos de línea simples que ya se veían.

**Validación.** **961** pruebas (23 nuevas del mapper), `smoke:web` con 36 comprobaciones,
`deno task
verify` en 0, y `deno check` y `deno fmt --check` limpios sobre `app.js`. El smoke deja
de mirar solo `app.js`: recorre los imports relativos de todos los JS servidos —el mapper y su
vendor incluidos— y falla si alguno no está en el catálogo; se comprobó en negativo, rompiendo el
import del vendor y viendo el smoke fallar. Sin pruebas de DOM: el navegador no entra en esta mejora
y el nodo en vuelo queda fuera de riesgo por la opción 1, que no lo re-renderiza.

**Queda.** El sellado por bloques (2b) y el resaltado de código (P0 #4) no son parte de M22 y siguen
en el backlog. Las sesiones guardadas en el repo son de humo —19 mensajes de assistant, un fence y
cero tablas—, así que la decisión no se apoya en la frecuencia real de GFM.

## M21.0–M21.3 — El subconjunto de ACP y sus tres decisiones (D184–D186)

**D184 · Un proceso por workspace, y el protocolo vive en el harness.** La raíz de `fs` y el `cwd`
de `shell` salen de `layout.workspace` al construir la composición, así que un `session/new { cwd }`
con otro directorio pediría algo que el proceso no puede honrar: se rechaza con `-32602` y un
mensaje que dice cuál es el workspace, y `additionalDirectories` se rechaza igual. La alternativa
—composición por sesión— arrastra `SessionCompositionEntry.build(options, session)` y con ella
M13.3, y no entra por la puerta de un transporte. El código vive en
[`rorqual/src/acp/`](../rorqual/src/acp/) como plugin del harness (coherente con D179/D182) y el
modo en [`launcher/src/modes/acp.ts`](../launcher/src/modes/acp.ts). Se escribe con la forma del
Anexo A.5 —puertos declarados, conexión en el componente y no en el árbol de sesiones, nada de
perfil— porque no cuesta una línea más. El ciclo de una tool no necesita eventos nuevos: el loop
apunta el mensaje `assistant` **antes** de ejecutar las tools y el append notifica de forma
síncrona, así que `tool_call` sale con `status: "in_progress"` justo antes de que la tool corra; lo
único que falta es `toolCallId` en el seam, y se suple porque las tools se ejecutan en secuencia
(una llamada en vuelo por sesión, declarada como invariante). MCP del cliente y `systemPrompt` se
rechazan con `-32602` en vez de ignorarse, y `session/fork` no se implementa porque **no existe en
ACP v1**.

**D185 · El diagnóstico es un canal del lanzador, y el plazo de aprobación es suyo.** `stdout` es el
canal del protocolo y el riesgo no estaba solo en el modo: el lanzador imprimía ayuda y **todos los
errores de arranque** en `output`. `LauncherPorts.diagnostics` es opcional, los tres arneses lo
resuelven a `console.error` y `launch.ts` lo prefiere para los fallos y cae en `output` cuando no
está, así que `repl`, `serve` y `web` no cambian; las presentaciones que el usuario pide (`--help`,
`--show`) siguen por `output`. En el otro extremo, el plazo de aprobación por defecto (cinco
minutos) se queda corto para una tarjeta que cierra una persona: el puente sube el plazo de **su**
sesión a `MAX_TIMEOUT_MS` con `ApprovalService.update`, que es autoridad por sesión y no un global.
La respuesta tardía de un cliente a una petición abandonada se descarta en la conexión en vez de
convertirse en error de protocolo.

**D186 · Protocolo propio y `loadSession` fuera de v1.** Se escriben los tipos del subconjunto en
`protocol.ts`, congelados contra el esquema v1, y un smoke que habla JSON-RPC crudo: el SDK oficial
arrastra validadores generados y rompe la regla de cero dependencias de runtime. `JsonRpcPeer` de
MCP no se reutiliza —está escrito del lado cliente y responde `-32601` a toda petición entrante—; se
comparte el framing, no la clase. `session/load` queda para M21.6: exige reenviar el historial y hay
que decidir antes qué se hace con la compactación y con los `toolCalls` históricos. `session/resume`
continúa sin repetir mensajes.

**Qué entra en M21.1 + M21.3.** `initialize` (v1, `sessionCapabilities` como objetos y sin `fork`),
`authenticate`, `session/new` con validación de `cwd`, `session/list`, `session/resume`,
`session/close` (idempotente: una sesión desconocida responde `{}`), `session/delete`,
`session/prompt` con streaming, `session/cancel` y `$/cancel_request`. Se implementa además M21.2
—`list`/`resume`/`close`/`delete`— porque comparte registro y transporte con M21.1 y separarlo
dejaba media API sin probar. Las actualizaciones son `agent_message_chunk` desde `run.delta` —el
mensaje `assistant` cerrado **no** se reenvía, que es la invariante 7 y el fallo que produciría
texto duplicado—, `tool_call`/`tool_call_update` desde los roles del transcript, `usage_update` solo
si el despliegue declara la ventana del modelo, y los mensajes `system` no se proyectan. La
aprobación mapea las cuatro opciones de ACP a la decisión y el ámbito de la capacidad
—`allow_always` y `reject_always` solo se ofrecen si `scopes()` incluye `workspace`, y sin almacén
de reglas no se finge que se recuerda—, y el `diff` se reconstruye del `before`/`after` que ya
devuelve `fs`, con tope por lado y caída a texto.

**Validación.** 45 pruebas nuevas en [`acp-content.test.ts`](../rorqual/tests/acp-content.test.ts)
(13, puras), [`acp-connection.test.ts`](../rorqual/tests/acp-connection.test.ts) (10, framing, ids,
cancelación y límites) y [`acp-server.test.ts`](../rorqual/tests/acp-server.test.ts) (20, extremo a
extremo con el store real y un LLM simulado), más 2 del lanzador para el canal de diagnóstico. El
smoke [`examples/acp-smoke.ts`](../examples/acp-smoke.ts) arranca el bin de Deno con tuberías y
verifica que **todo** `stdout` es JSON-RPC, que un `cwd` ajeno se rechaza, que `session/close` es
idempotente y que el proceso sale con 0 al cerrar la entrada; `deno task smoke:acp`. La suite pasa
de **974 a 1020** pruebas y `deno task verify` queda en 0.

**Queda.** M21.4 (diffs y `kind` por tool ya están; falta revisarlos contra un editor real), M21.5
(coalescer de deltas y presupuesto de línea en la entrada) y M21.6 (`loadSession`,
`available_commands_update`, `toolCallId` en el seam).

## M21.3 (revisión) — Zed reenvía sus MCP y el rechazo rompía el alta (D187)

**D187 · Los `mcpServers` del cliente se ignoran con aviso, no se rechazan.** El rechazo de D184
protegía la invariante correcta —este proceso no ejecuta el servidor MCP del editor— pero la
defendía rompiendo la interoperabilidad. Ignorar el campo mantiene la invariante y la hace visible
por `diagnostics`, que es el canal que D185 dejó para los avisos. Montar MCP por sesión sigue siendo
una capacidad y no un transporte: exige llevar los servidores a `SessionConfig` sin persistir sus
credenciales, un cliente con ciclo de vida de sesión, una clase de aprobación propia (`mcp.mount`) y
decidir el alcance de `stdio`/`http`. Las dos primeras son la costura de M13.3.

**Validación.** Una prueba nueva verifica que el alta nace con dos servidores ofrecidos y que el
aviso los nombra; el rechazo de `systemPrompt` y `additionalDirectories` se conserva con su prueba.
La suite queda en **1020** y `deno task verify` en 0.

## M23.1–M23.5 — El servidor MCP del cliente se monta en la sesión (D188–D190)

**D188 · Los servidores MCP del cliente son de la sesión y no se persisten.** Viajan por
`SessionCreateOptions.mcpServers` y `SessionOpenOptions.mcpServers`, y llegan a la composición como
`SessionConfig.mcpServers`. El `.jsonl` no guarda `command`, `args` ni `env`: son credenciales y
cambian por arranque, así que una sesión reabierta no recuerda los de la vez anterior —el cliente
que la reanuda los vuelve a mandar—. Se separa el contrato de la capacidad con `SessionMcpServer`,
la forma mínima y neutra (nombre, comando, argumentos, entorno); el catálogo MCP traduce. El
despliegue lo habilita con `--client-mcp` en `acp`, o pasando la opción `mcp` a la composición.

**D189 · El montaje es un efecto de la sesión y un servidor caído no la tumba.**
`mcpSessionComponent` construye un catálogo propio con `optional: true`, lo arranca, registra sus
tools por la puerta de siempre —`mcpToolsComponent`, con aprobación por llamada y contención
intactas— y lo cierra al desmontar; un proceso que sobrevive a la sesión sería una fuga. Un servidor
que no arranca se informa por diagnóstico y sus tools no aparecen: el usuario conserva el agente.

**D190 · El montaje deja rastro sin secretos.** Cada servidor montado emite `capability.operation`
con `service: "mcp"`, `operation: "mount:<serverName>"` e `irreversible`. El archivo dice que se
montó un servidor con ese nombre, no con qué comando ni con qué entorno.

**Qué entra.** La costura del store (alta y apertura, sin persistencia); `mcpSessionComponent` con
validación del nombre, descarte con aviso de un comando vacío y auditoría; la opción `mcp` en la
composición `capabilities` —y por tanto en `creator`— con el `McpStdioPort` que resuelven los tres
arneses; y del lado ACP, `--client-mcp`, el mapeo `mcpServersFromAcp` —solo `stdio`, nombre saneado
a `[A-Za-z0-9_-]{1,32}`, duplicado numerado, `http` y comando vacío descartados con aviso— y el
mismo aviso de D187 cuando el flag no está.

**Validación.** 6 pruebas en [`mcp-session.test.ts`](../rorqual/tests/mcp-session.test.ts) —los
servidores llegan a la composición y no al `.jsonl`, el catálogo monta sus tools y el proceso muere
con la sesión, un servidor que no arranca deja la sesión viva, un nombre inválido se descarta y una
sesión sin servidores no monta catálogo— y 2 en
[`acp-server.test.ts`](../rorqual/tests/acp-server.test.ts) para el flag y el mapeo. La suite queda
en **1028** y `deno task verify` en 0.

**Queda.** MCP por HTTP (cuando se anuncie `mcpCapabilities.http`), y comprobar `--client-mcp`
dentro de Zed: el camino está cubierto por pruebas, pero no se ha ejercitado en un editor.

## M21.6 (parte) — Reabrir un hilo reenvía la conversación (D191)

**D191 · `session/load` reenvía el camino de la hoja con las reglas del vivo, y nada más.** Se
anuncia `loadSession: true` y `session/load` monta la sesión (con los servidores MCP del cliente si
el despliegue los permite) y emite las actualizaciones **antes** de responder: `user_message_chunk`
por el mensaje del usuario, `agent_message_chunk` por el del modelo —el mensaje cerrado, no sus
deltas, que es lo que el transcript guarda—, y por cada tool un `tool_call` ya `completed` seguido
de su `tool_call_update` con el resultado y el diff. Los mensajes `system` y los de contexto durable
—el bloque `<environment>`, que viaja como mensaje `user` con `source`— tampoco: el prompt, la
compactación y el entorno son contexto del modelo, no conversación del editor, y reenviarlos pinta
etiquetas XML como si fueran lo que escribió la persona. La proyección es pura (`historyUpdates`) y
se prueba con mensajes fabricados.

**Validación.** 3 pruebas: el reenvío en orden con usuario, modelo y tools en el extremo a extremo
(`acp-server.test.ts`), el rechazo de una sesión desconocida y de un `cwd` ajeno, y la proyección
pura con sus reglas de `system` y de tool (`acp-content.test.ts`). Suite en **1032** y
`deno task verify` en 0.

**Queda de M21.6.** `available_commands_update` y `toolCallId` en el seam.

## M21.5–M21.6 (cierre) — Texto agrupado, id de llamada y ventana de contexto (D192)

**D192 · El id de la llamada viaja por el seam, y la ventana la declara el despliegue.** El agent
loop conoce el `ToolCall` del proveedor y ahora lo pasa a
`ToolSet.execute(name, input, signal, callId)`; de ahí viaja en `ToolExecutionRequest`,
`ApprovalOperation` y `ApprovalRequest`, y el puente de ACP lo usa para atar una solicitud de
permiso a **esa** llamada en vez de deducirla por posición. La cola del turno queda como red para
una operación que no nace de una tool. En paralelo se cierra `usage_update`: necesita `used` y
`size`, y el segundo no se puede inventar, así que el host lee `RORQUAL_CONTEXT_WINDOW` y lo entrega
al proveedor como `contextWindow`; de ahí lo toman el medidor y la compactación. Sin la variable
todo sigue como antes: sin indicador y con el criterio conservador de la compactación. Un valor no
entero se descarta con aviso, y **no se adivina**: declarar más ventana de la real retrasa la
compactación y la petición al modelo acaba fallando.

**El texto en vuelo se agrupa (M21.5).** `run.delta` llega por token y emitía un frame por token. El
puente acumula y envía uno cada ~16 ms —configurable, y 0 en las pruebas—, con un tope de 4 KiB que
fuerza el envío sin esperar la ventana, y **siempre** antes de cualquier otro evento del turno: el
texto de un paso no puede aparecer después del mensaje que lo cierra ni después de la respuesta.

**`available_commands_update` queda descartado.** Anunciar `/help` o `/compact` en el editor no
basta: un editor manda el comando como **prompt**, así que sin interceptar `/` en `session/prompt`
el texto viajaría al modelo. Se decide no anunciarlos; el modo `acp` no monta el servicio
`commands`.

**Validación.** 4 pruebas nuevas: el id de la llamada en la solicitud de aprobación
([`tool-call-id.test.ts`](../rorqual/tests/tool-call-id.test.ts)), el texto agrupado en un frame y
el delta lento que abre el suyo, y el `usage_update` con ventana declarada. Suite en **1035** y
`deno task verify` en 0.

**Valor de referencia.** `openai/gpt-6-luna` en OpenRouter declara **1 050 000** tokens de ventana
(consultado en `/api/v1/models`), que es lo que conviene poner en `RORQUAL_CONTEXT_WINDOW`.

## M11.2 — El árbol hijo, en dos fases (D193)

**D193 · El subagente es un árbol derivado con composición elegida y autoridad heredada.** El hijo
se monta en un `Context.create()` propio, con `Session` efímero y las tools que el resolvedor
acepta. La composición decide capacidad; la herencia decide autoridad; las dos no se mezclan. La
contención es el mismo servicio del padre —un valor, no un cálculo—: sin sandbox el hijo no crea
frontera nueva.

**Validación.** 7 pruebas nuevas: corrida con un LLM simulado (salida y uso, y el transcript del
padre intacto), allowlist del preset, retirada del árbol, contención heredada, cancelación, ninguna
solicitud de aprobación en el bus del padre y profundidad 1. Suite en **1054** y `deno task verify`
en 0.

## M11.1 — El resolvedor de composición con techo (D194, D195, D198)

**D194 · El resolvedor es un seam con techo.** `resolve(name, ceiling)` devuelve un handle montable
opaco —no un árbol de componentes—, así que el nivel 3 puede cambiar el registro por el loader sin
tocar la capacidad. La capacidad nunca lee `sessionCompositions`.

**D195 · La aprobación del hijo es la del padre degradada, leída viva.** `ApprovalService.policy()`
expone la política actual; el resolvedor la envuelve en `allow` o `deny`, de modo que un `update`
del padre posterior al montaje también alcanza al hijo. `ask` no se propaga: un hijo no tiene canal
humano y falla cerrado. Un veredicto que el tipo no admite también cae en `deny`.

**D198 · La autoridad sigue al árbol donde corre la tool.** El `fs` escribe autorizando en su
servicio, no en el seam (`fs.ts:281`), así que heredar `write_file` habría dejado la decisión en el
`approval` del padre y, con la política por defecto, una solicitud humana para un agente que no
arrancó. `ToolDefinition` gana `authority?: "seam" | "service"` —`write_file`, `edit_file`,
`run_command`, `http_fetch` e `install_extension` se marcan `service`—, el resolvedor rechaza esos
nombres y el preset monta la capacidad que necesita en el árbol del hijo, donde `authorize` lee el
`approval` del hijo. v1 monta `fs`; `shell`, `web` y el host de extensiones quedan como P25.

**Validación.** 9 pruebas del resolvedor —degradación, política viva, presets y tools inválidos,
montaje y retirada— y 1 de `policy()` en `approval.test.ts`. Suite en **1047** y `deno task verify`
en 0.

## M11.4 — La entrada `delegating` (D196)

**D196 · Profundidad fija en 1; el cupo es la palanca de coste, y la capacidad vive en una entrada
nueva.** El tope vive en la entrada de composición, no en un ajuste de usuario. `delegating` es
opt-in: `capabilities` no gana la tool y ningún perfil existente cambia. La profundidad configurable
es P23.

**Validación.** 3 pruebas nuevas: la capacidad del preset autoriza con el `approval` del hijo y en
nombre de la sesión del padre (denegar y permitir), la entrada monta la capacidad y las dos tools, y
el cupo rechaza un segundo hijo vivo. Suite en **1061** y `deno task verify` en 0.

## M11.6 — Documentación y cierre (D197, D200)

**D197 · El nivel 3 no se espera.** La resolución de composición se definió como seam antes de
implementar porque el nivel 3 cambia su implementación y no su contrato. Esperarlo habría agregado
retención de revisiones vivas, aprobación con grafo y recomposición en caliente a un problema que
hoy no tiene ninguna de las tres. Un preset instalable por artefacto es P24.

**D200 · Sin auditoría durable del hijo en v1.** Los hooks `capability.operation` y
`approval.settled` del hijo viajan por su propio bus, que nadie persiste. Persistirlos exige
atribución por agente en el formato de sesión; queda como P26.

**Cierre de M11.** M11.0 a M11.6 están hechas: `runLoop`, el resolvedor con techo, el árbol hijo en
dos fases, una tool por preset, la entrada `delegating` y el fan-out acotado. La suite pasa de 1035
a **1063** pruebas y `deno task verify` está en 0 en Deno, Node y Bun. Q12 queda respondida con
profundidad fija en 1, y la deuda abierta es P22 (aprobación `ask` de un hijo), P23 (profundidad
configurable), P24 (presets por artefacto), P25 (`shell`/`web`/extensiones en un preset), P26
(auditoría del hijo) y P27 (modelo y `cwd` por invocación).

## M11.3 — Una tool por preset (D199)

**D199 · Una tool por preset; ni preset, ni modelo, ni `cwd` en el esquema.** El modelo elige la
tool, no un identificador de preset. `model` y `cwd` piden cambios de contrato que v1 no necesita
—`LlmRequest` no lleva modelo y `fs` no tiene `cwd`— y quedan como P27.

**Validación.** 4 pruebas nuevas: la tool delega y rinde motivo y uso, el esquema solo declara
`prompt`, un prompt vacío falla cerrado y un preset que monta la capacidad viola la profundidad 1.
Suite en **1058** y `deno task verify` en 0.

## Etapa 11 — Cierre de las decisiones del nivel 3 (D201–D225)

**D201 · El modo se declara con `ports` y `stop`, no con un contrato nuevo.** `Composition`
(`launcher/src/contracts.ts`) gana `ports?: readonly string[]` —claves de `LauncherPorts` que el
modo exige, validadas antes de montar el árbol raíz— y `stop?: () => Promise<void>`, invocado al
volver el driver y antes de `ctx.fiber.dispose()`. No lleva `depends`: con D211 las aristas viven en
el manifiesto y en el cierre del plan, y duplicarlas en el contrato de valor crearía una segunda
fuente de verdad. Un contrato `ModePlugin` aparte obligaría a una unión en `ModeRegistry` y a dos
caminos de `--help`, `--show` y `--list-modes`. Declarar los puertos por `inject` no encaja: los del
modo son argumentos posicionales de `mount`, no inyecciones del `ctx`. **No toca Stroma**:
`Composition` es un tipo del lanzador (cero ocurrencias en `stroma/`) y el teardown de componentes
ya lo da el `EffectIterator`.

**D202 · La tarjeta del grafo es una vista, no el límite de la información.** El objeto tarjeta
lleva el cierre completo —nodos con `id`, `hash`, `scope`, aristas, diff contra lo instalado, modo
de enlace y capacidades—; la presentación del REPL muestra raíz y dependencias directas, resume el
resto en un recuento y **enseña siempre todo nodo con poder sobre el proceso, a cualquier
profundidad**. Es la forma que el código ya tiene: `approval.requested` transporta `summary` y
`details` entero y es `presenter.ts` quien decide cómo pintarlo. El dilema que planteaba el
documento —«ocultar nodos deja la aprobación sin sustancia»— se disuelve: la sustancia es la huella
del plan (D217), no la pantalla. La expansión progresiva de la opción (a) no es implementable aquí
porque el prompt es modal y de una línea.

**D203 · Browser y workers quedan fuera del cierre.** `PathStyle` es `"posix" | "win32"`
(`paths.ts`), el store trabaja con rutas y `rename`, y OPFS trabaja con handles: es un puerto nuevo,
no un backend distinto. En `rorqual/src` y `launcher/src`, `window`, `navigator` y `OPFS` aparecen
cero veces e `indexedDB` solo para rechazarlo en el lint. No se confunde con el cliente web: `web`
ya sirve un navegador, que es otro problema (D204). Un cuarto entorno en `verify` haría C5
inmedible.

**D204 · El cliente queda fuera del plan del nivel 3, y el estático es el mínimo.** El catálogo
cerrado del cliente se queda tal cual como cliente web inicial (hoy en `@rorqual/web-basic`; D312).
Roster y A2UI no se comprometen: se aplazan sin fecha y pueden convivir o compartir plugins cuando
lleguen. Reabrir el roster sin caso de uso reintroduce el problema que D180 resolvió —dos mecanismos
de extensión para el mismo hueco—, y el de la página ejecuta código con el origen y la cookie de la
sesión.

**D205 · La publicación no se reabre y la Etapa C sale del plan.** Se mantiene D173: lo que falta es
un registro, no una capa. La consecuencia se asume en voz alta: sin registro los rangos no son
verificables, así que la Etapa C —«rangos, `format: package`, registro y publicación»— deja de ser
una etapa pendiente y pasa a proyecto posterior junto con las versiones. Dejarla en la lista sería
el alcance sin borde que la propia frontera (D220) quiere evitar. El descriptor y su parser de
rangos (`descriptor.ts`) se conservan como costura: publicar después no exige rediseñar.

**D206 · A2UI queda fuera y sin fecha.** La salvedad del documento —si el cliente se decidía en la
variante declarativa, A2UI pasaba a ser su contrato— no se activa porque D204 no eligió esa
variante. A2UI es de la misma clase que el roster: camino de cliente no comprometido. Lo que
sobrevive dentro del nivel 3 no necesita su nombre: el patrón dato más vista que comparten D202 y
D204.

**D207 · El plan se aprueba con `y/n/a`; P20 sigue abierto.** Se construye la tarjeta del plan sin
confirmación tipada, aceptando que un plan que instala un modo se aprueba con la misma forma que
cualquier otra operación. La razón por la que esto es defendible es **D214**: instalar no activa,
así que un clic de reflejo deja un artefacto instalado y no un modo corriendo. Eso convierte a D214
en estructural: si la activación llegara a ocurrir en el mismo run, esta decisión habría que
rehacerla. El coste que se evita hoy es real: la confirmación tipada no es un campo sino un cambio
de modo del prompt —`approval-answers.ts` responde con una tecla y pedir un nombre exige lectura de
línea—.

**D208 · `mount` es un enum cerrado y la recarga sigue el árbol, no el artefacto.**
`session | profile | mode`, con validación en el índice; un valor desconocido sigue siendo línea
malformada, como ya hace `readMountField`. Un identificador libre convertiría un dato aprobado en
una ruta de ejecución. La regla de recarga no es «modos frente a artefactos» sino **árbol del
proceso frente a árbol de sesión**: lo que cambia el árbol del proceso exige reinicio —modo,
carrier, superficie—; lo que cambia un árbol de sesión recarga diferido al cerrar el run, como hoy.
Añadir `mode` toca 11 comparaciones y el compilador las enumera por su cuenta: es la ventaja de que
la unión sea cerrada.

**D209 · La identidad del grafo es `id@hash` y las aristas son `provides`/`consumes`.** Sin registro
(D205) un rango no resuelve a nada verificable, así que el hash pinnado no es una preferencia sino
la única opción en pie. Y las aristas no hay que inventarlas: `provides`/`consumes` ya se validan y
ya se traducen a `inject`/`provide` del componente (`extension-manifest.ts:138-139`), cuyo contrato
dice que la ausencia de una clave impide la activación. `deps` sigue siendo etiqueta libre e
informativa, como el `inject` del manifiesto de cliente de DSH: puede expresar un nombre de paquete,
no un `id@hash`. Se añade la **regla de completitud**: un nodo cuyo `consumes` no esté satisfecho
por el cierre es **error del plan**, no error de montaje. Es el «no hay referencia colgante» de Nix
aplicado al construir el plan; sin ella el cierre lo calcula el resolvedor y, si se equivoca,
miente.

**D210 · Un nodo del grafo es un árbol Merkle, y `format` y `link` son dos ejes.** El nodo deja de
ser un archivo: la identidad es el hash canónico del árbol. Tres razones, y los assets no son la
primera: conecta el hash de derivación —guardar `source/` junto a `dist/` y que la identidad cubra
los dos; hoy `sourceHash` existe y no está conectado a nada—, es el sustrato natural de un nodo WASM
y, de paso, permite llevar bytes que no son JavaScript. Exige hash canónico del árbol (la misma
pieza que la huella del plan), servicio de claves tipo `ctx.artifact("logo.svg")` —nunca rutas, que
atarían el texto del módulo al home y harían cambiar el hash por máquina—, y store, descriptor e
índice reescritos. Las aprobaciones existentes se re-firman: en desarrollo no hay nada que
preservar. El nombre `tree` queda reservado; `package` **no** puede significar dos cosas, porque
D223 lo usa para el modo resuelto. Un árbol sin servicio de claves sería almacenamiento sin lector y
no se acepta.

**D211 · El lanzador resuelve el cierre y el loader de Stroma monta.** El lanzador lee el perfil,
calcula orden, hashes y scopes, y lo valida; el montaje usa `reconcile()` por ámbito; el núcleo del
harness no resuelve nada. No es una preferencia nueva: es el patrón que D194 ya fijó para los
presets —«la capacidad nunca lee el registro de composiciones del proceso»— aplicado al perfil.

**D212 · El perfil es v2 y la composición pasa a ser un plugin incorporado.** El esquema es cerrado
y una clave desconocida es error, así que un campo aditivo dejaría dos formas de declarar
composición sin decir cuál gana. En v2, `plugins: [{ id, hash, disabled? }]` y `composition`
desaparece como campo. La entrada **no lleva `scope`**: el ámbito de montaje vive en el manifiesto
(`mount`, D208) y el de declaración de un artefacto de perfil es siempre `profile`; repetirlo en el
perfil sería la segunda fuente de verdad que D201 descartó para `depends`. El perfil dice qué y si
está activo; el manifiesto dice dónde corre. El digest cubre la declaración; el plan tiene su propia
huella.

**D213 · `mount: "mode"` hereda el invariante 10 con más exigencia.** El valor entra en la huella
del cierre, cambiarlo exige autoridad de instalación y solo puede activarse al construir el árbol
del proceso. La razón no es simetría: un artefacto de superficie cambia rutas, un modo **es** el
proceso.

**D214 · Un modo se instala como dato y se activa en el arranque siguiente.** No es política de
producto: el árbol del proceso se construye una vez, así que un modo instalado a mitad de run no
tiene dónde montarse. Dentro de un run no se sustituye el bucle. Para que «se activa en el siguiente
arranque» no sea una sorpresa, el arranque anuncia cuándo el cierre cambió respecto al anterior y
nombra el modo activo.

**D215 · Sin HMR de modo en v1.** `reconcile()` permitiría hacerlo —opera sobre un loader vivo, diff
mínimo por `id`, importa antes de tocar el runtime, retira antes de crear y revierte por entrada—,
así que lo que falta no es mecanismo sino política: un disparador, un drenaje, un re-ate del puerto
y una re-huella con su re-aprobación para que `--show` no mienta. Reemplazar la composición de una
sesión viva cambia prompts y tools a mitad de conversación, y eso es un cambio de modelo, no una
optimización. El criterio C3 se satisface no rompiendo sesiones, no necesariamente sin reiniciar.

**D216 · El privilegio de proceso se acepta y se declara en la tarjeta.** Un artefacto in-process
corre con el poder del proceso y no hay backend de contención; la decisión es no prometer sandbox
para JavaScript, escribirlo en la tarjeta y asumirlo como producto. P9.3 sigue siendo la deuda de
contención. Consecuencia inmediata: la tarjeta necesita un campo de privilegio explícito y ese campo
entra en la aprobación durable, porque es auditoría y no adorno. WASM sigue siendo la única
contención real y queda como P28, no como promesa.

**D217 · Una tarjeta por plan.** Aprobar nodo a nodo multiplicaría la fatiga que ya es un riesgo
declarado y dejaría el cierre sin unidad de aprobación. Es coherente con D202 —la tarjeta es una
vista del plan— y con D207 —se aprueba una vez—.

**D218 · `--show` imprime el cierre y admite `--json`.** Es la otra mitad de D202: si el REPL
resume, el dato completo tiene que ser accesible sin montar nada, que es lo que `--show` ya hace. Es
el `--requisites` de un cierre pinnado.

**D219 · Los seis modos son de primera parte y los registra el arnés.** Externalizarlos contradiría
D216 —los nuestros son JavaScript y son el producto— y convertiría cada arranque, incluido `--help`,
en una resolución de grafo. Un perfil puede además declarar plugins de terceros.

**D220 · Frontera del nivel 3.** Dentro: el perfil como cierre, el loader componiendo, los modos
como plugins —primera parte registrada, terceros declarados con privilegio escrito—, el transporte y
la tarjeta de plan. Fuera: cliente con roster, A2UI como contrato, browser y workers, publicación y
contención WASM. Sin frontera, C5 no se puede evaluar.

**D221 · El caso de uso real de C4 es un modo de mensajería.** Un modo que atiende una plataforma de
mensajería: escucha permanente, una sesión por conversación, de terceros por naturaleza. Es el único
candidato del documento que cumple las tres condiciones —bucle distinto, de fuera del producto y que
justifica el plan y su tarjeta—. CI cabe en `ask`; un editor alternativo a ACP es especulativo; el
mantenimiento del home no posee socket; un transporte alternativo es carrier, no modo. Que el
candidato elegido sea el que más abusa del privilegio aceptado en D216 no es una objeción: es la
prueba de que la tarjeta con privilegio escrito sirve para algo.

**D222 · Las dependencias externas entran por un bundler real; el modo resuelto se diseña y queda
fuera.** El bundler vive detrás de `BuilderPort` y su trabajo es que el artefacto no tenga
especificadores sin resolver. El árbol de D210 abarata la resolución en carga de una forma que el
documento no previó —el árbol **es** el lockfile, porque la lista de archivos con sus hashes es el
cierre resuelto—, pero no abarata el otro coste: un esquema propio resuelto tres veces con
mecanismos distintos (import map en Deno, `module.registerHooks` en Node, `Bun.plugin` en Bun). Eso
era Etapa C y la Etapa C salió (D205). `externals` de `BuildInput` queda restringido al contrato del
harness o convertido en la semilla del modo resuelto: hoy es un campo declarado sin consumidor que
significa «resuélvelo en runtime», que es la puerta del híbrido.

**D223 · `format` declara el empaquetado y `link` el modo de enlace.** `format`:
`source | bundle |
tree | wasm`; `link`: `inline | resolved`. La huella del cierre cubre nodo y
closure en los dos modos y es lo que se aprueba; la tarjeta muestra el modo —un inlineado no enseña
árbol, uno resuelto sí—; el lint deja de ser global y pasa a ser por modo. Sigue en pie el
anti-híbrido: **nunca reescribir especificadores a rutas del store**, porque el texto del módulo
pasaría a depender del home y el hash cambiaría por máquina.

**D224 · Store global content-addressed, recolección con raíces y re-verificación del cierre.** Hoy
`forProfile(name)` duplica cada artefacto una vez por perfil; con el hash como nombre de archivo el
dedup es automático y las aprobaciones siguen por perfil, porque son decisiones y no contenido. Con
store global la recolección deja de ser opcional: raíces son el índice de cada perfil **y los
cierres de las sesiones vivas** —barrer por «ningún perfil lo declara» rompería sesiones en curso,
contra C3—. La re-verificación del cierre al montar no protege el contenido, que ya se protege al
leer: lo que protege es la **forma del cierre**, que lo montado sea el conjunto aprobado. Es lo que
hace que `--show` se pueda creer y lo que cierra la brecha con Nix, donde una referencia no puede
mentir porque es física.

**D225 · La composición de sesión se ordena desde el grafo, no desde una lista.** El orden de §6.3
del modelo se expresa entero como claves —la superficie consume `http`, que da el carrier—, así que
el orden topológico sustituye a la lista y §6.3 queda como documentación de lo que producen las
claves. Si aparece una restricción de orden que no se puede escribir como clave, el arreglo es
**añadir la clave**, no una excepción en el código. Dos precisiones: el loader no ordena —monta
entrada a entrada y una que inyecta una clave aún no publicada se abre en `failed`—, así que el
lanzador entrega la lista ya ordenada y **un ciclo es error del plan**; y el plan lo fija el
proceso, con cada sesión registrando la huella con la que se abrió, para conservar la auditoría sin
que el plan cambie por debajo. La huella y el diff son el mismo objeto: se hashea el registro
canónico de nodos y comparar dos de esos registros es el diff por nodo. `disabled` significa
**instalado y no activo** —el loader ya le da semántica y deshabilitar gana sobre cambiar `url` o
`config`—; un nodo declarado y no instalado no está deshabilitado: es error del plan, por la regla
de completitud de D209.

**Cierre de la etapa.** Las 24 decisiones con identificador y las cuatro preguntas residuales quedan
cerradas. El nivel 3 queda en dos etapas —A y B— en lugar de tres, y su coste se concentra en la
identidad y el cierre, no en el loader. La deuda que la etapa abre es P28 (contención WASM), P29
(store global y recolección) y P30 (modo de mensajería); P19 y P20 siguen abiertas, y P20 pasa a ser
la condición de D207 si alguna vez se adopta la activación en el mismo run.

**Revisión del plan, sin `D`.** Al abrir el trabajo, la Etapa A se parte en A1 —el cierre compone
con la identidad de hoy— y A2 —árbol, store global y recolección—, y §11.1 de
[`nivel-3.md`](nivel-3.md) fija tres precisiones de implementación: el perfil v1 se rechaza en vez
de migrarse, `format` describe la entrada del árbol y la línea del índice nombra el hash del árbol.
No cambia ninguna decisión; cambia el orden y se cierra un hueco de lectura.

## Cierre de M21 y respuestas a Q2 y Q8

**D226 · La migración ocurre al abrir, en memoria, y el archivo no se reescribe (Q2).** Cada sesión
conserva la versión con la que nació y sus registros nuevos siguen siendo válidos para esa versión;
leer una sesión vieja no la reescribe y una bifurcación nace en la versión actual. El árbol entró en
su propia versión (v2) y no en la de v1: añadir ids y cambiar la cabecera son dos cambios de formato
distintos.

**D227 · El golden del replay es el `.jsonl` completo normalizado (Q8).** El fixture es guion del
modelo y golden a la vez; antes de comparar se sustituyen ids de sesión, fechas e ids de tool call
por marcas estables. Comparar solo los mensajes derivados dejaría invisibles el orden de los
registros y la auditoría, que es justo lo que M7 protege.

## Cierre de M24 y respuestas a Q18–Q21

**D228 · Skills es una capacidad del núcleo conforme a Agent Skills.** Componente con puerto
opcional, como `instructions`; el formato es el del estándar y no se extiende. No es un artefacto de
perfil: una skill es dato, no código, y se lee sin aprobación por hash.

**D229 · Raíces y precedencia.** `.rorqual/skills` y `.agents/skills` desde el workspace hasta la
raíz del proyecto (`.git`, archivo o directorio), y sólo el workspace sin marcador; después
`<home>/skills` y `<usuario>/.agents/skills`. Proyecto gana a usuario, cercano a ancestro, y gana el
primero con diagnóstico.

**D230 · Activación y permisos.** Catálogo en la sección `skills` (orden 200) y tool `load_skill`
`seam`, sin aprobación. El id es el nombre del directorio. `allowed-tools` se conserva y **se ignora
como autoridad**: ninguna skill amplía la política de la sesión.

**D231 · Compactación.** El catálogo sobrevive por ser una sección `system`; el cuerpo es un tool
result y la plantilla de resumen gana `## Loaded Skills` con la instrucción de recargar. No se
protege el cuerpo ni se deduplica la activación; P33 queda por si la evidencia muestra degradación.

**D232 · Superficies.** `/skills`, `/skills reload` y `/skill <nombre> [instrucciones]` en la CLI;
web y ACP fuera de alcance porque el modelo ya carga con la tool y el transporte no gana nada.

**Q18 — sí.** `metadata` anidado entra: el ejemplo del estándar lo usa y cuesta unas 40 líneas.
**Q19 — no.** El catálogo no lleva `<location>`: el directorio base viaja en el resultado del tool.
**Q20 — no en v1.** Los archivos planos no son el formato del estándar y amplían el escaneo. **Q21 —
con espacio.** `/skill <nombre>` es lo que el resolvedor ya entiende sin tocarlo.

**Deuda que abre la fase.** P31 (recarga en caliente), P32 (confianza de proyecto y activación
aprobada), P33 (protección del cuerpo en la compactación) y P34 (providers remotos, empaquetados y
scripts). Ninguna bloquea el uso actual y todas están anotadas con su palanca concreta.

## Cierre de la Fase 16: D233–D238

**D233 · El sandbox es un backend plugin detrás de `containment.confine`, no un puerto de host.** El
núcleo conserva el contrato, el punto de enforcement y el fallo cerrado; el backend vive en
`@rorqual/sandbox`, sin APIs de host, y el host lo monta. El `CommandRunner` sigue siendo el puerto
de ejecución: el backend transforma el spec y no lo ejecuta. Un backend que no pueda envolver no
cuenta como backend, y `PlatformCapabilities.sandbox` no cambia.

**D234 · bwrap en Linux; binarios del sistema, sin instalación ni bundle.** El probe es funcional,
corre una vez al arrancar y cachea el veredicto en la fuente de `RootOptions`; sin binario o sin
namespaces de usuario, los modos fallan cerrado. `RORQUAL_BWRAP` apunta a un binario fuera del
`PATH` y `--disable-userns` se activa solo si su propio probe pasa. Empaquetar el binario y el
fallback Landlock quedan en **P38**.

**D235 · La red queda fuera.** El sandbox no bloquea ni permite por host y el perfil no lleva
`--unshare-net`: el proceso conserva la red del host. La allowlist de `web` sigue siendo el canal
allowlisted del modelo, no una contención de procesos. **P35**.

**D236 · El reporte cubre efectos de archivo del harness y de los procesos hijos; no promete
in-process ni red.** `full` significa que lo que el modo promete sobre archivos se aplica a `fs` y a
cada proceso lanzado; `partial` queda para un backend que no cubra esa promesa; `none` sigue siendo
el único grado de `full`, y el núcleo lo impone sin consultar al plugin. La documentación dice que
artefactos in-process (D216) y red (**P35**) quedan fuera.

**D237 · Sin escalado por aprobación.** Una denegación del sandbox es terminal: no hay reintento más
ancho autorizado por `approval`. Cambiar de modo exige una sesión nueva o el modo del store.

**D238 · Sin helpers nativos.** No hay launcher Landlock ni ACL de Windows: ambos exigen un binario
por plataforma y un release que JSR no publica. Seatbelt usa el `sandbox-exec` del sistema y su
verificación es **P40**; el contrato no cambia si llegan los helpers.

**Q2 y Q3 quedan respondidas en el contrato.** `.git` es escribible con el resto de la raíz
`workspace-write` porque el backend es puro y no puede saber si existe; se documenta y el carveout
queda para una decisión posterior. `/tmp` es un `tmpfs` privado por proceso: las herramientas que
escriben temporales funcionan y lo que dejan no se ve en el host. **Q1** se mantiene como la matriz:
`read-only` necesita backend aunque no lance procesos.

**Deuda que abre la fase.** **P35** (red), **P36** (lecturas), **P37** (Windows), **P38**
(empaquetado y Landlock) y **P40** (Seatbelt funcional en macOS: perfil verificado, wire en los
hosts, smoke manual y Q4 sobre descendientes). **P39** (backend de contenedor) queda fuera de la
fase, con su estudio en [`mejoras/contenedores.md`](mejoras/contenedores.md). La red y las lecturas
siguen siendo la frontera del contenedor para trabajo hostil.

## Cierre documental — archivo del backlog (D239)

**D239 · El backlog se archiva y se reparte por frentes.** La comparación con otros harnesses queda
como evidencia histórica en `archive/`; el estado de cada mejora vive en este log; la deuda se
define en el plan o la nota que la abre y se registra con su `P`. Ninguna mejora nueva entra sin
ficha o nota de diseño, y ninguna deuda se sigue solo en un documento de trabajo que también acumula
historia. Las preguntas `Q` siguen la serie: Q1–Q21 están respondidas en el backlog archivado y en
este log; Q22–Q26 son las de PTC. Las preguntas del SDK usan `SDK-1`–`SDK-5` para no confundirse con
la serie `Q`; las de terminal, `T1`–`T5`.

## Etapa 27 — Fase 17. `fs` atómico, plugin-first y `apply_patch` (D240–D261)

**D240 · Tres módulos y la presentación donde estaba.** `fs.ts` conserva capacidad y servicio,
`fs-observation.ts` la política, `fs-tools.ts` las tools y `fs-local.ts` el backend; `tool-view.ts`
sigue sin conocer `fs`.

**D241 · La publicación atómica es del backend.** El puerto local usa temporal en el mismo
directorio, `syncData`, `link` para crear sin pisar y `rename` para reemplazar; el modo POSIX se
conserva; no se promete `fsync` del directorio; sin `link` la creación cae a comprobar ausencia y
renombrar, con la ventana documentada.

**D242 · Guarda por descriptor.** `readFile(path, maxBytes)` lee sobre el descriptor abierto y la
versión sale de esos bytes; el lock por `targetKey` sigue siendo la sección crítica.

**D243 · La observación es un plugin con tres hooks.** `fs/observed` es `serial`; las intenciones
son `waterfall`; sin decisión válida la mutación falla cerrada y un árbol sin política arranca.

**D244 · No hay segunda política.** `approval` sigue siendo el único seam; la capacidad conserva
`kind`, resumen y detalles.

**D245 · La contención de `fs` es del backend.** `read-only` es invariante; el backend confinado se
diseña en D258 y se implementa en P43; `shell` no cambia.

**D246 · Superficie nueva.** `make_dir`, `remove_path` (archivo o directorio vacío), `move_path`
(sin sobrescribir), `create_symlink` (extremos dentro de roots) y bytes; cada operación es una
feature y una familia de tools, y un feature ausente no registra la tool.

**D247 · Dos clases de aprobación.** `fs.write` para crear, reemplazar, editar, `mkdir`, symlink y
bytes; `fs.delete` para `remove_path` y el origen de `move_path`; un `kind` sin regla pregunta.

**D248 · §15 de la fase 10 sigue salvo el patch.** Entran `apply_patch` y su gramática; siguen fuera
la fusión de ediciones (P42) y un endpoint HTTP de diff.

**D249 · `shell` y `web` se revisan, no se tocan.** La allowlist y el modo quedan en P46; el
dictamen no cambia código.

**D250 · Compatibilidad.** Se conservan nombres, esquemas y semántica de las tools existentes; el
`.jsonl` no cambia de versión y solo gana el campo aditivo `toolResult` (D257).

**D251 · `fsBackend` inyectable.** La composición usa el backend inyectado o el local sobre
`fileSystem`; `fileSystem` deja de ser obligatorio y `pathPort` solo se exige con `shell`; el
contrato de plataforma no cambia.

**D252 · Features en el backend.** `FsFeatures` declara `write`/`bytes`/`dirs`/`move`/`links`, la
construcción valida la coherencia feature↔método y la composición monta solo las familias
declaradas.

**D253 · Base64 host-free.** El codificador vive en el núcleo (`base64.ts`), no en `btoa`/`atob`.

**D254 · Portabilidad comprobada con un backend remoto falso.** Un `FsBackend` en memoria sin
`realPath`, directorios, symlinks ni `rename` monta solo lectura, escritura, bytes y patch, y la
guarda por versión opaca funciona.

**D255 · El patch de Codex con la guarda de Rorqual.** Parser tolerante (espacios y heredoc),
rechazo de `Environment ID`, matching con unicidad obligatoria, `Add` sin pisar ni crear padres,
`Delete` solo archivos, `Move to:` sin sobrescribir, pre-validación completa, aplicación secuencial
y `partial` sin rollback; límites de archivos y bytes.

**D256 · Una sola aprobación `fs.patch`.** El input es `{ files }` y los detalles llevan el diff
acotado por archivo; la clase es propia para que nadie apruebe parches por accidente.

**D257 · El resultado del modelo se separa del diff.** `ToolDefinition.modelResult` proyecta lo que
ve el modelo; el mensaje `tool` guarda el resultado completo en `toolResult`, que es metadato de UI
y no viaja al proveedor; ACP, CLI y cliente web lo leen con caída al contenido.

**D258 · La contención de `fs` es un backend confinado (P43).** Modo por llamada, `read-only`
terminal sin escalado por aprobación, lecturas acotadas a roots, sin temporales fuera del workspace
y la marca `[sandbox: …]`; el diseño queda cerrado, la implementación en P43.

**D259 · P41 se retira.** El formateador es una autoextensión sobre los hooks de escritura; no es
deuda del núcleo.

**D260 · La base de la edición es la lectura que aprueba.** `edit_file` y los `Update` del patch
usan la lectura de la misma llamada; la observación solo habilita y `rebased` informa el cambio
externo. La fusión sigue en P42.

**D261 · P46 rediseñada.** `shell` pierde la allowlist del provider y la puerta pasa a contención +
aprobación; `web` conserva hosts hasta P35; la allowlist que quiera un usuario es una política de
`approval` de una autoextensión.

**Verificación.** `deno task verify` en 0 con el código de salida real; la suite vigente es **1320**
pruebas en Deno y el contrato de plataforma cubre la publicación atómica, los bytes, los
directorios, el rename y el symlink en los tres runtimes. Los tests nuevos incluyen el backend
remoto falso, el patch con fixtures de Codex y la proyección del resultado.

**Deuda.** P13 y P14 quedan cerradas; P41 se retira. Se abren **P42** (fusión de tres vías y
re-aprobación), **P43** (backend `fs` confinado con D258), **P44** (DACL y symlinks en Windows),
**P45** (borrado recursivo), **P46** (`shell`/`web` con D261), **P47** (backends R2/OPFS) y **P48**
(plataforma Workers y sesiones durables). La tabla de navegación de arriba apunta el detalle al plan
archivado.

## Etapa 28 — M17b se separa del REPL y de la TUI (D262)

**D262 · M17b se reclasifica.** S1/S2 son un plan de extensión de M17, no una fase; S3/S4 son una
propuesta de TUI. El REPL conserva el contrato línea entra, línea sale; la TUI sería un modo propio,
no un flag. P16 deja de ser la bolsa de la TUI.

**Validación.** Solo documentación: no cambia código, contratos, formato de sesión ni tests. No se
ejecuta `deno task verify`; se comprueba que no quedan enlaces a `superficie-terminal.md` y que
`git diff --check` está limpio.

## Etapa 29 — M17b: cola de entrada y comandos de consulta (D263)

**D263 · Cola en la CLI y dos consultas.** Sin `steer` ni inbox durable: exigen cambiar el formato
de sesión y el contrato de runs, y la cola es corrección del REPL, no del run. `/export` se
descarta: a `stdout` no aporta sobre `/history` y escribir un archivo es un feature que hoy nadie
necesita.

**Validación.** `deno task check`, `deno task test` (**1325**; cinco pruebas nuevas: tres de cola en
[`input-queue.test.ts`](../rorqual/tests/input-queue.test.ts) y dos de comandos en
[`cli-commands.test.ts`](../rorqual/tests/cli-commands.test.ts)) y `deno fmt`/`deno lint` limpios.
No cambia el loop del agente, el formato de sesión ni el cliente web; la paridad de la salida no
interactiva con una línea sigue en verde.

## Etapa 30 — D264. Los ejemplos no son capacidades

**D264 · Los ejemplos no son capacidades.** Un ejemplo de `examples/` no entra en `verify`, no se
importa desde la suite del producto y no se documenta como una capacidad. El contrato que ejercita
se prueba con un fixture.

**Autoría por el agente.** La prueba de que la extensión no exige un autor humano se añade en
[`extension-deploy.test.ts`](../rorqual/tests/extension-deploy.test.ts#L989): el modelo escribe el
fuente, llama `build_extension`, recibe el manifiesto, llama `install_extension` y el artefacto
queda montado y ejecutable tras la recarga.

**Validación.** `deno task check` en 0; `deno task test` con **1326** pruebas en Deno;
`deno task check:examples` en 0; `deno fmt --check` y `deno lint` limpios en los archivos de código
tocados. No cambia el contrato de modos, el formato de sesión ni el producto: el único cambio de
comportamiento es que la suite deja de importar el ejemplo.

## Etapa 33 — Proveedores de modelo: decisiones (D265–D281)

**D265 · Núcleo sin protocolos.** El kernel aporta registros, transporte, catálogo, caché y
resolución; ningún dialecto ni proveedor concreto.

**D266 · Un plugin por proveedor.** `llm-openai` y `llm-openrouter` como paquetes; cada uno aporta
dialecto, ruta, catálogo y `connect`. (D313 lo reemplaza: un solo `@rorqual/providers` con un
subpath por proveedor.)

**D267 · Dialectos base y dialecto de OpenRouter.** `openai-chat`/`openai-responses` base;
`openrouter-chat` propio porque el sobre difiere del compatible.

**D268 · Ref sin eje de variantes.** `ModelRef { provider, model }` con string exacto; sin
`variant`.

**D269 · Variantes de OpenRouter.** Catálogo = entradas propias (también las deprecadas); ruteo =
sufijos validados; presets = string opaco con advertencia.

**D270 · Catálogo.** Snapshot pineado + `connect` explícito + `on-connect` opt-in; models.dev como
fallback campo a campo.

**D271 · Selección de dialecto.** Chat por defecto; responses si el modelo lo permite o lo exige;
`--dialect` explícito; sin fallback silencioso.

**D272 · Procedencia y transcript.** Modelo, dialecto, proveedor servido, tier de servicio, hash de
catálogo y replay en el `.jsonl`; cabecera en su primera versión.

**D273 · Presets.** Aceptados como opacos; no se inspeccionan sin management key; se documenta que
pueden traer tools que se unen a los del request.

**D274 · Nivel 3.** Plugins de proceso y artefactos con transporte de mismo origen; duplicados
fallan; aprobación con red.

**D275 · El contrato lleva la elección.** `LlmRequest` gana `model?: ModelRef` y la raíz monta
`models`, no `llm`: `RootOptions.models` reemplaza `RootOptions.llm`. La sesión monta un `llm` atado
a su ref que rellena `model` cuando el consumidor no lo pone y proyecta `LlmModelInfo`, así que el
agente, la compactación, el subagente y el medidor no cambian de firma. Es la forma de DSH —servicio
neutral en el proceso, selección como dato— con la diferencia de que Rorqual ata la ref por sesión
para no tocar a los consumidores. `--provider`, `--model` y `--dialect` son flags raíz y viajan en
`Selection.root.llm`.

**D276 · Perfil v3 y sesión v7, sin migración.** El perfil gana `llm: { provider, model }` de primer
nivel y sube a v3; la cabecera de sesión sube a v7 con `model` y `catalog`. `.rorqual` se puede
descartar, así que no hay lectores de v2 ni de v6 ni código de migración.

**D277 · Una sola fuente de metadata.** `ModelInfo` (ref, ventana, salida máxima, endpoints,
parámetros, procedencia) es la fuente; `llm.model` es su proyección —`name` y `contextWindow`— y
`maxOutput` no se duplica en `LlmModelInfo`.

**D278 · La credencial falla al usar.** `CredentialRef` es una lista de variables resueltas en
orden; sin ninguna, la llamada falla con `missing_credential` nombrando todas. La ruta queda
registrada y el catálogo navegable. Reabrir una sesión cuyo plugin no está montado lee el historial
y falla al correr, no al abrir.

**D279 · `providers` es un comando, no un modo.** `rorqual providers list` y
`rorqual providers connect <id>` antes del modo, con posicionales acotados a los comandos: la regla
de `ask` —sin posicionales— queda acotada a los modos, y `ask` se ajusta a D275. La superficie no
escribe: `models.connect(id)` baja, valida y persiste en `llm.cache`; si la red o el esquema fallan,
conserva el snapshot y no hay escritura parcial.

**D280 · El transporte no reintenta.** Timeout, abort, framing y una línea de auditoría por petición
—ruta, origen, modelo, estado— sin cuerpo y sin aprobación por llamada, porque la ruta la elige el
operador. El reintento queda como capacidad aparte (P56). Es lo que hace DSH: su servicio nunca
re-ejecuta.

**D281 · Credenciales guardadas.** `CredentialRef` es `{ store?, file?, env? }` y se resuelve en ese
orden; un valor vacío cuenta como ausente. El almacén vive en `<home>/credentials.json`, con `0600`
y escritura atómica, y nunca en el workspace. `rorqual providers login <ruta>` pide el secreto sin
eco y `providers logout` lo borra; `providers list` y `--show` dicen si está configurada, de dónde
viene y si es escribible, nunca el valor. El almacén no es un servicio del árbol: lo recibe `models`
desde el host y lo usa el transporte, así que ningún artefacto puede inyectarlo. Keychain del SO y
OAuth quedan para P57. Es la forma de DSH —refs por nombre, el valor guardado gana sobre el entorno,
`describe` sin valores— sin heredar su almacén de configuración.

**Dos correcciones que salieron de mirar DSH.** La credencial no puede fallar al montar: DSH
registra la ruta, deja el catálogo navegable y falla en la llamada con `MISSING_CREDENTIAL`. Y el
reintento no pertenece al transporte: DSH lo aísla en un paquete y lo ata al punto de fallo del paso
del agente. Las dos entraron en D278 y D280.

**Lo que se rompe a propósito.** `RootOptions.llm`, el `llm` ambiental fuera de una sesión, el `ask`
que lo usaba, los tres hosts, los ejemplos y las pruebas con `llm` falso. Se ajustan a `models` en
M0a con el ayudante `staticModels`; ninguna de esas roturas es accidental: son el precio de que la
petición pueda elegir.

**Deuda.** Se abren **P50** (Anthropic, Google y Bedrock), **P51** (contenido multimodal y sesión
v8), **P52** (host de perfil en `repl` y `acp`), **P53** (inspección de presets con management key),
**P54** (replay de razonamiento para Anthropic y Gemini), **P55** (coste por sesión), **P56**
(reintento como capacidad) y **P57** (keychain del SO y OAuth para credenciales).

**Validación.** Solo documentación: no cambia código, contratos, formato de sesión ni pruebas. No se
ejecuta `deno task verify`; se comprueba que los enlaces de [`proveedores.md`](proveedores.md)
resuelven, que no quedan referencias a D233–D242 salvo la nota de numeración y que
[`README.md`](README.md) registra la nota y las decisiones nuevas.

## Etapa 40 — M3: `llm-openrouter` y el turno en el transcript

**D282 · `--routing` es azúcar de línea de comandos.** Agrega sufijos al string exacto de `--model`
y no se persiste como campo aparte; el lanzador solo compone y el plugin valida el conjunto cerrado
(D269). `--routing` sin `--model` es error de uso.

**D283 · El transcript sella cada turno.** `LlmResponse.served` lo aporta el dialecto (proveedor
servido, tier, coste, generación); el resolutor lo sella en `LlmResponse.turn` con la ref pedida y
el dialecto, y el loop lo copia a `Message.turn`. Ausente es «no reportado», nunca cero; el coste no
se recalcula con una tabla (P55).

**D284 · El plugin puede resolver sin entrada.** `ModelCatalogSource.entryFor` devuelve `undefined`
para un string que el plugin acepta sin metadata —un preset opaco— y `warnings(model)` aporta avisos
que no cambian la resolución (`:online`, `:thinking`, `:extended`, presets). Sin esa vía, un preset
fallaría con `unknown_model`; una variante de catálogo ausente sigue fallando cerrada.

## Etapa 41 — M4a: `llm-google` y el dialecto nativo de Gemini

**D285 · Sin id de tool call en Gemini.** **Retirada por D302.** El dialecto usa el `id` del modelo
cuando viene y si no sintetiza `gcall_<n>`; el `functionResponse` se empareja por `name`.
Interactions siempre entrega `id` y la retira.

**D286 · Razonamiento fuera de v1 en M4.** `anthropic-messages` envía
`thinking: { type: "disabled" }` salvo override y no produce sobre de replay (P54). Google sale de
esta decisión con D302: sus pasos `thought` sí viajan en un sobre.

## Etapa 42 — M4b: `llm-anthropic` y el cierre de M4

**D287 · Bedrock entra por gateway.** La ruta `openai-compatible` contra un gateway cubre Bedrock en
v1; el paquete nativo con SigV4 y `aws-eventstream` queda en P50 y no se promete. Cierra la
contradicción entre §10 y la deuda P50.

## Prototipo A2UI — contrato fijado (D288)

**D288 · A2UI deja de ser una idea no comprometida: hay prototipo y contrato.** D204, D206 y D220
cerraron el nivel 3 sin A2UI y siguen vigentes: el prototipo no reabre ese plan. Lo que cambia es
que el camino paralelo deja de estar sin fecha: tiene contrato de datos, catálogo y cortes, y los
documentos que lo llamaban «no comprometida» ahora apuntan a él.

**El contrato se revisó contra la especificación v1.0 antes de aceptarlo.** El primer borrador
inventaba un sobre propio (`type` + campos) y una forma de nodo anidada. La revisión de los esquemas
oficiales lo corrigió: sobre `{ version: "1.0", <tipo>: { … } }` con una sola clave; componente
`{ id, component, …props }` con `child`/`children` por referencia y `root` obligatorio sobre el
`Surface` implícito; `@path`/`@call` con `args` objeto; `action.event`/`action.functionCall` y
mensaje `action` con `sourceComponentId`, `timestamp` y `context`; `error` con los códigos de la
especificación; catálogo como documento `catalog_definition.json`; `sendDataModel` en la metadata
(`a2uiRendererDataModel`). La tabla de conformidad de `docs/a2ui/prototipo.md` §3 separa lo que
cumple, el subconjunto que no se implementa y lo que es capa de producto o de transporte.

**Lo que es nuestro y no pretende ser protocolo.** El congelado y el snapshot (`uiSnapshot`, campo
aditivo del mensaje `user`), la tool `render_ui` con el resultado por `toolResult` (D257), la
aprobación de las acciones que resuelven a una tool, el límite de superficies y el catálogo único
por superficie. El RPC de funciones v1.0 queda fuera del prototipo y se rechaza con un código
genérico, no se ignora.

**El renderer elegido es vanilla.** Se descartó Lit para el prototipo por encaje con el cliente
actual —sin bundler, CSP de mismo origen y manifiesto de assets— y porque el catálogo mínimo no pide
componentes ricos. Lit queda como escape si el prototipo no cubre el catálogo o la accesibilidad
base, y solo con build aislado.

**Documentación.** El README raíz, `docs/README.md`, `docs/a2ui/README.md` y la nota giran a
«prototipo en curso»; `nivel-3.md`, `niveles-plugin-first.md`, `serve-plugin-first.md` y
`mejoras/modo-tui.md` ganan el puntero sin reescribir N3-6 ni D204/D206/D220.
`cliente-web-borrador.md` y este log quedan como histórico: la decisión nueva es esta.

**Sin código todavía.** El corte 1 fue la revisión del contrato. El siguiente corte es el núcleo
puro y el renderer vanilla con fixture; la puerta es una superficie inline, actualización sin
remontar, congelado y rechazo visible.

## Composición `a2ui` de primera parte (D289)

**D289 · A2UI es una composición de primera parte, en paralelo al modo `web`.** D288 abrió el
prototipo; al revisar el encaje se corrige la figura: no es una capacidad de `web` ni un artefacto
`mount: "mode"`. El modo vive en `launcher/src/modes/a2ui.ts`, se registra en `defaultModes`, sirve
su cliente en `web/a2ui/` y sus rutas son `/` → `/a2ui/` y `/a2ui/catalog.json`. El modo `web` no se
toca: conserva su cliente, su fallback y su tabla de assets.

**Por qué no un artefacto.** Un modo artefacto no puede importar `@rorqual/harness`; A2UI necesita
el carrier, las rutas de sesión, SSE y aprobaciones. Reimplementarlo dentro del artefacto o abrir
una costura «web como servicio» es un proyecto, no un empaquetado; además el artefacto se instala,
se aprueba y se activa en el arranque siguiente, sin HMR, y corre con el privilegio del proceso.
Queda para cuando el modo esté estable y exista esa costura.

**Cliente y assets.** El cliente es `web/a2ui/`, con su shell y el núcleo puro en
`web/a2ui/lib/a2ui/`; los assets se sirven por el puerto compartido con rutas `/a2ui/…` y el modo
`web` no cambia. `assetsUiComponent` gana un `fallback` opcional (`/a2ui/`) para que una ruta de SPA
desconocida no sirva el cliente del modo `web`. La raíz del modo redirige al shell para que el
enlace de lanzamiento aterrice en el cliente correcto.

**Estado.** El catálogo v1 y el núcleo puro están implementados y probados; el cliente del modo
sirve su shell y compila el catálogo. El renderer de superficies es el corte siguiente.

**Validación.** `deno check launcher/mod.ts`, `deno lint`, `deno task test` (1512) y
`deno task test:node` (1512) en 0. La prueba del modo cubre la redirección de la raíz, el shell, el
catálogo y el fallback de SPA.

## Modos `web-basic` y `web-a2ui`; assets en `web/basic/` (D290)

**D290 · Los modos de cliente se llaman `web-basic` y `web-a2ui`, y los assets del básico viven en
`web/basic/`.** El renombre separa la familia web y deja un árbol de assets por cliente:
`web/basic/` para el cliente clásico y `web/a2ui/` para el A2UI. Las rutas públicas no cambian: `/`
para el básico y `/a2ui/` para el A2UI.

**Contrato.** `webComposition` pasa a `webBasicComposition` (`launcher/src/modes/web-basic.ts`) y
`a2uiComposition` a `webA2uiComposition` (`launcher/src/modes/web-a2ui.ts`); `defaultModes` registra
`web-basic` y `web-a2ui`. El comportamiento de D179–D181 no cambia: el modo básico conserva su
cliente, su fallback y su tabla; el A2UI añade su shell, su redirección de raíz y su catálogo.

**Assets.** La tabla compartida mueve los archivos del básico a `basic/…` y deja los del A2UI en
`a2ui/…`; las rutas públicas son las mismas. Los hosts Deno y Bun actualizan sus imports de texto y
el host Node sigue leyendo por el catálogo; el smoke del cliente básico sigue pasando.

**Documentación.** Los documentos vivos pasan a `web-basic`/`web-a2ui` y a `web/basic/`; D289 queda
como registro de la decisión de la composición y este `D290` corrige los nombres. El histórico
—`archive/` y las etapas anteriores del log— no se reescribe.

**Validación.** `deno check` de entrypoints, `deno lint`, `deno task test` (1512) y `test:node`
(1512), `test:modes:deno/node/bun` (21/21) y `deno task smoke:web` en 0. La tabla de assets de los
tres hosts se comprobó con `/`, `/app.js` y `/a2ui/`.

## Prototipo A2UI — el renderer vanilla cierra el corte 2 (D291, D292)

**D291 · El corte 2 se cierra con un renderer vanilla, el fixture y los cinco temas.** D289 había
dejado el cliente sirviendo el catálogo con un esqueleto; faltaba lo que la puerta del corte pedía:
una superficie inline que se actualice sin remontar, se congele y rechace con el `error` estándar.
El renderer vive en `web/a2ui/lib/a2ui/renderer.js` y la reconciliación es **por instancia** —`id` +
`scope` + índice—, no por componente: una plantilla repite el mismo componente por item y cada copia
conserva su elemento, su foco y su texto en curso. Antes de tocar el DOM se resuelven bindings,
funciones y `@checks`; un fallo se pinta como bloque con código y `path` y no deja la superficie a
medias. Solo se recrea lo que cambia de forma (el `variant` de un `Text`, el `axis` de un `Divider`,
una entrada que pasa a `longText`), y el foco y el cursor se capturan y restauran en cada pasada.

**Las funciones del catálogo ya existen.** `functions.js` implementa `formatString`,
`formatCurrency`, `formatDate`, `formatNumber`, `required` y `email`, tal como las declara el
catálogo v1. `formatString` resuelve su plantilla `${…}` por dentro —paths absolutos y relativos,
llamadas con argumentos con nombre y `@index`—, así que `binding.js` pasa el contexto de evaluación
como segundo argumento a las funciones. La coerción de `validationResult` a booleano queda en un
solo lugar (`coerceBoolean`).

**Fixture y temas.** `fixture.js` usa los trece componentes del catálogo —tarjeta de pedido con
badge, key-value, campos, casilla, slider, select, lista con plantilla y `@index`, botones y nota— y
la prueba lo aplica al store real, así que no puede desviarse del contrato en silencio. El cliente
gana el shell de transcript, los controles de verificación y la trayectoria; `themes.css` es la
copia servida del contrato v2, congelado en `web/` porque el cliente se sirve sin bundler. La copia
no se confiaba a la memoria: `deno task check:themes` comparaba byte a byte con el generador y
comprobaba los cinco temas por modo; la tarea se retiró con el generador y el contrato vigente vive
en la [especificación del kit](a2ui/kit.md).

**El cliente todavía no recibe superficies del agente.** El corte 2 se verifica con el fixture; la
tool `render_ui`, el canal por `toolResult` y el SSE de superficies son el corte 3. El congelado y
el snapshot ya son los definitivos: al disparar una `action.event`, el renderer pone `inert` y el
cliente captura `createSnapshot` en el mensaje del turno, con `userMessage` y `context` resueltos.

**D292 · El store de superficies es dueño de una copia.** Al probar «Reiniciar fixture» apareció que
el store aliasaba el `dataModel` del `createSurface`: un `updateDataModel` local mutaba el mensaje
de origen y volver a aplicar el mismo fixture traía el texto escrito. El contrato necesita que
reenviar mensajes —recarga, fork, snapshot— reproduzca la superficie original, así que
`createSurface`, `updateComponents` y `updateDataModel` copian en profundidad lo que reciben. Es
aditivo para el protocolo y hay una prueba que lo fija.

**Validación.** `deno task check`, `deno task check:themes`, `deno task test` (1520) y `test:node`
(1520) en 0; `test:modes:deno/node/bun` (21/21) y `deno task smoke:web` en 0. Los archivos tocados
pasan `deno fmt --check` y `deno lint`; el repo conserva deuda previa de formato en `docs/` y dos
avisos de `deno lint` en `rorqual/tests`, ajenos a este cambio. La puerta del corte se comprobó
además en Chromium headless por CDP contra el cliente servido: superficie dibujada con el kit, input
que escribe el data model, `updateDataModel` + `updateComponents` sin remontar la tarjeta, foco y
cursor conservados y texto en curso intacto, `action.event` congelada e inerte con snapshot
(`catalogId`, `orderId` y `refund` resueltos), rechazo `VALIDATION_FAILED` con
`/components/3/component`, reinicio que descongela y redibuja, los cinco temas en claro y oscuro con
sus tokens, y cero errores de consola.

## Prototipo A2UI — `render_ui` y el cliente real (corte 3, D293, D294)

**D293 · `render_ui` es una tool de la composición `a2ui`, y el prompt sale del catálogo.** El canal
del corte 3 dejó de ser un fixture: el modelo manda el wrapper oficial `{ "messages": [ … ] }` a una
tool del host. La tool vive en `launcher/src/a2ui/tool.ts` y se registra en un componente de sesión,
así que el store de superficies es de la sesión y su límite de cuatro superficies no se comparte
entre conversaciones. La composición `a2ui` envuelve `capabilities` y monta `render-ui` antes del
agente; el perfil sembrado `a2ui` es el implícito de `web-a2ui`, y los tres arneses registran la
entrada. Sin esa entrada el perfil cae al árbol mínimo y el cliente no recibe superficies: el fallo
es visible, no silencioso.

El prompt no es una copia del JSON del catálogo a mano: `launcher/src/a2ui/prompt.ts` lo deriva del
documento —instrucciones, componentes con props, funciones y un ejemplo— y la suite aplica el
ejemplo al store real, así que el catálogo y el prompt no pueden separarse. El ejemplo son 6 KB por
descripción de tool, no por turno. La tool valida el lote con el mismo núcleo puro que usa el
renderer y devuelve `{ messages }` como `toolResult`; la proyección al modelo es una línea por
superficie tocada. Un lote rechazado devuelve `{ error: { code, path, message } }`, no una
excepción, para que el modelo corrija. `applyAll` pasa a ser **atómico** y conserva la identidad de
las superficies existentes: reenviar el historial no puede dejar una superficie a medias ni
remontarla.

**D294 · El cliente `web-a2ui` es una conversación real que reconstruye el historial.** La shell del
corte 2 se sustituye por un cliente de sesión: crea o reanuda una sesión (localStorage), consume
`run.message` y los deltas por SSE, pinta markdown y tool calls, y dibuja las superficies del
`toolResult` de `render_ui` en el bloque que las creó. Una llamada posterior que actualiza la misma
superficie re-renderiza el bloque original en su sitio, no lo duplica. Al recargar, recorre los
mensajes guardados, vuelve a aplicar cada `toolResult.messages` y reconstruye la superficie una sola
vez; un mensaje `user` con `uiSnapshot` se pinta congelado desde su snapshot. Una acción de la
superficie la congela con su snapshot local (data model incluido) y deja un registro visible en el
transcript; enviarla al agente con su tool call y su aprobación es el corte 4.

El cliente comparte la capa de transporte y transcript de `web-basic` por URL (`/lib/api.js`,
`/lib/sse.js`, `/lib/streaming.js`, `/lib/run-state.js`, `/lib/markdown.js`, `/lib/approval.js`):
son módulos genéricos y estables, y duplicarlos habría creado dos clientes que se separan. Lo propio
de A2UI —catálogo, store, renderer, temas, transcripción con superficies— vive en `web/a2ui/`.

**Validación.** `deno task check`, `check:no-host`, `check:themes`, `test` (1528) y `test:node`
(1528) en 0; `test:modes:deno/node/bun` (21/21) y `smoke:web` en 0. La suite nueva cubre prompt,
tool, proyección, estado entre llamadas, rechazo atómico, composición, perfil sembrado y la
atomicidad del store. El corte se comprobó de extremo a extremo en Chromium headless por CDP con un
stub de Chat Completions: el cliente pide una superficie, el stub responde `render_ui`, el host
ejecuta la tool, el SSE entrega el `toolResult` y la superficie se dibuja inline; tras recargar, la
misma sesión reconstruye una sola superficie desde el historial; una acción la congela e incluye el
data model local en el snapshot; cero errores de consola. El `.jsonl` conserva el mensaje `tool` con
`toolResult.messages` y la proyección en `content`.

## Prototipo A2UI — la acción de superficie (corte 4, D295)

**D295 · La acción de una superficie vuelve al host y resuelve a tool o a turno.** El corte 3 dejó
la superficie congelada con su snapshot local y el envío pendiente. El corte 4 cierra el camino: el
cliente manda al host el mensaje `action` de A2UI y el host decide. La regla del prototipo es
determinista: si `action.event.name` es el nombre de una tool registrada en la sesión, se ejecuta
directo, sin modelo y con la aprobación del perfil; si no, la acción abre un turno con el
`userMessage` y el `context` resuelto y el agente elige la tool. No hay una tercera vía: el RPC de
funciones de v1.0 sigue fuera, así que la función del catálogo que resuelve a una tool no existe en
el prototipo; el camino directo es el nombre del evento.

**La superficie no gana un régimen de confianza.** La acción se resuelve desde la superficie viva
del host, no desde el payload: una superficie o un componente que el host no tiene se rechazan con
`409` y una acción que no es la declarada por el componente, con `400`. El `context` ya viene
resuelto por el renderer con el data model vivo (incluido lo que la persona escribió) y es la
entrada de la tool. El call entra por el mismo `tools.execute` que una llamada del agente y pasa por
la misma política de aprobación; la tarjeta muestra el `kind`, el `summary`, los detalles y el
origen —superficie, componente y acción—, que el cliente pinta porque es quien la disparó. Los
valores del `context` son los que la persona ve y edita: el host valida la acción y el componente,
no reescribe los argumentos, y la aprobación enseña los que la tool recibiría.

**`RunManager.invokeTool` es la pieza del núcleo.** Un run cuyo cuerpo no es el modelo sino un tool
call apuntado por un llamador externo: abre la sesión, toma el lease, publica `run.started`, apunta
`user` + `assistant(toolCalls)` + `tool` en el transcript, ejecuta con la política y publica
`run.completed`/`run.settled`. Los eventos, la cancelación y el cupo son los mismos que `start`; el
turno siguiente del modelo ve el par `assistant`/`tool` como cualquier otro. La ejecución y la
proyección se comparten con el agente en `executeToolCall`, así que `modelResult` y `toolResult`
(D257) no pueden divergir entre los dos caminos.

**La ruta vive en el modo, no en el arnés.** `POST /a2ui/sessions/:id/actions` la registra la
composición `web-a2ui` (`launcher/src/a2ui/routes.ts`) y la decisión está en `actions.ts`, separada
del socket para poder probarla: `readActionMessage` valida el sobre `{ version, action }` contra
`renderer_to_agent.json`, `dispatchAction` resuelve y elige, `composeActionInput` escribe el turno.
El cuerpo se acota a 64 KB. El store de superficies del host se publica como servicio `a2ui`
(`A2uiSurfaces.actionOf`) y se reconstruye del historial al montar la sesión (`replaySurfaces`): la
resolución no depende de que este proceso haya dibujado la superficie. Con eso se cierra la pregunta
abierta §7.5 del contrato, y la §7.4 se decide como **estructural**: vendorizar los cuatro esquemas
oficiales y un validador JSON Schema no cambia lo que el prototipo decide.

**El cliente envía y pinta el turno.** `onAction` captura el snapshot, manda la acción con
`POST /a2ui/sessions/:id/actions`, deja el run en curso y, cuando llega el `user` del turno por SSE,
lo pinta como bloque de acción con la superficie congelada en lugar de como texto del composer. La
tarjeta de aprobación gana el origen y la trayectoria registra el envío, el tool call pendiente, el
camino (tool directa o turno), la decisión y el resultado. Un POST rechazado deja un bloque visible
con el motivo y la superficie sigue congelada: no hay un no-op silencioso.

**Lo que el corte 4 no hace.** El congelado no sobrevive a la recarga: la superficie se reconstruye
viva desde el historial y el turno se ve como el texto compuesto de la acción; persistir el snapshot
en `Message.uiSnapshot` y resolverlo para el reenvío `@ui:` es el corte 5.

**Validación.** `deno task check`, `check:no-host`, `check:themes`, `test` (1539) y `test:node`
(1539) en 0; `test:modes:deno` (21/21) en 0. Nuevas:
[`run-invoke.test.ts`](../rorqual/tests/run-invoke.test.ts) cubre el turno externo, la aprobación
concedida y denegada, el error de una tool inexistente y los eventos del run;
[`a2ui.test.ts`](../launcher/tests/a2ui.test.ts) cubre la lectura y el rechazo del mensaje de
acción, la composición del turno, la resolución contra la superficie viva, el replay del historial y
la decisión tool/turno. El corte se comprobó además contra el host servido con un stub de Chat
Completions: por HTTP (superficie desconocida 409, acción no declarada 400, tool directa con
aprobación y archivo escrito, superficie resuelta tras el turno y turno con el contexto en la
entrada), y en Chromium headless por CDP (congelado con el data model local, tarjeta con origen,
permitir una vez, chip y resultado, trayectoria completa, recarga con el turno y el par tool, acción
sin tool que abre turno y ninguna aprobación, cero errores de consola).

## Prototipo A2UI — el snapshot congelado y el recibo de la acción (corte 5, D296)

**D296 · El snapshot congelado viaja con la acción y se persiste; el congelado se pinta en su
sitio.** El corte 4 congelaba la superficie y la pintaba en el turno, pero al recargar el turno se
veía como el texto compuesto y la superficie volvía viva: el congelado no sobrevivía. El corte 5
cierra la persistencia y deja el reenvío `@ui:` diferido en el cliente.

**El snapshot es metadato del cliente, no contenido del modelo.** Viaja dentro del mensaje `action`
(`action.uiSnapshot`) y el host lo recompone con `surfaceOfSnapshot` y el **mismo validador del
store** (`validateComponents` y `validateSurface`): exige `surfaceId`, `catalogId`, `tree`,
`dataModel` y `frozenBy`, que `surfaceId`, `frozenBy.name`, `frozenBy.componentId` y `frozenBy.via`
coincidan con la acción, que cada componente y cada prop existan en el catálogo y que el snapshot no
pase de 64 KB. El cuerpo de la acción que lo transporta —sobre y escapes incluidos— tiene su propio
tope de 96 KB, para que el sobre no convierta un snapshot legal en un cuerpo rechazado. Un snapshot
inventado, corrupto o desmedido se rechaza con `VALIDATION_FAILED` y `path`, o con
`payload_too_large`; el arnés repite el tope del snapshot antes de abrir el run, así que un `.jsonl`
no puede crecer por esta vía. El host lo escribe como campo aditivo del mensaje `user` que abre el
turno, por los dos caminos del run manager: `invokeTool` y `start`. `Message.uiSnapshot` es
opcional, no hay entrada nueva ni cambio de versión de sesión, y el turno que ve el modelo sigue
siendo el texto compuesto. Al recargar, el cliente aplica el snapshot a la superficie original, que
queda inerte bajo una capa gris; el turno de la acción se pinta como un recibo compacto —acción,
mensaje y contexto— y no como una segunda copia de la superficie.

**El reenvío `@ui:` queda diferido.** La tool `read_ui` y el snapshot persistido siguen en el host
para reabrirlo en una versión futura: busca el último snapshot de una superficie y devuelve el
snapshot más una proyección textual (`toText`), no un volcado JSON. En esta versión el cliente no
ofrece «Reenviar» ni chip, y el modelo no recibe la instrucción de `@ui:`. `toText` deja de lanzar
cuando un `@call` no resuelve: un componente que el cliente no puede evaluar no vacía la proyección.

**Revisión del corte.** La primera versión persistía el snapshot solo en `invokeTool`; el turno del
agente lo validaba y lo descartaba, así que una acción sin tool perdía el congelado al recargar.
`AgentRunOptions` y el ciclo del agente ganan el campo opcional `uiSnapshot`, que se apunta en el
`user` del turno sin interpretarlo, y `start` lo pasa. La validación del snapshot reutiliza el
validador del store (antes solo comprobaba tipos y grafo), el cuerpo de la acción tiene su
presupuesto propio y el cliente mide el cuerpo completo antes de mandarlo. La misma revisión
encontró que `snapshot.js` no estaba declarado en el catálogo de assets: el cliente pedía el módulo
y recibía el shell. Se añadió a `ASSET_ENTRIES` y a las tablas de Deno y Bun; el smoke ahora
resuelve también los imports absolutos del cliente A2UI —el punto ciego que dejó pasar el fallo— y
la CDP lo cubre.

**Ajuste de producto.** El pie «Reenviar @ui:» y el chip del composer se retiraron: confundían
«enviar la acción» con «referenciar un snapshot congelado» y ofrecían una referencia sobre
superficies que todavía no tenían snapshot. La superficie original se congela en su sitio con una
capa gris translúcida y el turno de la acción muestra un recibo compacto —nombre, `userMessage` y
contexto resuelto— en vez de duplicar la superficie. El `uiSnapshot` y la tool `read_ui` se
conservan para reabrir el reenvío en otra versión; el cliente ya no lo expone y el prompt no lo
anuncia.

**Validación.** `deno task check`, `check:no-host`, `check:themes`, `lint`, `test` (1554),
`test:node` (1554) y `smoke:web` en 0. Nuevas:
[`a2ui-renderer.test.ts`](../web/tests/a2ui-renderer.test.ts) cubre la recomposición y la validación
del snapshot con su `path`, incluidas props no declaradas, `@catalogId` y `dataModel` ausente, el
tope de bytes y `toText` sin funciones; [`a2ui.test.ts`](../launcher/tests/a2ui.test.ts) cubre la
acción con y sin snapshot, los snapshots inválidos —incluidos `frozenBy.componentId` y
`frozenBy.via`—, `snapshotIn`/`snapshotIds` y `read_ui` con su esquema estricto;
[`run-invoke.test.ts`](../rorqual/tests/run-invoke.test.ts) cubre `start` e `invokeTool` escribiendo
`uiSnapshot` y el rechazo por tamaño sin abrir el run;
[`session-format.test.ts`](../rorqual/tests/session-format.test.ts) cubre el viaje del `uiSnapshot`
en el `.jsonl` y su rechazo en un mensaje que no es `user`. El corte se comprobó además contra el
host servido con un stub de Chat Completions y Chromium headless por CDP, 21 comprobaciones en
verde: el mensaje `user` guarda el snapshot con el data model que escribió la persona y `frozenBy`,
el texto del turno no arrastra el árbol, tras recargar la superficie original queda congelada bajo
la capa gris y el turno muestra el recibo sin duplicar la superficie, no hay botón «Reenviar» ni
chip y cero errores de consola.

## Ajustes y temas del kit en `web-basic` (D297)

**D297 · El modelo sale del alta y vive en Ajustes; el cliente básico adopta el kit de A2UI.** El
alta de sesión había ganado un selector de proveedor/modelo con una lista de ids agregados a mano.
La lista era corta de mantener y el diálogo mezclaba dos decisiones: el modo —que Rorqual congela al
crear— y el modelo —que también es inmutable, pero se elige poco y no en cada alta—. Ajustes es un
modal con pestañas a la izquierda —por ahora **Modelos** y **Tema**— y el alta conserva solo el
selector de modo con un resumen del modelo y un atajo **Cambiar**.

**El catálogo se autodetecta, no se escribe a mano.** `GET /models` ya publica cada ruta con su
dialecto, la procedencia del snapshot (`pinned`, `connected`, `deployment` o `none`) y los modelos
que esa ruta cargó. La pestaña Modelos elige la ruta y lista ese catálogo con buscador; el orden es
el del servidor y no se consulta la red desde el cliente. La primera opción es **Predeterminado del
despliegue**, con la ref de `default` en la etiqueta: si se elige, el alta omite `model` y el
servidor aplica su default. Una ruta sin catálogo (`openai-compatible`) conserva el campo de id
exacto, porque el servidor resuelve strings opacos; una ruta con catálogo no acepta ids fuera de él,
igual que `POST /sessions`. La ref elegida se guarda en `localStorage` bajo `rorqual.model.v1` y se
contrata contra el catálogo al cargar: una ruta o un id que ya no existe se descarta en vez de
mandar un alta condenada al 400. `lib/model-catalog.js` deja de administrar listas por proveedor y
pasa a normalizar, validar, filtrar y serializar una sola ref; el alta manda `{ mode, model }` o
`{ mode }` si quedó el predeterminado.

**El tema es el kit de A2UI.** `web/basic/themes.css` y `web/basic/themes.js` son copias fieles del
contrato v2 servido; `check:themes` comparaba las copias de los dos clientes y el catálogo, y
comprobaba que el shell cargara el contrato y el boot (la tarea se retiró con el generador; el
contrato vigente está en la [especificación del kit](a2ui/kit.md)). La pestaña Tema muestra las
cinco paletas con su procedencia y el modo claro/oscuro como decisiones independientes, como el
contrato: `data-tema` elige la paleta y `data-theme` el modo. `theme.js` es un script clásico del
`<head>` —la CSP no permite scripts en línea— que aplica el par guardado antes del primer pintado;
las claves son `rorqual-tema` (la del kit) y `rorqual-tema-modo`. `styles.css` adopta los tokens del
kit —tipografía, espaciado, radios, sombras— y los roles de color, con alias locales para no
reescribir las reglas; los colores literales del shell pasan a los roles (`danger-weak`,
`warning-weak`, `accent-weak`, `shadow-1/2`). El alta, el detalle y Ajustes usan el mismo diálogo
nativo y el mismo kit.

**Validación.** `deno task check`, `check:themes`, `test` (1557), `test:node` (1557) y `smoke:web`
(36 comprobaciones) en 0. `deno lint` de los archivos tocados en 0; el lint completo sigue
reportando dos avisos preexistentes en `rorqual/tests/http-admission.test.ts` y
`rorqual/tests/install-plan.test.ts`, ajenos a este cambio.
[`model-catalog.test.ts`](../web/tests/model-catalog.test.ts) cubre la normalización de la ref, el
JSON guardado, la contratación contra el catálogo, el filtro y la ruta sin catálogo. Además se
comprobó en Chromium headless por CDP con un stub de la API: 25 comprobaciones en verde —pestañas a
la izquierda, catálogo autodetectado y filtrado, campo opaco para la ruta sin catálogo, persistencia
y recarga del tema, modal responsive y el `POST /sessions` con el modelo elegido— y cero errores de
consola.

## Onboarding y configuración de proveedores (D298–D300)

**D298 · Un proveedor existe porque fue configurado; el catálogo se descubre siempre por
`connect`.** El host ya no monta rutas built-in ni lee variables de proveedor: monta dialectos y
plantillas, carga `<home>/providers.json` (o `RORQUAL_PROVIDERS_FILE`) y publica `models` con las
rutas configuradas. `ProviderAdmin` —store atómico, plantillas, credenciales, detección y `connect`—
se entrega como handle de confianza al `mount`, nunca como servicio del árbol. `ask`, `repl`,
`serve` y `acp` ejecutan el preflight compartido antes de abrir su bucle, bind o protocolo;
`web-basic` y `web-a2ui` arrancan sin default para ofrecer onboarding y bloquean el alta de sesiones
hasta que la selección sea un modelo descubierto y listo. El modo `config` reutiliza el mismo motor,
aplica cada cambio confirmado y no redirige desde el REPL: `/config` solo imprime la instrucción. El
despliegue pasa `onResponseError` a los cuatro dialectos y a las plantillas de `connect`: un 400 o
500 del proveedor se registra en la salida del host con su estado y cuerpo recortado, nunca en el
error del run ni en la proyección HTTP. El transporte conserva ese cuerpo al margen de los frames,
así que también se ve en una petición de streaming; sin ese dato, una petición inválida quedaba solo
como «HTTP 400».

**D299 · La ventana de contexto se descubre junto con el id.** Los conectores que reciben listados
vivos leen la ventana cuando el endpoint la declara: OpenRouter (`context_length` y
`top_provider.context_length`), Google (`inputTokenLimit`), OpenAI-compatible (`context_length`,
`max_model_len`, `context_window`, `max_context_length`, `max_input_tokens`) y Anthropic-compatible
(`max_input_tokens`, `context_window`, `context_length`, `max_model_len`). Un valor que no es un
entero positivo dentro de un tope creíble se descarta en lugar de tumbar el descubrimiento; la tabla
pineada del plugin y models.dev completan el hueco campo a campo. El kernel conserva
`readContextWindow` como única validación y `validateConnected` sigue rechazando una ventana
inválida que llegue de un plugin. La proyección, el medidor y la compactación usan el valor
resultante; sin ninguna fuente, el modelo queda sin ventana y no se adivina.

**D300 · Borrar una clave ausente del caché no es un error.** El alta invalida snapshots y
marcadores de `connect` que todavía no existen, y el puerto de sesiones lanza `NotFound` al borrar
un archivo ausente. `llmCache.remove` comprueba la presencia antes de borrar, de modo que
`create`/`update`/`remove` y el `connect` exitoso informan éxito en un host real en vez de responder
500 después de haber aplicado el cambio. El smoke CDP y el test de host con filesystem real cubren
ese camino; los dobles anteriores borraban sin error y ocultaban el fallo.

**D301 · `config` es un menú numerado con asistentes por operación.** El estado se muestra antes de
elegir y cada operación —alta, edición, conexión, default, credenciales, baja— es un asistente corto
con valores por defecto entre corchetes; `0` vuelve y una opción inválida se vuelve a preguntar. La
detección inicial conserva la confirmación por candidato. El menú mantiene la entrada por tubería
con números, así que los tests lo conducen con stdin guionizado; guardar una credencial manual exige
`readSecret` y terminal interactiva. El alta deja de conectar de forma implícita: crea la ruta,
guarda la credencial si se eligió y recién entonces ejecuta `connect`, para informar cada fallo por
separado. Los lectores de líneas de Deno y Bun liberan el stream entre preguntas y conservan las
líneas ya decodificadas, así que el menú puede pedir una línea por vez sin caer en
`ReadableStream is already locked` ni perder entrada escrita de antemano; un test de subproceso con
stdin guionizado en cada plataforma lo cubre. En Bun, la lectura sin eco usa el mismo stream que las
preguntas porque `process.stdin` y `Bun.stdin.stream()` no pueden convivir. Node ya toleraba
preguntas sucesivas y se verificó también con entrada en bloque.

**Validación.** `deno task check`, `check:no-host`, `check:version`, `check:themes`, `test` (1612),
`test:node`, `test:platform:*`, `test:modes:*` y `smoke:web` en 0; `deno lint` y `deno fmt --check`
de los archivos nuevos en 0. `config` con stdin guionizado (8 pruebas) cubre el menú, el alta, la
detección, el default, la edición, las credenciales, la opción inválida y el EOF.
`smoke:web-onboarding-cdp` con `web-basic` y `web-a2ui` comprueba el alta manual (aviso de éxito,
proyección lista y ventana descubierta), el default persistido, la recarga, el alta de sesión y la
autodetección desde el entorno con importación al almacén `0600` y selección automática del único
modelo listo. Un test de `hosts/deno` repite alta, `connect`, default y reinicio con
`providers.json` y el caché reales, y fija la ventana descubierta y el relleno desde models.dev.

## Etapa 43 — `llm-google`: Interactions stateless

**D302 · Google habla Interactions stateless.** `google-interactions` sobre `POST /v1/interactions`,
`store: false` y la historia en `input` como pasos; tools `{type: "function"}`;
`function_call`/`function_result` con id del proveedor; stream con `step.delta` e
`interaction.completed`; replay solo con los pasos `thought`. Retira GenerateContent y D285; corrige
D286.

## La auditoría del transporte es opt-in

**D303 · La auditoría es opt-in.** La línea de auditoría del transporte solo se imprime con
`--verbose`: es un flag raíz del lanzador que llega al host por el layout. Sin él competía con la
conversación en `repl`, `ask`, `serve` y el web. Los errores HTTP siguen yendo al log con
`onResponseError`.

## Etapa 44 — M1c: OpenAI prefiere Responses

**D304 · OpenAI: Responses primero.** `openai-auto` prefiere `/v1/responses` —function tools con
`reasoning_effort`, items y sobre de razonamiento— y cae a Chat Completions cuando la ruta o el
modelo no lo hablan. La ruta declara sus endpoints (`openai` habla los dos; `openai-compatible` solo
chat) y el dialecto intersecta techo y modelo: puede ofrecer menos que el modelo, nunca más.
`--dialect` explícito manda.

## Ajustes con pestaña Proveedores

**D305 · Ajustes con pestaña Proveedores.** El proveedor no es una ventana aparte: es un ajuste. La
pestaña **Proveedores** vuelve a Ajustes, con lista y editor inline —modelo predeterminado, una fila
por proveedor, API key como único campo visible y endpoint/referencia detrás de «Avanzado»—; el alta
crea, guarda la credencial y conecta en una operación. `web-a2ui` gana la misma ventana y pierde los
selectores de tema del topbar. La ventana y el panel comparten hojas servidas en `/lib/` y los dos
clientes las cargan; el primer arranque no abre un modal, deja un aviso que lleva a Ajustes.

## Shell del cliente `web-a2ui` (D306)

**D306 · El prototipo cierra su pieza de producto: el shell de la página.** El contrato de D288 y
los cortes 2–5 habían cerrado el renderer, el canal, la acción y el congelado, pero `web/a2ui/`
seguía siendo un esqueleto de conversación con un panel lateral de hechos y una lista de eventos
efímera. Faltaba lo que la nota de producto pide en §2 y el prototipo enumera como primera pieza:
una sola página con sidebar de sesiones, pestañas Chat y Trayectoria, canvas persistente y composer.

**Sidebar y canvas.** `web/a2ui/index.html` pasa a una rejilla de dos columnas: la sidebar lista las
sesiones agrupadas por workspace (`GET /sessions`), marca la activa y ofrece refrescar, crear sesión
y abrir Ajustes; el cromo usa los tokens del kit y clases propias del shell, no el renderer de
superficies. El canvas es la columna de conversación, con scroll propio: si el lector está abajo,
los mensajes nuevos lo siguen; si subió a leer historial, el stream no lo arrastra. Cambiar de
sesión reconstruye el historial y vuelve a aplicar los `toolResult.messages` de `render_ui`, como el
corte 3.

**Dos vistas montadas.** Chat y Trayectoria existen a la vez; el botón solo cambia `hidden` y
`aria-selected`, así que cambiar de pestaña no cierra el SSE ni remonta el canvas. La pestaña activa
es estado de UI por sesión y se recuerda en `localStorage`.

**La trayectoria se deriva del log.** El panel de eventos del corte 2 se sustituye por un módulo
puro, `web/a2ui/lib/trajectory.js`: agrupa por turno, pinta mensajes, llamadas y resultados de
tools, uso de tokens, errores, los `render_ui` con sus rechazos de catálogo y las acciones de
superficie con su `uiSnapshot`. Añade las aprobaciones pendientes y los eventos del cliente que no
están en el `.jsonl` —envío de una acción, cola y desenlace del run—. Tiene filtros (todo,
conversación, tools, A2UI, rechazos y eventos), _follow tail_, copia al portapapeles y toggle de
JSON crudo. No hay un almacén paralelo. La duración de una tool se mide en vivo con
`performance.now()`; los mensajes no guardan marcas de tiempo, así que tras recargar la línea queda
sin duración en vez de inventarla.

**Composer.** Multilínea con auto-crecimiento, `Enter` envía y `Shift+Enter` salta, botón de parar y
cola: un mensaje escrito mientras el run está abierto se encola y se envía al completarse el run,
sin perderse. Cancelar o fallar no dispara la cola: queda visible para que el lector la envíe o la
quite. El borrador es por sesión y se persiste en `localStorage`, así que cambiar de conversación o
recargar no lo borra. Adjuntos por pegar/arrastrar, menciones `@` y comandos `/` **quedan fuera**:
el host no expone una API para ellos y el cliente no los finge; se documentan como pendientes.

**La nota de producto se corrige.** `ui-generativa.md` deja de hablar de un shell por construir: §2
describe el que existe, §2.3 corrige la duración de las tools y el origen de la trayectoria, §2.4
marca adjuntos/menciones/comandos como pendientes, y §3.2/§3.3/§5 separan lo construido del RPC de
funciones que no existe —una `action.functionCall` solo ejecuta funciones del renderer; el camino
con efectos es una `action.event` cuyo nombre resuelve a una tool—. §3.5 deja de prometer el
descarte automático de la superficie cancelada. `prototipo.md` gana §5.4 con la aceptación del shell
y `docs/a2ui/README.md`, `docs/README.md` y el README raíz actualizan el estado.

**Validación.** `check`, `check:no-host`, `check:version`, `check:themes` y `deno fmt --check` sobre
lo tocado en 0; `deno lint` conserva los dos avisos previos de `rorqual/tests`. `test` (1634) y
`test:node` (1634), `test:modes:deno` (26), `test:modes:node` (21) y `test:modes:bun` (21) en 0.
`smoke:web` en 0 (36 comprobaciones, incluida la ruta nueva `/a2ui/lib/trajectory.js`). El caso
`web-a2ui` de `smoke:web-onboarding-cdp` gana la sidebar, las pestañas montadas, el JSON crudo y el
borrador por sesión, sin excepciones JavaScript. La suite nueva `web/tests/trajectory.test.ts` cubre
turnos, pareja llamada/resultado, rechazo con código y `path`, acción de superficie y filtros.

## El agente de la sesión corre sin tope de turnos (D307)

**D307 · El bucle del agente no corta a los 20 turnos; el tope queda solo en el subagente.** Desde
la fase 5, `agentComponent` aplicaba `maxTurns ?? 20` a todos los runs. Un turno con más de veinte
idas y vueltas al modelo —fácil en A2UI, donde cada `render_ui` o `read_ui` gasta una— fallaba con
`Agent exceeded the maximum of 20 turns` y el run moría como `run.failed`. El número no era una
decisión de producto: no estaba documentado, el perfil no podía cambiarlo —`agent` no está entre las
claves de capacidad— y ningún harness del corpus lo usa así. DSH, pi, Codex y Hermes corren sin
tope; OpenCode y Kilo Code lo tienen opt-in; OMP corta por reloj y Autolith, por 512 peticiones.

**El tope se retira del camino principal.** `AgentLoopOptions.maxTurns` pasa a opcional: sin él el
ciclo repite mientras el modelo pida tools y termina, como siempre, cuando responde sin llamadas. El
abort del cliente o del operador sigue siendo el corte manual (`runManager.cancel`) y la
compactación mantiene el contexto acotado aunque el run se alargue. El subagente conserva su
`maxTurns: 20` explícito en la entrada `delegating`, porque su resultado tiene que volver al padre y
su cupo es una decisión de coste (D196); `runLoop` sigue devolviendo `stopReason: "max-turns"` y
`SubagentResult` no cambia.

**Lo que se asume.** Sin tope, un modelo que nunca deje de pedir tools gira hasta que se cancele. Es
el mismo trato que DSH, pi, Codex y Hermes: la red de seguridad es el abort, no un contador. Si hace
falta una red automática, el sitio es el `runManager` —un deadline o un presupuesto de run—, no el
bucle.

**Validación.** `check`, `check:no-host`, `check:version`, `check:themes` y `deno fmt --check` sobre
lo tocado en 0; `deno lint` sobre lo tocado en 0 y conserva los dos avisos previos de
`rorqual/tests`. `test` (1640) y `test:node` (1640), `test:modes:deno` (26), `test:modes:node` (21)
y `test:modes:bun` (21) en 0. La prueba nueva `agent sin maxTurns no corta el turno a los 20 pasos`
usa un doble que pide tools en 21 pasos y comprueba que el run termina en el 22 con la respuesta del
modelo; `runLoop devuelve la salida parcial al agotar los turnos` sigue cubriendo el tope del
subagente.

## El subagente sube su tope a 250 turnos (D308)

**D308 · El hijo hereda el presupuesto de delegación de Hermes, no los 20 del agente.** Con D307 el
agente de la sesión quedó sin tope, pero el subagente seguía cortando a los 20 turnos —un valor que
D196 fijó cuando el agente también cortaba ahí—. Veinte pasos son pocos para una tarea delegada que
explora o escribe: el hijo devuelve la salida parcial y el padre la lee como un trabajo a medias. El
corpus solo tiene un presupuesto de delegación explícito, el de Hermes
(`DEFAULT_MAX_ITERATIONS = 250` en `delegate_tool.py`); DSH, pi y Codex no ponen tope a sus hijos y
Autolith acota el turno ordinario, no la delegación.

**Dónde vive.** `SubagentOptions.maxTurns` pasa a 250 por defecto y la entrada `delegating` lo fija
igual de explícito (D196: el tope vive en la composición). `maxConcurrent: 4` no cambia: el cupo
sigue siendo la palanca de coste. `runLoop`, `SubagentResult` y el resto del contrato no cambian; un
hijo que agota los 250 devuelve `stopReason: "max-turns"` y su salida parcial, como antes.

**Lo que se asume.** Un hijo más largo cuesta más tokens y tarda más en devolver; el cupo acota
cuántos corren a la vez, no cuánto dura cada uno. Si 250 sigue siendo corto, el siguiente paso es un
deadline por delegación, no otro número.

**Validación.** `check`, `check:no-host`, `check:version`, `check:themes`, `deno fmt --check` y
`deno lint` sobre lo tocado en 0. `test` (1641) y `test:node` (1641), `test:modes:deno` (26),
`test:modes:node` (21) y `test:modes:bun` (21) en 0. La prueba nueva del hijo con 21 rondas de tools
comprueba que termina en la 22 con `completed`.

## La sesión puede autorizar sin preguntar (D309)

**D309 · El modo automático concede el `ask` de la política, audita cada autorización y deja
`extension.install` a una persona.** El shell A2UI cortaba cada turno con una tarjeta de
confirmación por llamada: el cliente no tenía un botón de «permitir todo» y la opción de recordar
—que existe en `web-basic` y ata la operación exacta— no cambiaba el trato para un `run_command` con
otro argumento. Las reglas del workspace no eran la respuesta: afinan el `ask` por operación exacta;
lo que faltaba era una **decisión de sesión**. El corpus la tiene (el auto-approve por grupo de Kilo
Code, el «siempre permitir» de los IDE) y este repo solo ofrecía la tabla de política del perfil,
que se fija al lanzar y no se puede leer desde la vista de la sesión.

**Dónde vive.** La capacidad `approval` gana un estado `auto` y `ApprovalService.auto()`. En
`authorize`, un `ask` con el modo activo se concede sin publicar `approval.requested` y deja el
mismo registro durable que una decisión de cliente, con `decidedBy: "auto"`: el modo no es silencio,
es una autorización automática que el `.jsonl` puede contar. Un `deny` de la política sigue negando,
las reglas del workspace no se consultan —son un afinado del `ask`, no una autoridad paralela— y
`AUTO_EXEMPT_KINDS` deja `extension.install` fuera: esa tarjeta la firma una persona (D167). Los
subagentes no heredan el modo. `update({ auto })` lo cambia en vivo, como el resto de la política
viva (6.5).

**Cómo se enciende.** El perfil lo declara en `capabilities.approval.auto` —validado como booleano
en la composición—; `--approve-all` es un flag del lanzador que pisa ese valor y nada más, lo que
permite `rorqual --approve-all repl` sobre el perfil `dev`. La composición `a2ui` pone `auto: true`
cuando el perfil no lo declara: el default es del producto A2UI, no del home, así que un
`profiles/a2ui/profile.json` sembrado antes de este cambio también lo recibe: la siembra de fábrica
es no destructiva y el default no vive en el archivo del home. El lanzador lo anuncia al arrancar
leyendo lo montado —no la selección, porque el default no está en la línea de comandos—, la vista de
la sesión publica `approvalMode: "ask" | "auto"` y la cabecera de ambos clientes agrega «sin
aprobaciones». El store lleva el modo como dato de lanzamiento, así que una sesión **cerrada**
también lo informa —la montada informa su estado vivo— y el rótulo no desaparece al recargar.

**Lo que se asume.** Autorizar sin preguntar es una decisión de despliegue visible, no un permiso
nuevo: el `fs`, la allowlist del `shell` y la red no cambian, y la aprobación nunca fue contención
(§1 de `confianza.md`). Un perfil que quiera el silencio lo pide; uno que no, declara
`"auto": false`.

**Validación.** `check` (todos los arneses) en 0. `deno fmt --check` sobre el código tocado en 0 y
`deno lint` sobre él en 0. `test` (1653) y `test:node` (1653), `test:modes:deno` (26),
`test:modes:node` (21) y `test:modes:bun` (21) en 0. `smoke:web` en 0 (36 comprobaciones) y
`smoke:web-onboarding-cdp` con Chromium en 0, con la comprobación nueva de que la sesión A2UI nace
sin preguntas y lo anuncia. Las pruebas nuevas cubren la autorización automática con su auditoría,
el `deny` que el modo no revierte, la exención de `extension.install`, el cambio en vivo y la
validación del booleano; en la composición, que la opción del perfil llega al servicio y que `a2ui`
la pone por defecto; en la vista, el modo de una sesión cerrada y el del store.

## El alta de web-a2ui elige el modo de ejecución (D310)

**D310 · El shell A2UI ofrece el mismo selector de modo que `web-basic`, con una sola tabla de
textos.** `POST /sessions` aceptaba `mode` desde M3 y la cabecera de A2UI ya lo mostraba, pero el
shell llamaba `createSession({})`: toda sesión nacía con el default del despliegue y no había forma
de pedir `read-only` ni `workspace-write` desde el cliente. El texto de los modos vivía además
duplicado en `web/basic/app.js`, y copiarlo a A2UI habría permitido que la misma opción prometiera
dos cosas distintas.

**Qué se hizo.** El diálogo **Nueva** de A2UI es el de `web-basic`: `GET /execution-modes` llena el
selector, un modo que el host no aplica se lista deshabilitado y la ayuda sigue a la selección. La
presentación (`MODE_TEXT`, `modeLabel`, `modeHelp`) pasa a `web/basic/lib/execution-modes.js`, que
se sirve en `/lib/` y comparten los dos clientes; la frase de `full` deja de prometer aprobación por
llamada —habla de la contención, que es lo que el modo decide— porque una composición puede nacer en
modo automático (D309) y el modo de autorización lo dice la cabecera.

**Lo que se asume.** El modo se fija al crear: cambiarlo durante la conversación exige recomponer la
sesión, que ninguna ruta ofrece hoy. La cabecera muestra el modo elegido y «sin aprobaciones» cuando
la sesión no pregunta.

**Validación.** Igual que D309 en suites y humo. El humo CDP cubre el diálogo (los tres modos, la
ayuda que sigue a la selección), la creación con `workspace-write` y que la cabecera anuncie el modo
y el silencio de aprobaciones; la prueba de la composición fija el default y el override del perfil.

## Publicación del primer release: SDK embebido y Node+Bun (D311)

**D311 · El primer release publica un SDK embebido, no un cliente HTTP; Node y Bun comparten
`@rorqual/harness-node`.** El cliente remoto y el paquete de protocolo salen del alcance de 0.1.0:
la API HTTP de `serve` se documenta con un `openapi.json`, y un cliente, si aparece, se genera desde
ahí. El SDK es la fachada `createAgent` del harness, con un `Platform` inyectado; su empaquetado
—subpath `@rorqual/harness/agent` o paquete `@rorqual/agent`— queda en SDK-1 (D314: subpath). El
arnés de Bun deja de ser paquete: `@rorqual/harness-node` publica los arneses de Node y Bun en un
solo paquete npm, con dos `bin` o uno que detecta el runtime. `@rorqual/platform-bun` se conserva
para el SDK embebido y el subpath de Bun. Los clientes web se diseñan como paquetes
`web-basic`/`web-a2ui` en [`web-paquetes.md`](web-paquetes.md); su reparto no se decide aquí. El
mapa base queda en diez paquetes y quince publicaciones si SDK-1 elige el subpath; con los dos
paquetes web, en doce y diecinueve, provisional hasta esa decisión (D314: subpath).

**Por qué.** El cliente remoto era un segundo producto, con otro consumidor, otro grafo y su propio
trabajo de extracción; el paquete de protocolo solo existía para desacoplarlo del harness y, sin
cliente, no tiene consumidor. El proyecto es de un solo desarrollador y la prioridad es publicar:
cada paquete y cada publicación que no tenga un consumidor concreto retrasa el release. Node y Bun
comparten registro y Bun reutiliza las APIs de Node, así que un solo paquete npm cubre los dos
arneses sin duplicar la plataforma. El SDK embebido sigue siendo la pieza de librería y el
consumidor que justifica que `platform-*` sea público.

**Lo que se asume.** El consumidor del SDK aporta `Llm`, tools, política y la resolución de
aprobaciones; el CLI conserva los defaults del producto. Los clientes web siguen siendo assets de
los arneses y su empaquetado se decide aparte; hasta entonces, `harness-deno` no se puede publicar
en JSR. El `openapi.json` no es un paquete ni una dependencia de runtime.

**Validación.** No aplica: es una decisión de alcance y empaquetado. Se verifica cuando el release
publique los artefactos del mapa y la instalación limpia en Deno, Node y Bun pase.

## Los clientes web son opcionales y el arnés los descubre (D312)

**D312 · `@rorqual/web-basic` y `@rorqual/web-a2ui` son paquetes opcionales de modo y assets; el
arnés los descubre al arrancar.** (reemplazada por D317) Reemplaza la parte de web de D311. Los dos
paquetes se publican en JSR y npm, contienen su modo, sus assets y una copia de los compartidos
`/lib/*`, y no son dependencias de `harness-deno`/`harness-node`. El `bin` intenta importarlos; si
están, registra su modo y su tabla de assets; si no, el CLI arranca sin esa UI. En npm son peer
dependencies opcionales; en Deno/JSR el usuario tiene que `deno add jsr:@rorqual/web-basic` (JSR no
tiene peer opcional). Si los dos están instalados y sus copias de `/lib/*` difieren, el arranque
falla cerrado. La duplicación es deuda: `@rorqual/webui` será el paquete de los compartidos y los
dos dependerán de él. El CLI base se publica sin web; P10.6 no queda bloqueado por los assets.

**Por qué.** El CLI base debe publicarse ya; los assets web eran el último bloqueo de los arneses.
Hacer la UI opcional saca ese bloqueo, deja el CLI pequeño y permite instalar solo el cliente que se
use. El paquete es dueño de su modo y sus assets, así que instalar es decidir: no hay un modo
anunciado sin assets. La duplicación de `/lib/*` es el precio de que cada cliente funcione solo; se
acota con la comprobación de cuerpos y se elimina con `@rorqual/webui`. JSR publica los paquetes; lo
que no tiene es una dependencia opcional de primera clase, y eso se documenta como paso de
instalación en Deno.

**Lo que se asume.** El auto-descubrimiento es observable: `--help` y `--list-modes` muestran solo
lo instalado y una pista de instalación. Una versión incompatible o una copia divergente de `/lib/*`
falla con un mensaje claro; no se ignora. El CLI base no trae UI y la documentación lo dice. La
deuda `webui` se cierra cuando ninguno de los dos clientes tenga copia propia de `/lib/*` y el arnés
sirva una sola tabla compartida.

**Validación.** No aplica: es una decisión de empaquetado. Se verifica con el CLI instalado sin web,
con `web-basic`, con `web-a2ui`, con los dos, con una versión incompatible y con `/lib/*`
divergente, en Deno, Node y Bun.

## Un paquete de proveedores y el arnés Node+Bun completo (D313)

**D313 · Los cuatro proveedores de primera parte son un solo paquete `@rorqual/providers`; el
despliegue de proveedores y su auditoría viven en él; y `@rorqual/harness-node` publica el arnés de
Bun en `./bun` con dos `bin`.** Reemplaza D266 y completa D311. `@rorqual/providers` exporta `"."`
(`providerDeployment`, `migrateProviderCache` y `llmAudit`) y un subpath por proveedor (`./openai`,
`./openrouter`, `./anthropic`, `./google`); `./openrouter` reutiliza `./openai`. Los arneses dejan
de importar archivos fuera de su paquete: el despliegue y la auditoría salen de `hosts/shared/` y
entran en el paquete. `@rorqual/harness-bun` deja de existir: `hosts/node` publica `"."` (Node) y
`"./bun"` (Bun), con los `bin` `rorqual` y `rorqual-bun`, y el arnés de Bun importa
`@rorqual/platform-bun`. Los ocho paquetes npm publican JavaScript con declaraciones en `dist/`
(`tools/build-npm.ts`); los que no van a JSR declaran `"publish": false` y el chequeo de versión lo
exige.

**Por qué.** El mapa de `distribucion.md` decía diez paquetes y quince publicaciones, pero el árbol
tenía catorce paquetes base: `harness-bun` seguía existiendo y los cuatro `llm-*` no estaban en el
mapa. Además, `deno publish --dry-run` de los tres arneses terminaba en 0 con un artefacto roto: los
`root.ts` importaban `../../shared/provider-deployment.ts`, que no se publica. Lo que se lee no era
lo que corría. Un solo paquete de proveedores alinea el mapa con D311, elimina la copia de
despliegue fuera de paquete y deja una sola frontera para el flag de slow types. Los `bin` y el
build npm son lo que P10.6 nombra; sin ellos, `npm install @rorqual/harness-node` no arranca.

**Lo que se asume.** El consumidor de un proveedor importa su subpath, no la raíz. Un `bin` comparte
paquete con su arnés y cada runtime importa el subpath que le corresponde. La política de slow types
es explícita: `@rorqual/harness` y `@rorqual/providers` publican con `--allow-slow-types`; el resto
publica sin el flag. Los clientes web exportan TypeScript por ahora: su build npm no entra en este
cambio.

**Validación.** `deno task verify` en 0; `deno task build:npm` construye los ocho artefactos;
`deno publish --dry-run` de cada paquete JSR en 0, con `--allow-slow-types` en el arnés y en
proveedores; el publish desde la raíz simula los nueve paquetes JSR y omite los tres npm-only;
`npm pack` de los ocho, instalación limpia en un directorio vacío, `tsc` de un consumidor con
`skipLibCheck: false`, import de `@rorqual/harness`, `@rorqual/harness-node`, su subpath `./bun` y
los subpaths de proveedores, y `rorqual --help`, `--version` y `--list-modes` desde el artefacto
instalado.

**Deuda.** La copia de `/lib/*` hasta `@rorqual/webui`; el build npm de los web (hoy TypeScript); el
script de release (la matriz de `distribucion.md` §8 se ejecuta completa a mano hasta que exista);
**P61** (el módulo ambiental de `@stroma/core` obliga a `--allow-slow-types` en el arnés; la API de
proveedores ya declara sus tipos y el flag es política hasta que P61 se cierre); y SDK-1, que D314
cierra.

## SDK-1: `createAgent` es un subpath del harness (D314)

**D314 · `createAgent` es `@rorqual/harness/agent`; no hay paquete `@rorqual/agent`.** Cierra SDK-1.
El mapa se queda en **diez paquetes y quince publicaciones** (doce y diecinueve con los web): el
subpath no suma paquete ni publicación. El subpath se declara en `exports` cuando exista la fachada;
su composición, su versión, la resolución de aprobaciones y su cierre siguen en SDK-2–SDK-7.

**Por qué.** La fachada vive encima del harness y necesita `Context`, el agente, las tools y el
store de sesiones; un paquete propio dependería de `@rorqual/harness` igual y añadiría una
publicación que mantener en lockstep sin ahorrar instalación. Un subpath comparte versión y tag con
la familia (invariante 1) y el consumidor que no lo usa no lo carga: `@rorqual/harness` no importa
`./agent` desde la raíz. La opción de publicarlo desde el lanzador se descarta porque arrastraría el
CLI al SDK. El precio es que la raíz del harness pasa a ser la puerta de una fachada de más nivel;
se acota exigiendo que `./agent` solo importe `@stroma/core` y `@rorqual/harness`, sin lanzador,
plataforma, sandbox ni plugins.

**Lo que se asume.** El subpath no se declara antes de existir: un `exports` a un módulo ausente
rompe el publish. Cuando la fachada llegue, `deno.json` y `package.json` declaran `"./agent"` y
`check:version` lo exige. SDK-2 (composición mínima) y SDK-4 (aprobaciones) siguen abiertas y no
bloquean el mapa.

**Validación.** No aplica: es una decisión de empaquetado. Se verifica cuando exista la fachada, con
`deno publish --dry-run` y `npm pack` mostrando `"./agent"` y con un consumidor que importe
`@rorqual/harness/agent` sin arrastrar el lanzador.

**Deuda.** **P61 · Los slow types del arnés por el módulo ambiental de `@stroma/core`.**
`contracts.ts` declara `declare module "@stroma/core"` para ampliar los servicios, y JSR rechaza los
módulos ambientales (`unsupported-ambient-module`). Condición de cierre: la ampliación de servicios
tiene una forma que JSR acepta y `deno publish --dry-run` de `@rorqual/harness` termina en 0 sin
`--allow-slow-types`. Mientras tanto el arnés publica con el flag. `@rorqual/providers` ya no tiene
este problema: sus tipos públicos son explícitos y su dry-run pasa sin el flag, pero el release lo
publica igual con `--allow-slow-types` por política hasta que P61 se cierre.

## Stroma se publica como `@rorqual/stroma` (D315)

**D315 · El paquete de Stroma se publica como `@rorqual/stroma` en JSR y npm; el scope `@stroma` no
se usa.** La organización `stroma` de npm ya existe y no es del proyecto. Publicar `@stroma/core` en
JSR y otro nombre en npm rompería la identidad del paquete entre registros, así que Stroma usa el
scope `@rorqual`, que ya está reclamado en ambos.

**Por qué.** El mapa no cambia: sigue en diez paquetes base y quince publicaciones, y Stroma ocupa
el lugar que tenía `@stroma/core`. La separación entre Stroma y Rorqual es arquitectónica —Stroma es
el runtime de componentes y Rorqual el harness que lo usa— y no depende del scope: `@rorqual/stroma`
no importa el harness ni conoce ningún host. El costo es de marca y de una futura extracción: si
Stroma se independiza, el paquete tendrá que renombrarse; hacerlo antes de `0.1.0` es más barato que
después. A cambio, hay un solo scope que reclamar y una sola identidad en los dos registros.

**Lo que se asume.** `@rorqual/stroma` es el nombre publicado, no `@rorqual/stroma-core`: el paquete
es el runtime completo y el directorio `stroma/packages/core` conserva su nombre interno. El scope
`@stroma` de JSR se retira o se deja reservado sin paquetes. `check:version` y el mapa declaran
`@rorqual/stroma`; el resto de paquetes dependen de ese nombre. P61 se cierra en D316: la ampliación
global de tipos se sustituye por mapas explícitos y ningún paquete publica con `--allow-slow-types`.

**Validación.** `deno task check:version` en 0 (12 paquetes, 9 JSR, 10 npm); `deno task build:npm`
con los diez artefactos; `deno task smoke:artifacts` en 0; `deno task publish:dry-run` con los nueve
JSR; `deno task verify` en 0.

**Deuda.** Si Stroma se publica como producto independiente, el nombre `@rorqual/stroma` es el que
habrá que migrar. El scope `@stroma` de JSR queda sin uso.

## P61 cerrada: servicios sin ampliación global (D316)

**D316 · P61 se cierra con mapas de servicios explícitos, sin `declare module`.** `RorqualServices`
y `LauncherServices` viven en `contracts.ts` y `launcher/src/app.ts`; `Context` y `Component` son
alias que aplican esos mapas, y las importaciones internas pasan por esas fachadas. JSR ya no ve una
modificación de tipos globales y los nueve paquetes publican sin `--allow-slow-types`.

**Por qué.** JSR rechazaba `declare module "@rorqual/stroma"` con `globalTypeAugmentation`, un error
duro que `--allow-slow-types` no cubre. El mapa explícito conserva el tipado de las service keys y
la dirección de dependencias: el arnés no depende del lanzador, y el lanzador añade `a2ui` sin tocar
el mapa de Rorqual.

**Lo que se asume.** `Context`/`Component` de la fachada son los tipos públicos; `Context.create()`
sigue siendo la fábrica. Los componentes del lanzador son componentes del arnés; `a2ui` se publica y
se lee por `session.service("a2ui")`, no por una propiedad del contexto.

**Validación.** `deno task verify` en 0; `deno task build:npm` con los diez artefactos;
`deno task smoke:artifacts` en 0; `deno task publish:dry-run` con los nueve JSR sin
`--allow-slow-types`.

**Deuda.** Ninguna para P61. Los tipos de `Context` se especializan por paquete; un tercero que
quiera services propios puede repetir el patrón de fachada.

## Clientes web incluidos en los arneses CLI, `@rorqual/webui` y XDG para 0.2.0 (D317–D319)

**D317 · Los clientes web oficiales son paquetes puros de assets incluidos en los arneses CLI; se
retiran los addons opcionales.** (cerrada)

**Contexto.** El descubrimiento dinámico de addons (D312) falla de forma distinta al instalar
globalmente en cada runtime ([`instalacion-global.md`](archive/instalacion-global.md)):
`deno install -g` no dispone de instalación global de librerías ni de import map compartido, y en
npm los `peerDependencies` del addon no ven `@rorqual/harness` anidado bajo
`harness-node/node_modules`. Pasar las dependencias a `dependencies` normales en npm tampoco sirve:
duplica `@rorqual/launcher` en `node_modules` y rompe `instanceof LauncherError`, el mismo fallo
medido al bundlear el modo en un solo `mod.js`
([`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md) §10.2). Además, ~95 % de
`web/basic/src/mode.ts` y `web/a2ui/src/mode.ts` es cableado HTTP repetido, y el backend de A2UI ya
vive en `@rorqual/launcher`. Los addons nunca estuvieron pensados como API para terceros.

**Alternativas.** (1) Parchear D312 por gestor de paquetes: inviable en Deno global y roto por
duplicación de clases en npm. (2) Convertir los clientes web directamente en cierres de extensión
antes de 0.2.0: exige 4–5 cortes de P19, retiene una instalación global rota y empeora la UX
(`--profile` obligatorio). (3) Incluir los paquetes web como dependencias directas de los arneses
CLI en 0.2.0 y migrarlos a cierres en 0.4.0 cuando el motor P19 exista en 0.3.0.

**Decisión.** Se adopta la alternativa 3 para 0.2.0. El cableado HTTP común de los modos `web-basic`
y `web-a2ui` vuelve a `@rorqual/launcher`; `@rorqual/web-basic` y `@rorqual/web-a2ui` pasan a ser
paquetes puros de assets (`assets`, `version`), sin imports de `@rorqual/harness` ni
`@rorqual/launcher` y sin `peerDependencies`. `@rorqual/harness-deno` y `@rorqual/harness-node`
dependen directamente de ellos; `@rorqual/harness` (y el futuro SDK embebido) sigue libre de UI. Se
retiran `discoverAddons`, `WEB_ADDON_SPECS`, `WebAddon`, `mergeModes` y `modeHints` (reemplaza D312
al implementarse). El camino a cierres de extensión queda como arquitectura objetivo en 0.3.0–0.4.0
([`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md)).

**Consecuencias y lo que se asume.** Una sola orden de instalación global (`deno install -g`,
`npm install -g`, `bun add -g`) habilita `rorqual web-basic` y `rorqual web-a2ui` con
`defaultProfile` y sin fricción. El CLI suma ~450 KB de assets estáticos (menos tras D318), sin
dependencias externas. Extraer el cableado HTTP en `@rorqual/launcher` deja además una superficie
pequeña y estable para el futuro contrato inyectado `create(runtime)` (E3 en 0.3.0).

**Verificación.** `deno task verify` en 0 (Deno, Node y Bun: suites compartidas, contrato de
plataforma y contrato de modos con `web-basic`, `web-a2ui` y `ports.assets`); `deno fmt --check` y
`deno lint` sobre lo tocado en 0; `deno task smoke:web` en 0 (36 comprobaciones);
`deno task build:npm` con los 10 paquetes en orden de dependencias; `deno task publish:dry-run` con
los 9 paquetes JSR en 0 sin `--allow-slow-types`; `deno task smoke:artifacts` en 0 (paquetes web sin
`mode`, CLI con `web-basic` y `web-a2ui`, SDK `@rorqual/harness` sin UI, consumidor TypeScript con
`skipLibCheck: false` y subpath de Bun). La instalación global publicada se verifica en el corte de
release `0.2.0`.

**Compatibilidad.** Rupturista anunciada en `0.2.0`: se retira `launcher/src/addons.ts` y los
exports `mode` de `@rorqual/web-basic` y `@rorqual/web-a2ui` sin ventana de deprecación (no eran
superficie pública para terceros). Se registra en `CHANGELOG.md` y `docs/versiones.md`.

**D318 · `@rorqual/webui` reúne los assets compartidos de `/lib/*` de los clientes web.** (cerrada)

**Contexto.** D312 duplicó la porción compartida de `/lib/*` entre `@rorqual/web-basic` y
`@rorqual/web-a2ui` y añadió una comprobación de igualdad cuerpo a cuerpo en `mergeWebAssets`,
dejando `@rorqual/webui` como deuda explícita ([`web-paquetes.md`](web-paquetes.md) §4).

**Alternativas.** (1) Mantener la copia y el chequeo de paridad hasta 0.4.0. (2) Extraer
`@rorqual/webui` ya en 0.2.0 aprovechando que los paquetes web pasan a ser paquetes puros de assets.

**Decisión.** Se adopta la alternativa 2 para 0.2.0. `@rorqual/webui` se publica en JSR y npm como
paquete puro de datos (`assets`, `version`) con los módulos y estilos compartidos de `/lib/*` (y
`vendor/marked.esm.js` con su licencia). `@rorqual/web-basic` y `@rorqual/web-a2ui` dependen de él y
dejan de incluir copias propias de `/lib/*`; el mapa sube a 13 paquetes y 21 publicaciones.

**Consecuencias y lo que se asume.** Desaparece la duplicación de `/lib/*` en el repositorio y en
los artefactos publicados, y el generador `tools/generate-web-assets.ts` deja de copiar archivos de
un paquete a otro. `@rorqual/webui` queda listo para reutilizarse como dependencia de cierre en
0.4.0. La copia del núcleo A2UI en `launcher/src/a2ui/lib/a2ui/` sigue separada hasta que exista un
paquete de protocolo compartido.

**Verificación.** Ninguno de los dos clientes contiene copias de los 12 archivos compartidos de
`/lib/*`; `web/tests/assets.test.ts` verifica que las tres tablas (`webui` 12, `web-basic` 10,
`web-a2ui` 16) no se solapan y cubren todos los imports de ambos shells; `deno task check:version`
(13 paquetes: 10 JSR, 11 npm), `deno task verify`, `deno fmt --check`, `deno lint`,
`deno task smoke:web` (36 comprobaciones), `deno task build:npm` (11 paquetes),
`deno task publish:dry-run` (10 paquetes JSR) y `deno task smoke:artifacts` en 0.

**Compatibilidad.** Aditiva en paquetes publicados (`@rorqual/webui` nuevo); interna respecto al
contrato de rutas HTTP `/lib/*`, que no cambia.

**D319 · El home sigue las raíces XDG Base Directory, adopta `~/.rorqual` con aviso y migra de forma
explícita.** (cerrada)

**Contexto.** Hoy perfiles, sesiones, extensiones, reglas, credenciales y caché de proveedores viven
juntos bajo `~/.rorqual` (D117). En `deno install -g` los permisos `--allow-read`/`--allow-write`
quedan grabados en el lanzador generado: adoptar XDG en 0.2.0 evita que usuarios nuevos nazcan en
`~/.rorqual` y tengan que migrar datos y reinstalar el binario global de Deno en 0.3.0.

**Alternativas.** (1) Mantener `~/.rorqual` indefinidamente. (2) Diferir XDG a 0.3.0 y asumir una
migración para quienes instalen 0.2.0. (3) Adoptar XDG en 0.2.0, antes de la distribución ampliada y
como base de los cierres en el home (0.3.0).

**Decisión.** Se adopta la alternativa 3 para 0.2.0. Las raíces por defecto pasan a: `config`
(`$XDG_CONFIG_HOME/rorqual` o `~/.config/rorqual`: perfiles, credenciales, `providers.json`,
`AGENTS.md`), `data` (`$XDG_DATA_HOME/rorqual` o `~/.local/share/rorqual`: sesiones, extensiones,
reglas, skills), `cache` (`$XDG_CACHE_HOME/rorqual` o `~/.cache/rorqual`: snapshots de proveedores)
y `state` (`$XDG_STATE_HOME/rorqual` o `~/.local/state/rorqual`, reservada). En Windows se usan
`%APPDATA%` y `%LOCALAPPDATA%`. `RORQUAL_HOME` prevalece sobre las cuatro raíces y las apunta al
mismo directorio. Si existe `~/.rorqual` y no hay home XDG poblado, se adopta con aviso visible sin
mover archivos en el arranque; la migración es la orden explícita
`rorqual migrate-home [--dry-run]`, que copia cada entrada conocida, falla cerrado ante colisiones
antes de escribir y conserva `~/.rorqual`.

**Consecuencias y lo que se asume.** Los datos duraderos, la configuración y la caché quedan
separados con la convención estándar del sistema operativo y preparados para almacenar cierres en
0.3.0. La guía de Deno actualiza `--allow-read` y `--allow-write` a las raíces XDG y `~/.rorqual`.
Ningún dato de usuarios de 0.1.x se pierde ni se mueve en silencio.

**Verificación.** `rorqual/tests/home.test.ts` (XDG por defecto, `XDG_*` absolutas/relativas,
Windows `%APPDATA%`/`%LOCALAPPDATA%`, override `RORQUAL_HOME`, `homeLayout`/`userSkillsRoots` con
`HomeRoots`), `rorqual/tests/home-migrate.test.ts` (`--dry-run`, partición `config`/`data`/`cache`,
preservación del origen y entradas desconocidas, fallo cerrado por colisión/ausencia/override),
`launcher/tests/{args,layout,launch}.test.ts` y pruebas e2e reales de adopción y `migrate-home` en
`hosts/deno/tests/modes.test.ts`, `hosts/node/tests/modes.test.ts` y
`hosts/node/tests/bun/modes.test.ts`; `deno task verify`, `deno fmt --check`, `deno lint`,
`deno task smoke:web`, `deno task build:npm`, `deno task publish:dry-run` y
`deno task smoke:artifacts` en 0.

**Compatibilidad.** Aditiva con adopción del home heredado `~/.rorqual` y comando de migración
explícito `rorqual migrate-home`; anunciada en `CHANGELOG.md` y `docs/versiones.md`.

## `@rorqual/webui` generalizado en capas y subpaths tipados (D320)

**D320 · `@rorqual/webui` es una base general de cliente web, sistema de diseño y widgets del
harness, no una librería de chat; se organiza en capas ortogonales con subpaths tipados.** (cerrada)

**Contexto.** Tras `D318`, `@rorqual/webui` nació como el paquete de `/lib/*` compartidos entre
`web-basic` y `web-a2ui`. Eso dejó acoplamientos de chat y de A2UI dentro del paquete (`sendAction`
en `api.js`, `.message-content` en `markdown.css`, estilos de tema dentro de `settings-window.css`,
helpers legados de `web-basic` junto al panel de proveedores en `model-catalog.js`), tokens de forma
duplicados en `basic/styles.css` y `a2ui/styles.css`, y un único export raíz (`assets`, `version`)
que impedía importar el cliente o los widgets desde código en otras aplicaciones web.

**Alternativas.** (1) Mantener `webui` como cajón de activos internos de `web-basic`/`web-a2ui` y
esperar a `0.4.0` para abrir subpaths. (2) Convertir `webui` en una librería de componentes de chat.
(3) Separar `webui` en capas generales sin acoplamiento a chat (headless, sistema de diseño/temas
v2, widgets de infraestructura del harness y markdown opt-in) y publicar sus subpaths tipados ahora
manteniendo intacta la raíz de assets.

**Decisión.** Se adopta la alternativa 3 ([`mejoras/webui.md`](mejoras/webui.md)).

- **Frontera limpia:** `api.js` retira `sendAction` (específico de A2UI) y expone
  `request(path, init)` genérico; `sse.js` añade _jitter_ al backoff y omite `?since=` tras recibir
  `Last-Event-ID`; `tabs.js` generaliza `settings-tabs.js` (que queda como alias compatible) con
  soporte `Home`/`End` y `destroy()`; `provider-panel.js` se separa de `model-catalog.js` con `doc`
  inyectable, filtro de modelos en catálogos largos y mensajes seguros por `ApiError.code`;
  `markdown.css` pasa a clases neutras (`.rq-prose`, `.md-code`) y `code-copy.js` añade respaldo de
  portapapeles sin `navigator.clipboard`.
- **Sistema de diseño y temas v2:** `tokens.css` centraliza los tokens de forma del kit (eliminando
  el `:root` duplicado en `web-basic` y `web-a2ui`); `kit.css` ofrece primitivas neutras `.rq-*`;
  `theme-settings.css` se separa de `settings-window.css`; `theme.js` y `theme-settings.js` añaden
  preferencia `system` reactiva (`matchMedia`) y swatches CSP-safe mediante
  `[data-tema][data-theme]` en `themes.css`.
- **Capa headless y subpaths programáticos:** se añade `session-stream.js`
  (`createSessionController`, sin DOM) y se publican cuatro subpaths tipados en JSR y npm:
  `@rorqual/webui/client`, `@rorqual/webui/themes`, `@rorqual/webui/markdown` y
  `@rorqual/webui/widgets`, con tipos estructurales que no requieren `lib: ["DOM"]` y publican sin
  `--allow-slow-types`. El entrypoint raíz `@rorqual/webui` conserva
  `{ assets, WebAsset, version }`.

**Consecuencias y lo que se asume.** Cualquier aplicación web sobre `rorqual serve` (dashboard,
monitor, panel operativo, IDE o chat) puede reutilizar por separado el cliente headless, los tokens/
temas v2, los widgets de infraestructura o el markdown seguro. Lo específico de chat (composer,
colas, burbujas, `followTail`) permanece en los shells conversacionales aunque se repita. La paridad
y contrastes del contrato de temas v2 vuelven a verificarse automáticamente en
`web/tests/themes.test.ts`.

**Verificación.** `deno task verify` en 0 (Deno, Node y Bun: `check`, `check:no-host`,
`check:version`, suites compartidas con `web/tests/themes.test.ts` y `web/tests/webui.test.ts`,
contratos de plataforma y de modos); `deno fmt --check` y `deno lint` sobre lo tocado en 0;
`deno task smoke:web` en 0 (36 comprobaciones); `deno task build:npm` (11 paquetes),
`deno task publish:dry-run` (10 paquetes JSR sin `--allow-slow-types`) y `deno task smoke:artifacts`
(incluyendo consumidor TypeScript estricto con `skipLibCheck: false` importando los 4 subpaths
nuevos sin `lib: ["DOM"]`) en 0.

**Compatibilidad.** Aditiva en exports públicos (`./client`, `./themes`, `./markdown`, `./widgets`)
y rutas `/lib/*` nuevas; `sendAction` sale de `api.js` (era interno de `web-a2ui`, que pasa a usar
`api.request`); `settings-tabs.js` y las re-exportaciones de `model-catalog.js` conservan
compatibilidad con las rutas existentes.

## Sandbox de procesos en Windows 11 24H2+ con Microsoft MXC (D321)

**D321 · El backend de Windows usa Microsoft MXC (`@microsoft/mxc-sdk` / `wxc-exec.exe`) con patrón
de dos mitades y grado `partial` (cierra P37).** (cerrada)

**Contexto.** En la Fase 16 (**D233–D238**), Windows quedó sin backend nativo de contención
(**P37**) porque compilar y distribuir un helper propio violaba **D238** y abría **P38**. Microsoft
Execution Containers (`microsoft/mxc`, licencia MIT) se distribuye en npm como `@microsoft/mxc-sdk`
(`node >= 24.0.0`), cuyo paquete incluye los ejecutables firmados `bin/x64/wxc-exec.exe` y
`bin/arm64/wxc-exec.exe` para confinar procesos sobre `ProcessContainer` /
`CreateProcessSecurityEnvironment` en Windows 11 24H2+ sin privilegios de administrador ni mutación
de ACLs NTFS.

**Alternativas.** (1) Compilar y distribuir un helper propio en Rust/C++ basado en
`WRITE_RESTRICTED` + ACLs NTFS (reabre **D238** y **P38**, muta DACLs del workspace). (2) Invocar la
API in-process de `@microsoft/mxc-sdk/v1` (rompe **D233** al acoplar el `CommandRunner` y carga
bindings nativos `koffi`/`node-pty` con fricción en Deno y Bun). (3) Exigir al usuario descargar
`wxc-exec.exe` manualmente y ponerlo en `PATH` (contradice cómo se distribuye MXC y degrada la
instalación del CLI en Windows). (4) Incluir `@microsoft/mxc-sdk` en los arneses y resolver
automáticamente `bin/<arch>/wxc-exec.exe` desde un puente efímero `mxc-runner` + módulo puro en
`@rorqual/sandbox`.

**Decisión.** Se adopta la alternativa 4. `@rorqual/sandbox` incorpora la validación Win32
(rechazando raíces de volumen, UNC y WSL), la construcción del esquema `1.0.0` (`processcontainer`,
UI básica sin clipboard ni inyección, `fallback.allowDaclMutation: false`,
`telemetry: { enabled:
false }`, red abierta según **D235**, `captureDenials` en modo `"block"` y
sin `timeout` interno para conservar el `AbortSignal` de `shell`), el protocolo de probe en dos
pasos (`wxc-exec.exe
--probe` + corrida real en `read-only`) y la orquestación pura
`executeMxcRunner`. Cada host (`hosts/deno`, `hosts/node`) aporta su `mxc-runner` y declara
`@microsoft/mxc-sdk` (`^1.2.0`): `optionalDependencies` en `@rorqual/harness-node` (instalada por
defecto en Node/Bun sin bloquear plataformas sin `node-pty`) e import de
`npm:@microsoft/mxc-sdk@^1.2.0/package.json` en `@rorqual/harness-deno` (cachea el tarball en
`DENO_DIR` sin cargar `koffi`/`node-pty` ni correr scripts). Orden de resolución: `RORQUAL_MXC_EXEC`
→ `@microsoft/mxc-sdk/bin/<arch>/wxc-exec.exe` → `PATH`. `shell` aplica coincidencia
case-insensitive para `envAllowlist` cuando `pathStyle ===
"win32"`. El grado reportado es
`"partial"` (**D236**). Windows 10 y Windows 11 < 24H2 fallan cerrado.

**Consecuencias y lo que se asume.** `@rorqual/sandbox` sigue 100 % libre de APIs de host
(`check:no-host`) y sin binarios propios, y al instalar el CLI en Windows `wxc-exec.exe` ya queda
disponible sin pasos manuales. Las denegaciones se clasifican con la firma canónica
`[rorqual-mxc: denied]` emitida por `mxc-runner` solo cuando `captureDenials` registra una
denegación de escritura de archivo del kernel (`accessType` de escritura, descartando lecturas
incidentales como `read C:\` y aperturas de directorio con barra final como `WindowsApps\…\`),
evitando falsos positivos y dependencias del idioma/OEM de Windows. Como `@microsoft/mxc-sdk` empaca
binarios de varias plataformas (~124 MB descomprimido), quedar en `optionalDependencies` en npm
evita romper entornos restringidos si falla un postinstall de `node-pty`. **P37 queda cerrada.**

**Verificación.** Pruebas puras y de orquestación en `sandbox/tests/mxc.test.ts` y
`sandbox/tests/probe.test.ts`, prueba de `envAllowlist` Win32 en `rorqual/tests/shell.test.ts`,
pruebas de `mxc-runner` y resolución automática de `@microsoft/mxc-sdk` en los tres arneses,
`deno task verify`, `deno fmt --check`, `deno lint`, `deno task build:npm` y
`deno task publish:dry-run` en 0 en Linux, más corrida verde de `deno task smoke:containment` (16
comprobaciones: escritura en workspace, bloqueo fuera con `[sandbox: mxc]` y
`[rorqual-mxc: denied]`, `%TEMP%` aislado en AppContainer, fallo normal `exit 7` sin firma,
`read-only` bloqueado y `timeout` matando el árbol en 736 ms) en Windows 11 24H2+ real.

**Compatibilidad.** Aditiva en `@rorqual/sandbox` y en los arneses (`@microsoft/mxc-sdk`,
`RORQUAL_MXC_EXEC`, `RORQUAL_MXC_CONTRACT`); sin cambios de comportamiento en Linux ni macOS.

## Endurecimiento de A2UI y re-montaje de superficies congeladas (D322)

**D322 · A2UI conserva JSON directo como formato de inferencia con prompt y errores accionables, y
el cliente re-monta abajo una superficie congelada cuando el agente la actualiza.** (cerrada)

**Contexto.** Una sesión real en `web-a2ui` con `deepseek-flash` destapó dos fallos de contrato: (1)
tras dispararse una `action.event`, el cliente congelaba la superficie y descartaba cualquier
`updateComponents`/`updateDataModel` posterior con un aviso gris mientras el host seguía aceptando
el lote como válido, rompiendo los flujos multi-turno sobre un mismo `surfaceId`; y (2) el modelo
produjo cinco rechazos de validación consecutivos en piezas que `launcher/src/a2ui/prompt.ts` no
documentaba (`updateDataModel` con `path`/`value` en lugar de `dataModel`, `@checks` con
`{ condition, message }`, y los tipos internos de `KeyValue.rows` y `Select.options`), agravados por
errores de `protocol.js`/`surface.js` que no indicaban las claves permitidas ni la forma esperada.

**Alternativas.** (1) Rechazar desde el host toda actualización a superficies congeladas y obligar
al modelo a emitir nuevos `surfaceId` por turno (contradice el contrato estándar de A2UI v1.0, donde
los agentes actualizan la misma superficie tras una acción, y choca con `maxSurfaces: 4`). (2)
Sustituir o duplicar el JSON directo de `render_ui` con un DSL compacto como **A2UI Express**
(introduce un compilador propio antes de medir el rendimiento del JSON directo bien documentado y
reduce compatibilidad con modelos pequeños o rápidos en OpenRouter). (3) Conservar JSON directo
endureciendo el prompt y los mensajes de error del validador, y hacer que el cliente re-monte una
instancia viva nueva en el turno actual cuando llega una actualización sobre una superficie ya
congelada, preservando arriba el bloque congelado como registro histórico.

**Decisión.** Se adopta la alternativa 3. En el cliente (`web/a2ui/lib/surfaces.js` y
`web/a2ui/app.js`), el ciclo de vida de superficies en el transcript distingue cuatro transiciones
aplicadas tanto en vivo como en replay cronológico: una superficie viva se actualiza en su sitio sin
remontar; una superficie congelada por acción permanece inerte arriba y, si recibe
`updateComponents` o `updateDataModel` sobre el mismo `surfaceId`, monta una nueva instancia viva en
el turno actual; y `deleteSurface` retira del DOM una superficie viva pero solo desvincula una
congelada para conservar el historial. En el host y núcleo (`launcher/src/a2ui/prompt.ts`,
`web/a2ui/lib/a2ui/protocol.js`, `web/a2ui/lib/a2ui/surface.js`), el prompt documenta explícitamente
los cuatro sobres, la forma de `@checks`, `Action` y los campos de `KeyValue.rows`/`Select.options`
derivados de `catalog.json`, añade `@checks` a `EXAMPLE_MESSAGES` y suma `EXAMPLE_UPDATE_MESSAGES`
validado contra el store; los errores de validación añaden claves permitidas, componentes/funciones
disponibles y tipos dinámicos esperados. **A2UI Express** queda anotado como idea abierta futura,
sin compromiso.

**Consecuencias y lo que se asume.** Conviven los flujos _one-shot_ (la tarjeta se congela y no
vuelve a abrirse) y los multi-turno sobre un mismo `surfaceId` sin pedirle reglas especiales al
modelo ni agotar el límite de 4 superficies vivas; al recargar, cada `uiSnapshot` congela la
instancia de su turno en orden cronológico y deja viva la última si hubo actualización posterior. Se
asume que el formato de inferencia sigue siendo JSON directo estándar A2UI v1.0; solo si pruebas
reales con varios modelos muestran fricción por verbosidad en superficies grandes se evaluará un
compilador opcional de A2UI Express en el host.

**Verificación.** Pruebas unitarias en `web/tests/surfaces.test.ts` (re-montaje de congeladas,
múltiples ciclos sin agotar `maxSurfaces`, `deleteSurface` viva vs congelada y replay cronológico
con múltiples snapshots), `launcher/tests/a2ui.test.ts` (validación de `EXAMPLE_MESSAGES` con
`@checks`, `EXAMPLE_UPDATE_MESSAGES`, cobertura del prompt y errores accionables) y
`web/tests/a2ui.test.ts`, paridad de assets (`web/tests/assets.test.ts`), `deno task generate:web`,
`deno lint` y `deno task verify` en 0 (Deno, Node y Bun).

**Compatibilidad.** Aditiva en `@rorqual/web-a2ui` (nuevo asset `/a2ui/lib/surfaces.js`) y en los
mensajes de error de validación del núcleo A2UI; el formato de sesión `.jsonl`, el catálogo v1 y el
protocolo de transporte no cambian.

## Colapsado uniforme de bloques y reubicación de superficies actualizadas en `web-a2ui` (D323)

**D323 · En `web-a2ui`, todos los bloques no conversacionales se colapsan a una línea con resumen
truncado, las superficies congeladas se minimizan automáticamente y toda actualización de superficie
re-renderiza la versión más reciente expandida en el turno actual.** (cerrada)

**Contexto.** Una partida completa de varias jugadas en móvil sobre `web-a2ui` tras **D322**
confirmó el re-montaje de congeladas, pero expuso dos problemas de ergonomía en el transcript: (1)
las tarjetas `render_ui` congeladas, los rechazos de `render_ui` y los recibos de acción
(`message--action`) permanecían abiertos a pantalla completa, saturando el scroll entre turnos; y
(2) cuando la persona respondía por texto en el composer (sin congelar la superficie previa) y el
agente actualizaba el mismo `surfaceId`, el cliente actualizaba la tarjeta varios turnos arriba y en
el turno actual solo mostraba `"Actualizó la superficie …"`, obligando a scrollear hacia arriba en
cada jugada.

**Alternativas.** (1) Mantener `render_ui` sin botón de plegado y actualizar en el sitio original
(mantiene la fricción de scroll cuando se alterna chat y superficie, y llena el historial de
tarjetas congeladas abiertas). (2) Crear un panel lateral separado del chat para la superficie viva
(rompe la premisa inline del canvas en móvil y añade cromo nuevo). (3) Unificar todos los bloques no
conversacionales (`render_ui`, tools y recibos de acción) en la fila colapsable de una línea con
resumen truncado y botón `Expandir`/`Contraer`, contrayendo automáticamente toda tarjeta congelada o
reemplazada y reubicando/re-renderizando siempre la superficie actualizada expandida en el turno
actual.

**Decisión.** Se adopta la alternativa 3. En `web/a2ui/lib/calls.js`, `callSummary("render_ui", …)`
resume la operación y los `surfaceId` del lote (`renderUiSummary`), y `actionSummary` compone una
sola línea truncada con `…` para los recibos de acción. En `web/a2ui/lib/surfaces.js`, una nueva
llamada `render_ui` sobre una superficie aún viva emite `{ kind: "relocate", previousRef }` en lugar
de actualizar en silencio arriba. En `web/a2ui/app.js` y `web/a2ui/styles.css`, todas las tarjetas
`render_ui` y los recibos de acción usan la misma cabecera `.call__head` de una línea con
`Expandir`/`Contraer` y padding compacto: la superficie viva o recién actualizada nace expandida en
el turno actual (reubicando su `figure` cuando venía viva y contrayendo la tarjeta previa como
`actualizada`); al congelarse por acción (en vivo o en replay cronológico) su tarjeta se contrae a
una línea como `congelada` preservando el bloque congelado en su cuerpo; los rechazos, borrados y
recibos de acción exitosos nacen colapsados a una línea (un envío de acción fallido nace expandido
para mantener visible el error). Los mensajes de texto del usuario y del agente no se colapsan.

**Consecuencias y lo que se asume.** La persona siempre tiene la superficie activa lista y expandida
al pie de la conversación —tanto si interactúa por botones como por chat—, mientras el historial de
tools, acciones, rechazos y estados congelados queda en filas compactas de una línea inspeccionables
a demanda. Las ediciones locales en inputs (`onDataChange`) siguen actualizando el contenedor vivo
en su sitio sin remontar ni perder foco.

**Verificación.** Pruebas unitarias en `web/tests/calls.test.ts` (`renderUiSummary` y
`actionSummary`), `web/tests/surfaces.test.ts` (`relocate` con `previousRef`, re-montaje de
congeladas y replay cronológico) y `web/tests/assets.test.ts`, más `deno task generate:web`,
`deno fmt --check`, `deno lint` y `deno task verify` en 0 (Deno, Node y Bun).

**Compatibilidad.** Puramente visual y de cliente en `@rorqual/web-a2ui`; sin cambios en el
protocolo A2UI, el host, las rutas HTTP ni el formato `.jsonl`.

## Techo de modo de ejecución por despliegue (D324)

**D324 · El despliegue fija un techo de modo de ejecución con `--max-execution-mode`: las peticiones
explícitas que lo superan fallan cerradas con `mode_exceeds_ceiling` (403), las sesiones existentes
con un modo mayor quedan bloqueadas sin tocar su `.jsonl`, y el perfil solo puede recortar su
default con aviso.** (cerrada)

**Contexto.** `--execution-mode` fija el default de las sesiones nuevas, no un máximo.
`POST
/sessions` acepta `{ mode }` de cualquier principal autenticado y no lo compara con el
arranque; el perfil vive en el home del usuario y no es límite del operador. Un cliente con cookie o
bearer puede crear una sesión `full` aunque el proceso se arrancara en `read-only`, como reconoce
`dev-docs/confianza.md` §5. La jerarquía de modos es `read-only < workspace-write < full`; el techo
debe ser una política del host y no una opción del perfil.

**Alternativas.** (1) Mantener `--execution-mode` como default sin techo. (2) Añadir un techo con
default `full` siempre, que solo protege si el operador lo activa. (3) Añadir `--max-execution-mode`
cuyo default derive de `--execution-mode`, con fallo cerrado en peticiones explícitas, recorte con
aviso en defaults de perfil y bloqueo de sesiones existentes por encima. Se adopta (3).

**Decisión.**

- **Flag y precedencia.** `--max-execution-mode` acepta `read-only`, `workspace-write` o `full`; si
  no se indica, el techo es el valor resuelto de `--execution-mode`. Si ambos flags se indican y
  `execution-mode > max-execution-mode`, es un error de uso con salida 2 antes de montar nada. Si
  solo se indica `--max-execution-mode`, el default implícito se recorta al techo con aviso; si el
  perfil fija un modo mayor que el techo, se recorta al techo con aviso y el perfil no puede
  elevarlo.
- **Fallo en peticiones explícitas.** Un `mode` explícito por encima del techo falla cerrado con
  `mode_exceeds_ceiling`, HTTP 403. La comprobación del techo ocurre antes que la de disponibilidad
  del backend (501). No hay recorte silencioso para una petición explícita.
- **HTTP.** `GET /execution-modes` publica el techo como campo nuevo y mantiene el formato actual,
  incluido `available: false` para los modos que el cliente no debe ofrecer; informa del default
  efectivo. `POST /sessions` sigue acotado a la sesión: el cuerpo mantiene solo `mode` y `model`,
  sin default ni techo del host, y solo valida un `mode` explícito contra el techo.
- **Sesiones existentes.** Si el modo almacenado en una sesión supera el techo vigente, `open`,
  `run`, `reload`, `fork` y `clone` fallan con `403 mode_exceeds_ceiling`; `list`, `view` y `delete`
  siguen funcionando y exponen la sesión como bloqueada, con
  `blocked: { reason: "mode_exceeds_ceiling", mode, ceiling }`. El `.jsonl` no se modifica y el
  formato no sube de versión.
- **Cobertura.** La regla se aplica en CLI, HTTP, clientes web, ACP y subagentes; la UI puede
  ocultar opciones, pero el servidor es quien decide. El techo no es un sandbox: si el modo es
  permitido pero el backend no puede aplicarlo, sigue fallando el backend (501). El modo sigue
  siendo inmutable en la sesión; no se abre el cambio en caliente.
- **Documentación requerida al implementar.** Explicar en `docs/uso.md` la jerarquía
  `read-only < workspace-write < full`, el flag `--max-execution-mode`, la precedencia entre perfil,
  `--execution-mode` y techo, el recorte con aviso, el error de uso de flags, el 403 de peticiones
  explícitas y la señal `blocked` de sesiones existentes. En `docs/capacidades.md` debe quedar claro
  que el techo no sustituye al sandbox y cómo se combina con la disponibilidad del backend.
  Sustituir en `dev-docs/confianza.md` la frase «El selector no es un tope» por la política nueva.
  Anotar en `docs/versiones.md` el cambio de comportamiento cuando `--execution-mode` deje de ser
  solo un default.

**Consecuencias y lo que se asume.** Un despliegue puede limitar de forma real el modo de sus
sesiones sin confiar en el cliente ni en el perfil; el caso por defecto (sin flags, `full`) no
cambia. Un arranque con `--execution-mode` menor que `full` pasa a limitar también a los clientes,
cambio de comportamiento que se anuncia en `docs/versiones.md`. Las sesiones existentes con un modo
mayor quedan visibles pero no ejecutables hasta que el operador suba el techo o las elimine. No hay
techo por usuario o tenant y no cambia la inmutabilidad del modo.

**Verificación.** Matriz de resolución de flags y perfil (default, recorte con aviso, error de uso
con salida 2); `POST /sessions` con `mode` explícito por encima del techo devuelve 403 antes del 501
de backend; `list`/`view`/`delete` funcionan con sesiones bloqueadas y
`open`/`run`/`reload`/`fork`/`clone` devuelven 403 sin modificar el `.jsonl`; `GET /execution-modes`
conserva `available: false` y publica el techo; prueba con cookie y bearer y en Deno, Node y Bun.

**Compatibilidad.** Aditiva en el flag, el campo del endpoint y la señal `blocked`; rupturista
pre-1.0 en el comportamiento de `--execution-mode` cuando se usa como techo implícito y en el
rechazo de sesiones que antes se abrían. No cambia el formato `.jsonl` ni la versión del paquete. Se
anuncia en `docs/versiones.md` y en el `CHANGELOG` al publicarse.

## Posicionamiento SDK-first y camino dorado web-a2ui (D325)

**D325 · Rorqual se posiciona como harness/SDK embebible primero; `web-a2ui` es el camino dorado
para usarlo y usarlo en el desarrollo de sí mismo, `web-basic` la alternativa minimalista, ACP la
integración con editores, CLI la superficie de automatización y A2UI el diferenciador. El camino
dorado debe funcionar al mismo nivel en Deno, Node y Bun.** (cerrada)

**Contexto.** El README presenta a la vez una librería embebible y un CLI de código; el repo tiene
SDK, servicios y clientes web, y ACP está cerrado y validado contra un editor. ACP resuelve el uso
sin UI propia, pero no ejerce el potencial completo del harness: el protocolo no tiene `fork`, el
modo se fija al crear la sesión, el cliente no elige modelo, los MCP del cliente se ignoran y no hay
imágenes ni audio. Los clientes web ejercitan sesiones, streaming, tools, aprobaciones, perfiles,
subagentes, MCP, extensiones y A2UI, y además usan `@rorqual/webui`, que forma parte de la oferta
SDK. Faltaba fijar cuál era la superficie de referencia y el recorrido que la valida.

**Alternativas.** (1) SDK-first con ACP como camino dorado: barato porque ACP ya está hecho, pero no
valida A2UI, la UI ni la mayoría de las superficies del harness y obliga a depender del editor. (2)
CLI-first: compite de frente con agentes de código maduros y arrastra el roadmap hacia UX y soporte
de sistema operativo. (3) SDK-first con `web-a2ui` como camino dorado, `web-basic` como alternativa
minimalista, ACP como integración de editor y CLI como automatización. Se adopta (3).

**Decisión.**

- **Jerarquía de producto.** SDK/harness embebible primero; `web-a2ui` como camino dorado de uso y
  dogfooding; `web-basic` como alternativa minimalista; ACP como integración con editores; CLI como
  superficie de automatización; A2UI y `@rorqual/webui` como diferenciador y base para quien
  construye su propia interfaz, no como identidad única del producto.
- **Tres runtimes equivalentes.** El camino dorado se define y verifica al mismo nivel en Deno, Node
  y Bun. No hay un runtime canónico distinto de los otros para este recorrido.
- **Puerta del camino dorado.** Se acepta si se cumple este recorrido: (1) arranque limpio con el
  CLI publicado y `rorqual web-a2ui` sin pasos manuales adicionales, con onboarding de proveedor
  desde la web si falta; (2) sesión sobre el repositorio de Rorqual con el perfil `a2ui`, el modo de
  ejecución y el modelo elegibles desde la interfaz; (3) tarea real con lectura y edición, con
  streaming, tool calls, aprobaciones y al menos una superficie generada con `render_ui`; (4)
  cancelar un run, recargar la página y reabrir la sesión después de reiniciar el proceso sin perder
  el historial; (5) ver los cambios desde la web sin abrir una terminal; (6) usar ese recorrido para
  un cambio real en Rorqual y registrar como `P` o propuesta las fricciones.
- **Fuera de la puerta.** Paridad visual con otros productos, móvil, todos los componentes A2UI y
  detalles de tema o configuración que no bloqueen el recorrido. `web-basic` se mantiene y se
  prueba, pero no es el objetivo de nuevas capacidades salvo que el camino dorado lo pida. ACP se
  conserva como integración de editor, sin ampliar su alcance para cubrir lo que el camino dorado ya
  cubre.
- **Dogfooding.** El uso de `web-a2ui` para desarrollar Rorqual es un criterio de validación real,
  no una prueba automática más; las fricciones relevantes se anotan y no se exige que cualquier
  carencia de UI bloquee un release.

**Documentación.** El README y la presentación del repositorio ordenan la propuesta como SDK/harness
primero y explican el papel de `web-a2ui`, `web-basic`, ACP y CLI. `docs/uso.md` presenta `web-a2ui`
como recorrido de referencia y `web-basic` como alternativa minimalista, sin fijar Deno como runtime
preferente.

**Consecuencias y lo que se asume.** Se acepta invertir en la UI de `web-a2ui` hasta que el bucle de
dogfooding sea fiable, aunque la UI no compita en pulido; A2UI y `@rorqual/webui` ganan prioridad
como parte del producto y no solo como muestra. La verificación del camino dorado cuesta más porque
se exige en tres runtimes. ACP no desaparece ni se degrada, pero no absorbe el trabajo de UI. No hay
cambio de código en este registro.

**Verificación.** Recorrido manual completo de la puerta en Deno, Node y Bun; onboarding, modelo,
modo, aprobaciones, `render_ui`, cancelación, recarga y reapertura tras reinicio; registro del
dogfooding real en [`development-log.md`](development-log.md). `web-basic` y ACP sin regresión en
los smokes existentes. La puerta no se automatiza: un recorrido de extremo a extremo con un modelo
no es determinista y no se usa como criterio de aceptación. Sin cambio de formato de sesión, de API
pública ni de paquetes en este registro. El protocolo manual está en
[`camino-dorado.md`](camino-dorado.md).

**Compatibilidad.** La decisión es de posicionamiento y prioridades; no cambia contratos, formato de
sesión ni paquetes. Las eventuales mejoras del camino dorado seguirán la política de compatibilidad
de cada superficie.

## Núcleo estable, superficies en evolución y versionado en bloque (D326)

**D326 · El núcleo estable es la librería publicada y los formatos persistentes; A2UI y
`@rorqual/webui` quedan en evolución, las superficies de aplicación conservan su política y todos
los paquetes se versionan en bloque.** (cerrada)

**Contexto.** D325 fija el posicionamiento SDK/harness-first. La política de compatibilidad de la
serie 0.x ya permite rupturas en `MINOR` con aviso y migración, pero no había una clasificación de
qué parte del producto debe tratarse como núcleo estable. El consumidor de la librería tiene que
poder saber qué superficie puede usar con confianza y qué otra puede moverse con más frecuencia; sin
esa frontera, la política de versionado se queda en una intención. La API pública del SDK aún está
por definir en [`mejoras/api-publica.md`](mejoras/api-publica.md).

**Alternativas.** (1) Estabilidad solo en la práctica, sin clasificación explícita. (2) Declarar
estable todo lo publicado, incluidos A2UI y `@rorqual/webui`. (3) Declarar núcleo estable solo la
librería publicada y los formatos persistentes, con las superficies de aplicación en su política y
A2UI/`@rorqual/webui` en evolución; versiones independientes por paquete. (4) La misma clasificación
de la opción 3 con versionado en bloque de toda la familia. Se adopta (4).

**Decisión.**

- **Núcleo estable.** La librería publicada —`@rorqual/stroma`, `@rorqual/harness` (raíz y futuro
  subpath `./agent`), los paquetes de plataforma, `@rorqual/providers` y `@rorqual/sandbox`— y los
  formatos persistentes de sesión y perfil. En esta superficie, un `PATCH` es compatible y una
  ruptura exige `MINOR`, aviso, documentación y migración cuando toque datos, según la política de
  [`metodologia.md`](metodologia.md) §8.
- **Superficies de aplicación.** CLI, HTTP/SSE, ACP y los clientes web mantienen la política de
  compatibilidad de su superficie documentada; no se presentan como parte del núcleo estable del
  SDK.
- **En evolución.** El contrato y el kit A2UI y los subpaths de `@rorqual/webui` pueden cambiar con
  más frecuencia. Los cambios que afecten a consumidores se anuncian y se documentan cuando
  corresponda, pero no se promete estabilidad de SDK sobre ellos por ahora.
- **Versionado en bloque.** Todos los paquetes publicados de la familia comparten versión y se
  publican juntos. No se introducen versiones independientes por paquete; el mapa de paquetes y
  `deno task check:version` siguen siendo la fuente de esa igualdad.
- **Alcance temporal.** La serie `0.MINOR.PATCH` sigue siendo el marco de trabajo; no se fija una
  meta de versión ni una fecha para cambiar este esquema.
- **Documentación.** [`docs/versiones.md`](../docs/versiones.md) publica esta clasificación y la
  regla de versionado en bloque. La propuesta de API pública del SDK se apoya en ella para delimitar
  qué se promete.

**Consecuencias y lo que se asume.** Un consumidor puede distinguir la superficie de librería y los
formatos que tiene derecho a esperar estables de las piezas que siguen moviéndose. A2UI y
`@rorqual/webui` conservan libertad para evolucionar y el camino dorado `web-a2ui` sigue usándolos.
Todo el tooling de release mantiene una sola versión, a cambio de no poder publicar una pieza
experimental por separado sin revisar esa decisión. No cambia la política de deprecación ni la
necesidad de migrar formatos. No hay cambio de código en este registro.

**Verificación.** `deno task check:version` y el mapa de paquetes mantienen la versión compartida;
`docs/versiones.md` publica la clasificación y el versionado en bloque;
[`metodologia.md`](metodologia.md) §8.1 y §8.2 reflejan la política. Cuando exista, la prueba de
contrato de API de [`mejoras/api-publica.md`](mejoras/api-publica.md) debe cubrir la superficie del
núcleo estable; las migraciones de formato y la documentación de compatibilidad se actualizan en los
cambios que las toquen.

**Compatibilidad.** Es una decisión de clasificación y política; no cambia contratos de código,
formato de sesión ni versiones en este registro. Las futuras rupturas del núcleo siguen la regla
anunciada de `MINOR` con aviso y migración.

## Búsqueda web (`web_search`) con contrato único en cascada (D327)

**D327 · La búsqueda web usa un contrato único en cascada (`WebSearchService` + `web_search` en
`@rorqual/harness`), con adaptadores opt-in de nivel 1 (Brave, Tavily y SearXNG), respaldo nativo de
proveedor de nivel 2 vía `Llm.capabilities.webSearch`/`LlmRequest.webSearch`, y política por defecto
`web.search: "allow"` en las composiciones con capacidades.** (cerrada)

**Contexto.** Rorqual contaba únicamente con `http_fetch` (`web.ts`), que exige conocer la URL de
antemano. La propuesta [`archive/web-search.md`](archive/web-search.md) planteó cinco preguntas
abiertas (**WS1–WS5**) para dotar de búsqueda web transversal a los perfiles operativos sin acoplar
el núcleo a APIs de host ni a un buscador comercial único.

**Alternativas.** (1) Solo server tools nativas de proveedor LLM (excluye modelos locales y gateways
compatibles como DeepSeek, y saca la ejecución de `approval`). (2) Solo tool local con API key
propia (mayor fricción en el primer arranque). (3) Contrato único en cascada: nivel 1 con
adaptadores propios sobre `WebFetchPort` y nivel 2 como respaldo sobre búsqueda nativa del proveedor
LLM cuando no hay backend propio. Se adopta (3) en dos entregas: paso 1 en `@rorqual/harness` y
hosts (esta decisión) y paso 2 en los dialectos de `@rorqual/providers` (**P63**).

**Decisión.**

- **WS1 (Backend inicial, opt-in).** Se implementan tres adaptadores de nivel 1 sobre `WebFetchPort`
  sin APIs de host: **Brave Search** (`X-Subscription-Token`), **Tavily** (`Authorization: Bearer`)
  y **SearXNG** (`GET <baseUrl>/search?format=json`). Se resuelven de forma asíncrona al activar la
  sesión mediante `resolveWebSearchBackend` reutilizando `Credentials` (`<config>/credentials.json`
  con claves `web-search:brave`, `web-search:tavily`, `web-search:searxng-url` → variables
  `BRAVE_API_KEY`, `TAVILY_API_KEY`, `SEARXNG_URL`), con precedencia determinista
  `brave → tavily → searxng` o selector explícito `RORQUAL_WEB_SEARCH` (`brave`, `tavily`, `searxng`
  o `none`). Nunca se hace scraping oculto ni se siguen redirects automáticamente (evita fuga de
  cabeceras de credencial).
- **WS2 (Precedencia estricta en cascada).** `webSearchProvider` publica `WebSearchService` con
  `mode: "backend" | "provider" | "none"`:
  - Nivel 1 (`backend`): `webSearchTools` registra `web_search` en `ToolSet` y `runLoop` no envía
    `LlmRequest.webSearch`.
  - Nivel 2 (`provider`): `webSearchTools` no registra tool local; si el `Llm` activo declara
    `capabilities.webSearch === true`, `runLoop` solicita `authorizeProviderSearch` una vez por
    turno (misma puerta `approval.authorize` + auditoría `capability.operation`) y, si se autoriza,
    adjunta `LlmRequest.webSearch`.
  - Nivel 3 (`none` o `llm.capabilities?.webSearch !== true`): ni tool local ni
    `LlmRequest.webSearch`. `projectLlm`, `stampLlm` y `boundLlm` preservan `Llm.capabilities`.
- **WS3 (Política por defecto).** En las composiciones que montan `web` (`capabilities`, `a2ui`,
  `delegating`, `creator`), la clase `web.search` se añade a `kinds` con postura por defecto
  `"allow"` (sin pedir confirmación); cualquier perfil puede endurecerla a `"ask"` o `"deny"` en
  `approval.policy`, y el resto de las clases omitidas conservan `"ask"`. En nivel 2, un `"deny"`
  omite `LlmRequest.webSearch` sin interrumpir la conversación.
- **WS4 (`minimal`).** `minimalCompositionEntry` no monta `webSearch` ni `web_search` y conserva su
  contrato de cero herramientas.
- **WS5 (Limpieza HTML en `http_fetch`).** Queda fuera de este cambio; `http_fetch` no cambia su
  contrato ni su formato de salida.
- **Seguridad y límites.** Validación estricta de entrada (`query`, `maxResults`, `domains`,
  `recency`, `timeoutMs`), cupo por turno con reserva sincrónica (`maxSearchesPerTurn`, reiniciado
  por `runLoop` al abrir cada turno), lectura por stream con tope `maxResponseBytes`, rechazo de
  URLs no `http(s)` o con credenciales embebidas, saneo de controles y proyección `modelResult`
  delimitada como datos externos no confiables (`<web_search_results ... untrusted="true">`) con
  neutralización de etiquetas de cierre inyectadas.

**Consecuencias y lo que se asume.** El núcleo y los tres arneses (Deno, Node y Bun) quedan listos
para búsqueda web de nivel 1 con Brave, Tavily o SearXNG y fijan el contrato estable para el
respaldo nativo de proveedores sin romper el formato `.jsonl` ni `http_fetch`. El cableado de nivel
2 en `openrouter-chat`, `google-interactions`, `openai-responses` y `anthropic-messages` se sigue en
**P63**.

**Verificación.** Pruebas unitarias y de integración sin red en `rorqual/tests/web-search.test.ts`
(12 pruebas en Deno y Node: adaptadores, errores sin fuga de secretos, precedencia de credenciales,
aprobación, cupo concurrente, cascada de 3 niveles, composiciones, `boundLlm`, `toolView` y ACP),
smoke opt-in `deno task smoke:web-search` (5 comprobaciones sobre HTTP real), sonda adversarial
contra harness y servidor local (9 comprobaciones, incluida la carrera concurrente de cupo que
motivó la reserva sincrónica antes del primer `await`), `deno fmt --check`, `deno lint` y
`deno task verify` en 0.

**Compatibilidad.** Aditiva en `@rorqual/harness` (`WebSearchService`, `webSearchProvider`,
`webSearchTools`, adaptadores, `Llm.capabilities`, `LlmRequest.webSearch`), `hosts/deno` y
`hosts/node`; sin cambios en el formato `.jsonl`, `http_fetch` ni `minimal`.

## Respaldo nivel 2 de búsqueda web en `@rorqual/providers` (D328)

**D328 · Los dialectos oficiales de `@rorqual/providers` (`openrouter-chat`, `google-interactions`,
`openai-responses` y `anthropic-messages`) declaran `capabilities.webSearch: true` únicamente sobre
su origen oficial y traducen `LlmRequest.webSearch` a su server tool nativa; las rutas compatibles
(como DeepSeek en `openai-compatible` o `anthropic`) quedan excluidas para evitar fallos 400.**
(cerrada)

**Contexto.** D327 dejó fijado el contrato de respaldo de nivel 2 en `@rorqual/harness`
(`Llm.capabilities.webSearch` y `LlmRequest.webSearch`), pero los dialectos de `@rorqual/providers`
aún no anunciaban esa capacidad ni traducían el campo al cable. Un punto crítico era que plantillas
como `openai-compatible` o `anthropic` apuntada a DeepSeek (`https://api.deepseek.com/anthropic`)
comparten dialecto pero no soportan las server tools propietarias del proveedor oficial.

**Alternativas.** (1) Declarar `capabilities.webSearch: true` por dialecto sin mirar `baseUrl`
(provocaría 400 en DeepSeek y gateways compatibles). (2) Usar plugins legados
(`plugins: [{ id:
"web" }]` en OpenRouter, deprecado). (3) Comprobar el origen oficial del endpoint
en cada dialecto y emitir la server tool vigente en el array `tools` junto a las function tools de
Rorqual. Se adopta (3).

**Decisión.**

- **Guarda de origen oficial y de capacidades del modelo.** Un dialecto declara
  `capabilities: { webSearch: true }` solo cuando `route.baseUrl` apunta al origen oficial del
  proveedor (`https://openrouter.ai`, `https://api.openai.com`,
  `https://generativelanguage.googleapis.com`, `https://api.anthropic.com`), el modelo no declara
  `supportsTools: false` ni carece de tools/endpoint (`responses` en OpenAI, no `:batch` en
  OpenRouter). `openai-auto` propaga las capacidades del protocolo elegido (`responses` en `openai`,
  `chat` sin `webSearch` en `openai-compatible`).
- **Traducción en `tools[]` por dialecto:**
  - `openrouter-chat`:
    `{ type: "openrouter:web_search", parameters?: { max_results, allowed_domains } }`.
  - `openai-responses`: `{ type: "web_search", filters?: { allowed_domains } }`.
  - `google-interactions`: `{ type: "google_search" }`.
  - `anthropic-messages`:
    `{ type: "web_search_20250305", name: "web_search", max_uses?, allowed_domains? }`.
- **Tolerancia en lectura y stream.** `fromResponsesPayload`,
  `fromGoogleInteraction`/`GoogleInteractionStream` y
  `fromAnthropicPayload`/`anthropicMessagesDialect.stream` ignoran de forma segura los bloques/pasos
  de ejecución en servidor (`web_search_call`, `google_search_call`/`google_search_result`,
  `server_tool_use`/`web_search_tool_result`) sin alterar el contrato neutral de texto y function
  calling.

**Consecuencias y lo que se asume.** Al arrancar sin backend de nivel 1 configurado, las sesiones
sobre rutas oficiales de OpenRouter, OpenAI, Google o Anthropic habilitan búsqueda web en cascada
con cero configuración adicional y bajo la política `web.search` de la sesión; DeepSeek y los
gateways compatibles degradan limpiamente a nivel 1 o nivel 3 sin errores 400. La verificación en
vivo contra APIs reales con clave (en particular Anthropic, implementado sin cuenta activa) queda en
**P63** usando `deno task smoke:web-search`.

**Verificación.** Pruebas unitarias de cable, guarda de origen y stream en
`plugins/providers/{openai,openrouter,google,anthropic}/tests/llm-*.test.ts`, soporte opcional de
nivel 2 en `examples/web-search-smoke.ts`, `deno task publish:dry-run`, `deno fmt --check`,
`deno lint` y `deno task verify` en 0 (Deno, Node y Bun).

**Compatibilidad.** Aditiva en `@rorqual/providers`; sin cambios en el formato `.jsonl` ni en las
rutas compatibles existentes.

## Administración web de búsqueda (`web-search.json`, rutas `/web-search` y pestaña Buscador en `web-a2ui`, D329)

**D329 · La preferencia persistente de búsqueda web vive en `<config>/web-search.json` (sin
secretos; prevalece sobre `RORQUAL_WEB_SEARCH`), las credenciales siguen en
`<config>/credentials.json`, la administración se expone vía `webSearchAdmin` + `/web-search*` solo
en superficies administrativas web y la pestaña Buscador vive en `web-a2ui` usando primitivas
`.rq-*` del kit (añadiendo `.rq-switch` a `kit.css`).** (cerrada)

**Contexto.** D327 y D328 cerraron los niveles 1 y 2 de búsqueda web, pero configurarlos exigía
editar `credentials.json` a mano o exportar variables de entorno. En `web-a2ui`, Ajustes permitía
configurar proveedores y tema, pero no gestionar motores de búsqueda ni elegir entre cascada
automática, motor propio, respaldo nativo del proveedor LLM o desactivado.

**Alternativas.** (1) Guardar la preferencia dentro de `providers.json` (mezcla responsabilidades de
proveedores LLM con búsqueda). (2) Poner el panel completo en `@rorqual/webui` (infla la capa base
con un panel de dominio específico). (3) Almacén separado `<config>/web-search.json` con precedencia
archivo → `RORQUAL_WEB_SEARCH` → `auto`, rutas administrativas dedicadas `/web-search*` siguiendo el
patrón de `http-providers.ts` y panel propio en `web/a2ui/lib/web-search-panel.js` sobre las
primitivas mínimas `.rq-*` de `kit.css`. Se adopta (3).

**Decisión.**

- **Persistencia y precedencia.** `<config>/web-search.json`
  (`{ version: 1, mode, providerFallback }`) almacena la estrategia
  (`auto | brave | tavily | searxng | provider | none`) y el respaldo de nivel 2, nunca secretos.
  Precedencia: `web-search.json` → `RORQUAL_WEB_SEARCH` (conservando `none` → respaldo de nivel 2 de
  D327) → `auto` con `providerFallback: true`. `homeLayout` añade `webSearch` y `migrateHome`
  incluye `web-search.json` en `config`.
- **Administración y resolución dinámica.** `webSearchAdmin` (fuera del árbol de Stroma) gestiona
  lectura/escritura/reset de `web-search.json`, guardado/borrado validado en `credentials.json`,
  prueba de conectividad (`testBackend`, con `redirect: "manual"`, plazo y errores saneados sin
  fugas), inspección del soporte de nivel 2 del modelo predeterminado (`capabilities.webSearch`) y
  `resolveSession()`. `webSearchProvider` acepta `resolve` para aplicar los cambios en la próxima
  sesión, preservando el endurecimiento `providerFallback: false` de un perfil.
- **Rutas HTTP.** `webSearchRoutesComponent` monta `GET/PUT/DELETE /web-search`,
  `PUT/DELETE /web-search/backends/:id/credential` y `POST /web-search/backends/:id/test` en los
  modos web con `access: "principal"`, `cache-control: no-store`, límite de cuerpo y errores
  saneados.
- **UI y kit.** `@rorqual/webui` añade únicamente la primitiva `.rq-switch` en `web/ui/lib/kit.css`
  sobre los tokens v2 existentes (sin nuevos roles ni paneles específicos). `web/a2ui/index.html`
  enlaza `/lib/kit.css` y monta la pestaña **Buscador** con `web/a2ui/lib/web-search-panel.js`
  usando `api.request`, compatible con nivel 1, nivel 2 y desactivado, con prueba de motores y aviso
  de aplicación en la próxima sesión.

**Consecuencias y lo que se asume.** La configuración completa de búsqueda web (ambos niveles) queda
accesible desde `web-a2ui` en Deno, Node y Bun manteniendo `@rorqual/webui` minimalista. Los cambios
se aplican al abrir la próxima sesión sin recargar ni interrumpir la sesión en curso.

**Verificación.** Pruebas unitarias en `rorqual/tests/web-search-admin.test.ts` (7), HTTP en
`rorqual/tests/http-web-search.test.ts` (3) y UI/kit en `web/tests/web-search-ui.test.ts` (4),
paridad de assets (`web/tests/assets.test.ts`), sonda adversarial HTTP real (7 comprobaciones: 401
sin cookie, canje HttpOnly, `0600` y cero fugas de secretos, precedencia opción A, rechazo 400 de
entradas maliciosas/CRLF/`__proto__`, `testBackend` real con 200 OK, 302→403 cerrado y 500 sin fuga
de cuerpo), `deno fmt --check`, `deno lint` y `deno task verify` en 0.

**Compatibilidad.** Aditiva en `@rorqual/harness`, `@rorqual/launcher`, `@rorqual/webui`
(`.rq-switch`), `@rorqual/web-a2ui` y los tres hosts; `web-search.json` es opcional y conserva el
comportamiento anterior de D327 cuando no existe.

## Recorte de `@rorqual/webui` a primitivas mínimas (D330)

**D330 · `@rorqual/webui` conserva únicamente el sistema de diseño/temas v2, las primitivas `.rq-*`
(`kit.css`), el cliente headless (`@rorqual/webui/client`), el Markdown opt-in y `createTabs`; los
paneles y hojas específicos de Ajustes salen de `@rorqual/webui` y pasan a vivir en cada cliente
(`@rorqual/web-a2ui` y `@rorqual/web-basic`).** (cerrada)

**Contexto.** Tras `D318`, `D320` y `D329`, `@rorqual/webui` contenía paneles de dominio completo
(`provider-panel.js` ~28 KB, `theme-settings.js`, `settings-window.css`, `settings-tabs.js`) junto a
primitivas gráficas mínimas, generando asimetría (Buscador en `web-a2ui`, Proveedores y Tema en
`webui`) y acoplando la evolución de Ajustes al paquete base publicado.

**Alternativas.** (1) Mantener todos los paneles en `@rorqual/webui` y mover también Buscador allí
(infla la capa base con pantallas específicas de Rorqual). (2) Crear un cuarto paquete intermedio
para paneles de Ajustes (más superficie de publicación para solo dos clientes). (3) Recortar
`@rorqual/webui` a primitivas mínimas y mover los paneles de Ajustes a cada cliente, aceptando su
duplicación controlada entre `web-basic` y `web-a2ui`. Se adopta (3).

**Decisión.**

- **Retirados de `@rorqual/webui`:** `provider-panel.js`, `provider-settings.css`,
  `theme-settings.js`, `theme-settings.css`, `settings-window.css` y `settings-tabs.js`;
  `model-catalog.js` deja de re-exportar `provider-panel.js`; `@rorqual/webui/widgets` conserva solo
  `createTabs` y sus tipos.
- **Preservado en `@rorqual/webui/themes`:** `themeSourceLabel` y `activeThemeSummary` pasan a
  definirse inline como helpers puros en `web/ui/src/themes.ts` (sin dependencia DOM).
- **Propiedad en los clientes:** `web/a2ui/lib/` aloja sus propios `provider-panel.js`,
  `provider-settings.css`, `theme-settings.js`, `theme-settings.css` y `settings-window.css` bajo
  `/a2ui/lib/*`; `web/basic/lib/` aloja los suyos bajo `/lib/*`, manteniendo los tres paquetes sin
  solapamiento de rutas (`mergeWebAssets`).

**Consecuencias y lo que se asume.** `@rorqual/webui` queda ligero y enfocado en primitivas, temas
v2 y transporte headless; `web-a2ui` puede evolucionar sus pestañas de Ajustes sin afectar el
contrato de `@rorqual/webui`. Un arreglo en `provider-panel.js` o `theme-settings.js` que deba
aplicar también a `web-basic` se actualiza en ambos clientes.

**Verificación.** `deno task generate:web` (`web/ui`: 18 assets, `web/basic`: 12, `web/a2ui`: 22),
pruebas de assets y no-solapamiento (`web/tests/assets.test.ts`), pruebas de recorte y paneles
(`web/tests/webui.test.ts`, `web/tests/providers-ui.test.ts`), actualización de
`tools/artifact-smoke.ts`, `deno fmt --check`, `deno lint` y `deno task verify` en 0.

**Compatibilidad.** Rupturista en `@rorqual/webui` (superficie «en evolución» según `D326`): retira
exports de `@rorqual/webui/widgets`, assets `/lib/*` de paneles de Ajustes y la re-exportación en
`model-catalog.js`; anunciada en `CHANGELOG.md` y `docs/versiones.md`. Sin impacto en usuarios del
CLI ni en datos persistentes.

## Corrección del cálculo y corte de compactación (D331)

**D331 · La compactación opera solo sobre el tramo posterior a la última compactación, permite
cortar turnos largos con herramientas en fronteras `assistant`, acota el presupuesto del sumarizador
y descarta el `usage` pre-compactación en la proyección del contexto.** (cerrada)

**Contexto.** Una sesión larga disparó `HTTP 400` del proveedor al superar en más de 5× la ventana
del modelo (5,28 M frente a 1,04 M tokens). La inspección reveló tres defectos en la compactación
(D128, D129): (1) `selectCompactionCut` recorría el log completo desde la entrada 0, re-resumiendo
mensajes ya compactados y produciendo cortes sin avance, mientras `serializeConversation` y
`defaultSummarizer` enviaban `call.input` y textos extensos sin cota total; (2) el corte solo
aceptaba fronteras `user`, impidiendo compactar un turno agéntico largo con múltiples rondas de
tools; y (3) `contextOf` conservaba el `usage` pre-compactación de los mensajes `assistant`
retenidos, haciendo que `measureContext` reportase el tamaño anterior tras compactar.

**Alternativas.** (1) Mantener cortes únicamente en `user` y truncar solo resultados de tool (no
resuelve turnos largos con herramientas ni el crecimiento acumulado del sumarizador). (2) Reescribir
el formato `.jsonl` para almacenar marcas adicionales en los mensajes (rompe compatibilidad sin
necesidad). (3) Corregir el corte incremental y el respaldo en fronteras `assistant` en
`compaction.ts`, acotar la petición de `defaultSummarizer` según la ventana del modelo y omitir el
`usage` pre-compactación en `contextOf` manteniendo intacto el transcript durable. Se adopta (3).

**Decisión.**

- **Corte incremental sin no-op.** `selectCompactionCut` acota el camino al tramo desde
  `firstKeptEntryId` de la última entrada `compaction` (o tras ella si es `null`), evitando
  re-resumir historia previa y garantizando que todo corte avance.
- **Corte dentro de turnos largos con herramientas.** Se mantienen las fronteras `user` como primera
  opción; si el presupuesto cae dentro de un turno único largo o de un turno final que supera
  `2 × keepRecentTokens`, se corta en una frontera segura `assistant` (exigiendo pasos previos) sin
  separar nunca un `tool` de su llamada `assistant`. En `compactionComponent`, cuando hay ventana
  declarada, `keepRecentTokens` efectivo se acota a la mitad del umbral para evitar bloqueos en
  ventanas chicas.
- **Presupuesto del sumarizador.** `serializeConversation` trunca también `call.input`
  (`MAX_TOOL_CALL_INPUT_CHARS = 2000`) y mensajes `user`/`assistant` (`MAX_MESSAGE_CHARS = 16_000`);
  `renderSummaryRequest` acepta `maxChars` (recorte por el centro conservando inicio y cola) y
  `defaultSummarizer` calcula un presupuesto conservador a partir de `limit - reserveTokens` (o
  `DEFAULT_MAX_SUMMARY_CHARS = 200_000` sin ventana declarada).
- **Medición sin `usage` obsoleto.** `contextOf` omite el campo `usage` de los mensajes anteriores a
  la última entrada `compaction` al proyectar el contexto del modelo; `messagesOf` y los totales
  acumulados (`usageTotals`) conservan el historial intacto.

**Consecuencias y lo que se asume.** La compactación reduce el contexto también dentro de un mismo
turno de agente con muchas llamadas a herramientas, deja de re-enviar historia ya compactada al
sumarizador y actualiza el medidor inmediatamente después de compactar. La poda de tool results y la
recuperación de overflow siguen abiertas en `P12`.

**Verificación.** 7 pruebas de regresión nuevas (escritas primero en rojo) en
`rorqual/tests/compaction.test.ts` cubriendo corte incremental, no-op, corte en `assistant` con tool
calls paralelos y compactación consecutiva, truncado de `call.input` y `maxChars`, presupuesto de
`defaultSummarizer`, descarte de `usage` pre-compactación en medidor/vista y compactación automática
en un único turno largo; `deno fmt --check`, `deno lint` y `deno task verify` en 0.

**Compatibilidad.** Aditiva en `@rorqual/harness` (nuevas constantes exportadas y parámetro opcional
`maxChars` en `renderSummaryRequest`). Sin cambios en el formato `.jsonl` ni ruptura en sesiones
existentes.

## Flujo de autoría de extensiones sobre `ctx.fs`, caché por sesión (`buildId`) y `try_extension` (D332)

**D332 · La autoría de extensiones en `creator` adopta un flujo basado en archivos sobre el servicio
portable `ctx.fs` (`write`/`edit` → `build_extension` desde ruta → `try_extension` en árbol
desechable → `install_extension` por `buildId`), respaldado por una caché de sesión
(`authoringBuildCacheComponent`), manteniendo compatibilidad con el modo inline.** (cerrada)

**Contexto.** En `M16.4`, `build_extension` exigía el código completo como string inline (`entry`) e
`install_extension` exigía reenviar el manifiesto entero en JSON. Para corregir una línea en una
extensión de 500 líneas había que reemitirla completa (10–15k tokens por iteración), sin prueba en
seco ni diagnóstico antes de pedir aprobación humana. La nota
[`archive/extensiones-en-escala.md`](archive/extensiones-en-escala.md) §5 (eje D) propuso migrar a
un flujo con archivos sin romper la portabilidad entre runtimes.

**Alternativas.** (1) Mantener solo texto inline para evitar tocar `fs` (no escala en tokens ni en
ergonomía). (2) Leer archivos con APIs del host en `hosts/*` (rompe la portabilidad de
`@rorqual/harness`). (3) Leer mediante el servicio portable `ctx.fs` (`FsBackend`), aislar la caché
de `buildId` como servicio Stroma por sesión (`authoringBuilds`) y añadir `try_extension` sobre un
`Context` desechable usando `import("data:text/javascript;charset=utf-8,...")` (portable en Deno,
Node 24 y Bun sin disco ni permisos extra). Se adopta (3).

**Decisión.**

- **Caché de sesión aislada (`extension-build-cache.ts`).** `authoringBuildCacheComponent` provee
  `authoringBuilds` por sesión (tope FIFO de 32 entradas, limpieza automática en `dispose`),
  evitando cualquier fuga de `buildId` entre sesiones de un mismo proceso.
- **`build_extension` desde ruta (`extension-authoring.ts`).** Acepta `entryPath` y `filePaths`
  leídos vía `ctx.fs` (respetando los `roots` del workspace), rechaza mezclarlos con `entry`/`files`
  inline, almacena el manifiesto construido en `authoringBuilds` y devuelve `buildId` omitiendo el
  blob completo del manifiesto en modo archivo (salvo `includeManifest: true`). El modo inline se
  conserva como respaldo retrocompatible.
- **Dry-run seguro (`extension-try.ts`, `try_extension`).** Monta el `buildId` en un `Context`
  desechable con `approval` cerrado (siempre deniega), `fs` envuelto en modo estrictamente de solo
  lectura, `ctx.artifact` en memoria y `ctx.log` acotado (64 líneas / 8 KiB). Reporta estado,
  `registeredTools`, avisos por falta de `inputSchema`/descripción, resultado o error de una
  invocación opcional con plazo (`timeoutMs`), y revierte siempre el árbol en `finally`. Nunca
  escribe en `ExtensionStore` ni en el perfil.
- **`install_extension` por `buildId` (`extension-tools.ts`).** Resuelve `{ buildId, profile? }`
  tanto al construir la tarjeta de aprobación como en `execute`, rechazando mezclar `buildId` con
  campos inline del manifiesto.
- **Diagnóstico de nivel único (`closure.ts`, eje B).** Cuando una extensión pide una clave que solo
  existe en otro ámbito de montaje (`profile`/`mode`/`session`), el error del plan nombra el ámbito
  donde vive esa clave y aclara el límite de un solo nivel por extensión.

**Consecuencias y lo que se asume.** El agente puede editar extensiones grandes con `edit_file`,
construir y probar con `try_extension` antes de mostrar una tarjeta al usuario e instalar con un
`buildId` corto, manteniendo `@rorqual/harness` 100 % libre de host.

**Verificación.** Pruebas en `rorqual/tests/extension-try.test.ts` y
`rorqual/tests/extension-deploy.test.ts`, sonda adversarial de 7 comprobaciones sobre
`creatorComposition` y `denoFileSystem` reales (escape de rutas, denegación de escritura/borrado/
parche/aprobación en dry-run, timeout, robo de `buildId` entre sesiones, mezcla `buildId`+`entry`),
`deno task check:no-host` y `deno task verify` en 0.

**Compatibilidad.** Aditiva en `@rorqual/harness`; las llamadas existentes con `entry` inline y
manifiesto completo siguen funcionando igual y los formatos persistentes no cambian.

## Tarjeta de aprobación en lenguaje natural, diff entre hashes y retiro del análisis regex de capacidades (D333)

**D333 · Las extensiones in-process asumen confianza explícita sin contención fingida (camino A-1):
se retira el análisis regex de capacidades del flujo de aprobación y de las tarjetas nuevas, la
tarjeta muestra explicación en lenguaje natural (`purpose` y `needs`) y un diff compacto
(`sourceDiff`) al actualizar un `id` existente, `checkSource` queda solo como lint de portabilidad
(corrigiendo falsos positivos en literales regex), los helpers regex quedan `@deprecated` y se
retira `P59`.** (cerrada)

**Contexto.** El escaneo regex `analyzeSource` introducido en `M16.3` creaba una zona gris: no era
un sandbox real (fácil de evadir con destructuring o acceso computado) pero aparecía en la tarjeta
como un informe de seguridad. Además, `maskNonCode` en `checkSource` disparaba falsos positivos
sobre literales regex válidos como `const r = /window/`. La revisión del eje A en
[`archive/extensiones-en-escala.md`](archive/extensiones-en-escala.md) §2 fijó el principio de que
la contención debe ser real (`P28`) o no existir.

**Alternativas.** (1) Endurecer el análisis regex con un parser JS completo (sigue sin aislar un
módulo in-process). (2) Cerrar `ctx.get` como «contención» (solo es higiene de dependencias:
in-process siguen abiertos globals y prototipos). (3) Camino A-1 puro (estilo DSH): confianza
explícita en la aprobación humana con explicación en lenguaje natural, diff de código entre
versiones y aviso claro de ejecución sin sandbox, dejando el aislamiento real separado en `P28`. Se
adopta (3).

**Decisión.**

- **Campo `needs` en lenguaje natural.** `ExtensionManifest`, `build_extension`, `install_extension`
  y `profile --install` aceptan `needs` (hasta 400 caracteres) para explicar en lenguaje claro qué
  necesita y qué hace la extensión.
- **Diff compacto en actualizaciones (`sourceDiff`).** Cuando `install_extension` actualiza un `id`
  ya presente en el perfil con otra huella, la tarjeta adjunta `previousHash` y un diff de líneas
  acotado (máx. 36 líneas / 1 800 caracteres) entre el `mod.js` anterior y el candidato.
- **Retiro del análisis regex de capacidades.** `staticBuilder.build`, `build_extension`,
  `install_extension` y `profile --install` dejan de ejecutar `analyzeSource`/`capabilityReportFor`;
  las tarjetas nuevas ya no emiten `capabilitySummary` y aclaran en `surface` que la extensión corre
  in-process sin sandbox y que `consumes` es intención declarada. `presenter.ts` y
  `web/ui/lib/approval.js` renderizan `necesita`, `superficie` y `cambios` (conservando lectura de
  `capabilitySummary` solo si llega en aprobaciones históricas).
- **Deprecación compatible y lint de portabilidad.** `analyzeSource`, `mergeCapabilityReports`,
  `summarizeCapabilities` y `capabilityReportFor` permanecen exportados en `@rorqual/harness` con
  `@deprecated` para respetar la política `0.MINOR` (`D326`). `maskNonCode` en `extension-source.ts`
  enmascara literales regex (`/(?:)/`) sin afectar divisiones reales, manteniendo `checkSource` como
  lint de portabilidad (`D112`). Se retira la deuda `P59`.

**Consecuencias y lo que se asume.** Desaparece la falsa sensación de aislamiento del escaneo regex;
el humano aprueba con intención legible y diff revisable. El aislamiento técnico real in-process
sigue separado en `P28` (WASM) o en procesos/Workers externos.

**Verificación.** Pruebas en `rorqual/tests/extension-deploy.test.ts`,
`rorqual/tests/extension-try.test.ts` y `web/tests/approval.test.ts`, regeneración de assets
(`deno task generate:web`), sonda adversarial (diff acotado en 120 líneas cambiadas y casos borde
regex/división en `checkSource`), `deno fmt --check` y `deno task verify` en 0.

**Compatibilidad.** Aditiva y compatible con aviso de deprecación: los helpers `analyzeSource`,
`mergeCapabilityReports`, `summarizeCapabilities` y `capabilityReportFor` siguen exportados como
`@deprecated`; los formatos persistentes (`approvals.jsonl`, `index.jsonl`, `.jsonl`) no cambian.
