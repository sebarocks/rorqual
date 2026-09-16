# Log de desarrollo de Stroma y Rorqual

Registro de lo construido y, sobre todo, de las decisiones de diseño: qué se decidió, qué
alternativas había y qué consecuencias tiene cada una. El plan y el modelo están en
[`stroma-rorqual.md`](../stroma-rorqual.md); este archivo es su memoria de ejecución.

## Estado

| Fase | Alcance                       | Estado    | Tests            |
| ---- | ----------------------------- | --------- | ---------------- |
| 1    | Context y efectos revertibles | cerrada   | 19               |
| 2    | Dependencias y componentes    | cerrada   | 26 (45 en total) |
| 3    | Lifecycle reactivo            | pendiente | —                |

`deno fmt` / `deno lint` / `deno task check` limpios y `deno test` en verde.

## Convenciones

- Cada decisión tiene un identificador estable (`D1`, `D2`, …) para poder referenciarla desde fases
  posteriores.
- Una decisión **cerrada** significa que ya está implementada y probada. Una decisión **abierta**
  significa que hay comportamiento implementado pero conviene confirmarlo o revisarlo; se documenta
  explícitamente el estado actual para no perderlo.
- Las desviaciones respecto al paper se marcan como tales, con lo que habría que hacer para volver a
  él.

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

**D5 · Desviación: `fiber.dispose()` devuelve `Promise<TeardownResult>`.** El paper declara
`dispose(): Promise<void>`. Se devuelve el resultado de teardown para poder observar los errores
recolectados sin depender de eventos de lifecycle, que no existen hasta la Fase 3. **Abierta**:
cuando existan los eventos de lifecycle, se puede volver a `Promise<void>` publicando el
`TeardownResult` por evento. Vigilar si el tipo estorba.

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
confinamiento es una regla de los componentes.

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

### Huecos conocidos (los cubre la Fase 3)

- **Sin desactivación ni reload**: una fiber activa que pierde una dependencia o cuyo proveedor
  cambia todavía no se descarga; conserva el `store` con el que se activó. Tampoco está el orden "el
  proveedor se retira después de sus consumidores".
- **Sin encadenamiento (`inertia`)**: una transición en vuelo bloquea la siguiente y el epoch no se
  re-evalúa al terminar. Caso concreto que falla: un componente que inyecta una key que él mismo
  publica no se activa hasta que llegue otra notificación.
- **Estados**: `FAILED` y la descarga en cascada de un contexto padre a sus hijos no están
  implementados.

### Validación

26 tests nuevos (14 de dependencias y componentes, 12 de confinamiento), 45 en total, repetidos
cinco veces para descartar flakiness.

---

## Operativa

**Exclusiones de Deno.** `deno fmt` sin exclusiones reformateó los clones de `research/` y reflowó
el documento de diseño a 100 columnas. Los clones se restauraron con `git checkout -- .` y el
`deno.json` raíz ahora excluye `research/` de `fmt`, `lint` y `test`, y el documento
`stroma-rorqual.md` de `fmt` para que no se vuelva a reflowar.

**Comandos.** `deno test`, `deno lint`, `deno task check` (type-check de los entrypoints) y
`deno fmt`. El mapa `Services` de los tests se aumenta en `tests/support/services.ts`.
