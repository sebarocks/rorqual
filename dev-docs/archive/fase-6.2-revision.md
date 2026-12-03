# Revisión de la Fase 6.2 — `approval`

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión de la entrega 6.2 tal como quedó en `fdf4f7b` (implementación `7134307` + corrección
`A1`–`A4`), **cerrada**: seis hallazgos, ninguno un escape de la garantía de cierre —una tool que
declara autorización no se ejecuta sin un `allowed` explícito, y las vías que podrían abrirla fallan
cerradas—. F1–F6 se corrigieron en el commit de corrección, cada uno con su prueba. Lo que fallaba
estaba en los **bordes**: un `details` que no serializa rompía el stream de la sesión y su detalle
(F1), el plazo no tenía cota superior y desbordaba el temporizador (F2), un veredicto de política
inválido se degradaba a `ask` y colgaba el run hasta el plazo (F3), el camino del cliente que llega
tarde no tenía prueba (F4), `details` no lo mostraba ningún transporte contra lo que decía el
contrato (F5) y un resto de menores de contrato, diagnóstico y cobertura (F6).

La revisión tuvo dos pasadas: la primera sobre la implementación y la corrección `A1`–`A4`; la
segunda, una **auditoría adversarial** con sondas contra el harness y los transportes reales —no
contra el puerto en memoria— que es de donde salen F1, F2 y F3. La verificación de las garantías
positivas (aislamiento de ámbitos entre sesiones, no materialización en `GET /sessions/:id`, orden
de los frames con resolución síncrona, un solo uso por solicitud) también es de esta pasada y está
en “Verificación reproducible”.

## Metadatos

| Campo                    | Valor                                                                            |
| ------------------------ | -------------------------------------------------------------------------------- |
| Commits revisados        | `7134307` — “Fase 6.2. Implementada” y `fdf4f7b` — “Fase 6.2. Corrección: A1–A4” |
| Rango                    | `a445533..fdf4f7b` (cierre de la 6.1 → entrega revisada)                         |
| Revisión                 | 2026-10-16 (implementación + auditoría adversarial)                              |
| Estado                   | **Cerrada.** F1–F6 aplicados (R1–R7); ninguno pendiente                          |
| Decisiones               | R1–R7 aplicadas; R6 por la vía de mostrar el detalle                             |
| Validación de la entrega | `deno test` 255/255 en `fdf4f7b` · `smoke:http` 17 · `smoke:web` 27              |
| Validación posterior     | `deno test` 266/266 · `lint` 79 · `check` · `fmt --check` 92 · `smoke:web` 31    |
| Sondas                   | `rorqual/tests/zz-*.test.ts` (temporales, eliminadas al cerrar la revisión)      |

## Veredicto

El núcleo de la entrega está bien construido y es el mejor argumento a su favor: el seam
(`providers.ts:128-156`) exige un `allowed` **explícito** y lee ese requisito de la petición
original y no del sobre, así que un observador que devuelve otra cosa —`null`, un objeto sin
`outcome`— no autoriza; el clasificador de la tool corre antes del waterfall y su excepción se
traduce a `permission_denied` con el motivo conservado (`A3`); el registro del árbol raíz sin bus
deniega en vez de dejar pasar; y el servicio resuelve una sola vez (`settle` borra del mapa antes de
publicar), no publica una solicitud ya cancelada y cierra las pendientes al descargar la capacidad,
apagando sus plazos. Las 23 pruebas de `approval.test.ts` cubren lo que el plan enumeraba y las tres
garantías que más fácil se rompen —aislamiento de ámbitos entre dos sesiones (`372`), un solo uso
(`328`) y la declaración que sobrevive a la copia del registro (`414`)— están probadas.

Lo que falla es el **borde del dato que viaja y del valor que se configura**:

- un `details` que no serializa —circular, `BigInt`— no se queda en el evento: mata el frame que lo
  lleva, **envenena el backlog** y convierte `GET /sessions/:id` en un `500`, así que el cliente ni
  ve la tarjeta ni puede cargar la sesión (F1);
- `timeoutMs` acepta cualquier entero positivo y por encima de `2^31-1` el temporizador vence de
  inmediato: un plazo de 30 días se convierte en una denegación instantánea con un motivo falso
  (F2);
- una política que devuelve un veredicto que no es `allow`/`deny`/`ask` se trata como `ask`, así que
  un error de la política se convierte en cinco minutos de espera y en un motivo engañoso, mientras
  que una política que **lanza** se deniega en el acto (F3).

Nada de esto es una concesión de autorización indebida: los tres fallan cerrados. Son un fallo
disponibilidad con diagnóstico opaco (F1), un borde de configuración silenciosamente invertido (F2)
y una incoherencia con los dos vecinos que ya se corrigieron en la misma entrega (A3 y la política
que lanza) (F3). La política de reversibilidad y la auditoría por servicio llegan en la 6.5 y no se
evalúan aquí.

**Garantías verificadas en esta pasada.** El aislamiento por sesión de `D86` es real en los dos
sentidos: un observador del árbol raíz no ve ningún despacho de sesión (`ctx.events.on` del bus raíz
usa su propio registro, `events.ts:292-304`) y una solicitud de una sesión no la resuelve el
servicio de otra (`http.test.ts:363`). La no materialización de `A2` se cumple: con una sesión
restaurada y nunca abierta, `GET /sessions/:id` responde `200`, `approvals: []` y `mounted()` sigue
`undefined`. El arreglo de orden de `A1` es correcto en el único punto donde importaba: `publish`
llena a los suscriptores antes de invocar a los observadores (`events.ts:90-102`), así que un
auto-aprobador síncrono encola `approval.requested` antes que `approval.resolved`, y la prueba de
regresión lo fija sobre un stream real, no sobre una lista de llamadas.

**Consecuencia de `D86` a documentar (no es defecto).** El registro de hooks del árbol raíz está
aislado a propósito, así que un operador que monte un observador de política en la composición raíz
“para todo el harness” no verá ningún despacho de sesión: la única autoridad es la composición de la
sesión. Está escrito en el contrato (`contracts.ts:380-388`) y probado (`approval.test.ts:372`),
pero no está dicho en el registro de la fase con esas palabras; conviene que la 6.3 lo repita,
porque es el error natural de quien monte `shell`.

## Hallazgos y resolución

| #  | Hallazgo                                                                              | Estado   | Dónde quedó                                                              |
| -- | ------------------------------------------------------------------------------------- | -------- | ------------------------------------------------------------------------ |
| F1 | Un `details` que no serializa envenena el stream de la sesión y rompe el detalle      | Aplicado | `approval.ts` + `sse.ts`/`http.ts` + 3 pruebas                           |
| F2 | `timeoutMs` sin cota superior: `setTimeout` desborda y el plazo vence de inmediato    | Aplicado | `approval.ts` + prueba de opciones                                       |
| F3 | Un veredicto de política inválido se degrada a `ask` en vez de denegar                | Aplicado | `approval.ts` + prueba                                                   |
| F4 | El camino “cliente que llega tarde” del cliente web (`A2`) no tiene prueba            | Aplicado | `examples/web-smoke.ts` (3 comprobaciones)                               |
| F5 | `details` viaja pero ningún transporte lo muestra, contra lo que dice el contrato     | Aplicado | `web/lib/approval.js` + `app.js` + `styles.css` + `cli.ts` + 3 pruebas   |
| F6 | Menores: error sin código, doc de `cancelled`, forma de la declaración, README, tests | Aplicado | `approval.ts` / `contracts.ts` / `README.md` / 4 pruebas (f documentada) |

### F1 · Un `details` que no serializa envenena el stream de la sesión y rompe el detalle

