# SDK de integración — nota para P10.6

| Campo        | Valor                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado       | **Nota de diseño. No aprobada; se discute junto con [`distribucion.md`](distribucion.md) y P10.6.**                                                                                         |
| Origen       | Revisión del cuadro comparativo del backlog archivado (D239) y del cliente que ya existe en [`web/basic/lib/api.js`](../web/basic/lib/api.js).                                                                                 |
| Ámbito       | Cliente HTTP+SSE, tipos, fachada de integración y documentación. No toca el núcleo ni el formato de sesión.                                                                                 |
| Decisiones   | Ninguna. Cinco preguntas abiertas: **SDK-1–SDK-5**.                                                                                                                                         |
| Documentos   | [`distribucion.md`](distribucion.md) (P10.6), [`guia-uso.md`](../dev-docs/guia-uso.md) (API y SSE), [`modo-acp.md`](modo-acp.md) (transporte para editores), [`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md) (histórico). |
| Verificación | No aplica: no hay código nuevo. La publicación se verifica con los invariantes de [`distribucion.md`](distribucion.md) §6.                                                                  |

Este documento no decide el paquete ni lo publica. Su único objetivo es separar lo que ya existe de
lo que falta, y dejar las preguntas que hay que cerrar **en la misma conversación que P10.6**. Si la
publicación se aplaza, esta nota no crea compromiso. Las preguntas usan **SDK-1–SDK-5** para no
confundirse con la serie `Q`; se cierran en [`distribucion.md`](distribucion.md) o en su `D`.

---

## 1. El problema

Rorqual es integrable hoy de tres formas, pero no tiene SDK:

- **HTTP+SSE.** `serve` expone sesiones, runs, compactación, aprobaciones, reglas y un stream de
  eventos con reanudación por `lastSeq`. Es la API que usan el cliente web y los scripts con `curl`.
- **ACP.** `acp` habla JSON-RPC v1 por `stdin`/`stdout` para que un editor arranque el agente como
  proceso hijo.
- **Librería.** `@rorqual/harness` exporta los componentes y `examples/agent.ts` monta un agente
  completo sobre Stroma.

Lo que falta es un **SDK publicado**: un paquete con tipos, versión y documentación que un tercero
pueda instalar sin clonar el repositorio, y una fachada que no obligue a conocer Stroma para el caso
común. Hoy el cliente HTTP existe, pero vive como asset del cliente web
([`api.js`](../web/basic/lib/api.js#L38)) y no como artefacto de distribución.

## 2. Qué existe y qué no

| Pieza                              | Hoy                                                                                                                              | Falta                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| Rutas HTTP                         | Documentadas en [`guia-uso.md`](../dev-docs/guia-uso.md#L300-L337), con sobre de error y SSE con `lastSeq`                                     | Un esquema legible por máquina (OpenAPI o JSON Schema)                 |
| Cliente HTTP             | `createApi` en [`api.js`](../web/basic/lib/api.js#L38), sin DOM, probado en Deno junto con SSE y los reducers (32 casos) | Paquete, tipos publicados y guía de integración                         |
| SSE                      | Parser y reconexión en [`sse.js`](../web/basic/lib/sse.js), con `Last-Event-ID`                                          | Empaquetado junto al cliente; ejemplos Node/Deno/Bun                    |
| Autenticación            | Bearer en `serve`; cookie de mismo origen en `web-basic`; `createApi` cubre las dos                                      | Documentar el canje y el ciclo de vida de la credencial                 |
| Tipos de eventos y vista           | `HarnessEvent` y `SessionView` en el harness                                                                                      | Un paquete de tipos que no arrastre el harness completo                |
| Fachada de alto nivel              | No hay; `createApi` es una función por ruta                                                                                       | `createClient`/`connect`/`send`/`approve`, o una decisión de no tenerla |
| Librería                           | `@rorqual/harness` con componentes; el consumidor compone con Stroma                                                              | Una fachada `createAgent` o un ejemplo canónico publicado              |
| ACP                                | Modo `acp` cerrado (M21); el cliente lo pone el editor                                                                            | Nada para v1; no es un SDK de Rorqual                                  |
| Publicación                        | **P10.6** pendiente; 10 paquetes y 14 publicaciones                                                                               | Incluir el cliente en el mismo release o decidir que no lo hay         |

## 3. Alcance posible

| Opción | Qué incluye | Qué resuelve | Coste |
| -------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------- |
| **A. Cliente mínimo** | Extraer `api.js`, `sse.js` y los tipos de eventos a un paquete; tests y guía | Integración HTTP+SSE tipada y publicada | Pequeño |
| **B. Cliente con fachada** | A más `createClient` con ciclo de vida (`connect`, `send`, `onEvent`, `approve`, `close`) y tipos de vista | Integración sin conocer las rutas | Mediano |
| **C. SDK completo** | B más fachada de librería (`createAgent`), generación desde esquema y bindings no TS | SDK al nivel de DSH o Codex | Grande |

La opción A es la que menos compromete y la que ya está a medio camino. B es la que hace que un
tercero no tenga que leer `guia-uso.md` para empezar. C no se recomienda antes de que P10.6 esté
cerrado.

## 4. Las cinco preguntas abiertas

### SDK-1 — ¿Paquete nuevo o subpath de `@rorqual/harness`?

- **Paquete `@rorqual/client`.** Namespace propio, versión propia y dependencia explícita; suma un
  paquete y dos publicaciones (16 en total) a [`distribucion.md`](distribucion.md).
- **Subpath `@rorqual/harness/client`.** No suma paquete, pero obliga a publicar subpaths, que hoy
  están explícitamente fuera («solo `.` por ahora»); el consumidor se lleva el harness entero.
- **Paquete aparte solo en JSR o solo en npm.** Rompe la regla de publicación dual y no se
  recomienda.

**Qué decide.** El mapa de [`distribucion.md`](distribucion.md), el grafo de dependencias y la
promesa de que el cliente no arrastra el núcleo.

### SDK-2 — ¿Cliente escrito a mano o generado desde un esquema?

- **A mano.** `api.js` ya existe y está probado; el cliente es pequeño y estable. El riesgo es que
  las rutas cambien y el cliente no.
- **Generado.** Un OpenAPI/JSON Schema se convierte en cliente; garantiza cobertura, pero obliga a
  mantener el esquema y a decidir cómo se representan los eventos SSE y los sobres de error.
- **Híbrido.** Esquema para las rutas y cliente a mano para el stream.

**Qué decide.** Si la fuente de verdad es el código de `http-sessions.ts`/`sse.ts` o un documento, y
cuánto cuesta mantener el cliente cuando cambie una ruta.

### SDK-3 — ¿Qué entra en el cliente?

- **Solo transporte.** Rutas, SSE, errores y auth. El consumidor decide su estado.
- **Transporte y reducers.** Además `run-state`, `transcript` y `streaming`, que hoy viven en
  [`web/basic/lib/`](../web/basic/lib/) y ya son puros.
- **Transporte, reducers y UI.** No: la UI del cliente web es producto, no SDK.

**Qué decide.** El tamaño del paquete, si sirve en Node/Deno/Bun sin DOM y si el cliente web pasa a
consumir el paquete o sigue con sus archivos servidos.

### SDK-4 — ¿Cómo se publican los tipos?

- **JSDoc sobre JavaScript.** JSR publica el fuente y el editor ve los tipos; npm necesita un `d.ts`
  generado o un wrapper.
- **Fuente TypeScript.** Tipos nativos en los dos registros; exige build para npm y revisar
  `erasableSyntaxOnly`.
- **Tipos generados desde el esquema.** Coherente con SDK-2, pero añade una etapa de build.

**Qué decide.** El toolchain de publicación, el `no-slow-types` de JSR (hoy desactivado) y la
experiencia de "go to definition" en npm.

### SDK-5 — ¿Hay fachada de alto nivel y cómo se versiona?

- **Solo `createApi`.** Mínimo y explícito; el consumidor conoce las rutas.
- **`createClient`.** Una sesión, un stream y las operaciones comunes; oculta las rutas y el
  `lastSeq`.
- **`createClient` + `createAgent`.** Añade la fachada de librería sobre `@rorqual/harness`.

**Qué decide.** Si el SDK es de transporte o de producto; si comparte versión exacta con la familia
(invariante 1 de [`distribucion.md`](distribucion.md)); y si el cliente puede cambiar de versión sin
obligar a actualizar el harness.

## 5. Relación con P10.6

El SDK no es una mejora aparte: es **una pieza de la publicación**. Todo lo que decide esta nota cae
sobre los invariantes de [`distribucion.md`](distribucion.md) §6:

1. Misma versión en todos los artefactos; si el cliente entra, entra en la misma versión.
2. Mismo tag y mismo commit.
3. Orden de dependencias: el cliente no puede depender del arnés de un host.
4. Ningún paquete en un registro sin sus dependencias.
5. Un solo script de release.
6. El artefacto se prueba, no solo el fuente: instalación limpia y smoke en Deno, Node y Bun.
7. JSR sin slow types: si el cliente va a JSR, hay que revisar `no-slow-types`.
8. Scopes reclamados.
9. `@std/assert` fuera del runtime.

Si la decisión es un subpath de `@rorqual/harness`, el mapa de paquetes no cambia; si es un paquete
nuevo, [`distribucion.md`](distribucion.md) tiene que actualizarse antes de publicar.

## 6. Fuera de alcance

- Bindings de Python u otros lenguajes en v1. DSH los tiene; Rorqual no los necesita para el primer
  release.
- Un cliente ACP: el editor ya trae el suyo y ACP es un protocolo, no un SDK de Rorqual.
- Componentes de UI, hooks de React o un cliente de navegador con opiniones de producto.
- Generación de un SDK de autoría de extensiones: eso es
  [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md) §13.4 y tiene su propia regla.

## 7. Coste y riesgos

- **Coste.** A es pequeño (extraer, tipar, probar, documentar); B es mediano; C es grande y no se
  recomienda antes de cerrar P10.6.
- **Riesgos.** Que el cliente duplique la lógica del cliente web y las dos deriven; que el paquete
  arrastre el harness y rompa la promesa de "cliente ligero"; que la publicación dual se complique
  con un artefacto más; que un esquema generado congele detalles de transporte que aún se mueven.
- **Lo que haría fallar el diseño.** Que el cliente no se pruebe contra el artefacto publicado; que
  el `createClient` esconda el `lastSeq` y pierda eventos al reconectar; que el paquete obligue a
  Node y deje fuera Deno o Bun.

## 8. Orden

1. Cerrar SDK-1 y SDK-4 con [`distribucion.md`](distribucion.md) (paquete vs subpath y tipos).
2. Extraer `api.js`, `sse.js` y los tipos de eventos; tests y smoke en los tres runtimes.
3. Publicar con P10.6 y verificar la instalación limpia.
4. Si se quiere, añadir `createClient` (SDK-5) y la guía de integración.
5. La fachada `createAgent` es una decisión posterior; no bloquea la publicación.

La nota de **PTC** ([`ptc.md`](ptc.md)) no depende de este SDK; el SDK no depende de PTC. El orden
entre los dos es de producto, no técnico: primero se publica y se integra lo que ya existe; el modo
código es una fase aparte.
