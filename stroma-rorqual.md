# Stroma and Rorqual

## Resumen

Stroma es un runtime agnóstico de host para composición espaciotemporal basado en el paradigma
presentado en el paper de Cordis. Rorqual es un harness de agentes construido sobre Stroma.

> **Revisión de portabilidad (21 de octubre de 2026).** «Deno-native» dejó de ser la postura del
> proyecto. El núcleo no nombra ningún host y cada runtime implementa sus puertos en un paquete de
> plataforma. Deno sigue siendo el **runtime de desarrollo y de referencia** —los tests se escriben
> con `Deno.test`—, pero ya no define los contratos, la composición ni la distribución. El análisis
> y las fases están en [`docs/stroma-portabilidad.md`](docs/stroma-portabilidad.md).

El proyecto tendrá dos capas separadas:

```text
Stroma composition runtime
  Context
  revertible effects
  reactive coeffects
  components and fibers
  lifecycle orchestration
  declarative loader

Rorqual agent harness
  LLM
  tools
  sessions
  filesystem
  web
  shell
  approval
  subagents
  agent self-extension
```

La capa inferior definirá cómo se componen, activan, desactivan y reemplazan componentes dinámicos.
La capa superior utilizará esas primitivas para construir un harness de agentes.

Cada capa será un paquete separado dentro de un mismo workspace: `stroma/` contiene el runtime
y puede usarse de forma independiente; `rorqual/` contiene el harness y el agente, e importa Stroma
como librería. La dependencia es unidireccional: Stroma nunca importa Rorqual. Los paquetes de
plataforma (`platforms/`) dependen del harness y del núcleo, nunca al revés.

El agente podrá generar nuevos componentes TypeScript durante una sesión, pero esos componentes no
tendrán privilegios especiales. Deberán cumplir los mismos contratos de dependencias, provisiones,
efectos y ciclo de vida que cualquier componente escrito manualmente.

## Tesis

La composición dinámica de un sistema de agentes requiere resolver dos problemas independientes:

1. **Composición temporal**: un componente debe poder retirarse y revertir los efectos que instaló.
2. **Composición espacial**: un componente debe declarar sus dependencias y reaccionar cuando esas
   dependencias aparecen, desaparecen o cambian de proveedor.

El runtime resolverá ambos problemas mediante un `Context` único:

```text
effects + coeffects + lifecycle + capabilities
                         ↓
                      Context
```

Todo efecto y toda dependencia relevante deberán pasar por ese Context. Esto permite atribuir las
modificaciones a la fiber responsable, acumular sus inversos, controlar el acceso a capacidades y
reaccionar ante cambios en la composición.

## Relación con Cordis

El proyecto seguirá los conceptos del paper, pero no intentará portar todo Cordis ni reproducir su
implementación original. El paquete **Stroma** se corresponde con el núcleo de Cordis; **Rorqual**
se construye sobre Stroma, no sobre Cordis.

La implementación Deno debe conservar estos elementos fundamentales:

- Efectos revertibles.
- Iteradores de efectos para cargas por etapas.
- Coefectos reactivos.
- Contexto unificado.
- Componentes con dependencias y provisiones.
- Fibers como instancias vivas de componentes.
- Activación y desactivación reactivas.
- Teardown ordenado entre consumidores y proveedores.
- Contextos derivados para aislamiento.
- Mediación de acceso a dependencias.
- Loader declarativo y reconciliación.

No se implementarán inicialmente todos los resultados formales del paper como un verificador
automático. Las garantías dependerán de contratos de runtime, tipos, invariantes y tests. La
responsabilidad del proveedor de declarar inversos correctos y operaciones independientes seguirá
siendo explícita.

## Objetivos

- Construir un runtime de composición dinámica agnóstico de host y TypeScript.
- Implementar el modelo de efectos revertibles y coefectos reactivos del paper.
- Mantener separadas las definiciones de componentes y sus instancias en ejecución.
- Permitir activar, desactivar y reemplazar componentes sin reiniciar el proceso.
- Hacer que las dependencias sean declarativas y estén mediadas por el Context.
- Mantener una composición válida cuando los proveedores aparecen, desaparecen o cambian.
- Construir un harness de agentes como una aplicación de ese runtime.
- Permitir que el agente genere nuevos componentes durante una sesión.
- Registrar sesiones, cambios de composición y acciones importantes.
- Usar estándares web siempre que sea posible; las APIs del host solo en los paquetes de plataforma.
- Mantener el núcleo pequeño, estudiable y extensible.

## No objetivos iniciales

- Portar todo DeepSeek Harness.
- Portar todo Cordis o mantener compatibilidad con su API.
- Construir una plataforma distribuida.
- Resolver automáticamente la reversibilidad de efectos arbitrarios.
- Aislar completamente cada componente dentro del mismo isolate.
- Crear un registry global de componentes.
- Implementar un sistema completo de bundles y lockfiles.
- ~~Soportar múltiples runtimes además de Deno.~~ **Revertido el 21 de octubre de 2026:** la
  portabilidad multi-runtime pasó a ser un objetivo. Deno sigue siendo el runtime de desarrollo y de
  referencia, pero el núcleo no depende de él; ver
  [`docs/stroma-portabilidad.md`](docs/stroma-portabilidad.md).
- Implementar una Web UI completa desde el inicio.
- Garantizar rollback de emisiones externas irreversibles.
- Implementar migración automática del estado interno de una versión de componente.

El runtime inicial asumirá que los componentes ejecutados en el mismo proceso son código confiable.
La seguridad de componentes no confiables requerirá una frontera posterior, como workers,
subprocesses, WebAssembly o un sandbox externo.

## Principios de diseño

### Agnóstico del host

El proyecto debe preferir:

- TypeScript y módulos ESM.
- `fetch` y Web Streams.
- `URL` y Web Crypto.
- `WebSocket` cuando sea necesario.
- APIs estándar de ECMAScript y Web en el núcleo y en el harness.

Las APIs del host (`Deno.*`, `node:*`, `Bun.*`, `cloudflare:*`) viven **solo** en los paquetes de
plataforma, nunca en `@stroma/core` ni en `@rorqual/harness`. Deno es el runtime de desarrollo y de
referencia: los tests se escriben con `Deno.test`, pero el código publicado no depende de él. La
composición elige la plataforma de forma explícita; no hay detección por globals.

`deno task check:no-host` —nombre histórico `check:no-deno`— comprueba la dirección de la
dependencia: el núcleo y el harness no nombran ningún host.

### El Context como frontera

Un componente no debe depender directamente de globals del host ni de la implementación interna del
agent loop. Debe recibir un contexto que medie:

- Lectura de dependencias.
- Publicación de capacidades.
- Mutaciones rastreables.
- Registro de listeners y recursos.
- Creación de componentes hijos.
- Políticas e intercepciones.

Un componente que alcance objetos externos mediante globals, closures compartidos o estado global
escapa al modelo de confinamiento y puede filtrar efectos fuera de su lifecycle.

### Efecto junto con inverso

Cada mutación mediada por el Context produce su operación inversa en el mismo lugar donde se
realiza, y el runtime la atribuye automáticamente a la fiber que ejecuta el código.