`ApprovalRequest.details` es `unknown` y se publica tal cual en el evento (`approval.ts:200`,
`157`). El transporte SSE serializa cada evento con `JSON.stringify` dentro del bucle de escritura
(`sse.ts:199`); cuando eso lanza, el `catch` escribe un frame `error` **con el mensaje crudo de la
excepción** y cierra el stream (`sse.ts:212-221`). Con una tool cuyo `approval` declara `details`
circular, la sonda contra el http real da esto:

```
stream vivo  → ready, run.started, run.message ×2, después
               event: error
               data: {"message":"Converting circular structure to JSON\n    --> starting at object
                      with constructor 'Object'\n    --- property 'self' closes the circle"}
stream cerrado tras el frame de error: true
reconexión since=0 → solicitud: false | error: true
GET /sessions/s1   → 500 {"error":{"code":"internal","message":"Internal error"}}
pendientes: 1 | ejecuciones: 0
```

Cuatro consecuencias, y las cuatro importan:

1. **La solicitud no llega nunca al cliente.** El frame que la anunciaba era el que no se pudo
   serializar, así que la tarjeta no aparece y nadie contesta: la sonda termina con la solicitud
   pendiente y la tool sin ejecutar.
2. **El evento envenenado queda en el backlog**, que es durable (`events.ts:81-82`). Toda reconexión
   que incluya esa secuencia vuelve a fallar, y el cliente del navegador reconecta en bucle con
   backoff (`web/lib/sse.js:179-186`): el stream de esa sesión queda inservible de forma permanente,
   no hasta el próximo evento.
3. **`GET /sessions/:id` responde `500`**, porque serializa `approvals` con el mismo
   `JSON.stringify` (`http.ts:178`, `548-553`) y el fallo cae en `#failure`. Es exactamente la ruta
   que `A2` cableó para que un cliente que llega tarde viera lo pendiente: con `details` roto, el
   cliente web falla en `selectSession` (`app.js:202-220`) y no monta ni el stream ni el panel. El
   humano se queda sin la única vía de decidir.
4. **El mensaje de la excepción viaja al cliente** con la forma interna del objeto. Es el mismo
   criterio que `D70` fijó para los cuerpos del proveedor (`providers.ts:21-28`): un detalle interno
   no debe salir por SSE.

No es un fallo abierto —la tool no se ejecuta y el desenlace es `denied` por plazo— pero es el peor
diagnóstico posible: la causa está en un campo cosmético y el síntoma aparece en el transporte y en
el detalle, a dos capas de distancia. `BigInt` produce la misma cadena
(`Do not know how to serialize a
BigInt`); `Map`/`Set` no fallan, se convierten en `{}` en silencio,
que es la otra mitad del mismo problema (pérdida silenciosa de lo que el humano debería ver).

**Decisión (R1) · Aplicada.** El **origen** sanea el dato: al construir la solicitud, el servicio —o
el propio `observe`, que es quien la compone— comprueba que el objeto serializa y, si no, **retira
`details`** (o lo sustituye por una marca, `"[details omitted: not JSON-serializable]"`) antes de
publicar, conservando `kind` y `summary`, que es lo que la persona necesita para decidir. Falla el
campo, no la autorización: convertir un detalle mal formado en una denegación castigaría a la tool
por un problema de presentación. La alternativa estricta —denegar con `permission_denied` nombrando
el campo— es defendible si se prefiere que el defecto se vea en el desarrollo; lo que no es
aceptable es que un campo de presentación tumbe el stream y el detalle.

Quedó en `approval.ts` (el servicio comprueba `isJsonSerializable` y publica `UNSERIALIZABLE`, ambos
en `contracts.ts`), con la prueba «un details que no serializa se sustituye antes de publicar la
solicitud», que cubre los dos casos —circular y `BigInt`— y comprueba que el evento entero serializa
y que la tool ejecuta tras el `allowed`.

