# Stroma y Rorqual

> **Histórico.** Documento archivado: recoge la tesis, el modelo del runtime y el estado que la
> acompañó. Ya no se actualiza, y sus referencias por línea son aproximadas. La documentación viva
> es [`../README.md`](../README.md), [`../guia-uso.md`](../../dev-docs/guia-uso.md) y
> [`../development-log.md`](../development-log.md), que además es el registro de decisiones; el
> trabajo abierto está en [`../ptc.md`](../ptc.md) y [`../sdk.md`](../sdk.md), y la propuesta de TUI
> en [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md). Se conserva como registro del diseño y de
> los no objetivos.

## Composición espaciotemporal, agnóstica de runtime

Stroma es un runtime de composición para sistemas que cambian mientras se ejecutan. Rorqual es un
harness de agentes construido sobre Stroma. La composición —no Deno, no Node, no Bun— es el centro
del proyecto: el núcleo no nombra ninguna plataforma y cada runtime implementa sus puertos en un
paquete aparte.

> **Revisión de octubre de 2026.** Esta versión sustituye el plan histórico de fases por un
> documento de tesis y estado. El detalle de lo construido vive en
> [`../development-log.md`](../development-log.md); el backlog histórico, en
> [`mejoras-pendientes.md`](mejoras-pendientes.md); el trabajo abierto, en
> [`../ptc.md`](../ptc.md) y [`../sdk.md`](../sdk.md); la propuesta de TUI, en
> [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md). Deno
> deja de ser el runtime de referencia: es una plataforma más y, por ahora, la herramienta con la
> que se ejecutan las tareas del repositorio.

## Resumen

El proyecto tiene dos capas separadas y una dirección de dependencia única:

```text
Stroma — runtime de composición
  Context
  efectos revertibles
  coefectos reactivos
  componentes y fibers
  lifecycle
  loader declarativo
  eventos de composición

Rorqual — harness de agentes
  llm, tools, session, fs, web, shell, approval
  extensiones como despliegue de perfil
  CLI, HTTP/SSE y cliente web
```

La capa inferior define **cómo se compone, activa, desactiva y reemplaza** un sistema dinámico. La
capa superior usa esas primitivas para construir un harness de agentes. Stroma puede usarse sin
Rorqual; Rorqual no puede usarse sin Stroma.

La dependencia es unidireccional y comprobable:

```text
platforms/  →  rorqual/  →  stroma/packages/core
                 (harness)      (composición)
```

`@stroma/core` y `@rorqual/harness` no importan ningún paquete de `platforms/`. Las plataformas
dependen del harness, nunca al revés. `deno task check:no-host` verifica que el núcleo y el harness
no nombren `Deno`, `Bun`, `node:*` ni `process`.

## El problema

Un sistema que solo se compone al arrancar puede resolverse con un contenedor de dependencias y un
orden de inicialización. Un sistema que cambia en caliente necesita algo más: instalar y retirar
piezas, sustituir proveedores, reaccionar a capacidades que aparecen o desaparecen y dejar el estado
consistente cuando algo falla.

La composición dinámica tiene dos ejes que suelen confundirse:

| Eje         | Pregunta                                                               | Si se resuelve mal                                              |
| ----------- | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Espacio** | ¿Qué componentes coexisten, qué capacidades se proveen y quién las ve? | Registros globales, acoplamiento invisible, colisiones de keys. |
| **Tiempo**  | ¿Cuándo se activa cada componente, qué instala y cómo se revierte?     | Recursos huérfanos, listeners vivos, reloads a medias.          |

Los dos ejes se tocan: sustituir un proveedor es un cambio **espacial** que dispara una transición
**temporal** en todos sus consumidores. Si el sistema resuelve cada eje por separado, la
reconciliación entre ambos queda a cargo del programador y aparece el tipo de error que este
proyecto quiere eliminar: efectos que sobreviven a su componente, dependencias que apuntan a un
proveedor retirado, o un reload que deja la composición distinta de la declarada.

### Lo que no basta

- **Un registro global de plugins** no sabe a qué componente pertenece cada entrada ni cuándo
  retirarla.
- **Hooks `start`/`stop` manuales** obligan a escribir el orden de teardown en cada componente y
  fallan en cuanto hay dependencias cruzadas.
- **Un contenedor de inyección clásico** resuelve una vez al arrancar y no reacciona a cambios.
- **Un bus de eventos** notifica, pero no posee los efectos ni puede revertirlos.
- **Reiniciar el proceso** es la solución más simple y la que destruye el estado que el sistema
  quería conservar.

## Tesis

La composición dinámica requiere resolver dos problemas independientes con un mismo mecanismo de
atribución y ciclo de vida.

### Composición temporal

Cada mutación relevante es un **efecto** con un inverso. El efecto pertenece a la fiber que lo
instaló; retirar la fiber revierte sus efectos en orden LIFO. La carga puede ocurrir por etapas y
detenerse entre ellas si la resolución de dependencias cambió.

```text
instalar efecto  →  acumular inverso  →  descargar fiber  →  revertir en LIFO
```

La unidad temporal no es el módulo ni la clase: es la **fiber**, la instancia viva de un componente.

### Composición espacial

Cada componente declara lo que consume (`inject`), lo que puede consumir si está (`optional`) y lo
que publica (`provide`). El runtime resuelve esas keys contra un árbol de contextos y activa el
componente **solo cuando sus dependencias requeridas están satisfechas**.

```text
proveedor desaparece  →  cambia la resolución  →  consumidor se descarga
proveedor nuevo       →  cambia la resolución  →  consumidor se activa o recarga
```

Las dependencias no son una convención documental: son parte del contrato y el runtime las usa para
decidir el lifecycle.

### El Context como intersección

Un único `Context` media los dos ejes:

```text
      espacio                         tiempo
árbol de contextos              efecto / inverso
inject / provide / optional     fiber / epoch
resolución de proveedores       transición / teardown
               \                 /
                    Context
```

El Context es a la vez el ámbito de efectos y el resolutor de dependencias. Esa intersección es lo
que permite responder preguntas que un registro global no puede contestar:

- ¿Qué componente instaló este efecto?
- ¿Contra qué proveedor se activó este consumidor?
- ¿Qué ocurre si el proveedor cambia o desaparece?
- ¿Qué queda por revertir si la carga falla a mitad?

### Lo que compra el diseño