En Cordis, toda operación mutadora del Context (`provide`, `accessor`, `mixin`, `plugin`, `effect` y
las operaciones de servicio construidas sobre ellas) se registra internamente mediante
`ctx.fiber.effect(...)`. El autor no envuelve manualmente cada operación: la atribución es
automática.

**Regla explícita: toda operación mutadora del Context se atribuye a la fiber actual sin envoltorio
manual.**

`ctx.effect` existe para efectos atómicos que el autor construye a mano (por ejemplo, envolver una
API externa que no pasa por el Context). No es la forma normal de registrar una mutación del
Context.

```ts
ctx.effect(() => {
  const dispose = subscriptionToSomethingExternal()
  return () => dispose()
})
```

El runtime compone los inversos en orden LIFO. El autor solo debe proporcionar los inversos de los
efectos atómicos; la composición de efectos existentes no debería requerir escribir manualmente un
cleanup global.

### Dependencias declarativas

Las dependencias deben formar parte del contrato del componente, no ser únicamente convenciones
documentales.

```ts
const component = {
  inject: ["fs", "tools"],
  provide: ["line-counter"],
  apply(ctx) {
    // Solo puede acceder a fs y tools declarados.
  },
}
```

Un componente se activa únicamente cuando todas sus dependencias están satisfechas. Si una
dependencia desaparece, el componente se desactiva. Si el proveedor cambia, el componente se
descarga y vuelve a activarse contra la nueva resolución.

### Sin privilegios especiales para la autoextensión

Un componente generado por el agente debe pasar por el mismo loader y la misma validación que un
componente manual.

La herramienta del agente que genere un componente no podrá:

- Escribir directamente en registros internos.
- Modificar fibers arbitrariamente.
- Saltarse dependencias.
- Acceder a servicios no declarados.
- Evitar el teardown.

La autoextensión modifica la configuración declarativa o solicita una nueva instancia; no modifica
directamente el estado interno del runtime.

## Modelo del runtime

### Context

El Context es una entidad de primera clase que contiene o media:

- El árbol de contextos derivados.
- La tabla de dependencias disponibles.
- Los proveedores activos.
- El registro de fibers.
- Los efectos pendientes de revertir.
- Las políticas de acceso.
- Los metadatos de intercepción.

Una interfaz conceptual inicial, fiel a Cordis, puede ser:

```ts
interface Context {
  readonly root: Context
  readonly fiber: Fiber

  get(name: string, strict?: boolean): unknown
  set(name: string, value: unknown): void
  provide(name: string, value: unknown, check?: () => boolean): Cleanup

  effect(setup: EffectSetup): Cleanup
  use(component: Component, config?: unknown): Fiber // ctx.plugin() en Cordis

  isolate(name: string, label?: symbol): Context
  intercept(name: string, config?: unknown): Context
}
```

No existirá un tipo `ComponentContext`. Igual que en Cordis, hay un único `Context`; el acceso
mediado a servicios (`ctx.fs`, `ctx.tools`) no es un segundo tipo ni una propiedad declarada, sino
un acceso resuelto por el handler del proxy del contexto. El proxy aplica las reglas de `inject`,
`provide` y estado activo de la fiber, y lanza error en accesos no declarados o inactivos.

La API final puede cambiar, pero todas las operaciones que modifiquen la composición deben estar
mediadas por el Context.

`use` (equivalente a `ctx.plugin` de Cordis) devuelve una `Fiber` antes de que esté activa: la
activación es asíncrona y ocurre cuando sus dependencias están satisfechas. Un componente no debe
asumir que sus dependencias están listas inmediatamente después de `use`; puede esperar el
asentamiento con `fiber.await()`.

### Acceso reflexivo y acceso mediado

Stroma tendrá dos niveles de acceso, implementados sobre un único `Context` (no sobre dos tipos):

- **Acceso reflexivo**: operaciones de infraestructura como `get`, `set`, `provide`, `effect` y
  `use`. Están disponibles en el objeto `Context`, pero su uso esperado es el runtime y los
  providers.
- **Acceso mediado**: las dependencias declaradas por la fiber (`ctx.fs`, `ctx.tools`), resueltas
  por el proxy del contexto contra el `store` interno de la fiber.

El proxy rechaza accesos no declarados o inactivos y no permite escribir keys fuera de `provide`. El
tipo no separa ambos niveles, igual que en Cordis; la separación es de disciplina y la aplica el
proxy.

Los ejemplos ergonómicos como `ctx.fs` o `ctx.tools` representan el acceso mediado. No son
propiedades globales del Context: son accesos derivados de `inject`.

### Concurrencia y transiciones encadenadas por fiber

Cada fiber tendrá un único escritor lógico para su lifecycle. Ninguna transición podrá modificar en
paralelo el estado de la fiber (el `store`, el epoch, los disposers o el acumulador de inversos).

Stroma seguirá el mecanismo de Cordis basado en **epoch** y **encadenamiento**:

- El **epoch** es la identidad de la resolución actual de dependencias: se calcula a partir de los
  proveedores inyectados. Cuando el epoch cambia, la fiber debe recargar o descargar.
- La fiber mantiene una única transición en vuelo (`inertia`). Si llega un cambio de epoch mientras
  hay una transición activa, no se inicia una segunda transición: al terminar la actual se re-evalúa
  el epoch y se encadena el reload o unload correspondiente.
- Un `AbortSignal` por fiber no forma parte de esta versión; la cancelación se expresa como cambio
  de epoch (ver más abajo).

```text
cambio de providers / dispose / reload
  ↓
recalcular epoch
  ↓
si hay transición en vuelo, encolar (no concurrir)
  ↓
un único ejecutor modifica la fiber
```

El runtime podrá ejecutar fibers distintas concurrentemente, pero las transiciones de una misma
fiber estarán serializadas.

Los tests podrán observar el asentamiento de una fiber de forma determinista esperando su transición
en vuelo (`fiber.await()`), sin necesidad de un scheduler sustituible.

### Cancelación asociada al lifecycle

En Cordis no existe un `AbortSignal` por fiber. La cancelación se expresa mediante un cambio de
epoch: mientras una carga se está drenando, el runtime comprueba el epoch antes de avanzar a la
siguiente etapa. Si el epoch cambió, deja de drenar el iterador y no ejecuta las etapas restantes.

```text
cambio de epoch
  ↓
el drenaje del iterator se detiene en el próximo boundary
  ↓
se conservan los inversos de las etapas completadas
  ↓
se encadena unload o reload
```

Detener el drenaje no elimina los inversos de efectos que ya se ejecutaron: esos efectos ya
ocurrieron y deben revertirse. Un `AbortSignal` por fiber se considerará como una adición futura si
surge una necesidad concreta de cancelación cooperativa.

### Dependencias y provisiones

Cada key representa una capacidad o interfaz del contexto. Las keys son nombres de string tipados
mediante un mapa único, siguiendo el patrón de Cordis. Ese mapa es el punto donde se separan Stroma
y Rorqual: Stroma define el mecanismo y un mapa base sin keys de dominio; cada provider de Rorqual
lo aumenta con su propia key y su tipo.