**Decisión (R2) · Aplicada, defensa en profundidad.** Un evento que no serializa no puede envenenar
el transporte: en `sse.ts`, el fallo de serialización de **un** frame no debe cerrar el stream ni
copiar la excepción al cliente (se descarta el frame, como ya se hace con el desbordamiento de
bytes, `sse.ts:199-209`); y en `http.ts`, el detalle de la sesión no debe convertir en `500` un
campo que una capacidad publicó —se omite el campo ofensor y se responde igual. Sin R2, cualquier
capacidad futura que publique un `unknown` (la 6.5 los va a publicar) hereda el problema.

Quedó en `sse.ts` —el bucle de escritura descarta el frame que no serializa y sigue, sin cerrar ni
copiar la excepción— y en `http.ts`, donde el detalle mapea las solicitudes con `wireApproval` antes
de serializarlas. La cobertura es una prueba de SSE que publica un evento circular, comprueba que el
frame siguiente llega y que no hay frame de error, y una prueba de HTTP con un `ApprovalService` de
otra composición que devuelve `details` circular: el detalle responde `200` con la marca. La
alternativa de «contar» el frame descartado no se implementó: `sseComponent` no tiene un canal de
diagnóstico y añadirlo por un caso que R1 ya hace inalcanzable habría sido superficie sin uso.

### F2 · `timeoutMs` sin cota superior: el temporizador desborda y el plazo vence de inmediato

La validación del componente acepta cualquier entero positivo (`approval.ts:83-85`). El plazo se
mide con `setTimeout` real (`approval.ts:143-148`), y por encima de `2^31-1` la plataforma no
programa el temporizador: lo recorta a 1 ms y avisa por stderr. Con `timeoutMs: 2 ** 31`:

```
(node:3) TimeoutOverflowWarning: 2147483648 does not fit into a 32-bit signed integer.
Timeout duration was set to 1.
[SONDA 5] timeoutMs = 2147483648 → desenlace a los 24 ms:
          {"outcome":"denied","reason":"no decision within 2147483648 ms"}
```

El desenlace es cerrado, así que no hay concesión indebida, pero la configuración se invierte en
silencio: quien declare un plazo de 30 días —la ventana de una aprobación humana desatendida—
obtiene una **denegación instantánea** de toda solicitud, con un motivo que afirma que se esperó el
plazo completo. Es la misma clase de borde que `F5` de la 6.1 (un root que es un archivo se
aceptaba): el contrato admite un valor que la implementación no puede honrar.

**Decisión (R3) · Aplicada.** Validar la cota superior al construir (`timeoutMs <= 2 ** 31 - 1`,
`RangeError` con el límite en el mensaje) y decirlo en el comentario de `timeoutMs` y en `D90`. Si
alguna vez hace falta una ventana mayor, el camino es un temporizador encadenado, no subir el
número.

Quedó en `approval.ts` como `MAX_TIMEOUT_MS` (exportado) y en la prueba de validación de opciones,
que acepta el máximo exacto y rechaza `MAX_TIMEOUT_MS + 1` con `RangeError`.

### F3 · Un veredicto de política inválido se degrada a `ask` en vez de denegar

El observador decide con tres comparaciones y deja caer todo lo demás en el caso de consulta
(`approval.ts:182-195`): `if (verdict === "allow") … if (verdict === "deny") …` y, si no, pide
autorización. Con una política que devuelve `"maybe"`:

```
[SONDA 2] eventos de approval: [ "approval.requested", "approval.resolved" ]
[SONDA 2] resultado de tool: "…was not authorized: denied: no decision within 40 ms"
[SONDA 2] ejecuciones: 0
```

El tipo `ApprovalPolicy` impide escribir eso en TypeScript, pero la política es código de la
aplicación que puede llegar desde JS o desde un `as`; y el resultado es que un error de programación
se convierte en una **espera del plazo completo** —cinco minutos por defecto, y con la regresión de
F2 puede ser instantánea o eterna según el número— con un motivo que culpa al silencio del cliente
en vez de a la política. La entrega ya fijó el criterio opuesto para sus dos vecinos: una política
que lanza se deniega en el acto con su mensaje (`approval.test.ts:467`) y un clasificador de tool
que lanza también (`A3`, `providers.ts:219-231`).

