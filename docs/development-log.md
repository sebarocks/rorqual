# Log de desarrollo de Stroma y Rorqual

Registro de lo construido y, sobre todo, de las decisiones de diseño: qué se decidió, qué
alternativas había y qué consecuencias tiene cada una. La tesis y el modelo del runtime están en la
tesis archivada ([`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md)); este archivo
es la fuente de verdad de las decisiones y de la deuda.

Cada fase conserva el resultado y sus decisiones, no el relato de implementación. Lo retirado se
marca como retirado: no se reescribe la historia, pero tampoco se describe como vigente.

## Estado

| Fase / etapa     | Alcance                                | Estado   | Pruebas al cierre |
| ---------------- | -------------------------------------- | -------- | ----------------- |
| 1                | Context y efectos revertibles          | cerrada  | 19                |
| 2                | Dependencias y componentes             | cerrada  | 50                |
| 3                | Lifecycle reactivo                     | cerrada  | 74                |
| 4                | Loader declarativo                     | cerrada  | 100               |
| 5                | Agent harness mínimo                   | cerrada  | 110               |
| 5.1              | Harness interactivo local              | cerrada  | 129               |
| 5.2              | API interactiva HTTP/SSE               | cerrada  | 160               |
| 5.3              | Cliente Web mínimo                     | cerrada  | 183               |
| 6.0–6.5          | Capacidades externas                   | cerrada  | 401               |
| Portabilidad 0–3 | Plataformas Deno, Node y Bun           | cerrada  | 408 + contrato    |
| 7                | Autoextensión de sesión                | retirada | —                 |
| 8                | Confianza (M5, M4 y M3)                | cerrada  | 489               |
| —                | Conversación (M2 v3, M1, M6)           | cerrada  | 512               |
| 9                | Contexto (M8 y M9)                     | cerrada  | 553               |
| 10               | Escritura (M10 y M10b)                 | cerrada  | 587               |
| 11               | Cliente MCP (M12)                      | cerrada  | 650               |
| 12               | Lanzador (M15)                         | cerrada  | 702               |
| 13               | Perfiles (M13)                         | cerrada  | 775               |
| —                | Modo `ask` (D147)                      | cerrada  | 780               |
| 14               | Artefactos de perfil (M14)             | cerrada  | 825               |
| 15               | Despliegue de extensiones (M16)        | cerrada  | 832               |
| 16               | REPL extensible (M17)                  | en curso | 909               |
| 17               | Serve y web como plugins (M18)         | cerrada  | 925               |
| Etapa 7 — M19    | `web` operable y superficie por perfil | cerrada  | 938               |
| Etapa 8 — M22    | Markdown en el cliente web             | cerrada  | 974               |
| Etapa 8 — M21    | ACP para editores                      | cerrada  | 1137              |
| Etapa 9 — M23    | MCP por sesión                         | cerrada  | 1020              |
| Etapa 10 — M11   | Subagentes                             | cerrada  | 1063              |
| Etapa 11         | Decisiones del nivel 3 (D201–D225)     | cerrada  | 1063              |
| Etapa 12         | A1: perfil v2 y cierre como dato       | cerrada  | 1081              |
| Etapa 13         | A1: cierre en --show y montaje         | cerrada  | 1086              |
| Etapa 14         | A2.0: plan de A2 y B                   | cerrada  | 1086              |
| Etapa 15         | A2.1: identidad del árbol              | cerrada  | 1099              |
| Etapa 16         | A2.2: plan del perfil y cierre         | cerrada  | 1115              |
| Etapa 17         | A2.3: recolección y registro del plan  | cerrada  | 1121              |
| Etapa 18         | B.1: puertos y stop del modo           | cerrada  | 1124              |
| Etapa 19         | B.2: el modo desde el store            | cerrada  | 1129              |
| Etapa 20         | B.3: la tarjeta de plan                | cerrada  | 1135              |
| Etapa 21         | B.4: el modo de mensajería             | cerrada  | 1137              |
| Etapa 22         | M24.1: núcleo de skills                | cerrada  | 1185              |
| Etapa 23         | M24.2: superficie `/skills`            | cerrada  | 1190              |
| Etapa 24         | M24.3: `/skill` y subagentes           | cerrada  | 1195              |
| Etapa 25         | M24.4: conformidad y cierre            | cerrada  | 1195              |
| Etapa 26         | Fase 16: contención de procesos (P9.3) | cerrada  | 1235              |
| Etapa 27         | Fase 17: `fs` atómico y `apply_patch`  | cerrada  | 1320              |
| Etapa 28         | M17b se reclasifica (D262)             | cerrada  | —                 |
| Etapa 29         | M17b: cola de entrada y comandos       | cerrada  | 1325              |
| Etapa 30         | Ejemplos fuera del producto (D264)     | cerrada  | 1326              |
| Etapa 31         | Smoke de autoría y deuda P49           | cerrada  | 1326              |
| Etapa 32         | Smoke de capacidad de autoría          | cerrada  | 1326              |
| Etapa 33         | Proveedores de modelo (D265–D281)      | decidida | —                 |
| Etapa 34         | M0a: kernel de proveedores             | cerrada  | 3524              |
| Etapa 35         | M0b: transporte, caché y superficie    | cerrada  | 3563              |
| Etapa 36         | M0c: credenciales por referencia       | cerrada  | 3601              |
| Etapa 37         | M1a: plugin `llm-openai` y chat        | cerrada  | 1404              |
| Etapa 38         | M1b: `openai-responses` y replay       | cerrada  | 1404              |
| Etapa 39         | M2: catálogo, `connect` y cabecera     | cerrada  | 1415              |
| Etapa 40         | M3: plugin `llm-openrouter` y turno    | cerrada  | 1431              |
| Etapa 41         | M4a: plugin `llm-google`               | cerrada  | 1447              |
| Etapa 42         | M4b: plugin `llm-anthropic`            | cerrada  | 1461              |
| Etapa 43         | `llm-google`: Interactions stateless   | cerrada  | 1623              |
| Etapa 44         | `llm-openai`: Responses primero        | cerrada  | 1627              |

La columna numérica conserva la numeración del roadmap original —la fila 17 es M18—; las fases de
los planes archivados se numeran por archivo (`fase-16`: contención, `fase-17`: `fs`).

La suite vigente es **1627** pruebas en Deno y `deno task verify` está en 0 en Deno, Node y Bun; la
suite de plataforma es **31/32/30** y el contrato de modos **21/21/21** en los tres hosts. El
formato de sesión vigente es **v7** (D276) y la extensión es despliegue de perfil (D156). **La Fase
14 está cerrada** (D173): M16.1 (retirada), M16.2 (manifiesto, aprobación por `(perfil, hash)` y
tools), M16.3 (builder y análisis) y M16.4 (Creator, recarga automática y e2e) están hechas; M16.5
(publicación del paquete de autoría) queda fuera de alcance por ahora. **Serve y web (M18, D179)
están cerrados**: son composiciones de plugins sobre el carrier nuevo y la deuda P21 quedó cerrada.
**M11 (subagentes) está cerrada** (D193–D200), con la entrada `delegating` y el fan-out acotado.
**M17.1–M17.4 y M17b están cerradas** (D263): la entrega (b) añadió la cola de entrada por sesión
([`archive/m17b-plan.md`](archive/m17b-plan.md), S1) y los comandos `/status` y `/approvals` (S2),
con `/export` descartado; el plan está archivado y S3/S4 siguen en la propuesta de TUI
([`mejoras/modo-tui.md`](mejoras/modo-tui.md)) y la deuda abierta sigue en el log. **M21 (ACP para
editores) está cerrada** (M21.1–M21.6, D184–D192): tools y diffs se validaron contra un editor real.
**El nivel 3 está cerrado**: 24 decisiones (D201–D225) y las etapas A1, A2 y B hechas
([`nivel-3.md`](nivel-3.md)). **M24 (skills) está cerrada** (M24.1–M24.4, D228–D232): el formato
Agent Skills se descubre, se anuncia en el prompt y se activa con `load_skill`, desde la CLI con
`/skills` y `/skill`; deja la deuda **P31–P34**. **La Fase 16 está cerrada** (D233–D238): el sandbox
de procesos contiene los efectos de archivo de `shell` en Linux con `bwrap`; macOS queda en **P40**,
Windows en **P37**, la red y las lecturas en **P35** y **P36**, y el backend de contenedor en
**P39**. **La Fase 17 está cerrada** (D240–D261): `fs` publica de forma atómica, la observación es
un plugin con tres hooks, las mutaciones nuevas se montan por familia según las features del
backend, `apply_patch` habla la gramática de Codex y el resultado para el modelo se separa del diff;
cierra **P13** y **P14** y retira **P41** por D259. Deja **P42–P48**.

## Convenciones

- Cada decisión tiene un identificador estable (`D1`, `D2`, …) para poder referenciarla desde fases
  posteriores.
- Una decisión **cerrada** significa que ya está implementada y probada. Una decisión **abierta**
  significa que hay comportamiento implementado pero conviene confirmarlo o revisarlo; se documenta
  explícitamente el estado actual para no perderlo.
- Las desviaciones respecto al paper **y a la tesis** (`archive/tesis-stroma-rorqual.md`) se marcan
  como tales, con lo que habría que hacer para volver a ellos.
- Los cambios del plan no viajan en el mismo commit que la implementación que los motivó: si la
  implementación se desvía, primero se registra aquí la desviación y el plan se corrige después, por
  separado.
- Lo que se decide no resolver todavía se registra en **Deuda diferida** con un identificador
  (`P8.1`, `P9.2`, …) y se sigue en [`mejoras-pendientes.md`](archive/mejoras-pendientes.md).

---

## Fase 1 — Context y efectos revertibles

Queda implementado el contexto raíz y sus derivados por cadena de prototipos, con una fiber que
acumula los inversos de cada efecto. Todo efecto instalado desde cualquier contexto derivado se
atribuye automáticamente a su fiber y se revierte en orden inverso al registro, con los inversos de
cada scope en LIFO. El drenaje es idempotente, por etapas y con comprobación de epoch, y la
reentrancia se resuelve drenando hasta vaciar acumulador y pendientes. La propiedad que garantiza es
que ningún efecto queda sin inverso y que ningún inverso se omite porque otro falle.

**Decisiones.**

- **D1 · Estructura de paquetes.** `stroma/` agrupa los paquetes del runtime y `rorqual/` es el
  harness; Deno 2.9 no admite workspaces anidados, así que la raíz lista los miembros con un glob.
- **D2 · Acumulador único por fiber con sub-scope.** Una entrada por efecto en el acumulador de la
  fiber, con inversos propios por scope, para cumplir a la vez el orden inverso entre hermanos y la
  reversión del anidado antes que su contenedor.
- **D3 · `ctx.effect` y el runner aceptan más formas que el paper.** Además de `void`, efectos y
  promesas aceptan iterables y generadores: un superconjunto del `EffectSetup` que permite compartir
  un único runner.
- **D4 · Factory en lugar de constructor.** `Context.create()` permite construir contexto raíz y
  fiber mutuamente referenciados y envolver el raíz en su proxy.
- **D5 · Desviación: `fiber.dispose()` devolvía `Promise<TeardownResult>`.** Devolvía el resultado
  del teardown para observar errores; cerrada por D33, que restaura `Promise<void>` y publica el
  resultado por el evento de disposición.
- **D6 · El epoch es un token reemplazable, expuesto como `_epoch()` / `_setEpoch()`.** Se expone
  con prefijo porque en la fase no hay proveedores que lo muevan y las pruebas necesitan provocarlo;
  la Fase 3 lo deriva de los proveedores resueltos.
- **D7 · El drenaje no cierra el iterador.** Cerrar el generador dispararía los bloques `finally` de
  etapas que el paper exige no ejecutar ni revertir.

## Fase 2 — Dependencias y componentes

Queda implementado un mapa tipado de servicios, un registro con un proveedor por key e inserción
atómica, y componentes que se activan cuando todas sus dependencias requeridas están resueltas. El
acceso mediado y el reflexivo conviven sobre un único objeto Context, y `provide` es un efecto que
se revierte con la fiber. La propiedad que garantiza es que un conflicto de publicación no deja
efectos parciales ni una fiber declarada activa, y que un componente inactivo se activa en cadena
cuando aparece su dependencia.

**Decisiones.**

- **D8 · Acceso mediado con la semántica de Cordis (walk por la cadena de fibers).** El acceso
  recorre la cadena y devuelve el primer valor aportado; una key de la cadena sin resolver da error
  de inactividad y solo si nadie la aporta es no declarada. Consecuencia: `inject` decide activación
  y fallo rápido, no visibilidad.
- **D9 · Las fibras de infraestructura no están confinadas.** Sin componente no pueden declarar
  `inject`, publican cualquier key y leen sin comprobación estricta, lo que hace utilizable el
  contexto raíz; el confinamiento es una regla de los componentes.
- **D10 · `ctx.set` y `ctx.provide` sí están confinados a `provide`.** La escritura exige que la key
  la publique esta misma fiber; las fibras de infraestructura están exentas pero tampoco escriben
  keys ajenas.
- **D11 · `await()` no propaga el fallo de activación.** El fallo queda observable en `state` y
  `errors`, porque un rechazo en un flujo desatendido se convierte en unhandled rejection y
  `PENDING` es un estado legítimo.
- **D12 · `fiber.unresolved` como diagnóstico.** Lista las keys requeridas sin resolver y es la
  forma de observar por qué una fiber sigue inactiva, incluido el ciclo de dependencias requeridas.
- **D13 · Criterio único de disponibilidad: el proveedor debe estar `ACTIVE`.** La disponibilidad se
  decide con un solo criterio, y el proveedor notifica al alcanzar `ACTIVE` las keys que publicó
  durante su activación.
- **D14 · `#inertia` se publica antes de arrancar la transición.** La transición publica una puerta
  antes de arrancar y solo la limpia si sigue siendo la suya, evitando una segunda transición y un
  conflicto espurio. Reemplazada por D24.
- **D15 · `dispose()` espera la transición en vuelo.** El teardown espera el asentamiento antes de
  drenar, para no revertir un scope vacío ni declarar activa una fiber ya dispuesta.
- **D16 · `await()` re-comprueba tras el settle.** El bucle vuelve a comprobar la transición,
  corrección defensiva para cumplir el contrato de esperar el asentamiento de la fiber.
- **D17 · El sink es el canal único de errores de teardown.** El drenaje devuelve `void` y el log de
  errores es la única lectura, porque la lista devuelta era incompleta para los scopes anidados.
- **D18 · El acceso mediado de una fiber de infraestructura distingue la key ausente.** La lectura
  comprueba la existencia y lanza error de acceso no declarado si la key es desconocida; si existe,
  devuelve el valor sin comprobar el lifecycle del proveedor.
- **D19 · `Fiber.state` y `Fiber.uid` son de solo lectura.** Pasan a campos privados con getters,
  sin cambiar el comportamiento: se sigue el paper antes que el código de referencia de Cordis.

## Fase 3 — Lifecycle reactivo

Queda implementado el ejecutor de transiciones en ping-pong sobre el epoch: la pérdida de una
dependencia o el cambio de proveedor descarga la fiber y una resolución que vuelve a satisfacerse la
recarga. El estado se deriva de `uid`, fallo y epoch, con solo dos transitorios, y `restart()` y
`update()` son envoltorios del epoch. La propiedad que garantiza es que un cambio de epoch nunca se
pierde, que el proveedor se retira después de sus consumidores y que un fallo de activación se
reintenta en vez de quedar muerto.

**Decisiones.**

- **D20 · El ejecutor son dos transiciones en ping-pong sobre el epoch.** Cada transición captura el
  epoch al arrancar y al terminar converge o encadena la contraria; como el epoch se graba antes de
  mirar la transición en vuelo, ningún cambio se pierde.
- **D21 · `#unload` no es terminal.** Drena, vacía store y publicaciones y conserva `uid`,
  resolución y sello; el sello terminal queda en el teardown, de modo que `restart()` reutiliza la
  descarga.
- **D22 · El estado se publica en un único punto y se deriva en reposo.** El estado en reposo se
  deriva de `uid`, fallo y epoch; la publicación añade el transitorio pedido y notifica a los
  consumidores al cruzar el límite activo en ambos sentidos.
- **D23 · Una activación fallida queda `PENDING`; `FAILED` se reserva a la descarga que no pudo
  revertir.** (desviación) Una activación fallida revierte y reintenta cuando cambia la resolución;
  `FAILED` queda para una descarga con inversos fallidos. Cordis marca `FAILED` la activación; se
  sigue el paper.
- **D24 · El callback del componente corre fuera del prefijo sincrónico.** El callback se invoca
  tras un microtask, así que la transición en vuelo ya está publicada y la reentrada no arranca
  otra; reemplaza el truco de D14 y conserva su invariante.
- **D25 · Las publicaciones propias no entran en el epoch.** La resolución ignora las dependencias
  que provee la propia fiber, que las ve por su store; sin eso publicar una key autoinyectada
  oscilaba. Una self-dependencia requerida sigue siendo un ciclo diagnosticable.
- **D26 · `restart()` y `update()` no añaden primitivas.** (desviación) Son «limpiar el fallo,
  recalcular y esperar» y «asignar la config y delegar»; no validan la config ni pasan por un evento
  vetable, capas que aún no existen.
- **D27 · Las dependencias opcionales no componen el epoch.** Solo las keys de `inject` componen el
  epoch; una key opcional se resuelve al activarse pero su aparición no dispara transición, lo que
  cierra la oscilación de los ciclos con arista opcional.
- **D28 · El proveedor se retira después de sus consumidores.** El inverso de `provide` retira la
  entrada, notifica y espera el asentamiento de sus consumidores requeridos antes de borrar su
  store, sin riesgo de bloqueo mutuo.
- **D29 · Un cambio en vuelo sobrevive a una activación fallida.** Solo se fuerza la inactividad si
  el epoch sigue siendo el que falló, así que un cambio llegado durante la activación se conserva y
  se reintenta en vez de quedar `PENDING`.
- **D30 · `Fiber.config` es de solo lectura.** La config pasa a campo privado con getter y
  `update()` queda como única vía de cambio, evitando que store y efectos describan una composición
  distinta de la declarada; el veto lo cierra D34.
- **D31 · Bus de eventos único por árbol, fusionado en el `Context`.** (desviación) `on` es un
  efecto que se retira con la fiber, `emit` es sincrónico y `bail` asíncrono y vetable; los nombres
  son cadenas y el tipado por mapa de eventos queda pendiente.
- **D32 · Catálogo `internal/*`.** Seis eventos publican inserción, estado, servicio, teardown,
  error y actualización vetable, así que todo error de instalación o reversión es observable además
  de por el log de errores.
- **D33 · `dispose()` vuelve a `Promise<void>` (cierra D5).** El resultado del teardown se publica
  por el evento de disposición después de drenar, así que el observador debe vivir en un contexto
  estable; los eventos terminales conservan el `uid` para identificar la fiber.
- **D34 · `update()` es vetable por `internal/update`; sin esquema formal.** Un observador que
  devuelve `false` cancela el reemplazo y deja config y resolución intactas; es el punto de
  validación del MVP y el esquema formal queda para la Fase 8.
- **D35 · La descarga en cascada es un efecto de `use()`.** La retirada del hijo se registra como
  efecto del padre, así que retirar el padre retira a sus hijos y un reload los recrea; revierte
  antes que los efectos propios del padre.

## Fase 4 — Loader declarativo

Queda implementado el loader declarativo: mantiene las entradas comprometidas, reconcilia con un
cambio mínimo por identidad y aplica el lote de forma transaccional por entrada, importando antes de
tocar el runtime y revirtiendo solo la entrada inconsistente. El asentamiento converge en un bucle
hasta que ninguna fiber cambie de estado, y el loader posee un subárbol propio cuyos componentes se
retiran en cascada. La propiedad que garantiza es que la configuración final determina la
composición quiescente y que reconciliar no reinicia componentes no afectados.

**Decisiones.**

- **D36 · El loader es un paquete de Stroma con un contexto derivado propio.** (desviación) No
  conoce keys de dominio y posee un contexto derivado cuya vida cuelga del padre; `ComponentEntry`
  omite `isolate` e `intercept` (Fase 8) y conserva los campos desconocidos al normalizar.
- **D37 · La identidad de reconciliación es `id` y el cambio mínimo gana.** Un único cambio por
  entrada: `disabled` gana sobre `url` y `config`, y `url` sobre `config`; una entrada sin cambios
  no reinicia su fiber.
- **D38 · Reconciliación transaccional por entrada, con importación previa.** Importar antes de
  tocar el runtime evita destruir la fiber anterior por un fallo de importación; retirar antes de
  crear libera las keys. Una entrada inconsistente se revierte a su estado anterior.
- **D39 · El asentamiento del lote es un bucle, no un `await` único.** Se repiten pasadas hasta que
  ninguna fiber cambie de estado ni quede transitoria, porque una activación notifica a sus
  consumidores después de su propia espera; un límite de pasadas acota una divergencia en error.
- **D40 · La consistencia se mide por estado y errores nuevos.** Es inconsistente una fiber `FAILED`
  o `PENDING` con errores nuevos; una `PENDING` sin errores solo espera una dependencia. Un veto de
  actualización se detecta comparando la config con la pedida.
- **D41 · El importador recibe la `url` tal como está escrita.** La resolución contra la base la
  hace el importador por defecto, así un importador propio ve la misma URL y el loader se prueba sin
  tocar el sistema de ficheros.
- **D42 · Formato de configuración versionado; persistencia durable diferida.** (abierta) La
  configuración versionada con parseo y serialización cumple el formato del paper, pero la escritura
  atómica a disco queda diferida: el MVP mantiene la configuración en memoria.
- **D43 · `deepEqual` estructural para comparar configuraciones.** Primitivos por identidad, arrays
  elemento a elemento y objetos planos por clave, con el resto por referencia; permite detectar
  cambios de config y vetos sin reemplazar el módulo.
- **D44 · Contrato de retirada: administrativa por defecto, auto-retirada permitida fuera de la
  propia activación.** (abierta) La retirada es administrativa y un componente puede retirarse a sí
  mismo, pero no esperarlo dentro de su propia activación; la reacción del loader queda diferida.

## Fase 5 — Agent harness mínimo

El harness queda implementado como composición de servicios tipados: LLM, tools y sesión en memoria
publican sus contratos y el agente los consume y publica `agent.run` con cancelación cooperativa y
un límite configurable de turnos. El contrato de completion es neutral al proveedor y se resuelve
con un provider OpenAI-compatible sin SDK, de modo que el loop se prueba de forma determinista y sin
credenciales. La interactividad se desglosa en las fases 5.1 a 5.3 y las capacidades externas quedan
para la Fase 6.

**Decisiones.**

- **D45 · Contrato del LLM inyectable y neutral al proveedor.** Se define el contrato de completion
  y tool calls sin adoptar SDK ni protocolo propietario, así que el backend queda como provider
  intercambiable y el loop se prueba de forma determinista.
- **D46 · La sesión en memoria es el provider inicial.** Conserva el transcript durante la vida del
  provider; la persistencia durable y las políticas de truncado quedan fuera del alcance mínimo.
- **D47 · El agente es un servicio publicado por un consumidor.** `agentComponent` espera a `llm`,
  `tools` y `session` y publica `agent`; cada `run` es explícito, recibe cancelación cooperativa y
  tiene límite de turnos.
- **D48 · El provider LLM real usa el protocolo OpenAI-compatible sin SDK.** Usa `fetch` nativo
  contra `/chat/completions` con `apiKey`, `model` y `baseUrl` opcional, con `fetch` inyectable, así
  que el harness no queda acoplado a OpenAI.
- **D49 · Las respuestas del LLM pueden no tener contenido textual.** El contenido es opcional y
  nullable porque una respuesta que solo pide tools puede no traer texto; el loop conserva el
  transcript con contenido vacío.
- **D50 · La sesión en memoria acepta un límite de historial.** Acepta `initialMessages` y
  `maxMessages` y descarta los mensajes más antiguos; la persistencia durable y el truncado por
  tokens quedan fuera de la fase.
- **D51 · `calculate` es la tool de referencia de la Fase 5.** Evalúa solo números, operadores
  básicos y paréntesis con un parser restringido, sin `eval` ni recursos externos, y permite probar
  tool calling real sin las políticas de la Fase 6.
- **D52 · La interactividad sigue el modelo plugin-first.** CLI, HTTP/SSE y Web no implementan
  variantes del agent loop; los componentes de sesiones, ejecuciones y eventos publican las
  operaciones y cada transporte las consume por `inject`.
- **D53 · La interactividad se entrega en tres subfases.** La 5.1 entrega componentes interactivos
  locales, la 5.2 los plugins HTTP y SSE y la 5.3 un cliente Web externo; WebSocket completo,
  replay, fork y migraciones quedan para la Fase 8.
- **D54 · SSE precede a WebSocket.** SSE cubre la observación servidor-cliente con un transporte
  simple; WebSocket solo entra cuando approval bidireccional, streaming o control interactivo
  demuestren que SSE no basta.
- **D55 · El bootstrap es la única capa no componible.** El arranque crea el Context raíz, carga la
  configuración e instala la composición inicial; todo lo que tenga lifecycle, dependencias o
  recursos externos es provider o componente sujeto al teardown de Stroma.

## Fase 5.1 — Plugins interactivos locales

La interactividad local queda implementada: un bus de eventos de harness, un store de sesiones con
transcript JSONL, una composición por sesión con su propio agente y un run manager con lock y
cancelación. La CLI consume esos servicios por `inject` y ofrece sesiones, historial, cancelación,
tools y borrado. Las garantías son el aislamiento entre sesiones, el rechazo de solapamientos, la
recuperación tolerante a archivos ilegibles y un borrado transaccional bajo ejecución activa.

**Decisiones.**

- **D56 · Cada sesión interactiva usa un árbol Stroma raíz propio — desviación abierta.** `derive()`
  admite un provider por key, así que cada sesión usa `Context.create()` y el store es dueño de esos
  árboles; la vuelta es `isolate` en P8.4.
- **D57 · La composición de una sesión es configuración, no código del store — aprobada.** El store
  recibe un `Component` y monta cada sesión con `id` y `createdAt`, dejando de decidir qué es una
  sesión, sin factory ni key nueva.
- **D58 · La autoridad del borrado vive en el dueño de las sesiones — cerrada.** Una máquina
  `idle | running | removing` con leases hace el borrado transaccional mediante `rename`, `dispose`
  y `unlink`, sin ventana TOCTOU y con limpieza de tumbas huérfanas.
- **D59 · Un `.jsonl` ilegible se aparta en cuarentena y nunca impide arrancar — cerrada.** El
  archivo se mueve a `.corrupt` de forma best-effort, se publica `session.corrupt` y la última línea
  sin salto se descarta como escritura truncada.
- **D60 · Un único canal de eventos para el transcript — cerrada.** `run.message` es el único canal
  canónico: `tool.call` y `tool.result` se eliminan y el ciclo de una tool se deriva de los roles;
  `publish` queda sincrónico.
- **D61 · La composición de una sesión es configuración y las sesiones se abren bajo demanda —
  cerrada.** Las sesiones se abren con `open(id)` y caché, así que arrancar con N sesiones no
  construye N árboles; el store publica el transcript y deja de decidir qué es una sesión.

## Fase 5.2 — API interactiva HTTP/SSE

La API interactiva queda expuesta con un bus que ofrece stream acotado con secuencia y backlog,
lectura del transcript sin montar la sesión y un lease de lectura que impide borrar mientras se
transmite. El transporte HTTP es un registro de rutas con autenticación obligatoria, límites,
errores con código y una ruta de approval reservada; SSE consume el stream con heartbeat y
reanudación.

**Decisiones.**

- **D62 · El bus gana un stream acotado para transportes y `publish` sigue sincrónico — cerrada.**
  `stream({ sessionId, since })` reproduce el backlog con secuencia y encola sin esperar a nadie; un
  cliente lento pierde eventos antiguos en vez de frenar el agent loop.
- **D63 · El estado de sesión se lee sin montarla y se observa con lease — cerrada.** `history(id)`
  devuelve el transcript del disco o el vivo sin montar el árbol, y `acquireRead` impide borrar
  mientras un stream observa; los leases de lectura y ejecución son independientes.
- **D64 · El transporte HTTP es un registro de rutas y no conoce el LLM — cerrada.** `httpComponent`
  inyecta el store, los leases, el run manager y los eventos, nunca `llm`: la ausencia de esa
  dependencia es la garantía estructural de que la API key no sale por una respuesta.
- **D65 · Autenticación obligatoria, límites y errores con código — cerrada.** Exige `Bearer` salvo
  `/health`, escucha en `127.0.0.1` por defecto, corta el cuerpo con 413, limita por credencial con
  429 y devuelve errores con el código de dominio.
- **D66 · SSE consume el stream y toma el lease de lectura — cerrada.** El endpoint escribe `id`,
  `event` y `data`, manda `ready` y heartbeat, empieza en vivo sin `since` o reproduce el backlog, y
  libera el lease al cerrar, vencer o abortar.
- **D67 · Approval se reserva en el transporte y se implementa en la Fase 6 — cerrada.** El contrato
  reserva `POST /sessions/:id/approvals/:approvalId`, que responde 501; el servicio y la política de
  approval siguen siendo de la Fase 6 y el cliente futuro no cambia.
- **D68 · El límite cubre la credencial inválida y el cuerpo tiene plazo — cerrada.** El límite
  corre antes de autenticar y cobra los intentos fallidos a una cubeta compartida; el cuerpo tiene
  plazo de 30 s y responde 408 al vencer.
- **D69 · La sesión publica su marca de secuencia — cerrada.** Cada sesión mantiene su última
  secuencia, el detalle la devuelve como `lastSeq` y el stream la lee antes de abrirse, así que
  ningún evento cae en el hueco.
- **D70 · El error del proveedor se sanea en la frontera — cerrada.** El provider ya no adjunta el
  cuerpo crudo del upstream al error que viaja por SSE: propaga el status y entrega el cuerpo por un
  hook que se queda en el proceso.
- **D71 · Los errores de dominio siempre llevan código — cerrada.** Apertura y creación lanzan
  `HarnessError` con `invalid_input` o `conflict`, un parámetro mal codificado se mapea y el 500
  queda solo para lo interno.
- **D72 · El stream SSE tiene presupuesto de bytes y tope de streams — cerrada.** La respuesta se
  mide en bytes con 1 MiB por defecto y el frame que no cabe cierra con `stream_overflow` liberando
  el lease; el tope de 8 streams por credencial corta la multiplicación de conexiones.
- **D73 · El `ready` informa la marca de la sesión — cerrada.** El frame lleva la marca de la sesión
  y el `since` pedido; el valor autoritativo para reanudar sigue siendo el `id` del último frame
  recibido o el `lastSeq` del detalle.
- **D74 · Mismo origen por defecto y allowlist explícita — cerrada.** Sin `allowedOrigins` no se
  emiten cabeceras CORS; con allowlist, el origen que coincide las recibe y el preflight responde
  por las rutas registradas y sus métodos.

## Fase 5.3 — Cliente Web mínimo

El cliente Web queda implementado como aplicación estática sin build ni dependencias que consume la
API HTTP y los eventos SSE desde su propio origen. Lee el detalle, abre el stream con `lastSeq` y
reanuda con `Last-Event-ID` y backoff, con parser SSE propio y credencial en `sessionStorage`.
Observa y opera sin componer componentes ni ejecutar el agente, y el harness no cambia ni sirve sus
assets.

**Decisiones.**

- **D75 · Cliente externo cross-origin; el harness no sirve assets — cerrada.** El cliente vive en
  su origen y usa la allowlist de D74; servir el shell habría exigido rutas públicas en el
  transporte, así que el paquete queda intacto.
- **D76 · SSE por `fetch` y credencial en `sessionStorage` — cerrada.** `EventSource` no acepta
  cabeceras, así que el cliente implementa el parser y la reconexión; el token no viaja en la URL ni
  en cookies y la reanudación usa `Last-Event-ID`.
- **D77 · Assets nativos sin build, servidos por el servidor de desarrollo — cerrada.** Los archivos
  planos se importan como texto, sin paso de generación, sin dependencia nueva y sin `--allow-read`;
  el mapa de rutas es fijo y no hay resolución de disco. La entrega de assets es hoy por arnés
  (M15.3).
- **D78 · `lastSeq` como punto de unión y sin polling — cerrada.** El stream se abre con el
  `lastSeq` del detalle, que garantiza no perder eventos, y la lista solo se refresca por estado,
  sin gastar el límite por credencial.
- **D79 · Approval reservado, no implementado — cerrada.** La ruta responde 501 y el cliente la
  trata como `not_implemented`; no se inventa el contrato de eventos de approval y los eventos
  desconocidos se ignoran sin romper la vista.
- **D80 · El preflight CORS permite `last-event-id` — cerrada.** La cabecera no es safelisted, así
  que el preflight la anuncia junto a `authorization` y `content-type` para que la reanudación
  sobreviva en un navegador real.
- **D81 · El cliente corta el stream antes de borrar y reintenta el conflicto — cerrada.** El stream
  retiene un lease de lectura, así que el cliente cierra primero y reintenta solo el `conflict`, con
  espera inyectable; si el borrado falla, reabre el stream.
- **D82 · El estado del run se siembra desde el detalle de la sesión — cerrada.** Un `status` en
  ejecución siembra `running` al seleccionar, así que la cancelación está disponible sin esperar al
  siguiente evento y el terminal cierra el estado aunque no se conozca el `runId`.
- **D83 · La confirmación de borrado vive en el modelo, no en el botón — cerrada.** El estado de
  confirmación se guarda con vencimiento e `isArmed` porque la vista reemplaza los nodos en cada
  refresco; con reloj inyectable se prueba sin DOM.
- **D84 · La insignia de conexión sigue el ciclo de vida del stream — cerrada.** Cada stream lleva
  una generación que el cierre invalida, el estado terminal se conserva y el cierre del servidor
  marca reconexión, sin estados pisados entre caminos.
- **D85 · Plazos del cliente, token normalizado y reconexión probada — cerrada.** El token se
  recorta y se limpia ante un 401, las peticiones JSON tienen plazo de 30 s y el smoke corta y
  reabre un stream sin perder mensajes ni terminal; `checkJs` queda en P8.12.

## Fase 6 — Capacidades externas

Las capacidades externas se entregan en orden de riesgo creciente: filesystem de solo lectura,
approval, shell y web, más intercepción, metadata y reversibilidad. Cada capacidad vive en la
carpeta de capacidades, se monta por la composición de la sesión y pasa por puertas explícitas de
política antes de tocar un puerto externo. La fase se cierra con las seis entregas implementadas y
revisadas, D86–D96 confirmadas y la deuda P9.1–P9.12.

### Fase 6.0 — Infraestructura: modos de evento y registro de tools

El bus gana la superficie de despacho que approval e intercepción necesitan, con hooks in-process en
modo serial, paralelo y waterfall, y `tools` pasa de lista fija a registro por efecto con alta y
retirada atribuidas a la fiber. Los hooks van por una vía distinta de la suscripción, así que el
backlog, el stream y el contrato SSE quedan intactos. El mapa de hooks nace cerrado, así que
despachar un nombre no declarado no compila, y `ok` significa ausencia de veto, nunca autorización.

**Decisiones.**

- **D86 · Los modos de evento son hooks del bus, no eventos del stream.** Viven fuera de `subscribe`
  y del stream, sin marcar eventos internos ni ampliar `HarnessEvent`; un ámbito por sesión aísla el
  registro de observadores (precisión de la implementación).
- **D87 · `tools` es un registro por efecto.** `register` devuelve la retirada idempotente, que el
  teardown revierte; duplicar un nombre es error de composición y la sesión copia las definiciones,
  autorización incluida (precisión de la implementación).

### Fase 6.1 — `fs` de solo lectura

La primera capacidad externa publica un servicio de filesystem de solo lectura y registra las tools
que lo consumen. La resolución canónica contra roots declarados es la frontera real: normaliza,
resuelve symlinks y rechaza escapes, con límites de bytes y entradas y decodificación UTF-8
estricta. No hay escritura, así que no hay operación sensible que autorizar y la mutación queda para
una entrega con approval.

**Decisiones.**

- **D88 · `fs` se monta por composición, no por sesión.** Roots, `maxBytes`, `maxEntries` y caché
  son de la composición y los comparten todas sus sesiones, no de cada sesión como decía la entrega
  (precisión de la revisión).
- **D89 · La resolución canónica contra los roots es la frontera de `fs`.** Las rutas relativas se
  buscan en orden de roots y las absolutas deben caer dentro de uno; el listado se construye sobre
  el directorio canónico, los roots se memorizan solo si resuelven y las reglas de ruta de Windows
  solo aplican en Windows (precisiones de la implementación y la revisión).

### Fase 6.2 — `approval`

La autorización llega como capacidad y como seam: un servicio por sesión decide por clase de
operación y la ejecución de tools pasa por un waterfall previo que exige un `allowed` explícito
cuando la tool declara autorización. La negativa se registra como resultado de tool, así que el run
no se rompe. Los ámbitos de hooks aíslan los observadores por sesión y los tres transportes
resuelven solicitudes, con la CLI y el cliente Web mostrando lo pendiente.

**Decisiones.**

- **D90 · El servicio de approval es por sesión y la política por composición.** `scope` solo admite
  `once` y `defaultOutcome` solo `denied` o `cancelled`; `authorize` aplica la política y `request`
  queda como consulta sin política (precisión de la implementación).
- **D91 · La autorización se inserta en el waterfall del registro de tools.** No vive en el agent
  loop, el payload lleva la declaración de la tool y no una clasificación por nombre, y el seam
  sigue siendo su única vía (precisión de la implementación).
- **D92 · La ruta HTTP de approval se cablea a la sesión.** Valida el cuerpo antes de resolver y
  responde 404 cuando no hay nada que resolver, porque una decisión es de un solo uso.

### Fase 6.3 — `shell`

Los procesos externos llegan como capacidad acotada: un servicio de shell y una tool de comando que
atraviesa cinco puertas antes de que el runner vea nada —entrada validada, allowlist, `cwd` dentro
de roots, autorización y límites—. La política de rutas de la entrega anterior se comparte entre
ambas capacidades y el puerto de procesos recibe `cwd` y entorno completos, así que no hereda nada.
El plazo y el tope de bytes acotan cada llamada y el aborto mata al hijo directo.

**Decisiones.**

- **D93 · La autorización de `shell` vive en el servicio.** La allowlist se comprueba antes de
  autorizar por comparación exacta, `approval` es dependencia opcional que deniega en su ausencia y
  el `cwd` por defecto es el primer root declarado (precisión de la revisión).

### Fase 6.4 — `web`

La red llega como capacidad acotada: un servicio web y una tool de petición HTTP en la que cada
salto —la URL pedida y cada redirect— atraviesa validación, normalización, allowlist de hosts y
autorización en los métodos que mutan. La URL parseada y normalizada es la primera frontera y los
límites se acortan pero no se amplían. La denegación de una mutación no manda nada al puerto.

**Decisiones.**

- **D94 · El bloqueo de red privada se comprueba por nombre y por dirección resuelta.** Denegar sin
  direcciones es parte de la garantía, la autorización cubre la cadena de redirects y
  `allowPrivateNetworks` solo se concede al montar (precisión de la revisión). El bloqueo se retira
  después en D116.

### Fase 6.5 — intercepción, metadata y reversibilidad

La política se vuelve viva por sesión, cada operación mediada declara y registra su clase de
reversibilidad y el pipeline de tools se completa con un waterfall de intercepción del resultado. La
actualización sustituye la política sin recargar la fiber y nace en cada montaje, así que no cruza
entre sesiones, mientras el registro de operaciones se persiste en el transcript con una cola
serializada. Con esta entrega cierra la Fase 6.

**Decisiones.**

- **D95 · La intercepción es política de capacidad en Rorqual.** Vive en los seams de tools y en la
  política de approval, no se implementa `ctx.intercept` de Stroma y la vuelta queda como deuda
  P9.1.
- **D96 · El hook de auditoría es serial y no veta.** Bloquear sigue siendo de approval y de
  `post_execute`, nadie reetiqueta la clase de un efecto y `update` distingue política de identidad
  (precisión de la revisión).

---

## Portabilidad — Fases 0, 1 y 2: Stroma y Rorqual sin Deno

Stroma y Rorqual dejan de depender de Deno: el núcleo de Stroma no nombra ningún host y Rorqual
concentra los defaults del runtime en una plataforma que el harness no importa. La dirección de la
dependencia queda comprobable —bundlear el harness para otro runtime no arrastra `Deno.*`— y un
chequeo de CI impide que vuelva a entrar un nombre de host. El trabajo se hizo en cinco entregas
sobre una sola rama y sin cambiar contratos de capacidad.

### Fase 1 — Stroma sin Deno

El loader deja de resolver contra el directorio de trabajo: sin base explícita resuelve contra el
directorio del módulo del loader, y con base el comportamiento no cambia. El núcleo no nombra ningún
host y la documentación del ejemplo se corrigió donde el permiso ya era necesario.

**Decisiones.**

- **D97 · Base explícita con fallback `import.meta.url` (abierta).** El default del loader pasa del
  `cwd` del proceso al directorio del módulo; `base` sigue opcional y pasarla es el patrón
  documentado. Un chequeo de CI más estricto que el plan busca también `process.`, `node:` y `Bun.`,
  así que ningún host vuelve a entrar por comentario o alias.

### Fase 2 — Rorqual con plataforma

Los defaults de Deno salen de las capacidades y quedan en la plataforma, el único módulo que nombra
el host; el harness no la importa. Los puertos pasan a ser obligatorios y la entrada de la CLI se
cierra con cada invocación, de modo que ninguna capacidad depende del proceso.

**Decisiones.**

- **D98 · El harness no importa ninguna plataforma; los puertos son obligatorios (abierta).** Se
  descarta la ventana de deprecación; el bundle `Platform` queda aplazado hasta que repetir los
  puertos en cada entrypoint sea el coste real.
- **D99 · `pathStyle` vive en el puerto de rutas (abierta).** Las reglas de separador, ruta
  absoluta, contención y normalización se eligen por `pathStyle`, y una sola fuente de verdad evita
  mezclar un `fs` POSIX con un `cwd` win32. Un valor desconocido lanza.

### Fase 3 — Node y Bun

Node y Bun implementan los mismos ocho puertos y una sola batería de conformidad corre en los tres
runtimes. La traducción de errores ocurre en el puerto, así que la política de rutas no cambia y
ninguna capacidad lee códigos del sistema. Bun 1.4.3 entra con el contrato en verde; su suite
completa sigue fuera por `@std/assert`.

**Decisiones.**

- **D100 · El adaptador de Node vive en `src/platform/node.ts` y traduce en el puerto (abierta).**
  Se publica como subpath que el harness no importa y convierte `code` en `name`; una capacidad que
  leyera códigos del sistema dejaría de ser portable.
- **D101 · La suite se corre con el grafo de Deno, no con un import map paralelo (abierta).** El
  grafo real usa el mismo código que Deno ejecuta, que es lo que hace válida la comparación;
  instalar JSR por npm o reimplementar `@std/assert` se descartan.
- **D102 · La plataforma de Bun reutiliza `node:*` donde Bun lo implementa (abierta).** Solo
  sustituye proceso, servidor, entrada y entorno; copiar `node:fs` duplicaría la frontera de fs y
  sesiones para no ganar nada.

### Plataformas como paquetes propios

Las tres plataformas pasan a ser paquetes del workspace y el harness queda sin una línea de host. La
dirección de la dependencia se puede comprobar: ni el grafo de `@rorqual/harness` ni el del núcleo
contienen un módulo de `platforms/`. Cada plataforma gana un ejemplo ejecutable que recorre
servidor, sesión y run por HTTP.

**Decisiones.**

- **D103 · Cada plataforma es un paquete del workspace, no un subpath del harness (abierta).**
  Revierte esa parte de D100: un subpath obligaría a que el paquete del harness contenga código de
  host y arrastre los tres runtimes. El coste es un `deno.json` por plataforma.

### Ejemplos y tests por plataforma

Cada runtime tiene sus ejemplos de las cuatro formas de uso y sus propias pruebas con el runner
nativo, sin selector de runtime. Los assets del cliente web son del host: Deno y Bun los importan
como texto y Node los lee al arrancar, con un mapa de rutas fijo. El contrato de conformidad es una
sola copia con tres registradores.

**Decisiones.**

- **D104 · Los ejemplos se repiten por runtime, no se abstraen (abierta).** La repetición documenta
  lo que cambia entre hosts y deja cada paquete autocontenido; una abstracción compartida escondería
  justo esa diferencia.
- **D105 · Un contrato, tres runners nativos (abierta).** Copiarlo tres veces dejaría tres sitios
  donde una corrección no llega a los otros; lo específico de cada host va en su propia prueba.

## Portabilidad — postura agnóstica (fin del Deno-first)

La portabilidad deja de ser cobertura opcional y pasa a ser la postura declarada del proyecto, sin
tocar contratos ni comportamiento. El chequeo se amplía a los entrypoints y a las formas que el
`grep` anterior dejaba pasar, y un solo comando ejecuta la matriz multi-runtime. El estado queda
escrito donde se busca y el README raíz explica la postura en la primera pantalla.

**Decisiones.**

- **D106 · Deno es runtime de desarrollo y de referencia, no runtime del núcleo (cerrada).** Ningún
  contrato, provider ni entrypoint depende de él; Deno conserva su paquete de plataforma y sigue
  siendo target de primera clase. Lo que se abandona es la idea de que el proyecto **sea** Deno.
- **D107 · El chequeo se llama no-host y cubre los entrypoints (cerrada).** Mira entrypoints y
  `src/`, porque `mod.ts` es la superficie publicada; `check:no-deno` queda como alias para no
  romper comandos ni documentación histórica.

## Portabilidad — sintaxis erasable (Node 24 y 26)

Desaparece la última sintaxis TypeScript que Node no ejecuta en modo strip-only, y con ella la flag
de transformación. El único cambio de API es la forma de `FiberState`, que pasa a objeto constante
con tipo homónimo sin alterar `FiberState.ACTIVE` ni las anotaciones. El type-check falla si vuelve
a entrar un `enum`, un `namespace` con código o una parameter property.

**Decisiones.**

- **D108 · Sintaxis erasable en el núcleo y los tests (cerrada).** Node 26 eliminó la flag, así que
  se elimina la sintaxis en vez de subir el mínimo: Node 24 LTS sigue de referencia y Node 26.12 es
  target verificado. Publicar transpilado se descarta.

## Fase 7 — Autoextensión de sesión (retirada)

La Fase 7 conectaba «el agente escribe código» con «el loader lo activa»: un puerto `ExtensionStore`
por plataforma, un host por sesión con tres tools de gestión y un índice append-only que permitía
restaurar al reabrir. **Fue retirada por M16.1 y ya no existe**: no hay host de extensiones, ni
tools de instalación, ni restauración de artefactos en una sesión reabierta. Sus decisiones quedan
como registro histórico de lo que se decidió entonces, no como comportamiento vigente.

**Decisiones (registro histórico).**

- **D109 · `mod.js` — cerrada.** El artefacto se escribe en JavaScript ESM, que corre sin flags ni
  transpilador en los tres runtimes y no exige validar sintaxis erasable; `mod.ts` habría exigido un
  validador.
- **D110 · Por sesión con índice append-only — cerrada.** Cada sesión tenía su store, su índice y su
  loader, y la restauración al reabrir salía del índice; global y efímera se descartaron.
- **D111 · Aprobación obligatoria — cerrada.** `extension.install` siempre, política `ask` por
  defecto y fallo cerrado sin `approval`; la aprobación no era un sandbox.
- **D112 · Validación de portabilidad — cerrada.** Rechazaba imports de runtime y globals de host y
  se documentó como lint, no como barrera; la barrera real era la aprobación.
- **D113 · Versión por contenido — cerrada.** SHA-256 corto de 16 hex en un path versionado y nunca
  `?v=`, porque Bun reutiliza el módulo si solo cambia el query string.
- **D114 · Workers fuera — cerrada.** El puerto quedaba preparado, pero no se implementó host de
  Workers.

## Distribución — JSR y npm

Los paquetes se publican en JSR y en npm en pareja, desde el mismo tag y en una sola operación de
release, y el consumo desde Node o Bun deja de depender de un loader local. Se mantiene el nombre
`platform-*`, que nombra el paquete que implementa los puertos sobre un host, y `harness-*` queda
reservado para un bundle pre-compuesto que todavía no existe. P10.6 pasa de decisión a
implementación; la decisión no se cierra hasta que el primer release instale limpio en Deno, Node y
Bun.

**Decisiones.**

- **D115 · Publicación dual, siempre en pareja — decidida, implementación pendiente.** Cinco
  paquetes y siete publicaciones en la misma versión y desde el mismo tag: `@stroma/core` y
  `@rorqual/harness` en ambos registros, `platform-deno` en JSR, `platform-node` y `platform-bun` en
  npm.

## Operativa

El repositorio fija sus exclusiones —los clones de estudio y `.scratch/` nunca son código del
proyecto— y un solo comando, `deno task verify`, encadena type-check, chequeo de hosts y las cinco
suites. La suite completa corre además bajo Node 24.15 y 26.12 sin flags, y las pruebas de
plataforma se ejecutan aparte con el runner de cada runtime porque Deno pide permisos y Bun no
entiende `bun:test`. Los ejemplos y los smokes son el humo manual de lo que la suite no puede tocar
sin permisos: CLI, HTTP/SSE, cliente web cross-origin y los dos puertos reales de shell y web.

## Retiro — bloqueo de red privada de `web`

La capacidad `web` pierde el bloqueo de red privada y su puerto `WebResolver`, y con ellos la deuda
TOCTOU del DNS que arrastraba. La allowlist de hosts —con revalidación en los redirects— es el
control que sostiene la defensa, y las otras tres puertas de la política no cambian. Se retira como
peso muerto, no como deuda: si la allowlist deja de ser confiable, la comprobación vuelve a ser
load-bearing.

**Decisiones.**

- **D116 · Se retira el bloqueo de red privada de `web` (6.4) y su puerto `WebResolver`.** El
  control que carga el peso es la allowlist, y la ventana TOCTOU dejaba medio abierto el único
  escenario donde el bloqueo añadía valor.

## Modelo de extensiones — decisiones de arranque

Tres cuestiones fijaban la forma de los datos antes de tocar el registro de artefactos: dónde vive
el perfil, cómo convive el invariante I7 con la activación diferida y qué es un workspace cuando
deja de ser el almacenamiento. Se resuelven las tres sin implementación; el corte de código
—registro con `scope` e `intent`— empieza después.

**Decisiones.**

- **D117 · El almacenamiento vive en el home del harness; el workspace es autoridad, no
  almacenamiento.** Perfiles, sesiones y artefactos viven bajo `~/.rorqual` o `RORQUAL_HOME`; el
  workspace aporta `roots`, `cwd` y `hosts`, y `.rorqual/` pasa a excepción declarada.
- **D118 · I7 se aplica en la instalación y en la restauración; se retira la activación diferida.**
  Un `inject` que el ámbito de montaje no publica rechaza el registro también al reabrir, y la
  extensión abre en `failed`; `PENDING` deja de ser estado aceptable.
- **D119 · Las sesiones son planas bajo el home, el workspace va en la cabecera y «sin agrupar» es
  un estado.** No hay clave ni directorio por workspace: agrupar es una proyección y el modo local
  existe como opción explícita que nunca mueve el perfil.

---

## Etapa 2 — Confianza

La etapa se ordena M5 → M4a → M4b → M3. Cierra la pregunta de qué capacidades ofrece cada
plataforma, deja auditoría durable y reglas persistentes de aprobación, y estrena la frontera de
confianza: modo de ejecución por sesión con reporte y fallo cerrado.

### M5 — Portabilidad con capacidades opcionales

Cada plataforma declara qué capacidades ofrece y el contrato comprueba que lo declarado coincide con
los puertos entregados. Añadir una capacidad rompe las tres plataformas hasta que la declaren, y la
matriz de `platforms/README.md` pasa a ser una proyección de las declaraciones, no la fuente.

**Decisiones.**

- **D120 · Una plataforma declara qué capacidades ofrece y el contrato comprueba que lo declarado es
  lo implementado.** La lista cerrada obliga a las tres plataformas y una plataforma no puede
  declarar `true` sin entregar el puerto ni `false` con el puerto presente.

### M4a — Auditoría durable de aprobaciones

Cada aprobación resuelta deja un registro `approval` en el `.jsonl` con resumen, huella SHA-256 del
input y desenlace, escrito antes de que la operación continúe. El replay ve el registro antes del
resultado de la tool y el input sensible nunca se guarda completo.

**Decisiones.**

- **D121 · Cada aprobación resuelta deja un registro `approval` en el `.jsonl`, con la huella del
  input y el desenlace, escrito antes de que la operación continúe.** El input se guarda como
  huella, nunca completo, y `decidedBy` no atribuye a la persona una decisión que no tomó.

### M4b — Reglas persistentes de aprobación

Las reglas se atan a `kind`, `tool` e `inputDigest` sobre un `rules.jsonl` por workspace, con
revocación por id y transporte para crearlas, listarlas y borrarlas. Sin huella no hay regla, y el
ámbito `session` queda como deuda declarada en vez de aceptarse en el contrato.

**Decisiones.**

- **D122 · Una aprobación puede recordarse como regla del workspace, atada a la operación exacta y
  con la política de código por encima.** La política de código manda, `deny` gana entre reglas y un
  almacén ilegible no autoriza nada: se vuelve a preguntar.

### M3 — Frontera de confianza y modos de ejecución

El modo de ejecución (`read-only`, `workspace-write`, `full`) es una opción de la sesión; el store
lo valida y publica el reporte `containment` en cada árbol. Sin backend que lo aplique el modo no
existe y el alta falla cerrada; la contención real disponible hoy es el contenedor, como postura
documentada y no como backend del contrato.

**Decisiones.**

- **D123 · El modo de ejecución es una opción de la sesión, el store lo valida y publica el reporte,
  y sin backend que lo aplique el modo no existe.** La disponibilidad de backends es de la
  composición, el modo efectivo es de la sesión y el reporte es una garantía del árbol.

## Etapa 3 — Conversación

La etapa se ordena M2 v3 → M1 → M6. El formato registra workspace y modo en la cabecera, el
streaming baja la latencia sin tocar el transcript y la vista de sesión agrupa por workspace y sirve
a los transportes.

### M2 v3 — Workspace y modo en la cabecera

La cabecera v3 registra el workspace y el modo efectivo ya validado, con un migrador 2→3 de solo
versión y cuarentena para metadata inválida. Reabrir revalida el modo contra la composición actual,
y `fork`/`clone` heredan la cabecera de origen en vez de la del store.

**Decisiones.**

- **D124 · La cabecera v3 registra el workspace y el modo ya validado; reabrir revalida el modo y
  falla cerrado.** Una sesión `read-only` reabierta sin backend falla con `not_implemented` en vez
  de montarse como `full`, y el workspace es opcional porque el replay no lo tiene.

### M1 — Streaming de la respuesta

`Llm.stream()` es opcional y devuelve deltas de texto más un único cierre con la respuesta agregada;
el loop los reenvía, publica `run.delta` y apunta solo el mensaje final. El streaming es transporte:
no se persiste, no cambia el `.jsonl` y el replay compara el mismo golden.

**Decisiones.**

- **D125 · Los deltas son transporte: `Llm.stream()` es opcional, se publica `run.delta` como evento
  de proceso y el transcript no cambia.** Un `Llm` que solo responde entero sigue siendo válido, así
  que el streaming no se vuelve requisito de portabilidad.

### M6 — Vista de sesión para los transportes

`SessionView` y `groups()` proyectan en el store lo que el transporte necesita —modo, contención,
historial, aprobaciones y `lastSeq`— sin materializar la sesión ni abrir el árbol. HTTP responde
`{groups, quarantined}` y la CLI y el cliente web agrupan por workspace.

**Decisiones.**

- **D126 · La vista de sesión es una proyección del store y la agrupación por workspace vive en
  ella.** El transporte consume la vista entera y `service(key)` queda como escape interno de
  capacidades, no como camino del transporte.

## Etapa 4 — Contexto

La etapa se ordena M8 → M9 con estrategia plugin-first: lo que decide contenido o política es un
componente, y lo que garantiza formato, log, reconstrucción e invariantes es núcleo. El prompt es un
servicio con secciones durables, el uso del proveedor se guarda junto al mensaje y la compactación
es un contrato con registro propio.

### M8a — Servicio de prompt

El prompt es un servicio con `section()`, `context()`, `prepare()` y `snapshot()`, persistido como
mensajes `system` con parches por nombre y colapsado por el proveedor al construir la petición.
`defaultComposition` reúne prompt, entorno, instrucciones del workspace y agente, y las secciones
sobreviven a la compactación sin reinjectarse.

**Decisiones.**

- **D127 · El prompt es un servicio con registro de secciones y contextos, persistido en el `.jsonl`
  como mensajes `system` con parches por nombre; el proveedor los colapsa al construir la
  petición.** El primer commit declara todas las secciones, los siguientes solo lo que cambia y
  `null` retira; reemplazar el prompt es montar otro componente con la misma key.

### M8b — Contabilidad de tokens

El `usage` del proveedor se copia en el mensaje `assistant` y se expone por `tokenMeter`; la
estimación de respaldo (4 chars/token) cubre solo la cola aún no medida. `SessionView.usage` y
`/usage` muestran el consumo sin montar la sesión.

**Decisiones.**

- **D128 · El uso del proveedor se guarda junto al mensaje del asistente y se expone por un medidor
  de tokens; la estimación de respaldo es 4 chars/token y la ventana la declara el proveedor u
  opción.** El `usage` del proveedor es el dato autoritativo, sin tokenizer ni catálogo de modelos.

### M9 — Compactación de contexto

La compactación es un contrato con backend por defecto: el store persiste
`{summary, firstKeptEntryId, tokensBefore, usage?}` y deriva el contexto desde ese corte.
`maybeCompact()` corre antes de cada petición con waterfall y hook, y los transportes ganan
`compact` y `prompt`.

**Decisiones.**

- **D129 · La compactación es un contrato (`CompactionService`) con un backend por defecto; el store
  persiste una entrada `compaction` con `summary` y `firstKeptEntryId` y deriva el contexto desde
  ella.** Se elige una entrada de corte estilo pi, no las tres capas de DSH ni la historia de
  reemplazo de Codex.

## Etapa 5 — Capacidades

La etapa empieza por M10, que cierra el ciclo del agente sobre el workspace: leer, escribir y
probar. Añade escritura con guarda de contenido, revisa la directriz plugin-first, integra MCP como
capacidad portable y estrena el lanzador con arneses y bins.

### M10 — Escritura y edición de archivos

La capacidad `fs` escribe y edita con guarda de versión por contenido: registra el hash de cada
lectura correcta y exige `conflict` si el archivo cambió. `fsWriteTools` es un componente aparte,
así que montar lectura no concede escritura y una tool que siempre fallaría no se registra.

**Decisiones.**

- **D130 · La guarda de versión es el hash SHA-256 del contenido leído, no la fecha de modificación;
  la capacidad guarda la versión observada por ruta y canoniza el destino antes de escribir.** La
  guarda la aporta el servicio, no el modelo, así que una extensión que llame a `ctx.fs` tampoco se
  la salta.

### Revisión — directriz plugin-first

La comparación con DSH muestra que la escritura no siguió la estrategia de la etapa 4: guarda,
autorización, modo y escritura viven en una sola capacidad, y solo las tools quedaron como
componentes. Se documenta el reparto por capas y un checklist por entrega, y la descomposición queda
registrada como P14. La decisión es plugin; el enforcement no.

**Decisiones.**

- **D131 · La directriz plugin-first es norma del proyecto: el núcleo posee el contrato, el formato
  durable, el punto de enforcement y las invariantes; la política, los backends, las tools, la
  presentación y la composición son plugins.** El enforcement sigue en la capacidad y sin política
  montada la operación falla cerrada, a diferencia del default incondicional de DSH.

### Revisión — M10b: contrato portable de `fs`

El contrato se separa en tres piezas: identidades opacas (`FsTarget`/`FsVersion`) y `FsBackend` en
el núcleo, filesystem local como backend con roots, hash y lock, y la política en la capacidad. La
guarda conserva su fundamento y deja de ser contrato el mecanismo.

**Decisiones.**

- **D132 · El contrato de `fs` es un mundo de ejecución: `FsTarget`/`FsVersion` opacos, `FsBackend`
  como puerto y el filesystem local como backend.** El backend local usa SHA-256 porque Deno solo
  expone milisegundos; el token es opaco, así que puede cambiar sin tocar la política ni las tools.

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

Cierra la fase: MCP entra como capacidad portable, con autorización por llamada, identidad
determinista y resultado acotado.

**Decisiones.**

- **D133 · MCP entra como capacidad portable: protocolo propio en el núcleo, transporte como puerto
  y tools por sesión.** El cliente se pasa en código, no se publica como servicio, y no hay SDK ni
  dependencias nuevas.
- **D134 · Q13: la autorización de una tool MCP es por llamada; `readOnlyTools` es una lista
  explícita del operador y las anotaciones del servidor no son autoridad.** En `read-only` el resto
  no existe para el modelo, y las reglas de M4b fijan una llamada exacta.
- **D135 · Identidad y exposición de tools MCP: `mcp__<serverName>__<rawName>` normalizado,
  `serverName` de configuración y exposición diferida con `ToolSet.expose`.** La exposición es
  estado de la sesión y no se persiste, así que un fork no la hereda.
- **D136 · El resultado MCP se proyecta a texto acotado y `isError` es error de tool.** El
  transcript no guarda binarios y la aprobación durable es la traza: no hay registro `operation`
  propio.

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

El arranque queda descrito como dato: selección versionada, registro de modos en código, árbol raíz
en el lanzador y secretos fuera de la selección.

**Decisiones.**

- **D137 · El arranque es un dato y no un archivo: selección versionada, registro de modos en código
  y driver por host.** Un modo deja de ser el archivo que se ejecuta y la vida del proceso la decide
  un `Driver` que aporta el host.
- **D138 · El árbol raíz vive en el lanzador y las decisiones de despliegue viajan en
  `RootOptions`.** Lo que no puede ser genérico se construye en código por el arnés, nunca se lee de
  la selección ni de un archivo.
- **D139 · Los arneses son paquetes propios y los bins no componen.** El contrato de modos hereda la
  portabilidad de los ejemplos y corre con `deno test`, `node:test` y `bun:test`.
- **D140 · Los secretos no entran en la selección y el token de `serve` no es una excepción.**
  `parse` separa los flags secretos, `--show` imprime `<redactado>` y `httpComponent` sigue fallando
  cerrado sin credencial.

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

El despliegue queda resuelto por un archivo de selección: home como dato, perfil con digest y
composiciones registradas que el perfil elige y fija.

**Decisiones.**

- **D141 · El home del harness es un dato del entrypoint; el workspace sigue siendo autoridad.**
  Sesiones, extensiones, reglas y perfiles viven en `<home>`, y `.rorqual/` en el workspace es la
  excepción declarada de D119.
- **D142 · El perfil es un archivo de selección en el home, con esquema cerrado y digest canónico
  (Q15).** La declaración nunca contiene rutas, módulos, allowlists ni secretos, y el digest es la
  canonicalización de D121.
- **D143 · La selección es v2 y lleva su procedencia; la gramática no conoce perfiles.** El lanzador
  extrae `--profile` antes de interpretar la línea y la precedencia es CLI > perfil > default.
- **D144 · Las composiciones de sesión se registran en código; el perfil elige y fija, no define.**
  Una composición o una capacidad que el registro no declara es un error que la nombra.
- **D145 · La composición rica monta aprobación, `fs` escribible y extensiones; `shell` y `web` solo
  con allowlist del entrypoint.** El modo de la sesión y la aprobación por llamada siguen siendo las
  puertas de la escritura.
- **D146 · La política de aprobación del perfil es una tabla por clase, y la política decide
  primero.** Una clase omitida decide `ask` y un `deny` del perfil no lo revierte una regla
  persistente.

### Modo `ask` — D147

`rorqual ask` es un modo one-shot: abre el prompt del puerto `terminal`, lee una línea y hace una
única llamada a `ctx.llm.complete` con `tools: []`. No monta agente, prompt durable ni sesión, y el
host sanea los datos del entorno que publica `TerminalPort`.

**Decisiones.**

- **D147 · El asistente de terminal es un modo one-shot, no un agente con tools.** No declara flags
  ni recibe la pregunta en `argv`; la garantía de «sin `calculate`» es la lista de tools vacía, no
  un filtro del registro.

---

## Etapa 5 — M14 (artefactos de extensión por perfil)

M14 convierte el perfil en la unidad de despliegue: el índice declara ámbito e intent, el host
valida el intent, la sesión instancia lo que el perfil declara, la instalación sale de la sesión
(modo `profile` con aprobación durable) y el artefacto gana descriptor y formato. La generación y la
reproducción que se añadieron encima se retiraron en M16.1; quedan al final como registro.

### M14.1 — El índice declara ámbito e intent

El registro durable de una instalación deja de ser anónimo: `scope` dice dónde vive y `intent`
declara qué consume y qué produce. El host de sesión escribía entonces `scope: "session"`, y la
aprobación y el índice pasaron a hablar del mismo ámbito. Un índice anterior se lee como sesión y su
declaración se interpreta como `intent`; el índice es append-only y la normalización ocurre en
memoria.

**Decisión.**

- **D148 · El registro declara ámbito e intent; la identidad sigue llamándose `version`.** `version`
  es el nombre vigente de la identidad y no se renombra a `hash`: el modelo llama `hash` al campo y
  el código llama `version` al mismo hash desde D113, que es el valor de `id@hash` de la aprobación.
  Renombrarlo tocaría tres stores y su contrato sin cambiar comportamiento.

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

La aprobación durable se ata a `id@version` y al ámbito del perfil, y se escribe en
`profiles/<name>/extensions/approvals.jsonl`. `installProfileArtifact` valida la entrada con el
mismo `readCreateInput` de `create_component`, escribe el módulo en el store del perfil, anota el
`install` con `scope: "profile"` y su `intent`, y registra la aprobación; no monta nada, porque la
declaración no monta (I11) y S2 se aplica al abrir la sesión.

**Decisión.**

- **D150 · La aprobación de perfil cubre la instalación y la ejecución; cada operación se autoriza
  por su costura (Q9).** La aprobación autoriza el artefacto y su ejecución, **no** las operaciones
  que declara su `intent`: cada llamada de `fs.write`, `shell` o `web.mutate` pasa por su costura
  con la política de la sesión y las reglas, y la tabla `approval.policy` del perfil (D146) decide
  por clase. Se descarta que la aprobación cubra el `intent`: declara servicios, no operaciones, y
  concedería de golpe más de lo necesario.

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

No se construyen el kit de conformidad ni el cargador de desarrollo que el apéndice B del modelo
dejaba pendientes. La comparación con DSH lo respalda: un harness con un ecosistema mucho mayor no
tiene kit de conformidad para terceros, valida al instalar, inspecciona la API viva y usa HMR. En
Rorqual el ciclo real ya existe repartido entre `profile --install` y `POST /sessions/:id/reload`;
el kit solo tendría sentido con autores externos, y no hay contrato de autoría publicado.

**Decisión.**

- **D155 · El kit de conformidad y el cargador de desarrollo no son objetivos (M14.14).** Eran dos
  piezas admisibles, no obligatorias. La conformidad se comprueba montando el artefacto en una
  sesión real o con las pruebas del harness. Si algún día se publica un contrato para terceros, se
  reabre como fase propia con el modelo de DSH como referencia.

### Decisiones retiradas por M16.1

La generación por sesión y su reproducción dejaron de existir (D158, D162). Se conservan los
identificadores para que la numeración siga siendo auditable.

- **D149 · La generación se registra en la cabecera v4 y la calcula el host.** Sustituida: la
  cabecera v4 se retiró con el resto del régimen.
- **D151 · La sesión graba su perfil y las generaciones que carga; el formato sube a v5.** Retirada:
  la v5 se rechaza (D162) y `profile` queda como metadata informativa (D158).
- **D152 · La reproducción monta el snapshot verificado y, si falta, abre degradada (Q5).** Retirada
  con el snapshot.
- **D153 · Los descriptores no entran en el hash de generación (Q12).** Sin generación no hay hash
  del que excluirlos; el descriptor sigue siendo metadata inerte (I13).
- **D154 · La recarga es explícita, de árbol completo y sin vuelta atrás (Q4, Q6, Q7).** La recarga
  sigue existiendo, pero contra el índice vigente y sin registro `generation`.

`extensionGeneration`, `GenerationSnapshot`, `verifyGeneration`, `archiveDeclaration`,
`archiveGenerationEntries` y `readGenerationEntries` se borraron en M16.1, junto con
`declarations/<hash>.json` y `declarations/<hash>.entries.json`.

## Etapa 5 — M16 (despliegue de extensiones)

M16 convierte la extensión en despliegue de perfil: el agente instala con aprobación humana, el
artefacto se construye de forma determinista y una composición Creator lo escribe. M16.1 retiró el
régimen anterior.

### M16.1 — Retirada de la autoextensión de sesión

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

**Decisiones D156–D163.**

- **D156 · La extensión es despliegue de perfil.** El perfil es la unidad de carga; la sesión solo
  instancia. La autoextensión de sesión se retira.
- **D157 · El agente despliega con aprobación humana.** Tarjeta por `(perfil, id@hash)`, alcance
  «todas las sesiones del perfil», cada hash se aprueba y otro perfil exige confirmación extra. Las
  tools llegan en M16.2 (hecho: D164–D167); M16.1 solo retira las de sesión.
- **D158 · Sin generación.** El perfil vigente es la verdad; `profile` queda como metadata
  informativa; la auditoría es el evento del log, el índice del perfil y `approvals.jsonl`.
- **D159 · Builder de autoría determinista.** `BuilderPort` del harness, implementado por la
  plataforma; el runtime no lo monta; misma entrada y versión producen el mismo hash (M16.3).
- **D160 · `CapabilityReport` con tres estados.** `verified`/`declared`/`unverified`; no es
  exhaustivo; `fetch` directo permitido y `ctx.web` recomendado en la guía (M16.3).
- **D161 · Creator como composición.** No es un modo del lanzador; el perfil lo elige (M16.4).
- **D162 · Formato de sesión v6 sin compatibilidad.** Se borran los lectores v4/v5; el producto
  empieza en 1.0.0.
- **D163 · Nivel 3 como dirección no comprometida.** El manifiesto y la aprobación se preparan para
  el grafo, pero no se implementa la pluginización total.

**Deuda P19 (nueva).** Resolución de paquetes en runtime (`format: "package"` está reservado y se
rechaza), multi-archivo, despliegue en browser/workers, HMR de perfil, UI de extensiones,
recolección de módulos que ninguna sesión referencia y nivel 3 de pluginización.

**Validación.** `deno task verify` en 0: **798** pruebas en Deno y en Node, contratos **27/28/27** y
modos **17/17/17**. `deno task smoke:deployment` recorre instalar en el perfil → montar → usar →
reabrir → retirar → recargar. `deno fmt`, `deno lint`, `deno task check` y `deno task check:no-host`
limpios.

### M16.2 — Contrato de despliegue (hecho)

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

**Decisiones D164–D167.**

- **D164 · El rastro del despliegue va al log de la sesión.** Registro `extension.deploy` anidado,
  hook `extension.deployed` en modo `serial`, sin subir la versión del formato (precedente de
  `operation`, `approval` y `compaction`). Es auditoría: el transcript no cambia y el replay ve los
  mismos mensajes.
- **D165 · La confirmación de otro perfil es una segunda tarjeta.** La del artefacto la resuelve el
  seam; si el destino no es el perfil de la sesión, la tool pide otra sin huella de input, de modo
  que una regla de workspace no la absorbe. Escribir el nombre del perfil queda como deuda **P20**:
  el transporte de approval no tiene hoy un campo de confirmación tipada.
- **D166 · Sin perfil no hay destino.** La instalación falla con `invalid_input` y pide `--profile`
  o un `profile` explícito; no se inventa un perfil por defecto ni se escribe fuera de `profiles/`
  (el nombre se valida con `PROFILE_NAME`).
- **D167 · El perfil no puede permitirse su propio despliegue.** `approval.policy` admite
  `extension.install: ask` o `deny`, no `allow`: permitirlo haría que el artefacto se aprobara a sí
  mismo. La regla vive en el validador de opciones de la composición.

**Deuda P20 (nueva).** Confirmación tipada en el transporte de aprobación: la tarjeta de otro perfil
se acepta hoy con la misma forma que cualquier otra (`allowed`/`denied`), y escribir el nombre del
perfil exigiría un campo nuevo en `ApprovalDecision`, en la ruta HTTP y en el cliente web.

**Desviaciones del plan.**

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

**Decisiones D168–D170.**

- **D168 · El builder es un puerto y el harness trae la implementación de referencia.** Es una
  desviación de D159 en la letra —«implementado por la plataforma»— y no en el fondo: el análisis es
  texto más Web Crypto, no necesita APIs del host, y un paquete de plataforma que importara código
  del harness en runtime dejaría de cargarse bajo `node --test` y `bun:test`. Un bundler real
  (esbuild, rolldown, wasm) entra por el mismo puerto sin tocar el contrato ni el Creator.
- **D169 · El hash es el del bundle normalizado.** La identidad es de contenido (D113) y la
  normalización quita la única diferencia que no es del autor: un salto final de más. `sourceHash`
  distingue las fuentes exactas que se pasaron; `hash` identifica el artefacto.
- **D170 · Lo que se aprueba es lo observado.** La tarjeta y la aprobación durable llevan el informe
  del escaneo completado con lo declarado, y el mismo en los dos canales de instalación: una
  aprobación no puede valer más por haber entrado por la terminal.

**Deuda.** El bundler real y el multi-archivo siguen en **P19**; `format: "package"` sigue
rechazado. El puerto ya tiene la forma que necesita el grafo de D163.

**Validación.** 10 pruebas nuevas del builder y el análisis, una más del contrato de plataforma por
runtime (el mismo hash del mismo fixture en Deno, Node y Bun) y las expectativas de capacidad
actualizadas en la instalación.

### M16.4 — Creator, recarga automática y e2e (hecho)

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

**Decisiones D171–D172.**

- **D171 · El Creator es una composición y el builder es una opción.** `creatorComposition` monta el
  despliegue y la autoría; el despliegue puede inyectar otro `BuilderPort` y el Creator no necesita
  saberlo (D168). La composición ordinaria sigue sin montar installer ni builder: consultar es de
  todos, desplegar es del Creator (Q3).
- **D172 · La recarga se difiere al cierre del run.** `run.settled` es el primer momento en que la
  sesión puede remontarse. La recarga es best-effort: si falla, el perfil conserva la instalación y
  la sesión sigue viva con el artefacto en `failed` en el próximo montaje (plan §3.3, paso 6).

**e2e.** Una sesión del perfil propio instala, recarga al cerrar el run y ejecuta la tool del
artefacto; el transcript no cambia y el rastro `extension.deploy` sigue en el árbol. Instalar en
otro perfil escribe el índice y **no** recarga. El manifiesto que produce `build_extension` se
instala con el hash del builder, y un fuente no portable se rechaza antes de escribir nada.

**Validación.** 6 pruebas nuevas (dos de recarga, dos del plugin de autoría, una de composición y la
del perfil `creator` en cada arnés).

### Cierre de la Fase 14 (D173)

La fase se cierra con **M16.5 fuera de alcance por ahora**. El ciclo funcional está completo y
probado: el agente construye con `build_extension`, la tarjeta se ata a `(perfil, id@hash)`, la
aprobación durable guarda el informe observado, la instalación escribe en el perfil y la sesión
recarga al cerrar el run para montar el artefacto. Publicar el paquete de autoría añade
distribución, no capacidad: `docs/distribucion.md` ya tiene el procedimiento y la guía de uso
documenta el manifiesto, el perfil `creator` y el canal humano.

**D173 · Fase 14 cerrada; la publicación queda fuera de alcance.** Se archivó el plan con banner y
se movió al histórico de [`docs/README.md`](README.md). Reabrir M16.5 es una decisión nueva, no un
pendiente olvidado: lo que falta es `pnpm`/JSR/npm y una versión, y nada del producto depende de
ello. Lo que sí queda abierto es la deuda **P19** (bundler real, multi-archivo, browser/workers, HMR
de perfil, UI de extensiones y recolección) y **P20** (confirmación tipada).

**Lo que sigue.** **M11 (subagentes)**, la mejora más cara y la última del backlog por coste, y la
deuda de cada ficha en [`mejoras-pendientes.md`](archive/mejoras-pendientes.md). Con la Fase 14
cerrada, el proyecto no tiene fases abiertas: lo que queda son mejoras del backlog que se gradúan en
su momento.

---

## Etapa 6 — M17 (REPL extensible por plugins)

M17 nace de aplicar D131 al REPL: [`cli.ts`](../rorqual/src/cli.ts) mezclaba el bucle de entrada,
diecinueve comandos y presentación, `/help` era una cadena literal y la salida no se podía
sustituir. La entrega se parte en dos: **(a) seams**, hecha, y **(b) features**, en curso: el
streaming del texto en vuelo (M17.2, D176), el color ANSI (M17.3, D177) y el formato por tool
(M17.4, D178) están hechos; quedan el markdown, `/export`, `/status`, `/approvals` y la cola de
entrada.

### M17.1 — Comandos y presentación como componentes (hecho)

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

**D174 · Los comandos y la presentación viven en la raíz; un artefacto de perfil no los aporta.**
Responde Q16 y Q17. Un comando afecta a la CLI entera y la presentación es de la invocación, no de
una sesión; un artefacto se monta por sesión (S1/S3) y sigue aportando solo tools. El seam para
extender la CLI es un componente raíz en código (`RootOptions.plugins`), no un artefacto aprobado.
Si algún día el artefacto alcanza la superficie —S3-lite de
[`serve-plugin-first.md`](serve-plugin-first.md)— esa decisión se revisa: hoy no se promete.

**D175 · Un comando declara `requires` y `/help` se deriva del registro.** La tabla es la única
fuente: no puede quedar obsoleta como la cadena de M15. `requires` se comprueba al despachar y
filtra `/help`; los servicios de sesión (`approval`, `compaction`) no se declaran ahí porque se
resuelven al abrir la sesión.

**Validación.** 10 pruebas nuevas del harness —registro, alias, prefijo, ambigüedad, duplicados,
`requires`, `/help`, presenter sustituido, paridad línea por línea y retirada de los built-ins— y 2
del lanzador —un plugin raíz añade un comando y otro sustituye el presenter—. La suite queda en
**844** y `deno task verify` está en 0.

### M17.2 — Texto en vuelo en el REPL (hecho)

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

### M17.3 — Color ANSI en la presentación (hecho)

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

**D177 · El color es mecanismo del núcleo y paleta del presenter.** `ansi.ts` no lee `Deno.env`,
`process.env` ni `isatty`: recibe el `TerminalPort`. El presenter por defecto elige una paleta
mínima, pero sigue siendo sustituible; una paleta, un markdown o una tarjeta de diff propios son un
presenter de plugin (D131/D174), no una rama del núcleo. `NO_COLOR` y `TERM=dumb` son hechos del
host, no variables globales del harness. El color nunca cruza a una tubería.

**Validación.** 4 pruebas de `ansi` —identidad, SGR, TTY y `NO_COLOR`/`TERM`—, 3 del presenter
—texto en vuelo coloreado, ausencia total de ESC y paleta de tool/fallo/aprobación—, 2 de la CLI
—terminal y `NO_COLOR`— y 2 del lanzador —REPL coloreado y sin ANSI—. La suite queda en **882** y
`deno task verify` está en 0.

### M17.4 — Formato por tool: `read_file`, `write_file` y `run_command` (hecho)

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

## Etapa 7 — M18 (serve y web como plugins)

### M18.0 — Registro de diseño (D179)

El diseño vigente es [`modo-serve.md`](modo-serve.md), que sustituye a `serve-plugin-first.md` y a
`cliente-web-borrador.md`. Esta entrada registra las decisiones cerradas en conversación y la deuda
que abre el cambio; la implementación sigue el orden del documento: contratos primero, después un
carrier mínimo con `health`, después superficies, admisión y cliente.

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

El replanteo de `web` quedó registrado en `modo-serve.md` §11 como dos caminos: roster de cliente
(`plugins.ui`) y superficie por perfil (S3-lite). La revisión concluyó que **no son etapas de un
mismo trabajo**, y que la dependencia que sugería encadenarlos no existe.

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

### M19.1 — Enlace de lanzamiento, catálogo único y cliente básico (D181)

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

## Etapa 8 — M22 (markdown en el cliente web)

### M22.0 — El tokenizador se presta y el mapper es propio (D183)

El cliente pinta los mensajes como texto literal en cuatro sitios de `web/app.js`
([`app.js`](../web/app.js#L591), `:598`, `:605` y `:621`), y la comparación lo tenía por la primera
brecha visible de producto (P0 #2 de la comparativa del modo web). El plan queda en
[`markdown-cliente-web.md`](markdown-cliente-web.md), con las cuatro opciones de tokenizador y las
cuatro de streaming con sus costes; esta entrada registra la decisión, no la implementación.

**Qué cambia (cuando se implemente).** Un asset vendorizado —`marked@18.2.0`, 50.508 B, MIT, sha256
`162194ea902a9d6eca6011bb42b5732991ca650e017d0375b76f4204810c6c14`, sin dependencias, sin DOM ni
`eval`— del que se usa **solo** `lexer`; un mapper propio de tokens a nodos en
`web/lib/markdown.js`, con la fábrica de nodos inyectada para probarlo sin DOM; render al cerrar el
mensaje (opción 1); estilos acotados a `.message-content`; y una entrada en el catálogo más los dos
hosts que declaran cada archivo. Nada de servidor.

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

Un editor —Zed y cualquier cliente ACP— arranca un agente como proceso hijo y habla JSON-RPC por
`stdin`/`stdout`. Rorqual no podía ser ese hijo: sus transportes eran HTTP/SSE (`serve`/`web`) y
terminal (`repl`). El plan queda en [`modo-acp.md`](modo-acp.md), con el subconjunto congelado
contra el esquema v1 estable y el reparto entre harness y lanzador; estas tres decisiones lo cierran
y M21.1 + M21.3 lo implementan.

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

### M21.3 (revisión) — Zed reenvía sus MCP y el rechazo rompía el alta (D187)

La integración con Zed funcionó a la primera salvo un detalle que el plan no había previsto: Zed
manda **siempre** los servidores MCP configurados en el proyecto dentro de `session/new`, sin mirar
`mcpCapabilities`. Con un MCP cualquiera declarado en el editor, Rorqual respondía `-32602` y el
hilo no se creaba, con un error que el usuario no podía arreglar desde el agente.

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

## Etapa 9 — M23 (MCP por sesión)

### M23.1–M23.5 — El servidor MCP del cliente se monta en la sesión (D188–D190)

Nace de integrar M21 con Zed: el editor reenvía sus servidores MCP en cada alta, y D187 los ignoraba
con aviso porque la conexión MCP se montaba una vez por proceso. Esta entrega los convierte en
estado de la sesión. El plan está en [`mcp-por-sesion.md`](mcp-por-sesion.md).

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

### M21.6 (parte) — Reabrir un hilo reenvía la conversación (D191)

Al usar ACP desde un editor apareció el síntoma de D186: al reabrir un hilo, el editor avisaba «este
agente no puede ver mensajes anteriores». La sesión continuaba donde estaba —`session/resume` ya
montaba el árbol—, pero el panel no tenía nada que pintar porque `loadSession` estaba fuera de v1.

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

### M21.5–M21.6 (cierre) — Texto agrupado, id de llamada y ventana de contexto (D192)

Tres cabos del plan, cerrados con la integración en uso.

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

`compositionResolver` resuelve un preset contra el `AuthorityCeiling` del padre y devuelve
`{ name, kinds, tools, approval, mount }`. Todo lo que puede fallar falla **al resolver**: preset
desconocido, `kind` que el padre no produce, tool ausente del registro del padre, tool marcada con
`authority: "service"` y preset duplicado. La política del hijo no se copia: se degrada en cada
llamada, y `mount` monta la fase 2 en orden de declaración y devuelve su retirada.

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

### M11.2 — El árbol hijo, en dos fases (D193)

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

**D193 · El subagente es un árbol derivado con composición elegida y autoridad heredada.** El hijo
se monta en un `Context.create()` propio, con `Session` efímero y las tools que el resolvedor
acepta. La composición decide capacidad; la herencia decide autoridad; las dos no se mezclan. La
contención es el mismo servicio del padre —un valor, no un cálculo—: sin sandbox el hijo no crea
frontera nueva.

**Validación.** 7 pruebas nuevas: corrida con un LLM simulado (salida y uso, y el transcript del
padre intacto), allowlist del preset, retirada del árbol, contención heredada, cancelación, ninguna
solicitud de aprobación en el bus del padre y profundidad 1. Suite en **1054** y `deno task verify`
en 0.

### M11.3 — Una tool por preset (D199)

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

**D199 · Una tool por preset; ni preset, ni modelo, ni `cwd` en el esquema.** El modelo elige la
tool, no un identificador de preset. `model` y `cwd` piden cambios de contrato que v1 no necesita
—`LlmRequest` no lleva modelo y `fs` no tiene `cwd`— y quedan como P27.

**Validación.** 4 pruebas nuevas: la tool delega y rinde motivo y uso, el esquema solo declara
`prompt`, un prompt vacío falla cerrado y un preset que monta la capacidad viola la profundidad 1.
Suite en **1058** y `deno task verify` en 0.

### M11.4 — La entrada `delegating` (D196)

`delegatingComposition` es `capabilities` con la capacidad `subagent` montada y una tool por preset:
`subagent_explore` (lectura) y `subagent_work` (escritura). Los tres hosts la registran junto a
`capabilities` y `creator`, así que un perfil la elige por nombre y ningún perfil existente cambia
de superficie. Los presets montan su propio `fs` con los puertos del despliegue y la misma raíz: la
capacidad corre en el árbol del hijo, de modo que su `authorize` lee el `approval` del hijo, delega
en `fsTools`/`fsWriteTools` y no hereda nada marcado `service`. Cada preset añade su sección de rol
y las instrucciones del proyecto si la composición las monta.

El tope vive en la entrada: `maxTurns: 20` y `maxConcurrent: 4` para los hijos, porque la
profundidad es fija en 1 y el cupo es la palanca de coste.

**D196 · Profundidad fija en 1; el cupo es la palanca de coste, y la capacidad vive en una entrada
nueva.** El tope vive en la entrada de composición, no en un ajuste de usuario. `delegating` es
opt-in: `capabilities` no gana la tool y ningún perfil existente cambia. La profundidad configurable
es P23.

**Validación.** 3 pruebas nuevas: la capacidad del preset autoriza con el `approval` del hijo y en
nombre de la sesión del padre (denegar y permitir), la entrada monta la capacidad y las dos tools, y
el cupo rechaza un segundo hijo vivo. Suite en **1061** y `deno task verify` en 0.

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

[`confianza.md`](confianza.md) declara que un subagente **no mueve la frontera**: corre en el mismo
proceso, con el mismo `fs` y el mismo runner, hereda la contención del padre y su aprobación
degradada, y las capacidades que autorizan en su propio servicio se montan en el árbol del hijo.
También declara el hueco: sus operaciones no entran en la auditoría durable del padre, y el
resultado de la tool es el único registro, con su uso. [`README.md`](../README.md) anuncia la
capacidad y la entrada `delegating`, y [`subagentes.md`](subagentes.md) queda marcado como
implementado.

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

---

## Etapa 11 — Cierre de las decisiones del nivel 3 (D201–D225)

[`nivel-3.md`](nivel-3.md) planteó 23 decisiones con identificador —más la N3-A16 que abrió la
revisión, 24 en total— y cuatro preguntas residuales, sin cerrar ninguna. Esta etapa las cierra una
a una, con el código como evidencia y no con el documento. El nivel 3 **sigue sin implementarse**:
lo que cambia es que su diseño deja de ser una propuesta.

El efecto de conjunto no es el que el documento anticipaba. Tres etapas se reducen a dos: la Etapa C
—rangos, registro y publicación— **sale del plan** porque sin registro los rangos no son
verificables (D205). Y el eje que ordena casi todo lo demás resulta no ser el loader sino la
**identidad**: el cierre de artefactos con hash es lo que hace verificable la composición, y es lo
que separa a Rorqual de DSH, que resuelve por rangos porque tiene npm detrás.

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
cerrado de `hosts/shared/assets.ts` se queda tal cual como cliente web inicial. Roster y A2UI no se
comprometen: se aplazan sin fecha y pueden convivir o compartir plugins cuando lleguen. Reabrir el
roster sin caso de uso reintroduce el problema que D180 resolvió —dos mecanismos de extensión para
el mismo hueco—, y el de la página ejecuta código con el origen y la cookie de la sesión.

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

M21.4 se validó contra un editor real: `tool_call`/`tool_call_update`, `kind`/`title` por tool y el
`diff` reconstruido desde el `before`/`after` de `fs`. Con eso **M21 queda cerrada** (M21.1–M21.6,
D184–D192); `available_commands_update` sigue descartado por D186.

- **D226 · La migración ocurre al abrir, en memoria, y el archivo no se reescribe (Q2).** Cada
  sesión conserva la versión con la que nació y sus registros nuevos siguen siendo válidos para esa
  versión; leer una sesión vieja no la reescribe y una bifurcación nace en la versión actual. El
  árbol entró en su propia versión (v2) y no en la de v1: añadir ids y cambiar la cabecera son dos
  cambios de formato distintos.
- **D227 · El golden del replay es el `.jsonl` completo normalizado (Q8).** El fixture es guion del
  modelo y golden a la vez; antes de comparar se sustituyen ids de sesión, fechas e ids de tool call
  por marcas estables. Comparar solo los mensajes derivados dejaría invisibles el orden de los
  registros y la auditoría, que es justo lo que M7 protege.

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

M24 queda **cerrada** con las cuatro entregas hechas (M24.1–M24.4), 48 pruebas nuevas y
`deno task
verify` en 0 en Deno, Node y Bun. El formato de sesión no cambió (sigue v6), no hay
dependencias nuevas y el núcleo sigue sin hosts.

- **D228 · Skills es una capacidad del núcleo conforme a Agent Skills.** Componente con puerto
  opcional, como `instructions`; el formato es el del estándar y no se extiende. No es un artefacto
  de perfil: una skill es dato, no código, y se lee sin aprobación por hash.
- **D229 · Raíces y precedencia.** `.rorqual/skills` y `.agents/skills` desde el workspace hasta la
  raíz del proyecto (`.git`, archivo o directorio), y sólo el workspace sin marcador; después
  `<home>/skills` y `<usuario>/.agents/skills`. Proyecto gana a usuario, cercano a ancestro, y gana
  el primero con diagnóstico.
- **D230 · Activación y permisos.** Catálogo en la sección `skills` (orden 200) y tool `load_skill`
  `seam`, sin aprobación. El id es el nombre del directorio. `allowed-tools` se conserva y **se
  ignora como autoridad**: ninguna skill amplía la política de la sesión.
- **D231 · Compactación.** El catálogo sobrevive por ser una sección `system`; el cuerpo es un tool
  result y la plantilla de resumen gana `## Loaded Skills` con la instrucción de recargar. No se
  protege el cuerpo ni se deduplica la activación; P33 queda por si la evidencia muestra
  degradación.
- **D232 · Superficies.** `/skills`, `/skills reload` y `/skill <nombre> [instrucciones]` en la CLI;
  web y ACP fuera de alcance porque el modelo ya carga con la tool y el transporte no gana nada.

**Q18 — sí.** `metadata` anidado entra: el ejemplo del estándar lo usa y cuesta unas 40 líneas.
**Q19 — no.** El catálogo no lleva `<location>`: el directorio base viaja en el resultado del tool.
**Q20 — no en v1.** Los archivos planos no son el formato del estándar y amplían el escaneo. **Q21 —
con espacio.** `/skill <nombre>` es lo que el resolvedor ya entiende sin tocarlo.

**Deuda que abre la fase.** P31 (recarga en caliente), P32 (confianza de proyecto y activación
aprobada), P33 (protección del cuerpo en la compactación) y P34 (providers remotos, empaquetados y
scripts). Ninguna bloquea el uso actual y todas están anotadas con su palanca concreta.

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
[`lanzador.md`](lanzador.md) con la línea de `--show` y la fuente asíncrona,
[`mejoras-pendientes.md`](archive/mejoras-pendientes.md) con P9.3 cerrada y **P35–P40** abiertas,
[`nivel-3.md`](nivel-3.md) y [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md)
sin la deuda genérica, y el plan movido a [`archive/fase-16-plan.md`](archive/fase-16-plan.md) con
su banner.

## Cierre de la Fase 16: D233–D238

La fase queda **cerrada** con E16.1–E16.3 implementadas y verificadas, y E16.4 entregada como código
básico sin verificar. El formato de sesión no cambió (v6) y el núcleo sigue sin hosts.

- **D233 · El sandbox es un backend plugin detrás de `containment.confine`, no un puerto de host.**
  El núcleo conserva el contrato, el punto de enforcement y el fallo cerrado; el backend vive en
  `@rorqual/sandbox`, sin APIs de host, y el host lo monta. El `CommandRunner` sigue siendo el
  puerto de ejecución: el backend transforma el spec y no lo ejecuta. Un backend que no pueda
  envolver no cuenta como backend, y `PlatformCapabilities.sandbox` no cambia.
- **D234 · bwrap en Linux; binarios del sistema, sin instalación ni bundle.** El probe es funcional,
  corre una vez al arrancar y cachea el veredicto en la fuente de `RootOptions`; sin binario o sin
  namespaces de usuario, los modos fallan cerrado. `RORQUAL_BWRAP` apunta a un binario fuera del
  `PATH` y `--disable-userns` se activa solo si su propio probe pasa. Empaquetar el binario y el
  fallback Landlock quedan en **P38**.
- **D235 · La red queda fuera.** El sandbox no bloquea ni permite por host y el perfil no lleva
  `--unshare-net`: el proceso conserva la red del host. La allowlist de `web` sigue siendo el canal
  allowlisted del modelo, no una contención de procesos. **P35**.
- **D236 · El reporte cubre efectos de archivo del harness y de los procesos hijos; no promete
  in-process ni red.** `full` significa que lo que el modo promete sobre archivos se aplica a `fs` y
  a cada proceso lanzado; `partial` queda para un backend que no cubra esa promesa; `none` sigue
  siendo el único grado de `full`, y el núcleo lo impone sin consultar al plugin. La documentación
  dice que artefactos in-process (D216) y red (**P35**) quedan fuera.
- **D237 · Sin escalado por aprobación.** Una denegación del sandbox es terminal: no hay reintento
  más ancho autorizado por `approval`. Cambiar de modo exige una sesión nueva o el modo del store.
- **D238 · Sin helpers nativos.** No hay launcher Landlock ni ACL de Windows: ambos exigen un
  binario por plataforma y un release que JSR no publica. Seatbelt usa el `sandbox-exec` del sistema
  y su verificación es **P40**; el contrato no cambia si llegan los helpers.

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

**El backlog dejó de ser un documento vivo.** `mejoras-pendientes.md` mezclaba tres cosas con ciclos
distintos: la comparación con otros harnesses, que es evidencia histórica; el estado de M1–M24, que
ya está en D120–D238; y la deuda P1–P40, que se reparte por frentes. El documento se movió a
[`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md) con un banner y una sección §0 de
correcciones. No se actualiza más. El estado vigente es este log; el trabajo abierto vive en notas
separadas para no mezclar frentes.

**Tres frentes separados.**

- [`ptc.md`](ptc.md) — nota de diseño del modo código/PTC. No hay decisión ni entrega; cinco
  preguntas abiertas (**Q22–Q26**): intérprete y lenguaje, binding de tools, unidad de aprobación,
  auditoría y replay, y contención. La nota no compite con los otros dos: se discute ya, se
  implementa después.
- [`sdk.md`](sdk.md) — nota del SDK de integración, atada a [`distribucion.md`](distribucion.md) y
  **P10.6**. No añade paquete hasta que la publicación se apruebe; cinco preguntas **SDK-1–SDK-5**.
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
| P10.6   | [`distribucion.md`](distribucion.md) y [`sdk.md`](sdk.md)                                                                                          |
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

**D239 · El backlog se archiva y se reparte por frentes.** La comparación con otros harnesses queda
como evidencia histórica en `archive/`; el estado de cada mejora vive en este log; la deuda se
define en el plan o la nota que la abre y se registra con su `P`. Ninguna mejora nueva entra sin
ficha o nota de diseño, y ninguna deuda se sigue solo en un documento de trabajo que también acumula
historia. Las preguntas `Q` siguen la serie: Q1–Q21 están respondidas en el backlog archivado y en
este log; Q22–Q26 son las de PTC. Las preguntas del SDK usan `SDK-1`–`SDK-5` para no confundirse con
la serie `Q`; las de terminal, `T1`–`T5`.

## Etapa 27 — Fase 17. `fs` atómico, plugin-first y `apply_patch` (D240–D261)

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

**Decisiones.**

- **D240 · Tres módulos y la presentación donde estaba.** `fs.ts` conserva capacidad y servicio,
  `fs-observation.ts` la política, `fs-tools.ts` las tools y `fs-local.ts` el backend;
  `tool-view.ts` sigue sin conocer `fs`.
- **D241 · La publicación atómica es del backend.** El puerto local usa temporal en el mismo
  directorio, `syncData`, `link` para crear sin pisar y `rename` para reemplazar; el modo POSIX se
  conserva; no se promete `fsync` del directorio; sin `link` la creación cae a comprobar ausencia y
  renombrar, con la ventana documentada.
- **D242 · Guarda por descriptor.** `readFile(path, maxBytes)` lee sobre el descriptor abierto y la
  versión sale de esos bytes; el lock por `targetKey` sigue siendo la sección crítica.
- **D243 · La observación es un plugin con tres hooks.** `fs/observed` es `serial`; las intenciones
  son `waterfall`; sin decisión válida la mutación falla cerrada y un árbol sin política arranca.
- **D244 · No hay segunda política.** `approval` sigue siendo el único seam; la capacidad conserva
  `kind`, resumen y detalles.
- **D245 · La contención de `fs` es del backend.** `read-only` es invariante; el backend confinado
  se diseña en D258 y se implementa en P43; `shell` no cambia.
- **D246 · Superficie nueva.** `make_dir`, `remove_path` (archivo o directorio vacío), `move_path`
  (sin sobrescribir), `create_symlink` (extremos dentro de roots) y bytes; cada operación es una
  feature y una familia de tools, y un feature ausente no registra la tool.
- **D247 · Dos clases de aprobación.** `fs.write` para crear, reemplazar, editar, `mkdir`, symlink y
  bytes; `fs.delete` para `remove_path` y el origen de `move_path`; un `kind` sin regla pregunta.
- **D248 · §15 de la fase 10 sigue salvo el patch.** Entran `apply_patch` y su gramática; siguen
  fuera la fusión de ediciones (P42) y un endpoint HTTP de diff.
- **D249 · `shell` y `web` se revisan, no se tocan.** La allowlist y el modo quedan en P46; el
  dictamen no cambia código.
- **D250 · Compatibilidad.** Se conservan nombres, esquemas y semántica de las tools existentes; el
  `.jsonl` no cambia de versión y solo gana el campo aditivo `toolResult` (D257).
- **D251 · `fsBackend` inyectable.** La composición usa el backend inyectado o el local sobre
  `fileSystem`; `fileSystem` deja de ser obligatorio y `pathPort` solo se exige con `shell`; el
  contrato de plataforma no cambia.
- **D252 · Features en el backend.** `FsFeatures` declara `write`/`bytes`/`dirs`/`move`/`links`, la
  construcción valida la coherencia feature↔método y la composición monta solo las familias
  declaradas.
- **D253 · Base64 host-free.** El codificador vive en el núcleo (`base64.ts`), no en `btoa`/`atob`.
- **D254 · Portabilidad comprobada con un backend remoto falso.** Un `FsBackend` en memoria sin
  `realPath`, directorios, symlinks ni `rename` monta solo lectura, escritura, bytes y patch, y la
  guarda por versión opaca funciona.
- **D255 · El patch de Codex con la guarda de Rorqual.** Parser tolerante (espacios y heredoc),
  rechazo de `Environment ID`, matching con unicidad obligatoria, `Add` sin pisar ni crear padres,
  `Delete` solo archivos, `Move to:` sin sobrescribir, pre-validación completa, aplicación
  secuencial y `partial` sin rollback; límites de archivos y bytes.
- **D256 · Una sola aprobación `fs.patch`.** El input es `{ files }` y los detalles llevan el diff
  acotado por archivo; la clase es propia para que nadie apruebe parches por accidente.
- **D257 · El resultado del modelo se separa del diff.** `ToolDefinition.modelResult` proyecta lo
  que ve el modelo; el mensaje `tool` guarda el resultado completo en `toolResult`, que es metadato
  de UI y no viaja al proveedor; ACP, CLI y cliente web lo leen con caída al contenido.
- **D258 · La contención de `fs` es un backend confinado (P43).** Modo por llamada, `read-only`
  terminal sin escalado por aprobación, lecturas acotadas a roots, sin temporales fuera del
  workspace y la marca `[sandbox: …]`; el diseño queda cerrado, la implementación en P43.
- **D259 · P41 se retira.** El formateador es una autoextensión sobre los hooks de escritura; no es
  deuda del núcleo.
- **D260 · La base de la edición es la lectura que aprueba.** `edit_file` y los `Update` del patch
  usan la lectura de la misma llamada; la observación solo habilita y `rebased` informa el cambio
  externo. La fusión sigue en P42.
- **D261 · P46 rediseñada.** `shell` pierde la allowlist del provider y la puerta pasa a
  contención + aprobación; `web` conserva hosts hasta P35; la allowlist que quiera un usuario es una
  política de `approval` de una autoextensión.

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

**La entrega (b) de M17 dejó de mezclar dos cosas.** **S1** (cola de entrada) y **S2** (`/status`,
`/approvals`, `/export`) son un plan de extensión pequeño y no crítico; no abren fase ni `M`. **S3**
(edición, historial y multilínea) y **S4** (markdown) no son REPL: exigen modo crudo, control de
cursor y redibujo, y pasan a una propuesta de modo TUI no comprometida.

**Documentos.** [`archive/m17b-plan.md`](archive/m17b-plan.md) sustituye a `superficie-terminal.md`,
que se retira; conserva **T1** y **T5** y queda archivado al implementarse (D263).
[`mejoras/modo-tui.md`](mejoras/modo-tui.md) recoge S3/S4 y **T2–T4**. **P16** queda reducida a los
bins publicados, que es publicación.

- **D262 · M17b se reclasifica.** S1/S2 son un plan de extensión de M17, no una fase; S3/S4 son una
  propuesta de TUI. El REPL conserva el contrato línea entra, línea sale; la TUI sería un modo
  propio, no un flag. P16 deja de ser la bolsa de la TUI.

**Validación.** Solo documentación: no cambia código, contratos, formato de sesión ni tests. No se
ejecuta `deno task verify`; se comprueba que no quedan enlaces a `superficie-terminal.md` y que
`git diff --check` está limpio.

## Etapa 29 — M17b: cola de entrada y comandos de consulta (D263)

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

- **D263 · Cola en la CLI y dos consultas.** Sin `steer` ni inbox durable: exigen cambiar el formato
  de sesión y el contrato de runs, y la cola es corrección del REPL, no del run. `/export` se
  descarta: a `stdout` no aporta sobre `/history` y escribir un archivo es un feature que hoy nadie
  necesita.

**Validación.** `deno task check`, `deno task test` (**1325**; cinco pruebas nuevas: tres de cola en
[`input-queue.test.ts`](../rorqual/tests/input-queue.test.ts) y dos de comandos en
[`cli-commands.test.ts`](../rorqual/tests/cli-commands.test.ts)) y `deno fmt`/`deno lint` limpios.
No cambia el loop del agente, el formato de sesión ni el cliente web; la paridad de la salida no
interactiva con una línea sigue en verde.

## Etapa 30 — D264. Los ejemplos no son capacidades

**El modo de mensajería sale del camino del producto.** `examples/modes/telegram.ts` nació como la
prueba de B.4: un modo de terceros escrito por el usuario, no una capacidad de Rorqual. El cierre lo
dejó además como fixture de `launcher/tests` y en `deno task check`, así que la suite dependía de un
ejemplo y la guía lo presentaba junto a los modos del producto.

**Qué cambia.** El test de mensajería usa un modo falso en
[`launcher/tests/support/messaging-mode.ts`](../launcher/tests/support/messaging-mode.ts); Telegram
deja de estar en `deno task check` y queda en `deno task check:examples`; la documentación del
ejemplo vive en [`examples/README.md`](../examples/README.md) como «ejemplo de extensión de
usuario»; la guía de uso ya no lo presenta como una capacidad.

- **D264 · Los ejemplos no son capacidades.** Un ejemplo de `examples/` no entra en `verify`, no se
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

**El proveedor único sale del núcleo.** [`proveedores.md`](proveedores.md) deja de ser una nota
abierta: el diseño se acepta y con él se cierran las siete preguntas que bloqueaban el arranque. No
hay código todavía; la implementación es M0a–M0c y M1a–M4 de §10 y entra por M0a.

**Las diez de diseño (D265–D274).** El kernel aporta registros, transporte, catálogo, caché y
resolución, y no nombra ningún proveedor (**D265**). `llm-openai` y `llm-openrouter` son paquetes de
primera parte, cada uno con dialecto, ruta, catálogo y `connect` (**D266**); `openai-chat`,
`openai-responses` y un `openrouter-chat` propio porque el sobre difiere del compatible (**D267**).
La ref es `{ provider, model }` con el string exacto, sin eje de variantes (**D268**). En OpenRouter
las variantes de catálogo son entradas propias —también las deprecadas—, las de ruteo se validan y
se dejan en el string, y los presets son opacos y pueden traer tools que se unen a los del request
(**D269**). El catálogo es snapshot pineado más `connect` explícito, con models.dev como fallback
campo a campo (**D270**). El dialecto se elige por modelo, sin fallback silencioso (**D271**). El
transcript guarda ref, dialecto, proveedor servido, tier, hash de catálogo y replay (**D272**). Los
presets se aceptan como configuración de ruteo, no de prompt ni de tools (**D273**). El nivel 3 usa
el mismo transporte de origen fijo y los duplicados fallan (**D274**).

**Las siete de colocación y credenciales (D275–D281).** Son las que estaban abiertas y las que fijan
la forma del código:

- **D275 · El contrato lleva la elección.** `LlmRequest` gana `model?: ModelRef` y la raíz monta
  `models`, no `llm`: `RootOptions.models` reemplaza `RootOptions.llm`. La sesión monta un `llm`
  atado a su ref que rellena `model` cuando el consumidor no lo pone y proyecta `LlmModelInfo`, así
  que el agente, la compactación, el subagente y el medidor no cambian de firma. Es la forma de DSH
  —servicio neutral en el proceso, selección como dato— con la diferencia de que Rorqual ata la ref
  por sesión para no tocar a los consumidores. `--provider`, `--model` y `--dialect` son flags raíz
  y viajan en `Selection.root.llm`.
- **D276 · Perfil v3 y sesión v7, sin migración.** El perfil gana `llm: { provider, model }` de
  primer nivel y sube a v3; la cabecera de sesión sube a v7 con `model` y `catalog`. `.rorqual` se
  puede descartar, así que no hay lectores de v2 ni de v6 ni código de migración.
- **D277 · Una sola fuente de metadata.** `ModelInfo` (ref, ventana, salida máxima, endpoints,
  parámetros, procedencia) es la fuente; `llm.model` es su proyección —`name` y `contextWindow`— y
  `maxOutput` no se duplica en `LlmModelInfo`.
- **D278 · La credencial falla al usar.** `CredentialRef` es una lista de variables resueltas en
  orden; sin ninguna, la llamada falla con `missing_credential` nombrando todas. La ruta queda
  registrada y el catálogo navegable. Reabrir una sesión cuyo plugin no está montado lee el
  historial y falla al correr, no al abrir.
- **D279 · `providers` es un comando, no un modo.** `rorqual providers list` y
  `rorqual providers connect <id>` antes del modo, con posicionales acotados a los comandos: la
  regla de `ask` —sin posicionales— queda acotada a los modos, y `ask` se ajusta a D275. La
  superficie no escribe: `models.connect(id)` baja, valida y persiste en `llm.cache`; si la red o el
  esquema fallan, conserva el snapshot y no hay escritura parcial.
- **D280 · El transporte no reintenta.** Timeout, abort, framing y una línea de auditoría por
  petición —ruta, origen, modelo, estado— sin cuerpo y sin aprobación por llamada, porque la ruta la
  elige el operador. El reintento queda como capacidad aparte (P56). Es lo que hace DSH: su servicio
  nunca re-ejecuta.
- **D281 · Credenciales guardadas.** `CredentialRef` es `{ store?, file?, env? }` y se resuelve en
  ese orden; un valor vacío cuenta como ausente. El almacén vive en `<home>/credentials.json`, con
  `0600` y escritura atómica, y nunca en el workspace. `rorqual providers login <ruta>` pide el
  secreto sin eco y `providers logout` lo borra; `providers list` y `--show` dicen si está
  configurada, de dónde viene y si es escribible, nunca el valor. El almacén no es un servicio del
  árbol: lo recibe `models` desde el host y lo usa el transporte, así que ningún artefacto puede
  inyectarlo. Keychain del SO y OAuth quedan para P57. Es la forma de DSH —refs por nombre, el valor
  guardado gana sobre el entorno, `describe` sin valores— sin heredar su almacén de configuración.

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
gana el shell de transcript, los controles de verificación y la trayectoria; `themes.css` es una
copia del contrato v2 generado en `research/a2ui/temas/`, porque el cliente se sirve sin bundler y
`research/` no se publica. La copia no se confía a la memoria: `deno task check:themes` compara byte
a byte con el generado y comprueba los cinco temas por modo.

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
contrato v2 generado en `research/a2ui/temas/`; `check:themes` ahora compara las copias de los dos
clientes y el catálogo, y comprueba que el shell cargue el contrato y el boot. La pestaña Tema
muestra las cinco paletas con su procedencia y el modo claro/oscuro como decisiones independientes,
como el contrato: `data-tema` elige la paleta y `data-theme` el modo. `theme.js` es un script
clásico del `<head>` —la CSP no permite scripts en línea— que aplica el par guardado antes del
primer pintado; las claves son `rorqual-tema` (la del kit) y `rorqual-tema-modo`. `styles.css`
adopta los tokens del kit —tipografía, espaciado, radios, sombras— y los roles de color, con alias
locales para no reescribir las reglas; los colores literales del shell pasan a los roles
(`danger-weak`, `warning-weak`, `accent-weak`, `shadow-1/2`). El alta, el detalle y Ajustes usan el
mismo diálogo nativo y el mismo kit.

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

## Etapa 43 — `llm-google`: Interactions stateless (D302)

**Una decisión de API tomada sin registro se corrige con código, no con un parche.** Google
considera `generateContent` legacy y recomienda Interactions para proyectos nuevos; el paquete
hablaba la API vieja. [`proveedor-google-interactions.md`](proveedor-google-interactions.md) fija el
reemplazo y esta etapa lo implementa: `plugins/llm-google` aporta `google-interactions` sobre
`POST /v1/interactions` de la versión estable `v1` —la referencia de `v1` declara los mismos campos
que `v1beta` y es la que Google ya considera GA— y retira el dialecto anterior. No toca el kernel,
el transporte, las credenciales, el `.jsonl` ni las sesiones.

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
es no destructiva y el default no vive en el archivo del home. El lanzador lo anuncia al arrancar leyendo lo montado —no la selección,
porque el default no está en la línea de comandos—, la vista de la sesión publica
`approvalMode: "ask" | "auto"` y la cabecera de ambos clientes agrega «sin aprobaciones». El store
lleva el modo como dato de lanzamiento, así que una sesión **cerrada** también lo informa —la
montada informa su estado vivo— y el rótulo no desaparece al recargar.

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
