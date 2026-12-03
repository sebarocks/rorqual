# Revisión de la Fase 5.3 — Cliente Web mínimo

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión del commit `92f45d5`, **aplicada**: F1–F3 (D80–D82) y F4/F5/F7 (D83–D85) quedaron
corregidos en los commits de corrección y F6 en un commit de plan aparte (R6). La única parte
diferida de F7 es `checkJs`, registrada como **P8.12**. El primer hallazgo era invisible para la
validación original porque Deno no aplica CORS.

## Metadatos

| Campo                | Valor                                                                                                          |
| -------------------- | -------------------------------------------------------------------------------------------------------------- |
| Commit revisado      | `92f45d5` — “Fase 5.3. Implementada” (`5a07709..92f45d5`)                                                      |
| Revisión             | 2026-10-02                                                                                                     |
| Estado               | **Cerrada.** F1–F7 corregidos; `checkJs` diferido como **P8.12**                                               |
| Decisiones           | R1–R7 aplicadas (R7 con `checkJs` → **P8.12**)                                                                 |
| Validación posterior | `deno test` 183/183 · `deno lint` · `deno task check` · `deno fmt --check` · `deno task smoke:web` (23 checks) |

## Veredicto

La fase entrega lo que declaraba: cliente estático sin build ni dependencias, parser SSE propio,
unión historial↔stream por `lastSeq`, assets por text imports y smoke cross-origin con las mismas
`web/lib/*.js`. La lógica pura está bien separada y probada, y la implementación revisada no tocó
`rorqual/`, como preveía D64/D75; la corrección de F1 es la única que lo hace.

Lo que fallaba no era la lógica pura sino el **borde navegador** y la **orquestación del cliente**:
la reanudación que D76 declaraba no sobrevivía al preflight CORS (F1), la sesión seleccionada no se
podía borrar porque su propio stream retenía el lease de lectura (F2) y seleccionar una sesión en
ejecución la mostraba como `idle` (F3). A eso se sumaban estado de UI que sobrevivía a los re-render
(F4/F5), el plan desactualizado (F6) y menores de cliente (F7). Todo quedó corregido. La validación
original no veía F1 porque el smoke corre en Deno, que no aplica CORS.

## Hallazgos y resolución

| #      | Hallazgo                                                                            | Severidad      | Resolución               |
| ------ | ----------------------------------------------------------------------------------- | -------------- | ------------------------ |
| **F1** | El preflight CORS no permite `last-event-id`: la reconexión del navegador falla     | Medio          | R1 → **D80** (aplicada)  |
| **F2** | Borrar la sesión seleccionada responde `409`: el stream retiene el lease de lectura | Medio          | R2 → **D81** (aplicada)  |
| **F3** | `selectSession` ignora `detail.status`: una sesión en ejecución se ve `idle`        | Medio-Bajo     | R3 → **D82** (aplicada)  |
| **F4** | La confirmación de borrado se puede saltar tras un refresco de la lista             | Bajo           | R4 → **D83** (aplicada)  |
| **F5** | La insignia de conexión se pisa y queda obsoleta                                    | Bajo           | R5 → **D84** (aplicada)  |
| **F6** | El plan seguía en `D62–D67` y la 5.3 no apuntaba a `D75–D82`/`P8.10–P8.11`          | Bajo (proceso) | R6 (aplicada)            |
| **F7** | Menores de UX y huecos de cobertura                                                 | Informativo    | R7 → **D85** + **P8.12** |

### F1 · La reanudación que D76 declara no pasa el preflight

`web/lib/sse.js:160` manda `last-event-id` en cada reconexión. Es una cabecera no safelisted, así
que el navegador exige un preflight que la incluya; el servidor responde con una lista fija que no
la tiene (`rorqual/src/http.ts:341`: `access-control-allow-headers: authorization, content-type`).
Comprobado contra el runtime real:

```
OPTIONS /sessions/x/events
  access-control-request-headers: authorization, last-event-id
→ 204  allow-headers: authorization, content-type
```