**Decisión (R4) · Aplicada.** Solo el literal `"ask"` consulte; cualquier otro valor que no sea
`"allow"` ni `"deny"` deniega de inmediato con el veredicto en el motivo
(`policy returned an invalid verdict: "maybe"`). Es la dirección que ya tiene el resto del seam, no
introduce un caso nuevo y convierte un cuelgue de cinco minutos en un diagnóstico de una línea.

Quedó en `approval.ts` con `describeVerdict` (no depende del `toString` del valor) y la prueba «un
veredicto de política inválido deniega en el acto», que fija un plazo de un minuto y exige que el
run termine muy por debajo de él, con el veredicto en el motivo y sin publicar ninguna solicitud.

### F4 · El camino “cliente que llega tarde” del cliente web (`A2`) no tiene prueba

`A2` corrigió un defecto real con dos mitades: el servidor expone `approvals` en `GET /sessions/:id`
(`http.ts:174-178`) y el cliente siembra el panel con ese campo (`app.js:208`, con la deduplicación
de `app.js:306-311` para el backlog reenviado). La mitad del servidor está probada
(`http.test.ts:321`); la del cliente **no**: `app.js` es código de DOM que el proyecto no prueba en
unidad a propósito, y `smoke:web` solo comprueba que la cadena `respondApproval` aparece en el
archivo (`web-smoke.ts:83`) y recorre el ciclo **con el stream abierto desde antes**, que es justo
el caso que `A2` no cubría. Es el defecto que se cierra sin dejar la prueba que lo fija: si mañana
alguien quita la siembra, la suite sigue verde.

**Decisión (R5) · Aplicada.** Añadir a `smoke:web` el tramo que falta: con una solicitud pendiente,
`getSession()` debe devolverla en `approvals`, y `respondApproval` debe resolverla **sin que el
stream la haya anunciado** (el stream se abre después de la decisión), comprobando además que el
detalle deja de exponerla. Es barato —el smoke ya monta la capacidad y el cliente— y cubre la mitad
del arreglo que hoy no tiene red.

Quedó en `examples/web-smoke.ts` con `waitForApproval` y tres comprobaciones nuevas: el detalle
expone la solicitud, el run resuelve y ejecuta la tool, y el detalle deja de exponerla. El smoke
pasa de 27 a 31 comprobaciones.

### F5 · `details` viaja pero ningún transporte lo muestra, contra lo que dice el contrato

El contrato presenta el campo como lo que el transporte muestra: “`details` el detalle opcional que
el transporte muestra” (`contracts.ts:31`) y “Detalle opcional para el cliente”
(`contracts.ts:597`). En los hechos, la CLI imprime `id (kind)` y `summary` (`cli.ts:221-224`) y la
tarjeta web renderiza `kind` y `summary` (`app.js:385-388`); no hay una sola lectura de `details` en
`web/` ni en `cli.ts` fuera de un tipo en un comentario, y ni las pruebas ni los smokes lo ven pasar
por un transporte —el único assert es sobre el payload del evento (`approval.test.ts:247`) y las
tools de los smokes declaran `approval` sin `details` (`http-smoke.ts:70`, `web-smoke.ts:116`). El
campo es hoy peso muerto, y precisamente el campo que causa F1 es el que nadie mira.

**Decisión (R6) · Aplicada por la primera vía.** Mostrarlo donde el contrato dice que se muestra,
con cota: la tarjeta web con un `<details>`/`<pre>` con el JSON serializado (acotado en tamaño, como
el resto del cliente) y la CLI con una línea indentada. Tiene dos efectos: la persona que decide ve
lo que la tool quiso mostrarle, y el camino de F1 pasa a recorrerse en los smokes. Si se prefiere no
mostrarlo, la corrección es la contraria y más simple: cambiar el comentario del contrato para que
no prometa algo que ningún transporte hace.