```ts
// Stroma: mapa base sin keys de dominio. Se amplía por declaration merging.
interface Services {}

type DependencyKey = keyof Services & string

interface Component {
  readonly inject: readonly DependencyKey[]
  readonly optional?: readonly DependencyKey[]
  readonly provide: readonly DependencyKey[]
  readonly apply: ComponentInstaller
}
```

```ts
// Rorqual: cada provider aumenta el mapa base con su key y su tipo.
declare module "@stroma/core" {
  interface Services {
    fs: FsService
    tools: ToolsService
    llm: LlmService
    session: SessionService
  }
}
```

`inject` y `provide` comparten esta fuente de verdad, de modo que productor y consumidor quedan
vinculados por el mismo nombre tipado y no por una convención documental. El mismo mapa tipa
`ctx.fs`, `ctx.tools`, etc. En una aplicación que use Stroma sin Rorqual, el mapa puede permanecer
vacío o aumentarse con las keys propias de esa aplicación.

`inject` declara lo que el componente consume.

`optional` declara capacidades que el componente puede utilizar si están disponibles, pero cuya
ausencia no impide la activación. La dependencia opcional debe resolverse como ausente de forma
explícita; no se modelará inicialmente una categoría adicional de dependencias `weak`.

`provide` declara las keys que el componente puede publicar.

La implementación inicial utilizará una política de proveedor único por key dentro de un namespace
lógico (ver `isolate`). Si una fiber intenta publicar una key ya provista, la inserción fallará de
forma atómica: la nueva fiber no se activará y no se aplicarán sus efectos parciales. No habrá
política implícita de `last-wins`.

Un reemplazo de provider será una operación explícita del loader o del orquestador: primero se
retira el provider anterior, se notifica a sus consumidores y, una vez que deja de proveer, se
permite activar el nuevo provider. La multiplexación de servicios mediante brokers podrá añadirse
después sin cambiar el modelo base. El reemplazo recarga a todos los consumidores afectados (como en
Cordis); para consumidores pesados como `llm` o `session`, la estrategia concreta (backend
conmutable bajo una key estable, brokers u otra) se decidirá durante la implementación de Fase 5,
sin imponer restricciones prematuras al modelo.

### Efectos

Un efecto aplica una transformación al Context y devuelve un inverso válido para el estado en el que
se aplicó.

```ts
type Cleanup = () => void | Promise<void>

type Effect = Cleanup

type EffectSetup = () =>
  | void
  | Effect
  | Promise<void | Effect>
```

Stroma deberá soportar también instalaciones por etapas mediante iteradores o una abstracción
equivalente:

```ts
type EffectIterator = AsyncIterable<Effect>
```

La forma canónica de un componente será devolver un `EffectIterator` desde `apply`. Stroma ejecutará
el iterator, acumulará los inversos y controlará su cancelación.

**Regla de orden (cierre del agujero):**

- La forma canónica es un único `EffectIterator` devuelto desde `apply`; ese iterator es la fuente
  de verdad de los efectos del componente.
- `ctx.effect` se usa para efectos atómicos anidados dentro de `apply`; sus inversos se acumulan en
  el mismo stack de la fiber.
- Los inversos se ejecutan en orden LIFO. Los inversos de un efecto anidado se ejecutan antes que el
  inverso del efecto que lo contiene, porque se registran después.
- No se admite mezclar "efectos devueltos por el iterator" y "efectos registrados con `ctx.effect`"
  fuera de esta regla: ambos van al mismo acumulador y se revierten estrictamente en orden inverso
  de registro.

Así no hay dos fuentes de efectos con orden indefinido, sino un único acumulador por fiber que se
revierte en LIFO.

```ts
type ComponentInstaller = (
  ctx: Context,
  config: unknown,
) => EffectIterator | Promise<EffectIterator>
```

Un componente que no necesite instalar efectos devolverá un iterator vacío. Las cargas parciales se
detendrán únicamente en boundaries entre iteraciones.

Esto permite:

- Ejecutar una carga en varias etapas.
- Cancelar entre etapas.
- Conservar únicamente los inversos de las etapas completadas.
- Revertir una carga parcial sin ejecutar operaciones que nunca ocurrieron.

Las mutaciones internas de un servicio (por ejemplo, registrar una tool en el registro de `tools`)
no son transformaciones del Context y el runtime no puede detectarlas automáticamente. Convención:
todo método mutador de un servicio devuelve un `Cleanup`, y el componente que lo invoca lo registra
como efecto (un `yield` en su iterator o un `ctx.effect`). La reversibilidad garantizada cubre las
transformaciones mediadas por el Context; el estado interno de un servicio depende de que el
provider y el consumidor respeten esta convención.

### Fiber

Una fiber es una instancia viva de un componente.

```ts
interface Fiber {
  readonly uid: string | null
  readonly parent?: Fiber
  readonly component: Component
  readonly ctx: Context
  readonly inject: readonly DependencyKey[]
  readonly optional: readonly DependencyKey[]
  readonly provide: readonly DependencyKey[]

  readonly state: FiberState

  await(): Promise<Fiber>
  restart(): Promise<void>
  update(config: unknown): Promise<void>
  dispose(): Promise<void>
}
```

La resolución de dependencias (epoch) y el `store` interno son detalles de implementación, no parte
de la API pública, igual que en Cordis. `dispose()` corresponde a la retirada administrativa (la
fiber pasa a `DISPOSED`).

Estados, siguiendo Cordis:

```text
PENDING
LOADING
ACTIVE
UNLOADING
FAILED
DISPOSED
```

El estado `DISPOSED` (fiber retirada, `uid === null`) y la eliminación física de la fiber deben
distinguirse del estado de lifecycle. Una fiber puede estar retirada y seguir existiendo
temporalmente mientras sus dependientes terminan el teardown.

### Ciclo de vida reactivo

La fiber distingue, internamente, entre la resolución de dependencias objetivo (epoch) y el `store`
con el que se activó realmente. Estas dos vistas son el equivalente al epoch y al store de Cordis;
no forman parte de la API pública.

Una fiber se activa cuando su epoch deja de ser inactivo. Si el epoch cambia durante la carga, el
executor de la fiber deja de drenar el iterator (cancelación por epoch), conserva solamente los
inversos de las etapas completadas y encadena el unload o reload correspondiente.

Una fiber se descarga cuando:

- Es retirada administrativamente (`dispose`).
- Pierde una dependencia.
- Cambia alguno de sus proveedores (cambia el epoch).
- Su contexto padre se descarga.

El proveedor debe dejar de estar disponible para nuevas activaciones antes de ejecutar sus propios
inversos. Debe esperar a que los consumidores que todavía dependen de él terminen su teardown (en
Cordis, el disposer de `provide` espera a los consumidores antes de borrar su propio store).

Un consumidor que falla durante su teardown se considera `FAILED` cuando su transición ya no tiene
trabajo pendiente. El proveedor no debe quedar bloqueado indefinidamente por ese error: debe esperar
a que el consumidor alcance un estado de teardown settled, registrar el error y continuar su propia
descarga.

