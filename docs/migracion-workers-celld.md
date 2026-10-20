# Migración de Rorqual y Stroma fuera de Deno

## Factibilidad de Workers y celld

**Fecha del análisis:** 19 de octubre de 2026. **Base analizada:** `5203814` (cierre de la Fase
6.5), 401 tests en verde, `deno task check` en verde. **Alcance:** revisión del código de
`stroma/packages/core` y `rorqual/`, de sus dependencias de Deno y del encaje de cada pieza en el
modelo de ejecución de Cloudflare Workers y Durable Objects, tanto en Cloudflare gestionado como en
celld autoalojado.

---

## 0. Veredicto en una página

La premisa es **correcta con matices importantes**:

- El runtime de Deno **no desaparece hoy**. Deno se integra en Cloudflare y el runtime recibe
  versiones mensuales de corrección y seguridad **durante un año** (hasta octubre de 2027). Después
  Cloudflare deja de desarrollarlo, pero sigue siendo open source. Deno Deploy, en cambio, se apaga
  antes: seis meses desde el anuncio (abril de 2027), y Deno Deploy Classic ya se apagó el 20 de
  julio de 2026.
- Por tanto, hay una ventana real de **unos 12 meses** para salir de Deno sin una migración de
  emergencia (hasta octubre de 2027), con un margen de planificación de hasta 18 meses si se cuenta
  el tiempo de estabilización posterior. No es necesario reescribir el proyecto este trimestre, pero
  sí dejar de incorporar dependencias nuevas que solo existan en Deno.

Sobre Workers y celld:

- **celld no es una alternativa a Workers: es una implementación autoalojada del mismo modelo de
  programación** (Workers, Durable Objects, D1, R2, KV, Queues, Workflows, cron, assets). Migrar a
  celld es migrar a Workers/DO y, además, asumir la operación de una flota propia.
- **La migración es factible para el núcleo de Rorqual** (contratos, composición de Stroma, eventos,
  sesiones, approvals, LLM, tools, HTTP/SSE y la capacidad `web`), pero **no es un cambio de
  runtime**: es un cambio de modelo de ejecución. Rorqual hoy asume un proceso único, vivo y con
  estado en memoria. Workers asume isolates efímeros, estado en almacenamiento y actores
  single-threaded.
- **Los tres bloqueadores reales** son, en orden:
  1. **Runs y approvals duraderos.** El agent loop, el `RunManager` y las solicitudes de aprobación
     viven en memoria y se pierden si el isolate o el Durable Object se recicla. En Workers hay que
     convertirlos en una máquina de estados persistente (o usar Workflows/fibras durables).
  2. **`shell` y `fs`.** Workers no tiene `child_process` ni un filesystem persistente. `shell`
     necesita un contenedor o un runner externo; `fs` necesita R2, un contenedor o un runner. En
     celld los contenedores son **experimentales**, el disco es efímero y no hay snapshots.
  3. **El `SessionStore`.** El JSONL con `append`/`rename`/`readDir` no existe en Workers. Hay que
     rediseñarlo como un DO por sesión con SQLite y un índice aparte (D1 o un DO de índice).

Recomendación:

1. **No hacer una migración directa y total a Workers/celld ahora.** El coste es de replataformado,
   no de port: paridad completa del Rorqual actual, con `shell` y `fs`, está en el orden de **5 a 9
   meses-persona** y añade un plano de ejecución nuevo (contenedores o runner) que hoy no existe.
2. **Hacer primero la salida barata de Deno:** introducir puertos de plataforma y un target
   Node.js/Bun, manteniendo Deno como target opcional. Son **2 a 4 semanas** para un desarrollador
   que conozca el código, con paridad funcional y los 401 tests. Eso compra tiempo y elimina la
   dependencia del runtime.
3. **En paralelo, hacer un spike acotado de Workers/celld** (2–3 semanas) con el núcleo sin `shell`
   ni `fs`: un DO por sesión, índice en D1, SSE/WebSocket, approvals persistidas y un run con LLM
   que sobreviva a una expulsión. Ese spike decide si el replataformado tiene sentido de producto.
4. **Si el objetivo es un agente de código local-first**, Node/Bun sobre un VPS o contenedor es
   mejor encaje que Workers: conserva el proceso, el filesystem y la ejecución de comandos, y no
   obliga a inventar un plano de ejecución.
5. **Si el objetivo es un servicio multi-tenant, serverless y con sesiones duraderas**, Workers + DO
   es un buen destino, pero conviene usar **Containers/Sandbox** para `shell`/`fs` y **Workflows o
   una máquina de estados con alarms** para los runs. celld sirve si el requisito es autoalojar,
   pero hoy es beta, no termina TLS, exige un bucket de objetos (S3/GCS/Azure) y sus contenedores no
   tienen snapshots.

La conclusión corta: **Workers/celld es factible para Rorqual como producto nuevo o como target
alternativo; no es la vía de menor riesgo para sustituir Deno en el Rorqual actual.**

La recomendación de los devs no es incorrecta: es la recomendación correcta si el objetivo es un
producto cloud-native, multi-tenant y con sesiones duraderas, o si se acepta el replataformado como
una fase nueva. Lo que este análisis discute es que sea **la** migración de Deno, en lugar de una
decisión de producto posterior al port.

---

## 1. La premisa, verificada

### 1.1 Qué pasó con Deno

El 9 de octubre de 2026 Deno anunció que todo el equipo se unía a Cloudflare. El anuncio oficial
dice, textualmente, que mantendrán el runtime **otro año con versiones mensuales de corrección y
seguridad** y que después terminarán su desarrollo; el código sigue siendo open source y queda
abierto a quien quiera continuarlo. Deno Deploy seguirá operando **seis meses** antes de cerrarse.
JSR seguirá operando, con su infraestructura moviéndose a Cloudflare.

Fuentes:

- [Deno is joining Cloudflare](https://deno.com/blog/cloudflare) (9 de octubre de 2026).
- [Deno is joining Cloudflare — Simon Willison](https://simonwillison.net/2026/Oct/9/deno-is-joining-cloudflare/)
  (incluye la cita de Ryan Dahl sobre el final del runtime).
- [Deno Deploy Classic: Deployments](https://docs.deno.com/deploy/classic/deployments/) (cierre de
  Deploy Classic el 20 de julio de 2026).

### 1.2 Qué significa en la práctica

| Fecha aproximada | Qué ocurre                                     | Impacto para Rorqual                                                 |
| ---------------- | ---------------------------------------------- | -------------------------------------------------------------------- |
| Julio de 2026    | Se apaga Deno Deploy Classic                   | Ninguno: Rorqual se ejecuta en proceso propio, no en Deploy Classic. |
| Abril de 2027    | Se apaga Deno Deploy (nuevo)                   | Ninguno si no se usa Deploy; relevante si se pensaba desplegar ahí.  |
| Octubre de 2027  | Fin del desarrollo del runtime de Deno         | Fin de correcciones y parches de seguridad del runtime.              |
| Después          | Runtime open source, sin mantenimiento oficial | Posible fork comunitario; no es una base predecible para producción. |

**Conclusión:** no hay una emergencia inmediata, pero sí una fecha de caducidad. La decisión
correcta no es “migrar ya a lo primero que recomienden los devs”, sino **eliminar la dependencia del
runtime antes de octubre de 2027** y elegir el destino con criterio de producto.

### 1.3 Qué es celld

celld es un daemon open source de Deno Land que ejecuta una aplicación de Cloudflare Workers en
máquinas propias. Cada nodo incorpora V8 y ejecuta bundles de Wrangler; el estado durable vive en un
bucket S3-compatible, GCS o Azure Blob. Cada Durable Object es una “cell”: un actor single-threaded
con su propia base SQLite. Una escritura condicional en el bucket da la propiedad de la cell a un
nodo, así que no hay consenso ni servicio de membresía. La documentación de celld lo describe como
**beta** (v0.6.2 en el momento de este análisis) y enumera límites operativos concretos.

Fuentes:

- [denoland/celld — README](https://github.com/denoland/celld).
- [celld — Limitations](https://github.com/denoland/celld/blob/main/docs/limitations.md).
- [celld — Cloudflare compatibility](https://github.com/denoland/celld/blob/main/docs/cloudflare-compat.md).

Lo importante para este análisis: **celld ejecuta el mismo modelo que Workers**, no un runtime
distinto. Su valor es la autooperación y la residencia de datos; su coste es la operación de una
flota, un bucket y un ingress con TLS.

---

## 2. Qué son Rorqual y Stroma hoy

### 2.1 Tamaño y forma

| Pieza                               | Archivos fuente | Líneas fuente | Archivos de test | Líneas de test |
| ----------------------------------- | --------------- | ------------- | ---------------- | -------------- |
| Stroma (`stroma/packages/core/src`) | 15              | ~4.100        | 15               | ~3.300         |
| Rorqual (`rorqual/src`)             | 17              | ~8.900        | 15               | ~6.900         |
| Cliente web (`web/`)                | 7               | ~1.000        | 1                | ~1.000         |
| **Total**                           | **39**          | **~14.000**   | **31**           | **~11.200**    |

`deno test` ejecuta **401 tests**. `deno task check` valida los dos entrypoints. La única
dependencia externa es `@std/assert` (solo tests); no hay dependencias de runtime.

### 2.2 Arquitectura relevante para la migración

- **Stroma** es el runtime de composición: `Context`, fibers, efectos revertibles en LIFO,
  coeffectos reactivos, lifecycle y loader declarativo. `Context` es un proxy sobre un registro de
  servicios y una cadena de contextos derivados
  ([`context.ts:59-172`](../stroma/packages/core/src/runtime/context.ts#L59-L172)).
- **Rorqual** se compone en un `Context` raíz y monta **un árbol de composición por sesión**
  ([`sessions.ts:460-570`](../rorqual/src/sessions.ts#L460-L570)). Cada sesión tiene su propio
  `llm`, `tools`, `agent`, `session`, `events`, `approval`, `fs`, `shell` y `web`.
- **Transporte:** un servidor HTTP con rutas de sesiones y approvals
  ([`http.ts:140-262`](../rorqual/src/http.ts#L140-L262)), y SSE para eventos
  ([`sse.ts:37-107`](../rorqual/src/sse.ts#L37-L107)).
- **Persistencia:** JSONL por sesión, con append, rename a tumba, cuarentena y restauración al
  arrancar ([`sessions.ts:171-263`](../rorqual/src/sessions.ts#L171-L263),
  [`sessions.ts:389-437`](../rorqual/src/sessions.ts#L389-L437)).
- **Ejecución:** `RunManager` mantiene runs activos en un `Map` en memoria
  ([`runs.ts:20`](../rorqual/src/runs.ts#L20)); `ApprovalService` mantiene solicitudes pendientes en
  un `Map` con `setTimeout` ([`approval.ts:123`](../rorqual/src/capabilities/approval.ts#L123)).
- **Capacidades externas:** `fs` de solo lectura con roots, `shell` con allowlist y `Deno.Command`,
  `web` con allowlist y bloqueo de red privada, y `approval` como política de sesión.

### 2.3 Inventario de la dependencia de Deno

La dependencia es **delgada**: 38 ocurrencias en 9 archivos, incluidas las menciones en comentarios.

| Archivo                                               | APIs de Deno                                                                       | Para qué                                  |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| `rorqual/src/capabilities/paths.ts`                   | `Deno.build.os`                                                                    | Reglas de ruta POSIX/Windows.             |
| `rorqual/src/capabilities/fs.ts`                      | `realPath`, `stat`, `readFile`, `readDir`, `Deno.errors`                           | Puerto real de filesystem.                |
| `rorqual/src/capabilities/shell.ts`                   | `Command`, `cwd`, `env`, `realPath`, `stat`, `Deno.errors`                         | Procesos y `cwd`.                         |
| `rorqual/src/capabilities/web.ts`                     | `resolveDns`, `Deno.errors`                                                        | Resolución DNS para bloquear red privada. |
| `rorqual/src/http.ts`                                 | `Deno.serve`                                                                       | Bind del servidor HTTP.                   |
| `rorqual/src/cli.ts`                                  | `Deno.stdin.readable`                                                              | Entrada interactiva de la CLI.            |
| `rorqual/src/sessions.ts`                             | `mkdir`, `readDir`, `readTextFile`, `writeFile`, `rename`, `remove`, `Deno.errors` | JSONL y borrado transaccional.            |
| `stroma/packages/core/src/loader/loader.ts`           | `Deno.cwd`                                                                         | Base de resolución del loader.            |
| `stroma/packages/core/src/loader/import-component.ts` | `import()` dinámico                                                                | Carga de componentes.                     |

Fuera de eso, el código usa estándares web y TypeScript puro. Es la mejor noticia del análisis: **no
hay que reescribir Stroma ni los contratos de Rorqual para salir de Deno**.

---

## 3. Qué significa “migrar a Workers/celld”

### 3.1 El cambio de modelo, no de lenguaje

| Hoy (Deno, un proceso)                             | Workers/DO                                                             |
| -------------------------------------------------- | ---------------------------------------------------------------------- |
| El proceso arranca una vez y vive                  | Cada petición cae en un isolate efímero                                |
| Estado en memoria (`Map`, `Set`, promesas)         | Estado en SQLite/D1/R2/KV o en el DO mientras está vivo                |
| Un solo escritor por sesión, con leases en memoria | Un DO single-threaded por sesión, que serializa por diseño             |
| `Deno.serve` con socket                            | `export default { fetch }`; sin socket propio                          |
| `Deno.Command`                                     | No existe; Containers, Sandbox o un runner externo                     |
| `Deno.readFile`/`readDir`                          | `node:fs` virtual (solo `/bundle` y `/tmp` por petición) o bindings R2 |
| `Deno.resolveDns`                                  | `node:dns` sobre DoH (Cloudflare) o DoH manual (celld)                 |
| SSE con `ReadableStream`                           | SSE funciona; WebSocket con hibernación es mejor para DO               |
| Arranque con `restore()` que escanea `.jsonl`      | Índice (D1/DO) y restauración perezosa por DO                          |
| Un `RunManager` con `AbortController`              | Run durable: máquina de estados, alarmas o Workflows                   |

### 3.2 Cloudflare gestionado frente a celld

| Dimensión    | Cloudflare Workers                                       | celld                                            |
| ------------ | -------------------------------------------------------- | ------------------------------------------------ |
| Operación    | Gestionada                                               | Flota propia, bucket, ingress, supervisor        |
| TLS          | Sí                                                       | No; hay que terminarlo en un proxy/ingress       |
| Contenedores | Workers Paid; instancias, snapshots, Sandbox             | **Experimentales**; disco efímero; sin snapshots |
| DO           | 10 GB por DO, 128 MB por isolate, 30 s CPU (hasta 5 min) | SQLite por cell, nodo propio; límites del nodo   |
| Workflows    | Sí, con steps durables                                   | Sí, implementados                                |
| Node compat  | Amplia, incluida `node:fs` virtual y `node:dns` DoH      | Parcial; sin `node:dns` en la lista implementada |
| Datos        | Salen de la infraestructura propia                       | Se quedan en el bucket/nodos propios             |
| Madurez      | Alta                                                     | Beta v0.6.2                                      |
| Bloqueo      | De plataforma                                            | De plataforma + operación propia                 |

**Una flota, una aplicación.** celld no tiene servicio de cuentas, scheduler multi-tenant ni ingress
gestionado: cada flota ejecuta una sola aplicación. Para Rorqual, que es una aplicación, alcanza;
para ofrecer Rorqual como plataforma a terceros habría que construir esa capa encima.

**Latencia de escritura.** Con un solo nodo, cada escritura durable espera al bucket; con dos o más,
celld replica a un seguidor y la escritura termina cuando el seguidor la tiene en disco. Para un
harness con sesiones activas, una flota de un nodo puede ser suficiente pero lenta en escrituras;
una de dos nodos añade operación. Workers gestionado no expone este detalle.

**Costes, sin números:** Cloudflare cobra Workers Paid, tiempo de cómputo de DO, almacenamiento y
operaciones de D1/R2, y sobre todo **Containers** (vCPU/memoria/disco mientras el contenedor vive) y
egress. celld cambia esos costes por **nodos propios + bucket de objetos + ingress + operación**
(personas y tiempo), y puede ser más barato para un solo usuario con una carga baja, pero no
necesariamente para un servicio con muchos contenedores activos. Node/Bun en un VPS es el coste más
predecible: una máquina y el almacenamiento que ya se tenga.

Fuentes:

- [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/).
- [Durable Objects Limits](https://developers.cloudflare.com/durable-objects/platform/limits/).
- [Containers Limits](https://developers.cloudflare.com/containers/platform/limits/).
- [Sandbox](https://developers.cloudflare.com/agents/tools/sandbox/).
- [Workflows Limits](https://developers.cloudflare.com/workflows/reference/limits/).
- [celld — Containers](https://github.com/denoland/celld/blob/main/docs/services/containers.md).
- [celld — Durable Objects](https://github.com/denoland/celld/blob/main/docs/services/durable-objects.md).

---

## 4. Análisis módulo por módulo

### 4.1 Stroma core: portable, con una excepción

**Qué se reutiliza tal cual:** `Context`, `Fiber`, `EffectStack`, `EffectScope`, `Registry`,
`EventBus`, `Services`, `component`, `normalizeComponent`, `reconcile`, `configuration`. Es
TypeScript puro sobre `Proxy`, `Object.create`, `Symbol`, generadores asíncronos y promesas. No usa
`AsyncLocalStorage`, `WeakRef` ni APIs de proceso. Funciona en V8/Workers sin cambios. Para el
diseño de la capa de plataforma que permite esto, ver
[`stroma-portabilidad.md`](stroma-portabilidad.md).

**La excepción es el loader.** `loader.ts` construye la base con una URL `file://` a partir de
`Deno.cwd()` ([`loader.ts:305-315`](../stroma/packages/core/src/loader/loader.ts#L305-L315)) e
importa módulos con `import()` dinámico
([`loader.ts:61`](../stroma/packages/core/src/loader/loader.ts#L61)). En Workers no se puede
importar un archivo arbitrario del disco en runtime. Opciones:

1. **Registro estático** de componentes para el target Workers (el loader se sustituye por un mapa
   de fábricas). Es lo más simple y suficiente si la autoextensión no es un requisito del target.
2. **Dynamic Workers** (`worker_loaders`): celld y Cloudflare permiten cargar código en un isolate
   aparte con `env.LOADER.get(id, getCode)`. Esto encaja con la Fase 7 (autoextensión), pero es un
   modelo distinto: el componente cargado no comparte el `Context` del host; habría que exponer
   capacidades por RPC.
3. **Dejar el loader fuera del target Workers** y mantenerlo solo en Node/Deno.

**Ciclo de vida:** las fibers son objetos en memoria. Un DO puede mantener un `Context` mientras
está vivo, pero si se expulsa, el `Context` se pierde. El árbol se puede reconstruir desde el estado
persistido al activar el DO; el problema no es la composición, es el trabajo asíncrono en vuelo (ver
4.6).

**Tests:** los tests de Stroma usan `Deno.test`; se portan a Vitest o `node:test` de forma mecánica.
Los tests del loader usan `file://` y un importador inyectable; se pueden conservar con un
importador falso o mover a Node.

### 4.2 Contratos, eventos, providers, agent y tools: portables

`contracts.ts`, `events.ts`, `providers.ts`, `runs.ts`, `agent.ts`, `tools.ts` y `errors.ts` no
tocan APIs de Deno. Usan `crypto.randomUUID`, `setTimeout`, `AbortController`, `AbortSignal`,
`JSON`, `TextEncoder`/`TextDecoder`, `ReadableStream` y `Promise`. Todo existe en Workers.

Matices:

- **`HarnessEvents`:** el bus es en memoria. En un DO por sesión, el bus puede vivir en el DO y
  publicar a suscriptores locales; el backlog y la secuencia deben persistirse para reanudar SSE
  después de una expulsión. Hoy el backlog es un array de 1024 eventos
  ([`events.ts:51-59`](../rorqual/src/events.ts#L51-L59)); en Workers hay que moverlo a SQLite o
  aceptar que un reinicio pierde el backlog.
- **`toolsProvider`:** el registro es un `Map` en memoria; se reconstruye con el árbol. Las
  definiciones de tools son funciones, no serializables; no se pueden persistir. Eso está bien: se
  reconstruyen desde la composición.
- **`agentComponent`:** el loop es un `for` con `await` y estado local. Es correcto en un DO
  mientras el DO esté vivo; no sobrevive a una expulsión. Ver 4.6.
- **`RunManager`:** `active` es un `Map` en memoria con `AbortController`
  ([`runs.ts:20`](../rorqual/src/runs.ts#L20)). En Workers hay que persistir el run y su estado de
  cancelación; el `AbortController` no cruza peticiones.

### 4.3 HTTP, CORS, autenticación y rate limit

**Portable:**

- El despachador `HttpRuntime.fetch(request)` ya es puro: recibe un `Request` y devuelve un
  `Response` ([`http.ts:355-383`](../rorqual/src/http.ts#L355-L383)). Se puede llamar desde el
  `fetch` de un Worker sin cambios.
- Rutas, `matchPath`, CORS, preflight, `timingSafeEqual`, lectura de cuerpo con tope y timeouts son
  estándares web.
- `authToken` y `allowAnonymous` se mantienen; el token va como secreto del Worker.

**Cambios:**

- **Bind:** `Deno.serve` se sustituye por `export default { fetch }`. La interfaz `ServeFn` ya es
  inyectable, así que el cambio está aislado en un adapter
  ([`http.ts:26-30`](../rorqual/src/http.ts#L26-L30), [`http.ts:568`](../rorqual/src/http.ts#L568)).
- **El componente HTTP no es portable tal cual.** `httpComponent` abre el socket en su `apply` y
  registra rutas como efecto de la fiber; en Workers no hay un `apply` que abra un socket ni un
  entrypoint que sea una fiber. El **despachador** `HttpRuntime.fetch` y los handlers sí se
  reutilizan, pero la composición HTTP se reescribe como router del Worker (rutas estáticas) y como
  método del DO para lo que dependa de la sesión. `address()`/`onListen` dejan de tener sentido: la
  URL la define el dominio del Worker, no un bind.
- **Rate limit:** hoy es un `Map` en memoria por proceso
  ([`http.ts:484-516`](../rorqual/src/http.ts#L484-L516)). En Workers cada isolate tiene su propio
  mapa, así que el límite deja de ser global. Hay que moverlo a un DO contador, al binding de Rate
  Limiting de Cloudflare o a D1/KV. En celld no está el binding de Rate Limiting; usar un DO.
- **`request.signal`:** Workers aborta la señal cuando el cliente se desconecta; el contrato de
  Rorqual ya combina la señal del cliente con la del servidor
  ([`http.ts:378`](../rorqual/src/http.ts#L378)). Verificar `AbortSignal.any` en el runtime; si no
  está, se polyfilla.
- **Límite de cuerpo:** el tope de 64 KiB se mantiene; el límite de Workers (100 MB) es más alto.
- **CORS y streaming:** `#withCors` reenvuelve la respuesta con `new Response(response.body, ...)`
  ([`http.ts:393-402`](../rorqual/src/http.ts#L393-L402)). En Workers conviene no reenvolver un
  stream: aplicar las cabeceras CORS sobre la respuesta original (o envolver solo las respuestas
  JSON) para no romper el streaming ni propiedades especiales de la respuesta. Las cabeceras
  hop-by-hop como `connection` pueden ser ignoradas; no son necesarias.

### 4.4 SSE y streaming

**Portable en lo esencial:** `ReadableStream`, `TextEncoder`, `controller.desiredSize`,
`setInterval` y el formato SSE funcionan en Workers. El heartbeat de 15 s ya existe
([`sse.ts:23`](../rorqual/src/sse.ts#L23), [`sse.ts:185-191`](../rorqual/src/sse.ts#L185-L191)).

**Cambios y riesgos:**

- **Duración:** una respuesta HTTP en Workers no tiene límite de wall time mientras el cliente siga
  conectado; `waitUntil` solo extiende 30 s después de la respuesta. Un SSE vive mientras el cliente
  esté conectado, pero el DO que lo sirve queda activo y consume tiempo de cómputo. Para un agente
  que espera aprobación o LLM, esto puede ser caro.
- **Hibernación:** los DO pueden hibernar WebSockets; SSE no hiberna. Si el cliente puede usar
  WebSocket, es mejor WebSocket con `ctx.acceptWebSocket()` y reanudación por
  `since`/`Last-Event-ID`. Rorqual ya tiene la noción de reanudación (`lastSeqFor`, `since`,
  `Last-Event-ID`), así que el cambio de transporte es acotado.
- **El componente SSE no es portable tal cual.** `sseComponent` registra una ruta en
  `ctx.httpServer` y toma un lease de lectura con `sessionRuns.acquireRead`
  ([`sse.ts:56-104`](../rorqual/src/sse.ts#L56-L104)). En Workers la ruta vive en el DO de la sesión
  y el lease es implícito (el DO es single-threaded); lo que se reutiliza es la construcción del
  frame, el presupuesto de bytes y el heartbeat, no el montaje como fiber.
- **Autenticación del WebSocket:** el cliente usa `fetch` para SSE porque `EventSource` no permite
  `Authorization`. Un WebSocket del navegador tampoco permite cabeceras, así que habría que
  autenticar por subprotocolo o por el primer mensaje; el token no debe ir en la URL.
- **celld:** expira un stream HTTP inactivo a los 60 s; el heartbeat de 15 s lo mantiene vivo. Aun
  así, un frame que no se drena puede cerrar el stream; el presupuesto de bytes de `sse.ts` ya cubre
  ese caso.
- **Backlog:** en Workers el backlog en memoria se pierde al expulsar el DO. Hay que persistir los
  eventos (tabla `events` con `seq`) o aceptar que un `since` antiguo no se pueda reproducir. La
  tabla también resuelve el “historial + stream” sin huecos.

### 4.5 `SessionStore`: el cambio de persistencia más grande

Hoy:

- `restore()` lista el directorio y lee cada `.jsonl` al arrancar
  ([`sessions.ts:171-209`](../rorqual/src/sessions.ts#L171-L209)).
- `create()` escribe un registro `session` y monta el árbol
  ([`sessions.ts:236-263`](../rorqual/src/sessions.ts#L236-L263)).
- `remove()` renombra a `.deleting`, desmonta y borra; si falla, restaura
  ([`sessions.ts:389-437`](../rorqual/src/sessions.ts#L389-L437)).
- `SessionRuns` mantiene leases en memoria (`acquire`, `acquireRead`, `status`)
  ([`sessions.ts:332-379`](../rorqual/src/sessions.ts#L332-L379)).
- El puerto `SessionFileSystem` es inyectable
  ([`sessions.ts:43-52`](../rorqual/src/sessions.ts#L43-L52)), lo que ya permite un backend
  distinto.

En Workers:

- No hay `readDir` persistente ni `rename`/`remove` sobre un filesystem real. El `node:fs` de
  Workers es un VFS: `/bundle` de solo lectura y `/tmp` por petición; no sirve para sesiones. En
  celld el subconjunto implementado es aún menor (no incluye `writeFile`, `rename` ni `readDir`).
- El reemplazo natural es **un Durable Object por sesión** con SQLite:
  - `sessions` (id, created_at, status, last_seq)
  - `messages` (seq, role, content, tool_call_id, name, tool_calls JSON)
  - `operations` (seq, service, operation, reversibility)
  - `events` (seq, type, payload JSON)
  - `approvals` (id, kind, tool, summary, details JSON, status, expires_at)
  - `runs` (id, status, input, turn, pending_tool_calls JSON, error)
- El **índice de sesiones** no puede ser “listar el directorio”. Opciones: D1 (tabla `sessions`), un
  DO `SessionIndex` o un objeto R2 por sesión + listado. D1 es lo más simple para `list()` y para
  ordenar por `createdAt`; el DO de la sesión es la autoridad de su transcript.
- `list()` es síncrono en el contrato actual
  ([`contracts.ts:128-156`](../rorqual/src/contracts.ts#L128-L156)). En Workers el listado es
  asíncrono; hay que cambiar el contrato a `Promise` o mantener una caché por petición. Es un cambio
  de API que toca HTTP, CLI y tests.
- `mounted()` y `history()` sin montar el árbol se traducen bien: el DO puede leer su SQLite sin
  montar el `Context`; `mounted()` es “el DO está activo”.
- `quarantined()` se puede conservar con una tabla `quarantine` y mover el archivo ilegible a R2
  para inspección. La cuarentena no destructiva es una buena propiedad que conviene mantener.
- `remove()` transaccional: el DO puede hacer `UPDATE status='removing'` en una transacción, borrar
  filas y borrar el índice. La consistencia entre el índice (D1) y el DO no es transaccional; hay
  que elegir entre una operación idempotente con compensación o un índice dentro de un DO que
  coordine. Para un solo usuario, una compensación es suficiente; para multi-tenant, conviene un
  `SessionIndex` DO que sea la autoridad del listado y reciba altas/bajas.
- **Migración de datos:** importador JSONL -> SQLite. El formato es simple: `session`, `message`,
  `operation`. Hay que preservar `createdAt`, el orden y las sesiones en cuarentena. Para un harness
  local, un `rorqual migrate` que lea `.rorqual/sessions` y escriba en D1/DO es suficiente; para un
  servicio en vivo, hace falta una ventana de mantenimiento o doble escritura.

**Riesgo:** alto por volumen de cambios, pero **conceptual y mecánicamente resoluble**. No hay una
garantía que se pierda si se conservan las invariantes: single-writer por sesión, transcript
append-only, borrado transaccional, cuarentena no destructiva.

### 4.6 Runs y approvals: el bloqueador crítico

Hoy el run es una función asíncrona en memoria:

- `RunManager.start()` abre la sesión, adquiere el lease, crea un `AbortController` y lanza
  `session.agent.run()`; el `Map` `active` guarda el handle
  ([`runs.ts:23-71`](../rorqual/src/runs.ts#L23-L71)).
- `ApprovalService.request()` crea una promesa, la guarda en `pending` y la resuelve por
  `resolve()`, por `setTimeout` o por aborto de la señal
  ([`approval.ts:190-230`](../rorqual/src/capabilities/approval.ts#L190-L230)).
- El agent loop es un `for` con `await` que llama al LLM, ejecuta tools y appendea mensajes
  ([`agent.ts:18-49`](../rorqual/src/agent.ts#L18-L49)).

En Workers esto no sobrevive a una expulsión:

- El DO puede expulsarse por inactividad (la documentación del Agents SDK habla de ~70–140 s sin
  peticiones ni WebSockets abiertos), por actualización de código o al agotarse el límite de 15
  minutos de un alarm.
- Al expulsarse, la promesa del LLM, el `AbortController`, el `Map` de approvals y el estado del
  loop desaparecen. La conexión al proveedor se corta.
- `ctx.waitUntil()` solo mantiene vivo el isolate hasta 30 s después de la respuesta; no cubre un
  run de varios minutos.
- `keepAlive()` (alarm cada 30 s) reduce la probabilidad de expulsión, pero no recupera el trabajo.
  Cloudflare resuelve esto con `runFiber()`/`startFiber()` + `stash()` + `onFiberRecovered()`; el
  lambda original no se puede serializar, así que la recuperación es explícita.

**Opciones de diseño:**

1. **Máquina de estados persistente en el DO.** Persistir `runs` y `pending_tool_calls`; cada evento
   (nueva petición, respuesta del LLM, decisión de approval, alarm) avanza un paso:
   - `startRun`: crea el run, appendea el mensaje de usuario, programa el primer turno.
   - `turno`: llama al LLM; si hay tool calls, las persiste y ejecuta una por una; si no, completa.
   - `tool`: ejecuta la tool, appendea el resultado, programa el siguiente turno.
   - `approval`: persiste la solicitud, publica el evento, programa un alarm para el plazo; al
     resolverse, continúa el run.
   - `cancel`: marca `cancelled`, aborta la señal en curso si existe, programa limpieza.

   Esto es un rewrite del `agent.ts` y del `runs.ts`, pero es el diseño correcto para DO. Cada paso
   es idempotente y el estado vive en SQLite.
2. **Workflows.** Modelar el run como un Workflow con un step por turno/tool. Workflows da
   durabilidad, retries y steps de hasta 10.000; el streaming de eventos se hace desde el DO. Es
   menos flexible para un loop dinámico y añade una capa, pero evita inventar la máquina de estados.
3. **Runner externo.** Ejecutar el agent loop en un contenedor/Node y usar el DO solo como
   coordinador y almacén de eventos. Es la opción de menor cambio para Rorqual, pero entonces el run
   no vive en Workers; el DO es una fachada. Para un agente de código, puede ser lo más pragmático:
   el runner ya necesita filesystem y procesos.
4. **Mantener el run en memoria con `keepAlive`.** Es la opción de menor esfuerzo y mayor riesgo:
   funciona en el camino feliz, pierde el run en una expulsión y no cumple la promesa de
   durabilidad. No la recomiendo para producción.

**Approvals:** además del run, hay que persistir la solicitud y su plazo. `setTimeout` en memoria no
es durable; un alarm del DO programa el vencimiento. La decisión del cliente llega por RPC/HTTP al
DO; si el run se está ejecutando en ese DO, la promesa se resuelve; si el DO se expulsó, el run se
recupera desde el estado persistido y continúa. La semántica “una solicitud es de un solo uso” se
mantiene con un `UPDATE ... WHERE status='pending'` atómico.

**Cancelación:** un `AbortController` en memoria no cruza peticiones. El run persistido guarda
`cancel_requested`; el paso en curso comprueba la bandera y aborta su `fetch`/tool; si el DO se
expulsó, el siguiente paso ve la bandera y termina como `cancelled`.

### 4.7 `fs`: de `Deno.*` a R2, contenedor o runner

Hoy `fs` es de solo lectura, con roots canónicos, `realPath`, `stat`, `readFile`, `readDir`,
`maxBytes`/`maxEntries` y decodificación UTF-8 estricta
([`fs.ts:61-94`](../rorqual/src/capabilities/fs.ts#L61-L94),
[`fs.ts:143-233`](../rorqual/src/capabilities/fs.ts#L143-L233)). La política de paths es compartida
con el `cwd` de `shell` ([`paths.ts`](../rorqual/src/capabilities/paths.ts)).

Opciones en Workers:

1. **R2 como “filesystem” de solo lectura.** `readTextFile` -> `R2.get`; `listDirectory` ->
   `R2.list` con prefijo y delimitador; `stat` -> `R2.head`. Los roots son prefijos del bucket. Se
   pierden symlinks y `realPath`; la contención por prefijo sustituye a la contención por ruta
   canónica. Es simple y barato, pero cambia la semántica: un root es un prefijo lógico, no un
   directorio POSIX.
2. **Contenedor/Sandbox.** El filesystem real vive en el contenedor; `fs` ejecuta `cat`, `ls`,
   `stat` o monta un volumen. Cloudflare Sandbox está pensado exactamente para esto: workspace
   persistente mientras el contenedor vive, snapshots para persistir. En celld, el disco es efímero
   y no hay snapshots; habría que montar R2 por FUSE o sincronizar.
3. **Runner externo.** Un servicio Node/Bun con el workspace real; `fs` y `shell` hablan con él por
   HTTP/RPC. Es la opción que preserva la semántica actual y el local-first, a cambio de operar un
   servicio más. Los puertos `FileSystemPort` y `CommandRunner` ya existen, así que el adapter es
   directo.

**Recomendación:** para paridad real, runner externo o Sandbox. Para un target “core” sin `fs`, R2
es suficiente si se acepta la semántica de prefijos.

### 4.8 `shell`: no hay `child_process` en Workers

Hoy `shellProvider` valida allowlist, `cwd`, entorno, plazo y topes, pide approval y lanza el
proceso con `Deno.Command` ([`shell.ts:184-199`](../rorqual/src/capabilities/shell.ts#L184-L199),
[`shell.ts:213-351`](../rorqual/src/capabilities/shell.ts#L213-L351)). El puerto `CommandRunner` es
inyectable ([`shell.ts:118-120`](../rorqual/src/capabilities/shell.ts#L118-L120)).

En Workers no hay `child_process` ni un proceso propio. Opciones:

1. **Cloudflare Containers / Sandbox.** Un contenedor por sesión, con `exec`, `cwd`, `env` y salida
   por streams. Sandbox añade un workspace persistente mientras el contenedor vive y snapshots para
   conservarlo. Es la opción más integrada, pero requiere Workers Paid y añade latencia de arranque
   (y, en celld, es experimental).
2. **celld Containers.** `ctx.container.exec()` existe, pero el disco es efímero, el contenedor se
   detiene si la cell se mueve, y `snapshotDirectory`/`snapshotContainer` no están implementados.
   Para un agente de código que espera que el workspace sobreviva, hoy no alcanza sin un volumen
   externo o sincronización a R2.
3. **Runner externo.** Un VPS/contenedor con el workspace y los binarios; el DO llama por HTTP/RPC.
   Mantiene la semántica de `Deno.Command` (argv, `cwd`, `env`, señales, topes) y no depende de las
   limitaciones de celld. Es la opción de menor riesgo para paridad.
4. **Eliminar `shell` del target Workers.** Válido si el producto es un agente de chat/HTTP, no un
   agente de código. Habría que decidirlo explícitamente, no dejarlo como una regresión silenciosa.

**Nota de seguridad:** la allowlist de `shell` acota el binario, no lo que el binario hace. Un
contenedor aísla el proceso del harness, pero no convierte la allowlist en un sandbox. La política
de approval sigue siendo la autoridad.

### 4.9 `web`: `fetch` funciona; DNS y red privada cambian

Hoy `web` usa `fetch` con `redirect: "manual"`, `Deno.resolveDns` para resolver A/AAAA y bloquear
redes privadas, y sigue redirects manualmente revalidando cada salto
([`web.ts:234-272`](../rorqual/src/capabilities/web.ts#L234-L272),
[`web.ts:388-540`](../rorqual/src/capabilities/web.ts#L388-L540)).

En Workers:

- **`fetch`:** funciona, incluido `redirect: "manual"`. Los topes de cuerpo, cabeceras y timeout se
  mantienen.
- **DNS:** Cloudflare Workers ofrece `node:dns` sobre DoH (excepto `lookup`, `lookupService` y
  `resolve`). celld **no** lista `node:dns` entre los módulos implementados; habría que usar DoH
  manual contra 1.1.1.1 o un resolvedor propio.
- **Red privada:** la comprobación de Rorqual resuelve el host y bloquea loopback/RFC1918/etc. En
  Cloudflare el egress sale a Internet público y las direcciones privadas no son el caso normal, así
  que la comprobación pierde parte de su valor pero no estorba. En celld autoalojado el egress puede
  alcanzar la red privada del fleet; ahí la comprobación importa y hay que conservarla. La ventana
  TOCTOU (P9.11) sigue existiendo: resolver y luego `fetch` vuelve a resolver. Cloudflare permite
  `connect()` para TCP, pero implementar HTTPS con conexión fijada es trabajo aparte.
- **Alternativa:** aplicar la política de red en el ingress/egress del fleet (nftables, proxy) y
  documentar que la garantía de “red privada bloqueada” pasa de la aplicación a la red. Es una
  decisión de seguridad que hay que explicitar.

### 4.10 CLI, loader, tests y tooling

- **CLI:** no se puede ejecutar en Workers. Hoy usa `Deno.stdin` y compone el harness en proceso
  ([`cli.ts:253`](../rorqual/src/cli.ts#L253)). Opciones: mantenerla en Node/Deno como cliente
  local, o convertirla en un cliente HTTP del servidor. Para un producto Workers, la CLI deja de ser
  un target del runtime y pasa a ser una herramienta local.
- **Loader:** ver 4.1. En Workers, registro estático o Dynamic Workers; no `import()` de archivos.
- **Tests:** 401 tests, 374 llamadas a `Deno.test`, 24 imports de `@std/assert`. Portarlos a Vitest
  (recomendado, también para Workers con `@cloudflare/vitest-pool-workers`) o a `node:test` es
  mecánico. Hay que revisar los tests que dependen de timers reales, de `Deno.errors` o de sockets.
  Los smokes (`store`, `http`, `web`, `shell`, `web-cap`) se portan a Node o se mantienen como
  integración Deno durante la transición.
- **Tooling:** `deno.json` workspace + import map + `deno task` -> `package.json` + pnpm/npm
  workspaces + `tsc`/`tsup`/`esbuild` + Vitest + ESLint/Biome. La única dependencia externa es
  `@std/assert`; no hay que migrar dependencias de runtime.
- **JSR:** no hay dependencias de runtime en JSR; el paquete puede publicarse en npm sin fricción.

**Gotchas concretos del port a Node/Bun:**

- `mapPortError` decide por `error.name` (`NotFound`, `PermissionDenied`, `NotADirectory`,
  `FilesystemLoop`), no por `error.code`
  ([`paths.ts:176-213`](../rorqual/src/capabilities/paths.ts#L176-L213)). Los adapters deben
  traducir `ENOENT`, `EACCES`, `ENOTDIR` y `ELOOP` a esos nombres; si no, un archivo ausente se
  propaga como error interno en vez de `not_found`.
- `shell` espera que la señal mate el proceso y, en lo posible, su árbol. `child_process.spawn` con
  `signal` mata el hijo directo; para conservar el contrato hay que usar grupo de procesos
  (`detached` + `kill(-pid)`) o una librería de tree-kill.
- `paths.ts` calcula `IS_WINDOWS` al importar el módulo con `Deno.build.os`
  ([`paths.ts:35`](../rorqual/src/capabilities/paths.ts#L35)). Hay que inyectar la plataforma o usar
  `process.platform`; no conviene dejar una constante de Deno en el núcleo.
- El adapter HTTP de Node debe abortar la señal cuando el cliente cierra la conexión: un `Request`
  construido a mano sobre `node:http` no hereda esa cancelación. Es la diferencia entre un SSE que
  libera el lease al desconectarse y uno que se queda vivo.
- `Deno.errors` en `sessions.ts` y `fs.ts` se sustituye por el mapeo de códigos POSIX; conviene
  centralizarlo en un único helper para no repetir la tabla en cada adapter.

---

## 5. Bloqueadores, ordenados por impacto

| #  | Bloqueador                   | Evidencia                                         | Impacto                                                                            | Mitigación                                                                           | Riesgo residual                                                      |
| -- | ---------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| B1 | Runs y approvals en memoria  | `runs.ts:20`, `approval.ts:123`, `agent.ts:18-49` | Crítico: el run se pierde al expulsar el DO; una aprobación pendiente no sobrevive | Máquina de estados persistente, Workflows, o runner externo                          | Alto si se intenta mantener el run en memoria                        |
| B2 | `shell` y `fs`               | `shell.ts:184-199`, `fs.ts:82-94`                 | Crítico para un agente de código: no hay procesos ni filesystem persistente        | Containers/Sandbox o runner externo; R2 para `fs` de solo lectura                    | Alto: celld Containers es experimental y sin snapshots               |
| B3 | `SessionStore` JSONL         | `sessions.ts:670-701`, `sessions.ts:171-263`      | Alto: no hay `readDir`/`rename`/`append` persistente                               | DO por sesión + SQLite + índice D1/DO + importador                                   | Medio: cambio de contrato `list()` a async y consistencia del índice |
| B4 | celld beta y operación       | `celld docs/limitations.md`                       | Alto si se autoaloja: TLS, bucket, flota, supervisión, versión beta                | Cloudflare gestionado o Node/Bun en VPS; celld solo si hay equipo de infraestructura | Alto: producto joven y límites que pueden cambiar                    |
| B5 | Loader / `import()` dinámico | `loader.ts:61`, `loader.ts:314`                   | Medio: afecta la autoextensión (Fase 7), no el núcleo                              | Registro estático o Dynamic Workers                                                  | Medio: Dynamic Workers es beta                                       |
| B6 | Tests y tooling              | 374 `Deno.test`, `@std/assert`                    | Bajo/medio: trabajo mecánico, pero 401 tests                                       | Vitest + `@cloudflare/vitest-pool-workers`; transición con Deno en paralelo          | Bajo                                                                 |
| B7 | Modelo de seguridad          | `paths.ts:35`, `fs.ts`, `shell.ts`, `web.ts`      | Medio: se pierden permisos de Deno y cambia la frontera de red                     | Política de capacidades propia + contenedor/runner + egress controlado               | Medio: la garantía de red privada cambia de sitio                    |

---

## 6. Opciones y matriz de decisión

### 6.1 Opciones

Antes de comparar: el documento de diseño fija como **no objetivos iniciales** “soportar múltiples
runtimes además de Deno” y “construir una plataforma distribuida”
([`stroma-rorqual.md:105-110`](../stroma-rorqual.md#L105-L110)). Workers/celld cambia ambos: no es
solo un cambio de runtime, es un cambio de tesis del proyecto. Node/Bun conserva la tesis —un
proceso, composición local, un solo escritor— y solo cambia el runtime. Esa es la razón principal
por la que el port a Node es el primer paso y el replataformado a Workers es una decisión de
producto, no una consecuencia obligada de la muerte de Deno.

- **A. Quedarse en Deno hasta el final.** Sin trabajo ahora; el runtime se mantiene hasta octubre de
  2027. Riesgo: parches de seguridad y ecosistema se congelan; Deno Deploy se apaga antes.
- **B. Portar a Node.js.** Cambio de adapters, no de arquitectura. Conserva CLI, `shell`, `fs`,
  `Deno.Command`, `node:fs`, `node:dns`, `node:child_process`. Pierde los permisos granulares de
  Deno (se mitiga con contenedor/systemd/permisos de Node). LTS y ecosistema amplios.
- **C. Portar a Bun.** Similar a Node, con mejor arranque y `Bun.serve`/`Bun.spawn`, pero con menor
  madurez en compatibilidad Node y en soporte a largo plazo. Buena opción si el equipo ya usa Bun.
- **D. Cloudflare Workers gestionado.** DO + D1/R2/KV/Queues/Workflows + Containers/Sandbox. Escala
  y operación gestionada; datos fuera de la infraestructura propia; coste de contenedores y egress;
  lock-in.
- **E. celld autoalojado.** Mismo modelo que D, con datos y operación propios. Beta; sin TLS; bucket
  de objetos; contenedores experimentales; flota que operar.
- **F. Híbrido.** Núcleo portable + target Node/Bun + target Workers/celld opcional. El núcleo y los
  contratos se comparten; cada target tiene sus adapters.

No incluyo en la matriz una **G. reescritura sobre el Agents SDK de Cloudflare** (`agents`/`Think`)
porque no es una migración de Rorqual: es otro producto. El SDK ya trae DO por agente, estado
SQLite, WebSockets, scheduling, approvals y fibras durables; a cambio, abandona Stroma y la tesis de
composición, y ata el proyecto al modelo y a las APIs de Cloudflare. Menciono la opción porque es la
vía más rápida a un agente durable en Workers, pero no conserva el activo principal del proyecto.

### 6.2 Matriz (1 = malo, 5 = bueno)

| Criterio                           | A. Deno | B. Node | C. Bun | D. Workers | E. celld | F. Híbrido |
| ---------------------------------- | ------- | ------- | ------ | ---------- | -------- | ---------- |
| Tiempo hasta tener algo desplegado | 5       | 4       | 4      | 2          | 2        | 4          |
| Paridad funcional actual           | 5       | 5       | 4      | 2          | 2        | 5          |
| Local-first / control de datos     | 5       | 5       | 5      | 1          | 4        | 5          |
| Simplicidad operativa              | 5       | 4       | 4      | 4          | 2        | 3          |
| Escalabilidad multi-tenant         | 2       | 2       | 2      | 5          | 4        | 3          |
| Independencia de proveedor         | 4       | 5       | 4      | 2          | 3        | 4          |
| Madurez / riesgo                   | 2       | 5       | 3      | 4          | 2        | 4          |
| Seguridad de ejecución             | 4       | 3       | 3      | 4          | 3        | 4          |
| **Total (sin pesos)**              | **32**  | **33**  | **29** | **24**     | **22**   | **32**     |

La matriz no decide por sí sola: si el objetivo es multi-tenant, D/E suben; si es un agente de
código local-first, B/F son claramente mejores. Lo que sí muestra es que **no hay una victoria clara
de Workers/celld sobre Node** para el Rorqual actual.

### 6.3 Recomendación

**F (híbrido) con B como primer paso.**

- Ahora: puertos de plataforma + target Node.js (B). Mantener Deno como target secundario hasta que
  el port esté verde.
- Después: spike de Workers/celld (D/E) con el núcleo, sin `shell`/`fs`, para medir si el producto
  necesita el modelo de actores.
- Si el spike va bien y el producto es multi-tenant: construir el target Workers con DO + D1/R2 +
  Containers/Sandbox (o runner externo). Si no, quedarse en Node/Bun y desplegar en VPS/contenedor.

Árbol de decisión corto:

```text
¿shell/fs reales?
  sí -> ¿puedes operar contenedores o un VPS?
          sí -> Node/Bun + contenedor, o Workers + Sandbox/runner
          no -> Workers gestionado + Sandbox
  no -> ¿multi-tenant o escala horizontal?
          sí -> Workers + DO
          no -> Node/Bun, o Workers core si ya estás en Cloudflare
```

**No recomiendo E (celld) como único destino** por tres razones concretas: es beta, no termina TLS y
sus contenedores no tienen snapshots ni disco persistente. Eso no significa descartarlo: es la
opción correcta si el requisito es autoalojar el modelo Workers y el equipo puede operar la flota.

---

## 7. Esfuerzo y plan

### 7.1 Estimaciones

| Track                      | Alcance                                                                                        | Esfuerzo              | Riesgo   |
| -------------------------- | ---------------------------------------------------------------------------------------------- | --------------------- | -------- |
| 0. Preparación             | Inventario, CI, pin de Deno, prohibición de APIs nuevas, documento de decisión                 | 3–5 días              | Bajo     |
| 1. Port a Node             | Adapters de fs/shell/dns/http/stdin/env/os, packaging, Vitest, smokes                          | 2–4 semanas           | Bajo     |
| 2. Spike Workers/celld     | DO por sesión, índice D1, SSE/WS, approval persistida, un run con LLM que sobreviva a evicción | 2–3 semanas           | Medio    |
| 3. Núcleo Workers/celld    | Sesiones, eventos, runs durables, approvals, auth/rate limit, cliente, tests                   | 8–14 semanas          | Alto     |
| 4. Plano de ejecución      | Contenedor/Sandbox o runner externo para `shell`/`fs`; workspace, snapshots, seguridad         | 6–12 semanas          | Alto     |
| 5. Endurecimiento          | Cifrado/ingress, backups, migración de datos, observabilidad, caos, costes                     | 3–6 semanas           | Medio    |
| **Total paridad completa** | 0–5                                                                                            | **5–9 meses-persona** | **Alto** |

Supuestos: un desarrollador senior con conocimiento del código; un entorno de pruebas con Workers
Paid; un contenedor/runner disponible; sin requisitos de compliance adicionales. Un equipo de dos
personas puede solapar tracks, pero la integración y la seguridad no se paralelizan del todo.

### 7.2 Plan por fases con criterios de aceptación

**Fase 0 — Preparación (semana 1).**

- Congelar Deno en la versión 2.9.7 (o la última mantenida) y registrar la fecha de fin de soporte.
- Añadir CI que ejecute `deno test`, `deno lint`, `deno task check`, `deno fmt --check`.
- Prohibir APIs nuevas de Deno fuera de los adapters; documentar el inventario de 2.3.
- Crear `docs/adr/0001-runtime-strategy.md` con la decisión y la fecha de revisión.

**Fase 1 — Port a Node (semanas 2–5).**

- Introducir `src/platform/` con interfaces y adapters: `FileSystemPort`, `CommandRunner`,
  `Resolver`, `ServeFn`, `Stdin`, `Env`, `Os`.
- Implementar adapters Deno y Node; elegir por detección de runtime o por entrypoint.
- Portar tests a Vitest; conservar `deno test` en paralelo hasta que el port esté verde.
- Criterio de aceptación: **401 tests verdes en Node**, `npm run check` verde, los cinco smokes
  verdes, `examples/http.ts` y `examples/cli.ts` funcionando en Node.
- Entregable: `package.json`, `tsconfig.json`, `vitest.config.ts`, `docs/node.md`.

**Fase 2 — Spike Workers/celld (semanas 6–8).**

- Worker raíz con `/health`, `/sessions`, `/sessions/:id`, `/sessions/:id/events`.
- `SessionDO` con SQLite: sesión, mensajes, eventos, approvals, runs.
- `SessionIndex` en D1 o DO.
- Un run de un turno con LLM real; una aprobación pendiente que se resuelve por HTTP; una expulsión
  forzada (`wrangler dev` kill / `celld` restart) y recuperación.
- Criterio de aceptación: el run sobrevive a la expulsión, la aprobación pendiente se recupera, el
  SSE reanuda con `since`, y el coste medido es aceptable.
- Entregable: `spike/workers/` + informe de resultados.

**Fase 3 — Núcleo (semanas 9–22).**

- Máquina de estados de runs; approvals persistentes con alarm; cancelación durable.
- Sesiones completas, eventos, cuarentena, borrado transaccional, índice consistente.
- Auth, CORS, rate limit global, límites de cuerpo y de streams.
- Cliente web adaptado (SSE o WebSocket).
- Tests unitarios y de integración; CI con `vitest-pool-workers`.
- Criterio de aceptación: paridad de comportamiento del núcleo (sin `shell`/`fs`) y 401 tests
  equivalentes.

**Fase 4 — Plano de ejecución (semanas 23–34).**

- Decidir: Sandbox/Containers o runner externo.
- Implementar `CommandRunner` y `FileSystemPort` remotos; aprobación y allowlist en el DO; runner
  con su propia política de defensa en profundidad.
- Workspace persistente, snapshots o volumen; límites de salida y plazo; matar el grupo de procesos.
- Criterio de aceptación: los smokes de `shell` y `web-cap` pasan contra el runner; `fs` conserva
  contención, topes y UTF-8 estricto (con las diferencias documentadas).
- Entregable: `docs/execution-plane.md`.

**Fase 5 — Endurecimiento y migración (semanas 35–40).**

- Ingress TLS, secretos, backups del bucket/DO, observabilidad, límites de coste.
- Importador JSONL -> SQLite/D1; ventana de migración; rollback.
- Pruebas de caos: expulsión, corte de red, bucket lento, contenedor reiniciado.
- Criterio de aceptación: runbook operativo y migración ensayada.

### 7.3 Gates de decisión

- **G1 (fin de Fase 1):** ¿el port a Node pasa los 401 tests y los smokes? Si no, no seguir.
- **G2 (fin de Fase 2):** ¿el run sobrevive a una expulsión y la aprobación pendiente se recupera?
  Si no, el modelo de ejecución no está resuelto; no construir el resto.
- **G3 (fin de Fase 4):** ¿el plano de ejecución da paridad de `shell`/`fs` con latencia y coste
  aceptables? Si no, el target Workers no sirve para un agente de código.
- **G4 (fin de Fase 5):** ¿la operación de celld/Cloudflare es aceptable para el equipo? Si no,
  quedarse en Node/Bun.

---

## 8. Arquitectura recomendada si se decide ir a Workers/celld

```text
Cliente web / CLI / API
          |
          v
  Worker raíz (fetch)
  - auth Bearer, CORS, rate limit
  - rutas /sessions, /approvals, /health
  - assets estáticos
          |
          +-----------------------------+
          |                             |
          v                             v
  SessionIndex (D1 o DO)         SessionDO (uno por sesión)
  - id, createdAt, status         - Stroma Context + composición
  - lastSeq, owner                - mensajes, operaciones, eventos (SQLite)
                                  - runs durables, approvals, alarmas
                                  - WebSocket/SSE
                                        |
                         +--------------+--------------+
                         |                             |
                         v                             v
                 LLM / web (fetch)             Execution plane
                                               - Container/Sandbox
                                               - o runner Node/Bun
                                               - shell, fs, workspace
```

Decisiones clave:

1. **Un DO por sesión.** Es el equivalente natural del árbol de composición por sesión y del
   single-writer que `SessionRuns` ya garantiza. El DO serializa por diseño; no hace falta un lease
   distribuido.
2. **El índice no vive en el DO de la sesión.** Un `SessionIndex` en D1 (o un DO dedicado) resuelve
   `list()`, el orden por `createdAt` y las bajas. La consistencia se resuelve con operaciones
   idempotentes y compensación; para multi-tenant, el índice es un DO autoridad.
3. **El run es una máquina de estados persistente.** Cada transición es un evento del DO; las
   alarmas cubren plazos y recuperación; el estado vive en SQLite. No se depende de que el isolate
   siga vivo.
4. **Las approvals son filas, no promesas.** `pending` se consulta por SQL; `resolve` es un `UPDATE`
   atómico; el plazo es un alarm; el run se reanuda desde el estado persistido.
5. **El transporte es WebSocket con hibernación para el DO.** SSE se puede conservar para
   compatibilidad, pero el WebSocket es más barato y resistente. La reanudación por `since` se
   mantiene.
6. **El plano de ejecución está fuera del isolate.** `shell` y `fs` no deben intentar vivir en el
   Worker. Sandbox/Containers de Cloudflare o un runner Node/Bun con el workspace real. El DO
   conserva la política de approval y la allowlist; el runner aplica una segunda capa.
7. **Stroma sigue siendo el runtime de composición.** El `Context` se monta en el DO (o en el
   runner, si el run vive allí); no se sustituye por el Agents SDK. Lo que se añade es una capa de
   durabilidad debajo, no un runtime nuevo.
8. **La CLI y la librería siguen en Node/Deno.** No tiene sentido forzarlas a Workers; el target
   Workers es el servidor, no el cliente local.

### 8.1 Migración de datos

- Exportar `.rorqual/sessions/*.jsonl` a un formato neutral (JSON Lines ya lo es).
- Importar a SQLite del DO: `session`, `message`, `operation`; preservar `createdAt`, orden y
  cuarentena.
- Los archivos corruptos se copian a R2/almacenamiento de cuarentena y se registran; no se
  descartan.
- Para un servicio en vivo, ventana de mantenimiento o doble escritura; para un harness local,
  comando `rorqual migrate` y validación con `GET /sessions/:id`.

### 8.2 Seguridad

- El token `Bearer` sigue siendo la autenticación; en Cloudflare, secreto del Worker; en celld,
  secreto del deployment y TLS en el ingress.
- La API key del proveedor LLM no sale del servidor; el cliente solo ve sesiones y eventos (la
  garantía de D64/D70 se conserva).
- `shell`/`fs` en un contenedor o runner: el contenedor no debe tener credenciales del harness; el
  runner valida allowlist, `cwd` y topes, y el DO exige approval antes de llamarlo.
- El bloqueo de red privada de `web` hay que mantenerlo en el runner o en el egress del fleet; en
  Cloudflare gestionado, documentar que el egress es público y que la comprobación es defensa en
  profundidad, no la única barrera.
- La cuarentena y el borrado transaccional se conservan; son propiedades de robustez, no de
  seguridad, pero evitan pérdida de datos.

---

## 9. Qué haría cambiar la recomendación

- **celld sale de beta y implementa snapshots/volúmenes persistentes para contenedores.** Entonces
  celld se vuelve mucho más atractivo para un agente de código autoalojado.
- **Cloudflare Workers incorpora `child_process` o un filesystem persistente.** Improbable a corto
  plazo; los contenedores son la respuesta del ecosistema.
- **Rorqual renuncia a `shell`/`fs`** y se convierte en un agente de chat/HTTP. Entonces el núcleo
  Workers es mucho más simple y el esfuerzo baja a 4–6 meses.
- **El producto pasa a ser multi-tenant o necesita sesiones durables y escala horizontal.** Entonces
  Workers/DO deja de ser una opción y pasa a ser el destino natural.
- **Aparece un fork comunitario de Deno con mantenimiento real.** Se podría posponer la migración,
  pero no elimina el riesgo de ecosistema; no lo usaría como plan principal.
- **El coste de Cloudflare Containers/egress o de operar celld supera el de un VPS.** Para un
  harness de un solo usuario, un VPS con Node/Bun suele ser más barato y más simple.

---

## 10. Preguntas abiertas

1. **¿Cuál es el producto?** ¿Un harness local-first para una persona, o un servicio multi-tenant?
   La respuesta cambia la recomendación.
2. **¿`shell` y `fs` son imprescindibles?** Si lo son, el plan incluye un plano de ejecución; si no,
   el núcleo Workers es mucho más barato.
3. **¿Dónde deben vivir los datos y el workspace?** Si la respuesta es “en mi infraestructura”,
   celld o Node/Bun; si es “en Cloudflare”, Workers gestionado.
4. **¿Hay equipo para operar una flota?** celld exige bucket, TLS, supervisión, backups y
   actualizaciones; Cloudflare externaliza esa operación.
5. **¿Qué plazo hay?** Si es antes de octubre de 2027, el port a Node es suficiente. Si es antes de
   abril de 2027 y se usa Deno Deploy, hay que actuar antes.
6. **¿Se acepta el lock-in de Cloudflare?** Workers/DO tiene un coste de salida alto; Node/Bun no.

---

## 11. Referencias

### Deno y el anuncio

- [Deno is joining Cloudflare](https://deno.com/blog/cloudflare) — anuncio oficial, 9 de octubre de
  2026; soporte del runtime por un año; Deno Deploy seis meses; JSR continúa.
- [Deno is joining Cloudflare — Simon Willison](https://simonwillison.net/2026/Oct/9/deno-is-joining-cloudflare/)
  — resumen y cita de Ryan Dahl.
- [Deno Deploy Classic — Deployments](https://docs.deno.com/deploy/classic/deployments/) — cierre de
  Deploy Classic el 20 de julio de 2026.

### celld

- [denoland/celld — README](https://github.com/denoland/celld) — qué es, cómo funciona, instalación,
  flota, bucket, contenedores.
- [celld — Limitations](https://github.com/denoland/celld/blob/main/docs/limitations.md) — beta,
  TLS, red, credenciales, WebSockets, plataformas.
- [celld — Cloudflare compatibility](https://github.com/denoland/celld/blob/main/docs/cloudflare-compat.md)
  — servicios, APIs, Node compat, Wrangler.
- [celld — Durable Objects](https://github.com/denoland/celld/blob/main/docs/services/durable-objects.md)
  — SQLite, alarms, hibernación, single-threaded, diferencias.
- [celld — Containers](https://github.com/denoland/celld/blob/main/docs/services/containers.md) —
  experimental, disco efímero, snapshots no implementados.
- [celld — Dynamic Workers](https://github.com/denoland/celld/blob/main/docs/services/dynamic-workers.md)
  — carga de código en runtime.

### Cloudflare Workers

- [Workers Limits](https://developers.cloudflare.com/workers/platform/limits/) — CPU, memoria,
  subrequests, wall time, `waitUntil`.
- [Durable Objects Limits](https://developers.cloudflare.com/durable-objects/platform/limits/) — 10
  GB por DO, 128 MB, 30 s CPU/5 min, 6 conexiones salientes.
- [Durable Objects — Alarms](https://developers.cloudflare.com/durable-objects/api/alarms/) —
  alarms, retries, 15 min.
- [Workers — WebSockets](https://developers.cloudflare.com/workers/runtime-apis/websockets/) —
  `WebSocketPair`, hibernación, límites.
- [Workers — Node.js compatibility: fs](https://developers.cloudflare.com/workers/runtime-apis/nodejs/fs/)
  — VFS `/bundle` y `/tmp`.
- [Workers — Node.js compatibility: dns](https://developers.cloudflare.com/workers/runtime-apis/nodejs/dns/)
  — DoH, limitaciones.
- [Containers](https://developers.cloudflare.com/containers/) — Workers Paid, instancias, ciclo de
  vida.
- [Containers — Limits](https://developers.cloudflare.com/containers/platform/limits/) — tipos de
  instancia, snapshots, cuotas.
- [Containers — Execute commands](https://developers.cloudflare.com/containers/guides/execute-commands/)
  — `exec`, `cwd`, `env`, stdout/stderr, timeouts.
- [Sandbox](https://developers.cloudflare.com/agents/tools/sandbox/) — contenedor por agente,
  workspace, internet opcional.
- [Workflows — Limits](https://developers.cloudflare.com/workflows/reference/limits/) — steps
  durables, estado, concurrencia.
- [Agents — Durable execution with fibers](https://developers.cloudflare.com/agents/runtime/execution/durable-execution/)
  — `runFiber`, `stash`, recuperación; ~70–140 s de inactividad antes de evicción.

### Código de Rorqual y Stroma

- [`rorqual/src/contracts.ts`](../rorqual/src/contracts.ts) — contratos de sesiones, runs, eventos y
  approvals.
- [`rorqual/src/sessions.ts`](../rorqual/src/sessions.ts) — store JSONL, leases, composición por
  sesión.
- [`rorqual/src/runs.ts`](../rorqual/src/runs.ts) — runs en memoria.
- [`rorqual/src/capabilities/approval.ts`](../rorqual/src/capabilities/approval.ts) — approvals y
  política.
- [`rorqual/src/capabilities/fs.ts`](../rorqual/src/capabilities/fs.ts) — puerto de filesystem.
- [`rorqual/src/capabilities/shell.ts`](../rorqual/src/capabilities/shell.ts) — `Deno.Command` y
  `CommandRunner`.
- [`rorqual/src/capabilities/web.ts`](../rorqual/src/capabilities/web.ts) — `fetch` y
  `Deno.resolveDns`.
- [`rorqual/src/http.ts`](../rorqual/src/http.ts) — rutas y `Deno.serve`.
- [`rorqual/src/sse.ts`](../rorqual/src/sse.ts) — SSE, heartbeat y presupuesto de bytes.
- [`stroma/packages/core/src/runtime/context.ts`](../stroma/packages/core/src/runtime/context.ts) —
  `Context` y fibers.
- [`stroma/packages/core/src/runtime/effect.ts`](../stroma/packages/core/src/runtime/effect.ts) —
  efectos revertibles y scopes.
- [`stroma/packages/core/src/loader/loader.ts`](../stroma/packages/core/src/loader/loader.ts) —
  loader y `Deno.cwd`.
- [`deno.json`](../deno.json) — workspace, imports y tareas.
