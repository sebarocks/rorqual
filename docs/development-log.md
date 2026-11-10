# Log de desarrollo de Stroma y Rorqual

Registro de lo construido y, sobre todo, de las decisiones de diseño: qué se decidió, qué
alternativas había y qué consecuencias tiene cada una. La tesis, el modelo y el estado actual están
en [`docs/tesis-stroma-rorqual.md`](tesis-stroma-rorqual.md); este archivo es su memoria de
ejecución.

## Estado

| Fase / etapa     | Alcance                         | Estado   | Tests                       |
| ---------------- | ------------------------------- | -------- | --------------------------- |
| 1                | Context y efectos revertibles   | cerrada  | 19                          |
| 2                | Dependencias y componentes      | cerrada  | 31 (50 en total)            |
| 3                | Lifecycle reactivo              | cerrada  | 24 (74 en total)            |
| 4                | Loader declarativo              | cerrada  | 26 (100 en total)           |
| 5                | Agent harness mínimo            | cerrada  | 10 (110 en total)           |
| 5.1              | Harness interactivo local       | cerrada  | 19 (129 en total)           |
| 5.2              | API interactiva HTTP/SSE        | cerrada  | 31 (160 en total)           |
| 5.3              | Cliente Web mínimo              | cerrada  | 23 (183 en total)           |
| 6.0              | Modos de evento y tools         | cerrada  | 23 (206 en total)           |
| 6.1              | `fs` de solo lectura            | cerrada  | 43 (249 en total)           |
| 6.2              | `approval`                      | cerrada  | 17 (266 en total)           |
| 6.3              | `shell`                         | cerrada  | 35 (301 en total)           |
| 6.4              | `web`                           | cerrada  | 67 (368 en total)           |
| 6.5              | Intercepción y reversibilidad   | cerrada  | 33 (401 en total)           |
| Portabilidad 0–3 | Plataformas Deno, Node y Bun    | cerrada  | 7 (408 en total) + contrato |
| 7                | Autoextensión                   | retirada | 21 (429 en total)           |
| —                | Replay (M7)                     | cerrada  | 15 (444 en total)           |
| 8                | Confianza (M5, M4 y M3)         | cerrada  | 45 (489 en total)           |
| —                | Conversación (M2 v3, M1, M6)    | cerrada  | 23 (512 en total)           |
| 9                | Contexto (M8 y M9)              | cerrada  | 41 (553 en total)           |
| 10               | Escritura (M10 y M10b)          | cerrada  | 31 (584 en total)           |
| 11               | Cliente MCP (M12)               | cerrada  | 66 (650 en total)           |
| 12               | Lanzador (M15)                  | cerrada  | 52 (702 en total)           |
| 13               | Perfiles (M13)                  | cerrada  | 73 (775 en total)           |
| —                | Modo `ask` (D147)               | cerrada  | 5 (780 en total)            |
| 14               | Artefactos de perfil (M14)      | cerrada  | 45 (825 en total)           |
| 15               | Despliegue de extensiones (M16) | en curso | −27 (798 en total)          |

> Los totales de la columna «Tests» son el histórico de cada fase. **D116** retiró 10 pruebas de
> `web`; el ciclo de mejoras abrió con el replay (M7, 444) y cada etapa sumó las suyas: 489 la
> confianza, 512 la conversación, 553 el contexto, 584 la escritura, 650 el cliente MCP, 702 el
> lanzador y 775 los perfiles. La suite vigente es **825**: el modo `ask` (D147) cerró en 780, M14.1
> (D148) añadió el ámbito y el intent del índice, M14.2 (D118) la validación del `intent`, M14.3
> (S1/S5) el montaje por sesión de las declaraciones del perfil, M14.4 (I5/I6) la generación en la
> cabecera, M14.5 la copia de la declaración por generación, M14.6 la instalación de perfil con su
> aprobación durable, M14.7 el modo `profile` que la pregunta por terminal, M14.8 el descriptor de
> publicación con su rango de harness, M14.9 la retirada de un artefacto del perfil, M14.10 el
> formato `source`/`bundle` con su procedencia, M14.11 el mapeo generación→conjunto, M14.12 la
> reproducción desde el snapshot archivado, M14.13 la recarga explícita y M14.14 el cierre con D155:
> el kit de conformidad y el cargador de desarrollo quedan fuera del plan. **M16.1** retiró la
> autoextensión de sesión, la generación y el snapshot: se borraron las pruebas de ese régimen y se
> reescribieron las del host de perfil, así que la suite vigente es **798**.

`deno fmt` / `deno lint` / `deno task check` limpios y `deno test` en verde.

## Convenciones

- Cada decisión tiene un identificador estable (`D1`, `D2`, …) para poder referenciarla desde fases
  posteriores.
- Una decisión **cerrada** significa que ya está implementada y probada. Una decisión **abierta**
  significa que hay comportamiento implementado pero conviene confirmarlo o revisarlo; se documenta
  explícitamente el estado actual para no perderlo.
- Las desviaciones respecto al paper **y a la tesis** (`tesis-stroma-rorqual.md`) se marcan como
  tales, con lo que habría que hacer para volver a ellos.
- Los cambios del plan no viajan en el mismo commit que la implementación que los motivó: si la
  implementación se desvía, primero se registra aquí la desviación y el plan se corrige después, por
  separado.
- Lo que se decide no resolver todavía se registra en **Deuda diferida (P8)** con un identificador
  (`P8.1`, `P8.2`, …) para poder referenciarlo más adelante.

---

## Fase 1 — Context y efectos revertibles

### Resumen

Paquete `@stroma/core` en `stroma/packages/core`:

| Archivo                  | Responsabilidad                                                                   |
| ------------------------ | --------------------------------------------------------------------------------- |
| `src/runtime/context.ts` | Context raíz y derivados por cadena de prototipos; delega los efectos en su fiber |
| `src/runtime/fiber.ts`   | Fiber: identidad, acumulador de inversos, `effect()`, `await()`, `dispose()`      |
| `src/runtime/effect.ts`  | Tipos de efecto, `EffectStack`, `EffectScope`, `PendingSet`, `ErrorLog`           |
| `src/runtime/errors.ts`  | `StromaError` con `code` estable                                                  |
| `src/runtime/utils.ts`   | Guardas de tipo y utilidades                                                      |

Semántica conseguida:

- **Atribución automática**: cualquier efecto instalado por cualquier `Context` derivado aterriza en
  el acumulador de su propia fiber.
- **LIFO con sub-scope**: el acumulador de la fiber guarda _una entrada por scope_ de `ctx.effect`;
  los inversos de un scope se revierten en LIFO cuando se ejecuta su entrada. El scope se registra
  al crearse, así que un efecto anidado revierte antes que el efecto que lo contiene (tercer bullet
  de la regla de orden del paper) y las entradas hermanas revierten en orden inverso de registro
  (cuarto bullet).
- **Idempotencia** por memoización del teardown y lista consumida destructivamente.
- **Drenaje por etapas** del `EffectIterator` con comprobación de epoch antes de pedir cada etapa.
  La etapa que ya estaba en vuelo se conserva: su efecto ocurrió y debe poder revertirse.
- **Errores recolectados**: ningún inverso se omite porque otro falle; `dispose()` devuelve
  `{ errors, settled }`.
- **Reentrancia**: el drenaje continúa hasta que acumulador y pendientes están vacíos, así que un
  disposer puede instalar efectos nuevos sin fugas ni desorden.

### Decisiones

**D1 · Estructura de paquetes.** `stroma/` agrupa los paquetes del runtime (`stroma/packages/*`) y
`rorqual/` es el paquete del harness. Deno 2.9 **no admite workspaces anidados** (el campo
`workspace` solo vale en el `deno.json` raíz), así que la raíz lista los miembros con un glob y
`stroma/` queda como carpeta de agrupación sin `deno.json` propio.

**D2 · Acumulador único por fiber con sub-scope.** El acumulador de la fiber contiene una entrada
por `ctx.effect`, y cada scope posee sus propios inversos. Es la forma de cumplir a la vez la regla
"revertir estrictamente en orden inverso de registro" entre entradas hermanas y "el efecto anidado
revierte antes que el que lo contiene".

**D3 · `ctx.effect` y el runner aceptan más formas que el paper.** Además de
`void | Effect | Promise<...>`, aceptan iterables y generadores. Es un superconjunto del
`EffectSetup` del paper, y es lo que permite compartir un único runner entre `ctx.effect` y el
drenaje del iterator de `apply` (Fase 2).

**D4 · Factory en lugar de constructor.** `Context.create()` en lugar de `new Context()`, para poder
construir el contexto raíz y su fiber mutuamente referenciados y envolver el raíz en su proxy (D6).

**D5 · Desviación: `fiber.dispose()` devolvía `Promise<TeardownResult>`.** El paper declara
`dispose(): Promise<void>`. Se devolvía el resultado de teardown para poder observar los errores
recolectados sin depender de eventos de lifecycle, que no existían hasta la Fase 3. **Cerrada por
D33**: con los eventos de lifecycle, `dispose()` vuelve a `Promise<void>` y el `TeardownResult` se
publica por `internal/dispose`.

**D6 · El epoch es un token reemplazable, expuesto como `_epoch()` / `_setEpoch()`.** El paper dice
que el epoch no es API pública. Se expone con prefijo `_` porque en la Fase 1 no hay proveedores que
lo muevan y los tests necesitan provocar el cambio de epoch para verificar la cancelación del
drenaje. La Fase 3 lo deriva de los proveedores resueltos.

**D7 · El drenaje no cierra el iterador.** No se llama a `iterator.return()` al cancelar. Cerrar el
generador dispararía sus bloques `finally`, que son código de etapas que no llegaron a completarse,
y el paper pide justamente que esas etapas no se ejecuten ni reviertan.

### Validación

19 tests: 5 de Context (cadena de prototipos, atribución, estado tras el teardown) y 14 de Efectos,
que cubren las diez invariantes del grupo **Efectos** del paper.

---

## Fase 2 — Dependencias y componentes

### Resumen

| Archivo                    | Responsabilidad                                                                                     |
| -------------------------- | --------------------------------------------------------------------------------------------------- |
| `src/runtime/services.ts`  | `Services` (mapa base vacío) y `DependencyKey`                                                      |
| `src/runtime/component.ts` | `Component` y `ComponentInstaller`                                                                  |
| `src/runtime/registry.ts`  | Tabla de dependencias: un proveedor por key, inserción atómica, `resolve`, tracking de consumidores |
| `src/runtime/symbols.ts`   | `REGISTRY`, clave interna del registro que se hereda por la cadena de prototipos                    |
| `src/runtime/context.ts`   | Handler del proxy y acceso reflexivo: `get`, `set`, `provide`, `use`                                |
| `src/runtime/fiber.ts`     | Resolución de dependencias, activación, acceso mediado y confinamiento                              |

Semántica conseguida:

- **Mapa tipado único**: `interface Context extends Services`, así que `inject`, `provide` y el
  acceso mediado (`ctx.counter`) comparten el mismo nombre y el mismo tipo. Stroma no conoce ninguna
  key de dominio; las aplicaciones aumentan `Services` por declaration merging.
- **Acceso reflexivo** (`get`, `set`, `provide`, `effect`, `use`) y **acceso mediado**
  (`ctx.counter`) sobre un único objeto Context.
- **Activación**: `PENDING → LOADING → ACTIVE` cuando todas las dependencias requeridas están
  resueltas. Publicar una key notifica a sus consumidores, así que un componente inactivo se activa
  cuando aparece su dependencia, y la activación se propaga en cadena.
- **Conflictos atómicos**: `Registry.insert` lanza antes de mutar la tabla. Si el conflicto ocurre
  durante la activación, se revierten las etapas completadas y la fiber queda `PENDING`, sin efectos
  parciales y sin quedar declarada `ACTIVE`.
- **`provide` es un efecto**: se atribuye automáticamente a la fiber que lo invoca y se revierte en
  su teardown, de modo que descargar un componente retira su publicación.
- **`check` por consumidor**: una dependencia cuyo `check` falla al resolverse se trata como ausente
  para ese consumidor (y un `check` que lanza también).

### Decisiones

**D8 · Acceso mediado con la semántica de Cordis (walk por la cadena de fibers).** La primera
implementación era más estricta: cada fiber leía solo su propia resolución. Se cambió a la semántica
de Cordis, donde el acceso mediado recorre la cadena de fibers padre y devuelve el valor de la
primera que lo aporte en su `store`; una key declarada por alguna fiber de la cadena pero sin
resolver produce error de acceso inactivo, y solo si ninguna la aporta el acceso es no declarado.

Consecuencia que hay que tener presente: **`inject` decide la activación y el fallo rápido, no la
visibilidad.** El recorrido llega hasta el fiber raíz, y el `store` del raíz incluye lo que el raíz
publica, así que un componente ve también los servicios que publica un ancestro aunque no los
declare. Lo que sí sigue siendo inaccesible es una key que no aporte ninguna fiber de la cadena, por
ejemplo la que publica un componente hermano. Ambos casos están cubiertos por tests.

**D9 · Las fibras de infraestructura no están confinadas.** Una fiber sin componente (el contexto
raíz y los contextos de `ctx.derive()`) no puede declarar `inject`, así que puede publicar cualquier
key y su acceso mediado lee del registro sin comprobación estricta. Es el equivalente al "fiber-less
def site keeps unchecked root access" de Cordis y es lo que hace utilizable el contexto raíz. El
confinamiento es una regla de los componentes. D18 precisa después qué es lo que no se comprueba: el
lifecycle del proveedor, no la existencia de la key.

**D10 · `ctx.set` y `ctx.provide` sí están confinados a `provide`.** El paper lo pide de forma
explícita ("Restringir `ctx.set` a las keys declaradas en `provide`", y "Un componente solo puede
publicar keys incluidas en `provide`"). `set` no recorre la cadena: exige que la key la publique
esta misma fiber. Las fibras de infraestructura están exentas, pero tampoco pueden escribir keys de
otra fiber.

**D11 · `await()` no propaga el fallo de activación.** El fallo queda observable en `state` y
`errors`. Cordis sí lo lanza desde `await()`, pero un `await()` que rechaza en un flujo
fire-and-forget se convierte fácilmente en un unhandled rejection, y aquí el fallo de activación es
un estado legítimo (`PENDING`), no una excepción del que espera.

**D12 · `fiber.unresolved` como diagnóstico.** Lista las keys requeridas que todavía no están
resueltas. Es hoy la forma de observar por qué una fiber permanece inactiva, incluido el caso del
ciclo de dependencias requeridas, que el paper exige que permanezca `PENDING` y sea diagnosticable.
La Fase 3 lo enriquecerá con un diagnóstico con contexto.

**D13 · Criterio único de disponibilidad: el proveedor debe estar `ACTIVE`.** Antes había dos
criterios que no coincidían: `_refresh` aceptaba cualquier publicación y `Registry.resolve(strict)`
exigía `ACTIVE`. Consecuencia observable: durante una activación en cadena, `ctx.counter` funcionaba
y `ctx.get("counter")` devolvía `undefined` dentro del mismo `apply`. Ahora los dos usan
`isAvailable`. Como el proveedor publica durante su `apply`, cuando todavía está `LOADING`, la
corrección exige además que notifique las keys que publicó al alcanzar `ACTIVE`. Es el criterio del
paper: "dependencia declarada y activa" (líneas 544-555) y "el proveedor debe dejar de estar
disponible para nuevas activaciones antes de ejecutar sus propios inversos" (línea 511). Alternativa
descartada: relajar `Registry.resolve`, que habría contradicho el paper y el contrato de `ctx.get`.

**D14 · `#inertia` se publica antes de arrancar la transición.** La asignación
`this.#inertia = this.#activate()...` ocurría después del prefijo sincrónico de `#activate`, así que
una notificación disparada desde dentro de `apply` reentraba con `#inertia` todavía en `undefined`:
arrancaba una segunda transición y la asignación externa sobrescribía a la primera, de modo que el
`finally` de la segunda limpiaba `#inertia` mientras la primera seguía viva. El síntoma era un
segundo `apply`, un `PROVIDER_CONFLICT` espurio y un `await()` que podía volver antes de tiempo.
Ahora `#transition` publica una puerta como `#inertia` antes de invocar `#activate` y solo la limpia
si sigue siendo la suya. El cambio de epoch que llega durante la transición se sigue descartando:
eso es `inertia`, y es Fase 3.

**D15 · `dispose()` espera la transición en vuelo.** El teardown drenaba el acumulador sin esperar a
`#inertia`: el drenaje revertía un scope vacío y terminaba, y después la activación retomaba,
instalaba sus efectos y volvía a declarar `ACTIVE` una fiber ya `DISPOSED`. Ahora el teardown espera
a que la transición se asiente antes de drenar.

**D16 · `await()` re-comprueba tras el settle.** Comprobaba `#inertia` una sola vez, antes de
`pending.settle()`; una transición arrancada durante el settle no se esperaba. El bucle ahora vuelve
a comprobar. Es una corrección defensiva: no se encontró un caso determinista que la dispare, pero
el contrato de `await()` es "esperar el asentamiento de la fiber".

**D17 · El sink es el canal único de errores de teardown.** `EffectStack.drain` devolvía una lista
de errores que `#teardown` ignoraba y que además era incompleta: los errores de un
`scope.teardown()` anidado se reportan al sink pero no se devuelven desde `drain`. Ahora `drain`
devuelve `void` y la única lectura es `ErrorLog`.

**Correcciones menores.** `Fiber.unresolved` ahora documenta la tercera causa de `PENDING` (una
activación fallida, observable en `errors`), e `isSpecialName` usa `/^\d+$/` en lugar de
`String(parseInt(name)) === name`, que dejaba pasar `"01"` o `"1e3"` como keys de servicio.

### Huecos conocidos (los cerró la Fase 3)

Los tres huecos que se registraron aquí al cerrar la Fase 2 los cubre la Fase 3:

- **Sin desactivación ni reload** → lo cierran D20 y D21: perder una dependencia o cambiar de
  proveedor descarga la fiber y la vuelve a cargar. Queda fuera el orden "el proveedor se retira
  después de sus consumidores", que pasa a **Huecos conocidos** de la Fase 3.
- **Sin encadenamiento (`inertia`)** → lo cierra D20: la transición en vuelo re-evalúa el epoch al
  terminar y encadena la contraria, así que un cambio durante una transición ya no se pierde. El
  caso concreto que fallaba (inyectar una key que la propia fiber publica) lo cierra además D25.
- **Estados** → `FAILED` se implementa (D22/D23). La descarga en cascada de un contexto padre a sus
  hijos sigue sin implementarse: el paper la atribuye a que la retirada de una fiber es un efecto de
  su padre, y en Stroma la vida de una fiber no está atada al `dispose` de su padre. Es material de
  la Fase 4 (loader de componentes hijos).

### Validación

31 tests nuevos (18 de dependencias y componentes, 13 de confinamiento), 50 en total. El desglose
original de este log decía "14 y 12"; el recuento real de la Fase 2 era 15 y 11, esta revisión
añadió tres tests de regresión (el consumidor que espera al proveedor activo, D13; la notificación
reentrante que no duplica la transición, D14; y la descarga durante una activación en vuelo, D15) y
el cierre de P8 añade dos más de acceso mediado en una fiber de infraestructura (D18).

### Deuda diferida (P8)

Sin entradas abiertas. P8.1 y P8.2 se cierran en el runtime (D18 y D19) y P8.3 se cierra al abrir la
Fase 3 (D20-D26). El resto de P8 — `FAILED` sin usar, la descarga en cascada de un padre a sus
hijos, el orden "consumidores antes que proveedores" y el `inertia` real — se cubrió en la Fase 3 o
quedó en sus **Huecos conocidos**.

**D18 · El acceso mediado de una fiber de infraestructura distingue la key ausente.** `_read` de una
fiber sin componente consultaba el registro con `resolve(name, false)`, así que devolvía `undefined`
tanto para una key retirada como para una que nunca existió, y el contexto raíz nunca producía
`UNDECLARED_ACCESS`: un error de tecleo se propagaba como un `undefined` silencioso. Ahora la
lectura comprueba la existencia y lanza `UNDECLARED_ACCESS` si el registro no conoce la key; si la
conoce, devuelve el valor sin comprobar el lifecycle del proveedor. Se conserva, por tanto, la parte
de D9 que hace utilizable el contexto raíz (no exigir `ACTIVE`) y se cierra la que era un agujero
(la key invisible).

La alternativa era un código distinto para "key retirada" frente a "key inexistente". Se descarta:
el paper enumera tres resultados para el acceso mediado —declarada y activa, declarada pero no
activa, y no declarada (líneas 544-555)— y una key retirada ya no la declara nadie, así que un
cuarto código inventaría una distinción que el registro solo podría sostener guardando lápidas, sin
ningún consumidor que las necesite. La lectura reflexiva (`ctx.get`) sigue sin lanzar, y es la forma
de comprobar ausencia de manera explícita.

**D19 · `Fiber.state` y `Fiber.uid` son de solo lectura.** Eran campos públicos mutables porque
`#teardown` necesita escribir `DISPOSED` y `null`, y el tipo no distinguía el punto de vista interno
del externo. Ahora son campos privados con getters, así que el paper (líneas 458 y 466) se cumple
sin cambiar el comportamiento. Cierra P8.2 antes del momento que este log le había asignado (el
congelamiento de la API al cerrar la Fase 3): el cambio es mecánico y no depende de la
desactivación, así que no había razón para esperar. Nota: Cordis expone `state` como campo público
mutable, así que acá se sigue al paper y no al código de referencia.

**P8.3 · `Fiber.restart()` y `Fiber.update()` — cerrada al abrir la Fase 3.** El paper los declara
en la interfaz (líneas 469-470) y el hueco era de tipos, no de ejecución: dependían del ejecutor de
transiciones, que no existía. Se implementaron junto con él (D20-D26).

La referencia de cómo se resuelve está en Cordis, y el hallazgo importante es que **no los
implementa como primitivas de lifecycle**: son dos envoltorios sobre el epoch que ya existe.
`restart()` fuerza `_setEpoch(INACTIVE)`, recalcula la resolución con `_refresh()` y espera el
asentamiento con `await()`; `update(config)` valida la config, la pasa por un evento
`internal/update` que puede vetar el reinicio, limpia `_error` y llama a `restart()`
(`research/cordis/packages/core/src/fiber.ts`, líneas 470-496).

Lo que lo sostiene son tres piezas, que son las tres que la Fase 3 implementó como D20-D22:

- **`_unload` no terminal, separado del sello terminal.** En Cordis el drenaje (`_unload`,
  línea 439) no retira la fiber: lo terminal (`uid = null`, retirada del registro) vive en el
  inverso de `dispose`, que es un efecto registrado en la fiber padre. En Stroma `#teardown` mezcla
  el drenaje con el sello (`#sealed`, `uid = null`, `DISPOSED`), y por eso `restart()` no podía
  reutilizarlo: lo separa D21.
- **El ping-pong `_reload`/`_unload`.** Cada transición re-lee el epoch al terminar: si no se movió,
  limpia `inertia` (convergió); si se movió, encadena la transición contraria en vez de perderse
  (líneas 417-460). Funciona porque `_setEpoch` (línea 399) graba el epoch **antes** de mirar
  `inertia`, así que el último escritor gana y la transición en vuelo solo tiene que mirar al
  terminar. Era exactamente el hueco que declaraba **Huecos conocidos**: es D20.
- **Estado derivado.** `_getState()` (línea 348) calcula `DISPOSED`/`FAILED`/`ACTIVE`/`PENDING`
  desde `uid`, `_error` y el epoch; `LOADING` y `UNLOADING` son los únicos transitorios y los
  publica el callback de `_updateState`, que además aprovecha el cruce del límite `ACTIVE` para
  notificar a los consumidores (el equivalente de D13, pero dirigido por el estado en vez de por el
  código de activación).

Las dos consecuencias de diseño que este log dejó anotadas para decidir en la Fase 3 se decidieron
al implementarla, y en los dos casos Stroma se separa de Cordis:

- **Fallo de activación**: Cordis lo marca `FAILED`; Stroma lo deja `PENDING` y reacciona (D23).
- **La deferencia del callback**: Cordis no necesita el arreglo de D14 porque hace
  `await Promise.resolve()` antes de invocar el callback del componente. Stroma la adopta (D24), así
  que D14 queda reemplazada.

---

## Fase 3 — Lifecycle reactivo

### Resumen

| Archivo                | Responsabilidad                                                                                     |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `src/runtime/fiber.ts` | Ejecutor de transiciones: `#reload`/`#unload` en ping-pong, estado derivado, `restart()`/`update()` |
| `tests/lifecycle/`     | Descarga por pérdida de dependencia, cambio de proveedor, `restart`, `update` y `FAILED`            |

Semántica conseguida:

- **Un único escritor por fiber**: como mucho hay una transición en vuelo (`#inertia`). El epoch se
  graba antes de mirar `#inertia`, así que el último cambio gana y la transición en curso lo detecta
  al terminar.
- **Ping-pong**: `#reload` y `#unload` re-leen el epoch al terminar. Si no cambió, limpian
  `#inertia` y convergen; si cambió, encadenan la transición contraria. Un cambio que llega durante
  una transición ya no se pierde.
- **Descarga sin retirada**: `#unload` revierte los efectos, deja de publicar y conserva el `uid`,
  así que el epoch puede volver a activar la fiber. El sello terminal sigue en `dispose()`.
- **Descarga reactiva**: perder una dependencia o cambiar de proveedor descarga la fiber, y una
  resolución que vuelve a satisfacerse la recarga (`apply` corre una vez por resolución).
- **Reversibilidad acotada a las aristas requeridas**: una key de `optional` se resuelve al
  activarse, pero no compone el epoch, así que un ciclo con una arista opcional converge en vez de
  oscilar.
- **El proveedor se retira después de sus consumidores**: el inverso de `provide` espera el
  asentamiento de los consumidores antes de borrar su propia entrada del `store`.
- **Un cambio en vuelo sobrevive a una activación fallida**: el fallo no pisa la resolución nueva,
  así que la fiber reintenta en vez de quedarse pendiente.
- **`LOADING` y `UNLOADING`** son los únicos estados transitorios; el resto se deriva de `uid`, el
  fallo y el epoch.
- **`FAILED`** lo produce una descarga cuyos inversos fallan. Bloquea las transiciones siguientes:
  la salida es `restart()` o `update()`.
- **`restart()` y `update()`** son envoltorios del epoch, no primitivas nuevas.
- **Eventos de lifecycle**: el runtime publica `internal/*` por un bus único del árbol. `on` es un
  efecto mediado (se retira con la fiber), `emit` es sincrónico y `bail` es asíncrono y vetable.
- **Descarga en cascada**: la vida de un hijo está atada a la de su padre, así que retirar el padre
  retira a sus hijos y un reload del padre los recrea.

### Decisiones

**D20 · El ejecutor son dos transiciones en ping-pong sobre el epoch.** `#reload` y `#unload`
capturan el epoch con el que arrancan y, al terminar, lo comparan: si sigue igual limpian `#inertia`
(la transición convergió); si cambió encadenan la contraria. Como `_setEpoch` graba el epoch antes
de comprobar `#inertia`, el cambio nunca se pierde y no hace falta abortar la transición en vuelo.
La transición es `#reload` cuando pasa de inactivo a activo, y `#unload` en cualquier otro cambio
(descarga, o cambio de un epoch activo a otro, que es lo que produce un cambio de proveedor). Cordis
usa la misma estructura (`research/cordis/packages/core/src/fiber.ts:399-460`).

**D21 · `#unload` no es terminal.** Drena el acumulador, vacía `#store` y `#published`, y conserva
el `uid`, `#resolved` y `#sealed`. El sello (`#sealed`, `uid = null`, `DISPOSED`) se queda en
`#teardown`, que además espera a la transición en vuelo. Sin esta separación, `restart()` tendría
que duplicar el drenaje o reutilizar un teardown que mata la fiber.

**D22 · El estado se publica en un único punto y se deriva en reposo.** `#restState()` calcula
`DISPOSED`/`FAILED`/`ACTIVE`/`PENDING` desde el `uid`, el fallo y el epoch; `#setState` publica ese
valor o el transitorio que le pide una transición, y notifica a los consumidores cuando la fiber
cruza el límite `ACTIVE` (en ambos sentidos). Eso generaliza la notificación que D13 hacía a mano al
final de la activación, y es lo que hace que retirar una publicación se note igual que publicarla.

**D23 · Una activación fallida queda `PENDING`; `FAILED` se reserva a la descarga que no pudo
revertir.** El paper dice que la fiber queda `PENDING` "si el teardown se asentó con errores
recuperables" y `FAILED` "si el runtime no puede establecer un estado consistente" (líneas 536-538).
Una activación que falla revierte sus etapas y deja el estado consistente, así que es recuperable:
`PENDING`, y vuelve a intentarlo cuando la resolución cambie (es lo que ya sostenía D11). `FAILED`
queda para una `#unload` cuyos inversos fallaron, donde el runtime ya no puede afirmar que los
efectos se revirtieron. Una fiber `FAILED` congela su epoch y no reacciona a cambios de dependencia.

**Desviación de Cordis**: Cordis marca `FAILED` el fallo de activación y `_setEpoch` sale temprano
si hay `_error`, de modo que la única salida es `update()`. Se sigue al paper y no al código de
referencia: para un harness es peor que un componente que depende de algo que todavía no está quede
muerto hasta que alguien recuerde llamar a `update()`. Volver a Cordis es quitar el
`#epoch = INACTIVE` del fallo de `#reload` y marcar el fallo.

**D24 · El callback del componente corre fuera del prefijo sincrónico.** `#reload` hace
`await Promise.resolve()` antes de invocar `apply`, como Cordis. Cuando el componente instala
efectos y notifica a sus consumidores, `#inertia` ya está publicado, así que la reentrada no puede
arrancar una segunda transición: **D24 reemplaza el truco de D14** (publicar una puerta como
`#inertia` antes del prefijo), que parcheaba el síntoma. La invariante de D14 se conserva y su test
sigue en pie.

**D25 · Las publicaciones propias no entran en el epoch.** `_refresh` ignora las dependencias cuyo
proveedor es esta misma fiber: las ve por su propio `store`, que es lo que pide el paper ("la
resolución debe usar el store interno de la fiber", línea 557). Sin esto, publicar una key que la
fiber inyecta la hacía oscilar, porque al activarse la key quedaba disponible (el epoch cambiaba) y
al descargarse volvía a desaparecer. Una self-dependencia **requerida** sigue siendo un ciclo: queda
`PENDING` y diagnosticable, porque un proveedor necesita estar activo para estar disponible.

**D26 · `restart()` y `update()` no añaden primitivas.** `restart()` es "limpia el fallo, fuerza
`_setEpoch(INACTIVE)`, recalcula con `_refresh()` y espera con `await()`"; `update(config)` asigna
la config y delega en `restart()`. Es además la salida explícita de `FAILED`. **Desviación de
Cordis**: no valida la config (Standard Schema) ni pasa por un evento `internal/update` vetable,
porque esas dos capas no existen todavía en Stroma.

**D27 · Las dependencias opcionales no componen el epoch.** El epoch solo concatena la identidad de
los proveedores de las keys de `inject`; una key de `optional` se resuelve en el `store` cuando está
presente al activarse, pero su aparición o desaparición no dispara una transición. Es lo que cierra
la oscilación: en un ciclo con una arista opcional, activarse vuelve disponible la key que la propia
fiber consume, así que incluirla en el epoch no tiene punto fijo. La fiber se activa, el epoch
cambia, se descarga, retira su publicación, cambia el epoch del otro extremo, y el ciclo se repite
en microtasks sin que `await()` vuelva. Es además la semántica de Cordis, que solo notifica a un
consumidor por una key que declara en `inject` (`research/cordis/packages/core/src/reflect.ts`,
`notify`). Stroma se alinea del todo: solo `inject` hace consumidora a la fiber, así que una key de
`optional` ni siquiera la notifica. Notificarla no podría provocar una transición (su epoch no la
incluye) y, con D28, sí podría cerrar un ciclo de espera mutua.

**D28 · El proveedor se retira después de sus consumidores.** El inverso de `provide` (`_retract`)
retira la entrada del registro, notifica a los consumidores y espera su asentamiento antes de borrar
su propia entrada del `store`. Cierra la mitad que faltaba del orden del paper (línea 511): el
proveedor ya salía de `ACTIVE` antes de drenar (y `ACTIVE` es el criterio de disponibilidad), pero
no esperaba a nadie. Un consumidor fallido también se asienta, así que no bloquea indefinidamente al
proveedor. `Consumer` gana `await()` para que el proveedor pueda esperar.

La espera es solo sobre consumidores **requeridos** (D27). Un sondeo lo confirmó: con A que requiere
`pad` y depende opcionalmente de `greeting`, y B que requiere `counter` (de A) y publica `greeting`,
retirar el proveedor de `pad` descargaba A (no terminal), A retiraba `counter`, B se descargaba y
retiraba `greeting`, y entonces B esperaba a A mientras A esperaba a B: bloqueo mutuo, con
`await stopPad()` sin resolverse nunca. Un consumidor opcional no se descarga por esa key —no está
en su epoch—, así que esperarlo no aporta nada y sí cierra el ciclo. Los ciclos con todas las
aristas requeridas ni siquiera se activan (quedan `PENDING`), así que la relación de espera entre
fibers activas es acíclica y la espera no puede bloquearse.

**D29 · Un cambio en vuelo sobrevive a una activación fallida.** `#reload` ya no fuerza `INACTIVE` a
ciegas cuando la activación falla: solo lo hace si el epoch sigue siendo el que falló. Si un cambio
llegó durante la activación, se conserva y el encadenamiento `#unload`/`#reload` reintenta con la
resolución nueva, en vez de dejar la fiber `PENDING` hasta la siguiente notificación. El guardo
`this.#epoch === startEpoch` es lo que evita el bucle: una resolución que falla dos veces no se
reintenta sola.

**D30 · `Fiber.config` es de solo lectura.** Era un campo público mutable, así que se podía
reescribir la config sin pasar por `update()` y dejar el `store` y los efectos describiendo una
composición distinta de la declarada. Ahora es un campo privado con getter, y `update()` es la única
vía de cambio. Es la parte mecánica del hueco de configuración, cerrada antes del momento previsto
(el congelamiento de la API al cerrar la fase), igual que D19 hizo con `state` y `uid`; lo que queda
abierto es la validación por esquema y el evento vetable.

**D31 · Bus de eventos único por árbol, fusionado en el `Context`.** `Events` se fusiona en
`Context` (como `Services`), con `on`, `emit` y `bail`. El bus vive en el árbol (símbolo `EVENTS`,
heredado por la cadena de prototipos), no por contexto: `on` registra un observador en el bus y lo
devuelve como efecto de la fiber, así que la suscripción se retira en su teardown y la propia
observabilidad cumple las reglas de composición. `emit` es sincrónico (observación) y `bail`
asíncrono (veto). Un observador que lanza se reporta al log de quien emite y no interrumpe a los
demás ni al lifecycle. Alternativa descartada: bubbling por contexto como Cordis, que añade
recorrido de ancestros sin un consumidor que lo necesite en el MVP. Desviación: los nombres de
evento son `string`; el tipado por mapa de eventos (declaration merging de `Events` con nombres,
como Cordis) queda para cuando Rorqual necesite eventos de dominio.

**D32 · Catálogo `internal/*`.** Seis eventos, con nombres y cargas al estilo de Cordis:

| Evento             | Carga                             | Cubre                                      |
| ------------------ | --------------------------------- | ------------------------------------------ |
| `internal/fiber`   | `(fiber)`                         | inserción de una fiber de componente       |
| `internal/status`  | `(fiber, previous, current)`      | activación, transición, cancelación, fallo |
| `internal/service` | `(name, value \| undefined)`      | publicación y retirada (reemplazo)         |
| `internal/dispose` | `(fiber, result: TeardownResult)` | teardown terminal                          |
| `internal/error`   | `(error)`                         | error recolectado                          |
| `internal/update`  | `(fiber, config)` — **vetable**   | reemplazo de configuración                 |

`internal/status` se publica en `#setState` (el único punto que publica estado), `internal/service`
en `_publish`/`_retract`, `internal/fiber` en `use()`, `internal/dispose` al final de `#teardown` y
`internal/error` en el sink de la fiber, así que todo error de instalación o reversión es observable
por evento además de por `errors`.

**D33 · `dispose()` vuelve a `Promise<void>` (cierra D5).** El `TeardownResult` se publica por
`internal/dispose`, que es la vía de observación que el paper pide (líneas 526-538). Consecuencia:
el evento se emite después de drenar el acumulador, así que un observador registrado en la propia
fiber ya se retiró; el observador debe vivir en un contexto estable (el raíz o un hermano). Los dos
tests de `effect.test.ts` que leían el resultado de `dispose()` pasan a observar el evento.

Los eventos terminales (`internal/status` con `DISPOSED` e `internal/dispose`) se publican con el
`uid` todavía puesto, para que un observador pueda identificar la fiber: sin eso, el log de sesión
de Rorqual no podría nombrar el componente que se retiró. El `uid` se vacía después, así que en
reposo sigue valiendo `DISPOSED` ⟺ `uid === null`.

**D34 · `update()` es vetable por `internal/update`; sin esquema formal.** Opción C: el veto es el
punto de validación de la config del MVP. Un observador que devuelve `false` cancela el reemplazo
(la config y la resolución quedan intactas). La validación por esquema (Standard Schema, como
Cordis) queda para la Fase 8. Cierra la parte de D26 que seguía abierta.

**D35 · La descarga en cascada es un efecto de `use()`.** `use()` registra `() => fiber.dispose()`
como efecto de la fiber padre, así que la vida del hijo queda atada a la del padre: retirar el padre
retira a sus hijos y un reload del padre los recrea al volver a ejecutar `apply`. Como el efecto se
registra después de la entrada del scope de `#reload`, revierte antes que los efectos propios del
padre (LIFO). Cierra el hueco que venía de la Fase 2. En Cordis la retirada del hijo es un efecto
del padre y el loader decide qué efectos registra; Stroma adopta ya el efecto mínimo, y el loader de
la Fase 4 lo reutiliza tal cual.

### Huecos conocidos

Los tres huecos que bloqueaban el cierre de la fase están cerrados: la oscilación de los ciclos con
aristas opcionales (D27), el orden "consumidores antes que proveedores" (D28) y el cambio en vuelo
descartado por una activación fallida (D29). Los tres que quedaban también:

- **Los eventos de lifecycle del paper** existen (D31, D32) y publican el `TeardownResult` (D33).
- **`update()` es vetable** (D34); la validación por esquema queda para la Fase 8.
- **La descarga en cascada** está implementada (D35).

Lo que queda abierto no bloquea la fase:

- **Validación por esquema de la config** (Fase 8). El veto de `internal/update` es el punto de
  validación del MVP.
- **El loader decide qué efectos registra al crear componentes hijos** (Fase 4). La cascada de D35
  es el efecto mínimo; el loader lo reutiliza.
- **`isolate` e `intercept`** siguen sin existir (Fase 8), y con ellos la intercepción de metadata
  sin reload.

### Validación

11 tests en `tests/lifecycle/transitions.test.ts`, 12 en `tests/lifecycle/events.test.ts` y 1 más en
`tests/dependencies/components.test.ts` (74 en total). Los de lifecycle: descarga por pérdida de
dependencia, recarga con un proveedor nuevo de la misma key, `restart`, `update`, `FAILED` por error
de descarga, desbloqueo de `FAILED` con `restart`, congelación del epoch de una fiber `FAILED`,
exigencia de fiber viva en `restart`/`update`, y los tres que cierran los huecos: un ciclo con una
arista opcional converge en vez de oscilar (D27), el proveedor se retira después de sus consumidores
(D28) y un cambio de proveedor durante una activación fallida no se descarta (D29). Además se
ajustaron dos tests: el del acceso mediado del raíz (D18) y el de la notificación reentrante, que se
parte en dos: uno comprueba que publicar una key que la fiber declara opcional no la recarga, y el
otro que una notificación reentrante durante la activación (retirar un proveedor del que depende) no
arranca una segunda transición. El disparador del original —la auto-notificación por una key
opcional— dejó de existir con D27, así que se reapuntó a la notificación reentrante real.

El test del ciclo lleva un guardo en el propio componente para que una oscilación sea un fallo
acotado y no un cuelgue: el bucle vive en microtasks, así que `await()` nunca volvería y ningún
timer llegaría a correr. El helper `until` de `tests/support/helpers.ts` cede microtasks hasta que
se cumple una condición, que es como se observa un punto intermedio de una transición sin timers.

Los tests de eventos cubren: la suscripción como efecto que se retira con la fiber,
`internal/status` en la activación y en el ciclo completo de `restart`, `internal/service` en
publicación y retirada, `internal/fiber` en la inserción (y su ausencia en un contexto de
infraestructura), `internal/error`, el veto de `internal/update` y su ausencia, un observador que
lanza sin interrumpir a los demás ni al lifecycle, la cascada padre→hijos y su recreación en un
reload, que el bus es único por árbol, y que los eventos terminales identifican la fiber con su uid.

---

## Fase 4 — Loader declarativo

### Resumen

Paquete `@stroma/core`, carpeta `src/loader/`:

| Archivo                  | Responsabilidad                                                                 |
| ------------------------ | ------------------------------------------------------------------------------- |
| `configuration.ts`       | `ComponentEntry`, `Configuration` versionada, validación y parseo/serialización |
| `normalize-component.ts` | Normaliza las formas de módulo (componente, `component`, `default`, fábrica)    |
| `import-component.ts`    | `ModuleImporter` inyectable y `importComponent`                                 |
| `reconcile.ts`           | `diffEntries`: el cambio mínimo entre dos configuraciones                       |
| `loader.ts`              | `Loader`: importación previa, aplicación por fases, asentamiento y reversión    |

Semántica conseguida:

- **Configuración como fuente de verdad**: el loader mantiene las entradas comprometidas y
  reconcilia las fibers activas con ellas. `reconcile(entries)` devuelve un reporte
  (`added`/`removed`/`updated`/`failed`) y deja `entries` describiendo lo que realmente corre.
- **Cambio mínimo**: la identidad es `id`; `disabled` gana sobre `url` y `config`, y `url` gana
  sobre `config`. Una entrada sin cambios no se toca, así que su fiber no se reinicia.
- **Transaccional por entrada**: primero importa todo lo nuevo (una entrada que no puede importarse
  no destruye la fiber anterior), después retira lo que desaparece o se reemplaza —liberando las
  keys antes de crear proveedores nuevos—, crea lo nuevo, actualiza configuraciones y asienta. Una
  entrada que no alcanza un estado consistente se revierte a su estado anterior.
- **Confluencia**: el asentamiento del lote es un bucle hasta que ninguna fiber cambie de estado,
  así que un lote converge una sola vez por fiber afectada sin importar el orden de creación.
- **Subárbol propio**: el loader posee un contexto derivado, así que los componentes cargados
  cuelgan de él, pueden crear hijos con `ctx.use` y se retiran en cascada; retirar el contexto que
  creó el loader retira la composición entera.
- **Formato versionado**: `Configuration` con `version` y `entries`, con `parseConfiguration` y
  `serializeConfiguration`; la persistencia durable queda diferida.

### Decisiones

**D36 · El loader es un paquete de Stroma con un contexto derivado propio.** `src/loader/` no conoce
ninguna key de dominio, como el resto del runtime. El loader posee `ctx.derive()`, y su vida queda
atada a la del contexto que lo crea mediante un efecto del padre, así que retirar el padre retira la
composición cargada. **Desviación del paper**: `ComponentEntry` no incluye `isolate` ni `intercept`,
porque el runtime todavía no los implementa (Fase 8); los campos desconocidos se conservan al
normalizar para que una configuración escrita para una fase posterior sobreviva a un ciclo de
reconciliación.

**D37 · La identidad de reconciliación es `id` y el cambio mínimo gana.** `diffEntries` compara por
`id` y produce un único cambio por entrada: `disabled` gana sobre `url` y `config` (una entrada
deshabilitada no se activa aunque cambie su módulo), y `url` gana sobre `config` (reemplazar el
módulo ya entrega la configuración nueva). Una entrada sin cambios no produce cambio, que es lo que
hace que reconciliar no reinicie componentes no afectados.

**D38 · Reconciliación transaccional por entrada, con importación previa.** El orden es: importar
todo lo nuevo, retirar lo que desaparece o se reemplaza, crear lo nuevo, actualizar configuraciones
y asentar. Importar antes de tocar el runtime es lo que cumple "una entrada que no puede importarse
no debe destruir la fiber anterior". Retirar antes de crear libera las keys, de modo que un
proveedor nuevo de la misma key no choca con el viejo. Una entrada que no alcanza un estado
consistente se revierte a su estado anterior, y la configuración comprometida refleja lo que
realmente corre. Alternativa descartada: revertir el lote entero ante un fallo, que destruiría el
progreso de entradas que sí eran válidas.

**D39 · El asentamiento del lote es un bucle, no un `await` único.** `fiber.await()` solo espera las
transiciones ya arrancadas. Una activación que publica una key notifica a sus consumidores y les
arranca una transición _después_ de que su propio `await()` haya vuelto, así que una sola pasada
deja fibers en `LOADING`. `#settle` repite pasadas hasta que una pasada completa no cambie ningún
estado y no quede ninguna fiber transitoria. Es lo que hace que un lote converja una sola vez por
fiber afectada sin importar el orden en que se crearon las fibers. Un límite de pasadas convierte
una divergencia en un error acotado en vez de un cuelgue.

**D40 · La consistencia se mide por estado y errores nuevos.** Una entrada es inconsistente si su
fiber quedó `FAILED` (un teardown que no pudo revertir) o `PENDING` con errores nuevos (una
activación que falló, por ejemplo un conflicto de provider). Una `PENDING` sin errores nuevos solo
está esperando una dependencia y no se revierte. Un veto de `internal/update` se detecta comparando
`fiber.config` con la configuración pedida: si no cambió, el reemplazo fue vetado y la entrada
conserva la anterior.

**D41 · El importador recibe la `url` tal como está escrita.** La resolución contra la base la hace
el importador por defecto (`import(resolveUrl(url, base))`), no el loader. Así un importador propio
(un registro en memoria, una política de red) ve la misma `url` que la configuración, y el loader es
testeable sin tocar el sistema de ficheros. El `import()` dinámico de Deno no resuelve una `url`
relativa contra el módulo que llama, así que la base es explícita (por defecto, el directorio de
trabajo).

**D42 · Formato de configuración versionado; persistencia durable diferida.** `Configuration`
(`version` + `entries`) con `parseConfiguration`/`serializeConfiguration` cumple el "formato
versionado" del paper. La escritura atómica a disco (temporal + rename, o log append-only de
intención) que el paper pide para que el agente modifique la configuración en vivo sin corromperla
queda diferida: el MVP mantiene la configuración en memoria y la reconcilia. `config` debe ser
serializable a JSON para persistirse.

**D43 · `deepEqual` estructural para comparar configuraciones.** Primitivos por `Object.is`, arrays
elemento a elemento y objetos planos por clave; cualquier otro objeto se compara por referencia. Es
lo que permite detectar un cambio de `config` sin reemplazar el módulo, y lo que detecta el veto de
`internal/update`.

**D44 · Contrato de retirada: administrativa por defecto, auto-retirada permitida fuera de la propia
activación.** `dispose()` sigue siendo la única API. La retirada es administrativa por defecto: la
ejecuta el loader o el padre por la cascada de D35. Un componente **puede** retirarse a sí mismo con
`ctx.fiber.dispose()`, pero **no debe esperarlo desde dentro de su propia activación** (`apply`):
`#teardown` espera la transición en vuelo, y esperarla desde el código que la está ejecutando es un
ciclo. Es una propiedad del modelo "dispose espera la transición en vuelo", no una desviación:
Cordis lo comparte (`fiber.dispose` es el disposer del efecto del padre y su cleanup hace
`while (this.inertia) await this.inertia`, `research/cordis/packages/core/src/fiber.ts:170-199`),
así que no lo introdujo Stroma. El runtime ya tiene la semántica —`dispose()` es idempotente, retira
publicaciones y el efecto de cascada del padre que vuelve a llamarlo es un no-op—, así que lo que
falta no es runtime sino libro mayor del loader.

Consecuencias decididas, para cuando se implemente la reacción:

- **Auto-retirarse = quitarse de la composición.** El loader marcará la entrada `disabled` en la
  configuración comprometida (paridad con Cordis) y el llamador adopta `loader.entries`. No es un
  evento efímero: si la entrada siguiera viva, un `reconcile` posterior la recrearía, el componente
  volvería a retirarse y habría churn.
- **Detectar la auto-retirada** exige distinguirla de una disposición propia del loader (un flag por
  `id` más un "disposing todo" para `dispose()`), observando `internal/dispose` desde el contexto
  padre del loader.
- **Observabilidad:** `internal/dispose` no distingue la auto-retirada de un dispose administrativo,
  así que hará falta una señal de nivel loader (un evento `loader/*` o un callback en
  `LoaderOptions`).
- **Sin guardo del deadlock:** la restricción es documental, como en Cordis.

El contrato queda fijado aquí; la reacción del loader se difiere.

### Huecos conocidos

Lo que queda abierto no bloquea la fase:

- **Persistencia durable de la configuración** (escritura atómica o log append-only). El formato
  versionado existe; falta el almacenamiento.
- **`isolate` e `intercept`** en `ComponentEntry` (Fase 8).
- **Una entrada `PENDING` cuya dependencia requerida nunca se satisface** no se detecta como
  inconsistente: solo `FAILED` y `PENDING` con errores nuevos lo son. El diagnóstico queda en
  `fiber.unresolved`.
- **El loader no emite eventos propios**; el reporte de `reconcile` es la vía de observación. Los
  eventos de lifecycle de las fibers cargadas sí se publican por el bus del árbol.
- **La reacción del loader a la auto-retirada** queda diferida (D44): el contrato está fijado, pero
  la detección, el marcado `disabled` y la señal de observabilidad no están implementados. Hoy un
  componente que se retire a sí mismo funciona (el runtime ya lo soporta), pero deja el libro mayor
  del loader stale.

### Validación

26 tests: 5 en `tests/loader/configuration.test.ts` (validación de entradas, `id` duplicado, versión
y round-trip del formato), 6 en `tests/loader/normalize.test.ts` (las formas de módulo y la fábrica)
y 15 en `tests/loader/reconcile.test.ts` (100 en total). Los de reconciliación cubren las seis
invariantes del grupo **Loader** del paper: la configuración final determina la composición
quiescente, reconciliar no reinicia componentes no afectados, un lote converge con una sola
transición por fiber afectada, una entrada deshabilitada no mantiene efectos activos, un fallo de
reload conserva la composición anterior, y reemplazar una entrada no descarga el módulo de Deno.
Además: enable/disable/remove, cambio de config sin reemplazar el módulo, veto de `internal/update`,
conflicto de provider, fallo de importación y de activación con reversión, hijos en cascada, `id`
duplicado y `dispose`.

---

## Fase 5 — Agent harness mínimo

### Alcance inicial

- `llm`, `tools` y `session` son servicios tipados por declaration merging en `@stroma/core`.
- `llmProvider`, `toolsProvider` y `memorySessionProvider` publican implementaciones mediante
  Stroma.
- `agentComponent` consume los tres servicios y publica `agent.run(input, { signal })`.
- Cada llamada añade el mensaje de usuario, mensajes del asistente y resultados de tools a la
  sesión. Errores de ejecución de tools se registran como resultados para que el LLM pueda
  recuperarse.
- La interfaz `Llm` es neutral respecto al proveedor: no requiere red ni credenciales. El harness
  pasa las tools disponibles, el historial y el `AbortSignal` a cada completion.

### Decisiones

**D45 · Contrato del LLM inyectable y neutral al proveedor.** La Fase 5 define el contrato de
completion y tool calls, pero no adopta todavía un SDK o protocolo propietario. Esto permite probar
el loop de forma determinista y deja la elección del backend como provider intercambiable.

**D46 · La sesión en memoria es el provider inicial.** Conserva el transcript durante la vida de la
instancia del provider; la persistencia y políticas de truncado quedan fuera del alcance mínimo.

**D47 · El agente es un servicio publicado por un consumidor.** `agentComponent` espera a `llm`,
`tools` y `session` y publica `agent` al activarse. Cada `run` es explícito, recibe cancelación
cooperativa y tiene un límite configurable de turnos para evitar loops ilimitados.

**D48 · El provider LLM real usa el protocolo OpenAI-compatible sin SDK.**
`openAiCompatibleProvider` usa `fetch` nativo, recibe `apiKey`, `model` y un `baseUrl` opcional, y
traduce el contrato neutral de Rorqual al endpoint `/chat/completions`. El `fetch` puede inyectarse
para tests deterministas. Así el harness no queda acoplado a OpenAI y también puede usar gateways
compatibles o servidores locales.

**D49 · Las respuestas del LLM pueden no tener contenido textual.** `LlmResponse.content` es
opcional y nullable, porque una respuesta que solo solicita tools puede devolver `null`. El agent
loop conserva el transcript como `content: ""` para mantener el contrato interno de `Message`.

**D50 · La sesión en memoria acepta un límite de historial.** `memorySessionProvider` puede recibir
`initialMessages` y `maxMessages`; el límite descarta los mensajes más antiguos. La persistencia
durable y el truncado por tokens requieren políticas específicas y quedan fuera de esta fase.

**D51 · `calculate` es la tool de referencia de la Fase 5.** Es una tool pura que evalúa solo
números, operadores aritméticos básicos y paréntesis mediante un parser restringido. No usa `eval`,
no accede a recursos externos y permite probar tool calling real sin introducir todavía las
políticas de la Fase 6.

### Validación

10 tests cubren el loop, el transcript, errores de tools, cancelación, errores del LLM, la
traducción OpenAI-compatible, respuestas con tool calls sin contenido, mensajes assistant/tool,
errores HTTP, la sesión acotada y `calculate`. El ejemplo `examples/agent.ts` recorre una
interacción simulada y `examples/openai-agent.ts` es un smoke test opt-in contra un endpoint real;
ninguno requiere credenciales en CI. `deno test` pasa con 110 tests y `deno task check` pasa.

La prueba contra un proveedor real sigue el patrón opt-in de `research/deepseek-harness`: se ejecuta
manualmente con variables de entorno y no forma parte del conjunto automático. La Fase 5 queda
cerrada; la interactividad se desglosa en las fases 5.1, 5.2 y 5.3; filesystem, web, shell y
approval pertenecen a la Fase 6.

### Plan de interacción

**D52 · La interactividad sigue el modelo plugin-first.** CLI, HTTP/SSE y Web no implementarán
variantes del agent loop ni dependerán de un runtime monolítico paralelo a Stroma. Los componentes
`session-store`, `run-manager` y `events` publicarán las operaciones de sesiones, ejecuciones,
cancelación, locks y eventos; cada transporte las consumirá mediante `inject`.

**D53 · La interactividad se entrega en tres subfases.** La Fase 5.1 implementará primero los
componentes interactivos locales, sesiones aisladas, eventos, cancelación, persistencia JSONL básica
y el plugin CLI. La Fase 5.2 añadirá los plugins HTTP y SSE, con autenticación y límites iniciales.
La Fase 5.3 añadirá un cliente Web externo que consuma esos endpoints. WebSocket completo, replay,
fork y migraciones permanecen en la Fase 8.

**D54 · SSE precede a WebSocket.** SSE cubre la observación servidor-cliente y mantiene simple el
primer transporte de eventos. WebSocket solo se incorporará cuando approval bidireccional, streaming
o control interactivo demuestren que SSE no es suficiente.

**D55 · El bootstrap es la única capa no componible.** El proceso de arranque crea el Context raíz,
carga la configuración e instala la composición inicial con `ctx.use()`. Todo lo que tenga
lifecycle, dependencias, listeners, recursos externos o configuración dinámica debe ser un provider
o componente de Rorqual y quedar sujeto al teardown de Stroma.

---

## Fase 5.1 — Plugins interactivos locales

### Alcance implementado

- `eventsComponent` publica un bus de eventos de harness; los errores de observadores no interrumpen
  la ejecución del agente.
- `sessionStoreComponent` mantiene sesiones independientes, recupera metadata y transcript desde
  JSONL y elimina sus árboles de contexto al retirarse.
- Cada sesión compone su propio `Context.create()` con los providers LLM y tools actuales, su
  Session persistente y `agentComponent`.
- `runManagerComponent` asigna `runId`, mantiene un lock por sesión, rechaza solapamientos y ofrece
  cancelación mediante `AbortController`. Publica inicio, mensajes, tool calls/resultados y estado
  terminal.
- `cliComponent` consume los servicios por `inject`, admite IO inyectable para pruebas y ofrece
  `/new`, `/sessions`, `/use`, `/history`, `/cancel`, `/tools`, `/quit` y `/help`. Las ejecuciones
  no bloquean el lector de comandos, por lo que `/cancel` sigue disponible durante una llamada al
  LLM.
- `examples/cli.ts` compone providers y plugins para ejecutar la CLI contra un endpoint
  OpenAI-compatible.

**D56 · Cada sesión interactiva usa un árbol Stroma raíz propio — desviación abierta.** El plan de
la Fase 5.1 pedía “contextos derivados por sesión”, pero `Context.derive()` hereda el registro del
árbol y Stroma admite un provider por key en ese registro: varias sesiones no pueden publicar cada
una sus propios `session` y `agent` en un mismo árbol derivado. La implementación usa
`Context.create()` por sesión y registra en ese árbol las implementaciones compartidas de LLM/tools
junto con su Session y agent propios. `sessionStore` es dueño explícito de esos árboles y los
descarga en su teardown; el árbol principal sigue componiendo el store, el run manager, los eventos
y la CLI.

La decisión se registra como **desviación, no como diseño deseado**: la solución de fondo es el
aislamiento lógico por namespaces (`isolate`), que el plan ya prevé para la Fase 8 y que aquí queda
diferido como **P8.4**. Camino de vuelta: cuando `isolate` exista, cada sesión podrá ser un contexto
derivado del árbol principal con su propio namespace, y `sessionStore` dejará de crear árboles raíz.
El hallazgo, su verificación y el plan de corrección están en `docs/fase-5.1-revision.md`.

La persistencia recibe una interfaz `SessionFileSystem` con un adapter Deno por defecto. Esto
permite probar serialización y recuperación sin ampliar los permisos del proceso de tests, y deja la
frontera de filesystem inyectable.

**D57 · La composición de una sesión es configuración, no código del store — aprobada, pendiente de
implementar.** `sessionStoreComponent` recibirá `composition?: Component | readonly Component[]` y
montará cada sesión con `ctx.use(component, { id, createdAt })`: el store publica `session` (el
transcript durable) y las dependencias compartidas, y deja de decidir qué es una sesión. Un
`Component` es un descriptor sin estado —el estado vive en el closure de `apply`—, así que la misma
instancia se monta en N árboles y el dato per-sesión viaja por el `config` de `ctx.use`. Sin
factory, sin key de servicio nueva y sin cerrar la puerta al loader (`normalizeComponent`). Corrige
F1 y se implementa en la etapa 5 del plan de corrección.

**D58 · La autoridad del borrado vive en el dueño de las sesiones — cerrada.** El store mantiene una
máquina `idle | running | removing` con leases (`SessionRuns.acquire`/`release`, publicados como key
propia para no ensanchar `SessionStore`); `acquire` y la transición a `removing` son sincrónicos,
así que no hay ventana TOCTOU. `RunManager.removeSession` y el `Set deleting` desaparecieron: el
manager pide el lease y el `active` queda como simple índice de handles para `cancel`/`active`, con
el lease como autoridad. El borrado es transaccional: `rename` del transcript a
`<id>.jsonl.deleting` → `dispose` → `unlink` de la tumba, con vuelta al nombre original si el
`dispose` falla y limpieza de tumbas huérfanas al arrancar. La CLI gana `/delete <id>` y ya no
depende de que el evento terminal llegue: `run.done` reporta el fallo cuando el evento se perdió
(por ejemplo, tras cambiar de sesión con `/use`). Corrige F5 y la etapa 3.

**D59 · Un `.jsonl` ilegible se aparta en cuarentena y nunca impide arrancar — cerrada.**
`restore()` aísla el fallo por archivo: la sesión se omite, el archivo se mueve a
`<id>.jsonl.corrupt` —de forma best-effort y no destructiva, para poder inspeccionarlo o borrarlo a
mano— y se publica `session.corrupt`. El store expone `quarantined()` y la CLI avisa al arrancar,
porque un evento publicado durante la recuperación no lo ve ningún suscriptor todavía. La validación
de `isMessage` cubre ahora los tipos de todos los campos, incluidas las tool calls, pero no exige
coherencia de protocolo (por ejemplo, que un mensaje `tool` traiga `toolCallId`): apartar una sesión
entera por eso sería desproporcionado y el proveedor lo rechazaría de forma visible. La última línea
sin salto se sigue descartando como escritura truncada, que es el caso real de un `kill` a mitad de
`append`. La ventana TOCTOU entre `listFiles` y `readTextFile` se cierra en el puerto:
`readTextFile` devuelve `undefined` cuando el archivo no existe y se añade `rename`, que devuelve
`false` si el origen desapareció. Corrige F4 y la etapa 2 del plan de corrección.

**D60 · Un único canal de eventos para el transcript — cerrada.** `run.message` es el único canal
canónico: cada mensaje se publica una sola vez con su rol y su contenido, incluidos los resultados
de tools. Los eventos `tool.call` y `tool.result` se **eliminaron** en vez de adelgazarse: con el
contenido viviendo en el transcript, ningún consumidor real los usaba —la CLI lee las llamadas del
mensaje `assistant` y el resultado del mensaje `tool`— y mantenerlos habría conservado el hecho
duplicado que F3 señalaba. El ciclo de una tool se deriva de los roles: un mensaje `assistant` con
`toolCalls` abre llamadas y un mensaje `tool` con `toolCallId` las cierra. `publish` queda declarado
como **sincrónico** en el contrato, con el modo no bloqueante diferido a P8.6; los fallos de
observadores se cuentan (`HarnessEvents.observerErrors()`) y se ofrecen a un hook opcional
(`eventsComponent({ onError })`), en vez de descartarse en silencio. Corrige F3 y la etapa 4.

**D61 · La composición de una sesión es configuración y las sesiones se abren bajo demanda —
cerrada.** `sessionStoreComponent` acepta `composition?: Component | readonly Component[]` y monta
cada sesión con `ctx.use(component, { id, createdAt })`; el store publica el transcript y deja de
decidir qué es una sesión, de modo que añadir una capacidad de Fase 6 no toca `sessions.ts`. El
`get` sincrónico se reemplazó por `open(id)` asíncrono con caché: `list()` devuelve metadata y el
arranque solo lee y valida transcripts, así que abrir el harness con N sesiones ya no construye N
árboles. `RunManager.start` pasó a ser asíncrono y es quien abre la sesión, para que los transportes
no conozcan la frontera lazy. `ManagedSession.tools` es el mismo ToolSet que resuelve el agente.

Detalle del runtime que provocó el único fallo de la etapa y conviene recordar: una fiber no se
activa hasta que sus `inject` están disponibles, y `Fiber.await()` no espera a una fiber que todavía
no puede activarse —devuelve de inmediato—, así que montar la composición en el mismo lote que sus
dependencias dejaba al agente inactivo. Las dependencias compartidas y el transcript se montan y se
esperan primero, y la composición se monta después **en orden de declaración**: cada componente
puede depender de los anteriores. Corrige F1, R2, R3 y R10, y la etapa 5.

Queda un acoplamiento aceptado: el store sigue inyectando `llm` y `tools`, así que un cambio de esos
providers lo recarga. Con la apertura bajo demanda el coste se limita a las sesiones abiertas, y el
rebuild pasa a ser deseable, porque la sesión debe ver el LLM vigente; el aborto de los runs en esa
recarga lo cubre D44.

### Validación

5 tests nuevos cubren aislamiento entre sesiones, publicación de eventos, correlación de tool calls,
concurrencia/cancelación, recuperación del JSONL y comandos locales. `deno test` pasa con 115 tests;
`deno lint`, `deno task check` y `deno fmt --check` pasan.

La Etapa 1 de la revisión posterior de la fase (`docs/fase-5.1-revision.md`) añadió cinco pruebas
más: el camino real de la CLI con cancelación en vuelo, `run.failed`, la coherencia entre el toolset
que expone la sesión y el que recibe el LLM, y dos pruebas que hoy fallan y quedan ignoradas hasta
las etapas 2 y 3 (un `.jsonl` corrupto y el borrado directo bajo una ejecución activa). Con eso,
`deno test` pasa con 118 tests, 0 fallos y 2 ignorados.

La Etapa 2 activó la prueba de corrupción y añadió dos más (un archivo que desaparece entre listar y
leer, y la validación de transcripts con tool calls válidas y malformadas). La Etapa 3 activó la
última prueba pendiente —el borrado bajo ejecución activa— y añadió tres: `/delete` en la CLI, la
limpieza de una tumba `.deleting` huérfana al arrancar, y el reporte de un fallo cuyo evento se
perdió al cambiar de sesión. La Etapa 4 reescribió la prueba de correlación para que verifique que
cada mensaje se publica una sola vez, y añadió dos: un observador que falla sin interrumpir la
ejecución, y la impresión de la llamada y el resultado de una tool desde el transcript. Con eso,
`deno test` pasa con 127 tests, 0 fallos y ninguna prueba ignorada. La cuarentena y el borrado
también se verificaron contra el adapter Deno real: un archivo con una cola truncada por un `kill`
se recupera sin cuarentena, un archivo ilegible se mueve a `.corrupt` sin abortar el arranque, y un
borrado no deja rastro ni tumba.

La Etapa 6 no añadió tests al conjunto automático, pero consolidó esas verificaciones manuales en
`examples/session-store.ts`, ejecutable con `deno task smoke:store`: persistencia, cuarentena, tumba
huérfana, apertura bajo demanda y borrado con y sin ejecución activa contra el sistema de archivos
real. Es opt-in, como la prueba contra un proveedor real, y no amplía los permisos de `deno test`.

Nota de observabilidad: `restore()` publica `session.restored` por simetría con `session.created`,
pero hoy ningún suscriptor puede verlo, porque la recuperación ocurre durante la composición del
store y los transportes se montan después. La observabilidad del arranque depende del buffer de
eventos de P8.6; mientras tanto, lo que sí es visible es `quarantined()` y el aviso de la CLI.

**Menores de la revisión (F7).** El contenido de un `tool.result` se trunca en la CLI a 500
caracteres; la normalización de `directory` colapsa las barras repetidas; y el `ctx.effect` que
atiende la cancelación se libera al terminar cada invocación de `run()`, en vez de acumularse sobre
el contexto. El cuarto punto de F7 —los permisos de `examples/cli.ts`— se descartó al verificarlo
con Deno 2.9.6: `Deno.mkdir` recursivo funciona con `--allow-write` sobre el propio directorio de
sesiones, así que el comando documentado es correcto y no requiere permisos nuevos.

La revisión extensa de la fase, con la evidencia línea a línea y el registro de cada etapa, quedó
condensada en `docs/fase-5.1-revision.md`; el detalle intermedio sigue disponible en el historial de
git de ese archivo.

### Deuda diferida (P8)

- **P8.4 · Aislamiento lógico por sesión (`isolate`).** Mientras no existan los namespaces lógicos,
  cada sesión usa un árbol raíz propio (D56) y el store reinstala los providers compartidos por
  sesión. Patrón de referencia: `research/deepseek-harness/packages/core/scope` (`createScope`,
  `ScopedLayers`, `scopeTarget`). El plan lo prevé para la Fase 8.
- **P8.5 · Single-writer de la persistencia JSONL.** No hay lease, generaciones inmutables ni
  `fsync`: dos procesos sobre el mismo directorio pueden intercalar escrituras y fabricar la línea
  inválida que hoy impide arrancar. Patrón de referencia:
  `research/deepseek-harness/packages/session/session-persistence-jsonl/src/lease.ts`. Debe
  resolverse antes de que la Fase 5.2 admita más de un proceso; la 5.2 se entregó como un **proceso
  servidor único**, así que sigue diferido.
- **P8.6 · Backpressure, buffer de arranque y modos de evento.** `publish` recorre a los
  observadores de forma sincrónica, así que un observador lento (SSE) bloquearía el agent loop; y
  como los transportes se montan después del store, los eventos de la recuperación
  (`session.restored`, `session.corrupt`) no los ve ningún suscriptor. El harness de referencia
  separa `emit`/`parallel`/`serial`/`waterfall`
  (`research/deepseek-harness/docs/event-producer-consumer.md`). **Resuelto en la Fase 5.2** en su
  mitad de backpressure y buffer (`events.stream`, con cola acotada, backlog y secuencia); el
  presupuesto de bytes de la respuesta SSE lo completa **D72**, y los modos de evento quedan como
  **P8.8**.
- **P8.7 · Lease de lectura para observadores largos.** El lease de D58 cubre ejecuciones, no
  lecturas: un stream SSE abierto no impide borrar la sesión que está transmitiendo. Extender el
  mismo mecanismo con un modo de lectura cuando exista el transporte. **Resuelto en la Fase 5.2**
  con `SessionRuns.acquireRead`, que el plugin SSE toma mientras dura el stream.

Con esto el plan de corrección de la fase (`docs/fase-5.1-revision.md`, etapas 0–6) queda completo:
D56 es una desviación con camino de vuelta y lo de arriba es lo único que se difiere.

---

## Fase 5.2 — API interactiva HTTP/SSE

### Re-encuadre de deuda (etapa 0)

El plan exige resolver **P8.6** antes de exponer SSE. Al desglosarlo se ve que la deuda mezcla dos
cosas de coste y urgencia distintos: la **backpressure y el buffer de arranque**, que SSE necesita
de verdad, y los **modos de evento** (`emit`/`parallel`/`serial`/`waterfall`), que solo usan
approval e intercepción, capacidades de la Fase 6. Implementarlos ahora sería construir mecanismos
sin consumidor. Esta entrada registra la desviación **antes** de la implementación:

- **P8.6 queda acotado** a publicación no bloqueante para transportes y buffer con secuencia. El
  `publish` sincrónico declarado en D60 se conserva para los observadores in-process (CLI y tests);
  los transportes consumen un `stream()` con cola acotada, de modo que un SSE lento no bloquea al
  agent loop. La mitad de "modos de evento" se traslada a la Fase 6 como **P8.8** (ver abajo).
- **P8.7 se resuelve aquí**: el lease de lectura del store se extiende a los observadores largos y
  el transporte SSE lo toma mientras dura el stream.
- **P8.5 sigue diferido**: la 5.2 se entrega como un único proceso servidor; el single-writer solo
  hace falta cuando la misma configuración la abran varios procesos.
- **Approval remoto**: el transporte reserva el canal (eventos) y la ruta de respuesta, pero la
  capacidad `approval` sigue siendo de la Fase 6. La ruta responde `501` mientras no exista servicio
  que la resuelva, para que el contrato HTTP no cambie después.

La corrección del plan (`stroma-rorqual.md`), que hoy presenta P8.6 como un bloque único y adelanta
approval a la 5.2, viaja en un cambio aparte, como manda la convención.

### Alcance implementado

- `eventsComponent` publica `stream(options)`: un iterable acotado que reproduce el backlog con
  número de secuencia (`since`) y sigue en vivo. La cola de cada suscriptor es finita; al desbordar
  descarta el evento más antiguo y lo cuenta en `dropped()`. `subscribe` y la semántica sincrónica
  de `publish` no cambian, así que CLI y tests siguen igual.
- `SessionStore.history(id)` sirve el transcript sin montar el árbol, y
  `SessionRuns.acquireRead(id)` añade el derecho de lectura que impide borrar una sesión mientras un
  stream la observa.
- `HarnessError` con códigos estables (`not_found`, `conflict`, `invalid_input`,
  `payload_too_large`, `not_implemented`): el transporte mapea dominio a HTTP sin leer mensajes.
- `httpComponent` publica el servicio `httpServer` (registro de rutas con inverso, `fetch` puro y
  `address`) y sirve `GET /health`, `POST/GET /sessions`, `GET/DELETE /sessions/:id`,
  `POST /sessions/:id/messages`, `POST /sessions/:id/cancel` y la ruta reservada de approval.
- `sseComponent` registra `GET /sessions/:id/events` sobre ese registro, con `id` de secuencia,
  `event: <tipo>`, heartbeat y reanudación por `Last-Event-ID` o `?since=`.
- `examples/http.ts` documenta la composición real y `deno task smoke:http`
  (`examples/http-smoke.ts`) la verifica contra un socket.

### Decisiones

**D62 · El bus gana un stream acotado para transportes y `publish` sigue sincrónico — cerrada.**
`events.stream({ sessionId, since })` mantiene un backlog con secuencia monótona desde que se monta
el bus —antes que el store, así que ve `session.restored` y `session.corrupt`— y encola en cada
suscriptor sin esperar a nadie. Un cliente lento pierde eventos antiguos (`dropped()`) en vez de
frenar el agent loop. Se conservó `publish` sincrónico para los observadores in-process porque
cambiar su semántica habría roto la CLI y los tests sin ganar nada: el observador que podía ser
lento es el transporte, y ese ya no se suscribe con `subscribe`. Resuelve la mitad de P8.6.

**D63 · El estado de sesión se lee sin montarla y se observa con lease — cerrada.** `history(id)`
devuelve el transcript validado del disco o el vivo si la sesión ya está abierta, y nunca monta el
árbol: preserva la garantía de D61 de que observar no materializa. `acquireRead(id)` incrementa un
contador de lectores que `remove` comprueba: leer una sesión que corre es legítimo, pero borrarla
mientras alguien la transmite es conflicto. Los leases de lectura y de ejecución son independientes.
Resuelve P8.7.

**D64 · El transporte HTTP es un registro de rutas y no conoce el LLM — cerrada.** `httpComponent`
publica `httpServer` e inyecta `sessionStore`, `sessionRuns`, `runManager` y —desde D69— `events`,
solo para publicar la marca de secuencia por sesión. La ausencia de `llm` en su `inject` no es un
detalle: es la garantía estructural de que la API key del proveedor no puede salir por una respuesta
(el flujo de datos lo cierra D70). `sseComponent` se engancha al mismo registro, así que añadir otro
transporte (los assets de la 5.3) no toca este módulo.

**D65 · Autenticación obligatoria, límites y errores con código — cerrada.** El servidor no arranca
sin `authToken` salvo `allowAnonymous` explícito; exige `Bearer` en todas las rutas salvo `/health`,
y la dirección por defecto es `127.0.0.1`. El cuerpo se lee con corte (413), el rate limit es una
ventana fija por credencial (429 + `Retry-After`) que desde D68 corre antes de autenticar y cubre
también la credencial inválida, y los errores salen como `{ error: { code, message } }` con el
código de `HarnessError`. `fetch` es inyectable y `serve: null` permite a los tests ejercitar el
despachador sin permisos de red.

**D66 · SSE consume el stream y toma el lease de lectura — cerrada.** El endpoint abre un `stream`
filtrado por sesión, escribe `id`, `event` y `data` por frame, manda un frame `ready` con la marca
de la sesión (D73) y mantiene un heartbeat. Sin `since` empieza en vivo (el cliente que ya leyó el
historial trae su `lastSeq`); con `Last-Event-ID` o `?since=` reproduce el backlog. El lease de
lectura dura lo que dura la respuesta y se libera al cancelar el consumidor, al vencer el
presupuesto de bytes (D72) o al abortar el servidor, así que un stream abierto no puede quedarse
transmitiendo una sesión borrada.

**D67 · Approval se reserva en el transporte y se implementa en la Fase 6 — cerrada.** El canal
servidor-cliente ya es el bus de eventos y el contrato HTTP reserva
`POST /sessions/:id/approvals/:approvalId`, que hoy responde `501`. La capacidad `approval` —su
servicio y su política— sigue siendo de la Fase 6, como el plan indica; adelantar la ruta evita que
el cliente de la 5.3 cambie cuando llegue. Es la desviación registrada en la etapa 0.

### Validación

19 tests nuevos: 5 del bus (`tests/events.test.ts`) cubren backlog, filtro por sesión, saturación y
cierre; 8 de HTTP (`tests/http.test.ts`) cubren credencial, rutas de sesiones, solapamiento, borrado
con lock, límites, rate limit, la ruta de approval y el confinamiento del `inject`; 6 de SSE
(`tests/sse.test.ts`) cubren el ciclo del run con secuencia, filtro y backlog, reanudación, el lease
de lectura, el consumidor lento y la sesión desconocida. `deno test` pasa con 148 tests;
`deno lint`, `deno task check` y `deno fmt --check` pasan. `deno task smoke:http` añade 9
comprobaciones contra un socket real en `127.0.0.1` —autenticación, stream en vivo, transcript y
borrado— y confirma que el teardown cierra el servidor.

Los helpers de test compartidos se movieron a `rorqual/tests/support/harness.ts`, para que los
transportes reutilicen el filesystem en memoria y el LLM controlable de la CLI sin duplicarlos.

Queda una nota de operativa: `Deno.serve` avisa de que `request.signal` aborta al completar una
respuesta (comportamiento heredado). Para SSE es lo que se quiere —aborta al desconectar el cliente
o al cerrar el servidor—, y el código queda preparado para el modo nuevo; hoy solo añade un aviso en
el arranque.

### Corrección de la revisión (D68–D74)

La revisión de la fase encontró once puntos y decidió R1–R10. Aquí se aplican R2–R10; R1 —que la
corrección del plan viaje en un commit aparte de la implementación— es regla de proceso y no cambia
código. La revisión completa queda en `docs/fase-5.2-revision.md`.

**D68 · El límite cubre la credencial inválida y el cuerpo tiene plazo — cerrada.** `#limit` corre
**antes** de autenticar, así que el forcejeo de token deja de ser un canal sin throttle; los
intentos fallidos se cobran además a una cubeta compartida (clave `invalid`), que acota a quien rota
tokens. `readTextBody` recibe un plazo (`bodyTimeoutMs`, 30 s por defecto) y responde
`408 request_timeout` cuando el cuerpo no termina, en vez de retener la petición. Resuelve R2 y la
mitad de R3.

**D69 · La sesión publica su marca de secuencia — cerrada.** `events.lastSeqFor(sessionId)` mantiene
la última secuencia por sesión y la olvida en `session.deleted`. `GET /sessions/:id` la devuelve
como `lastSeq`, y el stream SSE la lee **antes** de abrir el stream, de modo que todo evento con
secuencia mayor está en el backlog que se reproduce o en la cola viva, nunca en el hueco. El flujo
correcto del cliente —detalle, `lastSeq`, `events?since=lastSeq`— queda probado de extremo a
extremo. `httpComponent` pasa a inyectar `events` solo para esto; la ausencia de `llm` sigue siendo
la garantía de D64. Resuelve R4.

**D70 · El error del proveedor se sanea en la frontera — cerrada.** `openAiCompatibleProvider` ya no
adjunta el cuerpo crudo del upstream al error que termina en `run.failed` y viaja por SSE: propaga
el status y entrega el cuerpo por `onResponseError`, que se queda en el proceso del harness. D64
valía para el grafo de componentes; esto cierra el flujo de datos. Resuelve R5.

**D71 · Los errores de dominio siempre llevan código — cerrada.** `create()` y `#open` lanzan
`HarnessError` (`invalid_input` / `conflict`) en vez de un `Error` pelado, y `matchPath` captura el
`URIError` de un parámetro mal codificado y lo mapea a `invalid_input`. El 500 queda para lo que de
verdad es interno. Resuelve R6 y R7.

**D72 · El stream SSE tiene presupuesto de bytes y tope de streams — cerrada.** La respuesta se
construye con una estrategia de cola medida en bytes (`maxBufferedBytes`, 1 MiB por defecto): el
frame que no cabe cierra el stream con `event: error` y `code: stream_overflow`, en vez de acumular
memoria que el bus no puede acotar (su cola cuenta eventos, no bytes). El cierre libera el lease por
el mismo camino, así que un cliente que no drena tampoco bloquea el borrado.
`maxStreamsPerCredential` (8) corta la multiplicación de conexiones con `too_many_streams`. Resuelve
R3.

**D73 · El `ready` informa la marca de la sesión — cerrada.** El frame `ready` lleva `seq` —la marca
de la sesión, no «lo que el cliente ya vio»— y `since`, el punto de reanudación pedido. El valor
autoritativo para reanudar sigue siendo el `id` del último frame recibido, o el `lastSeq` del
detalle. Resuelve R8.

**D74 · Mismo origen por defecto y allowlist explícita — cerrada.** Sin `allowedOrigins` el servidor
no emite cabeceras CORS; con allowlist, el origen que coincide recibe `Access-Control-Allow-Origin`
y el preflight `OPTIONS` responde por las rutas registradas con sus métodos. `examples/http.ts` la
lee de `RORQUAL_HTTP_ORIGINS`. Resuelve R10.

La corrección añade 12 pruebas —marca por sesión, forcejeo de credencial, parámetro mal codificado,
vencimiento de cuerpo, bind inyectable con dirección y shutdown, CORS y preflight, heartbeat,
desbordamiento con liberación del lease, tope de streams, cierre por teardown y conflicto al abrir
durante el borrado—, así que `deno test` pasa con 160 tests.

### Deuda diferida (P8)

- **P8.8 · Modos de evento (`parallel`/`serial`/`waterfall`).** La 5.2 resolvió la backpressure y el
  buffer, pero el bus solo tiene `emit` (sincrónico) y `stream`. Los modos que esperan a los
  observadores —y el `waterfall` vetable— los necesitan approval e intercepción, que son de la Fase
  6. Patrón de referencia: `research/deepseek-harness/docs/event-producer-consumer.md`.
- **P8.9 · Endurecimiento de transporte pendiente.** La 5.2 acota eventos, bytes y streams, pero
  siguen sin límite el tiempo de cabeceras y de conexión ociosa, el número de conexiones simultáneas
  y la observabilidad de `dropped()` (no hay ruta ni contador que un operador pueda leer). Se
  resuelve cuando la API se exponga fuera de `127.0.0.1`.
- **P8.5 · Single-writer JSONL.** Sigue diferido: la 5.2 se entrega como un proceso servidor único.

---

## Fase 5.3 — Cliente Web mínimo

### Alcance implementado

- Cliente estático en `web/` —HTML, CSS y JS nativo, sin build ni dependencias— que consume la API
  HTTP y los eventos SSE. La lógica pura vive en `web/lib/` (`api`, `sse`, `transcript`,
  `run-state`) y el cableado DOM en `web/app.js`. El cliente observa y opera; no compone componentes
  ni ejecuta el agente.
- Consumo del stream con `fetch` y parser SSE propio. `EventSource` no permite la cabecera
  `Authorization`, y poner el token en la URL lo habría dejado en logs, historial y `Referer`. El
  token se pega en la página y vive en `sessionStorage`.
- Unión historial↔stream con `lastSeq`: el cliente lee `GET /sessions/:id`, abre
  `events?since=lastSeq` y reanuda con `Last-Event-ID` y backoff. La lista de sesiones se refresca a
  demanda y en los cambios de estado, sin polling, para no gastar el límite por credencial.
- `examples/web.ts` sirve `web/` desde otro origen con text imports (`with { type: "text" }`): sin
  bundler y sin `--allow-read`. El harness no sirve los assets: la 5.3 no cambió ni una línea de
  `rorqual/`, como anticipaba D64.
- `examples/web-smoke.ts` (`deno task smoke:web`) ejercita las **mismas** `web/lib/*.js` contra un
  socket real, con la allowlist CORS de D74 y un LLM falso.

### Decisiones

**D75 · Cliente externo cross-origin; el harness no sirve assets — cerrada.** El cliente vive en su
propio origen y consume la API con la allowlist de D74, que la revisión de la 5.2 añadió
precisamente para esto. Servir el shell desde el harness habría exigido una noción de ruta pública
en `HttpRoute` (hoy solo `/health` se salta la autenticación) y habría abierto una superficie nueva
del transporte; la opción externa mantiene el paquete intacto y el navegador de la 5.3 no depende de
para qué origen se haya configurado el servidor.

**D76 · SSE por `fetch` y credencial en `sessionStorage` — cerrada.** `EventSource` no acepta
cabeceras, así que el cliente implementa un parser SSE puro y el bucle de reconexión. El token no
viaja en la URL —donde quedaría en logs, historial del navegador y `Referer`— ni en cookies, que
habrían añadido un modo de autenticación y riesgo CSRF. La decisión conserva el modelo de D65/D68
sin cambios. Cubre también la reanudación: el último `id` recibido se manda como `Last-Event-ID` y
el `since` inicial sale del `lastSeq` del detalle (D69/D73).

**D77 · Assets nativos sin build, servidos por el servidor de desarrollo — cerrada.** `EventSource`
no permitía cabeceras y el proyecto no tiene bundler; el cliente se entrega como archivos planos que
el servidor de desarrollo importa como texto (`with { type: "text" }`). Así no hay paso de
generación, no se añade dependencia y el proceso que sirve los assets no necesita `--allow-read`. El
mapa de rutas es fijo, de modo que no existe resolución de disco que pueda escapar del conjunto
servido.

**D78 · `lastSeq` como punto de unión y sin polling — cerrada.** El cliente abre el stream con el
`lastSeq` del detalle, que es la garantía de D69: ningún evento publicado entre la lectura y la
suscripción se pierde. La lista se refresca al arrancar, al crear o borrar, y cuando llega un evento
de estado (`run.started`, terminales, `session.*`); `run.message` no la refresca porque es
contenido, no estado. Evita el polling y el gasto del límite de 120 peticiones por minuto.

**D79 · Approval reservado, no implementado — cerrada.** La ruta
`POST /sessions/:id/approvals/:approvalId` responde `501` y la capacidad llega en la Fase 6 (D67).
El cliente ya tiene el método que la usará y trata la respuesta como un error `not_implemented`; no
se inventa el contrato de eventos de approval antes de que exista. Los eventos desconocidos se
ignoran sin romper la vista.

**D80 · El preflight CORS permite `last-event-id` — cerrada.** La revisión de la fase encontró que
la reanudación que D76 declara no sobrevivía a un navegador real: `last-event-id` no es una cabecera
safelisted, así que el preflight de la reconexión exige permitirla, y la allowlist solo anunciaba
`authorization, content-type`. El transporte conserva las dos vías de reanudación (`since` y
`Last-Event-ID`); el preflight se centraliza en `CORS_ALLOWED_HEADERS` y un `EventSource`
cross-origin también puede reanudar. Lo cubren `rorqual/tests/http.test.ts` y `smoke:web`.

**D81 · El cliente corta el stream antes de borrar y reintenta el conflicto — cerrada.** El stream
SSE retiene un lease de lectura (P8.7), así que borrar la sesión seleccionada respondía `409` porque
el cliente cerraba el stream **después** del `DELETE`. Ahora `web/app.js` cierra primero y
`web/lib/api.js` reintenta solo el `conflict` —la liberación del lease es asíncrona— con espera
inyectable; si el borrado falla por otra causa y la sesión sigue viva, el cliente reabre el stream.

**D82 · El estado del run se siembra desde el detalle de la sesión — cerrada.** `selectSession`
descartaba el `status` que `GET /sessions/:id` ya devuelve, así que una sesión en ejecución se veía
`idle` y con la cancelación deshabilitada hasta el próximo evento `run.*`. `runStateFromStatus`
siembra `running` desde el detalle y el terminal del run la cierra igual aunque el cliente no
conozca el `runId`.

**D83 · La confirmación de borrado vive en el modelo, no en el botón — cerrada.** `renderSessions`
reemplaza los nodos en cada refresco, así que el temporizador guardado en un mapa por id sobrevivía
al nodo viejo y el primer clic del botón nuevo borraba sin confirmar. `web/lib/confirm.js`
(`createConfirmation`) guarda el estado con vencimiento, la vista lo repinta con `isArmed` y el
vencimiento avisa por `onExpire`; con reloj y temporizador inyectables queda probado sin DOM.

**D84 · La insignia de conexión sigue el ciclo de vida del stream — cerrada.** El estado de la
insignia se pisaba entre caminos: el `.finally` borraba el terminal de `onError`, `closeStream`
dejaba "en vivo" obsoleto y no había aviso de cierre. Cada stream lleva una generación que
`closeStream` invalida, `connectionKind` conserva el estado terminal y `onClose` marca
"reconectando" cuando el servidor cierra la conexión.

**D85 · Plazos del cliente, token normalizado y reconexión probada — cerrada.** El token se recorta
antes de usarse —y se limpia al recibir un 401—, `createApi` aplica un plazo por defecto de 30 s a
las peticiones JSON (el stream SSE conserva su propia reconexión) y `smoke:web` corta un stream en
`run.started` y lo reabre con `Last-Event-ID` para comprobar que no pierde mensajes ni el terminal.
El `checkJs` del cliente queda como **P8.12**.

La revisión completa —hallazgos F1–F7, evidencia y decisiones R1–R7— vive en
`docs/fase-5.3-revision.md`.

### Validación

23 tests nuevos en `web/tests/client.test.ts` cubren el parser SSE (frames, `data` multilínea,
comentarios de heartbeat, CRLF y cortes a mitad de frame, `id` y `retry`), el bucle de reconexión
con `Last-Event-ID`, el cliente HTTP con su sobre de error, su plazo y la ruta reservada de
approval, la derivación del transcript con emparejamiento de tool calls, el estado del run sembrado
desde el detalle, el reintento del borrado por conflicto y su agotamiento, y la confirmación de
borrado en dos pasos. `deno test` pasa con **183 tests**; `deno lint`, `deno task check` y
`deno fmt --check` pasan. `deno task smoke:web` añade **23 comprobaciones** contra un socket real:
assets servidos y selectores del shell, preflight CORS del origen autorizado —incluida
`last-event-id`—, rechazo de un origen ajeno, autenticación, ciclo completo con el stream reanudado
desde `lastSeq`, una reconexión real cortada en `run.started` y reabierta con `Last-Event-ID`,
transcript derivado, `501` de approval y borrado.

### Deuda diferida (P8)

- **P8.10 · Lista de sesiones no viva.** El SSE es por sesión, así que el estado de las sesiones no
  seleccionadas solo se actualiza al refrescar la lista. El bus ya soporta `stream({})` sin filtro:
  un `GET /events` global lo resolvería si hiciera falta, a costa de un stream más por credencial.
- **P8.11 · Cliente sin prueba de navegador.** La lógica pura y el flujo contra socket están
  cubiertos, pero no hay una prueba de DOM ni de render real. Se resuelve si el cliente crece más
  allá de una interfaz mínima.
- **P8.12 · `checkJs` no cubre el cliente web.** `deno task check` solo mira los entrypoints, y
  activar `checkJs` sobre `web/lib/*.js` y `web/app.js` produce 64 errores de anotación JSDoc. Se
  resuelve si el cliente crece o si se quiere tipar su contrato interno.

---

## Fase 6 — Capacidades externas

La implementación seguirá este orden para introducir primero una capacidad útil y acotada, y dejar
las operaciones de mayor riesgo detrás de políticas explícitas:

1. **Filesystem de solo lectura:** `fs.readTextFile` limitado a roots configurados, con resolución
   canónica, bloqueo de escapes mediante `..` y límite de tamaño.
2. **Approval:** provider normal del harness para solicitar autorización antes de escritura, shell u
   otras operaciones sensibles.
3. **Shell:** `Deno.Command` con argumentos estructurados, allowlist de comandos, cwd controlado,
   límites de salida, timeout, cancelación y approval.
4. **Web:** allowlist de dominios, límites de bytes y redirects, timeout, métodos permitidos y
   políticas para redes privadas.

En esta fase también se aplicarán intercepción y metadata por servicio, y se distinguirán efectos
reversibles, compensables e irreversibles. La primera entrega no añadirá escritura de archivos ni
shell sin approval.

**Fase cerrada (2026-10-16).** Las seis entregas —6.0 infraestructura, 6.1 `fs` de solo lectura, 6.2
`approval`, 6.3 `shell`, 6.4 `web` y 6.5 intercepción, metadata y reversibilidad— están
implementadas y revisadas; **D86–D96** quedaron confirmadas y la deuda de la fase es **P9.1–P9.12**.
El detalle de cada entrega está en su sección y en su documento de revisión
(`docs/fase-6.1-revision.md` … `docs/fase-6.5-revision.md`).

### Fase 6.0 — Infraestructura: modos de evento y registro de tools

**Alcance implementado.** El bus de Rorqual gana la superficie de despacho que approval e
intercepción necesitan (**P8.8**) y `tools` pasa de lista fija a registro por efecto:

- `HarnessEvents.on` registra un observador de un hook in-process; `serial`, `parallel` y
  `waterfall` lo despachan. Los hooks son una vía distinta de `subscribe`: no entran en el backlog
  ni en ningún stream, así que `publish`/`stream` y el contrato SSE quedan intactos.
- `HarnessHookMap` declara los hooks por declaration merging, igual que `Services`. El mapa nace
  **vacío y cerrado**: mientras una capacidad no declare un nombre, despacharlo no compila, así que
  los typos no pasan. La 6.2 declarará ahí `tools.pre_execute` y `tools.post_execute`.
- Un waterfall encadena el valor de observador en observador. Devolver `undefined` conserva el valor
  y devolver `veto(motivo)` corta la cadena. Un observador que lanza se reporta y **veta**, con
  `crashed: true` para no confundir el crash con un veto decidido.
- **`ok` no es una autorización**, es la ausencia de veto: un waterfall sin observadores, o con
  observadores que no devuelven valor, termina en `ok`. La política de la 6.2 no puede leerlo como
  permiso; deberá exigir la decisión explícita en el valor y denegar en su ausencia. Lo único
  fail-closed del primitivo es que un observador que lanza impide pasar el valor.
- Cada llamada a `on` es una entrada propia, no una entrada por identidad de función: dos
  componentes que observan con la misma función son dos observadores, y retirar uno no cancela al
  otro. La retirada se atribuye a la fiber cediéndola como etapa del efecto
  (`yield ctx.events.on(...)`), igual que las tools.
- `onError` conserva su forma de un argumento, pero el segundo pasa a ser un `ObserverSource` —el
  evento o el nombre y modo del hook—; `observerErrors()` cuenta los fallos de ambas vías. Es un
  cambio de contrato para un consumidor que leyera el `HarnessEvent` del segundo argumento; ningún
  consumidor del repo lo hacía.
- `ToolSet.register(definition)` añade al registro vivo y devuelve una retirada idempotente.
  `toolsProvider` resuelve `list`/`execute` contra el registro, así que un alta o una baja posterior
  al montaje se ven de inmediato. La retirada se atribuye a la fiber cediéndola como etapa del
  efecto (`yield ctx.tools.register(...)`), el patrón que pide el paper. Añadir el método rompe a un
  implementador externo de `ToolSet`, y `toolsProvider` ahora rechaza definiciones iniciales
  duplicadas.

**Decisiones.**

- **D86 · Confirmada.** Los modos de evento viven en el bus de Rorqual. Como los hooks van por una
  vía distinta de `subscribe`, no hace falta marcar eventos internos ni ampliar `HarnessEvent`: el
  stream de transporte no cambia. La ampliación de `HarnessEvent` queda para los eventos que el
  cliente sí debe ver (`approval.requested`/`approval.resolved`, en la 6.2).
- **D87 · Confirmada.** `tools` es un registro por efecto: `register` devuelve la retirada y se
  revierte en el teardown. Registrar un nombre duplicado es un error de composición y cada retirada
  es idempotente.

**Validación.** 23 pruebas nuevas: 15 en `rorqual/tests/events-dispatch.test.ts` —orden de `serial`,
arranque y espera de `parallel`, transformación y veto de `waterfall`, observador que lanza en los
tres modos, `ok` sin observadores, independencia de dos registros de la misma función, `isVeto` sin
herencia de prototipos, retirada de un observador, recarga de hooks, aislamiento del stream de
transporte, atribución de un hook a la fiber y origen del fallo de un evento— y 8 en
`rorqual/tests/tools-registry.test.ts` —registro vivo, retirada idempotente que libera el nombre,
duplicado, definición sin nombre, atribución a la fiber con la retirada diferida, retirada ejecutada
antes del teardown, alta tras un restart de la fiber sin duplicar y registro vacío—. `deno test`
pasa con **206 tests**; `deno lint`, `deno task check` y `deno fmt --check` pasan.

### Fase 6.1 — `fs` de solo lectura

**Alcance implementado.** Primera capacidad externa: `fsProvider` publica un `FsService` de solo
lectura y `fsTools` registra las tools que lo consumen. No hay escritura, así que no hay operación
sensible que autorizar; la mutación queda para una entrega con approval (P9.2).

- La capacidad vive en `rorqual/src/capabilities/fs.ts`, con los contratos compartidos (`FsService`,
  `FsLimits`, `FsStat`) en `src/contracts.ts` y la key `fs` añadida al mapa `Services` por
  declaration merging (**D88**). `mod.ts` exporta `fsProvider`, `fsTools`, `FileSystemPort`,
  `FileSystemStat`, `FsProviderOptions` y `FsLimits`.
- `fsProvider({ roots, maxBytes, maxEntries, fileSystem })`: `roots` obligatorio y no vacío,
  validado al construir el componente y no al montarlo; `maxBytes` por defecto 1 MiB y `maxEntries`
  1000. El puerto `FileSystemPort` (`realPath`, `stat`, `readFile`, `readDir`) entrega **bytes** y
  permite probar la política con un filesystem en memoria; sin puerto se usan las APIs de Deno. Que
  el puerto devuelva bytes y no texto deja la decodificación UTF-8 en la capacidad, así que vale
  igual con el puerto real y con uno falso (es un cambio de contrato para un implementador externo
  del puerto, introducido antes de que el puerto tenga más usuarios que esta capacidad).
- Resolución canónica (**D89**): una ruta relativa se normaliza léxicamente —un `..` que sale por
  encima del punto de partida se rechaza con `outside_roots` aunque el destino no exista—, se une a
  cada root en orden de declaración y gana el primero donde la ruta canónica existe; un root donde
  un componente de la ruta es un archivo (`NotADirectory`) cuenta como «no existe» y cede al
  siguiente, y un permiso denegado no se enmascara. Una ruta absoluta debe caer dentro de algún
  root. En ambos casos `realPath` resuelve symlinks y el resultado se compara contra el root que lo
  produjo, así que un symlink que apunta fuera se rechaza; ese chequeo canónico, y no la
  normalización léxica, es la frontera real. Las reglas de ruta de Windows (unidad `C:`, barra
  invertida inicial y separador de segmentos) solo se aplican en Windows: en POSIX `C:/x` y `\x` son
  nombres relativos legales. Los roots se canonicalizan y se comprueban una sola vez **cuando la
  resolución termina bien**: cada uno debe resolverse y ser un directorio, y un fallo no se
  memoriza, así que un root creado después del primer intento se recoge sin remontar el provider. La
  resolución es por ruta y no por descriptor: una carrera que cambie un symlink entre `realPath` y
  la lectura queda fuera de este límite (**P9.7**).
- `readTextFile` mira el `stat` antes de leer: un directorio es `invalid_input`, superar `maxBytes`
  es `too_large` (se vuelve a comprobar sobre los bytes leídos, así que un archivo que crece entre
  el `stat` y la lectura tampoco se cuela) y el resto se decodifica en **UTF-8 estricto**: un
  binario falla con `invalid_input` en vez de entrar en la sesión con U+FFFD, que es lo que hacía
  `Deno.readTextFile`. `listDirectory` devuelve rutas absolutas ordenadas construidas sobre el
  directorio canónico —el nombre de la entrada se conserva, así que una entrada que sea un symlink
  conserva el suyo y puede no ser legible por sí misma— y falla con `too_large` si el directorio
  supera `maxEntries` (el puerto materializa la lista igual: el tope protege el contexto, no la
  memoria). Un ciclo de symlinks se traduce a `invalid_input` y `NotADirectory` a `not_found`.
  `stat` informa `{ path, size, kind }`, y `size` solo es significativo para `kind: "file"`.
- Códigos nuevos en `HarnessErrorCode`: `outside_roots`, `too_large` y `permission_denied`; se
  reutilizan `not_found` e `invalid_input`. El mapa `STATUS_BY_CODE` de `http.ts` es exhaustivo, así
  que incluye los tres (403/413/403) aunque ninguna ruta HTTP los produzca hoy.
- `fsTools()` registra `read_file` y `list_dir` con `inputSchema` y cede cada retirada como etapa
  del efecto (`yield ctx.tools.register(...)`), el patrón de la 6.0: descargar el componente retira
  sus tools. Las tools validan su input y solo hablan con `ctx.fs`; no tocan el filesystem, y su
  `description` publica los límites vigentes (`fs.limits`) y, en `read_file`, que gana el primer
  root configurado que contiene la ruta, para que el modelo no los descubra fallando ni tenga que
  deducir la procedencia.

**Decisiones.**

- **D88 · Confirmada, con una precisión de la revisión.** La capacidad vive en `capabilities/` y se
  monta por la `composition` del store; los roots, `maxBytes`, `maxEntries` y el caché son **por
  composición**, compartidos por todas sus sesiones, que es lo que el modelo permite sin `isolate`
  (la desviación de P8.4 ya registrada en el plan). La entrega los describía como «por sesión»: es
  impreciso y queda corregido aquí.
- **D89 · Confirmada, con las precisiones de la implementación y de la revisión (F1–F5, F8–F10).**
  (1) Con varios roots, una ruta relativa se busca en orden de declaración y gana el primer acierto;
  una absoluta se acepta si cae dentro de alguno. (2) `listDirectory` devuelve rutas construidas
  sobre el directorio canónico —no el destino de un enlace— porque con varios roots un nombre suelto
  podría resolverse en otro root y leer un archivo distinto del listado. (3) Los roots se
  canonicalizan y se memorizan, pero solo si la resolución termina bien: un root que no se resuelve
  es un error de configuración que falla con `not_found` sin memorizarse, un root que no es
  directorio se rechaza con `invalid_input`, y un root creado después del primer intento se recoge
  sin remontar el provider. (4) `maxEntries` acota `listDirectory` con `too_large` y `maxBytes`
  acota `readTextFile`, comprobado también sobre los bytes leídos. (5) `NotADirectory` cede al root
  siguiente y se traduce a `not_found`, de modo que el puerto real se comporta como el falso. (6) El
  texto se decodifica en UTF-8 estricto en la capacidad, con el puerto entregando bytes. (7) Las
  reglas de ruta de Windows solo se aplican en Windows. Las correcciones se registran como
  precisiones de D89 y no como decisiones nuevas porque D90–D96 están reservadas a las entregas
  6.2–6.5.

**Validación.** 18 pruebas en `rorqual/tests/fs.test.ts` con el puerto en memoria (12 de la entrega
y seis de la revisión): lectura, listado y `stat` dentro de un root, `..` que no escapa y `..` que
escapa, symlink que sale y symlink que no, `maxBytes` justo y excedido, ruta inexistente, directorio
como archivo, varios roots con orden de resolución y ruta absoluta, permiso denegado, root que falla
y aparece después, root que no es directorio, `maxEntries` justo y excedido, binario que no es UTF-8
válido (y ciclo de symlinks), multiroot con `NotADirectory`, rutas POSIX con letra de unidad, enlace
listado cuya lectura se rechaza, validación de opciones, registro y retirada de las tools,
validación de input y una sesión compuesta con `fsProvider` + `fsTools()`. `deno test` pasa con
**224 tests**; `deno lint`, `deno task check` y `deno fmt --check` pasan.

**Corrección de la revisión.** F1 (un fallo al canonicalizar un root ya no se memoriza), F2
(`maxEntries` con `too_large`, publicado en `FsService.limits` y en el `description` de las tools),
F3 (contrato de `listDirectory` corregido), F4 (el puerto entrega bytes y la capacidad decodifica en
UTF-8 estricto, `FilesystemLoop` traducido y lista blanca documentada; la auditoría adversarial
refutó la premisa inicial de que `Deno.readTextFile` falla con un binario) y F5 (un root que no es
un directorio se rechaza). La auditoría adversarial añadió F8 (`NotADirectory` cede al root
siguiente), F9 (reglas de ruta por plataforma) y F10 (la tool declara la precedencia de roots),
verificados contra el puerto real de Deno. La deuda que abre la revisión queda como **P9.7**
—resolución por descriptor y cobertura del puerto real con un `smoke:fs`—; F6 se cierra con el
commit de plan y F7 se documenta sin cambio de código (el symlink entre roots declarados se rechaza
a propósito, `size` solo es relevante para archivos, y los roots duplicados o anidados siguen
aceptándose). El detalle está en `docs/fase-6.1-revision.md`.

### Fase 6.2 — `approval`

**Alcance implementado.** La autorización llega como capacidad y como seam: `approvalComponent`
publica un `ApprovalService` y la ejecución de tools pasa por un waterfall **antes** de correr.

- **Contratos.** `ApprovalOutcome` (`allowed`/`denied`/`cancelled`), `ApprovalRequest` (id,
  sessionId, kind, tool, summary, details), `ApprovalDecision` (outcome, reason, `scope` reservado a
  `once`) y `ApprovalService` (`request`/`resolve`/`pending`) en `contracts.ts`, con la key
  `approval` en el mapa `Services`. `HarnessEvent` gana `approval.requested` y `approval.resolved`:
  son los dos únicos eventos que esperan una respuesta de un cliente, así que viajan por el stream.
- **El seam.** `HarnessHookMap` declara `tools.pre_execute` con un sobre
  `ToolExecutionDecision = { request, outcome?, reason? }`. La tool **declara** lo que su llamada
  necesita autorizar con `approval(input): ToolApproval | undefined` (`kind`, `summary` y `details`
  opcional) —una función del input porque la necesidad depende de los argumentos, como el
  `web.mutate` que pedirá la 6.4—, y la declaración viaja en el payload del waterfall
  (`{ sessionId, name, input, approval, signal }`). El registro de tools lo despacha antes de
  ejecutar y **exige un `allowed` explícito** cuando hay declaración: la ausencia de decisión —sin
  observadores o con uno que se abstiene— deniega, que es la precisión que la 6.0 dejó escrita para
  este consumidor. Un veto del waterfall deniega siempre y un observador que lanza deniega con el
  motivo del fallo. La negativa sale como `permission_denied` con el motivo, así que el loop la
  registra como resultado de tool y el run no se rompe (D91).
- **La capacidad.** `approvalComponent({ policy, timeoutMs, defaultOutcome, createId })` decide por
  clase de operación: `allow` autoriza sin preguntar, `deny` niega con motivo y `ask` publica la
  solicitud (el valor por defecto). `resolve` cierra una solicitud y devuelve `false` si el id es
  desconocido o ya estaba resuelta —son de un solo uso—; al vencer el plazo se aplica
  `defaultOutcome` (`denied` por defecto, y el tipo solo admite desenlaces que **no** autorizan,
  porque un plazo que autoriza es fail-open y se expresa con una política `allow`). La cancelación
  del run viaja por la señal del payload y cierra la solicitud como `cancelled`. `createId` es
  inyectable.
- **Ámbitos de hooks (`HarnessEvents.scope`).** El store monta en el árbol de cada sesión un ámbito
  del bus: `on`/`serial`/`parallel`/`waterfall` son suyos, y `publish`/`subscribe`/`stream` más los
  contadores siguen siendo los del bus raíz. Sin el ámbito, el waterfall de una sesión despertaría a
  los observadores de las demás y `approval` habría tenido que filtrar por `sessionId` —y conocerlo
  al montarse—. El árbol de la sesión publica el ámbito bajo la key `events`, así que una capacidad
  de la composición observa y publica sin conocer al store, y el fallo de su observador se cuenta
  una sola vez.
- **Copia de definiciones.** `ToolSet.definitions()` expone las definiciones completas (con
  ejecución y política) y el store copia esas al registro de la sesión, en vez de envolver
  `list()`+`execute` como hacía. Envolver tenía dos defectos: perdía la declaración de `approval` de
  una tool registrada en el árbol raíz —falla abierto— y, al ejecutar, volvía a pasar por el
  registro raíz, que autorizaba por segunda vez y, sin el bus de la sesión, negaba siempre. Ahora el
  seam vive en el registro del árbol donde la tool corre, y el árbol raíz solo aporta las
  definiciones de partida. Contrapartida: una baja en el registro raíz no retira la tool de un árbol
  de sesión ya montado; cada registro resuelve altas y bajas contra sí mismo (deuda **P9.8**).
- **Transportes.** HTTP: `POST /sessions/:id/approvals/:approvalId` deja de responder `501`, valida
  el cuerpo (`{outcome, reason?, scope?}`) y llama a `resolve` del servicio de la sesión, al que
  llega por `ManagedSession.service("approval")`; un id desconocido, uno ya resuelto o una sesión
  sin la capacidad responden `404`. CLI: imprime la solicitud de cualquier sesión y la contesta con
  `/approve <id> allow|deny [reason]`. Web: `web/app.js` muestra las solicitudes de la sesión
  seleccionada con sus botones y las retira al resolverse, y el badge del run muestra `approval`
  mientras espera. Con la ruta cableada, `not_implemented` deja de tener productor HTTP; el código
  se conserva porque nombra el estado «contrato sin implementación», que la fase puede volver a
  necesitar cuando una capacidad se declare antes de implementarse.

**Decisiones.**

- **D90 · Confirmada, con tres precisiones.** (1) El servicio es **por sesión**, no por harness:
  cada montaje de la composición crea el suyo, así que `pending()` y las decisiones son de una
  sesión. La autorización por sesión es lo que el modelo de composición permite hoy (la desviación
  de P8.4 ya registrada), y la política es por composición, como los roots de la 6.1. (2) `scope`
  admite únicamente `once`: una decisión vale para esa solicitud y ninguna otra; una autorización
  por sesión o por clase sería un cambio de contrato. (3) `defaultOutcome` solo admite `denied` y
  `cancelled`.
- **D91 · Confirmada, con dos precisiones.** (1) La autorización se inserta en el waterfall del
  registro de tools y nunca dentro del agent loop: el loop sigue llamando `ctx.tools.execute` y una
  negativa es un resultado de tool más. (2) El payload lleva la **declaración de la tool**, no una
  clasificación que la política tenga que adivinar por nombre: la capa que conoce la semántica es la
  que registra la tool. `tools.post_execute` no entra en esta entrega: es la intercepción de la 6.5.
- **D92 · Confirmada.** La ruta HTTP se cablea a la sesión por `ManagedSession.service`, valida el
  cuerpo antes de resolver y responde `404` cuando no hay nada que resolver —id desconocido, ya
  resuelto o sesión sin la capacidad—, porque una decisión es de un solo uso y no se guarda para más
  tarde. El cliente web la usa con el método que ya existía (`respondApproval`).
- **D86/D87 · Precisadas.** El ámbito de hooks es una precisión de D86 (el bus sigue siendo uno y el
  stream no cambia; lo que se aísla es el registro de observadores) y la copia de definiciones una
  de D87 (el registro de la sesión es un registro con dueño, y la declaración de autorización viaja
  con la definición). No se abren decisiones nuevas: D93–D96 están reservadas a 6.3–6.5.
- **Desvío del plan: sin reloj inyectable.** El plan de fase pedía «reloj y `createId` inyectables».
  El plazo se mide con `setTimeout` real y se prueba con plazos cortos: sin un planificador falso un
  reloj inyectable no permitiría avanzar una espera, así que sería una abstracción sin uso.
  `createId` sí se inyecta, que es lo que hace deterministas las aserciones.

**Validación.** 23 pruebas nuevas netas sobre las 224 del cierre de la 6.1: 18 en
`rorqual/tests/approval.test.ts` —falla cerrado sin decisión, política `allow`/`deny`, resolución
`allowed`/`denied`, plazo con desenlace por defecto, cancelación del run, resolución única e ids
desconocidos, solicitud ya cancelada, descarga de la capacidad con una solicitud pendiente,
aislamiento de ámbitos y observadores entre dos sesiones, la declaración de una tool del árbol raíz,
una tool sin `approval` que no pasa por la política, veto de un observador, política que lanza y
observador que devuelve un valor que no es el sobre, validación de opciones, acceso por `service()`,
composición por defecto y publicación del ámbito en el stream—, 1 en
`rorqual/tests/events-dispatch.test.ts` (el ámbito aísla hooks y delega transporte y diagnóstico), 2
netas en `rorqual/tests/http.test.ts` (tres nuevas por una retirada: ciclo completo por la ruta,
cuerpos y solicitudes inválidas y sesión sin la capacidad), 1 en `rorqual/tests/interactive.test.ts`
(la CLI muestra y resuelve) y 1 neta en `web/tests/client.test.ts` (dos nuevas por una retirada: el
cliente manda la decisión y propaga el `404`). `deno test` pasa con **249 tests**; `deno lint`,
`deno task check` y `deno fmt --check` pasan. Los smokes recorren el ciclo contra un socket real:
`smoke:http` con el cliente HTTP crudo (17 comprobaciones) y `smoke:web` con las mismas
`web/lib/*.js` del navegador (27).

**Corrección de la auditoría adversarial.** Una auditoría adversarial independiente, previa a la
revisión de la entrega, encontró un defecto de orden y tres desajustes menores; los cuatro se
corrigen aquí, con la cobertura que faltaba. Los hallazgos van numerados `A1`–`A4` para no chocar
con los `F1..Fn` de la revisión de la fase.

- **A1 · Orden de la cola viva.** `HarnessEvents.publish` notificaba a los observadores in-process
  antes de encolar en los suscriptores, así que una publicación **anidada** —un auto-aprobador que
  resuelve dentro del despacho de `approval.requested`— adelantaba el frame del desenlace al de la
  solicitud. El backlog quedaba ordenado y la cola viva no: un cliente que casara primero
  `approval.resolved` dejaba la tarjeta colgada. Ahora los suscriptores se llenan antes de invocar a
  los observadores, y la prueba de regresión reproduce el auto-aprobador síncrono y afirma el orden
  de los dos frames (con el orden anterior, la prueba falla). Es un defecto preexistente del bus que
  la 6.2 volvía alcanzable con un patrón natural.
- **A2 · La promesa de `pending()` no se cumplía.** El contrato decía que la vista de pendientes era
  «para que un cliente que llega tarde pueda mostrarlo», pero ninguna ruta la exponía y el cliente
  web reanudaba el stream desde `lastSeq`, posterior al evento: tras recargar la página la solicitud
  no aparecía y el run esperaba hasta el plazo. `GET /sessions/:id` incluye ahora `approvals` —leído
  con `SessionStore.mounted`, que **no** monta el árbol, así que la lectura sigue sin materializar
  la sesión— y el cliente web siembra el panel con ese campo.
- **A3 · Diagnóstico del clasificador.** Un `approval(input)` que lanzaba fallaba cerrado, pero el
  modelo recibía el error crudo en vez del `permission_denied` con «was not authorized» que produce
  cualquier otra negativa del seam. La llamada se envuelve y el motivo del clasificador viaja en la
  denegación; hay prueba del código y del mensaje.
- **A4 · Aritmética del registro.** La enumeración de pruebas mezclaba cifras brutas y netas; queda
  en neto sobre el cierre de la 6.1.

La cobertura que la auditoría señaló como hueco se cierra con tres pruebas más
(`defaultOutcome:
"cancelled"`, resolución cruzada entre sesiones por HTTP y que la copia de
`definitions()` no altere el registro vivo). `deno test` pasa con **255 tests**; `deno lint`,
`deno task check` y `deno fmt --check` pasan.

**Revisión de la entrega (F1–F6).** La revisión de la 6.2 está en `docs/fase-6.2-revision.md`,
**cerrada**: seis hallazgos y las decisiones `R1`–`R7`, aplicadas en el commit de corrección.
Ninguno era un escape de la garantía de cierre —una tool que declara autorización sigue sin
ejecutarse sin un `allowed` explícito—; los tres primeros salieron de una auditoría adversarial con
sondas contra el harness y los transportes reales, y los tres eran bordes del dato que viaja o del
valor que se configura:

- **F1 · `details` que no serializa.** El evento `approval.requested` no se podía serializar
  (circular, `BigInt`), el frame de error cerraba el stream con el mensaje crudo de la excepción, el
  evento quedaba en el backlog —así que toda reconexión volvía a fallar— y `GET /sessions/:id`
  respondía `500` por el mismo `JSON.stringify`: el cliente no veía la tarjeta ni podía cargar la
  sesión, que es justo la ruta que `A2` había cableado. `R1` sanea en el origen
  —`isJsonSerializable` y la marca `UNSERIALIZABLE`, con `kind`/`summary` conservados— y `R2` añade
  la defensa en profundidad: en `sse.ts` un frame ilegible se descarta sin cerrar el stream ni
  copiar la excepción, y el detalle de la sesión mapea las solicitudes con `wireApproval` en vez de
  responder `500`.
- **F2 · `timeoutMs` sin cota.** Por encima de `2^31-1` el temporizador desbordaba y vencía de
  inmediato: un plazo de 30 días se convertía en una denegación instantánea con un motivo falso.
  `R3`: cota validada al construir (`MAX_TIMEOUT_MS`), con el límite en el mensaje.
- **F3 · Veredicto de política inválido.** Un valor que no fuera `allow`/`deny`/`ask` se trataba
  como `ask`, así que un error de la política colgaba el run hasta el plazo, mientras que una
  política que lanza se deniega en el acto. `R4`: solo `ask` consulta y cualquier otro valor deniega
  nombrando el veredicto (`describeVerdict`).

`R5` cerró la mitad de cliente de `A2` en `smoke:web` —solicitud pendiente visible por el detalle y
resuelta sin stream, tres comprobaciones—, `R6` hizo que `details` se muestre donde el contrato
decía que se muestra (`web/lib/approval.js` con el formateador puro, el bloque de la tarjeta, la
línea de la CLI) y `R7` agrupó los menores: `HarnessError("conflict")` para el id duplicado,
precisión del comentario de `cancelled`, guarda de forma de la declaración (`isDeclaration`),
`/approve` en la lista de comandos del README y las dos pruebas que faltaban (registro raíz sin bus
y pareja `events`/`sessionId`). El contexto de la política sin `details` quedó documentado como
decisión, sin cambio de contrato.

Las garantías positivas quedaron verificadas en la misma pasada: el aislamiento de ámbitos de `D86`
en los dos sentidos, la no materialización de `A2`, el orden de `A1` sobre un stream real y el uso
único por solicitud. `deno test` pasa con **266 tests** (11 netos nuevos: 4 en `approval.test.ts`, 2
en `tools-registry.test.ts`, 1 en `http.test.ts`, 1 en `sse.test.ts` y 3 en
`web/tests/client.test.ts`); `deno lint` (79 archivos), `deno task check` y `deno fmt --check` (92)
pasan; `smoke:http` (17) y `smoke:web` (31) recorren el ciclo de approval contra el socket real,
incluidos el `details` y el cliente que llega tarde.

### Fase 6.3 — `shell`

**Alcance implementado.** Los procesos externos llegan como capacidad acotada: `shellProvider`
publica un `ShellService` y `shellTools` registra `run_command`. Cada llamada pasa por cinco puertas
—entrada validada, allowlist, `cwd` dentro de roots, autorización y límites— antes de que el runner
vea nada.

- **Contratos.** `ShellResult` (`code`, `stdout`, `stderr`, `truncated`), `ShellLimits`
  (`timeoutMs`, `maxOutputBytes`), `ShellRunRequest` (command, args, cwd, timeoutMs, maxOutputBytes)
  y `ShellService` (`commands`, `cwdRoots`, `limits`, `run`) en `contracts.ts`, con la key `shell`
  en el mapa `Services`. `HarnessErrorCode` gana `timeout`, distinto del `request_timeout` del
  transporte —el 408 habla del cuerpo de una petición HTTP—: `http.ts` lo mapea a 504 en su mapa
  exhaustivo.
- **Política de rutas compartida.** La resolución canónica que la 6.1 escribió para `fs`
  —normalización léxica, orden de declaración de los roots, `realPath` y contención por segmento— se
  extrae a `capabilities/paths.ts` (`createRootResolver`, `PathPort`, `mapPortError`) y `fs` pasa a
  usarla. `shell` valida con ella el `cwd`: sin `cwd` se usa el primer root declarado —ningún
  proceso hereda el directorio del harness—, y con `cwd` se exige que caiga dentro de un root, con
  symlinks incluidos, y que sea un directorio. La refactorización no cambia el comportamiento de
  `fs`, que sigue verde en sus 18 pruebas.
- **Puerto de procesos.** `CommandRunner.run(spec)` recibe `{command, args, cwd, env, signal}` con
  `cwd` y `env` **completos y obligatorios**: el runner no hereda directorio ni entorno, así que un
  puerto falso y el real ejecutan exactamente lo decidido. El puerto por defecto usa `Deno.Command`
  con `clearEnv`, `stdin: "null"` —un comando no puede robar la terminal a la CLI— y `signal` (Deno
  mata el proceso al abortar). Los errores del puerto se traducen por nombre, como en `fs`.
- **Límites.** Plazo por defecto 30 s y tope de 64 KiB **por flujo**; el provider los declara y una
  llamada puede acortarlos, nunca ampliarlos. Al vencer el plazo o al abortarse el run se aborta la
  señal del runner y la llamada falla con `timeout` o con el motivo del aborto, también cuando el
  runner resuelve en la carrera: un proceso que terminó a destiempo no se presenta como éxito.
- **Texto y entorno.** La salida se decodifica en UTF-8 **con reemplazo**, al contrario que el texto
  de `fs` (F9): la salida de un proceso es arbitraria y un byte inválido no puede convertir un
  comando que terminó bien en un error. `envAllowlist` (por defecto vacía) declara qué variables
  recibe el proceso y `environment` de dónde se copian (por defecto `Deno.env.toObject()`); sin
  permiso para leerlo, la llamada falla con `permission_denied` **antes** de pedir autorización.
- **Tool.** `run_command` con esquema `{command, args?, cwd?}`, argumentos estructurados y nunca una
  cadena de shell, y sin declarar `approval`: la autorización vive en el servicio (D93).
- **Smoke real.** `deno task smoke:shell` es el primer ejercicio de los puertos por defecto
  (`Deno.Command` y `realPath`/`stat` de Deno), que la suite no puede tocar sin permisos: 17
  comprobaciones sobre el propio intérprete de Deno como comando permitido —salida, código de
  salida, stderr, truncado por llamada, el plazo que mata un proceso dormido, el `cwd` real y el
  ciclo de autorización completo, incluida la denegación que no arranca nada—.

**Decisiones.**

- **D93 · Confirmada, con cuatro precisiones.** (1) La autorización vive en el **servicio**, no en
  el clasificador de la tool: `run` autoriza antes de lanzar, así que un llamador directo del
  servicio queda cubierto por la misma puerta que el seam; la tool no declara `approval` para no
  abrir una segunda solicitud por la misma llamada. (2) La allowlist se comprueba **antes** de pedir
  autorización y por comparación exacta: declarar `git` no autoriza `/usr/bin/git`, y un comando no
  declarado no molesta a quien decide. (3) `approval` es una dependencia **opcional** del provider:
  sin ella la capacidad se monta y toda ejecución se deniega con `permission_denied`, el mismo fallo
  cerrado que la 6.2 eligió para una tool sin bus; montada fuera de una sesión (config sin `id`) no
  hay a quién pedir autorización y también deniega. (4) El `cwd` por defecto es el primer root
  declarado, no el directorio del harness.
- **D90/D91 · Precisadas con `ApprovalService.authorize`.** Al implementar apareció que `request`
  **no** aplica la política: la política vivía en el observador del seam, así que una capacidad que
  llamara a `request` directamente —el `shell`— habría ignorado una política `allow` (preguntando
  igual) y una `deny` (colgando el run hasta el plazo en vez de negar). La decisión se extrae a
  `service.authorize(operation)`, que aplica `allow`/`deny`/`ask` y solo publica una solicitud en
  `ask`; el observador del seam pasa a usarla, así que la política no puede divergir entre los dos
  caminos. `request` sigue siendo la consulta sin política y `ApprovalOperation` (`sessionId`,
  `kind`, `tool?`, `input?`, `summary`, `details?`) es lo que la política ve. D91 no cambia: el seam
  sigue siendo la vía de una tool que declara `approval`.
- **Ampliaciones del contrato previsto.** (1) `args` es opcional en `ShellRunRequest` y vale `[]`:
  el esquema de la tool solo exige `command` y un comando sin argumentos es el caso común. (2)
  `ShellService` expone `commands`, `cwdRoots` y `limits`, como `FsService` expone roots y límites,
  para que la tool describa lo que hará y las pruebas no adivinen. (3) `timeout` entra en
  `HarnessErrorCode` en vez de reutilizar `request_timeout`, que el transporte reserva al cuerpo de
  una petición.
- **Límites conocidos que no se cierran aquí.** El tope de bytes protege el contexto y no la
  memoria: el runner materializa la salida antes de devolverla, como el `fs` de la 6.1 con
  `maxBytes`. El abort mata al hijo directo, no a sus descendientes, y el `cwd` se resuelve por ruta
  y no por descriptor (la misma ventana que **P9.7**). Quedan como deuda **P9.9**, con P9.7 ampliada
  a las dos capacidades.

**Validación.** 29 pruebas nuevas netas sobre las 266 del cierre de la 6.2: 28 en
`rorqual/tests/shell.test.ts` —allowlist exacta y previa a la autorización, fallo cerrado sin
`approval` y sin sesión, políticas `deny` y `ask`, la solicitud con `cwd` y detalle resueltos,
resumen acotado, plazo que mata, cancelación que aborta la señal del runner, un runner que resuelve
tras el aborto, truncado por flujo y tope que cabe justo, acortar límites sin ampliarlos, salida no
UTF-8, traducción de errores del runner, validación de `cwd` (relativo, absoluto, `..`, symlink,
archivo, inexistente), varios roots, filtrado de entorno, denegación sin permiso de entorno,
validación del input del servicio y de las opciones del provider, alta y retirada de la tool, input
de la tool, una sesión compuesta que ejecuta el comando por la tool y por el agent loop, y una
sesión sin `approval` que deja la denegación como resultado de tool— y 2 en
`rorqual/tests/approval.test.ts` (`authorize` aplica la política y solo consulta en `ask`;
`authorize` recibe `tool`/`input` y un veredicto inválido deniega en el acto). `deno test` pasa con
**296 tests**; `deno lint` (83 archivos), `deno task check` y `deno fmt --check` (96) pasan. Los
tres smokes que ya existían siguen verdes (`smoke:store`, `smoke:http` 17, `smoke:web` 31) y
`smoke:shell` es nuevo (17 comprobaciones).

**Auditoría adversarial (A1–A4).** Una pasada de catorce sondas contra el harness y el transporte
reales —no contra la lectura del código— encontró cuatro defectos, corregidos aquí con su cobertura
antes de la revisión de la entrega. Ninguno era un escape de la garantía de cierre: en ninguna sonda
se lanzó un proceso sin allowlist y una decisión `allowed`.

- **A1 · Un `argv` gigante tumbaba el stream y dejaba la solicitud sin ver.** La sonda monta una
  sesión real con `shellProvider`, un LLM que pide `run_command` con un argumento de 2 MB y el
  transporte HTTP/SSE: la traza da
  `ready, run.started, run.message, error
  {"code":"stream_overflow"}` —el frame del mensaje del
  asistente con la llamada no cabe en el presupuesto de 1 MiB—, `approval.requested` no llega nunca
  (el cliente no puede aprobar y la solicitud solo se cierra por plazo) y el detalle de la sesión
  engorda hasta los 2 MB. Es el hermano de la 6.2 F1 por la puerta del tamaño y no de la
  serialización. Se corrige en los dos extremos: (1) en el origen, el `details` de la solicitud
  acota el `argv` a 4 KiB de preajuste y marca lo omitido
  (`argsOmitted: { arguments, characters }`), con `command` y `cwd` completos, así que quien decide
  ve qué comando es y cuánto no se le muestra; (2) en el transporte, un frame que **por sí solo**
  supera `maxBufferedBytes` se descarta en vez de cerrar el stream —el `id` de secuencia deja ver el
  hueco y el historial completo sigue en `GET /sessions/:id`—, y el cierre por desbordamiento queda
  para el cliente que no drena, que es lo que D68 quiso acotar. La sonda repetida da
  `ready, run.started,
  run.message, approval.requested, approval.resolved, …, run.completed`, sin
  `error`, con un solo proceso lanzado tras la aprobación. El descarte no engorda
  `events.dropped()`, que cuenta la cola del suscriptor y no los frames del cuerpo; la marca la da
  la secuencia.
- **A2 · La copia del entorno leía la cadena de prototipos.** `source[name]` sobre el objeto que
  entrega `environment` copiaba una variable «permitida» que solo existía en su prototipo, y el
  resultado se construía por asignación, así que un nombre `__proto__` real (POSIX lo admite) no
  viajaba como variable. Ahora la copia exige propiedad propia (`Object.hasOwn`) y el entorno se
  construye con `Object.fromEntries`, que crea propiedades propias.
- **A3 · Las listas de configuración aceptaban NUL.** `commands`, `cwdRoots` y `envAllowlist`
  admitían entradas con byte NUL —un comando que nunca coincidirá, un root que el sistema no puede
  resolver, una variable que no existe— porque la validación solo miraba que fueran cadenas no
  vacías. Se rechazan al construir, con la misma regla que la entrada de una llamada.
- **A4 · El resumen podía partir un par suplente.** El corte del resumen era por unidades UTF-16,
  así que un resumen con caracteres astrales podía terminar en medio carácter. Ahora corta por
  puntos de código.

**Sondas que no encontraron defecto** (garantías verificadas, no inferidas): abortar durante la
solicitud de autorización no lanza el proceso y el run termina `cancelled`; una aprobación `allowed`
y un abort en el mismo tick tampoco lanzan nada; `approval` montado **después** de `shell` en la
composición funciona (la lectura es perezosa) y retirarlo en caliente deniega; los roots del `cwd`
se canonicalizan tarde, un root que aparece después se recoge y un symlink reapuntado fuera se
rechaza en la llamada siguiente; una política asíncrona o con un veredicto inválido deniega en el
acto; la entrada con NUL, el truncado a mitad de una secuencia UTF-8 y `shellTools` sin
`shellProvider` —no cuelga: la fiber no se activa y no registra nada— se comportan como el contrato
dice. `cwd: ""` se resuelve al primer root, como cualquier ruta relativa vacía de la política
compartida; queda como precisión documentada y no como cambio.

Las cuatro correcciones añaden 5 pruebas netas (4 en `rorqual/tests/shell.test.ts` y 1 en
`rorqual/tests/sse.test.ts`, más el ajuste de la prueba de desbordamiento para que siga midiendo el
cliente que no drena): `deno test` pasa con **301 tests**; `deno lint`, `deno task check` y
`deno fmt --check` pasan; `smoke:shell` sigue verde.

**Revisión de la entrega (F1–F4).** La revisión de la 6.3 está en `docs/fase-6.3-revision.md`,
**cerrada**: cuatro hallazgos y las decisiones `R1`–`R5`, aplicadas en el commit de corrección.
Ninguno era un escape de la garantía de cierre —ningún subprocess se lanza sin allowlist y decisión
`allowed`—; los tres primeros son de declaración y de superficie, y el cuarto de documentación de
uso:

- **F1 · La salida del `shell` respecto al seam de tools no estaba dicha ni probada.** La
  autorización vive en el servicio —lo que cubre al llamador directo—, así que `run_command` **no**
  pasa por el waterfall `tools.pre_execute`: un observador de ese hook no la ve ni puede vetarla, y
  la autoridad es la política de `approvalComponent`. La revisión de la 6.2 había pedido repetir esa
  consecuencia de D86 para quien monte `shell`; no estaba en el registro ni en el README, y ninguna
  prueba fijaba el comportamiento. Queda documentada en el encabezado del módulo, en el contrato de
  `ShellService` y en la nota de approval del README, y probada con un observador del seam que veta
  todo y un proceso que se lanza igual.
- **F2 · `paths.ts` exportaba ayudantes internos que nadie fuera usa.** La extracción dejó públicos
  `IS_WINDOWS`, `SEGMENT_SEPARATORS`, `isAbsolutePath`, `isInside`, `normalizeRelative` y
  `errorName` —detalle de la política—, lo que invita a que otra capacidad escriba su variante de la
  frontera. La superficie queda en `PathPort`, `RootResolution`, `createRootResolver`, `childPath` y
  `mapPortError`.
- **F3 · Tres límites operativos sin documentar.** Un intérprete en la allowlist (`sh`, `python`, el
  propio `deno`) equivale a permitirlo todo —y el smoke permite `Deno.execPath()`, así que el
  ejemplo invitaba a copiarlo sin la advertencia—; un `maxOutputBytes` por encima del presupuesto
  del stream hace que el frame del resultado se descarte (A1) y el cliente pierda ese mensaje en
  vivo; y el root por defecto del `cwd` es el directorio real del proceso, que un `fileSystem`
  inyectado puede no conocer. Los tres quedan escritos en las opciones, en el módulo y en el smoke.
- **F4 · El README no explicaba cómo se compone la capacidad ni qué permisos pide.** El índice de
  ejemplos gana la composición por sesión (`approvalComponent` + `shellProvider` + `shellTools` +
  `agentComponent`), los permisos (`--allow-run`, `--allow-read` para los roots del `cwd` y
  `--allow-env` solo si `envAllowlist` copia variables) y la advertencia del intérprete.

Las garantías positivas quedaron verificadas en la misma pasada: ningún proceso sin allowlist y
`allowed` (política `deny`, sin `approval`, sin sesión, autorización retirada y run cancelado
durante la espera), el `cwd` sin escapes por `..`, ruta absoluta, symlink o archivo, límites que se
acortan y no se amplían, la cancelación que aborta la señal del runner y el aislamiento por sesión.
`deno test` pasa con **302 tests** (33 en `shell.test.ts`, 13 en `sse.test.ts`, 29 en
`approval.test.ts`); `deno lint` (83 archivos), `deno task check` y `deno fmt --check` (97) pasan;
`smoke:shell` (17), `smoke:http` (17), `smoke:web` (31) y `smoke:store` pasan.

**Excepciones registradas al cierre.** Dos cosas de la validación de la fase quedan anotadas aquí
para que el registro no dependa de la memoria:

- **Un contrato de transporte sí cambió.** La validación de la fase dice que nada de la 6.x cambia
  los contratos de transporte ya cerrados; la corrección `A1` cambió uno a propósito:
  `stream_overflow` deja de dispararse por un frame que por sí solo no cabe en el presupuesto —se
  descarta y el stream sigue, con el hueco visible en la secuencia del `id`— y queda para el cliente
  que no drena, que es lo que D68 quiso acotar. El cambio está en el contrato de `SseOptions`, en el
  README, en la revisión de la 6.3 y como deuda **P9.10** (el descarte no se cuenta ni se avisa al
  cliente).
- **`smoke:external` no existe, y su mitad de `shell` se cubrió por otra vía.** El plan pedía un
  smoke con puertos falsos para `shell`; la 6.3 puso `smoke:shell` con los puertos **reales** —el
  `Deno.Command` que la suite no puede tocar sin permisos— y la mitad de puertos falsos vive en las
  33 pruebas de `shell.test.ts`. La mitad de `web` del smoke planificado queda para la 6.4, que
  decidirá entre escribirlo o dar a cada capacidad su propio smoke de puertos falsos.

### Fase 6.4 — `web`

**Alcance implementado.** La red llega como capacidad acotada: `webProvider` publica un `WebService`
y `webTools` registra `http_fetch`. Cada salto —la URL pedida y cada redirect— pasa por cinco
puertas antes de que el puerto de red vea nada: entrada validada, URL parseada y normalizada,
allowlist de hosts, bloqueo de red privada y autorización (solo en los métodos que mutan).

- **Contratos.** `WebLimits` (`timeoutMs`, `maxBytes`, `maxRedirects`), `WebFetchRequest` (url,
  method, headers, body, timeoutMs, maxBytes), `WebResponse` (status, statusText, url, headers,
  text, bodyData, bytes, truncated, redirects) y `WebService` (`hosts`, `methods`, `limits`,
  `fetch`) en `contracts.ts`, con la key `web` en el mapa `Services`. **Sin códigos de error
  nuevos**: el mapa exhaustivo `STATUS_BY_CODE` de `http.ts` ya cubre `permission_denied` (host,
  esquema, método, red privada y denegación), `too_large`, `timeout` y `not_found` (DNS), y un
  código nuevo habría obligado a tocar el transporte.
- **URL como primera frontera.** `new URL` parsea y **normaliza** antes de comparar, así que las
  formas encubiertas de loopback (`http://2130706433/`, `http://0x7f000001/`, `http://127.1/`)
  llegan ya como `127.0.0.1`. Solo `http:`/`https:` —`file:`, `data:` y `blob:` no son red, y un
  `fetch` a `file:` leería el disco saltándose `fs` y su política de roots— y se rechazan las
  credenciales embebidas, que viajarían como `Authorization` sin que nadie las declarara.
- **Allowlist exacta.** Cada entrada es `host[:puerto]`, comparada por host normalizado a minúsculas
  y puerto explícito; el puerto por defecto del esquema se colapsa, así que `example.com` coincide
  con `http://` y `https://` y `example.com:8443` solo con el 8443. La clave de host canonicaliza
  además las IPv6 a su forma hexadecimal completa, la misma que produce el parser: sin eso,
  `[::ffff:127.0.0.1]` declarado nunca coincidiría con la petición, que llega como
  `[::ffff:7f00:1]`.
- **Red privada.** Un puerto `WebResolver` inyectable (por defecto `Deno.resolveDns` con `A` y
  `AAAA`) resuelve el host y se deniega si el nombre es `localhost`/`*.localhost`, si es un literal
  privado o si **alguna** dirección resuelta cae en rango privado: loopback, RFC1918, link-local,
  CGNAT (`100.64/10`), multicast, reservado (`0/8`, `192.0.0/24`, `198.18/15`, `>=224`) y sus
  equivalentes IPv6 (`::1`, `fe80::/10`, `fec0::/10`, `fc00::/7`, `ff00::/8`, NAT64, documentación),
  incluidas las IPv4 mapeadas y las de NAT64, que se traducen a su IPv4 y se reclasifican. Un host
  que no publica direcciones se deniega en vez de dejar que `fetch` lo intente.
- **Autorización (D94).** `GET` y `HEAD` solo leen y no consultan; `POST`, `PUT`, `PATCH` y `DELETE`
  pasan por `approval.authorize({kind: "web.mutate"})` **antes** de salir, con fallo cerrado en los
  tres bordes (sin `approval` montado, sin sesión, o con un desenlace que no sea `allowed`). La
  autorización vive en el servicio y no en el clasificador de la tool —lección F1 de la 6.3—, así
  que cubre al llamador directo y la llamada **no** viaja por el waterfall `tools.pre_execute`.
- **Redirects.** Se siguen manualmente (`redirect: "manual"`, que en Deno expone el `Location` de la
  respuesta) y **cada salto** vuelve a pasar por esquema, allowlist y red privada, con el `Location`
  resuelto contra la URL actual. Una decisión de autorización cubre la cadena entera: una
  redirección no puede ampliar la autoridad, solo quedarse corta. Al cambiar de origen se descartan
  las cabeceras sensibles (`authorization`, `cookie`, `proxy-authorization`) y al degradar el método
  a `GET` (303, y 301/302 desde `POST`) se descarta el cuerpo y sus cabeceras.
- **Límites del provider, acortables y no ampliables.** Plazo 30 s (cubre la cadena completa y
  también la primera resolución, que es red), tope de cuerpo 1 MiB, tope de cuerpo de petición 256
  KiB y 5 redirects. El cuerpo se lee del stream por tramos —no con `text()`— porque el recorte se
  decide sobre bytes; `truncated` mira el stream real, así que un cuerpo que cabe **justo** en el
  tope no se marca recortado. `text` es una decodificación tolerante y `bodyData` los bytes: un
  cuerpo binario no puede convertir una respuesta correcta en un error de la capacidad.
- **Tool.** `http_fetch` con esquema `{url, method?, headers?, body?}`, sin declarar `approval` (la
  puerta es el servicio) y sin exponer `timeoutMs`/`maxBytes`: el modelo no decide sus propios
  límites.
- **Defectos que encontró la propia suite, corregidos antes de la revisión.** (1) El plazo no era
  exigible sobre la resolución: `Deno.resolveDns` **no acepta** un `AbortSignal`, así que un DNS que
  no contesta dejaba la promesa pendiente para siempre y el `timeout` no llegaba —se corrige con una
  carrera (`resolveOrAbort`) entre el resolvedor y la señal, que además hace que la cancelación
  corte la comprobación de red—. (2) Un cuerpo que llenaba **exactamente** el tope se marcaba
  recortado. (3) El clasificador IPv4 trataba cualquier valor que no fuera una IPv4 con puntos como
  privado, lo que denegaba **cualquier nombre de host** antes de resolverlo; y la comprobación de
  IPv6 se hacía por prefijo de cadena, que no reconoce las formas que produce el parser
  (`::ffff:7f00:1`) ni `::1`. (4) `maxBodyBytes` estaba declarado pero no se aplicaba. (5) El método
  por defecto se resolvía tarde, así que un `GET` con cuerpo se colaba.
- **Smoke real.** `deno task smoke:web-cap` cubre el puerto que la suite no puede tocar con los
  puertos por defecto de Deno: 22 comprobaciones contra un servidor local de verdad —cuerpo,
  cabeceras, tope de bytes, plazo que corta una respuesta lenta, allowlist, red privada con y sin
  `allowPrivateNetworks`, revalidación de redirects y el ciclo de autorización de una mutación, cuya
  denegación no manda nada—. Con esto se cierra la mitad de `web` que la 6.3 dejó pendiente de
  `smoke:external`: el hueco que valía la pena era el puerto **real**, no un segundo smoke de
  puertos falsos que no añadiría nada sobre `web.test.ts`.

**Decisiones.**

- **D94 · Confirmada, con cuatro precisiones.** (1) El bloqueo de red privada se comprueba por
  **nombre y por dirección resuelta**, y denegar cuando no hay direcciones es parte de la garantía:
  es una lista de bloqueo, así que lo dudoso se deniega. (2) La autorización cubre la **cadena** de
  redirects y no cada salto: la allowlist y la red privada se revalidan en cada uno, la autoridad no
  se amplía. (3) `allowPrivateNetworks` es una concesión explícita del montaje —solo para un
  servicio local declarado en la allowlist—, no un ajuste de la llamada: el modelo no puede
  habilitarla. (4) El contrato `WebResponse` se aparta del borrador del plan en `text`/`bodyData` en
  lugar de `body` (el recorte se decide sobre bytes y un cuerpo binario no se promete como texto
  válido) y añade `statusText`, `url` y `redirects`, que es lo que hace falta para auditar por dónde
  pasó la petición.
- **La autorización vive en el servicio.** Es la misma precisión que la 6.3 hizo sobre D93 y por la
  misma razón: el `web` de una sesión es alcanzable como `session.service("web")`, así que una
  capacidad que autorizara solo en la tool dejaría esa puerta abierta. Se repite aquí porque es el
  error natural de quien monte `web`, y la prueba que lo fija —un observador del seam que veta
  **todo** y una mutación que sale igual— está en `web.test.ts`.
- **P9.11 · Ventana TOCTOU del DNS (deuda nueva).** La comprobación de red privada resuelve el host
  y `fetch` vuelve a resolver por su cuenta, así que un DNS que cambie de respuesta entre ambas —DNS
  rebinding— alcanzaría una dirección privada. En Deno 2.9.7 `Deno.createHttpClient({ dial })` **no
  invoca el callback** (sonda reproducible: la petición va por resolución normal), así que no hay
  fijación de conexión sin un proxy CONNECT propio, que se decide fuera de esta entrega. Es la misma
  clase de ventana que **P9.7** abrió para `fs` y el `cwd` de `shell`.

**Validación.** `deno test` pasa con **368 tests** (66 en `web.test.ts`, 33 en `shell.test.ts`, 29
en `approval.test.ts`); `deno lint` (86 archivos), `deno task check` y `deno fmt --check` (101)
pasan; `smoke:web-cap` (22, con el `fetch` real), `smoke:shell` (17), `smoke:http` (17), `smoke:web`
(31) y `smoke:store` pasan. Las garantías positivas que fija la suite: ningún host fuera de la
allowlist ni en red privada llega al puerto; un redirect no puede salir de la política ni ampliar la
autoridad; ninguna mutación sale sin decisión `allowed` (sin `approval`, sin sesión, con `deny` y
con `ask` sin resolver); los límites se acortan y no se amplían; y el aislamiento por sesión se
mantiene.

**Cierre de la revisión (2026-10-16).** La entrega quedó revisada y cerrada en
`docs/fase-6.4-revision.md`: la auditoría previa encontró y corrigió los cinco defectos `A1`–`A5`
(arriba), y la revisión de la entrega contra el plan solo añadió dos huecos de **cobertura** y de
higiene del workspace, ninguno un escape de la garantía de cierre:

- **F1 · La degradación de 301/302 con `POST` no estaba probada.** `redirectMethod` degrada a `GET`
  en 303 siempre y en 301/302 solo desde `POST`, descartando el cuerpo y sus cabeceras; la suite
  cubría 303 y 307, así que la regla que usa la mayoría de los servidores para redirigir un
  formulario era una decisión revertible sin que nadie lo notara. Queda fijada con una prueba.
- **F2 · `.scratch/` no estaba excluido del workspace de Deno.** La auditoría congeló el commit
  revisado en `.scratch/frozen-8787634` para detectar desviaciones y `deno test` tipó ese snapshot
  como código del proyecto (8 errores espurios). Entra en `exclude` (workspace), `fmt.exclude`,
  `lint.exclude` y `test.exclude`, como `research/`, además de `.gitignore`.

Las sondas P1–P15 de esa revisión están en el documento: formas encubiertas de loopback (decimal,
hex, octal, `127.1`), IDN y punycode, IPv6 mapeadas y NAT64, `Location` relativo, relativo al
protocolo e ilegible, cadenas de redirects, cabeceras repetidas y el reparto de cabeceras sensibles
en un redirect cross-origin por el puerto **real**. El límite que queda es **P9.11** (la ventana
entre la comprobación de red privada y la conexión real), declarado y acotado.

### Fase 6.5 — intercepción, metadata y reversibilidad

**Alcance implementado.** La política se vuelve viva por sesión, cada operación mediada declara y
registra su clase de reversibilidad, y el pipeline de tools se completa con el waterfall de
intercepción del resultado. Con esta entrega cierra la Fase 6.

- **Política viva por sesión (D95/D96).** `FsService.update`, `ShellService.update`,
  `WebService.update` y `ApprovalService.update` sustituyen la política de la sesión sin recargar la
  fiber y el cambio aplica a la operación siguiente. El estado mutable nace en cada `apply` y no al
  construir el provider: el store reutiliza el mismo `Component` para todas las sesiones de una
  composición, así que un estado capturado en la construcción se compartiría y la actualización de
  una sesión filtraría a las demás. `limits` pasa a ser un getter de la instantánea vigente y las
  descripciones de tool que incrustan un límite se computan al leerlas, para que el modelo no vea el
  valor anterior a un `update`. `events` pasa a ser dependencia **obligatoria** de `fs`, `shell` y
  `web` (como ya lo era de `approval`).
- **Qué es política y qué exige recomponer.** Vivos: los límites operacionales (`maxBytes`,
  `maxEntries`, `timeoutMs`, `maxOutputBytes`, `maxRedirects`, `maxBodyBytes`), la auditoría y las
  trazas por observadores del hook, y la **autoridad** de `approval` —la política
  `allow`/`ask`/`deny`—. No vivos: las allowlists (`roots`, `cwdRoots`, `hosts`, `commands`,
  `methods`, `allowPrivateNetworks`) y los puertos o la identidad del provider (`fileSystem`,
  `runner`, `fetch`, `resolver`, `environment`, `createId`). `readPolicyPatch`, compartido en
  `capabilities/policy.ts`, rechaza esas claves con `TypeError` y los valores se validan con las
  mismas reglas que el montaje —los validadores de límites que `shell` y `web` duplicaban viven ahí
  desde ahora—. Es la lectura de **D95**: la intercepción de Rorqual es política de capacidad y no
  `ctx.intercept`; la vuelta es **P9.1** y el ámbito de acceso no vivo es **P9.12**.
- **Metadata y reversibilidad (D96).** `Reversibility` (`reversible`/`compensable`/`irreversible`) y
  `OperationMetadata` (`{ service, operation, reversibility }`) en `contracts.ts`. Cada operación de
  puerto emite por el hook in-process `capability.operation` —modo `serial`: observa y no veta ni
  reetiqueta— **antes del efecto** y después de las puertas de política, así que una operación
  denegada no emite. Clases: `fs` lectura → reversible; `web` `GET`/`HEAD` → reversible; `shell.run`
  y `web` que muta → irreversible; `compensable` no tiene operación todavía (**P9.2**). El registro
  y la retirada de una tool son efecto de la composición, y `approval` ya publica sus transiciones
  como `approval.requested`/`approval.resolved`, así que ninguno de los dos emite. El store persiste
  `{"type":"operation",…}` en el `.jsonl` con una cola de escrituras serializada —el registro
  precede al mensaje que lo provocó— y `readSessionFile` acepta y salta el tipo. El formato deja de
  ser compatible hacia atrás: un binario anterior a esta entrega pone en cuarentena una sesión con
  registros `operation`, que es no destructiva. El stream de transporte no cambia (D86): la metadata
  no entra en `HarnessEvent` ni en SSE.
- **Intercepción del resultado.** `toolsProvider` despacha el waterfall `tools.post_execute` con
  `{ request, result }`: `undefined` conserva el resultado, un sobre lo reemplaza y `veto(...)` lo
  corta con `permission_denied`, que el agent loop registra como un mensaje `tool` más y el run
  termina. Un observador que lanza veta con `crashed: true`. Un fallo del cuerpo de la tool no pasa
  por el hook: sin resultado no hay intercepción.

**Decisiones.**

- **D95 · Confirmada.** La intercepción vive en Rorqual como política de capacidad —los seams de
  tools y la política de `approval`— y no se implementa `ctx.intercept` de Stroma. Deuda **P9.1**.
- **D96 · Confirmada, con dos precisiones.** (1) El hook de auditoría es `serial`: observa y no
  veta; bloquear una operación sigue siendo competencia de `approval` (como en `shell` y `web`) y de
  `tools.post_execute`, así que nadie puede reetiquetar la clase de un efecto. (2) `update`
  distingue política de identidad: un cambio de proveedor exige recomponer y no se finge como
  actualización viva.
- **R1–R5 de la revisión** (`docs/fase-6.5-revision.md`): la intercepción de resultados cubre solo
  el camino feliz; la autoridad viva no toca operaciones en vuelo; `maxBodyBytes` se actualiza en
  vivo pero no entra en `WebLimits`, que describe la respuesta; la auditoría es in-process y de
  confianza, no a prueba de un componente hostil; y `compensable` sigue sin operación.

**Auditoría y revisión.** La auditoría previa encontró **A1**: el store construía el registro de
auditoría con `{ type: "operation", ...metadata }`, así que una emisión con un `type` propio lo
sobrescribía, el lector veía un `message` sin mensaje y ponía la sesión en cuarentena. Se corrige
construyendo el registro campo a campo y la prueba falla contra el código anterior (sonda
reproducible). La revisión de la entrega contra el plan no añadió defectos: **F1–F4** son
documentación y encuadre —el alcance de `post_execute`, las solicitudes de `approval` en vuelo, la
asimetría de `maxBodyBytes` y el límite de confianza del hook— y están en
`docs/fase-6.5-revision.md`, con las sondas P1–P8.

**Validación.** `deno test` pasa con **401 tests** (33 en `interception.test.ts`); `deno lint` (88
archivos), `deno task check` y `deno fmt --check` (104) pasan; los smokes `store`, `shell` (17),
`web-cap` (22), `http` (17) y `web` (31) pasan. Las garantías positivas que fija la suite: ninguna
operación que toca un puerto externo queda sin clase registrada; una operación denegada por la
política no emite; el stream SSE no recibe registros de operación; un `update` no cruza de sesión ni
acepta una clave de identidad; una emisión no puede cambiar el tipo del registro; y un resultado
vetado llega al loop como mensaje `tool` sin romper el run.

---

## Portabilidad — Fases 0, 1 y 2: Stroma y Rorqual sin Deno

### Fase 1 — Stroma sin Deno

**Alcance.** Rama `portabilidad` (un solo branch para las fases 0–2), sobre `5203814` (cierre de la
6.5). Implementa las fases 0 y 1 de [`docs/stroma-portabilidad.md`](stroma-portabilidad.md): decidir
la costura del loader y dejar el núcleo de Stroma sin dependencia de ningún host. No toca Rorqual.

**Lo implementado.** `toBase` en [`loader.ts`](../stroma/packages/core/src/loader/loader.ts) ya no
consulta el directorio de trabajo: sin `base` explícita resuelve contra el directorio del módulo del
loader (`import.meta.url`). Con `base` el comportamiento no cambia. Se actualizaron los comentarios
de `LoaderOptions`, [`import-component.ts`](../stroma/packages/core/src/loader/import-component.ts)
y [`normalize-component.ts`](../stroma/packages/core/src/loader/normalize-component.ts) para que el
núcleo no nombre ningún host, y [`examples/loader.ts`](../examples/loader.ts) pasa `base` explícita
y usa URLs relativas. El comando del ejemplo se corrigió a `deno run --allow-read`
([`examples/README.md`](../examples/README.md)): el permiso ya era necesario para el `import()`
dinámico y la documentación no lo decía.

**Decisiones.**

- **D97 · Base explícita con fallback `import.meta.url` — abierta.** El default del loader deja de
  ser el `cwd` del proceso y pasa a ser el directorio del módulo del loader. `base` sigue siendo
  opcional para no romper `new Loader(ctx)`; pasar la base es el patrón recomendado y documentado.
  Queda abierta la forma A del documento (base obligatoria): es la recomendación para cuando el
  coste de romper la firma sea aceptable.
- **Chequeo de CI más estricto que el plan.** `deno task check:no-deno` busca `Deno.`, `process.`,
  `node:` y `Bun.` en `stroma/packages/core/src`. El `grep` del plan solo cubría `Deno\.` y el
  principio 1 del documento prohíbe también las otras formas; al no quedar menciones en comentarios,
  no hace falta excluirlos.

**Sonda y revisión.** La prueba negativa de la costura —sin `base` no se resuelve contra el `cwd`—
se ejecutó contra el código con el default anterior y falló como se esperaba: el reporte era
`IMPORT_FAILED` (la ruta no existía bajo el `cwd`) en lugar de `INVALID_COMPONENT` (el módulo se
resuelve junto al loader y falla la normalización). El chequeo de CI se probó introduciendo un
archivo con `Deno.cwd()` y `process.version`: sale con código 1 y nombra las dos líneas.

**Validación.** `deno test` pasa con **403 tests** (401 previos + 2 de
[`loader-base.test.ts`](../stroma/packages/core/tests/loader/loader-base.test.ts)); `deno lint` (89
archivos), `deno fmt --check` (108) y `deno task check` pasan; `deno task check:no-deno` sale con 0;
`deno run --allow-read examples/loader.ts` recorre el ciclo completo.

### Fase 2 — Rorqual con plataforma

**Alcance.** Misma rama `portabilidad`, sobre el commit de la Fase 1. Saca los defaults de Deno de
las capacidades y los concentra en [`src/platform/deno.ts`](../rorqual/src/platform/deno.ts), que es
el único módulo de `rorqual/src` que nombra el host. El harness no lo importa: se expone como
subpath (`@rorqual/harness/platform/deno`) y `mod.ts` no lo reexporta, así que bundlear el harness
para otro runtime no arrastra `Deno.*`.

**Lo implementado.**

- **Puertos obligatorios, sin default deprecado.** `fsProvider` exige `fileSystem`, `shellProvider`
  exige `runner`, `fileSystem` y `cwdRoots`, `webProvider` exige `resolver`, `sessionStoreComponent`
  exige `fileSystem` y `httpComponent` exige `serve` (`null` sigue desactivando el bind). El default
  deprecado habría obligado al harness a importar la plataforma, que es la dirección que la regla de
  oro prohíbe.
- **`pathStyle` en el puerto.** `PathPort` —y `FileSystemPort`, que hereda de él— declara
  `"posix" | "win32"`. [`paths.ts`](../rorqual/src/capabilities/paths.ts) pierde el `Deno.build.os`
  de módulo: las reglas (separador, ruta absoluta, contención, normalización) se eligen por
  `pathStyle` y un valor desconocido lanza `TypeError` en vez de caer en POSIX.
- **`cliComponent.input` pasa a `stdin`**, una fábrica `(signal) => AsyncIterable<string>`: la
  entrada se cierra con la invocación y cada `run()` tiene la suya. `readStdinLines` se mudó a la
  plataforma.
- **`web` conserva el `fetch` estándar** como default —es API Web, no un host— y exige `resolver`,
  que es lo que el estándar no ofrece.
- **`shell` falla al construir** si `envAllowlist` no está vacío y no hay puerto de entorno: sin él
  arrancaría un proceso con un entorno que la composición creía poblado.
- `examples/*` y los snippets de [`examples/README.md`](../examples/README.md) y
  [`docs/guia-uso.md`](guia-uso.md) pasan la plataforma explícita.

**Decisiones.**

- **D98 · El harness no importa ninguna plataforma; los puertos son obligatorios — abierta.** Se
  descarta la ventana de deprecación del documento: romper la firma una vez cuesta menos que
  arrastrar un default que viola la regla de oro. `Platform` como bundle queda **aplazado**: cada
  provider pide solo los puertos que usa, y el bundle se añadirá como azúcar si la Fase 3 demuestra
  que repetir cuatro líneas en cada entrypoint es el coste real.
- **D99 · `pathStyle` vive en el puerto de rutas — abierta.** No es una opción del provider: quien
  resuelve rutas es quien sabe cómo se escriben en su host, y una sola fuente de verdad evita que un
  `fs` POSIX y un `cwd` win32 convivan en la misma composición.

**Sonda y revisión.** El chequeo `deno task check:no-deno` se amplió a `rorqual/src` con
`--exclude-dir=platform`: `grep -RInE "Deno\.|process\.|node:|Bun\." rorqual/src` devuelve
exactamente un archivo, `src/platform/deno.ts` (21 coincidencias). Los cinco smokes se ejecutaron
con los puertos reales de la plataforma y salen con 0, así que la costura no dejó ninguna capacidad
sin su adapter. La validación de opciones de `webProvider` se reescribió con un helper `options()`:
la allowlist y el resolvedor son los dos datos que una composición válida necesita, y las aserciones
hablan solo del que prueban.

**Deuda nueva.** **P10.1**: el `web` de Deno conserva la ventana TOCTOU de DNS (**P9.11**) —ahora el
resolvedor es un puerto explícito, así que un host con `dial` propio puede cerrarla sin tocar la
capacidad—. **P10.2**: `sessions.ts` une rutas con `/` y su puerto no declara `pathStyle`; el
`.jsonl` de un host `win32` necesita que esa semántica llegue también al store.

**Validación.** `deno test` pasa con **408 tests** (403 de la Fase 1 + 5 de
[`paths.test.ts`](../rorqual/tests/paths.test.ts)); `deno lint` (91 archivos), `deno fmt --check`
(110) y `deno task check` pasan; `deno task check:no-deno` sale con 0; los cinco smokes `store`,
`shell`, `web-cap`, `http` y `web` salen con 0.

### Fase 3 — Node y Bun

**Alcance.** Misma rama `portabilidad`, sobre la Fase 2. Implementa
[`src/platform/node.ts`](../rorqual/src/platform/node.ts) y
[`src/platform/bun.ts`](../rorqual/src/platform/bun.ts) —los mismos ocho puertos que la plataforma
de Deno— y una suite que ejecuta **la misma batería** en los tres runtimes: 408 tests en Deno, 416
en Node (408 + 8 de conformidad) y 8 de conformidad en Bun. La composición y los comandos de cada
runtime, con lo que todavía no funciona marcado, están en las guías de [`Node`](guia-node.md) y
[`Bun`](guia-bun.md).

**Lo implementado.**

- **Traducción de errores en la frontera.** Las capacidades leen el `name` del error (`NotFound`,
  `NotADirectory`, `PermissionDenied`, `FilesystemLoop`), y Node informa un `code` (`ENOENT`,
  `ENOTDIR`, `EACCES`/`EPERM`, `ELOOP`). El adaptador traduce en el puerto y conserva el original
  como `cause`; la política de `paths.ts` no cambia y sigue sin inventar códigos que el host no dio.
- **Grupo de procesos.** El runner usa `spawn` con `detached` en POSIX y mata con
  `process.kill(-pid)`, así que abortar alcanza a los descendientes de un `sh -c` y no solo al hijo
  directo; en Windows usa `taskkill /T`. El entorno es exactamente el que la capacidad pasó: con
  `env` explícito Node no hereda nada.
- **Sin entorno heredado ni entrada compartida.** `stdio: ["ignore", "pipe", "pipe"]` y `env`
  completo, la misma garantía que documenta `CommandRunSpec`.
- **Servidor.** `node:http` con conversión `IncomingMessage` → `Request` y `Response` → respuesta,
  `duplex: "half"` para el cuerpo que es un stream, y `closeAllConnections()` en `shutdown` para que
  un SSE abierto no deje el cierre esperando.
- **Resolver.** `node:dns/promises`; `ENOTFOUND` y `ENODATA` se traducen a lista vacía porque un
  host puede publicar solo `A` o solo `AAAA`, y el resto de errores se propaga: la capacidad los
  trata como denegación.
- **Suite cruzada.** [`tools/node/`](../tools/node) resuelve los especificadores con el **grafo real
  de Deno** (`deno info --json` sobre un entrypoint sintético en `.scratch`), sirve los módulos de
  la caché JSR —que no tienen extensión— como `module-typescript`, y expone un shim mínimo de
  `Deno.test`, `Deno.errors` y `Deno.build`. El runner no duplica el import map: si mañana entra
  otra dependencia, el grafo la trae.
- **Contrato de conformidad.** [`tests/platform/contract.ts`](../rorqual/tests/platform/contract.ts)
  fija lo que el harness puede asumir de una plataforma: `stat`/bytes/entradas, `NotFound` y
  `NotADirectory` con su nombre, el ciclo del `.jsonl` (incluido `rename` de un origen ausente →
  `false`), código y flujos del runner, entorno no heredado, binario ausente → `NotFound`, abortar
  mata el proceso, el resolvedor no inventa direcciones y el servidor informa la dirección real y
  cierra sus conexiones. Se ejecuta contra Deno (`deno task test:platform`, con permisos) y contra
  Node (dentro de `deno task test:node`), eligiendo la plataforma por el runtime: en Node el shim no
  define `Deno.serve`.
- **Un ajuste de test, no de harness.** Un `Request` con cuerpo `ReadableStream` exige
  `duplex: "half"` en Node; el estándar lo admite y Deno lo ignora, así que la prueba lo declara.
- **Bun, con APIs nativas donde Bun aporta algo.** `Bun.spawn`, `Bun.serve`, `Bun.stdin` y
  `Bun.env`; `fs`, sesiones y resolución se **reutilizan** de `node.ts`, que es lo que Bun
  implementa de `node:*`. Dos copias de `node:fs` solo darían dos sitios donde divergir, y
  `Bun.dns.lookup` devuelve una sola dirección, que no basta para el bloqueo de red privada. `Bun`
  no está tipado en Deno, así que el módulo declara el subconjunto del runtime que consume: si Bun
  cambia una firma, el type-check lo dice.
- **El contrato se ejecuta también bajo Bun.** `bunfig.toml` preludia `Deno.test` sobre `bun:test`,
  así que la misma batería corre sin duplicarse. El contrato usa aserciones locales
  ([`tests/platform/assert.ts`](../rorqual/tests/platform/assert.ts)) en vez de `@std/assert`: un
  paquete JSR obligaría a cada runtime a resolverlo, y Bun no lo hace sin publicar.
- **Un `tsconfig` opt-in para Bun.** `tools/bun/tsconfig.json` mapea los paquetes del workspace; se
  usa con `bun run --tsconfig-override`. No puede vivir en la raíz: Deno descubre un `tsconfig.json`
  y sus `compilerOptions` sustituyen a las de Deno (la suite dejaba de tipar bien), así que el
  archivo es una herramienta de Bun y nada más. Para Node, el mismo problema se resuelve con el
  loader: `register.mjs` declara los paquetes del workspace para que un script del repo pueda
  importarlos por su nombre.

**Decisiones.**

- **D100 · El adaptador de Node vive en `src/platform/node.ts` y traduce en el puerto — abierta.**
  Se descarta un paquete separado: con un subpath export (`@rorqual/harness/platform/node`) el
  harness no lo importa y el bundle no lo arrastra. La traducción de `code` a `name` es del
  adaptador; una capacidad que leyera códigos del sistema dejaría de ser portable.
- **D101 · La suite se corre con el grafo de Deno, no con un import map paralelo — abierta.** Las
  alternativas eran instalar JSR vía npm (red y un `node_modules` en un repo que entonces era
  Deno-first) o reimplementar `@std/assert` (semántica de igualdad distinta, falsos positivos). El
  grafo real usa exactamente el mismo código que Deno ejecuta, que es lo que hace válida la
  comparación.
- **D102 · La plataforma de Bun reutiliza `node:*` donde Bun lo implementa — abierta.** Solo
  sustituye lo que cambia de forma: proceso, servidor, entrada y entorno. Copiar `node:fs` habría
  duplicado la frontera de fs y sesiones para no ganar nada, y era la forma más barata de que las
  dos plataformas divergieran.
- **Bun entra ahora, con la misma vara.** La fase anterior lo aplazó porque no había Bun que
  verificara; con Bun 1.4.3 instalado, el adaptador se entrega con el contrato en verde. La suite
  completa bajo Bun sigue fuera: resolver `@std/assert` (JSR) es el bloqueo, y queda marcado como
  pendiente en la guía y no disfrazado de "funciona".

**Validación.** `deno test` = **408**; `deno task test:platform` = **8** (Deno, con permisos);
`deno task test:node` = **416** (408 + 8, sin permisos porque Node no los pide);
`deno task test:platform:bun` = **8** (Bun 1.4.3); `deno lint` (104 archivos), `deno fmt --check`
(125), `deno task check` (incluye las tres plataformas) y `deno task check:no-deno` en 0. La suite
de Node corre con `--experimental-transform-types`: Node ejecuta TypeScript, pero no transforma
sintaxis como las propiedades del constructor que usan algunos tests.

**Deuda nueva.** **P10.3**: el runner de Node necesita `deno` en `PATH` para leer el grafo (es el
precio de no duplicar el mapa, y el repo era Deno-first entonces; ver D106). **P10.4**: un fallo de
bind en el servidor de Node se propaga desde el handler de `error` porque `ServeFn` no tiene canal
de error; `Deno.serve` lo lanza de forma síncrona y Node no, así que la asimetría queda documentada.
**P10.5**: `Bun.spawn` no expone grupos de procesos, así que abortar mata al hijo directo y no al
árbol que cuelgue de un `sh -c`; el adaptador de Node sí lo consigue con `detached` y `kill(-pid)`.

**Siguiente paso.** La Fase 7 (autoextensión) sobre la costura ya fija; la Fase 4 (Workers) solo si
el producto la pide, porque es replataformado y no port.

### Plataformas como paquetes propios

**Alcance.** Misma rama, sobre la Fase 3. Extrae `rorqual/src/platform/*` a tres paquetes del
workspace —`@rorqual/platform-deno`, `@rorqual/platform-node` y `@rorqual/platform-bun`— y deja el
harness sin una sola línea de host.

**Lo implementado.**

- `platforms/<runtime>/` con su `deno.json`, su `mod.ts` y su `src/platform.ts`; el `workspace` del
  `deno.json` raíz los incluye y `@rorqual/harness` pierde los subpaths `./platform/*`. La regla y
  cómo añadir una plataforma están en [`platforms/README.md`](../platforms/README.md).
- **La dirección de la dependencia ahora se puede comprobar:** `deno info rorqual/mod.ts` y
  `deno info stroma/packages/core/mod.ts` no contienen ningún módulo de `platforms/`. El paquete de
  Bun declara su dependencia de `@rorqual/platform-node` para reutilizar `node:fs` y la traducción
  de errores POSIX; el de Node exporta `translateSystemError` justamente para eso, y en ejecución el
  adaptador de Bun solo carga `node:*`, no el harness.
- `deno task check:no-deno` se simplifica: ya no necesita excluir `platform/`, porque el harness no
  tiene módulos de plataforma que excluir. Busca nombres de host en `stroma/packages/core/src` y
  `rorqual/src`.
- `deno check` cubre los cinco entrypoints; los ejemplos importan `@rorqual/platform-deno`; el
  runner de Node y los `paths` de Bun apuntan a los paquetes nuevos.
- El paquete de Bun necesitó `--tsconfig-override` también en `bun test`: el contrato importa
  `@rorqual/platform-bun` por nombre, y sin los `paths` Bun no lo resuelve.
- **Un ejemplo ejecutable por plataforma.** `platforms/<runtime>/examples/serve.ts` monta servidor,
  sesión y un run con un LLM de mentira, y lo recorre por HTTP: `/health`, alta de sesión, mensaje y
  transcript. Las tres tareas (`example:deno`, `example:node`, `example:bun`) son el humo manual de
  cada plataforma, y los tres archivos son casi idénticos a propósito.
- **El ejemplo de Node destapó una asimetría real:** `onListen` no es síncrono. Deno y Bun lo llaman
  al montar el componente; `node:http` llama al terminar `listen`, así que esperar la dirección con
  una comprobación inmediata funciona en dos runtimes y falla en el tercero. El ejemplo la espera
  como promesa y lo documenta; es la clase de suposición que un ejemplo de plataforma existe para
  romper.

**Decisiones.**

- **D103 · Cada plataforma es un paquete del workspace, no un subpath del harness — abierta.**
  Revierte la parte de D100 que descartaba el paquete separado. El motivo es el que el documento
  daba en su sección 4.3: un subpath obliga a que el paquete del harness **contenga** código de
  host, y con eso su `check`, sus dependencias de desarrollo y su publicación arrastran los tres
  runtimes. El coste es un `deno.json` por plataforma y una tarea más en el `check`.

**Validación.** `deno test` = **408**; `deno task test:platform` = **8**; `deno task test:node` =
**416**; `deno task test:platform:bun` = **8**; `deno lint` (107 archivos), `deno fmt --check`
(131), `deno task check` (cinco entrypoints) y `deno task check:no-deno` en 0; los cinco smokes
con 0.

**Nota de lectura.** Las entradas de las fases 2 y 3 describen los módulos en
`rorqual/src/platform/`, que es donde estaban entonces; a partir de esta entrega viven en
`platforms/`.

### Ejemplos y tests por plataforma

**Alcance.** Misma rama, sobre las plataformas como paquetes. Mueve los ejemplos Deno de las cuatro
formas de uso a `platforms/deno/examples/`, añade las versiones de Node y Bun, y separa los tests de
conformidad por plataforma con el runner nativo de cada runtime.

**Lo implementado.**

- **Las cuatro formas, por runtime.** `platforms/<runtime>/examples/` contiene `cli.ts`, `http.ts`,
  `web.ts`, `web-assets.ts` y el `serve.ts` que ya existía. Las tres formas que tocan el host se
  repiten a propósito; `examples/agent.ts` y `examples/hello.ts` son host-free y se comparten. Los
  ejemplos de Stroma, el loader, el `openai-agent` y los smokes siguen en `examples/`.
- **Los assets del cliente web son del host.** Deno y Bun importan `web/` como texto
  (`with { type: "text" }`); Node no soporta ese atributo, así que su `web-assets.ts` lee los
  archivos con `node:fs` al arrancar. El mapa de rutas sigue siendo fijo: no hay wildcard ni lectura
  por petición.
- **Un contrato, tres runners.** `tools/platform-contract/` contiene `contract.ts` y `assert.ts`,
  una sola copia. Cada plataforma registra el contrato con `Deno.test`, `node:test` o `bun:test` en
  `platforms/<runtime>/tests/contract.test.ts`. Desaparece el `contract.test.ts` que elegía la
  plataforma por el runtime y el uso del shim de `Deno.test` en el camino del contrato.
- **Tests propios de cada host.** `platforms/<runtime>/tests/platform.test.ts` cubre lo que el
  contrato no puede expresar: en Deno, el bind síncrono de `Deno.serve` y el entorno; en Node, la
  traducción `ENOENT`/`ENOTDIR`/`EACCES`/`EPERM`/`ELOOP`, el `EACCES` real y el entorno; en Bun, el
  bind inmediato de `Bun.serve` y su entorno.
- **Los tests de plataforma de Node no necesitan `deno`.** El contrato solo importa tipos del
  harness y la plataforma se carga por ruta relativa, así que el runner de Node (`node --test` con
  transformación de tipos) no usa el loader del repo. Bun sí necesita `--tsconfig-override` porque
  `@rorqual/platform-bun` importa `@rorqual/platform-node` por nombre.
- **Los ejemplos de Node tampoco necesitan `deno`.** `tools/node/examples.mjs` mapea estáticamente
  los paquetes del workspace (`@stroma/core`, `@rorqual/harness`, `@rorqual/platform-*`) y no
  consulta el grafo. `register.mjs` sigue siendo el loader de la suite completa, que sí necesita el
  grafo para `@std/assert` (**P10.3**).
- **Tareas.** `test:platform:deno` (11), `test:platform:node` (12) y `test:platform:bun` (11);
  `test:platform` queda como alias de Deno. `test:node` baja de 416 a **408**: los 8 del contrato ya
  no se suman a la suite del harness. Los ejemplos se agrupan en `example:<runtime>:<forma>` y
  `example:<runtime>:serve`; los alias `example:deno`, `example:node` y `example:bun` apuntan al
  smoke de servidor.
- **Documentación.** La guía de uso, las guías de Node y Bun —separadas y sin Deno—, el índice de
  ejemplos y `platforms/README` documentan las cuatro formas y la separación de tests.

**Decisiones.**

- **D104 · Los ejemplos se repiten por runtime, no se abstraen — abierta.** La repetición es la
  documentación de lo que cambia entre runtimes y deja cada paquete autocontenido. Un selector de
  runtime o una abstracción compartida escondería exactamente la diferencia que el ejemplo existe
  para enseñar. El coste es el mantenimiento de los archivos; se mitiga ejecutándolos.
- **D105 · Un contrato, tres runners nativos — abierta.** Copiar el contrato tres veces habría
  dejado tres sitios donde una corrección no llega a los otros, que es la divergencia que el
  contrato previene. Lo específico de cada host va en su `platform.test.ts`. El contrato ya estaba
  preparado para esto: recibe el registrador y no depende de `Deno.test`.

**Validación.** `deno test` = **408**; `deno task test:node` = **408**; `test:platform:deno` =
**11**; `test:platform:node` = **12**; `test:platform:bun` = **11**; `deno task check` (entrypoints
y tres plataformas) y `deno task check:no-deno` en 0; los cinco smokes con 0. Los tres ejemplos de
CLI y los tres de HTTP se recorrieron con un servidor OpenAI-compatible local (sin red externa ni
credenciales): sesión, mensaje, respuesta y transcript; los tres de web sirvieron `/`, `/app.js`,
`/lib/api.js` y `/styles.css` con 200. `deno lint` y `deno fmt --check` limpios.

**Deuda.** `P10.3` queda acotada a la suite completa del harness en Node: los tests de plataforma y
los ejemplos ya no necesitan `deno` en `PATH`. La suite completa bajo Bun sigue bloqueada por
`@std/assert`; los tests de plataforma usan `bun:test` nativo. `P10.4` y `P10.5` no cambian.

**Siguiente paso.** Fase 7 (autoextensión) sobre la costura ya fija.

---

## Portabilidad — postura agnóstica (fin del Deno-first)

**Alcance.** Rama `portabilidad`, sobre `b1615ac`. Cierra la decisión que quedó abierta en
[`docs/stroma-portabilidad.md`](stroma-portabilidad.md): la portabilidad deja de ser una cobertura
opcional y pasa a ser la postura del proyecto. No toca contratos ni comportamiento: el código ya
cumplía la regla; cambia lo que el proyecto declara ser y el chequeo que lo sostiene.

**Lo implementado.**

- **La tesis deja de decir Deno-native.** [`stroma-rorqual.md`](tesis-stroma-rorqual.md) pasa a
  describir Stroma como runtime agnóstico de host, añade la revisión del 21 de octubre de 2026,
  reemplaza el principio «Deno-native» por «Agnóstico del host», corrige los objetivos y el
  resultado esperado, y marca el no-objetivo «Soportar múltiples runtimes además de Deno» como
  revertido, conservando el registro de lo que se decidió entonces.
- **El núcleo tampoco se presenta como Deno-native.**
  [`stroma/packages/core/mod.ts`](../stroma/packages/core/mod.ts) encabeza ahora «runtime agnóstico
  de host».
- **El chequeo pasa a llamarse `check:no-host`.** El nombre anterior describía la mitad del
  problema: ahora busca `Deno`, `Bun`, `process`, `node:`, `bun:`, `cloudflare:`, `require(`,
  `globalThis.<host>` y `typeof <host>` en los **entrypoints y en `src/`** de `@stroma/core` y
  `@rorqual/harness`. `check:no-deno` queda como alias. La ampliación cubre formas que el `grep`
  anterior dejaba pasar (`Deno[...]`, `typeof Deno`, `globalThis.process`, `require`).
- **`deno task verify`.** Agrupa `check`, `check:no-host`, la suite de Deno, la suite del harness en
  Node y las tres suites de plataforma. Es la matriz multi-runtime ejecutable en un comando; no
  sustituye a un pipeline de CI, que el repo todavía no tiene.
- **El estado queda escrito donde se busca.** La guía de portabilidad registra la decisión,
  distingue los dos papeles de Deno y enumera lo que falta para el agnosticismo completo, con la
  distribución npm como brecha principal.
- **README raíz.** [`README.md`](../README.md) reúne qué es cada capa, requisitos, verificación,
  uso, comandos, matriz de plataformas y enlaces a las guías. Era el punto de entrada que faltaba y
  ahora explica la postura agnóstica en la primera pantalla.

**Decisiones.**

- **D106 · Deno es runtime de desarrollo y de referencia, no runtime del núcleo — cerrada.** La
  suite y las herramientas se escriben en Deno, pero ningún contrato, provider ni entrypoint del
  núcleo depende de él. Deno conserva además su paquete de plataforma, así que sigue siendo un
  target de primera clase; lo que se abandona es la idea de que el proyecto **sea** Deno.
- **D107 · El chequeo se llama no-host y cubre los entrypoints — cerrada.** Un chequeo que solo mira
  `src/` deja fuera `mod.ts`, que es justo la superficie publicada, y un patrón que solo busca
  `Deno.` deja pasar `Deno[...]`, `typeof Deno` y `globalThis.process`. El alias `check:no-deno`
  evita romper los comandos y la documentación histórica.

**Validación.** `deno task verify` sale con 0: `deno task check` (17 entrypoints), `check:no-host`,
**408** tests en Deno, **408** en Node, **11** de plataforma en Deno, **12** en Node y **11** en
Bun. `deno lint` (124 archivos) y `deno fmt --check` (151) limpios. El patrón ampliado se probó
contra un archivo sonda con las siete formas de host: las siete se detectan y un comentario que dice
«Deno» o «platform-deno» no produce falso positivo.

**Deuda y límites.** **P10.6**: no hay `package.json`; un consumidor Node/Bun externo todavía no
puede instalar los paquetes con npm y depende de un loader local. La suite completa bajo Bun sigue
bloqueada por `@std/assert` y la de Node sigue necesitando `deno` en `PATH` (**P10.3**), pero ambas
son de desarrollo, no del runtime. **P10.7**: Node 26 eliminó `--experimental-transform-types` y la
suite completa del harness no corría en modo strip-only porque el núcleo tenía un `enum`
(`FiberState`); **cerrada** con el refactor erasable (ver _Sintaxis erasable_). **P10.2** (rutas de
sesiones en Windows) y la Fase 4 (Workers) no cambian.

**Siguiente paso.** Fase 7 (autoextensión) sobre la costura ya fija; el análisis y el plan están en
[`fase-7-plan.md`](archive/fase-7-plan.md). La distribución npm es un trabajo aparte: exige decidir
formato de publicación, versionado y `exports`, y no bloquea el agnosticismo del código.

---

## Portabilidad — sintaxis erasable (Node 24 y 26)

**Alcance.** Rama `portabilidad`, sobre la postura agnóstica. Cierra **P10.7**: elimina la última
sintaxis TypeScript que Node no puede ejecutar en modo strip-only y retira
`--experimental-transform-types` de las tareas y la documentación. No cambia contratos ni
comportamiento; el único cambio de API es la forma de `FiberState`.

**Lo implementado.**

- **`FiberState` deja de ser un `enum`.** Pasa a un objeto constante con `as const` más un tipo
  unión homónimo ([`fiber.ts:17`](../stroma/packages/core/src/runtime/fiber.ts#L17)). El uso
  `FiberState.ACTIVE` y las anotaciones `FiberState` siguen igual; no había mapeo inverso ni nadie
  lo usaba.
- **Tres clases de test con parameter properties** pasan a campo `readonly` más asignación en el
  constructor: `FakeResolver` ([`web.test.ts`](../rorqual/tests/web.test.ts)), `FakeRunner` y
  `FakePort` ([`interception.test.ts`](../rorqual/tests/interception.test.ts)) e `IdentityPathPort`
  ([`paths.test.ts`](../rorqual/tests/paths.test.ts)). No queda ninguna parameter property en el
  repo.
- **La flag sale de todas partes.** `deno.json` (`test:node`, `test:platform:node` y las cuatro
  tareas `example:node:*`), `tools/node/register.mjs`, `tools/node/run.mjs`, las cabeceras de los
  ejemplos de Node y las guías de Node y uso. Los ejemplos pasan a usar `examples.mjs`, que no
  necesita el grafo de Deno.
- **Guarda en el type-check.** `compilerOptions.erasableSyntaxOnly: true` en `deno.json`:
  `deno
  check` falla si vuelve a entrar un `enum`, un `namespace` con código o una parameter
  property en la superficie comprobada.
- **Las otras plataformas no cambian.** Deno y Bun siguen aceptando el objeto constante y sus suites
  quedan igual; `platforms/node` ya era erasable. El cambio es del núcleo y de los tests del
  harness.

**Decisión.**

- **D108 · Sintaxis erasable en el núcleo y los tests — cerrada.** Node 26 eliminó la flag de
  transformación; en vez de subir el mínimo se elimina la sintaxis que la necesitaba. Node 24 LTS
  sigue siendo la referencia y Node 26.12 es un target verificado. La alternativa —publicar
  transpilado o exigir Node 24 con la flag— se descarta: encarece el consumo y ata el repo a una
  flag que ya no existe.

**Validación.** `deno task test` = **408**; `deno task test:node` = **408** en Node 24.15 **sin
flag**; la misma tarea con Node 26.12.1 = **408**; `test:platform:deno` = **11**,
`test:platform:node` = **12** (también bajo 26), `test:platform:bun` = **11**; `deno task check`,
`check:no-host`, `deno lint` y `deno fmt --check` verdes; `deno task verify` con Node 24 y con Node
26 en 0. Los ejemplos `examples/agent.ts` y `examples/hello.ts` también corren en Node 26; emiten el
aviso `DEP0205` por `module.register()` (**P10.8**).

**Deuda.** **P10.7** cerrada. **P10.8**: el runner de la suite usa `module.register()`, que Node 26
deja como _runtime-deprecated_; sigue funcionando, pero hay que migrarlo antes de que desaparezca.
P10.3 (grafo de Deno) y P10.6 (npm) no cambian.

**Siguiente paso.** Fase 7 (autoextensión); el análisis y el plan están en
[`fase-7-plan.md`](archive/fase-7-plan.md).

---

## Fase 7 — Autoextensión

**Alcance.** Sobre la costura multi-runtime cerrada, la fase conecta “el agente escribe código” con
“el loader lo activa”: un puerto de almacenamiento por plataforma, un host por sesión, tres tools y
la persistencia del ciclo. **No toca el núcleo de Stroma**, que sigue sin conocer ningún host.

**Lo implementado.**

- **Puerto `ExtensionStore`.** `ExtensionArtifact`, `ExtensionStore`, `ExtensionStoreFactory`,
  `ExtensionRecord`, `ExtensionInfo`, `Extensions` y la key `extensions` viven en
  [`contracts.ts`](../rorqual/src/contracts.ts). El store escribe `mod.js` versionado por contenido,
  con escritura atómica, y mueve el índice JSONL sin interpretarlo.
- **Stores por plataforma.**
  [`platforms/deno/src/extensions.ts`](../platforms/deno/src/extensions.ts) sobre `Deno.*`;
  [`platforms/node/src/extensions.ts`](../platforms/node/src/extensions.ts) sobre `node:fs/promises`
  y `pathToFileURL`; [`platforms/bun/src/platform.ts`](../platforms/bun/src/platform.ts) reexporta
  el de Node. El contrato compartido suma siete pruebas por plataforma.
- **Host.** [`extensions.ts`](../rorqual/src/capabilities/extensions.ts) lee el índice, verifica el
  hash de cada artefacto antes de importarlo, monta un `Loader` derivado de la sesión y publica
  `extensions`. Una extensión restaurada que inyecta un servicio montado después queda `PENDING` y
  se activa sola.
- **Tools.** `create_component`, `remove_component` y `list_components`, registradas desde la
  composición de la sesión. `create_component` declara siempre `extension.install` con un preview
  del source; la política por defecto es `ask` y sin `approval` el seam falla cerrado.
- **Ciclo.** Índice append-only en `<sesión>/index.jsonl`, replay tolerante, restauración con
  verificación de hash, `extensionCleanupComponent` (listener de `session.deleted` + barrido de
  huérfanos), tope de 16 extensiones y eventos `extension.installed`/`removed`/`failed`.
- **Validación.** [`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts) valida
  id, purpose, listas, tamaño, UTF-8 y un lint que rechaza imports de runtime y globals de host. Es
  un lint de portabilidad, no un sandbox.

**Decisiones.**

- **D109 · `mod.js` — cerrada.** JavaScript ESM corre sin flags ni transpilador en Deno, Node 24/26
  y Bun; no hay sintaxis erasable que validar porque no se genera TypeScript. La alternativa
  `mod.ts` exigía un validador y no compensa en el MVP.
- **D110 · Por sesión con índice append-only — cerrada.** Cada sesión tiene su store, su índice y su
  loader; la restauración al reabrir sale del índice. Global y efímera se descartan.
- **D111 · Aprobación obligatoria — cerrada.** `extension.install` siempre, `ask` por defecto y
  fail-closed sin `approval`. Se actualizó la frase de alcance de
  [`stroma-rorqual.md`](tesis-stroma-rorqual.md) que daba el gating por fuera del MVP: sigue fuera
  del runtime de Stroma, no de Rorqual. La aprobación no es un sandbox.
- **D112 · Validación de portabilidad — cerrada.** Rechaza imports de runtime y globals de host. Se
  documenta como lint; la barrera real es la aprobación.
- **D113 · Versión por contenido — cerrada.** SHA-256 corto (16 hex) y path versionado, nunca `?v=`,
  porque Bun reutiliza el módulo si solo cambia el query string.
- **D114 · Workers fuera — cerrada.** El puerto queda preparado; no se implementa host de Workers.

**Validación.** `deno task test` = **429**; `deno task test:node` = **429** en Node 24.15 sin flag;
`test:platform:deno` = **18**, `test:platform:node` = **19**, `test:platform:bun` = **18** (7
pruebas nuevas del store en cada una); `deno task smoke:extension` = **15** comprobaciones con el
store real y el importador nativo; `deno task verify`, `deno lint` y `deno fmt --check` verdes. El
smoke recorre instalar → usar la tool en el turno siguiente → retirar → reinstalar → reabrir →
restaurar → borrar la sesión y comprobar que el directorio desaparece.

**Deuda.** **P11.1**: una instalación fallida deja la versión nueva huérfana si había una anterior
(falta `removeVersion` en el puerto). **P11.2**: `ExtensionInfo.tools` se atribuye por diff del
registro y puede quedar vacío en una activación diferida. **P11.3**: aislamiento de ejecución y
límite de tiempo, fuera del MVP. **P11.4**: **P10.2** sigue abierta para el `.jsonl` de sesiones.
**P11.5**: el caché crece con versiones exitosas; el tope de 16 y el borrado lo acotan. **P11.6**:
la suite completa bajo Bun sigue pendiente. **P11.7**: el host no comprueba que `inject`/`provide`
del input coincidan con los del módulo. El detalle está en
[`fase-7-revision.md`](archive/fase-7-revision.md).

**Siguiente paso.** Fase 8 solo con una necesidad demostrada; el aislamiento del código generado es
la primera candidata natural.

---

## Distribución — JSR y npm

**Decisión.** **D115 · Publicación dual, siempre en pareja — decidida, implementación pendiente.**
Los cinco paquetes se publican en JSR y en npm, en la misma versión y desde el mismo tag, en una
sola operación de release. Son siete publicaciones: `@stroma/core` y `@rorqual/harness` en ambos
registros; `@rorqual/platform-deno` en JSR; `@rorqual/platform-node` y `@rorqual/platform-bun` en
npm. No se marca cerrada hasta que el primer release publique los siete artefactos y la instalación
limpia en Deno, Node y Bun pase.

**Nombres.** Se mantiene `platform-*`: nombra el paquete que implementa los puertos sobre un host,
no un harness para ese host. `harness-*` queda reservado para un bundle pre-compuesto, que todavía
no existe.

**Por qué.** JSR es la casa nativa de Deno y Bun y no exige build; npm es la de Node y la que nombra
P10.6. La compatibilidad npm de JSR aproxima pero no cierra la brecha: instala como `@jsr/...`, no
está en npmjs y pierde el "go to definition" al TS.

**Alternativas descartadas.** Solo JSR (deja a Node fuera del camino normal); solo npm (obliga a
build desde el día uno y pierde la propiedad "lo que se lee es lo que corre"); un registro por
plataforma (introduce dos registros sin resolver el grafo compartido); diez publicaciones con
`platform-deno` en npm y `platform-node` en JSR (dos artefactos sin consumidor y un segundo
toolchain para compilar `Deno.*`).

**Consecuencias.** P10.6 pasa de decisión a implementación. Deuda nueva al implementar: disciplina
de release, build de cuatro paquetes, `LICENSE` y revisión de slow types de JSR. El detalle, los
invariantes y el procedimiento están en [`distribucion.md`](distribucion.md).

---

## Operativa

**Exclusiones de Deno.** `deno fmt` sin exclusiones reformateó los clones de `research/` y reflowó
el documento de diseño a 100 columnas. Los clones se restauraron con `git checkout -- .` y el
`deno.json` raíz ahora excluye `research/` de `fmt`, `lint` y `test`, y el documento
`stroma-rorqual.md` de `fmt` para que no se vuelva a reflowar. `.scratch/` —el directorio de sondas
temporales de una revisión— sigue el mismo criterio desde la 6.4: nunca es código del proyecto.

**Comandos.** `deno task test`, `deno lint`, `deno task check` (type-check de los entrypoints, de
las tres plataformas y de sus ejemplos), `deno task check:no-host` (ni el núcleo de Stroma ni el
harness nombran un host; las plataformas viven en `platforms/`; `check:no-deno` es el alias
histórico) y `deno fmt`. La suite se corre además con `deno task test:node` —419 tests bajo Node
24.15 y Node 26.12, sin `--experimental-transform-types`— y con `test:platform:deno`,
`test:platform:node` y `test:platform:bun` —17, 18 y 17, cada una con el runner de su runtime—.
`deno task verify` encadena el type-check, el chequeo de hosts y las cinco suites. El type-check usa
`compilerOptions.erasableSyntaxOnly`, así que un `enum` o una parameter property nueva falla antes
de llegar a Node. `deno task test` no incluye `platforms/`; las pruebas de plataforma se ejecutan
aparte porque Deno pide `--allow-*` y el runner de Bun no entiende `bun:test`. `deno test` a secas
descubre también `platforms/*/tests` y falla: la forma soportada es `deno task test`. El mapa
`Services` de los tests se aumenta en `tests/support/services.ts`.

**Ejemplo ejecutable.** `examples/hello.ts` (`deno run examples/hello.ts`) usa la API pública sin el
loader ni el harness: composición, dependencias declarativas, acceso mediado, eventos de lifecycle y
descarga reactiva. Sirve de humo manual y de documentación viva de la superficie actual.

**Ejemplo del loader.** `examples/loader.ts` (`deno run --allow-read examples/loader.ts`) carga
componentes locales desde una configuración declarativa (`examples/components/`), observa la
composición, la deshabilita y retira el loader. Es el humo manual de la Fase 4. La base de
resolución se pasa explícita (`new Loader(ctx, { base })`): el núcleo no consulta el directorio de
trabajo.

**CLI local.** `platforms/deno/examples/cli.ts` compone el harness interactivo (Node y Bun tienen su
copia en `platforms/<runtime>/examples/cli.ts`). Requiere API key/modelo y permisos explícitos de
red, entorno y lectura/escritura en `.rorqual/sessions`. Con la 6.2, la CLI muestra las solicitudes
de autorización de cualquier sesión y las resuelve con `/approve <id> allow|deny` (cuando la
composición monta `approvalComponent`, cosa que el ejemplo todavía no hace).

**Servidor HTTP/SSE.** `platforms/deno/examples/http.ts` compone el harness con los plugins HTTP y
SSE (Node y Bun tienen su copia). Requiere API key/modelo, `RORQUAL_HTTP_TOKEN` y permisos
explícitos de red, entorno y lectura/escritura en `.rorqual/sessions`. `deno task smoke:http`
(`examples/http-smoke.ts`) verifica el transporte contra un socket real en `127.0.0.1`, sin
credenciales ni red externa: incluye el ciclo de approval completo (solicitud por SSE y decisión por
la ruta).

**Cliente web.** `web/` es el cliente estático (sin build): `web/lib/` concentra la lógica pura y
`web/app.js` el DOM. `examples/web.ts` lo sirve en `127.0.0.1:8788` (`RORQUAL_WEB_PORT`) desde otro
origen; el harness debe autorizarlo con `RORQUAL_HTTP_ORIGINS` para que el navegador pueda llamar a
la API. `deno task smoke:web` (`examples/web-smoke.ts`) recorre el flujo cross-origin con las mismas
`web/lib/*.js` —incluido el ciclo de approval—, sin credenciales ni navegador.

**Capacidades externas.** `deno task smoke:shell` ejercita el `Deno.Command` real (17
comprobaciones, con `--allow-run`) y `deno task smoke:web-cap` el `fetch` real contra un servidor
local en `127.0.0.1` (21 comprobaciones, con `--allow-net=127.0.0.1`): son los dos puertos que la
suite no puede tocar sin permisos, porque `shell.test.ts` y `web.test.ts` usan puertos falsos.

**Autoextensión.** `deno task smoke:extension` (`examples/extension-smoke.ts`, con
`--allow-read=.rorqual` y `--allow-write=.rorqual`) es el recorrido completo de la Fase 7: un LLM
guionizado pide una capacidad, `create_component` instala `line_count` con aprobación real, la tool
se usa en el turno siguiente, `remove_component` la retira, se reinstala, se reabre la sesión y se
comprueba la restauración; al borrar la sesión, el directorio de extensiones desaparece. Es el único
smoke de la fase: los contratos de plataforma ya ejercitan los stores reales de Deno, Node y Bun.

**Ejemplos por plataforma.** `platforms/<runtime>/examples/` repite las formas de CLI, HTTP y web,
más el smoke de servidor; las tareas son `example:<runtime>:<forma>`. La forma de librería sigue en
`examples/agent.ts` y `examples/hello.ts` porque no depende del host.

**Índice de ejemplos.** `examples/README.md` reúne los comandos, las variables de entorno, la receta
del token (`deno task token`), un recorrido HTTP con `curl`, el recorrido del cliente web y la tabla
de las cuatro formas por runtime; los ejemplos quedan documentados ahí además de en su cabecera.

---

## Retiro — bloqueo de red privada de `web`

**D116 · Se retira el bloqueo de red privada de `web` (6.4) y su puerto `WebResolver`.** La
capacidad `web` nació con una comprobación de red privada —resolver el host por un puerto inyectable
y denegar loopback, RFC1918, link-local, CGNAT, multicast, reservado y NAT64— como defensa contra
SSRF, con la ventana TOCTOU del DNS declarada como deuda (**P9.11**). Se retira entera: la
comprobación, el puerto `WebResolver` (y sus implementaciones `denoResolver`, `nodeResolver` y
`bunResolver`), la opción `allowPrivateNetworks`, la deuda **P9.11** y la **P10.1** que la heredaba,
más sus pruebas, el tramo del smoke y las menciones en la documentación.

**Por qué.** El control que de verdad carga el peso es la **allowlist**: sin un host declarado no se
alcanza nada, y los redirects se revalidan contra ella. Con eso, el bloqueo de rangos privados solo
añadía valor en un escenario estrecho —un host permitido que resuelve a una dirección privada— y la
ventana TOCTOU dejaba incluso ese caso medio abierto: la comprobación resolvía el nombre y `fetch`
volvía a resolver por su cuenta. La medida era, en la práctica, defensa en profundidad con un hueco
conocido, no una barrera que detuviera un ataque realista. El harness más maduro de la comparación
(DSH) tampoco la tiene: su `web_fetch` valida URL y redirects y no filtra rangos privados. Se retira
como peso muerto, no como deuda.

**Qué queda.** La política de `web` son cuatro puertas: entrada validada, esquema y forma, allowlist
de hosts y autorización de las mutaciones. El puerto de red (`WebFetchPort`) sigue siendo inyectable
y el `fetch` estándar sigue siendo el default. Si algún día la allowlist deja de ser confiable —un
servidor MCP que declare sus propios hosts, una URL que pegue el usuario—, la comprobación de red
privada vuelve a ser load-bearing y habría que reconsiderarla; hoy no lo es.

**Validación.** `deno task test`, `deno task check`, `deno task check:no-host`,
`test:platform:deno`/`node`/`bun` y `smoke:web-cap` (21, una menos) en verde.

---

## Modelo de extensiones — decisiones de arranque

Antes de tocar el registro de artefactos había dos cuestiones de la sección 15 de
[`modelo-extensiones.md`](modelo-extensiones.md) que fijaban la forma de los datos: dónde vive el
perfil y cómo convive el invariante I7 con la activación diferida que implementó la Fase 7. Al
resolverlas apareció una tercera: qué es un workspace cuando deja de ser el almacenamiento. Se
resuelven las tres, sin implementación: el corte de código —registro con `scope` e `intent`, primer
paso del apéndice B— empieza después.

**D117 · El almacenamiento vive en el home del harness; el workspace es autoridad, no
almacenamiento.** Perfiles, sesiones y artefactos viven bajo `~/.rorqual` o el directorio que
declare `RORQUAL_HOME`: `profiles/<name>/` guarda la declaración, sus artefactos y una copia de cada
generación, y `sessions/<id>.jsonl` con `extensions/<id>/` guardan el log y los artefactos de cada
sesión. El workspace deja de ser almacenamiento: aporta los `roots`, el `cwd` y los `hosts` que el
agente puede tocar. `.rorqual/` en el repositorio pasa a ser una excepción declarada (D119), no el
default.

**Por qué.** Por dos razones que apuntan al mismo sitio. El perfil es una decisión de la persona, no
del repositorio: un mismo conjunto de extensiones debe valer para todos los proyectos sin copiarse
en cada `.rorqual/`, y una aprobación de perfil no debería repetirse por repositorio. Y el harness
no debe imponer archivos propios en un repositorio ajeno: es la misma razón por la que DSH escribe
todo en `$DSH_HOME` y nada en el proyecto. De paso, el eje simple de la sección 6 se conserva:
`scope` sigue teniendo dos valores, `session` y `profile`, y el nombre del perfil sale de su
directorio, no de un campo del registro.

**Alternativas descartadas.** Solo workspace —el default actual de la Fase 7— porque impone archivos
en cada repositorio, duplica el perfil por proyecto y re-aprueba los mismos artefactos en cada uno.
Ambos con precedencia workspace sobre usuario, porque exige dos roots, dos índices, una resolución
que la generación debe fijar y una dimensión más en el registro: es la opción con más superficie
nueva y la que más se aleja del eje de la sección 6.

**Consecuencias.** El vocabulario gana «home del harness» y la estructura del §4.3 se reescribe. La
factory deja de ser `forSession`: se parametriza por ámbito y por raíz (el directorio del perfil o
el de sesiones). La plataforma gana la resolución de la raíz, y los ejemplos el permiso de lectura y
escritura fuera del workspace. `extensionCleanupComponent` no puede tocar artefactos de perfil al
borrar una sesión, y borrar un workspace no puede tocar lo declarado ni las conversaciones (D119).
La aprobación de perfil queda fuera del workspace: es una decisión del usuario y no viaja con el
repositorio. La auditoría gana un soporte: el perfil conserva `declarations/<hash>.json` por
generación y la sesión registra la suya (I6), así que no depende de un `profile.json` editable. Y
las opciones por capacidad que son del proyecto (`roots` de `fs`, el `cwd` de `shell`, los `hosts`
de `web`) salen del entrypoint, que es quien conoce el workspace; el perfil no las declara. Eso
cierra las cuestiones 10 y 11 de la sección 15.

**D118 · I7 se aplica en la instalación y en la restauración; se retira la activación diferida.** Un
`inject` que el ámbito de montaje no publica rechaza el registro, también al reabrir: la extensión
se abre en `failed` con el servicio faltante y el resto del árbol queda intacto. `PENDING` deja de
ser un estado aceptable para una instalación.

**Por qué.** I7 mezclaba dos casos y el código los resolvía igual: «esta composición nunca publica
la key», que es un defecto del artefacto, y «todavía no la publica», que es una condición del orden
de montaje. Tratarlos igual hacía que el conjunto de tools de una sesión dependiera del orden de la
composición, que es justo lo que la propiedad de determinismo (§3.2) niega. Con D118 toda extensión
está, en el instante en que su árbol se monta, activa o fallida: no hay espera silenciosa ni estado
intermedio que oculte una dependencia rota.

**Alternativas descartadas.** I7 solo en la instalación y `PENDING` en la restauración, porque deja
dos semánticas en el mismo `install` y una sesión reabierta con otra composición se queda en espera
sin decirlo. I7 contra un catálogo de keys que la composición declara, porque ese catálogo no existe
y es la misma infraestructura que el catálogo de costuras del §13.4: se paga dos veces y la primera
entrega depende de algo que el modelo todavía no tiene.

**Consecuencias.** `install` trata `pending` como rechazo: reconcilia, revierte la entrada y reporta
las keys faltantes por el camino de `failedInstall`, donde sigue vigente **P11.1** para la versión
huérfana. Las dos pruebas de activación diferida de
[`extensions.test.ts`](../rorqual/tests/extensions.test.ts) se reescriben como rechazo. La
composición gana una regla operativa —el host se declara después de los proveedores que un artefacto
pueda inyectar (§6.3)— y el ejemplo y el smoke tienen que respetarla. `ExtensionInfo.unresolved`
conserva sentido solo como reporte del fallo; si se pliega en `errors` se decide al implementar.

**D119 · Las sesiones son planas bajo el home, el workspace va en la cabecera y «sin agrupar» es un
estado.** No hay clave de workspace ni directorio por workspace: todas las sesiones viven en
`sessions/<id>.jsonl` y la cabecera de cada una registra el workspace con el que nació. Agrupar es
una proyección; una sesión sin ese campo, o cuya ruta ya no existe, se muestra sin agrupar y sigue
siendo legible. El modo local —sesiones y extensiones dentro de `<workspace>/.rorqual/`— existe como
opción explícita del entrypoint y **nunca** mueve el perfil; para contención completa en CI la
palanca es `RORQUAL_HOME`.

**Por qué.** Porque elimina el problema de identidad en vez de mitigarlo. Con la clave derivada de
la ruta hacía falta un hash para las colisiones, un `origin` para el renombrado y un `adopt` para
readoptar; y aun así el `origin` no servía: una ruta nueva produce una clave nueva y el archivo
nunca se lee, y una ruta reutilizada produce la misma clave y el archivo no detecta nada. La
cabecera en la sesión resuelve los tres casos sin maquinaria: renombrar conserva el historial,
reutilizar una ruta no adopta nada en silencio y borrar un workspace no borra conversaciones. Además
el almacén de sesiones sigue recibiendo un `directory` —`<home>/sessions` o la ruta local—, así que
el contrato del store no cambia.

**Alternativas descartadas.** Directorios por workspace (`workspaces/<basename>-<hash8>/`), porque
convierten la ruta en identidad y arrastran hash, `origin` y `adopt` para resolver renombrados y
colisiones, con el agujero de la ruta reutilizada. Sesiones anidadas bajo el perfil, porque una
conversación no pertenece a una composición: registra la generación con la que cargó (I6) y, con
D118, reabrirla bajo otra composición deja sus extensiones en `failed`, no la borra; anidarla
convertiría un cambio de perfil en una pérdida de historial aparente.

**Consecuencias.** El formato de sesión sube a **v3**: la cabecera gana `workspace` y `SessionInfo`
lo expone. Una sesión v2 se lee sin el campo y se muestra sin agrupar, que es el estado correcto
para el historial previo. No hay migración de datos, pero sí un migrador **2→3** trivial: la cadena
de `SESSION_MIGRATORS` exige una entrada por salto y `migrateSession` lanza si falta. El migrador
solo declara la versión en memoria; abrir no reescribe el archivo, y los registros nuevos de una
sesión v2 siguen siendo v2. El entrypoint pasa el workspace al crear la sesión y el store lo escribe
en la cabecera. Los artefactos de sesión pasan a `extensions/<id>/` en la misma raíz que las
sesiones, así que `listSessions()` y el barrido de `extensionCleanupComponent` siguen funcionando
tal cual. Borrar un workspace deja de borrar nada: la baja de una conversación es
`sessionStore.remove`, explícita. Los smokes se quedan en modo local, así que el default del home no
amplía la superficie de permisos de la suite.

**Diferido (cuenta explícita).** Hasta que exista una vista de sesiones, agrupar es derivar de la
cabecera, y la limitación queda declarada: una ruta reutilizada por otro proyecto vuelve a agrupar
las sesiones viejas bajo el nuevo, de forma visible. La solución de DSH es una **cuenta explícita**:
el workspace es un registro durable con identidad, título y una lista ordenada de ids de sesión, y
esa lista —no la ruta— es la verdad de la pertenencia. El alta valida la `cwd` de la cabecera contra
el directorio, la baja oculta sin borrar y la poda no se lleva la pertenencia cuando el directorio
falta. Se puede añadir después sin tocar el formato, porque se siembra leyendo solo cabeceras; por
eso ahora solo entra el campo `workspace`. Queda como capacidad opcional de host —un
`WorkspaceStore` con su puerto, atómico y fuera de este modelo— para cuando haya una vista que lo
necesite.

**Pendiente.** `intent.hooks` no entra en el primer corte: los hooks se observan dentro de `apply` y
no hay catálogo de costuras que los declare, así que un `intent.hooks` escrito hoy sería metadata
decorativa, el defecto de P11.7 otra vez. Queda como deuda del contrato de autoría hasta que exista
el catálogo.

**Validación.** Documentación únicamente: `deno task test` sigue en **444** y no hay cambios de
código. La verificación de las tres decisiones llega con el corte del registro.

---

## Etapa 2 — Confianza

La etapa 2 de [`mejoras-pendientes.md`](mejoras-pendientes.md) se ordena **M5 → M4a → M4b → M3**.
Este apartado registra sus decisiones, sus entregas y su deuda; el detalle de cada ficha sigue en el
backlog.

### M5 — Portabilidad con capacidades opcionales

**D120 · Una plataforma declara qué capacidades ofrece y el contrato comprueba que lo declarado es
lo implementado.** El contrato de plataforma probaba los puertos, pero no podía responder «¿este
runtime puede `shell`?»: la respuesta vivía en la prosa de la matriz y en el hecho de que el paquete
exportara o no un puerto. Se añade una declaración cerrada por plataforma y una comprobación en el
contrato.

**Qué entra.**

- `PlatformCapability`, `PLATFORM_CAPABILITIES` y `PlatformCapabilities` en `contracts.ts`, con
  `readPlatformCapabilities` como lector que rechaza claves ausentes, desconocidas o no booleanas.
- Cada paquete exporta `denoCapabilities`, `nodeCapabilities` y `bunCapabilities` en
  `src/capabilities.ts`. Importan solo el **tipo**: el contrato corre bajo `node --test` y
  `bun:test` sin el loader del workspace, así que un paquete de plataforma no puede depender de
  código del harness en runtime.
- `ProbePlatform.capabilities` y una prueba del contrato que exige las seis claves, valores
  booleanos y coincidencia entre lo declarado y los puertos entregados. `sandbox` se declara `false`
  en los tres runtimes porque no hay puerto: declararla disponible sería fingir una contención que
  no existe.
- La lista del contrato se repite en `tools/platform-contract/contract.ts` por la misma razón;
  `platform-capabilities.test.ts` comprueba que no diverge de la canónica y prueba el lector.

**Por qué.** Porque la regla «si un runtime no puede, lo declara» no se sostiene en un párrafo. Con
la lista cerrada, añadir una capacidad rompe las tres plataformas hasta que la declaren; con la
comprobación de puertos, una plataforma no puede declarar `true` sin entregar el puerto ni `false`
con el puerto presente. La matriz de `platforms/README.md` pasa a ser una proyección de las
declaraciones, no la fuente.

**Q6 respondida.** La primera capacidad nueva que estrena la regla es el **sandbox de M3**; la parte
de `extensions` que ya era opcional —un runtime que no puede importar archivos no exporta el store—
queda documentada como el precedente. Las futuras (PTY, LSP, MCP) entran por la misma puerta.

**Consecuencias.** `platforms/README.md` gana la regla y la matriz; `stroma-portabilidad.md` enlaza
a ella y aclara que su tabla conserva el mapa completo. M3 tiene que añadir el puerto o la sonda de
`sandbox` y cambiar las declaraciones; mientras tanto, una composición que pida un modo que lo exija
falla cerrado.

**Validación.** `deno task test` en **450**; contrato de plataforma en 18 (Deno), 19 (Node) y 18
(Bun); `deno task check`, `check:no-host` y `fmt` limpios.

### M4a — Auditoría durable de aprobaciones

**D121 · Cada aprobación resuelta deja un registro `approval` en el `.jsonl`, con la huella del
input y el desenlace, escrito antes de que la operación continúe.** Hasta aquí las transiciones de
una solicitud vivían solo en el bus: tras un reinicio no se podía responder «quién aprobó este
`run_command`, con qué comando y con qué desenlace». El registro `operation` solo guarda
`{service, operation, reversibility}` y no cubre una autorización.

**Qué entra.**

- `ApprovalAudit` en `contracts.ts`: `approvalId`, `kind`, `tool?`, `summary`, `outcome`, `reason?`,
  `inputDigest?`, `scope?`, `decidedBy` y `artifact?`. `decidedBy` distingue una decisión del
  cliente (`client`) de las que cierra el harness (`timeout`, `cancel`, `unload`): la auditoría no
  atribuye a la persona una decisión que no tomó.
- Hook `approval.settled` (serial, solo observa). Lo despacha `approvalComponent` al cerrar la
  solicitud y el store lo escribe con la misma cola que `operation`. La capacidad **espera** el hook
  antes de resolver la promesa de la operación que aguardaba, así que el replay ve el registro antes
  del resultado de la tool y la lectura posterior conserva el orden.
- Lector y árbol: el nuevo tipo se acepta y se salta en el transcript; `SessionEntryInfo.approval`
  lo expone para la auditoría y el fork. `isApprovalAudit` valida la forma en los dos caminos —hook
  y archivo— y una línea malformada pone la sesión en cuarentena, no la deja a medias.
- El input **no se guarda completo**: se guarda el `summary` que declaró la tool y `inputDigest`, el
  SHA-256 del JSON canónico (`approval-audit.ts`). La canonicalización ordena claves y replica a
  `JSON.stringify` con `undefined`/funciones/símbolos; un input que no es JSON no produce huella.
  Ese digest es lo que M4b usará para reconocer una operación exacta sin guardar argumentos
  sensibles o enormes.
- Artefactos: la declaración `approval` de una tool puede ser **asíncrona**, y `installApproval`
  calcula con `contentVersion` el mismo hash que escribirá la instalación, adjuntando
  `{ id, hash, scope: "session" }`. Así la aprobación queda atada a `id@hash` y a su ámbito (P2 e
  I9) también en la instalación de sesión; M14 reutiliza los campos para el perfil.

**Por qué.** El store es el dueño del `.jsonl` y ya es el punto donde se persiste la auditoría de
operaciones; un segundo almacén de aprobaciones habría duplicado el ciclo de vida y el replay. El
hook, y no una suscripción al bus, mantiene el registro tipado y permite que un componente de
auditoría lo observe sin tocar la capacidad. Escribir antes de continuar cuesta una escritura en el
camino de la tool, pero es lo que hace reproducible el orden en el replay.

**Q5 respondida.** Registro `approval` propio, no una extensión de `operation`; se guarda el resumen
y la huella del input, nunca el input completo; `artifact` con `id@hash` y su ámbito cuando la
operación instala uno.

**Formato.** Tipo de registro nuevo en **v2, sin subir a v3**: v3 sigue reservada al workspace
(D119) y encadenar dos versiones por dos cambios independientes costaría más que declarar el tipo.
Es aditivo para este lector, que lo salta, y no destructivo para un binario anterior, que pondrá el
archivo en cuarentena; es el mismo precedente que `operation` en la 6.5. No hay migración: el
registro no cambia el transcript.

**Consecuencias.** `ToolApproval`/`ToolDefinition` aceptan una declaración asíncrona;
`ApprovalRequest` gana `inputDigest` y `artifact` (aditivos, el cliente los ignora);
`SessionEntryInfo` gana `approval`; el fixture `approval-denied` incluye el registro y el
normalizador del replay lo acepta. Un fallo del observador del store se cuenta como el de cualquier
hook y no deja la solicitud colgada, pero el registro puede perderse: es la misma política que la
auditoría de operaciones.

**Pendiente (M4b).** Las reglas persistentes usarán `inputDigest` y el ámbito de la decisión;
`ApprovalDecision.scope` se ampliará a `workspace` (el ámbito `session` queda como deuda) y el
transporte aprenderá a crear, listar y revocar reglas.

**Validación.** `deno task test` en **459** (459 también bajo Node); contratos de plataforma en 18
(Deno), 19 (Node) y 18 (Bun); `deno task check`, `check:no-host` y `fmt` limpios.

### M4b — Reglas persistentes de aprobación

**D122 · Una aprobación puede recordarse como regla del workspace, atada a la operación exacta y con
la política de código por encima.** Hasta aquí cada operación idéntica volvía a preguntar: la
decisión se aplicaba una vez y se olvidaba. Una regla persistente cierra esa brecha sin convertir un
«sí» en un permiso amplio.

**Qué entra.**

- `ApprovalScope = "once" | "workspace"`; `ApprovalDecision.scope` lo usa. `ApprovalRule` ata
  `kind`, `tool` y `inputDigest`; sin huella no hay regla, porque el permiso sería más ancho que la
  operación que se aprobó. `ApprovalRuleStore` es el puerto (`list`, `add`, `revoke`), acotado al
  workspace en su construcción.
- `authorize` consulta las reglas **solo cuando la política responde `ask`**: un `allow` o `deny` de
  código manda. Entre reglas, `deny` gana a `allow`; una regla de otra operación no se aplica y se
  vuelve a preguntar. Un almacén que no se puede leer no autoriza nada: se pregunta.
- `resolve` con `scope: "workspace"` exige almacén, una huella en la solicitud y un desenlace
  `allowed`/`denied`; sin ellos devuelve `false` y la solicitud sigue pendiente. El transporte lo
  comprueba antes para responder `invalid_input` en vez de un `404` engañoso.
- La regla se guarda **antes** de auditar y resolver. Si no se puede guardar, un `allowed` se
  convierte en `denied` (el cliente pidió recordar y no se puede fingir que se recordó) y el
  registro `approval` lleva `scope: "once"` y `ruleError`; un `denied` sigue denegando, con el mismo
  aviso en el registro.
- `jsonlApprovalRuleStore` implementa el puerto sobre `SessionFileSystem`, el mismo de las sesiones:
  un `rules.jsonl` append-only con líneas `rule`/`revoke`, filtrado por workspace, cola de escritura
  para no intercalar altas y tolerancia a líneas corruptas. **No hay código de plataforma**: las
  tres plataformas ya prueban ese puerto en su contrato, y el almacén es host-free. El entrypoint
  elige el directorio y el workspace; cuando D117 exista, el default será `<home>/rules`.
- `approvalRulesComponent` publica el almacén en el árbol raíz para el transporte, y
  `SessionStoreOptions.approvalRules` lo publica por valor en cada árbol de sesión. Es el mismo
  objeto: el store de sesiones no lo posee, solo lo inyecta.
- Transporte: `GET /approval-rules` y `DELETE /approval-rules/:ruleId` (solo si hay almacén); el
  detalle de sesión gana `approvalScopes`; el `POST` de approval acepta `scope`. La CLI gana
  `/approve <id> allow|deny [once|workspace] [reason]`, `/rules` y `/revoke <ruleId>`. El cliente
  web muestra «Recordar para este workspace» solo si la sesión ofrece `workspace` y la solicitud
  trae huella.

**Por qué.** Porque un permiso persistente es el sitio donde un atajo se convierte en un agujero:
«permitir esta tool» o «permitir esta clase» autorizaría un `git push` al aprobar un `git status`.
La regla exacta, la precedencia de la política y la revocación explícita mantienen el permiso
pequeño y visible. Guardar el almacén sobre `SessionFileSystem` evita inventar un puerto de
plataforma para un archivo JSONL y reutiliza la frontera que ya está probada en los tres runtimes.

**Q5, ampliada.** El `inputDigest` que M4a guardaba para auditar es lo que hace posible la regla
exacta sin guardar argumentos; el `scope` del registro distingue la decisión de una vez de la
persistente.

**Diferido (ámbito `session`).** Una regla «solo esta conversación» exigiría reconstruirla al abrir
la sesión desde su log o persistirla en el árbol; no entra en esta entrega. `once` y `workspace`
cubren el caso diario; el ámbito de sesión queda como deuda explícita y no se acepta en el contrato
para no fingir que se aplica.

**Límite conocido (D119).** La regla se acota por la ruta del workspace que pasa el entrypoint. Una
ruta reutilizada por otro proyecto ve las reglas del anterior, igual que la agrupación de sesiones;
la solución es la cuenta explícita de workspace que D119 difiere. El perfil y el home no se tocan:
el entrypoint decide el directorio.

**Consecuencias.** `ApprovalService` gana `scopes()`; `SessionEntryInfo`/`ApprovalAudit` aceptan
`scope: "once" | "workspace"` y `ruleError`; el cliente web necesita el detalle para ofrecer
«recordar». Una regla persistente mal guardada es un permiso permanente: por eso es exacta, queda
auditada y se revoca por id. El ejemplo de la CLI y los servidores de ejemplo no montan `approval`;
la receta de composición queda en [`guia-uso.md`](guia-uso.md) y no se cambia el comportamiento de
los ejemplos sin aprobación.

**Validación.** `deno task test` en **480** (480 también bajo Node); contratos de plataforma en 18
(Deno), 19 (Node) y 18 (Bun); `deno task check`, `check:no-host` y `fmt` limpios.

### M3 — Frontera de confianza y modos de ejecución

**D123 · El modo de ejecución es una opción de la sesión, el store lo valida y publica el reporte, y
sin backend que lo aplique el modo no existe.** Hasta aquí el confinamiento era política —allowlist,
roots, aprobación— y no había forma de declarar «esta sesión puede leer pero no escribir» ni de
saber si lo declarado se aplicaba. La contención nativa no entra en esta fase: Seatbelt,
bubblewrap/landlock y el sandbox de Windows son trabajo de plataforma (**P9.3**). Lo que entra es el
contrato, el reporte y la postura; la contención real de hoy es el contenedor.

**Q3 respondida.** La **disponibilidad de backends** es de la composición: el entrypoint elige qué
`SandboxBackend` pasa al store (o ninguno). El **modo efectivo** es de la sesión:
`SessionStoreOptions.mode` fija el default y `create({ mode })` lo sobrescribe. El modo es vivo; su
registro durable en la cabecera llega con la v3 (D119), y hasta entonces reabrir una sesión la monta
con el default del store.

**Q4 respondida.** El contenedor es una **postura documentada**, no un backend del contrato. No lo
aplica el harness: lo aplica el runtime de contenedores. Dentro, la sesión sigue reportando
`full`/`none`; la garantía es externa. Un backend Docker dentro del harness sería una promesa que el
propio harness no puede cumplir.

**Qué entra.**

- `ExecutionMode` (`read-only`, `workspace-write`, `full`), `ContainmentEnforcement` (`full`,
  `partial`, `none`), `SandboxBackend` (declara qué modo aplica y con qué grado) y
  `ContainmentService` (`mode`, `enforcement`, `backend`).
- `readExecutionMode` y `resolveContainment` son las piezas puras. El **store** las usa: valida el
  modo al construirse y en cada alta, y publica `containment` en cada árbol de sesión con
  `containmentProvider`. El reporte no depende de que la composición se acuerde de montar un
  componente: el árbol siempre lo tiene, y una sesión que no pudo validar su modo no llega a
  montarse.
- Sin backend, `full` reporta `none` y `read-only`/`workspace-write` fallan al construir el store o
  al crear la sesión (`not_implemented`). Con backend, `enforcement(mode)` decide; `undefined` o
  `none` en un modo que promete contención también fallan cerrado. El backend **declara**; el
  entrypoint pasa además los puertos que aplican la contención (por ejemplo, un `CommandRunner` que
  envuelve el comando). El harness no finge esa parte.
- `shell` no lanza procesos en `read-only`: sin un sandbox no se puede saber si un comando solo lee,
  así que la interpretación conservadora es no ejecutarlo. En `workspace-write`/`full` rige su
  política actual. `fs` es de solo lectura; la escritura de M10 consultará el modo. La red y los
  artefactos in-process quedan fuera y la postura lo dice.
- Transporte: `POST /sessions` acepta `{ mode }`; el alta y `GET /sessions/:id` reportan
  `containment`; la CLI imprime el modo al crear la sesión y con `/containment`.
- Postura nueva en [`confianza.md`](confianza.md): política frente a contención, las cuatro
  respuestas legítimas, la receta de contenedor y lo que M3 no hace. El plan de la fase está en
  [`fase-8-plan.md`](fase-8-plan.md).

**Por qué el store y no un componente.** El primer diseño montaba un `containmentComponent` que
lanzaba al aplicar un modo sin backend. Stroma contiene el fallo de una activación —es una propiedad
del árbol— y la sesión seguía naciendo sin `containment`; el `shell` la habría tratado como `full`,
que es exactamente el fallo abierto que M3 debía cerrar. Validar y publicar en el store convierte el
fallo en una creación fallida y el reporte en una garantía del árbol, no en una convención de la
composición.

**Consecuencias.** `SessionConfig` lleva el reporte (`containment`) y `SessionStore.create` acepta
`{ mode }`; `SessionStoreOptions` gana `mode` y `containment`. Un default no aplicable falla en la
construcción del store (D88); un override no aplicable falla el alta. El reporte es visible en el
detalle y en la CLI; el cliente web puede mostrarlo más adelante sin cambiar el contrato. La v3
tendrá que decidir si la cabecera guarda el modo además del workspace.

**Deuda.** Los backends nativos siguen en **P9.3**. El modo no se persiste en la cabecera hasta la
v3; el ámbito de la contención no cubre la red ni los artefactos in-process. La receta de contenedor
es la contención real disponible hoy.

**Validación.** `deno task test` en **489** (489 también bajo Node); contratos de plataforma en 18
(Deno), 19 (Node) y 18 (Bun); `deno task check`, `check:no-host` y `fmt` limpios.

---

## Etapa 3 — Conversación

La etapa 3 de [`mejoras-pendientes.md`](mejoras-pendientes.md) se ordena **M2 v3 → M1 → M6**. Este
apartado registra sus decisiones y sus entregas. La primera no es una ficha nueva: cierra la deuda
que M2 dejó para la v3 y la que D123 aplazó sobre el registro durable del modo.

### M2 v3 — Workspace y modo en la cabecera

**D124 · La cabecera v3 registra el workspace y el modo ya validado; reabrir revalida el modo y
falla cerrado.** Hasta aquí el formato declaraba versión (v1) y árbol (v2), pero no sabía con qué
workspace nació una conversación ni con qué modo se creó: agrupar era imposible y reabrir una sesión
la montaba con el default del store. La v3 cierra las dos cosas en un solo salto, sin reescribir
ningún archivo y sin mover sesiones.

**Qué entra.**

- `SESSION_FORMAT_VERSION = 3`. La cabecera gana `workspace?` y `mode`; el escritor escribe siempre
  el modo efectivo y el workspace solo cuando el store lo conoce. Los registros de mensajes y de
  auditoría no cambian.
- El lector acepta la metadata **solo desde v3**: un `workspace` vacío o un `mode` desconocido
  apartan el archivo en cuarentena —no destructiva— en vez de interpretarse como el default. Un
  archivo v2 con esos campos no los mira.
- `SESSION_MIGRATORS[2]` es un migrador **2→3 de solo versión**: no hay datos que inventar. La
  cadena exige una entrada por salto y `migrateSession` sigue lanzando si falta. Abrir una sesión v2
  no reescribe el archivo y sus registros nuevos siguen siendo v2.
- `SessionStoreOptions.workspace` fija el workspace del entrypoint y `create({ workspace })` lo
  sobrescribe; `SessionInfo.workspace` lo expone y `SessionConfig.workspace` lo entrega a la
  composición de la sesión. `create` lo valida como cadena no vacía; el store no lo normaliza,
  porque D119 pide registrarlo «tal cual».
- El modo se guarda como **modo efectivo** (el que `resolveContainment` validó, no el pedido) y se
  vuelve a validar al abrir: una sesión `read-only` reabierta bajo una composición sin backend falla
  con `not_implemented` y sigue listada, en vez de montarse como `full`. Una sesión v0–v2 no tiene
  modo en la cabecera y usa el default del store, que es el comportamiento anterior.
- `fork`/`clone` heredan el workspace y el modo de la cabecera de origen, no los del store actual:
  es una copia de esa conversación. Un origen v0–v2 produce una v3 con el modo por defecto y **sin
  agrupar**, que es el estado correcto para historial previo.
- Los entrypoints de plataforma (`cli`, `http` y `serve` en Deno, Node y Bun) y los smokes pasan
  `Deno.cwd()` o `process.cwd()`: el harness sigue sin adivinar el workspace.

**Por qué en la misma versión.** D119 ya reservó la v3 al workspace y D123 dejó el modo para ella.
Hacer dos saltos de formato —uno por cada campo de cabecera— obligaría a dos migradores, dos
actualizaciones de fixtures y dos ventanas de cuarentena para el mismo cambio de forma. La cabecera
es además el sitio correcto para la metadata: es una propiedad de la conversación, no del store.

**Alternativas descartadas.** Solo workspace con el modo vivo, porque reabrir una sesión `read-only`
la degradaría a `full` en silencio (falla abierto). Exigir `workspace` en toda cabecera v3, porque
el replay y los stores sin entrypoint no lo tienen y una sesión sin él es legítimamente «sin
agrupar». Guardar el modo pedido en vez del validado, porque un `create({ mode })` que falla no
llega a escribir y uno que se degrada sería una promesa falsa.

**Consecuencias.** Los fixtures de replay suben a v3 con `mode: "full"`; el golden de `fork` y las
cabeceras de las pruebas incluyen el modo. `SessionInfo` gana `workspace`, y `GET /sessions` ya lo
expone al proyectar el listado. No hay migración de datos ni cambio de directorio: la agrupación de
M6 leerá la cabecera. La deuda de D123 sobre el modo durable queda cerrada; **P9.3** (backends
nativos) sigue abierta.

**Validación.** `deno task test` en **494**; `deno task check`, `check:no-host` y `fmt` limpios.

### M1 — Streaming de la respuesta

**D125 · Los deltas son transporte: `Llm.stream()` es opcional, se publica `run.delta` como evento
de proceso y el transcript no cambia.** El loop esperaba la respuesta entera y el transporte solo
veía mensajes cerrados; con un proveedor real, la primera palabra tardaba lo mismo que la última. El
streaming baja esa latencia sin tocar ni el formato de sesión ni el canal canónico del historial.

**Q1 respondida.** Los deltas son **solo de transporte**. No se persisten, no entran en el `.jsonl`
y no sustituyen a `run.message`: el mensaje `assistant` sigue apuntándose completo al cerrar el
turno, y el replay compara exactamente el mismo golden. Persistirlos habría duplicado la fuente de
verdad del transcript y obligado a una compactación que todavía no existe (M9).

**Qué entra.**

- `LlmRequest` agrupa la petición y `Llm.stream?` devuelve `AsyncIterable<LlmStreamEvent>`:
  `content` con un delta de texto y un único `done` con la `LlmResponse` agregada, tool calls
  incluidos. El método es **opcional**: un `Llm` que solo sabe responder entero sigue siendo válido
  y el loop cae a `complete`, así que el streaming no se convierte en requisito de portabilidad.
- El agente consume el stream en `completeTurn`: reenvía los deltas no vacíos a
  `AgentRunOptions.onTextDelta`, comprueba la cancelación **entre deltas** y solo apunta el mensaje
  final. Un stream sin `done`, con dos `done` o con un evento desconocido falla el turno: no se
  inventa un assistant con lo que se alcanzó a leer.
- El run manager pasa el gancho y publica `run.delta` con `sessionId` y `runId`; se descarta después
  del abort para no alargar un run cancelado. No hay estado nuevo en el bus: es un evento de proceso
  más, con su secuencia, y la cola acotada del stream ya lo cubre.
- `openAiCompatibleProvider` implementa el stream de la API de chat: lee líneas `data:` de un cuerpo
  SSE, ensambla los tool calls por `index` (el id y el nombre vienen una vez; los argumentos, en
  fragmentos) y cierra con `done`. `[DONE]` es opcional —un proveedor puede cerrar el cuerpo— y un
  chunk solo de `usage` no aporta nada. El error HTTP se sanea igual que en `complete`.
- El cliente web estrena `web/lib/streaming.js`: acumula deltas y pinta un assistant en vuelo; el
  mensaje cerrado vacía el buffer y el historial canónico siempre gana. La CLI sigue imprimiendo el
  mensaje cerrado: su salida es por líneas y un delta partido no es una línea.

**Por qué un cierre explícito.** El loop no puede agregar tool calls sin conocer el dialecto del
proveedor: los argumentos llegan partidos en trozos que solo el proveedor sabe unir. Poner el cierre
en el stream deja al agente con una única forma —consumir deltas y quedarse con la respuesta final—
y hace que un `Llm` de pruebas no necesite implementar streaming.

**Riesgos aceptados.** Un run largo mete muchos eventos en el backlog acotado (1024 por defecto);
los mensajes finales siguen llegando y la secuencia deja ver el hueco. Un cliente que se reconecta
puede perder deltas, pero nunca el mensaje cerrado. La contabilidad de tokens sigue fuera: llega con
M8, y sin ella no se decide cuándo compactar (M9).

**Consecuencias.** `HarnessEvent` gana `run.delta`; `Llm` gana un método opcional; `Agent.run`
acepta `onTextDelta`; el cliente web y el smoke de web lo ejercitan. El replay no cambia porque los
deltas no son golden: los escenarios siguen comparando el `.jsonl` con el mismo normalizador.

**Validación.** `deno task test` en **507**; `deno task check`, `check:no-host` y `fmt` limpios.

### M6 — Vista de sesión para los transportes

**D126 · La vista de sesión es una proyección del store y la agrupación por workspace vive en
ella.** El transporte HTTP leía el árbol de la sesión por `mounted().service("approval")`, el
historial por `history()` y la marca del stream por el bus: con cinco capacidades era una puerta
elegante, con treinta sería una dependencia de la composición interna. La vista cierra esa puerta
sin inventar un segundo almacén.

**Q7 respondida.** La vista es una **proyección** de lo que el store ya sabe, no un contrato nuevo
de eventos ni un almacén paralelo. Se calcula en el store —que es el dueño del `.jsonl`, del estado
de ejecución y del árbol montado— y el transporte la consume entera. `service(key)` sigue
existiendo, pero como escape interno para capacidades, no como camino del transporte.

**Qué entra.**

- `SessionView`: `id`, `createdAt`, `workspace?`, `mode`, `status`, `messages`, `lastSeq`,
  `approvals`, `approvalScopes` y `containment?`. El modo y el reporte se derivan del registro de la
  cabecera y del backend del store, así que una sesión cerrada también dice bajo qué frontera se
  creó. Si este binario no tiene backend para ese modo, `containment` se omite y abrirla falla
  cerrado.
- `SessionSummary` y `WorkspaceGroup`, y `SessionStore.groups()`: los grupos con workspace van por
  ruta y el grupo «sin agrupar» (`null`) al final; dentro de cada grupo se conserva el orden de
  `list()`. Agrupar no monta árboles ni crea directorios.
- La vista **no materializa** la sesión: el historial sale del árbol validado al recuperar, las
  aprobaciones solo están si el árbol ya está montado (no hay servicio vivo que consultar antes) y
  la marca `lastSeq` viene del bus raíz. Un lector no cambia el estado de la sesión.
- HTTP: `GET /sessions` responde `{groups, quarantined}`; `GET /sessions/:id` responde la vista y
  sanea el `details` de cada solicitud en el borde; `POST /sessions` añade `workspace?`.
  `httpComponent` deja de inyectar `events`: ya no lo necesita para nada.
- CLI: `/sessions` imprime una cabecera por grupo; `/history` y `/containment` leen la vista sin
  abrir la sesión, así que un modo no disponible se reporta en vez de fallar al montar.
- Cliente web: la lista lateral agrupa por workspace y conserva la lista plana cuando el servidor no
  manda grupos (compatibilidad con un payload anterior). El detalle sigue sembrando aprobaciones,
  ámbitos y `lastSeq` desde la misma vista.

**Por qué en el store y no en un componente.** Un `sessionViewComponent` habría añadido una segunda
puerta de lectura que, para las aprobaciones, seguiría necesitando el árbol montado; el store ya
tiene todo lo necesario en el mismo objeto que implementa `SessionRuns`. La proyección no duplica
estado: cada campo se deriva en el momento de la lectura.

**Alternativas descartadas.** Un DTO con las entradas del árbol, porque el árbol es materia de
`fork`/`entries` y no de pintar la conversación; un segundo almacén de vistas, porque duplicaría el
ciclo de vida y el replay; dejar el detalle como estaba y añadir solo `groups`, porque el transporte
seguiría leyendo la composición interna.

**Límites declarados.** Las aprobaciones de una sesión cerrada no se pueden reconstruir sin
montarla: la vista las devuelve vacías y el cliente que llega tarde las ve al abrirla con una
ejecución viva. La agrupación sigue derivándose de la ruta de la cabecera, así que una ruta
reutilizada agrupa historial ajeno de forma visible; la **cuenta explícita de workspace** (D119)
sigue diferida y pertenece a una vista posterior. El cambio de forma de `GET /sessions` es
incompatible con un cliente anterior: el proyecto está antes de 1.0 y el cliente del repositorio se
actualiza en la misma entrega.

**Consecuencias.** `SessionStore` gana `view` y `groups`; `SessionView`, `SessionSummary` y
`WorkspaceGroup` entran en el paquete público; la respuesta de `GET /sessions` cambia; la CLI y el
cliente web consumen la vista. El replay no cambia: no toca transportes ni monta sesiones para leer.

**Validación.** `deno task test` en **512**; `deno task check`, `check:no-host` y `fmt` limpios.

## Etapa 4 — Contexto

La etapa 4 de [`mejoras-pendientes.md`](mejoras-pendientes.md) se ordena **M8 → M9**. Este apartado
registra sus decisiones y sus entregas. La estrategia es **plugin-first**, tomada de DSH: lo que
decide contenido o política es un componente de la composición; lo que garantiza el formato, el log,
la reconstrucción y las invariantes es núcleo. El plan completo está en
[`fase-9-plan.md`](fase-9-plan.md).

### M8a — Servicio de prompt

**D127 · El prompt es un servicio con registro de secciones y contextos, persistido en el `.jsonl`
como mensajes `system` con parches por nombre; el proveedor los colapsa al construir la petición.**
El modelo recibía el historial sin instrucciones: no había rol `system`, ni secciones, ni AGENTS.md,
ni contexto de entorno. La alternativa de un registro nuevo en el formato obligaba a tocar lector,
fork, replay y transporte; los mensajes `system` reutilizan todo eso y hacen el prompt durable y
replayable sin subir la versión.

**Q9 respondida.** Las secciones se persisten como **parches por nombre**, no como bloque: el primer
commit declara todas, los siguientes solo lo que cambia y `null` retira. Un refresco de fecha o de
una sección no reescribe AGENTS.md ni invalida el fold.

**Qué entra.**

- `contracts.ts`: `Message` gana `role: "system"`, `sections?: Record<string, string | null>`,
  `source?: string` (contexto durable, solo `user`) y `usage?: TokenUsage` (solo `assistant`). El
  lector valida que cada campo esté en su rol; un `system` con secciones inválidas o un `source` en
  otro rol apartan el archivo.
- `src/prompt.ts` (puro): `replayPrompt`, `renderPrompt`, `renderSections`, `diffPromptSections`,
  `PROMPT_ORDERS` y `PROMPT_CONTEXT_ORDERS`. El texto de la sección se confirma **ya renderizado**
  —con su etiqueta `<name>` salvo `tag: false`—, así el proveedor y el replay no reconstruyen nada.
- `src/capabilities/prompt.ts`: `promptComponent` publica `prompt` con `section()`, `context()`,
  `prepare()` y `snapshot()`. La retirada se atribuye a la fiber del componente llamador cediendo el
  inverso como etapa del efecto, igual que `tools.register` (D87). `prepare()` es idempotente: sin
  cambios no escribe, y reconcilia los contextos durables que una compactación dejó fuera.
- `src/capabilities/environment.ts`: `environmentContextComponent` aporta workspace, modo y fecha
  como **contexto durable** (`source: "environment"`), con reloj inyectable.
- `src/capabilities/instructions.ts`: `instructionsComponent` descubre `AGENTS.md`/`CLAUDE.md` del
  workspace y sus ancestros, con archivo global opcional, presupuesto en bytes y truncado
  determinista, y lo registra como sección `project_context`. El puerto es `FileSystemPort`: sin
  puerto no hay sección y un archivo ilegible se omite.
- `src/composition.ts`: `defaultComposition(options)` es el «bundle en código» —prompt, entorno,
  instrucciones, medidor, compactación y agente— que usan los entrypoints de plataforma y usará el
  lanzador (M15). El default del store no cambia: la composición sigue siendo explícita.
- `providers.ts`: el proveedor OpenAI-compatible colapsa los mensajes `system` en un único mensaje
  cabeza con `content + secciones renderizadas`; el agent loop llama `prepare()` antes del input y
  antes de cada petición y pide `session.context?.() ?? session.messages()`.

**Por qué un servicio y no un componente cerrado.** Cualquier componente de la sesión —incluidas las
extensiones que genera el agente (M14)— puede inyectar `prompt` y registrar contenido; reemplazar
por completo el prompt es montar otro componente con la misma key. Es el equivalente de
`SystemPrompt.section()` de DSH sin su maquinaria de _surface_.

**Alternativas descartadas.** Un registro `prompt` en el `.jsonl`, porque el prompt ya es estado del
transcript y el formato no necesita otra forma. Instrucciones como contexto `user` (estilo DSH),
porque la sección conserva autoridad de system prompt y sobrevive a la compactación sin re-inyectar;
la variante contexto queda como puerta. El waterfall `prompt.assemble` y el prompt forzado quedan en
**P12**.

**Consecuencias.** El replay gana un escenario con secciones y contexto durable; los fixtures
existentes no cambian porque el replay monta composición explícita. Un binario anterior a este
cambio aparta en cuarentena una sesión con `system`/`sections`/`compaction`, no destructiva, igual
que ya hacía con `approval`.

### M8b — Contabilidad de tokens

**D128 · El uso del proveedor se guarda junto al mensaje del asistente y se expone por un medidor de
tokens; la estimación de respaldo es 4 chars/token y la ventana la declara el proveedor u opción.**
No había forma de decidir cuándo cortar ni de mostrar coste. No hay tokenizer ni catálogo de
modelos: el `usage` del proveedor es el dato autoritativo y la estimación cubre solo la cola que aún
no se midió, la misma regla que usan los cuatro harnesses comparados.

**Qué entra.**

- `TokenUsage` (`input`, `output`, `total?`, `cachedInput?`, `reasoning?`), `LlmResponse.usage` y
  `Message.usage`; el agent loop copia el uso en el mensaje `assistant`, así que el replay lo
  congela.
- `openAiCompatibleProvider` lee `usage` en `complete` y en el chunk final del stream
  (`stream_options.include_usage`, desactivable). Declara `llm.model = { name, contextWindow }` con
  la ventana de `contextWindow`.
- `src/tokens.ts` (puro): `estimateMessageTokens` (4 chars/token), `measureContext` (último uso
  medido + cola estimada), `usageTotals` y `sessionUsage`.
- `src/capabilities/meter.ts`: `tokenMeterComponent` publica `tokenMeter.measure()` y `.totals()`;
  inyecta `session`, `tools` y opcionalmente `llm`, con ventana y estimador inyectables.
- `SessionView.usage` es una proyección del store sobre el historial y el contexto, sin montar la
  sesión; la CLI añade `/usage`.

**Alternativas descartadas.** Un servicio con contadores persistidos por turno, porque los totales
se calculan del historial y el uso ya viaja en el mensaje. Un evento por paso, porque `run.message`
ya transporta el uso. Tokenizer real y catálogo de modelos: **P12**.

### M9 — Compactación de contexto

**D129 · La compactación es un contrato (`CompactionService`) con un backend por defecto; el store
persiste una entrada `compaction` con `summary` y `firstKeptEntryId` y deriva el contexto desde
ella.** La sesión crecía sin límite y el coste por turno se disparaba. **Q10 respondida:** una
entrada de corte estilo pi, no las tres capas de DSH ni la historia de reemplazo de Codex.

**Qué entra.**

- Registro `compaction` `{ summary, firstKeptEntryId, tokensBefore, usage? }`; el lector valida que
  el corte exista y sea una entrada de mensaje, y `fork`/`clone` lo copian. No sube la versión del
  formato, mismo precedente que `operation`/`approval`.
- `Session.entries?()` (árbol de solo lectura) y `Session.compaction?()`; `Session.context?()` pasa
  a aplicar el corte: system prompt de todo el camino —es estado del prompt, no conversación—,
  resumen sintético como mensaje `user` con `source: "compaction"` y conversación desde
  `firstKeptEntryId`.
- `src/compaction.ts` (puro): `selectCompactionCut` conserva una cola por `keepRecentTokens`, corta
  en frontera de turno y nunca separa un tool call de su resultado; `serializeConversation` recorta
  tool results; `renderSummaryRequest` usa plantilla fija y variante _update_ con el resumen previo.
- `src/capabilities/compaction.ts`: backend por defecto con `compact()` (manual) y `maybeCompact()`
  (umbral `limit − reserveTokens`), sumidero inyectable, waterfall `context.before_compact`
  (cancelar o reemplazar resumen/corte) y hook `context.compacted`. El store es el único que
  escribe: valida el corte, persiste el registro y publica `session.compacted`.
- Agent loop: inyecta `compaction` como opcional y llama `maybeCompact()` antes de cada petición.
- Transportes: `POST /sessions/:id/compact` (409 si la sesión corre, 501 sin servicio), `/compact` y
  `/prompt` en la CLI, `SessionView.compaction` y `SessionView.prompt`; el cliente web ignora
  `system`/contextos en el transcript, refresca la vista al compactar y muestra el uso en el título.

**Alternativas descartadas.** Overflow recovery, compactación asíncrona/especulativa, nativa del
proveedor, poda de tool results y offload de imágenes: **P12**. Un `tokens` service que decidiera
solo: el umbral vive en el backend y es configurable.

**Deuda nueva (P12).** Poda de resultados grandes, offload de imágenes, overflow recovery,
compactación asíncrona/nativa, watcher y recarga de instrucciones, resumen de rama,
`prompt.assemble` y prompt forzado, catálogo de modelos y coste, tokenizer real y _scoping_ de
secciones por agente (M11).

**Validación.** `deno task test` en **553**; `deno task verify` completo (check, no-host, suite Deno
y Node, contratos de plataforma) limpio; `deno fmt` limpio. Replay con dos escenarios nuevos (prompt
con secciones y contexto durable; compactación entre dos peticiones).

## Etapa 5 — Capacidades

La etapa 5 de [`mejoras-pendientes.md`](mejoras-pendientes.md) empieza por **M10** porque es la
capacidad que cierra el ciclo del agente sobre el workspace: leer, escribir y probar. El plan
completo está en [`fase-10-plan.md`](fase-10-plan.md).

### M10 — Escritura y edición de archivos

**D130 · La guarda de versión es el hash SHA-256 del contenido leído, no la fecha de modificación;
la capacidad guarda la versión observada por ruta y canoniza el destino antes de escribir.** La
capacidad `fs` solo leía: el agente podía inspeccionar el repositorio pero no cambiarlo, que es la
mitad del trabajo para el que existe un harness de codificación. La alternativa de comparar la fecha
de modificación no sirve como frontera —su granularidad es de segundos, hay herramientas que la
reescriben sin cambiar los bytes y no distingue dos escrituras del mismo instante—, mientras que el
hash identifica exactamente el contenido que el modelo leyó.

**Q11 respondida.** La guarda es por **contenido**, no por fecha. Además no la aporta el modelo: la
capacidad registra la versión en cada lectura correcta y la compara en la mutación siguiente, así
que el input de `write_file`/`edit_file` no lleva un hash que el modelo tendría que copiar. Es la
política «leer antes de editar» de DSH con la identidad de contenido que Rorqual ya usa en la huella
de una aprobación (M4a) y en el `id@hash` de un artefacto (P2).

**Qué entra.**

- `contracts.ts`: `FsFileVersion` (`hash`, `size`), `FsWriteResult`, `FsEditRequest` y
  `FsEditResult`; `FsService` gana `writable`, `writeTextFile` y `editTextFile`; `FileSystemPort`
  gana un `writeFile` **opcional** (M5).
- `src/fs-edit.ts` (puro): `contentHash` (SHA-256), `countOccurrences` y `applyExactEdit`. La
  edición es reemplazo literal: sin `replaceAll` exige **exactamente una** aparición, rechaza un
  texto vacío o un reemplazo que no cambia el contenido y trata `newText` como literal (`$&` no es
  un patrón).
- `capabilities/paths.ts`: `locateTarget`, la resolución de un destino que puede no existir. Un
  destino existente se resuelve como en lectura —un symlink final que apunta fuera es
  `outside_roots`—; uno ausente se compone del padre canónico y el nombre final, con el padre
  obligatorio. La ventana entre comprobar y escribir sigue sin descriptor (P13), igual que P9.7 en
  lectura.
- `capabilities/fs.ts`: `writable` es una opción explícita del provider y exige un puerto con
  `writeFile`; el servicio guarda las versiones observadas por sesión, aplica la guarda, comprueba
  el **modo** (`read-only` deniega sin publicar solicitud), pide autorización con
  `kind: "fs.write"`, audita la operación como `irreversible` antes de tocar el puerto y actualiza
  la observación tras una escritura correcta. `maxBytes` acota también el contenido escrito.
- `fsWriteTools`: componente aparte que registra `write_file` y `edit_file`. Montar lectura no
  concede escritura, y montarlo sobre un `fs` de solo lectura falla en la activación en vez de
  registrar tools que siempre fallan. Ninguna tool declara `approval`: la pide el servicio, así que
  una llamada directa tampoco se la salta (misma regla que `shell`, D93).
- `capabilities/session.ts`: `sessionIdOf` compartido. Estaba duplicado en `shell` y `web`; `fs` era
  la tercera copia, así que se extrajo en vez de añadir otra.
- Plataformas: `denoFileSystem` y `nodeFileSystem` implementan `writeFile`; `bunFileSystem` hereda
  el de Node. El contrato compartido prueba escritura, truncado y creación.
- El formato de sesión **no cambia**: la escritura reutiliza los registros `approval` y `operation`,
  y el replay no necesita un escenario nuevo porque no hay registro de transcript.

**Por qué la guarda vive en la capacidad.** Una tool puede declarar cualquier cosa; el servicio es
la frontera que escribe. Con la guarda en el servicio, una extensión que llame a `ctx.fs` desde su
componente tampoco puede pisar un archivo que no leyó ni saltarse la aprobación. La herramienta solo
traduce el input y deja que la capacidad decida, igual que `shell`.

**Alternativas descartadas.** mtime como versión (Q11), porque no identifica el contenido y es
trivial de falsear; un `expectedHash` en el input del modelo, porque le obliga a copiar un valor que
nunca vio y falla en cuanto compacta el historial; persistir las observaciones en el `.jsonl`,
porque son estado de la sesión viva y no del transcript; una escritura con `force` para el llamador
directo, porque abre exactamente el agujero que la guarda cierra; `apply_patch` y `mkdir` en esta
entrega, porque el reemplazo exacto cubre el caso y crear directorios es otra mutación.

**Consecuencias.** `FsService`, `FileSystemPort` y las exportaciones públicas crecen de forma
aditiva; una implementación que no añada `writeFile` sigue siendo válida para solo lectura. La
primera escritura de una sesión reabierta exige releer el archivo, porque las observaciones son
estado vivo: es fail-closed, no un fallo. Dos sesiones sobre el mismo workspace no comparten
observaciones, así que un cambio ajeno se detecta como `conflict` en la mutación siguiente.

**Límites declarados.** Sin escritura atómica, la comprobación y la escritura no son una sola
operación: otro proceso puede cambiar el archivo entre ambas. Un archivo que no es UTF-8 se puede
leer (falla) pero no observarse, así que tampoco se puede sobrescribir con la guarda. No hay
`mkdir`, `rm`, `mv`, binarios ni formateadores: quedan en **P13**.

**Deuda nueva (P13).** `apply_patch`/gramática de parches, formateadores, escritura atómica por
temporal y `rename`, `mkdir`/`rm`/`mv`, escritura binaria, creación de symlinks, fusión de ediciones
concurrentes, guarda por descriptor y una superficie de diff en HTTP.

**Validación.** `deno task test` en **584** (31 pruebas nuevas entre `fs-write.test.ts` y
`locateTarget`); contratos de plataforma en Deno **19**, Node **20** y Bun **19**;
`deno task verify` completo (check, no-host, suites Deno y Node, tres contratos) limpio y `deno fmt`
limpio.

### Revisión — directriz plugin-first

**D131 · La directriz plugin-first es norma del proyecto: el núcleo posee el contrato, el formato
durable, el punto de enforcement y las invariantes; la política, los backends, las tools, la
presentación y la composición son plugins.** La etapa 4 ya había adoptado esa estrategia para el
prompt, los tokens y la compactación. La comparación de M10 con DSH muestra que la escritura no la
siguió: `fsProvider` reúne la guarda, la autorización, el modo y la escritura, y solo las tools
quedaron como componentes. El contraste está en [`plugin-first.md`](plugin-first.md), con el reparto
por capas, los contratos que el paradigma exige y un checklist de diez preguntas para cada entrega.

**Qué encontró la comparación.** DSH reparte el filesystem en cinco piezas y ninguna vive en su
`core`: el contrato (`@deepseek-ai/dsh-fs`, con las identidades opacas de target y versión y los
eventos `fs/write-intent`, `fs/edit-intent` y `fs/observed`), el backend (`fs-local`, `fs-sandbox`),
la política de lectura-antes-de-edición (`fs-observation-policy`, un plugin de eventos sin
servicio), las tools y su presentación (`tool-fs`, con diff, prompt por tool y un editor
alternativo) y la contención por llamada (`sandbox-policy` más el backend sandbox). Su pipeline de
tools, que sí es núcleo, solo conoce el seam de autorización. En Rorqual, el contrato vive en
`contracts.ts` (núcleo del harness) y la política vive en la capacidad; la consecuencia es que no se
puede cambiar la guarda, la autorización ni el modo sin reemplazar la capacidad, y que un tercero no
puede observar intenciones ni observaciones.

**La diferencia de enforcement es deliberada.** En DSH el provider desnudo escribe
incondicionalmente y la guarda depende de que la tool pida la intención; la barrera real es el
backend sandbox. En Rorqual el servicio es la barrera y una extensión que llame a `ctx.fs` recibe la
guarda y la autorización. D131 conserva esa propiedad y añade la pieza que faltaba: la **decisión**
es un plugin; el **enforcement** no. Sin política montada, la operación falla cerrada, a diferencia
del default incondicional de DSH.

**Qué debe cambiar en M10.** No se reescribe en esta revisión. El plan concreto —contrato portable,
`FsBackend`, backend local y las decisiones pendientes— está en
[`fase-10b-plan.md`](fase-10b-plan.md). **P14** registra la descomposición: versión opaca en el
contrato, outcome con `before`/`after`, provider mínimo sobre un puerto con versión, lock y
escritura atómica, plugin de observación con los tres eventos, autorización y contención como
políticas, tools y presentación en componentes separados. La tabla completa está en la §16 de
[`fase-10-plan.md`](fase-10-plan.md). La misma forma de capacidad concentrada la tienen `shell` y
`web`; su revisión es posterior.

**Deuda nueva (P14).** Descomposición plugin-first de `fs` (M10) y revisión posterior de `shell` y
`web`. La corrección de portabilidad de M10 está planificada en
[`fase-10b-plan.md`](fase-10b-plan.md).

**Validación.** Solo documentación: directriz nueva, enlaces en README, tesis y planes, y la deuda
registrada. Sin cambios de código ni de tests (584).

### Revisión — M10b: contrato portable de `fs`

**D132 · El contrato de `fs` es un mundo de ejecución: `FsTarget`/`FsVersion` opacos, `FsBackend`
como puerto y el filesystem local como backend.** La revisión de M10 (D131) mostró que el contrato
de `contracts.ts` era un contrato de filesystem local: `FsFileVersion { hash, size }`, `roots` y un
`FileSystemPort` con `realPath`, symlinks y directorios. Eso no puede representar un backend de R2
ni de OPFS sin emular un filesystem local. M10b separa las tres cosas: el núcleo posee las
identidades opacas y el puerto (`FsBackend`), el backend local (`localFileSystemBackend`) posee
roots, rutas, symlinks, hash y lock, y la capacidad posee la política (observación, límites,
aprobación, modo, auditoría y tools).

**Decisiones cerradas.**

- **M10b-2: SHA-256 en el backend local, no identidad de stat.** DSH usa
  `dev:ino:size:mtimeNs:ctimeNs`; su backend local es Node y tiene nanosegundos. Deno expone `mtime`
  y `ctime` como `Date` (milisegundos), así que un token de stat sería más débil en Deno y
  reintroduciría metadata en la guarda. El hash cuesta una lectura acotada por `maxBytes` y ya está
  implementado; como `FsVersion` es opaca, el token puede cambiar después sin tocar la política ni
  las tools.
- **M10b-4: crear un archivo nuevo no exige lectura previa.** Se conserva M10. La ausencia se
  registra para `not_found` de edición y para detectar un archivo que apareció; solo
  `replaceIfVersion` y `editText` exigen observación.
- **M10b-7: lock por `targetKey`, publicación atómica en P13.** El lock del backend local serializa
  mutaciones del mismo target; sin temporal + `rename`, una lectura concurrente puede ver el archivo
  a medio escribir y un proceso externo no pasa por el lock.
- **M10b-12: límites por sesión.** `FsService` conserva `limits`/`update` (6.5); el backend recibe
  la instantánea en cada operación y no guarda estado de política. Dos sesiones que comparten
  backend no comparten límites.

**Qué entra.**

- `contracts.ts`: `FsTarget`, `FsVersion` marcada con `asFsVersion`, `FsInfo`, `FsObservation`,
  `FsWriteIntent`, `FsWriteResult` con `target`/`operation`/`before`/`after`, `FsBackend` con
  límites por operación y `FsService` sin `roots`, con `resolve` y `limits` de sesión.
- `capabilities/fs-local.ts`: `LocalFileSystemPort` (renombrado desde `FileSystemPort`),
  `localFileSystemBackend`, resolución con `locate`/`locateTarget`, lectura UTF-8 estricta, SHA-256,
  `list` con la regla F3, intención revalidada y lock por `targetKey`.
- `capabilities/fs.ts`: `fsProvider({ backend, writable?, maxBytes?, maxEntries? })`, observación
  por sesión, creación sin lectura previa, edición con comprobación temprana y autoritativa en el
  backend, límites vivos por sesión y tools con descripciones de «backend».
- `instructions.ts` usa `LocalFileSystemPort`; Deno/Node/Bun y el contrato de plataforma exportan el
  tipo nuevo.
- Pruebas nuevas: lock con dos escrituras y una misma versión (una gana, otra `conflict`),
  `before`/`after` en LF conservando el original, cambio durante la aprobación (`conflict`), y las
  pruebas existentes de límites por sesión y de creación sin lectura.

**Revisión de D130.** El fundamento se conserva: la guarda no usa la fecha de modificación. Lo que
deja de ser contrato es el **mecanismo**: la política compara una `FsVersion` opaca; el backend
local usa SHA-256 del contenido y otro backend puede usar una revisión remota o una identidad de
stat.

**Deuda.** **P13** sigue con publicación atómica, `mkdir`/`rm`/`mv`, binarios, formateadores, fusión
de ediciones y guarda por descriptor. **P14** sigue con la descomposición plugin-first de la
observación, la autorización y la contención.

**Validación.** `deno task verify` completo (check, no-host, suites Deno y Node, contratos de Deno,
Node y Bun) limpio; `deno task test` en **587**; `deno fmt` y `deno lint` limpios.

### M12.1 — Protocolo y transportes del cliente MCP

**Qué entra.** La primera entrega de la Fase 11 implementa el suelo del cliente MCP sin tocar
plataformas ni composición: el contrato de exposición del registro, el framing JSON-RPC 2.0, los
transportes stdio y HTTP, y el cliente que negocia, descubre y llama. El plan completo está en
[`fase-11-plan.md`](fase-11-plan.md).

- **Registro (`contracts.ts`, `providers.ts`).** `ToolExposure` (`direct`/`deferred`),
  `ToolDefinition.exposure` y `ToolSet.expose`. `list()` oculta las diferidas hasta que una política
  las expone; `definitions()` las conserva para que un árbol derivado no pierda la definición ni su
  `approval`. La exposición es estado de la sesión: retirar y volver a registrar el nombre no la
  hereda, y un fork no la copia.
- **`mcp-jsonrpc.ts`.** Framing por líneas con tope en bytes, validación de la forma de un mensaje,
  `LineFramer` y `JsonRpcPeer` con correlación por `id`, plazos, cancelación
  (`notifications/cancelled`), cierre ordenado y respuesta `-32601` a las peticiones del servidor
  que el cliente no declara (`ping` responde `{}`). Una respuesta tardía se descarta; un `id`
  inesperado o un mensaje malformado cierran la conexión.
- **`mcp-transport.ts`.** `McpStdioPort`/`McpProcess` como puerto de host; transporte stdio por
  líneas con `stderr` drenado y acotado; transporte HTTP con JSON o SSE, `Mcp-Session-Id`, sin
  redirects, tope de cuerpo y entorno del hijo filtrado (`KEY`/`PASSWORD`/`SECRET`/`TOKEN` y
  `RORQUAL_*` fuera, `PATH`/`HOME` conservados).
- **`mcp-client.ts`.** `createMcpClient` valida la composición sin conectar; `start` abre una
  conexión por servidor, hace `initialize` → `notifications/initialized` → `tools/list` paginado y
  publica el catálogo. Los nombres públicos son `mcp__<serverName>__<rawName>` normalizados a 64
  caracteres con hash cuando cambian; `serverName` es de la configuración, único y no del
  `serverInfo` remoto. `tools/list_changed` resincroniza y conserva la generación anterior si falla;
  `call` envía el nombre crudo, valida el resultado y mapea los errores del servidor.
- **Sin servicio y sin SDK.** El handle se crea en código y se pasa a la composición; no se publica
  como `Services["mcp"]`, para que una extensión no pueda llamar a `call` saltándose la aprobación.
  El protocolo se implementa con estándares Web (`fetch`, `ReadableStream`, `crypto.subtle`), sin
  dependencias nuevas; el SDK oficial queda como oráculo de pruebas en **P15** (M12-27).

**Decisiones.** Se aplican las `M12-*` del plan: protocolo propio (M12-2), stdio y HTTP (M12-3),
`mcp` como capacidad ligada al puerto stdio (M12-4), cliente en la raíz y tools por sesión (M12-5),
nombres normalizados (M12-6), entorno filtrado (M12-13) y `onError` sin eventos nuevos (M12-26). Las
`D` se registran al cerrar M12, como en M10b.

**Límites.** No hay componente de composición ni tools por sesión todavía (M12.2 y M12.3); el
transporte HTTP no abre el canal servidor→cliente y una respuesta `202` a una petición acaba en
plazo; no hay reconexión (P15). La suite cubre protocolo, transportes y cliente con un servidor
falso por `fetch`; el e2e con un servidor stdio real queda para M12.2.

**Validación.** `deno task test` en Deno y Node en **628** (41 pruebas nuevas: 15 de JSON-RPC, 10 de
transporte, 12 de cliente y 4 de exposición); `deno task verify` completo, `deno lint` y `deno fmt`
limpios.

### M12.2 — Plataformas y cliente raíz de MCP

**Qué entra.** La capacidad `mcp` entra en el contrato de plataforma y las tres plataformas
implementan el puerto de proceso bidireccional; el cliente se monta en la composición raíz.

- **Contrato.** `PlatformCapability` gana `mcp`; `PLATFORM_CAPABILITIES` y
  `PLATFORM_CONTRACT_CAPABILITIES` lo incluyen, `ProbePlatform` exige `mcpStdio` y la comprobación
  de capacidades lo deriva del puerto. `mcp: true` significa «hay transporte stdio»; el transporte
  HTTP usa `fetch` y no necesita clave.
- **Plataformas.** `denoMcpStdio` (`Deno.Command.spawn` con `clearEnv` y los tres flujos
  canalizados), `nodeMcpStdio` (`spawn` con `stdio: ["pipe", …]`, grupo de procesos y
  `Readable.toWeb` para el diagnóstico) y `bunMcpStdio` (`Bun.spawn` con `stdin: "pipe"` y
  `FileSink`). El contrato añade dos pruebas por plataforma: escribir y leer con `cat`, y que
  abortar mate el proceso. Los recuentos pasan a Deno 21, Node 22 y Bun 21.
- **Componente.** `mcpClientComponent(catalog)` monta el handle en la raíz: `start` en la activación
  y `dispose` en la retirada de la fiber. Si `start` falla, retira el cliente antes de propagar el
  error. No publica servicio: el handle se pasa a `mcpToolsComponent` en M12.3.
- **Smoke.** `deno task smoke:mcp` lanza `examples/mcp-server-stub.ts` con `denoMcpStdio`, hace
  `initialize`, descubre `echo` y la llama. Es el primer e2e real de stdio, sin transporte falso.

**Decisiones.** M12-4 (la clave `mcp` describe el proceso, no la capacidad completa), M12-5 (cliente
en la raíz, tools por sesión) y M12-13 (entorno del hijo filtrado por el transporte). El componente
no decide política.

**Límites.** Todavía no hay tools MCP en la sesión: falta `mcpToolsComponent`, la contención, la
aprobación y la exposición (M12.3). El smoke cubre Deno; los otros hosts pasan por el mismo puerto
que ya prueba su contrato.

**Validación.** `deno task test` en Deno y Node en **631** (tres pruebas de componente); contratos
de plataforma Deno **21**, Node **22** y Bun **21**; `deno task verify`, `deno lint` y `deno fmt`
limpios.

### M12.3 — Tools MCP por sesión, contención y exposición

**Qué entra.** La capa que hace usable el catálogo de M12.1–M12.2: registrar las tools en la sesión,
someterlas al modo y a la aprobación, proyectar el resultado y buscar las diferidas.

- **`mcpToolsComponent(catalog)`.** Registra una definición por tool con su `publicName`, la
  descripción y el `inputSchema` del servidor. En `read-only` solo registra las que el operador
  marcó en `readOnlyTools`; en `workspace-write` y `full` registra todas. La ausencia de
  `containment` equivale a `full`, como en `fs` y `shell`. Un catálogo todavía `idle` falla al
  montar: el componente no registra tools que siempre fallan.
- **Aprobación por llamada.** Una tool normal declara `kind: "mcp.call"`, resumen
  `<servidor>:<rawName>` y `details` con los argumentos, acotados a 4 KiB con preview y
  `truncated: true` cuando no caben. `readOnlyTools` no declara aprobación; lo decide el operador,
  no la anotación del servidor.
- **Proyección del resultado.** Texto concatenado, binarios como diagnóstico con tipo y tamaño,
  `resource` con texto incluido y `structuredContent` como JSON; todo recortado a 64 KiB con un
  marcador de lo omitido. `isError` se convierte en error de tool, que el agent loop registra como
  mensaje `tool` de error.
- **Sincronización y retirada.** `onToolsChanged` reemplaza la generación del servidor; un fallo de
  registro hace rollback y restaura la anterior. La retirada de la fiber desregistra todo.
- **`toolSearchComponent`.** Registra `tool_search`, puntúa las tools `deferred` por nombre y
  descripción (exacto, prefijo, subcadena y tokens), expone hasta `maxResults` y las deja visibles
  para el turno siguiente. Sin BM25 ni dependencias; si el léxico no alcanza, P15.
- **Smoke.** `smoke:mcp` ahora ejecuta el mismo servidor por el cliente directo y por la capa de
  sesión (`toolsProvider` + `mcpToolsComponent` + aprobación `allow`), así que cubre el registro de
  tools de extremo a extremo.

**Decisiones.** M12-8 (exposición diferida con `expose`), M12-9 (aprobación por llamada), M12-10
(las anotaciones no son autoridad), M12-11 (`read-only` solo `readOnlyTools`) y M12-12 (proyección
acotada). No se añade registro `operation`: la aprobación durable ya es la traza.

**Límites.** El transporte HTTP de extremo a extremo queda para M12.4 y la documentación de uso para
M12.5. `tool_search` no entiende sinónimos ni hace BM25; la exposición no se persiste y un fork no
la hereda.

**Validación.** `deno task test` en Deno y Node en **650** (12 pruebas de tools MCP y 7 de
búsqueda); contratos de plataforma sin cambios (21/22/21); `deno task verify`, `deno lint`,
`deno fmt` y `deno task smoke:mcp` limpios.

### M12.4 — HTTP de extremo a extremo

**Qué entra.** El transporte HTTP deja de probarse solo con `fetch` falso: `smoke:mcp-http` levanta
un servidor MCP en loopback y recorre `initialize` (JSON con `Mcp-Session-Id`), `tools/list` (SSE) y
`tools/call` (JSON). El servidor responde `400` a cualquier petición posterior sin la sesión, así
que el smoke demuestra que el cliente la conserva y que el parser SSE integra el mensaje.

**Decisiones.** M12-3 (streamable HTTP), M12-14 (`https:` salvo loopback, sin redirects) y M12-21
(SSE y sesión). Los topes de cuerpo y plazo ya estaban cubiertos por las pruebas del transporte con
`fetch` falso.

**Límites.** No hay OAuth, canal servidor→cliente (`GET` SSE) ni reconexión: P15. La documentación
de uso de MCP queda para M12.5.

**Validación.** `deno task smoke:mcp-http` limpio; suite en **650** sin cambios; contratos 21/22/21;
`deno task verify`, `deno lint` y `deno fmt` limpios.

### Cierre de M12 — decisiones D133–D136

**D133 · MCP entra como capacidad portable: protocolo propio en el núcleo, transporte como puerto y
tools por sesión.** El contrato (JSON-RPC, `McpTarget`/descriptor, `ToolExposure`), el formato del
nombre público y el enforcement viven en el núcleo; `McpStdioPort` es el puerto de proceso y HTTP se
apoya en `fetch`; el cliente es infraestructura de composición que se pasa en código y no se publica
como servicio; `mcpToolsComponent` y `toolSearchComponent` son componentes de la sesión. Sin SDK ni
dependencias nuevas (M12-2, M12-3, M12-4, M12-5, M12-24, M12-25).

**D134 · Q13: la autorización de una tool MCP es por llamada; `readOnlyTools` es una lista explícita
del operador y las anotaciones del servidor no son autoridad.** Cada llamada normal declara
`kind: "mcp.call"` con resumen y argumentos acotados; la política de la sesión puede permitir por
prefijo y las reglas de M4b fijan una llamada exacta. En `read-only` solo se registran las
`readOnlyTools`; el resto no existe para el modelo (M12-9, M12-10, M12-11).

**D135 · Identidad y exposición de tools MCP: `mcp__<serverName>__<rawName>` normalizado,
`serverName` de configuración y exposición diferida con `ToolSet.expose`.** El nombre público es
determinista y cabe en 64 caracteres; el crudo solo viaja en `tools/call`. `exposure: "deferred"` no
lista la tool hasta que `tool_search` la expone; la exposición es estado de la sesión y no se
persiste (M12-6, M12-7, M12-8).

**D136 · El resultado MCP se proyecta a texto acotado y `isError` es error de tool.** Texto
concatenado, binarios como diagnóstico con tipo y tamaño, `structuredContent` como JSON y tope de 64
KiB; el transcript no guarda binarios. La aprobación durable es la traza: no hay registro
`operation` propio (M12-12, M12-17, M12-18).

**Deuda (P15).** Reconexión con backoff, recursos y prompts MCP, instrucciones del servidor, OAuth,
sampling/roots/elicitation, SSE legado/WebSocket, eventos `mcp.*` para la UI y el SDK oficial como
oráculo de conformidad en pruebas (M12-27).

**Validación.** `deno task test` en Deno y Node en **650**; contratos de plataforma Deno **21**,
Node **22** y Bun **21**; `deno task verify`, `deno lint` y `deno fmt` limpios; `smoke:mcp` y
`smoke:mcp-http` limpios.

### M15.1 — Núcleo del lanzador

**Qué entra.** El paquete nuevo `@rorqual/launcher` (host-free) con la selección como dato y el
ciclo de arranque. No hay arneses ni bins todavía: el modo se monta desde las pruebas con puertos
falsos.

- **`contracts.ts`.** `LauncherPorts` (base `sessionFileSystem`/`workspace`/`output`, y `stdin`,
  `serve` y `assets` por modo), `Selection` de dos niveles (`root` con sesiones y modo de ejecución,
  `options` con lo del modo), `Secrets` fuera de la selección, `FlagSpec`, `Composition<P>`,
  `Handle`, `Driver`, `RootOptions`, `ModeRegistry` y `LaunchConfig`.
- **`args.ts`.** Gramática con corte en el primer token desconocido; flags comunes en todos los
  modos; defaults resueltos en `parse` (`sessions`, `execution-mode`); validación por flag
  (`--port`, `--ui-port`, `--execution-mode`, `--token`); `--token`/`--anonymous` excluyentes;
  `--show` sin montar y `--help`, `--version`, `--list-modes`; el registro se valida antes de
  interpretar (clave y nombre, flags repetidos, flags del lanzador redeclarados).
- **`compose.ts`.** Monta `events`, `llm`, `tools`, `approvalRules` (opcional), `sessionStore` y
  `runManager`, después el modo; revierte lo montado si algo falla; `stop()` idempotente; valida
  selección y puertos antes de montar.
- **`launch.ts` y `render.ts`.** `launch` devuelve 0/1/2 sin llamar a `exit`, imprime la ayuda en
  errores de uso, entrega el `Handle` al driver y cierra al terminar o al fallar. `--show` redacta
  secretos y lista los componentes del modo.
- **Modos.** `repl` monta `cliComponent` y expone `ctx.cli.run()` como `start`; `serve` monta
  `httpComponent` y `sseComponent`, genera e imprime un token si no hay `--token` ni `--anonymous`,
  y acepta `--ui` con un segundo `serve` para el mapa de assets (el mapa por host llega en M15.3).
- **Harness.** Único cambio aditivo: `DEFAULT_SESSION_DIRECTORY` exportado (M15-16).
- **Tareas.** `launcher` entra en el workspace, `deno task test`, `deno task check` y
  `check:no-host`; la suite de Node descubre `launcher/tests`.

**Decisiones aplicadas.** M15-1, M15-2, M15-3, M15-4, M15-5, M15-6, M15-8, M15-12, M15-13, M15-14,
M15-16 y M15-18. Refinamientos sobre el plan: `Composition.components` es una función de las
opciones (para que `--show` refleje `--no-sse` y `--ui`), `Composition.validate` permite que las
combinaciones inválidas fallen como error de uso en `parse`, `compose` recibe los `secrets` y
`LaunchConfig.host` nombra el host en los mensajes.

**Límites.** Sin arneses, drivers ni bins (M15.2). `--ui` monta el servidor de assets con el puerto
del host, pero la migración de `web.ts`/`web-assets.ts` es M15.3.

**Validación.** `deno task test` en Deno y Node en **700** (50 pruebas nuevas del lanzador);
`deno task check`, `check:no-host`, `deno lint` y `deno fmt` limpios.

### M15.2 — Arneses, bins y migración de ejemplos

**Qué entra.** Los tres arneses, los bins y la sustitución de los ejemplos duplicados por modos.

- **`hosts/{deno,node,bun}`.** `createXHarness()` devuelve `Harness<LauncherPorts>` con los puertos
  del host (`SessionFileSystem`, `cwd`, salida, `stdin` y `serve`), el registro `defaultModes()` y
  `signalDriver`. Cada paquete expone también `rootOptions()` (LLM de OpenAI-compatible,
  `calculate`, composición de sesión con las instrucciones del host), `VERSION` y un `bin.ts`.
- **`@rorqual/launcher`.** `Harness<P>` y `signalDriver` (arranca el bucle del modo y espera su
  cierre o la señal). `openAiCompatibleLlm()` se exporta desde el harness para que las `RootOptions`
  lleven un `Llm` ya construido; el componente `openAiCompatibleProvider` sigue existiendo.
- **Bins.** Construyen las `RootOptions` y llaman a `launch`; el árbol raíz y el modo los monta el
  lanzador. Deno y Bun corren desde el repo con su runtime; Node con el loader estático
  `tools/node/examples.mjs`. `RORQUAL_HTTP_TOKEN`, `RORQUAL_HTTP_ORIGINS` y `RORQUAL_HTTP_PORT` se
  traducen a flags de `serve` si no se pasaron (M15-19), así que el flujo de `.env` de los ejemplos
  anteriores se conserva.
- **Contrato de modos.** `tools/platform-contract/modes.ts`: cada arnés declara sus modos y el
  contrato comprueba que todos montan con puertos falsos, que `serve: null` no hace bind, que
  `--show` no monta ni filtra secretos, que los puertos ausentes fallan cerrados con el host y que
  una selección v2 se rechaza. Cada host lo registra en `hosts/<host>/tests/modes.test.ts` y añade
  un e2e real: `serve` en loopback con `/health` y `repl` con `stdin` guionizado.
- **Migración.** Se retiran `platforms/<host>/examples/{cli,http,serve}.ts` (nueve archivos); las
  tareas `example:<host>:cli`/`:http` pasan a `:repl`/`:serve` y apuntan al bin. El cliente web
  (`web.ts`/`web-assets.ts`) sigue hasta M15.3, cuando `serve --ui` lo absorba.
- **Tareas y loaders.** `hosts/*` entra en el workspace, en `check` y en `verify` con
  `test:modes:deno|node|bun`; `tools/node/examples.mjs` y `tools/bun/tsconfig.json` resuelven
  `@rorqual/launcher` y los tres arneses.

**Decisiones aplicadas.** M15-9 (no se publica ningún bin antes de P10.6), M15-10 (`hosts/`), M15-11
(se retiran los ejemplos), M15-15 (contrato de modos) y M15-17 (versión por arnés). La traducción
del entorno heredado se registra como **M15-19**.

**Límites.** `serve --ui` monta el servidor de assets del lanzador, pero el mapa por host y la
retirada de `web.ts`/`web-assets.ts` son M15.3. Los bins no se publican: el `bin` de los manifiestos
espera al build npm de P10.6.

**Validación.** `deno task test` en Deno y Node en **702** (52 del lanzador); contrato de modos
**10/10/10** en Deno, Node y Bun; contratos de plataforma **21/22/21**; `deno task verify`,
`deno lint` y `deno fmt` limpios; los tres bins responden `--help`, `--show` y `--version`.

### M15.3 — `serve --ui` por host

**Qué entra.** El cliente web deja de ser un proceso aparte: `serve --ui` monta la API y el cliente
con el mismo bin.

- **Assets por arnés.** `hosts/<host>/src/assets.ts` con el mapa fijo de `web/`: Deno y Bun lo
  importan como texto (`with { type: "text" }`) y Node lo lee con `node:fs/promises` en la primera
  petición, así que `--help` y `serve` sin `--ui` no tocan disco. `createXHarness()` publica
  `ports.assets` y el lanzador lo monta con un segundo `serve` en `--ui-port`.
- **`--ui-port 0`.** Vale para pedir un puerto efímero (pruebas y entornos compartidos); el arnés
  imprime la dirección real en `Rorqual UI on …` y la línea de CORS.
- **Migración.** Se retiran los seis archivos `web.ts`/`web-assets.ts` de las plataformas y
  `platforms/<host>/examples/` queda vacío. Las tareas `example:<host>:web` pasan a
  `example:<host>:ui` y apuntan al bin con `serve --ui`; `check` deja de listar los ejemplos.
- **e2e.** Cada arnés añade una prueba que levanta API y cliente en puertos efímeros, comprueba
  `/health` y sirve `index.html`; el contrato de modos pasa a 11 pruebas por host.

**Decisiones aplicadas.** M15-7 (`--ui` es una opción de `serve`, no un modo) y M15-12 se mantienen.
La pregunta abierta 1 del plan queda resuelta: el mapa vive en el arnés y no en un paquete
compartido que obligaría a un build para Node.

**Límites.** No se sirven cliente y API en el mismo origen, no se abre el navegador y el token sigue
pegándose a mano (P16).

**Validación.** `deno task test` en Deno y Node en **702**; contrato de modos **11/11/11**;
contratos de plataforma **21/22/21**; `deno task verify`, `deno lint` y `deno fmt` limpios; el smoke
real de `example:deno:ui` responde `200` en `/health` y en `/`.

### Cierre de M15 — decisiones D137–D140

**D137 · El arranque es un dato y no un archivo: selección versionada, registro de modos en código y
driver por host.** Un modo deja de ser «el archivo que se ejecuta». `@rorqual/launcher` resuelve una
`Selection` versionada (sin rutas, sin módulos y sin plataforma), monta el árbol raíz, monta la
composición del modo y devuelve un `Handle`; la vida del proceso la decide un `Driver` que aporta el
host. Los modos (`repl`, `serve` y `serve --ui`) se registran en código y el lanzador no los enumera
(M15-1, M15-3, M15-4, M15-6, M15-12, M15-13, M15-14).

**D138 · El árbol raíz vive en el lanzador y las decisiones de despliegue viajan en `RootOptions`.**
El árbol repetido en los ejemplos (`events`, `llm`, `tools`, `sessionStore`, `runManager`) pasa a
`launcher/src/compose.ts`. Lo que no puede ser genérico —proveedor de LLM, tools, composición de
sesión, contención y almacén de reglas— entra como `RootOptions` construidas en código por el arnés,
nunca leídas de la selección ni de un archivo. La composición sigue siendo la fuente de verdad
(M15-2, M15-16).

**D139 · Los arneses son paquetes propios y los bins no componen.** `hosts/{deno,node,bun}` con
`@rorqual/harness-*` aportan puertos, registro, driver y `bin.ts`; el bin solo construye las
`RootOptions` y entrega la línea de comandos a `launch`. La dirección se conserva: los arneses
dependen del lanzador, del harness y de su plataforma; las plataformas no dependen de nadie de
arriba. El contrato de modos (`tools/platform-contract/modes.ts`) hereda la prueba de portabilidad
que daban los ejemplos y corre con `deno test`, `node:test` y `bun:test` (M15-9, M15-10, M15-11,
M15-15, M15-17, M15-19).

**D140 · Los secretos no entran en la selección y el token de `serve` no es una excepción.** `parse`
separa los flags `secret` y `compose` los pasa solo al `mount`; `--show` imprime `<redactado>`. La
credencial se resuelve con `--token`, con `RORQUAL_HTTP_TOKEN` que el bin traduce a flag, o con 32
bytes hex generados e impresos por el arnés; `--anonymous` es la excepción de desarrollo y
`httpComponent` sigue fallando cerrado sin ninguno de los tres caminos (M15-5, M15-8).

**Deuda (P16).** TUI y ACP como modos; driver para un host sin proceso; cliente y API en el mismo
origen; token desde la URL o un almacén seguro del cliente; perfil como fuente de archivo (M13);
estabilizar `--help`/`--show` como contrato si un consumidor lo usa; `bin` en los manifiestos y
publicación de la familia de nueve paquetes (P10.6); unificar el default de sesiones con el home de
D117.

**Validación.** `deno task test` en Deno y Node en **702**; contratos de plataforma Deno **21**,
Node **22** y Bun **21**; contrato de modos **11/11/11**; `deno task verify`, `deno lint` y
`deno fmt` limpios; `example:deno:ui` responde `200` en `/health` y en el cliente.

## Etapa 5 — M13 (perfiles de despliegue)

### M13.1 — El home como dato

**Qué entra.** El home de D117 deja de ser una decisión y pasa a ser código:

- **`resolveHome`, `homeLayout` y `localLayout`** en `@rorqual/harness`. La precedencia es
  `RORQUAL_HOME`, `HOME` y `USERPROFILE`; un valor vacío o en blanco cuenta como ausente y un
  `RORQUAL_HOME` relativo se resuelve contra el `cwd`. Sin ninguna convención la respuesta es
  `undefined`: no hay raíz inventada en el workspace. Las tres funciones son puras sobre el mapa de
  entorno y el `PathStyle`, así que se prueban con mapas literales.
- **`LauncherPorts` gana `home` y `pathStyle`.** El primero es opcional porque `--local` y
  `--sessions` no lo necesitan; el segundo es obligatorio porque el lanzador compone rutas y no
  puede adivinar el separador. `resolveLayout` decide `--sessions` > `--local` > home y falla
  cerrado nombrando `RORQUAL_HOME` cuando falta la raíz por defecto.
- **`--local` (D119).** Mueve sesiones, extensiones y reglas a `<workspace>/.rorqual` y **nunca** el
  perfil: `localLayout` no devuelve `profiles` y el lanzador lo toma siempre del home.
- **`Selection.root.sessions` deja de llevar el default.** Aparece solo con `--sessions`; la ruta
  resuelta no viaja en la selección y `--show` la imprime en una línea `resuelto:` con el home.
  `root.local` es el flag.
- **Ámbito de perfil en el store de extensiones.** `ExtensionStoreFactory.forProfile` y una raíz por
  ámbito en los stores de Deno y Node (Bun reusa el de Node): `profiles/<name>/extensions`, según el
  §4.3 del modelo. Sin raíz de perfiles, `forProfile` falla cerrado.
- **`RootOptionsSource`.** El root puede ser una función del layout resuelto. Es lo que permite que
  el arnés construya el store de extensiones y `<home>/AGENTS.md` sobre la misma raíz que las
  sesiones, después de interpretar `--local` y `--sessions`. `--show` no la invoca.
- **Los tres arneses** resuelven el home desde su entorno y publican `pathStyle`; el de Deno lee el
  entorno con guarda —`Deno.env.toObject()` exige `--allow-env` y sin él `--help` sigue funcionando—
  y su comentario de cabecera documenta los permisos del home.

**Decisiones aplicadas.** M13-3, M13-4, M13-5, M13-6 y M13-20 de
[`fase-13-plan.md`](fase-13-plan.md).

**Refinamientos sobre el plan.** `HomeLayout` gana `instructions` (`<home>/AGENTS.md`), que es el
`globalFile` que `instructionsComponent` ya esperaba; `LauncherPorts` gana `pathStyle`; el root como
función no estaba en el plan y es la costura que hace que `--local` alcance las extensiones; `home`
es un puerto opcional porque el fallo cerrado es de la raíz **por defecto**, no de una raíz
explícita: con `--sessions` o `--local` se arranca sin home.

**Límites.** Nada monta todavía el host de extensiones ni el almacén de reglas: el layout expone
`rules` y el arnés construye el store, pero los consume M13.3. Las guías conservan las órdenes de
permisos anteriores hasta M13.4. El home en Windows se prueba con mapas de entorno y `pathStyle`
`win32`, no con un e2e nativo (P17).

**Validación.** `deno task verify` completo; suite en **728** en Deno y en Node (**26** nuevas: 13
de home, 9 de layout, 1 de gramática y 3 de `launch`); contrato de plataforma **23/24/23** (dos
pruebas nuevas por plataforma); contrato de modos **12/12/12** con un e2e por host que crea la
sesión en el home y, con `--local`, en el workspace; `deno lint` y `deno fmt` limpios.

### M13.2 — El perfil como fuente de selección

**Qué entra.** El despliegue deja de elegirse solo por la línea de comandos:

- **El lector.** `ProfileReader` (`read`, `list`) y `profileReader({ fileSystem, home, pathStyle })`
  en el harness. Se apoya en `homeLayout(home).profiles` y valida el nombre antes de tocar disco,
  así que un nombre con separadores no construye una ruta. El puerto de sesiones gana
  **`listDirectories`** —`listFiles` solo enumera archivos— implementado en Deno y Node (Bun reusa
  Node), ordenado y vacío si el directorio no existe; el contrato de plataforma lo comprueba.
- **La declaración.** Esquema cerrado en `launcher/src/profile.ts`: `v: 1`, `composition`
  obligatoria, `mode`, `platform`, `executionMode`, `capabilities` y `approval`. Una clave
  desconocida, un nombre con mayúsculas o separadores, un `v` distinto de 1 o un `scope` que no sea
  `profile` son `invalid_profile` con el campo. El digest es el **SHA-256 del JSON canónico** —la
  misma canonicalización que D121—: estable ante el orden de claves y sensible al contenido.
- **La fuente.** `--profile <nombre>` y `--list-profiles`. El lanzador extrae `--profile` antes de
  interpretar la línea —la gramática sigue sin conocer perfiles— y entrega a `parse` una
  **semilla**: CLI > perfil > default, en una sola regla. Sin modo en la línea de comandos el modo
  sale del perfil, y `--execution-mode` de la CLI gana al del perfil. Los comandos de presentación
  (`--help`, `--version`, `--list-modes`, `--list-profiles`) no cargan el perfil: `--help` funciona
  con la declaración rota o ausente.
- **La selección.** **v2** con `source` (`argv`, o `profile` con nombre y digest), `composition` y
  `capabilities`. `--show` imprime `origen`, `composición` y `capacidades`; `--list-profiles` lista
  nombre, composición y plataforma, y marca con su error el perfil ilegible en vez de omitirlo.
- **Los errores.** `invalid_profile`, `unknown_composition` y `platform_mismatch` (código 2). Un
  fallo de composición que no es del lanzador —una contención que falta, por ejemplo— ahora se
  informa como código 1 con su mensaje; antes rompía el bin con una traza.

**Refinamientos sobre el plan.** `SessionFileSystem.listDirectories` no estaba previsto: el plan
asumía `listFiles` y ese puerto solo enumera archivos. La `Selection` v2 lleva `composition` y
`capabilities` además de `source`. `compose` solo resuelve la composición `default` hasta M13.3, así
que un perfil que nombre otra —o que traiga capacidades— falla cerrado. `loadProfile` separa la
validación de la declaración de la comprobación de plataforma, que hace `launch` porque es quien
conoce el host.

**Límites.** `approval` se valida y no se aplica (M14); un perfil con `capabilities` es un error
hasta M13.3; `--list-profiles` es presentación (P17); el lector no cachea y cada `--profile` relee
el archivo.

**Validación.** `deno task verify` completo; suite en **756** en Deno y en Node (**28** nuevas: 12
de perfil, 8 de `launch`, 5 del lector y 3 de gramática); contrato de plataforma **24/25/24**;
contrato de modos **14/14/14** con el perfil leído por un lector falso; `deno lint` y `deno fmt`
limpios; el smoke real con `RORQUAL_HOME` temporal lista, muestra y arranca un perfil, y un
`workspace-write` sin backend sale como error limpio en vez de traza.

### M13.3 — Composiciones registradas y composición rica

**Qué entra.** El perfil deja de poder elegir solo `default`:

- **`SessionCompositionEntry`** en el harness: nombre, descripción, `options` (validador del
  perfil), `kinds` (clases de operación que produce) y `build`. `defaultCompositionEntry()` envuelve
  el contexto del entrypoint y `defaultComposition` gana `agent: false` para poder colocar el agente
  al final.
- **`capabilitiesComposition(options)`** devuelve la entrada `capabilities`: `approval`, `fs`
  escribible con `fsTools` y `fsWriteTools`, `web` y `shell` solo si el despliegue declara
  allowlist, extensiones cuando hay store, el contexto de `default` sin agente y `agentComponent` al
  final. El host de extensiones queda después de todo proveedor que un artefacto pueda inyectar y
  antes del agente (D118).
- **Dos niveles de validación.** `options()` rechaza una capacidad que la composición no monta, una
  opción que no declara, un valor que no es objeto y una clase de `approval.policy` que no produce;
  los providers validan los valores al construir, con sus mismas reglas. La tabla de política se
  traduce a `ApprovalPolicy` y lo omitido decide `ask`.
- **El lanzador resuelve por nombre.** `resolveComposition` busca la entrada, aplica el azúcar
  `default` para `sessionComposition` y sintetiza la entrada del entrypoint cuando no hay registro,
  que es el comportamiento de M15. Una composición desconocida lista las registradas. `--show`
  resuelve y valida **sin montar**, y ya imprime las capacidades normalizadas.
- **Los tres arneses registran `default` y `capabilities`.** El store de extensiones se construye
  con el layout y viaja dentro de la entrada. El `RootOptions.extensionStore` que añadió M13.1
  desaparece: el store pertenece a la composición, no al árbol raíz.

**Refinamientos sobre el plan.** `capabilitiesComposition` devuelve la **entrada** completa y no
solo el árbol, para que el despliegue registre nombre, opciones y clases en un objeto. No se añadió
`defaultSessionComposition`: la selección siempre nombra una composición.
`RootOptions.extensionStore` se retiró en favor de la entrada. Las allowlists siguen sin defaults
(M13-23): la composición rica entrega `fs`, `approval` y extensiones, y `shell`/`web` esperan a un
despliegue.

**Límites.** `--show` construye el árbol sin montarlo para validar los valores; un valor que el
provider rechaza sale como fallo de composición (código 1), no como error de uso. `fs` es
escribible: una sesión `full` con `fs.write` en `allow` escribe sin preguntar, y las puertas son el
modo de la sesión y la política. El `approval` de perfil (`scope: profile`) sigue sin aplicarse
hasta M14. El barrido de artefactos huérfanos de extensiones es P17.

**Validación.** `deno task verify` completo; suite en **775** en Deno y en Node (**19** nuevas: 11
de composición, 6 del registro y 2 de `--show`); contrato de modos **16/16/16** con un e2e por host
que monta la composición rica desde un perfil; contrato de plataforma **24/25/24**; `deno lint` y
`deno fmt` limpios. El smoke real con un perfil rico: `--show` imprime `capacidades: approval, fs`,
el `repl` monta y crea la sesión en el home, y las rutas de error devuelven código 2 nombrando la
capacidad (`does not mount "shell"`) o la composición (`known compositions: capabilities, default`).

### Cierre de M13 — decisiones D141–D146

**D141 · El home del harness es un dato del entrypoint; el workspace sigue siendo autoridad.** Las
sesiones, las extensiones, las reglas y los perfiles viven en `<home>` —`RORQUAL_HOME` o
`~/.rorqual`— y `.rorqual/` en el workspace es la excepción declarada de D119, que mueve sesiones,
extensiones y reglas y **nunca** el perfil. `resolveHome` es una función pura sobre el mapa de
entorno que la plataforma ya entrega, `homeLayout` compone las raíces y `LauncherPorts.home` las
lleva al lanzador, que resuelve `--sessions` > `--local` > home y falla cerrado nombrando
`RORQUAL_HOME` cuando falta la raíz por defecto. Sin home, un bin puede arrancar con `--local` o con
`--sessions` (M13-3, M13-4, M13-5, M13-20).

**D142 · El perfil es un archivo de selección en el home, con esquema cerrado y digest canónico
(Q15).** La declaración elige una composición registrada y un modo por defecto, fija el modo de
ejecución y las opciones que la composición declara, y nunca contiene rutas, módulos, allowlists ni
secretos. Una clave desconocida, un `v` distinto de 1 o un nombre con separadores son
`invalid_profile` que nombra el campo; el digest es el SHA-256 del JSON canónico, la misma
canonicalización que D121, así que la procedencia de una selección es comparable sin guardar el
contenido (M13-1, M13-8, M13-9, M13-10, M13-18).

**D143 · La selección es v2 y lleva su procedencia; la gramática no conoce perfiles.** `Selection`
registra `source` (`argv` o `profile` con nombre y digest), la composición elegida y las capacidades
declaradas. El lanzador extrae `--profile` antes de interpretar la línea y entrega a `parse` una
**semilla**: CLI > perfil > default, en una sola regla, y un comando de presentación no carga el
perfil. `ProfileReader` es un puerto sobre `SessionFileSystem` —que gana `listDirectories`— y el
lanzador no toca disco (M13-7, M13-8, M13-14, M13-16; M13-13 resuelve §15.2: el perfil declara
`platform` y el binario la verifica).

**D144 · Las composiciones de sesión se registran en código; el perfil elige y fija, no define.**
`SessionCompositionEntry` declara nombre, descripción, `options` (validador de las opciones del
perfil), `kinds` (clases de operación que produce) y `build`. El lanzador resuelve por nombre con el
azúcar `default` para `sessionComposition` y sintetiza la entrada del entrypoint cuando no hay
registro, que es el comportamiento de M15. Una composición o una capacidad que el registro no
declara es un error que la nombra (M13-2, M13-11, M13-12, M13-19, M13-21).

**D145 · La composición rica monta aprobación, `fs` escribible y extensiones; `shell` y `web` solo
con allowlist del entrypoint.** `capabilities` monta `approval` con política `ask`, `fs` con
`fsTools` y `fsWriteTools`, y el host de extensiones cuando hay store; `shell` y `web` solo si el
despliegue declara su allowlist, porque D117 las asigna al entrypoint. El modo de la sesión y la
aprobación por llamada siguen siendo las puertas de la escritura. `default` sigue siendo la
composición del bin: el valor de M13 aparece cuando alguien escribe un perfil (M13-21 a M13-26).

**D146 · La política de aprobación del perfil es una tabla por clase, y la política decide
primero.** `approval.policy` se expresa como `{ "clase": "allow" | "ask" | "deny" }` validada contra
los `kinds` de la composición; una clase omitida decide `ask`. La tabla se traduce a
`ApprovalPolicy`, la política decide antes que las reglas persistentes —un `deny` del perfil no lo
revierte una regla— y un `allow` es una palanca real, visible en `--show` y en el digest (M13-24,
M13-11).

**Deuda (P17).** Allowlists de `shell` y `web` declaradas por entorno o por flag del bin;
`extensionCleanupComponent` en la raíz para barrer artefactos huérfanos; servidores MCP en la
composición rica cuando haya una fuente declarada; recarga explícita de perfiles y
`declarations/<hash>.json` (M14); aprobación de perfil aplicada e instalación `scope: profile`
(M14); `--list-profiles` y la sección `resuelto` de `--show` como contrato si un consumidor los usa;
home en Windows con un e2e nativo; un escritor de perfiles (`profile new`) si la edición a mano no
alcanza; y la poda de perfiles huérfanos cuando M14 exista.

**Validación.** `deno task test` en Deno y Node en **775**; contratos de plataforma Deno **24**,
Node **25** y Bun **24**; contrato de modos **16/16/16** con un e2e por host que monta la
composición rica desde un perfil; `deno task verify`, `deno lint` y `deno fmt` limpios; el smoke
real con un home temporal lista, muestra, arranca y falla cerrado con código 2 cuando la capacidad o
la composición no existen.

### Modo `ask` — D147

**D147 · El asistente de terminal es un modo one-shot, no un agente con tools.** `rorqual ask` no
declara flags ni recibe la pregunta en `argv`: abre el prompt del puerto `terminal`, lee una línea y
hace una única llamada a `ctx.llm.complete` con `tools: []`. No monta agente, prompt durable ni
sesión; el árbol raíz sigue montando el store, que asegura el directorio de sesiones pero no crea
ninguna. La garantía de «sin `calculate`» es la lista de tools vacía, no un filtro del registro.
`Composition.start` recibe los puertos para que el modo use `terminal` y `output` sin inventar un
servicio.

**Contrato.** `TerminalPort` vive en `@rorqual/harness`, en su propio módulo (`src/terminal.ts`), y
lo implementan `denoTerminal`, `nodeTerminal` y `bunTerminal`. Expone `interactive`, `columns`,
`ask(prompt, signal)` y `facts(names)`; el host decide qué nombres conoce (`os`, `arch`, `shell`,
`term`, `locale`) y sanea los valores. No hay volcado de entorno y el prompt no viaja en la
selección.

**Deuda (P18).** El listado de archivos con `fs` en `ask` —solo nombres, sin `read_file` ni
`write_file`— y la salida ANSI generada por el modelo, que necesita saneado de SGR/OSC y fallback a
texto plano. La sesión no se persiste por decisión de D147; el directorio de sesiones se acepta como
efecto del store.

**Validación.** `deno task verify` completo; suite en **780** en Deno y en Node; contrato de
plataforma **25/26/25**; contrato de modos **17/17/17**; `deno lint` y `deno fmt` limpios.

## Etapa 5 — M14 (artefactos de extensión por perfil)

### M14.1 — El índice declara ámbito e intent

**Qué entra.** El registro durable de una instalación deja de ser anónimo respecto de dónde vive y
qué necesita:

- **`ExtensionScope` y `ExtensionIntent`** en `@rorqual/harness`: `scope` es `"session"` o
  `"profile"`; `intent` declara qué consume (`inject`) y qué produce (`provide`). `ApprovalArtifact`
  reutiliza `ExtensionScope` en vez de repetir la unión, así que la aprobación y el índice hablan
  del mismo ámbito.
- **El registro `install`** gana `scope` e `intent`; `ExtensionInfo` gana `scope`, y
  `list_components`, los eventos `extension.*` y los transportes lo ven sin cambiar de forma.
- **El host de sesión** escribe `scope: "session"` y el `intent` validado, y la aprobación usa el
  mismo `SESSION_SCOPE`. La instalación por perfil no pasa por `create_component`: la declarará el
  perfil y la montará su host.
- **Compatibilidad.** Un índice anterior a M14.1 —con `inject`/`provide` en la raíz y sin `scope`—
  se lee como sesión y su declaración se interpreta como `intent`; un `scope` desconocido descarta
  la línea como malformada. El índice es append-only: leer un registro viejo no lo reescribe, solo
  se normaliza en memoria.

**D148 · El registro declara ámbito e intent; la identidad sigue llamándose `version`.** Ratificada
por quien decide: `version` es el nombre vigente de la identidad y no se renombra a `hash` en esta
fase. Implementado y probado en M14.1: `scope` e `intent` en el registro, la lectura compatible y el
ámbito en la vista. El modelo (§5 y §16) llama `hash` al campo y el código llama `version` al mismo
hash desde D113 —es el valor de `id@hash` de la aprobación—; el puerto de plataforma y
`ExtensionArtifact` también usan `version`, y el `version` semántico del autor llega con el
descriptor (paso 5 del apéndice B). Renombrarlo tocaría tres stores y su contrato sin cambiar
comportamiento. La forma nueva se escribe solo como línea nueva (append-only).

**Refinamientos sobre el plan.** El plan solo pedía añadir `scope` e `intent`; la entrega además
normaliza los registros anteriores al leerlos y comparte `ExtensionScope` con el artefacto de
aprobación. El factory ya tenía `forProfile` desde M13.1 y sigue sin uso: nada instala todavía en el
ámbito de perfil.

**Límites.** No hay host de perfil, ni montaje por sesión de artefactos de perfil (S1), ni
generación, descriptor o recarga. La validación del `intent` contra el árbol (S2/I7) llega en M14.2.
El `intent` de hoy solo declara `inject`/`provide`; los hooks esperan al catálogo de costuras (§13.1
del modelo) y a las preguntas §15.8 y §15.9, que siguen abiertas.

**Validación.** `deno task verify` completo: suite en **783** en Deno y en Node (**3** nuevas: la
forma del índice, un índice anterior a M14.1 y un ámbito desconocido), contratos de plataforma
**25/26/25** y de modos **17/17/17** sin cambios; `deno task check`, `deno task check:no-host`,
`deno lint`, `deno fmt` y el smoke de autoextensión limpios. El store sigue moviendo texto y el host
no toca rutas.

### M14.2 — El intent se valida contra el árbol

**Qué entra.** D118 se implementa: I7 se aplica en la instalación y en la restauración, y `PENDING`
deja de ser un estado aceptable.

- **Instalación.** Antes de escribir, el host comprueba cada key de `inject` contra el árbol con
  `ctx.get` (lectura estricta: un proveedor inactivo no cuenta). Si falta alguna, la instalación se
  rechaza con `state: "failed"`, `unresolved` con las keys y un error que las nombra; no se escribe
  el módulo ni el índice. La idempotencia ya no acepta `pending`: solo una versión `active` de la
  misma fuente se devuelve tal cual.
- **Restauración.** En el orden del índice, cada registro cuyo `intent` no resuelve se abre en
  `failed` con el servicio faltante y no se monta; el resto del árbol se monta igual. Un registro
  que sí resuelve activa.
- **Defensa.** Si tras reconciliar la fiber queda `pending` —por ejemplo, porque el componente
  reemplaza a la versión que proveía la key, o porque el `inject` declarado no coincide con el que
  el módulo carga—, se revierte a la composición anterior y se reporta con `fiber.unresolved`. La
  validación normal ocurre antes de escribir; esto solo cubre el resto.

**Decisión aplicada.** D118 (Etapa 2). La mitad «factory por ámbito» del paso ya existía: M13.1
añadió `forProfile` y el contrato de plataforma lo ejercita; lo que faltaba era la validación del
`intent`. El host de perfil sigue siendo M14.3.

**Refinamiento sobre D118.** D118 decía «reconcilia, revierte la entrada y reporta»; la entrega
valida **antes de escribir** y solo monta si el `intent` resuelve. El resultado observable es el
mismo —`failed` con las keys— y se evita el artefacto huérfano que el propio camino de fallo tenía
que recoger (P11.1). El chequeo posterior queda como defensa, no como ruta normal.

**Contrato.** `failedInstall` gana el parámetro `unresolved` (diagnóstico explícito) y omite `url` y
`path` cuando no hubo artefacto. `ExtensionInfo.unresolved` sigue siendo el reporte del fallo.

**Límites.** No hay host de perfil (S3) y el montaje por sesión de artefactos de perfil llega en
M14.3; la generación, el descriptor y la recarga siguen en el apéndice B. La aprobación de perfil
(Q9) y los hooks del `intent` (Q8) siguen abiertos.

**Validación.** `deno task verify` completo: **785** en Deno y en Node (+2: la instalación
rechazada, un proveedor entre extensiones y los dos casos de restauración; dos de ellas reemplazan a
las de activación diferida), contratos de plataforma **25/26/25** y de modos **17/17/17**;
`deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.3 — El perfil se monta por sesión

**Qué entra.** Las declaraciones del perfil dejan de ser un dato inerte cuando la sesión nace:

- **El nombre del perfil viaja en la selección y en la sesión.** El lanzador reenvía
  `selection.source.name` —solo cuando la fuente es un perfil— a
  `sessionStoreComponent({ profile })`; el store lo lleva en el `SessionConfig` de cada sesión y el
  host de extensiones lo lee. El store no lee el perfil ni conoce el home:
  `ExtensionStoreFactory.forProfile` resuelve el índice.
- **Instanciación por sesión (S1).** El host lee el índice del perfil además del de la sesión,
  prepara cada artefacto con el store de su ámbito —el del perfil, no el de la sesión— y lo monta en
  el árbol de la sesión. La declaración es una y las instancias son una por conversación (I11).
- **Precedencia S5.** Las declaraciones de sesión ganan a las del perfil con el mismo id: se
  combinan perfil debajo y sesión encima, el perfil se monta primero —así una extensión de sesión
  puede inyectar lo que el perfil provee— y un id repetido se monta una sola vez, con el ámbito de
  sesión.
- **La sesión no edita el perfil.** `remove_component` solo retira declaraciones de sesión: un id
  que solo declara el perfil devuelve `false` y sigue montado. El índice del perfil no se toca.
- **El índice tiene un solo ámbito.** `readIndex` recibe el ámbito del índice; un registro sin
  `scope` lo hereda (compatibilidad) y uno que declare otro ámbito se descarta como malformado. Así
  un índice de perfil no puede inyectar una declaración de sesión ni al revés.

**Decisiones aplicadas.** S1, S5 e I11 del modelo; no hay decisión nueva. La «semilla» de la tabla
§16 del modelo se materializa en `SessionConfig.profile`.

**Refinamientos sobre el plan.** El modelo no dice cómo llega el nombre del perfil al host; se
eligió el `SessionConfig` porque el store ya es el dueño de la identidad de la sesión y el host ya
lo recibe. El perfil se resuelve por `forProfile` en cada montaje, no se cachea: cambiar el índice
del perfil se ve en la siguiente sesión que se abra.

**Límites.** No hay instalador de artefactos de perfil: M14.3 monta lo que el índice ya declara y
las pruebas lo siembran (el camino de instalación y la aprobación de perfil siguen con Q9). No hay
host de perfil para artefactos de instancia única (S3). La sesión no registra la generación con la
que cargó (I6, paso 4): reabrirla **sin** `--profile` no monta las extensiones del perfil, y
reabrirla con otro perfil monta el otro. Retirar una declaración de sesión que sombrea a una de
perfil deja a la de perfil sin montar hasta la siguiente apertura. El perfil necesita una
composición que monte el host (`capabilities`); `default` no lo monta.

**Validación.** `deno task verify` completo: **791** en Deno y en Node (**5** de host —montaje,
ausencia de perfil, S5, retirada y ámbito del índice— y **1** del lanzador que comprueba que el
perfil de la selección llega al `SessionConfig`), contratos de plataforma **25/26/25** y de modos
**17/17/17**; `deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.4 — La sesión registra la generación del perfil

**Qué entra.** La sesión deja de saber solo que cargó un perfil: registra **qué conjunto** cargó.

- **La identidad.** `extensionGeneration(declaration, entries)` calcula el SHA-256 del JSON canónico
  de `{ v: 1, declaration, entries }`. `declaration` es el digest canónico del perfil (D142) y
  `entries` es la lista efectiva de `install` del índice de perfil, en orden, con
  `id`/`version`/`scope`/`intent`. La canonicalización es la de D121: el orden de las claves no
  cambia el hash y el de las entradas sí; sin descriptores todavía (paso 5), la declaración entra
  por su digest.
- **El host la calcula al montar**, después de leer el índice del perfil y antes de montar, y la
  publica como servicio `extensionGeneration` en el árbol de la sesión. Solo existe con perfil y
  digest; se declara siempre en `provide` porque el runtime solo deja publicar keys declaradas.
- **El store la escribe en la cabecera v4.** `create` monta la composición antes de escribir la
  cabecera, así que lee la generación del servicio y la incluye como `generation`. Al abrir no la
  sobrescribe: la grabada es la que la sesión cargó (I6). `SessionInfo`, `list()` y `view()` la
  exponen. La bifurcación también monta antes de escribir y la registra.
- **Formato v4.** `SESSION_FORMAT_VERSION = 4`; la cabecera gana `generation?`; el migrador 3→4 solo
  sube la versión (los archivos anteriores no tienen el campo) y un archivo conserva su versión para
  las líneas que se le añaden. Los cuatro fixtures del replay se subieron a v4.

**D149 · La generación se registra en la cabecera v4 y la calcula el host.** Ratificada por quien
decide: la cabecera v4 es la forma vigente. La cabecera ya es donde viven los hechos inmutables de
la sesión (workspace, modo) y `create` monta antes de escribirla, así que el host puede publicar la
generación y el store leerla sin reescribir ni añadir un registro. La alternativa —una entrada
durable por apertura— no toca la cabecera, pero exige una API del store para que una capacidad anexe
registros tipados y un tipo nuevo; también obliga a v4 y queda descartada.

**Refinamientos sobre el plan.** El modelo no decía cómo llegaba la generación al store; se eligió
el servicio `extensionGeneration` porque el host ya monta dentro de la sesión y el store ya lee
servicios del árbol (`agent`). El digest del perfil viaja en el `SessionConfig` junto al nombre.
`extensionGeneration` se exporta desde el harness para que la validación y un futuro archivador usen
la misma fórmula.

**Límites.** Falta la copia `declarations/<hash>.json` y la **reproducción** de la generación
grabada (I6 más allá del registro): reabrir sin `--profile` no monta los artefactos, aunque la
generación quede escrita, y reabrir con otro perfil monta el otro. Una sesión anterior a v4 abierta
con un perfil monta los artefactos pero **no** registra la generación: abrir no reescribe la
cabecera, así que el dato no se finge en memoria. El instalador de artefactos de perfil sigue
pendiente (Q9). La fórmula cambiará cuando existan descriptores; las generaciones ya grabadas se
conservan como historia.

**Validación.** `deno task verify` completo: **796** en Deno y en Node (**5** nuevas: la generación
canónica, la cabecera con generación, la ausencia sin perfil, el cambio con el índice del perfil y
la conservación al reabrir), contratos de plataforma **25/26/25** y de modos **17/17/17**;
`deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.5 — La declaración del perfil se archiva por generación

**Qué entra.** La generación deja de ser solo un número en la cabecera: la declaración que la
produjo queda guardada a su lado.

- **El factory gana `archiveDeclaration(name, hash)`.** La plataforma lee
  `profiles/<name>/profile.json` y deja una copia content-addressed en
  `profiles/<name>/declarations/<hash>.json` (modelo §4.3 y §10). El harness no conoce rutas ni
  texto: solo pide el archivo. Una copia existente no se pisa, un perfil sin declaración falla
  cerrado y un hash que no tiene forma de generación también.
- **El host la llama al calcular la generación**, antes de montar. Un fallo de la copia se reporta
  con el índice del perfil y no impide la sesión: el registro de la generación sigue siendo válido.
- **Deno, Node y Bun** la implementan (Bun reutiliza la de Node) con escritura atómica; el contrato
  de plataforma cubre la copia, la idempotencia, el perfil sin declaración y el hash inválido.

**Decisión aplicada.** §10 del modelo. El contenido es la **declaración** (`profile.json`), no las
entradas del índice: la copia responde «qué declaró el perfil», que es lo que la auditoría pide leer
sin depender del archivo vigente.

**Límites.** La copia por sí sola no reproduce el conjunto: la generación también depende de las
entradas del índice, y el mapeo generación→conjunto sigue pendiente. Se archiva en cada montaje con
perfil; al ser content-addressed, repetir no duplica.

**Validación.** `deno task verify` completo: **797** en Deno y en Node (**1** nueva: la copia con la
generación), contratos de plataforma **26/27/26** (**1** nueva por host: copia, idempotencia, perfil
sin declaración y hash inválido) y modos **17/17/17**; `deno lint`, `deno fmt` y el smoke de
autoextensión limpios.

### M14.6 — Aprobación de perfil e instalación fuera de sesión

**D150 · La aprobación de perfil cubre la instalación y la ejecución; cada operación se autoriza por
su costura (Q9).** Una instalación de perfil se decide **fuera** de una sesión, con una decisión
humana (el canal es el modo `profile` del lanzador, M14.7), y se registra atada a `id@version` y al
ámbito del perfil. Esa aprobación **no** concede las operaciones del artefacto: cada llamada de
`fs.write`, `shell` o `web.mutate` pasa por su costura con la política de la sesión y las reglas. La
tabla `approval.policy` del perfil (D146) es la palanca explícita por clase; el `intent` es
declaración de montaje y auditoría, no permiso. Se descarta que la aprobación cubra las operaciones
del `intent`: el intent declara servicios, no operaciones, y concedería de golpe más de lo necesario
(P5 y §12.4 del modelo). La comparación respalda la elección: DSH aprueba la operación de gestión
por llamada y el código instalado corre in-process sin sandbox; OpenCode y Codex resuelven la
confianza en permisos/aprobaciones por operación; pi, el único sin permisos, confía al cargar y
delega en el sistema operativo.

**Qué entra.**

- **La aprobación durable.** `ProfileArtifactApproval` (`id`, `version`, `scope`, `at`) y
  `ExtensionStoreFactory.recordProfileApproval` escriben
  `profiles/<name>/extensions/approvals.jsonl`. La aprobación queda atada al `id@version` que se
  instaló; un hash inválido o un nombre de perfil inválido fallan cerrado.
- **El instalador del harness.** `installProfileArtifact({ store, profile, input, now? })` valida la
  entrada con el mismo `readCreateInput` de `create_component`, escribe el módulo en el store del
  perfil, anota el `install` con `scope: "profile"` y el `intent`, y registra la aprobación. No
  monta nada ni valida el `intent` contra un árbol: la declaración no monta (I11) y S2 se aplica al
  abrir la sesión (D118).
- **Plataformas y pruebas.** Deno y Node implementan `recordProfileApproval` (Bun reutiliza Node)
  con append atómico al JSONL; el contrato de plataforma cubre la escritura y los rechazos. El host
  de sesión ya lee el índice que el instalador escribe: un artefacto instalado en el perfil se monta
  en la sesión siguiente.

**Límites.** El **canal de usuario** llega en M14.7 (el modo `profile` del lanzador); esta entrega
deja el núcleo y el registro durable. No hay `--yes` ni aprobación no interactiva: la decisión se
toma con la persona delante. Reinstalar el mismo contenido añade otra línea de índice y otra
aprobación (el módulo es idempotente por hash); el descriptor de P6 y el rango de `harness` llegan
con el paso 5.

**Validación.** `deno task verify` completo: **800** en Deno y en Node (**3** nuevas: la instalación
con módulo/índice/aprobación, el rechazo de una fuente no portable y el montaje del artefacto
instalado), contratos de plataforma **27/28/27** (**1** nueva por host: aprobaciones durables) y
modos **17/17/17**; `deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.7 — El canal de instalación: modo `profile`

**Qué entra.** La instalación de perfil deja de necesitar código: es una operación del lanzador.

- **El modo.** `rorqual --profile <nombre> profile --install <manifiesto>` no monta componentes ni
  crea sesión. Exige los puertos `extensionStore` y `terminal`; lee el manifiesto con la misma forma
  que `create_component` (`id`, `purpose`, `inject`, `provide`, `source`), lo valida con
  `readCreateInput` y calcula el `id@hash` con `contentVersion`. Solo con una respuesta `y`/`yes` en
  el terminal llama a `installProfileArtifact`; una negativa no escribe módulo, índice ni
  aprobación.
- **La selección.** El perfil destino es la procedencia de `--profile`; `Composition.start` recibe
  ahora la `Selection` para que el modo pueda leerla. Sin `--profile`, el modo falla con error de
  uso.
- **Los puertos.** `LauncherPorts` gana `extensionStore?`; los tres arneses lo construyen sobre el
  home (el perfil nunca se mueve con `--local`, D119) y lo entregan al lanzador. El árbol raíz sigue
  montando el store de sesiones como efecto del home, igual que `ask`; ninguna sesión nace.
- **El manifiesto.** JSON con la fuente inline. No hay `--remove` ni `--yes`: quitar un artefacto y
  la aprobación no interactiva quedan para una entrega posterior.

**Decisiones aplicadas.** D150 y la forma confirmada: un **modo** del lanzador —no un subcomando,
que la gramática de M15 rechaza—, con `--profile` como destino y `--install` como manifiesto; la
aprobación se pregunta antes de escribir y sin atajo no interactivo.

**Límites.** Falta `--remove` (registro `remove` y su decisión), el descriptor de P6, la
reproducción de la generación grabada y un manifiesto con `sourcePath` si la fuente inline no
alcanza. La aprobación se registra con la marca temporal del install, no con la del prompt; el
intervalo es de milisegundos y no se persiste la transcripción del terminal.

**Validación.** `deno task verify` completo: **803** en Deno y en Node (**3** nuevas: el modo
instala con aprobación, la negativa no escribe y sin `--profile` falla con código de uso), contratos
de plataforma **27/28/27** y modos **17/17/17** —el registro declara y monta `profile` en los tres
hosts—; `deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.8 — Descriptor de publicación y rango de harness (paso 5)

**Qué entra.** El dato inerte de §7.2, con la validación que el modelo pide al registrar.

- **El tipo y la versión.** `ProfileArtifactDescriptor` declara `id`, `version` (legible del autor),
  `harness` (rango), `bundleHash`, `sourceHash?`, `builtWith?` y `provenance`. `version` **no** es
  la identidad del artefacto: esa sigue siendo `bundleHash`, el mismo hash de contenido que el
  índice guarda como `version` (D148). `HARNESS_VERSION` vive en el núcleo (`0.1.0`, alineada con
  `rorqual/deno.json` por un test) y es contra ella que se valida el rango.
- **El rango.** Un subconjunto de semver: exacto, `>=`, `>`, `<=`, `<`, `=`, `^`, `~` y `*`,
  separados por espacios. Sin `||` ni pre-releases. Una sintaxis desconocida falla cerrado; un rango
  que no incluye la versión del núcleo se rechaza con el rango y la versión en el mensaje.
- **La validación.** `assertProfileDescriptor` comprueba, antes de escribir: `id` y `bundleHash`
  coinciden con la entrada, `version` es una etiqueta del autor, el rango es válido e incluye
  `HARNESS_VERSION`, `sourceHash` tiene forma de hash si está y `provenance` es `authored` o `built`
  con entradas no vacías. Un descriptor inválido no deja módulo, índice ni aprobación.
- **El archivo.** `writeProfileDescriptor` escribe `profiles/<name>/extensions/meta/<id>.json` de
  forma atómica; el instalador lo escribe entre el módulo y el índice. El loader nunca lo importa
  (I13). El manifiesto del modo `profile` puede traerlo en la clave `descriptor`.

**Límites.** El descriptor no calcula `sourceHash` ni `builtWith`: los aporta quien publica; el kit
de conformidad (paso 7) puede generarlos. No hay lectura/verificación de descriptores instalados ni
un comando que los muestre; el `--show`/auditoría de perfiles llega con el kit. El rango no soporta
`||` ni versiones con pre-release: se documenta como subconjunto, no como semver completo.

**Validación.** `deno task verify` completo: **807** en Deno y en Node (**4** nuevas: descriptor
escrito, `bundleHash` que no coincide, rango incompatible y la versión del núcleo contra el
paquete), contratos de plataforma **28/29/28** (**1** nueva por host: descriptor atómico con
rechazos) y modos **17/17/17**; `deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.9 — Retirar un artefacto del perfil

**Qué entra.** El otro verbo del canal de instalación.

- **El núcleo.** `removeProfileArtifact({ store, profile, id, now? })` valida el identificador y
  anexa `{ type: "remove", id, createdAt }` al índice del perfil. **No borra el módulo**: la
  declaración manda y una sesión que reabra después no monta el artefacto, pero la recolección del
  archivo espera a que ninguna generación viva lo referencie (§5.2). Borrarlo en el acto rompería la
  reproducción de esas sesiones.
- **Sin aprobación de instalación.** Retirar reduce privilegios y no concede ninguno, así que no
  lleva la aprobación de P1/P2; la confirmación por terminal es la decisión del canal y el registro
  `remove` del índice es la auditoría. La aprobación de instalación anterior no se borra: el
  historial del ámbito es append-only.
- **El modo.** `--profile dev profile --remove line_count` pide confirmación y solo con `y`/`yes`
  retira. `--install` y `--remove` son mutuamente excluyentes; sin ninguno de los dos, error de uso.

**Límites.** No hay retirada de un perfil entero ni restauración de una versión retirada: reinstalar
el mismo contenido vuelve a declararlo con un `install` nuevo. La recolección de módulos que ninguna
generación viva referencia sigue pendiente; la retirada no borra la copia de la declaración
archivada por generación.

**Validación.** `deno task verify` completo: **811** en Deno y en Node (**4** nuevas: la retirada
anexa y conserva el módulo, el id inválido no escribe, el modo retira con confirmación y exige
exactamente una operación), contratos de plataforma **28/29/28** y modos **17/17/17**; `deno lint`,
`deno fmt` y el smoke de autoextensión limpios.

### M14.10 — Formato del artefacto: `source` o `bundle` (paso 6)

**Qué entra.** El formato que §7.1 declara en el descriptor y que la tabla de §7.2 no listaba.

- **El campo.** `ProfileArtifactDescriptor.format: "source" | "bundle"`. `source` es el artefacto
  escrito a mano; `bundle`, el construido con dependencias inlineadas. En ambos casos el registro
  sigue aceptando **un archivo** (A1–A3); el formato es metadata de auditoría, no cambia el loader.
- **La coherencia.** La validación exige que `source` lleve procedencia `authored` y que `bundle`
  lleve `builtWith` y procedencia `built` con sus entradas; un bundle sin esa prueba se rechaza
  antes de escribir (A4). El instalador guarda el descriptor en `meta/<id>.json` como antes.
- **Plataformas y pruebas.** El store exige `format` al escribir el descriptor; las pruebas cubren
  bundle válido, bundle sin `builtWith`, bundle con procedencia `authored` y source con procedencia
  `built`.

**Límites.** No hay un comando que **construya** el bundle ni que calcule `sourceHash`: el autor
aporta `builtWith`, `sourceHash` e inputs. La recolección de módulos y la reproducción de la
generación grabada siguen pendientes.

**Validación.** `deno task verify` completo: **813** en Deno y en Node (**2** nuevas: bundle válido
y las incoherencias de formato/procedencia), contratos de plataforma **28/29/28** y modos
**17/17/17**; `deno lint`, `deno fmt` y el smoke de autoextensión limpios.

### M14.11 — El mapeo generación→conjunto (base de la reproducción)

**Qué entra.** El archivo que faltaba para auditar una generación sin depender del índice vigente.

- **El archivo.** `archiveGenerationEntries(name, hash, { declaration, entries })` escribe
  `profiles/<name>/declarations/<hash>.entries.json` (content-addressed, no se pisa) con el digest
  de la declaración y las entradas del perfil en orden, las mismas con las que se calculó la
  generación. El host lo archiva al montar, junto a la copia de la declaración (M14.5). Es un
  **archivo hermano**: ni la cabecera v4 ni `declarations/<hash>.json` cambian.
- **La verificación.** `readGenerationEntries` lo lee y
  `verifyGeneration(store, profile, generation)` recalcula `extensionGeneration` con la declaración
  y las entradas archivadas; solo responde `ok` si el conjunto produce exactamente el hash. Un
  archivo ausente o un conjunto alterado fallan cerrado.
- **El alcance.** El mapeo cubre las entradas del **perfil** (la sesión no tenía entradas propias al
  crear la generación). Conectarlo a la apertura —montar el conjunto archivado en vez del índice
  vigente— exige el handshake host/store que hoy no existe; esta entrega deja la primitiva de
  auditoría, no la reproducción completa de I6.

**Límites.** La reproducción al abrir sigue pendiente; también la recolección de módulos que ninguna
generación viva referencia. Un archivo de entradas ausente se reporta como tal, no se reconstruye
desde el índice.

**Validación.** `deno task verify` completo: **814** en Deno y en Node (**1** nueva: la verificación
falla si el conjunto archivado cambió o falta), contratos de plataforma **29/30/29** (**1** nueva
por host: archivo y lectura del conjunto) y modos **17/17/17**; `deno lint`, `deno fmt` y el smoke
de autoextensión limpios.

### M14.12 — Reproducción al abrir: la sesión graba su perfil (formato v5)

**Qué entra.** El handshake que faltaba entre el store de sesión y el host de extensiones: la sesión
v5 graba el perfil con el que cargó y, al reabrir, monta el conjunto archivado de su generación en
vez del índice vigente.

- **El formato.** `SESSION_FORMAT_VERSION` pasa a **5**. La cabecera añade `profile` y
  `profileDigest` (el digest que produjo la generación) y conserva `generation`. Un archivo v5 sin
  `profile` significa **sin perfil**: el `--profile` del lanzamiento ya no se aplica al abrir,
  porque el perfil es una propiedad grabada de la sesión (I6). Las v4 y anteriores se leen con el
  migrador en memoria y mantienen el comportamiento de M14.3 —perfil del lanzamiento— porque nunca
  grabaron el suyo.
- **El store.** `SessionEntry` lleva `profile`/`profileDigest`; `create` los graba, `fork` los
  hereda junto con la generación, y `restore` los lee de la cabecera. `SessionConfig` gana
  `generation` y `SessionInfo` gana `profile`; la vista los expone. Al abrir, `#build` recibe
  `computeGeneration: false`: una sesión que no va a escribir la generación no la calcula ni la
  archiva, para no mostrar una generación que el archivo no registra.
- **El host.** Con `generation` en la configuración, `extensionHostComponent` lee
  `readGenerationEntries(profile, generation)`, recalcula el hash con la declaración archivada y, si
  coincide, monta esas entradas y solo esas. No consulta el índice vigente. Una sesión con perfil y
  sin generación (v4, o una v5 que no pudo archivar) sigue montando el índice vigente, que es el
  comportamiento anterior.
- **La metadata.** El snapshot guarda también el `purpose` para que la lista de artefactos
  reconstruida no pierda su etiqueta. `extensionGeneration` normaliza las entradas a
  `id`/`version`/`scope`/`intent` antes de hashear, así que esa metadata no cambia la identidad.
- **Pruebas.** Reabrir con el perfil cambiado reproduce el conjunto viejo; reabrir sin `--profile`
  también; un snapshot ausente y uno alterado abren la sesión degradada, sin artefactos de perfil y
  con `extension.failed` de `<profile>`; un archivo v4 se lee y no se reescribe.

**Límites.** Las sesiones v4 no se reproducen: su cabecera no grabó el perfil. La recolección de
módulos que ninguna generación viva referencia sigue pendiente (P17), igual que el barrido de
perfiles huérfanos.

**Validación.** `deno task verify` completo: **825** en Deno y en Node, contratos de plataforma
**29/30/29** y modos **17/17/17**; `deno lint` y `deno fmt` limpios.

### M14.13 — Recarga explícita contra la generación vigente

**Qué entra.** El verbo que faltaba en el registro de generación: desmontar y volver a montar el
árbol de una sesión contra el perfil vigente, sin tocar el transcript.

- **El registro.** Un archivo v5 admite el registro
  `{ type: "generation", generation, profileDigest, createdAt }`, que no es una entrada del árbol.
  La cabecera no se reescribe —el archivo es append-only—: la generación vigente es la del último
  registro, o la de la cabecera si no hay ninguno. Ese historial es lo que hace auditable una
  recarga y lo que permite que reabrir reproduzca lo último que la sesión cargó.
- **La operación.** `SessionStore.reload(id)` exige una sesión v5 con perfil, sin ejecución en curso
  y con el mismo perfil seleccionado en el lanzamiento (su digest es el vigente). Relee el archivo,
  desmonta el árbol, lo reconstruye con `computeGeneration: true` y, si la generación cambió, anexa
  el registro. Un fallo del montaje o del append deja la generación anterior y la sesión sin montar:
  reabrirla reproduce lo que el archivo dice.
- **El transporte.** `POST /sessions/:id/reload` responde `200` con `profile` y `generation`, `409`
  si la sesión ejecuta y `400` si no puede recargarse (sin perfil, anterior a v5 o con otro perfil
  en el lanzamiento). El evento `session.reloaded` lleva la generación nueva. No hay UI todavía
  (P17).
- **Decisiones cerradas.** Q4, Q6 y Q7: no hay desalojo de sesiones ociosas, no hay vuelta a una
  generación anterior —volver es restaurar el perfil y recargar, y eso produce una generación nueva—
  y un cambio de generación no toca árboles en ejecución (I8); la recarga lo rechaza.

**Límites.** Editar `profile.json` no basta para recargar: el digest vigente es el que leyó el
lanzamiento, así que un cambio de declaración exige reiniciar el proceso. Instalar o retirar
artefactos sí es el caso normal: cambian el índice, no la declaración. La recarga no pide aprobación
nueva: la instalación de perfil ya está aprobada por `id@hash` y la recarga solo la ejecuta (D150).
La recolección de módulos sigue en P17 (necesita `removeVersion`, P11.1, y enumerar generaciones
vivas).

**Validación.** `deno task verify` completo: **825** en Deno y en Node, contratos de plataforma
**29/30/29** y modos **17/17/17**; `deno lint` y `deno fmt` limpios.

### M14.14 — Cierre: el kit de autoría no es objetivo

**Qué entra.** Nada de código: la decisión de no construir el kit de conformidad ni el cargador de
desarrollo que el apéndice B del modelo dejaba como paso pendiente, y el cierre de M14.

**Por qué.** La comparación con DSH muestra que un harness con un ecosistema mucho mayor no tiene un
kit de conformidad para plugins de terceros: valida la compatibilidad al instalar (`engines.dsh`,
dependencias peer y exenciones), expone la API viva con herramientas de inspección, reparte
plantillas y listas en una skill y usa HMR más la instalación de un paquete local como ciclo de
desarrollo. En Rorqual, además, el cargador de desarrollo ya existe repartido entre
`profile --install` y `POST /sessions/:id/reload`; un comando nuevo solo juntaría dos pasos que ya
están. El kit solo tendría sentido con autores externos, y Rorqual no publica un contrato de autoría
para terceros: la conformidad se comprueba montando el artefacto en una sesión real o en las pruebas
del harness.

**Consecuencias.** El modelo cambia en §13.4, §13.5, §14, §16 y el apéndice B; las fichas de mejoras
y la tesis dejan de contar el kit como pendiente. M14 cierra. Si algún día Rorqual publica un
contrato de autoría para terceros, se reabre con la forma de DSH como referencia —versiones,
instalación y recarga—, no con este kit suelto.

**Límites.** No se implementa nada: ni helper reutilizable ni guía de autor ni cargador. La
recolección de módulos que ninguna generación viva referencia sigue en P17.

**Validación.** Cambio de documentación: `deno task verify` sigue en 0 con **825** en Deno y en
Node, contratos **29/30/29** y modos **17/17/17**; `deno lint` y `deno fmt` limpios.

## Decisiones D151–D155

**D151 · La sesión graba su perfil y las generaciones que carga; el formato sube a v5.** La cabecera
v5 añade `profile` y `profileDigest`; la ausencia de `profile` significa «sin perfil» y el
`--profile` del lanzamiento no se aplica al abrir. Cada recarga anexa un registro `generation` con
la generación y el digest vigente —la cabecera conserva el digest de creación y la vigente es la
última registrada—. Sin el nombre del perfil no se puede saber qué archivo de
`declarations/<hash>.entries.json` leer, y la auditoría del §10 pide responder «bajo qué declaración
de perfil». Una v4 se lee y se abre, pero no se reproduce ni se recarga.

**D152 · La reproducción monta el snapshot verificado y, si falta, abre degradada (Q5).** Al abrir
una sesión v5 con generación, el host lee el snapshot, recalcula `extensionGeneration` con la
declaración archivada y solo monta si coincide. Un snapshot ausente o alterado deja la sesión sin
artefactos de perfil, reporta `<profile>` y abre el resto del árbol. **Nunca** se cae al índice
vigente: eso montaría un conjunto distinto del grabado y rompería I6 en silencio. Las entradas de
sesión siguen vivas desde su propio índice; la generación cubre solo el perfil.

**D153 · Los descriptores no entran en el hash de generación (Q12).** La generación hashea
`declaration` más las entradas normalizadas a `id`/`version`/`scope`/`intent`. El descriptor es
metadata inerte (I13): editar una etiqueta o publicar un descriptor no puede cambiar la generación
ni forzar una recarga, y las generaciones ya archivadas siguen siendo válidas. Queda como desviación
documentada de la fórmula del §8, que menciona los descriptores.

**D154 · La recarga es explícita, de árbol completo y sin vuelta atrás (Q4, Q6, Q7).**
`SessionStore.reload` desmonta y remonta el árbol; exige una sesión sin ejecución en curso y el
mismo perfil en el lanzamiento, porque el digest vigente viene de ahí. No hay operación de vuelta a
una generación anterior: se restaura el perfil y se recarga, lo que produce una generación nueva. No
hay desalojo de sesiones ociosas: es una optimización para P17, no una necesidad de la corrección.
Un cambio de generación no toca árboles en ejecución (I8); la recarga los rechaza.

**D155 · El kit de conformidad y el cargador de desarrollo no son objetivos (M14.14).** El contrato
de autoría del §13 describía dos piezas admisibles, no obligatorias: un kit de pruebas para terceros
y un cargador que montara un archivo local. Ninguna se implementa. El ciclo real de desarrollo es
instalar con `profile --install` y recargar la sesión con `POST /sessions/:id/reload`, y la
conformidad se comprueba montando el artefacto en una sesión real o con las pruebas del harness. La
comparación con DSH respalda la decisión: DSH no tiene un kit de conformidad para plugins de
terceros; tiene validación de versiones al instalar, inspección de la API viva, plantillas en una
skill y HMR, que es otra escala. Un kit de autoría solo tendría sentido si Rorqual publicara un
contrato para terceros; si eso pasa, se reabre como una fase propia con el modelo de DSH como
referencia. Queda como no objetivo en el §14 del modelo y no genera deuda.

## Etapa 5 — M16 (despliegue de extensiones)

### M16.1 — Retirada de la autoextensión de sesión

**Resumen.** La Fase 7 había dejado un segundo régimen junto al perfil: el agente creaba un `mod.js`
en la sesión, con su índice, su aprobación, su tope y su ciclo de vida. M14 añadió el perfil como
unidad de declaración, pero mantuvo la sesión como unidad de carga y, para reproducirla, la
generación, el snapshot y la declaración archivada. M16.1 retira ese régimen entero: la extensión es
**despliegue de perfil** (D156) y la sesión solo instancia. La Fase 7 queda archivada en
[`docs/archive/`](archive/) como registro; no se reescribe su historia.

**Qué se retira.**

- Las tools `create_component`, `remove_component` y `list_components`, `extensionCleanupComponent`
  y el seam de aprobación de la instalación de sesión. La aprobación de despliegue llega con
  `install_extension` en M16.2.
- `ExtensionStoreFactory.forSession`, `listSessions` y el índice `<home>/extensions/<sesión>/`. Los
  directorios existentes se ignoran; no se borran.
- `Extensions.install`/`remove`: el servicio pasa a ser de solo lectura (`list`) y publica el estado
  de lo que el perfil declaró.
- `EXTENSION_MAX_PER_SESSION`; el tope pasa a `EXTENSION_MAX_PER_PROFILE` (16, ajustable con
  `extensions.maxExtensions`) y el exceso se reporta, no se monta en silencio.
- `extensionGeneration`, `GenerationSnapshot`, `verifyGeneration`, `extensionGeneration()` y su
  entrada canónica; `declarations/<hash>.json` y `declarations/<hash>.entries.json`;
  `archiveDeclaration`, `archiveGenerationEntries` y `readGenerationEntries` en el contrato y en los
  stores de Deno, Node y Bun.
- El registro `generation` del `.jsonl`, el `profileDigest` de la cabecera y el del `SessionConfig`.
  `SessionStore.reload` ya no calcula ni anexa generaciones: remonta el índice vigente.
- Los tests de instalación de sesión, generación, snapshot y limpieza, y el smoke `smoke:extension`;
  en su lugar, el host de perfil y `smoke:deployment`.

**Contrato resultante.**

- Formato de sesión **v6**: `{ v, id, createdAt, workspace?, mode?, profile? }`. `profile` es
  **metadata informativa** (D158): dice con qué perfil nació, pero el montaje lo decide el
  lanzamiento. Sin `--profile`, la sesión abre con la composición por defecto y reporta el perfil
  que tenía.
- v4 y v5 se rechazan con un motivo explícito («retired by M16 (D162)») y la cuarentena genérica; no
  hay migración. v0–v3 siguen migrando en memoria.
- El host lee el índice del perfil, verifica el hash de cada artefacto, valida el `intent` contra el
  árbol y publica `extensions`; `scope: "session"` queda reservado y una línea que lo declare es
  malformada.
- El camino humano/CI no cambia: `profile --install`, `profile --remove`, el descriptor y la
  aprobación durable siguen en `installProfileArtifact`/`removeProfileArtifact`.

**Decisiones D156–D163** (registradas aquí y en el plan de la Fase 14).

- **D156 · La extensión es despliegue de perfil.** El perfil es la unidad de carga; la sesión solo
  instancia. La autoextensión de sesión se retira.
- **D157 · El agente despliega con aprobación humana.** Tarjeta por `(perfil, id@hash)`, alcance
  «todas las sesiones del perfil», cada hash se aprueba, confirmación extra para otro perfil. Las
  tools llegan en M16.2; M16.1 solo retira las de sesión.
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
recolección de módulos que ninguna sesión referencia y nivel 3 de pluginización. La poda documental
completa (README, guías, modelo, tesis, distribución) es M16.4; M16.1 solo corrige lo que dejó de
ser cierto en los comandos y archiva la Fase 7.

**Validación.** `deno task verify` en 0: **798** pruebas en Deno y en Node, contratos **27/28/27** y
modos **17/17/17**. `deno task smoke:deployment` recorre instalar en el perfil → montar → usar →
reabrir → retirar → recargar. `deno fmt`, `deno lint`, `deno task check` y `deno task check:no-host`
limpios.