### Estados de transición y errores

Las transiciones serán serializadas por el executor de la fiber. Una transición fallida no podrá
dejar la fiber declarada como `ACTIVE` si su `store` no coincide con los efectos realmente
instalados.

Los inversos se ejecutarán todos aunque uno falle. Los errores se recolectarán y se publicarán
mediante un resultado de teardown y un evento de lifecycle:

```ts
interface TeardownResult {
  readonly errors: readonly unknown[]
  readonly settled: boolean
}
```

Un error de cleanup no deshará la historia de efectos completados ni se ocultará como un error de
activación. La fiber quedará `PENDING` si el teardown se asentó con errores recuperables, o `FAILED`
si el runtime no puede establecer un estado consistente.

## Confinamiento y acceso

Stroma debe limitar un componente a sus dependencias declaradas.

El acceso mediado tendrá tres resultados conceptuales:

```text
dependencia declarada y activa
  -> devolver el valor resuelto

dependencia declarada pero no activa
  -> error de acceso inactivo

dependencia no declarada
  -> error de acceso no declarado
```

La resolución debe usar el `store` interno de la fiber, no solamente el store global. De esta forma,
un consumidor que está ejecutando su teardown puede seguir leyendo la dependencia contra la que fue
activado mientras su cleanup termina.

Stroma debe distinguir entre:

- `get` reflexivo de bajo nivel, útil para la infraestructura.
- Acceso mediado por el proxy del contexto, que aplica las reglas de `inject` y lifecycle.

## Reversibilidad y límites del sistema

El proyecto no prometerá rollback universal.

### Efectos reversibles

Son operaciones que el runtime controla y puede restaurar:

- Registrar y retirar una herramienta.
- Publicar y retirar una dependencia.
- Añadir y quitar un listener.
- Crear y cerrar un timer administrado.
- Registrar y detener un worker propio.
- Crear y terminar un subprocess controlado.
- Abrir y cerrar un recurso cuya propiedad sea exclusiva del componente.

### Efectos compensables

Son operaciones cuyo estado puede aproximarse mediante una operación posterior:

- Crear un archivo y eliminarlo.
- Crear un registro y marcarlo eliminado.
- Reservar una cuota y liberarla.
- Modificar un recurso con una operación de compensación.

La compensación debe declararse como tal y no debe presentarse como una inversa exacta.

### Emisiones irreversibles

Son operaciones cuyos efectos pueden ser observados o modificados externamente:

- Enviar un mensaje.
- Hacer una petición que modifica un sistema remoto.
- Publicar un evento fuera del runtime.
- Ejecutar una transacción externa sin rollback.

Estas operaciones estarán fuera del límite de reversibilidad, salvo que un provider específico
ofrezca garantías adicionales.

## Capa Agent Harness

Rorqual será una aplicación de Stroma. El LLM, las tools, las sesiones y las políticas serán
componentes y capacidades, no mecanismos especiales del núcleo.

### Capacidades iniciales

| Key        | Responsabilidad                                            |
| ---------- | ---------------------------------------------------------- |
| `llm`      | Solicitudes, streaming, cancelación y metadatos del modelo |
| `tools`    | Registro, descripción y ejecución de herramientas          |
| `session`  | Eventos durables, historial y replay básico                |
| `fs`       | Operaciones de filesystem limitadas por roots y policy     |
| `web`      | HTTP, límites de red y auditoría                           |
| `shell`    | Procesos externos con aprobación y límites                 |
| `approval` | Autorización humana o automática                           |
| `subagent` | Creación y coordinación de agentes hijos                   |

Estas capacidades serán providers normales. Por ejemplo, el agent loop consumirá `llm`, `tools` y
`session`, pero no conocerá cómo se implementan.

### Composición plugin-first

Las capacidades, los servicios de coordinación y los transportes interactivos se implementarán como
componentes de Stroma. No habrá un `HarnessRuntime` monolítico paralelo al runtime de composición.

El bootstrap de la aplicación solo creará el Context raíz, cargará la configuración y utilizará
`ctx.use()` para instalar la composición inicial. Todo lo que posea lifecycle, dependencias, recursos
externos, listeners o configuración dinámica deberá ser un componente o provider:

```text
Context raíz
  ├── llm provider
  ├── tools provider
  ├── session-store component
  ├── run-manager component
  ├── events component
  ├── approval component
  ├── agent component
  ├── CLI component
  └── HTTP/SSE component
```

`SessionManager` y `HarnessRuntime` pueden permanecer como nombres conceptuales de servicios, pero no
como clases que posean directamente toda la aplicación. El `session-store` publicará las operaciones
de sesiones y creará contextos derivados; el `run-manager` coordinará ejecuciones, locks y
cancelación; los transportes consumirán esos servicios mediante `inject`.

Una sesión podrá representarse como un contexto derivado con su propia sesión y agent fiber:

```text
root context
  ├── session A context ── session A + agent A
  └── session B context ── session B + agent B
```

La CLI, HTTP/SSE y Web no implementarán variantes del agent loop. Convertirán entradas externas en
llamadas a los servicios mediados y observarán eventos comunes. El cliente Web será externo; el
servidor de assets, si se necesita, será otro componente.

### Agent loop

El loop será un componente consumidor de capacidades:

```text
recibir mensaje
  ↓
leer session y construir el contexto del modelo
  ↓
solicitar respuesta mediante llm
  ↓
ejecutar tool calls mediante tools
  ↓
consultar approval cuando corresponda
  ↓
registrar resultados en session
  ↓
continuar el turno
```

El loop no deberá:

- Registrar tools en un singleton global.
- Conocer la implementación del proveedor LLM.
- Instanciar directamente capacidades externas.
- Acceder a filesystem o shell sin declararlos.
- Resolver manualmente la presencia o ausencia de providers.

### Tools como componentes o registros mediados

Las tools podrán registrarse mediante una capacidad `tools`, pero el registro deberá ser un efecto
del componente que las instala:

```ts
export const component: Component = {
  inject: ["tools", "fs"],
  provide: [],

  apply(ctx) {
    return (async function* () {
      const remove = ctx.tools.register({
        name: "count_lines",
        description: "Counts lines in a workspace file",
        async execute(input, execution) {
          const content = await ctx.fs.readTextFile(input.path)
          return { lines: content.split("\n").length }
        },
      })

      yield () => remove()
    })()
  },
}
```

Al descargar el componente, la tool debe desaparecer automáticamente del registro.

### Sesiones

Las sesiones pertenecen a Rorqual, no al núcleo Stroma. El almacenamiento de sesiones será un provider
y la coordinación de sesiones será un componente; ambos podrán reemplazarse sin modificar el agent
loop.

La implementación inicial utilizará un log append-only JSONL con eventos como:

- Mensajes del usuario.
- Mensajes del asistente.
- Solicitudes y respuestas del LLM.
- Llamadas y resultados de tools.
- Errores y cancelaciones.
- Cambios de configuración relevantes.
- Inserción, activación, descarga y fallo de componentes.
- Generación y carga de componentes por el agente.