| Propiedad                    | Consecuencia                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------- |
| Propiedad de los efectos     | Cada efecto tiene un dueño y un inverso; no hay cleanup global sin dueño.    |
| Reactividad a la composición | Un cambio de proveedor recarga a sus consumidores sin reiniciar el proceso.  |
| Declaración explícita        | `inject` y `provide` son contrato, no documentación.                         |
| Descarga en cascada          | Retirar un padre retira a sus hijos y a los efectos de ambos.                |
| Contrato uniforme            | Un componente generado por el agente sigue las mismas reglas que uno manual. |
| Portabilidad del modelo      | El núcleo no depende de ninguna plataforma; las capacidades son puertos.     |
| Observabilidad del lifecycle | Los cambios de composición se publican como eventos mediados por el Context. |
| Verificación determinista    | `fiber.await()` permite probar transiciones sin un scheduler sustituible.    |

## Qué significa «agnóstico de runtime»

La palabra «runtime» se usa para dos cosas distintas. Conviene separarlas:

- **Runtime de composición (Stroma):** `Context`, efectos, fibers, dependencias, lifecycle y loader.
  Es el invariante del proyecto.
- **Plataforma (Deno, Node, Bun, Workers, navegador):** el proceso o isolate que ejecuta el código y
  aporta filesystem, procesos, red, timers, servidor HTTP, stdin y almacenamiento.

Stroma no es un plugin de una plataforma: es un núcleo que **no conoce ninguna**. Cada plataforma
implementa los puertos que el núcleo o el harness definen.

### Reglas

1. **El núcleo no nombra plataformas.** Nada de `Deno.*`, `process`, `Bun.*`, `node:*` ni
   `cloudflare:*` en `@stroma/core` ni en `@rorqual/harness`.
2. **Los puertos viven en el núcleo o en el dominio.** `FsBackend`, `LocalFileSystemPort`,
   `CommandRunner`, `SessionFileSystem`, `ServeFn`, `StdinPort`, `ExtensionStoreFactory` y
   `PathPort` son contratos; la plataforma solo los implementa.
3. **La plataforma se elige de forma explícita.** El entrypoint importa `@rorqual/platform-deno`,
   `@rorqual/platform-node` o `@rorqual/platform-bun` y pasa los puertos. No hay detección por
   globals ni defaults mágicos.
4. **La capacidad no disponible se declara.** Un runtime sin procesos no puede ofrecer `shell`; eso
   no es un fallo de portabilidad, es una capacidad que no existe en ese perfil. La composición
   falla cerrado si falta un puerto obligatorio.
5. **La conformidad se prueba por plataforma.** El contrato compartido vive en
   [`tools/platform-contract/contract.ts`](../../tools/platform-contract/contract.ts) y cada runtime lo
   ejecuta con su runner nativo.
6. **Nada de `if (typeof Deno !== "undefined")`.** El código compartido no adivina dónde corre.

### Deno: una plataforma, no la referencia

Deno fue el origen del proyecto y sigue siendo una plataforma de primera clase. Ya no define la
arquitectura ni tiene un estatus privilegiado en el modelo:

- `@rorqual/platform-deno` implementa los puertos con `Deno.*`, igual que `-node` con `node:*` y
  `-bun` con `Bun.*`.
- El repositorio ejecuta hoy sus tareas y su suite principal con Deno. Es una decisión de tooling,
  no una dependencia del diseño; el núcleo y el harness no la necesitan para funcionar.
- La distribución npm de los paquetes está pendiente (**P10.6**,
  [`../distribucion.md`](../distribucion.md)). Es la brecha que impide consumir el proyecto desde un
  proyecto Node/Bun externo sin el workspace local.

La dirección es que ningún runtime sea «el de referencia». La referencia es el contrato de
composición y su suite de invariantes.

### Lo que «agnóstico» no significa

- **No significa que todas las capacidades estén en todas las plataformas.** `shell` y `fs` reales
  no existen en un navegador; la matriz de perfiles lo declara.
- **No significa que no haya código específico de plataforma.** Significa que vive en
  `platforms/<runtime>/`, no en el núcleo.
- **No significa aislamiento de seguridad.** El confinamiento del Context es control de acceso
  mediado, no un sandbox.
- **No significa indiferencia al host.** Significa que el host se elige y se compone, en lugar de
  estar incrustado en el núcleo.

## Relación con Cordis

El proyecto sigue los conceptos del paper de Cordis, pero no intenta portar Cordis ni mantener
compatibilidad con su API.

Elementos que se conservan:

- Efectos revertibles y acumulación LIFO.
- Coefectos reactivos.
- Un `Context` único como superficie de composición.
- Componentes con dependencias y provisiones.
- Fibers como instancias vivas.
- Activación y desactivación reactivas.
- Teardown ordenado entre consumidores y proveedores.
- Loader declarativo y reconciliación.
- Epoch y encadenamiento de transiciones.

Diferencias deliberadas:

- **No es un port.** La API es propia (`use` en lugar de `plugin`, un mapa `Services` en lugar de
  clases de servicio, un modelo de efectos simplificado).
- **No implementa todos los resultados formales del paper** como verificador automático. Las
  garantías dependen de contratos de runtime, tipos, invariantes y tests.
- **El aislamiento lógico (`isolate`) y la intercepción (`intercept`) no están implementados.** El
  registro es de un único proveedor por key por árbol; los namespaces y la metadata de acceso son
  trabajo futuro.
- **No hay un registro global de componentes ni un sistema de paquetes.** La composición es código y
  configuración local.

## Principios de diseño

1. **El Context como frontera.** Un componente no toca globals de la plataforma ni la implementación
   interna del agent loop; recibe un contexto que media dependencias, efectos, listeners y recursos.
2. **Efecto junto con inverso.** Las operaciones que instalan algo en el Context (`provide`,
   `effect`, `use`, `on`) se atribuyen automáticamente a la fiber actual y acumulan su inverso.
   `ctx.set` solo reescribe el valor de una key ya publicada y no crea un efecto.
3. **Dependencias declarativas.** `inject`, `optional` y `provide` forman parte del contrato.
4. **Un único escritor por fiber.** Las transiciones de una fiber se serializan; los cambios de
   epoch que llegan durante una transición se encadenan, no se pierden.
5. **Composición explícita.** No hay defaults mágicos ni detección de plataforma. La aplicación
   elige qué monta y contra qué puertos.
6. **La observabilidad también se compone.** Suscribirse a eventos es un efecto de la fiber, no un
   registro global.
7. **La operación menos disruptiva.** El loader prefiere actualizar configuración, deshabilitar o
   reemplazar antes que reiniciar componentes no afectados.
8. **Agnóstico de runtime.** El núcleo no privilegia ninguna plataforma; la portabilidad se prueba,
   no se promete.

## Modelo del runtime

### Context

El Context es la única superficie mediada. Tiene dos niveles de acceso sobre el mismo objeto:

- **Acceso reflexivo:** `get`, `set`, `provide`, `effect`, `use`, `on`, `emit` y `bail`. Es
  infraestructura y lo usan el runtime, los providers y el loader.