Quedó en `web/lib/approval.js` (`formatApprovalDetails`, lógica pura con tope y marca para lo no
representable), `web/app.js` (bloque `<pre class="approval-details">` en la tarjeta),
`web/styles.css`, la lista de assets del servidor de desarrollo y `cli.ts` (línea `details:`
indentada). Cubierto con tres pruebas unitarias del formateador, la aserción del detalle impreso en
la prueba de la CLI y las comprobaciones del smoke sobre `app.js` y `lib/approval.js`.

### F6 · Menores: consistencia de errores, documentación y cobertura

- **(a) El id duplicado lanza un `Error` crudo, no un `HarnessError`.** `approval.ts:136` corta la
  colisión de ids con `new Error`, y la sonda lo confirma:
  `tipo: Error | HarnessError: false |
  mensaje: Duplicate approval id: same`. Por el seam no se ve
  —el waterfall marca el fallo como `crashed` y `authorize` lo traduce a `permission_denied`—, pero
  un llamador directo del servicio (la tool `shell` de la 6.3 será el primero) recibe un error sin
  código, justo lo que `errors.ts` existe para evitar. **Corregido** con
  `HarnessError("conflict", …)` y la prueba «un id de solicitud duplicado no pisa la pendiente y
  trae código estable», que además comprueba que la primera sigue siendo resoluble.
- **(b) El comentario de `cancelled` contradice al desenlace por plazo.** `contracts.ts:584` define
  `cancelled` como “la ejecución que se aborta, no una negativa”, y `defaultOutcome: "cancelled"`
  produce exactamente eso por vencimiento (`reason: "no decision within N ms"`,
  `approval.test.ts:617`). El valor es legítimo por `D90`; lo que hay que precisar es la definición:
  `cancelled` es “no hubo concesión, y no por decisión explícita”, que cubre la cancelación del run
  y el plazo. **Corregido** en el comentario de `ApprovalOutcome` (`contracts.ts`).
- **(c) La forma de la declaración no se valida.** `observe` lee `approval.kind` y
  `approval.summary` sin comprobarlos (`approval.ts:182-188`): una tool escrita en JS —o un `as`—
  puede publicar una solicitud con `kind`/`summary` `undefined`, y la tarjeta del navegador pinta la
  cadena `"undefined"` (`app.js:386-387`) mientras la política recibe `kind: undefined` para
  decidir. Una guarda de tres líneas en `observe` (denegar con `permission_denied` si la declaración
  no trae `kind` y `summary` como cadenas no vacías) cierra el caso y es coherente con `A3`.
  **Corregido** con `isDeclaration` en `approval.ts` y la prueba «una declaración de autorización
  incompleta se deniega sin publicar la solicitud», que usa una política `allow` para que se vea que
  la guarda precede a la política.
- **(d) El README no lista `/approve`.** `examples/README.md:97` enumera los comandos de la CLI sin
  `/approve`, mientras `/help` sí lo lista (`cli.ts:74`); la nota de que ningún ejemplo monta
  todavía la capacidad está tres páginas más abajo (`README.md:222`) y conviene enlazarla desde ahí.
  **Corregido**: el comando entra en la lista y la nota se enlaza desde ella.
- **(e) Cobertura que falta.** No hay prueba de la rama del registro raíz sin bus
  (`providers.ts:146-151`, “no tools.pre_execute bus is configured”) ni de la validación de pareja
  `events`/`sessionId` del proveedor (`providers.ts:110-115`). Son ramas de fallo cerrado baratas de
  fijar y hoy solo las cubre la lectura. **Corregido** con «una tool con approval en un registro sin
  bus no se ejecuta» y «el proveedor exige bus y sesión juntos» (`tools-registry.test.ts`).