El log debe permitir reconstruir el historial que recibió el modelo y observar qué componentes
estaban activos durante cada operación.

Replay, fork, migraciones y SQLite para índices se implementarán después del log básico, sin
convertirlos en requisitos del núcleo de composición.

La observabilidad del lifecycle no dependerá solamente del log de Rorqual. Stroma expondrá eventos
de lifecycle (como los eventos internos de Cordis) para observar inserción, activación, transición,
cancelación, teardown, fallo y reemplazo de fibers. Suscribirse a estos eventos será un efecto
mediado por el Context, igual que cualquier otra operación del runtime; así la propia observabilidad
cumple las reglas de composición. Estos eventos serán parte de los tests y podrán ser consumidos por
una capa de auditoría.

## Autoextensión del agente

La autoextensión será un flujo de generación de componentes, no una API especial para mutar el
runtime.

### Flujo

```text
1. El usuario solicita una capacidad.
2. El agente analiza las dependencias necesarias.
3. El agente genera un componente TypeScript.
4. El componente declara inject y provide.
5. El archivo se guarda en el workspace de componentes generados.
6. El agente añade o actualiza una entrada de configuración declarativa.
7. El loader importa y reconcilia la entrada.
8. Las dependencias determinan cuándo se activa.
9. El componente instala sus efectos mediante el Context.
10. El agente utiliza la capacidad publicada.
11. La sesión registra todo el proceso.
```

### Contrato inicial

```ts
interface CreateComponentInput {
  readonly id: string
  readonly purpose: string
  readonly inject: readonly string[]
  readonly provide: readonly string[]
  readonly files: Record<string, string>
}

interface CreateComponentResult {
  readonly entryId: string
  readonly path: string
  readonly state: "inactive" | "loading" | "active" | "failed"
  readonly errors: readonly string[]
}
```

La primera versión podrá restringir la generación a un directorio controlado y a un único módulo
`mod.ts`. No se requiere un paquete npm ni un workspace independiente.

Los componentes generados se ejecutarán inicialmente in-process y se considerarán código confiable,
igual que cualquier componente del workspace. `inject` limita el acceso mediado, pero no impide que
código in-process alcance globals del host; esa frontera no forma parte de Stroma (ver Seguridad).

## Loader declarativo

El loader mantendrá una configuración persistente que describe la composición deseada. La escritura
será atómica (por ejemplo, escribir un temporal y renombrar) o mediante un log append-only de
intención, para que el agente pueda modificar la configuración en vivo sin dejarla corrupta ante un
fallo. La configuración tendrá un formato versionado.

```ts
interface ComponentEntry {
  readonly id: string
  readonly url: string
  readonly config?: unknown
  readonly disabled?: boolean
  readonly isolate?: Record<string, true | string>
  readonly intercept?: Record<string, unknown>
}
```

El loader reconciliará las entradas con las fibers activas.

Cambios mínimos:

- `disabled`: descarga o reactiva la fiber.
- `url`: reemplaza el componente.
- `config`: entrega nueva configuración al componente o provoca reload.
- `isolate`: modifica el namespace lógico de las dependencias (individualmente por servicio).
- `intercept`: actualiza metadata de acceso sin forzar necesariamente un reload.
- `id`: cambia la identidad de reconciliación y reconstruye la entrada.

El loader debe preferir la operación menos disruptiva compatible con el cambio. Las dependencias
determinarán cuándo puede activarse el componente; el loader no deberá imponer un orden de carga
manual.

### Reemplazo de fibers y módulos

Stroma garantiza el reemplazo de una fiber y la reversión de los efectos vivos del componente. No
garantiza que Deno descargue físicamente el código del módulo anterior del proceso.

```text
fiber unload
  retirar efectos, dependencias y recursos

module unload
  liberar el código y su cache
```

Al reemplazar una URL, el loader podrá utilizar cache-busting mediante query parameters, pero esto
puede acumular módulos y memoria. La descarga física de módulos, HMR completo y migración automática
de estado quedan fuera de las garantías del MVP.

### Reconciliación segura

La reconciliación básica deberá ser transaccional respecto de las fibers y sus efectos, aunque no
implemente HMR transaccional de módulos:

- Una entrada que no puede importarse no debe destruir la fiber anterior.
- Una carga parcial debe revertir sus etapas completadas.
- Los componentes no afectados deben conservarse.
- Un lote de cambios debe converger al estado quiescente final; los componentes no afectados no se
  reinician.
- Un conflicto de provider debe fallar antes de publicar efectos.
- La configuración anterior debe poder mantenerse cuando la nueva configuración no alcanza un estado
  consistente.

### Carga remota

Las URLs remotas podrán admitirse como experimento, pero no serán el fundamento de la
reproducibilidad inicial. Se deberán considerar posteriormente:

- Versionado.
- Integridad.
- Cache.
- Lockfiles.
- Disponibilidad.
- Política de red.

Los componentes generados localmente y los componentes locales del workspace serán el camino
principal del MVP.

## Configuración e intercepción

El modelo de Cordis permite separar la capacidad de la política de uso.

Una policy puede restringir una dependencia sin modificar el provider ni el componente consumidor.

Ejemplos:

- Limitar `fs` a una raíz.
- Permitir solamente lectura.
- Limitar hosts accesibles mediante `web`.
- Exigir aprobación para `shell`.
- Restringir el número de procesos.
- Añadir auditoría a una tool.

La intercepción puede ser actualizada en el contexto sin necesariamente cambiar la satisfacción de
la dependencia. Esto permite modificar límites y metadata de uso sin provocar una recarga completa
cuando no sea necesario.

Stroma distinguirá entre cambios de metadata que pueden aplicarse en vivo y cambios que alteran la
capacidad observable:

- Auditoría, trazas o límites operacionales pueden actualizarse sin reload.
- Un cambio de autoridad debe aplicarse inmediatamente a operaciones futuras.
- Un cambio de identidad, interfaz o proveedor debe reevaluar la dependencia y puede requerir
  reload.

### Ciclos de dependencias

Un ciclo formado únicamente por dependencias requeridas no se resolverá mediante activación lazy.
Las fibers involucradas permanecerán `PENDING` y el runtime publicará un diagnóstico del ciclo.

La solución prevista es descomponer el ciclo mediante providers o componentes de integración. Las
dependencias opcionales pueden evitar algunos ciclos, pero no convertirán un ciclo requerido en una
composición válida.

## Seguridad

Stroma no implementa sandbox ni un sistema de permisos propio. El control de acceso del runtime es
el modelo de Cordis: `inject`/`provide`/`isolate`/`intercept`, es decir, confinamiento del acceso
mediado. Eso es control de capacidades, no aislamiento de ejecución.

### Límites del modelo

- **Permisos de Deno**: son una propiedad del proceso o worker, externa al modelo de composición.
  Stroma no los administra; si el proceso tiene un permiso, cualquier componente in-process puede
  usarlo.
- **Confinamiento**: `inject` limita qué dependencias puede leer un componente, `provide` qué keys
  puede publicar, `isolate` el namespace lógico y `intercept` la metadata de acceso. Esto no es una
  barrera frente a código hostil.