- **Acceso mediado:** `ctx.fs`, `ctx.tools`, `ctx.llm`. Lo resuelve el proxy del Context contra el
  `store` de la fiber y la cadena de contextos.

```ts
interface Context {
  readonly root: Context
  readonly fiber: Fiber

  use(component: Component, config?: unknown): Fiber
  effect(setup: EffectSetup): Cleanup
  provide(name: string, value: unknown, check?: () => boolean): Cleanup
  get(name: string, strict?: boolean): unknown
  set(name: string, value: unknown): void

  on(name: string, listener: Listener): Cleanup
  emit(name: string, ...args: unknown[]): void
  bail(name: string, ...args: unknown[]): Promise<boolean>
}
```

Los contextos derivados cuelgan por la cadena de prototipos y cada uno conserva su propia fiber. El
contexto raíz es un proxy; los derivados heredan el handler y resuelven los accesos contra su fiber.

#### Visibilidad y confinamiento

El acceso mediado sigue la **cadena de fibers**, no una lista de dependencias:

- Un componente ve lo que publica su propia fiber y lo que publican sus ancestros.
- No ve lo que publica un hermano, aunque la key exista en el registro del árbol.
- `inject` decide la **activación** y el fallo rápido; no es una lista de visibilidad. Una key de un
  ancestro se puede leer aunque no se declare.
- `provide` sí limita la **escritura**: una fiber solo puede publicar o reasignar keys que declara.
- `ctx.get` es la lectura reflexiva de bajo nivel y no pasa por el proxy; `ctx.get(name)` devuelve
  `undefined` si la key no está disponible, en lugar de lanzar.
- `ctx.set` reescribe el valor de una key que la propia fiber ya publicó. No cambia la identidad del
  proveedor, no genera inverso y no provoca el reload de sus consumidores.