La primera conexión sí funciona (solo lleva `authorization` y `accept`, ambos permitidos); es la
**reconexión** la que el navegador rechaza, y el cliente se queda en "reconectando" sin poder
reanudar. El smoke no lo ve por dos motivos: comprueba el preflight con
`access-control-request-headers: authorization, content-type` (`examples/web-smoke.ts:126`) y, sobre
todo, corre en `fetch` de Deno, que no aplica CORS. Que `Last-Event-ID` no esté safelisted es el
estado actual del estándar ([WebKit 289396](https://wiki.webkit.org/show_bug.cgi?id=289396),
[whatwg/fetch #1788](https://github.com/whatwg/fetch/pull/1788)).

**Resuelto (R1 → D80):** se optó por el **servidor**. `rorqual/src/http.ts` declara
`CORS_ALLOWED_HEADERS = "authorization, content-type, last-event-id"` y el preflight lo devuelve; se
conserva así la reanudación dual que documenta el transporte (D76) y un `EventSource` cross-origin
también puede reanudar. La cobertura es doble: `rorqual/tests/http.test.ts` pide `last-event-id` en
el preflight y comprueba que la allowlist la anuncia, y `examples/web-smoke.ts` hace lo mismo contra
el socket real además de abrir un stream con la cabecera. Es el único cambio de la revisión que toca
`rorqual/`.

### F2 · La sesión seleccionada no se puede borrar

El stream SSE toma un lease de lectura mientras vive (`rorqual/src/sse.ts:71`) y el borrado falla
con conflicto si hay lectores (`rorqual/src/sessions.ts:370-374`). El cliente cierra el stream
**después** de un `DELETE` exitoso (`web/app.js:126-143`), así que en el caso normal —la sesión
seleccionada es la que tiene stream— el borrado siempre responde `409`. Comprobado contra un socket
real:

```
DELETE /sessions/:id con stream abierto   → 409 Cannot delete a session with active readers
DELETE /sessions/:id tras cancelar stream → 204
```

El smoke borra únicamente después de abortar el stream (`examples/web-smoke.ts:220`), de modo que la
única ruta que no funciona es la que el smoke no recorre. El README promete que el cliente “crea y
borra” (`examples/README.md:249`).

**Resuelto (R2 → D81):** `web/app.js` corta el stream de la sesión seleccionada **antes** del
`DELETE`, y `web/lib/api.js` reintenta solo el `conflict` —hasta 5 reintentos de 40 ms— porque la
liberación del lease es asíncrona. Si el borrado falla por otra causa y la sesión sigue ocupada, el
cliente reabre el stream para no dejar la vista ciega. La espera es inyectable y tres pruebas nuevas
cubren el reintento, el no-reintento de un error ajeno y el agotamiento.

### F3 · Seleccionar una sesión viva la muestra como `idle`

`web/app.js:155-164` usa del detalle solo `messages` y `lastSeq`; descarta `status`, que la API sí
devuelve (`rorqual/src/http.ts:152-155`). `renderRun` (`web/app.js:369-379`) deriva el estado de
`state.run.status`, que arranca en `idle` (`web/lib/run-state.js:12-14`). Consecuencia: al recargar
la página, abrir una segunda pestaña o volver a una sesión que está corriendo, la barra lateral dice
`running` pero el estado del run dice `idle` y **Cancelar queda deshabilitado** hasta el próximo
evento `run.*` —que puede ser solo el terminal—. La fase promete mostrar el estado de ejecución y
permitir cancelar.

**Resuelto (R3 → D82):** `web/lib/run-state.js` gana `runStateFromStatus(status)`, que siembra
`running` cuando el detalle lo dice, y `web/app.js` lo usa al seleccionar:
`withSequence(runStateFromStatus(detail.status), detail.lastSeq)`. El terminal del run cierra igual
el estado aunque el cliente no conozca el `runId`. Una prueba nueva lo cubre.

### F4 · La confirmación de borrado se puede saltar

`confirmDelete` guarda el temporizador en `pendingDeletes` con el id como clave (`web/app.js:53-54`,
`396-414`), pero `renderSessions` (`web/app.js:272-299`) recrea todos los botones en cada
`loadSessions()`, que corre en cada evento de estado. Si la lista se refresca dentro de la ventana
de 3 s, el botón nuevo vuelve a decir "Borrar" mientras el mapa conserva el temporizador: el
**primer** clic sobre el botón nuevo encuentra la entrada y borra de inmediato, sin confirmación.

**Resuelto (R4 → D83):** la confirmación vive en `web/lib/confirm.js` (`createConfirmation`), no en
el nodo: `renderSessions` consulta `isArmed` y repinta "¿Seguro?", y el vencimiento avisa por
`onExpire` para volver a pintar. Un refresco dentro de la ventana ya no salta la confirmación; tres
pruebas cubren el armado y la confirmación, el vencimiento y la persistencia a través del re-render.

### F5 · La insignia de conexión se pisa y queda obsoleta

Tres caminos del mismo estado mal gestionado:

- El `onError` de 401/404 fija "credencial inválida"/"sesión ausente" (`web/app.js:183-195`) y el
  `.finally` del stream lo sobrescribe acto seguido con "desconectado" (`web/app.js:203-208`).
- `closeStream()` limpia `state.stream` antes de que corra ese `.finally`, así que su guarda falla y
  `connect()` o el borrado de la sesión dejan la insignia en "en vivo" sin stream.
- No se pasa `onClose`, así que el cierre tras un frame `error` de desbordamiento
  (`rorqual/src/sse.ts:199-222`) mantiene "en vivo" hasta la siguiente apertura.

**Resuelto (R5 → D84):** `web/app.js` numera cada stream con una generación que `closeStream`
invalida, así que los callbacks de un stream viejo no pisan al nuevo; `onError` fija un estado
terminal (`connectionKind`) que el `.finally` ya no sobrescribe; `closeStream` deja "desconectado"
en vez de una insignia obsoleta; y el nuevo `onClose` marca "reconectando" cuando el servidor cierra
el stream —el caso del desbordamiento—. El frame `error` además incluye su `code`.

### F6 · El plan quedó dos rangos atrás

`stroma-rorqual.md:1134` seguía apuntando a `D62–D67` para la 5.2 y la sección de la 5.3
(`stroma-rorqual.md:1136-1142`) no referenciaba ninguna de las decisiones ni de la deuda que la fase
introdujo (`D75–D79`, `P8.10–P8.11`). La revisión de la 5.2 (R1) había dejado esa actualización
“para un cambio aparte” y el cambio no ocurrió.

**Resuelto (R6):** en un commit de plan separado de la corrección, la 5.2 apunta a `D62–D74` y la
5.3 a `D75–D82`/`P8.10–P8.11`, con el puntero a esta revisión. El plan no viajó en el commit de la
implementación (`f7f6e2b`), como manda la convención.

### F7 · Menores y cobertura

- Las peticiones del cliente no llevan plazo: una API colgada deja la UI esperando
  (`web/lib/api.js:37-63`).
- El frame `error` de desbordamiento se muestra pero no se trata como terminal; el cliente reconecta
  sin que la insignia pase por "reconectando".
- El token no se recorta antes de usarse (`web/app.js:83,88`), un pegado con espacios da un 401
  confuso.
- `deno task check` no cubre el JS del cliente (no hay `checkJs`), así que los contratos JSDoc no se
  verifican; el smoke nunca fuerza una reconexión real y P8.11 sigue sin prueba de DOM.

**Resuelto (R7 → D85; `checkJs` → P8.12):** el token se recorta antes de usarse y al recibir un 401
se limpia el campo; `createApi` aplica un plazo por defecto de 30 s a las peticiones JSON (el stream
SSE no pasa por ahí y conserva su reconexión); y `smoke:web` fuerza una reconexión real —corta el
stream en `run.started` y lo reabre con `Last-Event-ID`— comprobando que no pierde mensajes ni el
terminal. `checkJs` queda como **P8.12**: activarlo produce 64 errores de anotación JSDoc en
`web/lib/*.js` y `web/app.js`, un trabajo mayor que el que esta revisión justifica. P8.11 se
mantiene.

## Decisiones (R1–R7)

| #  | Decisión                                                                           | Estado   | Dónde quedó            |
| -- | ---------------------------------------------------------------------------------- | -------- | ---------------------- |
| R1 | Permitir `last-event-id` en el preflight y probarlo                                | Aplicada | **D80** + test + smoke |
| R2 | Cerrar el stream antes de borrar y reintentar el `conflict` acotadamente           | Aplicada | **D81** + tests        |
| R3 | Sembrar el estado del run desde `detail.status`                                    | Aplicada | **D82** + test         |
| R4 | Confirmación de borrado que el re-render no pueda saltar                           | Aplicada | **D83** + tests        |
| R5 | La insignia de conexión sigue el ciclo de vida del stream con guarda de generación | Aplicada | **D84**                |
| R6 | Actualizar el plan en un commit propio                                             | Aplicada | `stroma-rorqual.md`    |
| R7 | Menores del cliente (token, plazos) y `checkJs`, o deuda explícita                 | Aplicada | **D85** + **P8.12**    |

## Verificación reproducible

```
deno test             → 183 passed | 0 failed
deno lint             → Checked 72 files
deno task check       → sin errores
deno fmt --check      → Checked 82 files
deno task smoke:web   → smoke:web ok (23 comprobaciones)
```

Los ocho tests nuevos describen F2–F4 y F7; las comprobaciones nuevas del smoke describen F1 y F7
(la reconexión real). `checkJs` (P8.12) y la prueba de DOM (P8.11) siguen fuera: son deuda
declarada, no huecos de esta revisión.

## Dónde vive cada cosa

- **Implementación revisada:** `web/` (cliente; la confirmación vive en `web/lib/confirm.js`),
  `examples/web.ts` y `examples/web-assets.ts` (servidor de assets), `examples/web-smoke.ts`
  (smoke), `web/tests/client.test.ts` (23 pruebas).
- **Contrato:** `rorqual/src/http.ts` (rutas, CORS, errores), `rorqual/src/sse.ts` (frames, lease,
  reanudación), `rorqual/src/events.ts` (secuencia y backlog).
- **Registro:** `dev-docs/development-log.md` — Fase 5.3, D75–D85, P8.10–P8.12.
- **Plan corregido (R6):** `stroma-rorqual.md` — Fase 5.2 (`D62–D74`) y Fase 5.3 (`D75–D82`).