- **Ejecución no confiable**: un componente malicioso in-process puede alcanzar globals del host. El
  aislamiento real (workers, subprocesses, WebAssembly, sandbox externo) queda fuera de Stroma; si
  se necesita, será un componente o proceso aparte, no una característica del núcleo.

### Fuera del alcance del MVP

Por decisión de alcance, el runtime de Stroma no incorpora allowlists de imports ni gating de
aprobación. Rorqual, sobre su API pública, sí declara aprobación para las operaciones sensibles: la
autoextensión de la Fase 7 pide `extension.install` antes de escribir e importar código (D111). La
aprobación no es un sandbox: el componente generado se carga por el mismo loader y con los mismos
contratos que cualquier otro componente.

## Arquitectura propuesta

El proyecto se organiza como un workspace Deno con dos paquetes separados y de dependencia
unidireccional:

- **Stroma** (`stroma/`): el runtime de composición, equivalente al núcleo de Cordis. No conoce el
  dominio de agentes y puede usarse de forma independiente.
- **Rorqual** (`rorqual/`): el harness y el agente. Depende de Stroma como librería.

Stroma nunca importa código de Rorqual. Rorqual importa Stroma por su nombre de paquete dentro del
workspace (`@stroma/core`).

```text
stroma-rorqual/
  deno.json                      # workspace: ["./stroma", "./rorqual"]

  stroma/                        # paquete del runtime (independiente)
    deno.json                    # nombre y exports del runtime
    mod.ts
    src/
      runtime/
        context.ts
        fiber.ts
        registry.ts
        reflect.ts
        service.ts
        events.ts
        effect.ts
        utils.ts
        errors.ts
      loader/
        configuration.ts
        reconcile.ts
        import-component.ts
        normalize-component.ts
        generated-components.ts
    tests/
      runtime/
      lifecycle/
      dependencies/
      loader/

  rorqual/                       # paquete del harness y del agente
    deno.json                    # importa Stroma como dependencia
    mod.ts
    src/
      providers/
        llm/
        tools/
        filesystem/
        web/
        shell/
        session/
        approval/
        subagent/
      components/
        agent.ts
        events.ts
        session-store.ts
        run-manager.ts
        cli.ts
        http.ts
        sse.ts
        web-assets.ts
        approval.ts
        generated/
      bootstrap.ts
    tests/
      harness/
```

Frontera entre paquetes:

- `runtime/` y `loader/` pertenecen a Stroma: son el modelo de composición y no conocen `llm`,
  `tools`, `session` ni ninguna otra key del dominio de agentes.
- `providers/`, `components/` y `bootstrap.ts` pertenecen a Rorqual; los componentes de interfaz son
  plugins normales, no una capa paralela al runtime.
- Los tests de `runtime/`, `lifecycle/`, `dependencies/` y `loader/` prueban contratos de Stroma sin
  depender de Rorqual.
- El agente consume Stroma mediante su API pública, igual que cualquier otra aplicación.

Las keys del dominio (`llm`, `tools`, `session`, `fs`, `web`, `shell`, `approval`, `subagent`) no
forman parte del núcleo de Stroma. Stroma expone las interfaces base `Context`, `Events` y
`Services` como puntos de extensión, y cada provider de Rorqual las aumenta mediante _declaration
merging_ de TypeScript (el mismo mecanismo que usa Cordis). Así `ctx.llm` o `ctx.tools` existen en
los tipos de Rorqual sin que Stroma dependa del dominio.

La estructura es provisional. Los contratos de Stroma deben estabilizarse antes de ampliar la
cantidad de providers de Rorqual.

## Fases de implementación

Las fases 1 a 4 construyen el paquete **Stroma**; las fases 5 a 8 construyen el paquete **Rorqual**
sobre el runtime ya estabilizado.

### Fase 1: Context y efectos revertibles

- Crear el workspace Deno con los dos paquetes: `stroma` (runtime) y `rorqual` (harness).
- Implementar un Context raíz y contextos derivados por cadena de prototipos.
- Implementar `ctx.effect` con atribución automática a la fiber.
- Componer inversos en orden LIFO.
- Implementar el drenaje por etapas del `EffectIterator` y su cancelación por cambio de epoch.
- Probar efectos simples, anidados y parcialmente ejecutados.

### Fase 2: Dependencias y componentes

- Definir la interfaz `Services` tipada (fuente única de verdad).
- Implementar keys y tabla de dependencias.
- Implementar `inject` y `provide`.
- Implementar dependencias opcionales.
- Implementar `ctx.get` y `ctx.set`.
- Restringir `ctx.set` a las keys declaradas en `provide`.
- Definir conflictos de provider como errores atómicos.
- Implementar componentes y fibers.
- Implementar activación cuando las dependencias están satisfechas.
- Rechazar accesos no declarados.

### Fase 3: Lifecycle reactivo

- Implementar `PENDING`, `LOADING`, `ACTIVE`, `UNLOADING`, `FAILED` y `DISPOSED`.
- Implementar el epoch y el `store` interno de la fiber.
- Implementar el encadenamiento de transiciones (`inertia`) con un único escritor por fiber.
- Implementar la cancelación por cambio de epoch durante el drenaje.
- Detectar pérdida de dependencias.
- Detectar cambio de proveedor.
- Implementar descarga ordenada de consumidores antes de proveedores.
- Manejar cargas parciales, errores de teardown y transiciones encadenadas.
- Diagnosticar ciclos de dependencias requeridas.
- Congelar la API pública mínima del runtime al cerrar esta fase.

### Fase 4: Loader declarativo

- Definir `ComponentEntry`.
- Importar componentes locales.
- Normalizar formatos de módulo.
- Reconciliar entradas y fibers.
- Soportar enable, disable, reload y cambio de configuración.
- Implementar componentes hijos y contextos derivados.
- Mantener la configuración anterior ante fallos de importación o reconciliación.
- Reconciliar un lote de cambios calculando la composición final y dejando que el lifecycle converja
  una sola vez por fiber afectada (confluencia).
- Probar reconciliación con transiciones deterministas (`await` sobre el asentamiento de la fiber).

### Fase 5: Agent harness mínimo

- Implementar `llm`, `tools` y `session` como providers.
- Implementar el agent loop como consumidor.
- Ejecutar tool calls mediante la capacidad `tools`.
- Registrar mensajes, llamadas y resultados.
- Añadir cancelación y errores.

### Fase 5.1: Plugins interactivos locales

Esta fase compone los servicios interactivos sobre Stroma y entrega primero la CLI.

- Implementar el componente `session-store`, que crea contextos derivados por sesión.
- Implementar el componente `run-manager`, que coordina ejecuciones, locks y cancelación.
- Implementar el componente `events` para publicar eventos comunes de ejecución.
- Añadir `sessionId`, `runId`, estado de ejecución y lock por sesión.
- Rechazar ejecuciones concurrentes sobre una misma sesión hasta definir una política de concurrencia.
- Publicar eventos de ejecución: inicio, mensajes, tool calls, resultados, finalización, error y
  cancelación.