- **(f) El contexto de la política no lleva `details`.** Recibe `kind`, `sessionId`, `tool`, `input`
  y `summary` (`approval.ts:43-52`) pero no el detalle declarado. No es un defecto —el contexto es
  el contrato de la política y ampliarlo es un cambio de contrato—; **queda documentado** en el
  propio `ApprovalPolicyContext` para que la 6.3 no lo redescubra.

**Decisión (R7) · Aplicada.** (a), (b), (c) y (d) corregidos, (e) cerrado con las dos pruebas y (f)
documentado como decisión sin cambio de código.

## Decisiones (R1–R7)

| #  | Decisión                                                                                               | Estado   | Dónde quedó                                                          |
| -- | ------------------------------------------------------------------------------------------------------ | -------- | -------------------------------------------------------------------- |
| R1 | El origen sustituye un `details` que no serializa; `kind`/`summary` se conservan                       | Aplicada | `contracts.ts` / `approval.ts` + prueba                              |
| R2 | Un frame que no serializa no cierra el stream ni filtra la excepción; el detalle no responde `500`     | Aplicada | `sse.ts` / `http.ts` + 2 pruebas                                     |
| R3 | Cota superior de `timeoutMs` (`2^31-1`) validada al construir, con el límite en el mensaje             | Aplicada | `approval.ts` + prueba de opciones                                   |
| R4 | Solo `"ask"` consulta; un veredicto inválido deniega de inmediato y se nombra                          | Aplicada | `approval.ts` + prueba                                               |
| R5 | `smoke:web` cubre el cliente que llega tarde: siembra desde el detalle y resuelve sin stream           | Aplicada | `examples/web-smoke.ts`                                              |
| R6 | `details` se muestra (web + CLI) en vez de dejar de prometerlo en el contrato                          | Aplicada | `web/lib/approval.js` / `app.js` / `styles.css` / `cli.ts` + pruebas |
| R7 | Menores: `HarnessError` para el id duplicado, precisión de `cancelled`, guarda de forma, README, tests | Aplicada | `approval.ts` / `contracts.ts` / `README.md` / 2 pruebas             |

## Verificación reproducible

La entrega estaba verde tal como se implementó y el árbol corregido lo está:

```
antes (fdf4f7b)                            después (árbol corregido)
deno test        → 255 passed | 0 failed   deno test        → 266 passed | 0 failed
deno lint        → Checked 78 files        deno lint        → Checked 79 files
deno task check  → sin errores             deno task check  → sin errores
deno fmt --check → limpio                  deno fmt --check → Checked 92 files
deno task smoke:http → ok (17)             deno task smoke:http → ok (17)
deno task smoke:web  → ok (27)             deno task smoke:web  → ok (31)
```

Las 11 pruebas netas nuevas: 4 en `approval.test.ts` (detalle no serializable —dos casos—, veredicto
inválido, declaración incompleta e id duplicado; la cota de `timeoutMs` se suma a la prueba de
opciones), 2 en `tools-registry.test.ts` (registro sin bus y pareja `events`/`sessionId`), 1 en
`http.test.ts` (detalle con un `ApprovalService` de otra composición), 1 en `sse.test.ts` (frame
ilegible) y 3 en `web/tests/client.test.ts` (formateador del detalle).

Los smokes recorren el ciclo de approval completo contra el socket real, así que la mitad “camino
feliz” del transporte está verificada; desde la corrección cubren también el `details` (F5) y el
cliente que llega tarde (F4).

Sondas de la auditoría adversarial (archivo temporal `rorqual/tests/zz-review-probe.test.ts`, cinco
pruebas, eliminado al cerrar la revisión):