Esta es la semántica de Cordis y una corrección expresa frente a versiones anteriores de este
documento, que describían `inject` como una frontera de visibilidad. No lo es. El confinamiento real
es: no puedes publicar lo que no declaras, no puedes leer fuera de tu cadena y no puedes acceder a
una dependencia declarada que aún no está activa. La frontera de seguridad frente a código hostil es
otra cosa (ver [Seguridad](#seguridad)).

### Efectos

Un efecto aplica una transformación y devuelve un inverso válido para el estado en el que se aplicó.

```ts
type Cleanup = () => void | Promise<void>

type Effect = Cleanup

type EffectIterator = AsyncIterable<Effect>

type EffectValue =
  | void
  | Effect
  | Promise<void | Effect>
  | Iterable<Effect>
  | AsyncIterable<Effect>

type EffectSetup = () => EffectValue
```

La forma canónica de un componente es devolver un `EffectIterator` desde `apply`. Cada valor emitido
es el inverso de la etapa que acaba de completarse. Un componente que no instala efectos devuelve un
iterador vacío.

Reglas de orden:

- Hay **un único acumulador por fiber**.
- Los inversos se ejecutan en orden LIFO.
- Los inversos de un efecto anidado revierten antes que el inverso que lo contiene, porque se
  registran después.
- Los efectos registrados con `ctx.effect` y las etapas del iterador van al mismo acumulador y se
  revierten estrictamente en orden inverso de registro.

```ts
ctx.effect(() => {
  const dispose = subscriptionToSomethingExternal()
  return () => dispose()
})
```

La carga por etapas permite:

- ejecutar una instalación en varias etapas;
- detener el drenaje entre etapas si cambió el epoch;
- conservar solo los inversos de las etapas completadas;
- revertir una carga parcial sin ejecutar operaciones que nunca ocurrieron.

El teardown de la fiber es idempotente: una segunda llamada a `dispose()` no repite la descarga.
Todos los inversos se ejecutan aunque uno falle; los errores se recolectan y se publican como
eventos de lifecycle, no se descartan ni se convierten en un error de activación.

**Límite importante:** la reversibilidad garantizada cubre las transformaciones **mediadas por el
Context**. Las mutaciones internas de un servicio (por ejemplo, añadir una tool a un registro) no
son detectables por el runtime. La convención es que todo método mutador de un servicio devuelva un
`Cleanup` y que el componente lo registre como efecto.

### Componentes

```ts
interface Services {}

type DependencyKey = keyof Services & string

interface Component {
  readonly inject: readonly DependencyKey[]
  readonly optional?: readonly DependencyKey[]
  readonly provide: readonly DependencyKey[]
  readonly apply: (
    ctx: Context,
    config: unknown,
  ) => EffectIterator | Promise<EffectIterator>
}
```

- `inject` declara lo que el componente **necesita** para activarse.
- `optional` declara capacidades que puede usar si están presentes, pero cuya ausencia no impide la
  activación. Se resuelven al activarse; su aparición o desaparición no provoca por sí sola un
  reload.
- `provide` declara las keys que el componente **puede publicar**.

`inject` y `provide` comparten el mapa `Services`. Stroma lo define vacío; Rorqual lo amplía por
_declaration merging_:

```ts
// Rorqual: cada provider aumenta el mapa con su key y su tipo.
declare module "@stroma/core" {
  interface Services {
    llm: Llm
    tools: ToolSet
    session: Session
  }
}
```

El mismo mapa tipa `inject`, `provide` y el acceso mediado (`ctx.llm`, `ctx.tools`). En una
aplicación que use Stroma sin Rorqual, el mapa puede quedar vacío o aumentarse con sus propias keys.

#### Un proveedor por key

La política inicial es de **un único proveedor por key** dentro de un árbol. Publicar una key ya
provista falla de forma atómica: la nueva fiber no se activa y no se aplican efectos parciales. No
hay `last-wins` implícito.

Un reemplazo de proveedor es una operación explícita: primero se retira el proveedor anterior, se
notifica a sus consumidores y, cuando dejan de depender de él, se permite activar el nuevo. El
proveedor se retira después de sus consumidores requeridos; mientras un consumidor ejecuta su
teardown, sigue leyendo la dependencia contra la que fue activado.

Los ciclos formados solo por dependencias requeridas no se resuelven por activación perezosa: las
fibers implicadas permanecen `PENDING` y `fiber.unresolved` publica el diagnóstico.

### Fibers y lifecycle

Una fiber es la instancia viva de un componente y la dueña de sus efectos.

```ts
const FiberState = {
  PENDING: "PENDING",
  LOADING: "LOADING",
  ACTIVE: "ACTIVE",
  UNLOADING: "UNLOADING",
  FAILED: "FAILED",
  DISPOSED: "DISPOSED",
} as const
```

```text
PENDING ──dependencias satisfechas──▶ LOADING ──▶ ACTIVE
   ▲                                                │
   │                                                │ dependencia perdida
   │                                                ▼
   └────────────────────────────────────────── UNLOADING
                                                    │
                                                    └──▶ PENDING / FAILED

ACTIVE ──dispose()──▶ UNLOADING ──▶ DISPOSED
```

La API pública de una fiber:

```ts
interface Fiber {
  readonly uid: string | null
  readonly parent: Fiber | undefined
  readonly component: Component | undefined
  readonly ctx: Context
  readonly inject: readonly string[]
  readonly optional: readonly string[]
  readonly provide: readonly string[]
  readonly config: unknown
  readonly state: FiberState
  readonly pendingEffects: number
  readonly errors: readonly unknown[]
  readonly unresolved: readonly string[]

  await(): Promise<Fiber>
  restart(): Promise<void>
  update(config: unknown): Promise<void>
  dispose(): Promise<void>
}
```

#### Epoch y transiciones

La fiber distingue dos vistas internas:

- **Resolución objetivo:** qué proveedores satisfacen hoy sus dependencias requeridas.
- **Store de activación:** la resolución con la que realmente se activó.

El **epoch** es la identidad de la resolución objetivo. Se compone de los proveedores requeridos;
las keys `optional` no lo componen. Cuando el epoch cambia, la fiber se descarga o se recarga.

El lifecycle tiene un único escritor lógico por fiber. Si llega un cambio mientras hay una
transición en vuelo, no se inicia una segunda transición: al terminar la actual se re-evalúa el
epoch y se encadena el reload o el unload correspondiente. Un `AbortSignal` por fiber no forma parte
de esta versión.

Una fiber se descarga cuando:

- se retira administrativamente (`dispose`);
- pierde una dependencia requerida;
- cambia alguno de sus proveedores;
- su contexto padre se descarga.

Retirar el padre retira a sus hijos como efecto del padre, en el orden LIFO del acumulador. Una
transición fallida nunca deja la fiber declarada `ACTIVE` si sus efectos no se instalaron. Un fallo
de teardown durante una descarga deja la fiber `FAILED` cuando el runtime no puede dar por
revertidos sus efectos; `restart()` es la salida explícita de ese estado. El `dispose()` terminal
siempre llega a `DISPOSED`, aunque recolecte errores.

#### Cancelación

No hay cancelación cooperativa por signal. La cancelación se expresa como cambio de epoch:

```text
cambio de epoch
  ↓
el drenaje del iterador se detiene en el próximo boundary
  ↓
se conservan los inversos de las etapas completadas
  ↓
se encadena unload o reload
```

La etapa que ya estaba en vuelo se conserva: su efecto ocurrió y debe poder revertirse. Detener el
drenaje no elimina esos inversos.

### Loader declarativo

El loader mantiene una configuración versionada y reconcilia las fibers activas con ella.

```ts
interface ComponentEntry {
  readonly id: string
  readonly url: string
  readonly config?: unknown
  readonly disabled?: boolean
}

interface Configuration {
  readonly version: number
  readonly entries: readonly ComponentEntry[]
}
```

Propiedades de la reconciliación:

- La identidad de reconciliación es `id`; un cambio de `id` reconstruye la entrada.
- Un cambio de `disabled` gana sobre `url` y `config`.
- Un cambio de `url` reemplaza el módulo y gana sobre `config`.
- Un cambio de `config` actualiza la fiber y la recarga.
- Las entradas que no cambian no se tocan: no se reinician componentes no afectados.
- Primero se importa lo nuevo; una entrada que no puede importarse no destruye la fiber anterior.
- Después se retira lo que desaparece o se reemplaza, liberando las keys antes de crear proveedores.
- Una entrada que no alcanza un estado consistente se revierte a su estado anterior.
- La configuración comprometida refleja lo que realmente corre.

El loader **no** garantiza la descarga física del módulo ni HMR transaccional. Reemplazar una URL
puede acumular módulos en memoria. La migración automática de estado entre versiones de un
componente queda fuera del MVP.

`isolate` e `intercept` no forman parte de la superficie actual del loader. La normalización
conserva los campos desconocidos para que una configuración escrita para una fase posterior no se
pierda al reconciliar, pero el runtime los ignora.

### Eventos de composición

Stroma publica eventos internos con nombres estables:

| Evento             | Cuándo se publica                                   |
| ------------------ | --------------------------------------------------- |
| `internal/fiber`   | Se inserta una fiber de componente en el árbol.     |
| `internal/status`  | Cambia el estado de lifecycle de una fiber.         |
| `internal/service` | Se publica o se retira una key.                     |
| `internal/dispose` | Termina el teardown de una fiber, con sus errores.  |
| `internal/error`   | Se reporta un error al instalar o revertir efectos. |
| `internal/update`  | Se intenta reemplazar la configuración; es vetable. |

`ctx.on` registra el observador como efecto de la fiber: la suscripción se retira en su teardown. La
observabilidad cumple así las mismas reglas que cualquier otra operación. `emit` notifica de forma
sincrónica; `bail` lo hace de forma asíncrona y se detiene en el primer observador que devuelve
`false`.

### Aislamiento e intercepción: estado

El paper propone namespaces lógicos (`isolate`) y metadata de acceso (`intercept`). **No están
implementados en el núcleo.**

- El registro es único por árbol y admite un proveedor por key.
- Rorqual resuelve el aislamiento cotidiano con un árbol `Context` por sesión, no con namespaces
  dentro de un mismo árbol.
- La intercepción de Rorqual vive en la capa de capacidades (política viva por sesión, hooks de
  ejecución y autorización), no en un `intercept` del núcleo.

Cuando se implementen, deben mantener la misma regla: toda operación mutadora pasa por el Context y
se atribuye a una fiber.

## Garantías y límites

### Reversibilidad

Stroma distingue tres clases de operación, aunque solo la primera está garantizada por el runtime:

| Clase            | Ejemplos                                                                          | Garantía                                                        |
| ---------------- | --------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **Reversible**   | publicar una key, registrar una tool, añadir un listener, abrir un recurso propio | El runtime ejecuta el inverso en el teardown.                   |
| **Compensable**  | crear un archivo y borrarlo, reservar cuota y liberarla                           | El provider declara una compensación; no es una inversa exacta. |
| **Irreversible** | enviar un mensaje, mutar un sistema remoto, publicar fuera del runtime            | Fuera del límite de reversibilidad.                             |

Rorqual clasifica además cada operación con `{ service, operation, reversibility }` y la registra en
el `.jsonl` de la sesión. Esa clasificación es del harness, no del núcleo.

### Seguridad

Stroma **no** implementa un sandbox ni un sistema de permisos. El control de acceso del runtime es
el modelo de Cordis: `inject`/`provide`/visibilidad por cadena. Eso es control de capacidades y
confinamiento del acceso mediado, no aislamiento de ejecución.

- Los permisos de `Deno`, `Node` o `Bun` son propiedades del proceso o del contenedor, externas al
  modelo de composición. Stroma no los administra.
- Un componente malicioso in-process puede alcanzar globals de la plataforma. El aislamiento real
  (workers, subprocesses, WebAssembly, sandbox externo) queda fuera de Stroma; si se necesita, será
  un componente o proceso aparte.
- La aprobación de Rorqual es una política, no una frontera de contención. No convierte código
  in-process en código no confiable.

### Lo que el runtime no promete

- Rollback universal de efectos arbitrarios.
- Descarga física de módulos ni HMR completo.
- Durabilidad de runs ante caída del proceso.
- Migración automática del estado interno entre versiones de un componente.
- Aislamiento de seguridad entre componentes in-process.
- Resolución automática de ciclos de dependencias requeridas.

## Arquitectura de paquetes

```text
rorqual/
  deno.json                      # workspace: stroma/packages/*, rorqual, platforms/*
  stroma/
    packages/core/               # @stroma/core
      mod.ts
      src/runtime/               # Context, Fiber, effects, registry, events
      src/loader/                # configuración, importación, reconciliación
      tests/
  rorqual/                       # @rorqual/harness
    mod.ts
    src/
      contracts.ts               # tipos del harness y declaration merging de Services
      agent.ts                   # agent loop
      providers.ts               # llm, tools y session en memoria
      sessions.ts                # session store JSONL
      runs.ts                    # run manager
      events.ts                  # bus del harness
      cli.ts / http.ts / sse.ts  # transportes
      capabilities/              # fs, shell, web, approval, extensiones
    tests/
  platforms/
    deno/                        # @rorqual/platform-deno
    node/                        # @rorqual/platform-node
    bun/                         # @rorqual/platform-bun
  web/                           # cliente estático, sin build
  tools/                         # runners, contrato de plataforma, shims
  examples/                      # demos ejecutables
  docs/                          # guías, decisiones y backlog
```

Reglas de frontera:

- `src/runtime/` y `src/loader/` son Stroma: no conocen `llm`, `tools`, `session` ni ninguna key de
  dominio.
- `providers.ts`, `capabilities/` y `agent.ts` son Rorqual: usan la API pública de Stroma.
- `platforms/` implementa puertos; no contiene componentes de agente ni tools.
- `web/` es un cliente; no contiene lógica de composición ni del agent loop.
- El bootstrap de una aplicación solo crea el contexto raíz, elige la plataforma y monta la
  composición inicial.

### Puertos de plataforma

| Capacidad     | Puerto                               | Quién lo implementa                                       |
| ------------- | ------------------------------------ | --------------------------------------------------------- |
| Filesystem    | `FsBackend` (contrato)               | `localFileSystemBackend` o un backend remoto              |
| Filesystem    | `LocalFileSystemPort` (puerto local) | `platform-*`                                              |
| Procesos      | `CommandRunner`                      | `platform-*`                                              |
| Fetch         | `WebFetchPort`                       | `webProvider`; el default es `fetch` estándar             |
| Sesiones      | `SessionFileSystem`                  | `platform-*`                                              |
| Servidor HTTP | `ServeFn`                            | `platform-*`                                              |
| CLI           | `StdinPort`                          | `platform-*`                                              |
| Extensiones   | `ExtensionStoreFactory`              | `platform-*` (solo si el runtime puede importar archivos) |
| Rutas         | `PathPort`                           | `platform-*`                                              |

Un provider exige solo los puertos que usa. `fs` no puede pedir un runner; `web` no puede pedir un
servidor. Eso mantiene la composición explícita y permite bundlear el harness sin arrastrar una
plataforma. El contrato de `fs` es `FsBackend`: el filesystem local es un backend más, y un runtime
sin filesystem local puede implementar el contrato sobre R2 u OPFS.

## Rorqual: la aplicación de referencia

Rorqual no es el centro del proyecto: es la aplicación que demuestra que la composición sirve para
algo real. El LLM, las tools, las sesiones y las políticas son componentes y capacidades, no
mecanismos especiales del núcleo.

### Capacidades

| Key          | Estado hoy                                                                        | Trabajo pendiente                    |
| ------------ | --------------------------------------------------------------------------------- | ------------------------------------ |
| `llm`        | `stream()` y `complete()` con uso de tokens y ventana declarada.                  | Catálogo de modelos y coste (P12).   |
| `tools`      | Registro vivo, ejecución, hooks, autorización por llamada y exposición diferida.  | Búsqueda BM25 y perfiles (P15).      |
| `session`    | `.jsonl` v6 con árbol, workspace, modo, perfil y recarga.                         | Nada pendiente en M8/M9/M14/M16.     |
| `prompt`     | Servicio con registro de secciones y contextos durables; colapso en el proveedor. | `prompt.assemble` (P12).             |
| `tokenMeter` | Medición del contexto con uso del proveedor y estimación 4 chars/token.           | Tokenizer real (P12).                |
| `compaction` | Contrato con backend, entrada `compaction` y hooks before/after.                  | Poda y compactación nativa (P12).    |
| `fs`         | Lectura acotada y publicación atómica; observación como plugin, mutaciones por familia y `apply_patch` (Fase 17). | Contención por llamada (P43) y fusión de ediciones (P42). |
| `web`        | Allowlist de hosts, redirects revalidados.                                        | Aprobación por host.                 |
| `shell`      | Allowlist, roots de `cwd`, plazo, tope, aprobación y modo de ejecución.           | Red y lecturas (P35, P36).           |
| `approval`   | Política, auditoría durable y reglas persistentes por operación exacta.           | Ámbito `session` y UI de reglas.     |
| `subagent`   | No implementado.                                                                  | Subagentes (M11).                    |
| `mcp`        | Cliente stdio/HTTP, tools por sesión, aprobación y exposición.                    | Reconexión y recursos (P15).         |

### Composición plugin-first

No hay un `HarnessRuntime` monolítico paralelo al runtime de composición. El bootstrap crea el
contexto raíz y monta componentes:

```text
Context raíz
  ├── events
  ├── llm
  ├── tools
  ├── session-store
  │     └── árbol por sesión: session, tools, prompt, token-meter, compaction,
  │         approval, extension-host
  ├── run-manager
  ├── CLI
  ├── HTTP/SSE
  └── cliente web / assets
```

`sessionStoreComponent` publica las operaciones de sesiones y construye su composición.
`runManagerComponent` coordina ejecuciones, locks y cancelación. Los transportes consumen la vista
de sesión (M6) y no implementan variantes del agent loop.

La composición es **plugin-first** por directriz (D131): el núcleo posee el contrato, el formato, el
log y el punto de enforcement; la política, los backends, las tools y la presentación son plugins
reemplazables. La etapa 4 (D127–D129) es el precedente del prompt, los tokens y la compactación. M10
concentró la política de `fs` en la capacidad; **M10b** ya separó el contrato
(`FsTarget`/`FsVersion` opacos y `FsBackend`) y bajó el filesystem local a `localFileSystemBackend`,
con un lock por target. La descomposición de la política y las tools en plugins sigue pendiente
(**P14**), planificada en [`fase-10b-plan.md`](fase-10b-plan.md). La regla completa, el
reparto por capas y el checklist de revisión están en [`../plugin-first.md`](../plugin-first.md).

**Desviación actual:** cada sesión usa hoy un árbol `Context` propio (`Context.create()`) en lugar
de un contexto derivado con aislamiento lógico. El comportamiento es el correcto para el MVP
—sesiones separadas y descargables—, pero no es la forma final del modelo. La deuda está registrada
como **P8.4** en [`../development-log.md`](../development-log.md).

### Agent loop

```text
recibir mensaje
  ↓
leer session y construir el contexto del modelo
  ↓
solicitar respuesta mediante llm.stream() (o llm.complete() si el proveedor no transmite)
  ↓
ejecutar tool calls mediante tools
  ↓
la capacidad tools consulta approval si la tool lo declara
  ↓
registrar resultados en session
  ↓
continuar el turno hasta que no haya tool calls
```

El loop no conoce la implementación del proveedor LLM, no registra tools en un singleton global y no
accede a filesystem o shell sin declararlos. Los deltas de streaming (M1) son transporte: el loop
los reenvía como `run.delta` y apunta entero el mensaje final, que sigue siendo el único contenido
del transcript.

### Tools como efectos

Una tool pertenece al lifecycle del componente que la registra:

```ts
export const component: Component = {
  inject: ["tools", "fs"],
  provide: [],

  apply: async function* (ctx) {
    const remove = ctx.tools.register({
      name: "count_lines",
      description: "Counts lines in a workspace file",
      async execute(input) {
        const content = await ctx.fs.readTextFile((input as { path: string }).path)
        return { lines: content.split("\n").length }
      },
    })

    yield remove
  },
}
```

Al descargar el componente, la tool desaparece automáticamente del registro. El registro rechaza
nombres duplicados y la retirada es idempotente.

### Sesiones

Las sesiones pertenecen a Rorqual, no a Stroma. El almacenamiento es un `.jsonl` append-only con
registros de sesión, mensajes y resultados de tools, y registros `operation` con
`{ service, operation, reversibility }`. El log permite reconstruir el historial y auditar qué
operaciones mediadas ocurrieron; todavía no identifica qué fiber las ejecutó ni persiste las
solicitudes y resoluciones de aprobación.

El formato es **v6** y tiene migradores en memoria para v0–v3; las v4 y v5 se rechazan (D162). El
árbol `id`/`parentId` habilita fork, clone y ramas; el replay de sesiones grabadas protege el loop y
el formato; la auditoría de aprobaciones es durable (M4a/M4b); y el contexto se resuelve con un
servicio de prompt plugin-first (D127), uso de tokens por mensaje (D128), compactación con contrato
(D129) y escritura con guarda de versión (D130) y **MCP** (M12, D133–D136): cliente stdio/HTTP,
tools por sesión con aprobación por llamada y exposición diferida. La etapa 5 cerró también el
arranque con **M15** (D137–D140): lanzador host-free, modos `repl` y `serve`, y un arnés por runtime
con su bin; **D147** añadió después el modo `ask`, una consulta one-shot por terminal, y **M18**
(D179) el modo `web`, la API y el cliente en el mismo origen; **M19** (D180–D181) cerró su corte provisional con enlace de lanzamiento y cliente básico.
**M13 cerró los perfiles** (D141–D146): el home del harness como dato, el perfil como fuente de
selección con `Selection` v2 y composiciones registradas en código, incluida la rica
(`capabilities`: aprobación, `fs` escribible y extensiones). **M14 dejó el perfil como unidad de
despliegue**: registro del índice (M14.1, D148), validación del `intent` (M14.2, D118),
instanciación por sesión (M14.3, S1), instalación con aprobación durable (M14.6, D150), modo
`profile` (M14.7), descriptor (M14.8), retirada (M14.9) y formato `source`/`bundle` (M14.10); el
cierre (M14.14, D155) descartó el kit de conformidad y el cargador de desarrollo. **M16.1 retiró la
autoextensión de sesión** (D156–D163): no hay generación ni snapshot, y **M16.2** añadió el
despliegue desde el agente con aprobación por `(perfil, id@hash)` (D164–D167) sin volver a instalar
desde la sesión: la tool escribe en el perfil. **M17.1** sacó los comandos y la presentación del
bucle de la CLI (D174–D175): `commands` y `presenter` son servicios de raíz, `/help` se deriva de la
tabla y `RootOptions.plugins` admite componentes raíz; de su entrega (b), el streaming del texto en
vuelo (M17.2, D176), el color ANSI (M17.3, D177) y el formato por tool (M17.4, D178) están hechos, y
**M17b** (D263) cerró la cola de entrada y los comandos `/status` y `/approvals`, ordenados en el
plan archivado ([`m17b-plan.md`](m17b-plan.md)); `/export` se descartó. El markdown
y la edición del REPL se separaron a [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md). M11 (subagentes), M22 (markdown del cliente web)
y M24 (skills) están cerradas. La deuda viva se sigue en el
[backlog archivado](mejoras-pendientes.md) y en las notas de cada frente; no se repite aquí
para no derivar.

### Despliegue de extensiones

La extensión es **despliegue de perfil**, no una API del agente para mutar el runtime:

```text
1. El usuario —o el agente, con aprobación— pide una capacidad.
2. El artefacto se escribe como un único `mod.js` y se registra en el índice del perfil.
3. El índice declara su hash (`version`) y su `intent` (qué inyecta y qué provee).
4. La aprobación queda en `approvals.jsonl`, atada a `id@hash` y al perfil.
5. Cada sesión de ese perfil monta la declaración al nacer (S1).
6. El loader importa y reconcilia; el componente se activa cuando sus dependencias existen.
7. `POST /sessions/:id/reload` aplica el índice vigente a una sesión ya abierta.
```

El canal humano y de CI es `profile --install` / `profile --remove`, con confirmación por terminal.
El agente despliega con las tools `install_extension`/`remove_extension` (M16.2) y una aprobación
por `(perfil, id@hash)`: con `list_extensions` en la composición ordinaria y las de escritura en el
Creator (M16.4), que además construye con `build_extension` y recarga la sesión al cerrar el turno.
Cada artefacto es un único `mod.js`; los workers y el sandbox quedan fuera, y el artefacto cumple el
mismo contrato que un componente escrito a mano.

### Transportes

- **CLI:** interactiva, con sesiones, historial, cancelación, tools y aprobación.
- **HTTP/SSE:** API para sesiones y ejecuciones, stream de eventos con secuencia y reconexión.
- **Cliente web:** observación y operación; consume HTTP/SSE y no contiene lógica del agente.
- **WebSocket:** no se usa mientras SSE sea suficiente.

Los transportes no conocen la implementación del LLM ni las credenciales del proveedor. La
autenticación del transporte HTTP es un token Bearer que aporta el entrypoint; el servidor falla
cerrado si no se configura.

## Estado actual

| Área                  | Estado                                                                                              |
| --------------------- | --------------------------------------------------------------------------------------------------- |
| `@stroma/core`        | Context, efectos, dependencias, lifecycle reactivo, loader y eventos.                               |
| `@rorqual/harness`    | LLM, tools, sesiones, fs, web, shell, approval, extensiones y transportes.                          |
| Plataformas           | Deno, Node y Bun comparten el contrato de plataforma.                                               |
| Extensiones           | Despliegue de perfil (M14, M16): builder, Creator y recarga (M16.1–M16.4, D173).                    |
| Arranque              | Lanzador y arneses (M15, M18): modos `ask`, `profile`, `repl`, `serve` y `web`; un bin por runtime. |
| Contención            | Sandbox de procesos con `bwrap` en Linux (Fase 16, D233–D238); macOS en **P40** y Windows en **P37**. |
| Distribución          | Pendiente: publicación dual JSR + npm (**P10.6**); diez paquetes y catorce artefactos.              |
| Mejoras de harness    | M1–M24 y M17b; queda la propuesta de TUI, las notas de PTC/SDK y la deuda `P`.                     |
| Aislamiento lógico    | No implementado (`isolate`); cada sesión usa un árbol propio (**P8.4**).                            |
| Intercepción del core | No implementada (`intercept`); Rorqual resuelve la política en la capa de capacidades.              |

Verificación actual:

```bash
deno task test              # 1137 tests del harness, Stroma, lanzador y cliente web
deno task test:node         # la misma suite en Node
deno task test:platform:deno  # 26 comprobaciones del contrato
deno task test:platform:node  # 27 comprobaciones del contrato
deno task test:platform:bun   # 26 comprobaciones del contrato
deno task test:modes:deno     # 20 del contrato de modos (Node y Bun: 20 cada uno)
deno task verify            # type-check + no-host + todas las suites
```

La suite completa bajo Bun sigue pendiente porque sus tests importan `@std/assert` (JSR) y Bun no lo
resuelve sin publicar. El contrato de plataforma de Bun sí se ejecuta con `bun:test`. El runner de
la suite en Node necesita `deno` en `PATH` para leer el grafo de módulos (**P10.3**): es una
limitación del tooling actual, no del modelo.

## Qué demuestra el diseño

Estas son las ventajas que el proyecto quiere poder enseñar, con la evidencia que ya existe y lo que
falta para que sean demostraciones de producto.

| Ventaja                                              | Evidencia actual                                                 | Falta                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------- |
| Un efecto se revierte con su dueño                   | `examples/hello.ts`; tests de efectos y lifecycle.               | Un demo de cara al usuario que lo explique.              |
| Una tool desaparece al retirar su fiber              | `deno task smoke:deployment`; tests del registro de tools.       | Un caso con varias tools y un fallo de teardown.         |
| Sustituir un proveedor recarga a sus consumidores    | Tests de dependencias y lifecycle del núcleo.                    | Un demo de harness que cambie `llm` o `session` en vivo. |
| Un componente generado cumple el mismo contrato      | `deno task smoke:deployment`; tests de extensiones.              | Un flujo de agente completo, con replay.                 |
| La composición converge sin reiniciar lo no afectado | Tests del loader y `examples/loader.ts`.                         | Un cambio por lotes con varios proveedores.              |
| El mismo núcleo corre en varias plataformas          | `deno task test:node`; ejemplos de Deno, Node y Bun.             | Distribución npm y suite completa en Bun.                |
| La auditoría clasifica las operaciones               | Registros `operation` y `approval`; replay; reglas persistentes. | Identidad de fiber y auditoría visible en el cliente.    |

La conclusión honesta es que **el modelo ya se puede demostrar en el núcleo y en el harness
mínimo**, pero todavía no en un producto de uso diario. El siguiente ciclo de mejoras existe para
cerrar esa distancia sin abandonar las propiedades que hacen distinto al proyecto.

## Próximos pasos

El orden histórico de etapas está en el backlog archivado
([`mejoras-pendientes.md`](mejoras-pendientes.md)); no es el estado vigente. El
trabajo abierto se reparte en dos frentes separados: [`../ptc.md`](../ptc.md) (modo código/PTC, cinco
preguntas abiertas) y [`../sdk.md`](../sdk.md) (SDK de integración, junto con P10.6); la propuesta de TUI
vive en [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md). La tabla siguiente resume ese orden histórico:

| Etapa | Mejoras                                    | Resultado                                                                    |
| ----- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| 0     | Replay (M7)                                | Red de seguridad para tocar formato y loop.                                  |
| 1     | Sesión (M2)                                | Versión, migración y árbol de sesión en un solo cambio.                      |
| 2     | Confianza (M3, M4, M5)                     | Modos de ejecución, auditoría durable y reglas persistentes.                 |
| 3     | Conversación (M1, M6)                      | Streaming y una vista de sesión para los transportes. Hecha.                 |
| 4     | Contexto (M8, M9)                          | System prompt, instrucciones, tokens y compactación. Hecha.                  |
| 5     | Capacidades (M10, M12, M15, M13, M14, M11) | Escritura, MCP, arranque, perfiles, artefactos y subagentes (hechos).        |
| 6     | Superficie (M17)                           | Comandos y presentación fuera del bucle; M17.1–M17.4 y M17b (S1–S2) hechas.  |
| 7     | Editores (M21)                             | ACP v1 sobre `stdin`/`stdout`, con tools, diffs y permisos. Hecha.           |

Las etapas 2, 3 y 4 están cerradas (D120–D129): replay, sesión versionada, auditoría durable, reglas
persistentes, contrato de modos, streaming, vista de sesión y contexto plugin-first (prompt, tokens
y compactación). La etapa 5 está avanzada: M10 (D130) cerró la escritura con guarda de versión, M12
(D133–D136) el cliente MCP, M15 (D137–D140) el lanzador y los modos y M13 (D141–D146) el home, los
perfiles y las composiciones registradas; D147 añadió el modo `ask`, que responde una consulta sin
crear sesión. M14 dejó el perfil como unidad de despliegue y **M16.1 retiró la autoextensión de
sesión** (D156–D163): el formato de sesión es v6, la cabecera graba `profile` como metadata,
`POST /sessions/:id/reload` remonta el índice vigente y no hay generación ni snapshot que
reproducir. El cierre (M14.14, D155) descartó el kit de conformidad y el cargador de desarrollo: el
ciclo real es instalar con `profile --install` o desde el agente y recargar; el lazo completo
—builder, tarjeta por hash, instalación, recarga y uso— quedó cerrado en M16.4 y la Fase 14 se cerró
con D173 y **M17.1** extrajo los comandos y la presentación del bucle (D174–D175), con M17.2–M17.4
hechas; **M17b** (D263) cerró la cola de entrada y los comandos `/status` y `/approvals` en el
plan archivado ([`m17b-plan.md`](m17b-plan.md)) y la
edición/markdown en [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md). M11 (subagentes) y M21 (ACP) están
cerradas; quedan las notas de [`../ptc.md`](../ptc.md) y [`../sdk.md`](../sdk.md) y la deuda de cada ficha.
La contención de procesos está **cerrada para Linux** (Fase 16, D233–D238); macOS sigue en **P40** y
Windows en **P37**, y la postura de hoy está en [`../confianza.md`](../../dev-docs/confianza.md). Un perfil es
**despliegue**, no una capacidad: elige entre composiciones que el código registra y fija opciones
que ellas declaran.

En paralelo, la distribución npm (**P10.6**) es la condición para que el proyecto se pueda consumir
fuera del workspace. No cambia el modelo, pero sí decide si Rorqual es una librería o solo un
repositorio; el cliente de integración se discute en [`../sdk.md`](../sdk.md).

## No objetivos

- Portar todo Cordis o mantener compatibilidad con su API.
- Portar todo DeepSeek Harness.
- Construir una plataforma distribuida o un plano de ejecución para Workers.
- Garantizar rollback de emisiones externas irreversibles.
- Implementar un sandbox de seguridad dentro del núcleo.
- Aislar completamente cada componente dentro del mismo isolate.
- Crear un registro global de componentes o un gestor de paquetes.
- Mantener todas las capacidades en todas las plataformas.
- Implementar HMR transaccional o migración automática de estado entre versiones.
- Ser un producto de agente completo antes de estabilizar la composición.

## Invariantes y verificación

Los invariantes se prueban como propiedades del modelo, no solo como resultados de funciones
individuales. Los grupos **Efectos**, **Dependencias**, **Lifecycle**, **Confinamiento** y
**Loader** pertenecen a Stroma. El grupo **Harness** pertenece a Rorqual y usa su API pública.

### Efectos

- Cada efecto instalado devuelve un inverso.
- Los inversos se ejecutan en LIFO.
- Un disposer es idempotente.
- Una carga parcial revierte solo las etapas completadas.
- Un cambio de epoch no ejecuta inversos de etapas que no ocurrieron.
- Los errores de teardown se recolectan sin omitir inversos posteriores.
- Un disposer puede instalar efectos nuevos sin corromper el orden.
- Tras el teardown, el acumulador queda vacío.
- Descargar un componente no ejecuta inversos de otro.

### Dependencias

- Un componente no se activa con dependencias requeridas ausentes.
- Una dependencia perdida provoca desactivación.
- Un cambio de proveedor provoca reload del consumidor afectado.
- Una dependencia sigue disponible durante el teardown del consumidor.
- El proveedor se retira después de sus consumidores requeridos.
- Un ciclo requerido permanece `PENDING` y produce diagnóstico.
- Una key `optional` no provoca recarga por sí sola.

### Lifecycle

- Una fiber tiene un único escritor de lifecycle.
- Dos transiciones de la misma fiber nunca se ejecutan concurrentemente.
- Un cambio de epoch durante una transición se procesa por encadenamiento o detención del drenaje.
- La espera sobre la transición en vuelo reproduce el mismo orden en los tests.
- Un consumidor fallido se asienta y no bloquea indefinidamente al proveedor.
- El teardown es idempotente.
- Dos composiciones con el mismo conjunto de proveedores convergen al mismo estado quiescente,
  independientemente del orden de llegada.

### Confinamiento

- Un componente no puede publicar una key que no declara.
- Un componente no puede leer una key fuera de su cadena de fibers.
- Un componente inactivo no accede a una dependencia declarada.
- `ctx.set` solo alcanza keys publicadas por la propia fiber.

### Loader

- La configuración final determina la composición quiescente.
- Reconciliar un cambio no reinicia componentes no afectados.
- Un lote de cambios converge con una sola transición por fiber afectada.
- Una entrada deshabilitada no mantiene efectos activos.
- Un fallo de importación conserva la composición anterior.
- Reemplazar una entrada no descarga físicamente el módulo.

### Portabilidad

- El núcleo y el harness no nombran plataformas (`deno task check:no-host`).
- Cada plataforma satisface el contrato compartido con su runner.
- Una capacidad no disponible falla cerrado, no se emula en silencio.
- Un componente no depende de un default de plataforma.

### Harness

- El agent loop no depende de una implementación concreta de LLM.
- Una tool desaparece del registro al descargar el componente que la instaló.
- Los transportes no implementan su propia variante del agent loop.
- Un componente generado pasa por el mismo loader y los mismos contratos que uno manual.
- La sesión conserva el historial y los registros de operaciones, y el replay podrá reproducirlo.

## Resultado esperado

Stroma no pretende ser un framework de plugins ni un port completo de Cordis. Pretende ser una
implementación pequeña, estudiable y comprobable de un modelo de composición espaciotemporal, con un
núcleo que no depende de ninguna plataforma y una suite que hace explícitas sus garantías.

Rorqual es la primera aplicación de ese modelo y la prueba de que sirve para construir un harness de
agentes que cambia mientras corre: un agente que instala una tool, la usa y la retira; un proveedor
que se sustituye sin reiniciar el proceso; un store de extensiones que registra qué componentes se
instalaron; un componente generado que pasa por el mismo loader que uno escrito a mano.

La visión final es una arquitectura de dos capas relacionadas por una dependencia unidireccional:
**Stroma** define el runtime reusable de composición espaciotemporal y **Rorqual** proporciona el
dominio de agentes sobre esas reglas. Ninguna plataforma es el centro; el centro es la composición.