- Implementar cancelación por ejecución mediante `AbortController`.
- Añadir el plugin `cli` con `/new`, `/sessions`, `/use`, `/history`, `/cancel`, `/tools` y `/quit`.
- Persistir sesiones como log JSONL append-only básico y recuperar sesiones al iniciar. El
  single-writer entre procesos queda como deuda **P8.5** (`docs/development-log.md`).

La CLI será el primer transporte, pero no contendrá lógica específica del agent loop. Consumirá los
servicios publicados por los componentes de sesiones, ejecución y eventos.

La implementación entregada se aparta del modelo de contextos derivados: cada sesión usa hoy un árbol
`Context` propio, porque el aislamiento lógico por namespaces todavía no existe. La desviación, su
motivo y su camino de vuelta están registrados como **P8.4** (`docs/development-log.md`).

### Fase 5.2: API interactiva

- Añadir el plugin HTTP para exponer sesiones y ejecuciones. Publica el servicio `httpServer` —un
  registro de rutas con inverso y un despachador puro— y no inyecta `llm` ni conoce credenciales del
  proveedor.
- Implementar `POST /sessions`, `GET /sessions`, `GET /sessions/:id` y `DELETE /sessions/:id`.
- Implementar `POST /sessions/:id/messages` y `POST /sessions/:id/cancel`.
- Añadir el plugin SSE para exponer eventos mediante `GET /sessions/:id/events`.
- Mantener API keys y credenciales exclusivamente en el proceso del harness.
- Añadir límites de tamaño, autenticación inicial, errores HTTP estables y rate limiting básico.
- Reservar el canal y la ruta de respuesta del approval remoto; la capacidad llega en la Fase 6.

SSE será el transporte inicial de eventos servidor-cliente. WebSocket no será necesario hasta que la
interacción bidireccional, approval o streaming justifiquen su coste.

Este transporte hereda el contrato de eventos de la Fase 5.1 —un único canal `run.message`—. Para
exponerlo se resolvió **P8.6** en su mitad de backpressure y buffer de arranque: `publish` sigue
sincrónico para los observadores in-process y los transportes consumen `events.stream`, con backlog
y cola acotada, de modo que un cliente lento no bloquea al agent loop. Los modos de evento
(`parallel`/`serial`/`waterfall`) quedaban como **P8.8**, que approval e intercepción necesitan en la
Fase 6, y se resolvieron en la entrega 6.0 (**D86**). **P8.7** se resolvió con el lease de lectura
(`SessionRuns.acquireRead`) que el stream SSE toma mientras dura. **P8.5** sigue diferido mientras la
5.2 sea un proceso servidor único (`docs/development-log.md`, D62–D74).

### Fase 5.3: Cliente Web mínimo

- Implementar un cliente web externo que consuma la API HTTP y los eventos SSE.
- Mostrar sesiones, historial, estado de ejecución, tool calls y resultados.
- Permitir enviar mensajes y cancelar ejecuciones.
- Mostrar y resolver solicitudes de approval cuando exista esa capacidad.
- Mantener la lógica de composición y del agente exclusivamente en el servidor.

Esta fase no intenta construir una plataforma web completa; entrega una interfaz mínima de observación
y operación sobre el harness.

La implementación vive en `web/` —cliente estático, sin build ni dependencias— y en
`platforms/deno/examples/web.ts`, que sirve los assets desde otro origen; el cliente consume la
API con la allowlist CORS de D74. Las decisiones de la fase están registradas como D75–D85 y la deuda diferida
como P8.10–P8.12 (`docs/development-log.md`); la revisión, con los hallazgos F1–F7 y sus
correcciones, está en `docs/fase-5.3-revision.md`.

### Fase 6: Capacidades externas

- Implementar `fs` limitado por roots.
- Implementar `web` con límites de red.
- Implementar `shell` mediante `Deno.Command`.
- Implementar `approval` como componente normal del harness.
- Implementar los modos de evento (`parallel`, `serial`, `waterfall`) que approval e intercepción
  requieren (**P8.8**).
- Aplicar intercepción y metadata de configuración por servicio.
- Distinguir efectos reversibles, compensables e irreversibles.

El orden de las entregas y sus contratos están en `docs/fase-6-plan.md`: 6.0 (modos de evento y
registro de tools, **D86–D87**), 6.1 (`fs` de solo lectura, **D88–D89**), 6.2 (`approval`, **D90–D92**
confirmadas), 6.3 (`shell`, **D93** confirmada), 6.4 (`web`, **D94** confirmada) y 6.5 (intercepción,
metadata y reversibilidad, **D95–D96** confirmadas). La 6.0, la 6.1 y la 6.2 están implementadas y
revisadas —los hallazgos y correcciones de la 6.1 (F1–F10) están en `docs/fase-6.1-revision.md` y los
de la 6.2 (F1–F6, con las decisiones R1–R7) en `docs/fase-6.2-revision.md`—: la autorización vive en
el waterfall `tools.pre_execute` del registro de tools de la sesión (con un ámbito de hooks por
sesión), `approvalComponent` decide por clase de operación con fallo cerrado en
`ApprovalService.authorize` —la puerta que también usa una capacidad que autoriza fuera del seam—, y
la ruta HTTP reservada en la 5.2 resuelve solicitudes de un solo uso. La 6.3 está implementada y
revisada —los hallazgos F1–F4 y las decisiones R1–R5 están en `docs/fase-6.3-revision.md`, con la
corrección A1–A4 de la auditoría previa—: `shell` lanza procesos externos con allowlist de comandos,
roots de `cwd` (la misma política de rutas que `fs`, compartida en `capabilities/paths.ts`), plazo,
tope de salida y autorización obligatoria antes de arrancar, aplicada por la política de la sesión.
La **6.4** (`web`) está implementada y revisada con **D94** confirmada —los hallazgos F1–F2 y las
decisiones R1–R6 están en `docs/fase-6.4-revision.md`, con la corrección A1–A5 de la auditoría
previa—: allowlist de hosts, bloqueo de redes privadas —loopback, RFC1918, link-local, CGNAT,
multicast, reservado y sus equivalentes IPv6— y revalidación de host y política en cada salto de
redirect, con `fetch` y el resolvedor como puertos inyectables y autorización (`web.mutate`) solo en
los métodos que mutan. La **6.5** está implementada y revisada con **D95–D96** confirmadas —la
revisión, con A1 de la auditoría previa y F1–F4, está en `docs/fase-6.5-revision.md`—: política viva
por sesión —límites operacionales y la autoridad de `approval`, con el estado mutable nacido en cada
`apply` para que no cruce de sesión y con un cambio de identidad o proveedor rechazado—, metadata
`{ service, operation, reversibility }` emitida por un hook in-process y registrada como un registro
`operation` en el `.jsonl` de la sesión, y `tools.post_execute` como waterfall de intercepción del
resultado de una tool; las allowlists quedan fuera de la actualización viva (**P9.12**). Con ella
**cierra la Fase 6**. La deuda de la fase (P9.1–P9.6)
más la que abrieron esas entregas (**P9.7**: resolución por descriptor y puerto real de `fs`, ampliada
al `cwd` de `shell`; **P9.8**: propagación de bajas del registro raíz a los árboles de sesión;
**P9.9**: límites del proceso real —memoria de la salida y árbol de descendientes—; **P9.10**:
presupuesto y descarte de frames en el transporte; **P9.11**: ventana TOCTOU del DNS en `web`;
**P9.12**: allowlists no vivas) viven en el registro (`docs/development-log.md`).