```
SONDA 1  details circular → frame error con la excepción cruda, stream cerrado;
         reconexión since=0 vuelve a fallar sin entregar la solicitud;
         GET /sessions/:id → 500; pendientes 1; ejecuciones 0                    → F1
SONDA 2  policy → "maybe": approval.requested publicado;
         resultado de tool "denied: no decision within 40 ms"; ejecuciones 0      → F3
SONDA 3  sesión restaurada + GET /sessions/:id → 200, approvals [], montada false → A2 (correcto)
SONDA 4  id duplicado → tipo Error, HarnessError false                            → F6.a
SONDA 5  timeoutMs = 2^31 → denegado a los 24 ms con "no decision within 2147483648 ms";
         TimeoutOverflowWarning por stderr                                        → F2
```

Sonda de cierre, con el escenario de F1 de punta a punta contra el http y el sse reales (archivo
temporal, eliminado al cerrar):

```
frame de la solicitud presente: true
el frame lleva la marca: true
frame de error: false
GET /sessions/s1 → 200 | details: [details omitted: not JSON-serializable]
run completado: true
ejecuciones: 1
veredicto inválido: eventos de approval: [] | ms: 0
```

Es la misma situación que abría F1 —una tool con `details` circular— con el desenlace contrario: la
solicitud llega, el detalle responde `200` con la marca, no hay frame de error y la tool ejecuta
tras el `allowed`; y la rama de F3 deniega en 0 ms sin publicar nada.

## Dónde vive cada cosa

- **Implementación revisada:** `rorqual/src/capabilities/approval.ts` (política, servicio,
  observador del waterfall y descarga), `rorqual/src/providers.ts:128-231` (seam: `classify`,
  `authorize`, `notAuthorized`), `rorqual/src/contracts.ts:26-48,230-248,335-389,584-626`
  (`ToolApproval`, eventos, `ToolExecutionDecision`, `ApprovalService`),
  `rorqual/src/http.ts:160-180` (detalle con `approvals`) y `232-275` (ruta de decisión),
  `rorqual/src/sessions.ts:441-515` (ámbito de hooks por sesión, `service()` y la copia de
  definiciones), `rorqual/src/events.ts:74-110,200-304` (orden de `publish` y registro de hooks por
  ámbito).
- **Transportes revisados:** `rorqual/src/cli.ts:30-46,119-141,221-227` (`/approve`),
  `web/app.js:202-220,306-317,362-407` (siembra, deduplicación y tarjeta), `web/lib/api.js:113-121`
  (`respondApproval`), `rorqual/src/sse.ts:195-222` (el bucle de escritura de F1).
- **Pruebas de la entrega:** `rorqual/tests/approval.test.ts` (23 pruebas),
  `rorqual/tests/http.test.ts:263-460` (5), `rorqual/tests/events-dispatch.test.ts:353` (1),
  `rorqual/tests/interactive.test.ts:542` (1), `rorqual/tests/tools-registry.test.ts:149` (1),
  `web/tests/client.test.ts:231-263` (2).
- **Correcciones:** `rorqual/src/contracts.ts` (`isJsonSerializable`, `UNSERIALIZABLE`),
  `rorqual/src/sse.ts` (frame ilegible), `rorqual/src/http.ts` (`wireApproval`),
  `web/lib/approval.js` (formateador del detalle) y `examples/web-smoke.ts` (cliente tardío).
- **Pruebas de la corrección:** `rorqual/tests/approval.test.ts` (4 nuevas, 27 en total),
  `rorqual/tests/tools-registry.test.ts` (2), `rorqual/tests/http.test.ts` (1),
  `rorqual/tests/sse.test.ts` (1), `rorqual/tests/interactive.test.ts` (la aserción del detalle),
  `web/tests/client.test.ts` (3), `examples/web-smoke.ts` (3 comprobaciones).
- **Plan y registro:** `docs/fase-6-plan.md` (entrega 6.2, `D90`–`D92`, `P9.4`),
  `dev-docs/development-log.md` (Fase 6.2), `stroma-rorqual.md:1153-1174` (sección de la fase).