### Fase 7: Autoextensión

- Añadir `create_component` como tool del agente.
- Validar el contrato `inject` y `provide`.
- Escribir componentes generados localmente.
- Añadir entradas declarativas.
- Importar y reconciliar componentes generados.
- Registrar errores de importación, carga y ejecución.
- Permitir utilizar la capacidad cuando la fiber esté `ACTIVE`.

_Implementación del MVP:_ un único `mod.js` por componente (D109), store por plataforma, aprobación
`extension.install`, índice append-only y las tools `create_component`, `remove_component` y
`list_components`. Workers queda fuera (D114). Ver
[`docs/fase-7-revision.md`](docs/fase-7-revision.md).

### Fase 8: Evolución posterior

Añadir solamente cuando exista una necesidad demostrada:

- Interceptores tipados.
- Namespaces de aislamiento lógico más finos (**P8.4**).
- Multiplexación mediante brokers.
- HMR transaccional.
- Componentes remotos.
- Workers/sandbox como componente o proceso separado.
- `AbortSignal` por fiber si la cancelación cooperativa lo necesita.
- Versionado y compatibilidad estructural de dependencias.
- Replay, fork y migraciones de sesiones.
- Migración de estado entre versiones de componentes.
- WebSocket completo cuando SSE no sea suficiente.
- API HTTP/WebSocket versionada y completa.

## Tests e invariantes

Stroma deberá probar propiedades del modelo, no solamente resultados de funciones individuales.

Los tests de lifecycle utilizarán providers controlados, puntos de fallo inyectables y espera
determinista sobre el asentamiento de cada fiber. Cuando aporte valor, se utilizarán tests basados
en propiedades para generar secuencias de activación, reemplazo, cancelación y teardown.

Los grupos **Efectos**, **Dependencias**, **Lifecycle y transiciones**, **Confinamiento** y
**Loader** pertenecen a Stroma. El grupo **Harness** pertenece a Rorqual y se apoya en la API
pública de Stroma.

### Efectos

- Cada efecto instalado devuelve un inverso.
- Los inversos se ejecutan en orden LIFO.
- Un disposer es idempotente.
- Un efecto parcialmente ejecutado revierte únicamente las etapas completadas.
- Un cambio de epoch no ejecuta inversos de etapas que no llegaron a completarse.
- Los errores de teardown se recolectan sin omitir inversos posteriores.
- Un disposer que lanza de forma síncrona o devuelve una promesa rechazada se registra y no impide
  los inversos siguientes.
- Un disposer puede registrar nuevos efectos sin corromper el orden de reversión (reentrancia).
- Tras el teardown, el acumulador de inversos de la fiber queda vacío (sin fugas).
- Descargar un componente no ejecuta inversos de otro componente.

### Dependencias

- Un componente no se activa con dependencias ausentes.
- Una dependencia perdida provoca desactivación.
- Un cambio de proveedor provoca reload del consumidor afectado.
- Una dependencia sigue disponible durante el teardown del consumidor.
- El proveedor se retira después de sus consumidores.
- Un ciclo de dependencias requeridas permanece `PENDING` (inactivo) y produce un diagnóstico.

### Lifecycle y transiciones

- Una fiber tiene un único escritor de lifecycle.
- Dos transiciones de una misma fiber nunca se ejecutan concurrentemente.
- Un cambio de epoch durante una transición se procesa mediante encadenamiento (o detención del
  drenaje).
- La espera sobre la transición en vuelo reproduce el mismo orden en los tests.
- Un consumidor fallido alcanza un estado settled y no bloquea indefinidamente al proveedor.
- El teardown de una fiber es idempotente.
- Dos composiciones que alcanzan el mismo conjunto de providers producen el mismo estado quiescente,
  independientemente del orden de llegada (confluencia).

### Confinamiento

- Un componente no puede leer una key no declarada.
- Un componente inactivo no puede acceder a una dependencia activa.
- Un componente solo puede publicar keys incluidas en `provide`.
- Las operaciones context-mediated no modifican recursos fuera de sus declaraciones.

### Loader

- La configuración final determina la composición quiescente.
- Reconciliar un cambio no reinicia componentes no afectados.
- Reconciliar un lote de cambios converge al estado quiescente con una sola transición por fiber
  afectada.
- Una entrada deshabilitada no mantiene efectos activos.
- Un fallo durante reload conserva la composición anterior cuando el provider lo permita.
- Reemplazar una entrada no implica descargar físicamente el módulo de Deno.

### Harness

- El agent loop no depende de un provider LLM específico.
- Una tool desaparece al descargar su componente.
- La sesión registra cambios de composición.
- Un componente generado cumple los mismos contratos y el mismo loader que un componente manual (sin
  privilegios especiales).

## Criterios de éxito del primer MVP

El MVP estará validado cuando pueda realizarse este flujo:

```text
1. Iniciar el runtime Deno.
2. Cargar providers básicos mediante configuración declarativa.
3. Activar un componente consumidor cuando sus dependencias estén disponibles.
4. Registrar una tool mediante un efecto revertible.
5. Ejecutar un turno del agente mediante llm, tools y session.
6. Desactivar el componente y retirar automáticamente la tool.
7. Sustituir un provider y observar el reload de sus consumidores.
8. Solicitar al agente una nueva capacidad.
9. Generar un componente TypeScript con inject y provide.
10. Añadirlo a la configuración declarativa.
11. Activarlo cuando sus dependencias estén satisfechas.
12. Utilizar la nueva capacidad.
13. Descargarlo sin reiniciar el proceso.
14. Registrar todo el flujo en la sesión.
```

## Resultado esperado

El resultado inicial no será una plataforma general de plugins ni un port completo de Cordis. Será
Stroma, una implementación agnóstica de host, pequeña y comprobable del modelo central del paper,
desarrollada y probada primero en Deno, junto con Rorqual como primera aplicación de ese runtime.

El código de extensión debería poder ser tan simple como:

```ts
export const component = {
  inject: ["tools", "fs"],
  provide: [],

  apply(ctx) {
    return (async function* () {
      const remove = ctx.tools.register(myTool(ctx.fs))
      yield () => remove()
    })()
  },
}
```

La simplicidad del ejemplo no debe ocultar las garantías del runtime:

- Las dependencias son declarativas.
- El acceso está mediado.
- La tool pertenece al lifecycle de la fiber.
- El efecto tiene un inverso.
- El componente puede ser retirado sin reiniciar el proceso.
- El agente puede producir el mismo tipo de componente durante una sesión.

La visión final es una arquitectura de dos paquetes Deno relacionados: **Stroma** (`stroma/`) define
el runtime reusable de composición espaciotemporal y **Rorqual** (`rorqual/`) proporciona el dominio
de agentes sobre esas reglas.
