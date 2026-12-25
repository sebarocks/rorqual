# Portabilidad de Stroma y Rorqual entre runtimes

## El runtime como capa externa, no como plugin del núcleo

**Fecha:** 19 de octubre de 2026. **Base:** `5203814`, 401 tests en verde. **Pregunta:** ¿se puede
tener compatibilidad con Deno, Node, Bun, Workers y otros runtimes sin convertir a Stroma en un
monstruo de abstracciones?

**Respuesta corta:** sí, y el código ya está mucho más cerca de lo que parece. Stroma no necesita un
plugin de Deno dentro del núcleo; necesita **no depender de Deno** y dejar que cada host aporte sus
puertos. La compatibilidad debe vivir en **paquetes de plataforma**, no en un
`if (typeof Deno !==
"undefined")` repartido por el runtime.

> **Estado a la fecha de la poda documental.** Las cifras de este análisis son las de su fecha (base
> `5203814`, 401 tests). Hoy la suite es **925** en Deno y en Node y los contratos de plataforma son
> **28/29/28**; las secciones de plan se leen como historia, no como estado vigente.

> **Decisión (21 de octubre de 2026): se abandona el Deno-first.** La portabilidad dejó de ser una
> cobertura opcional para ser la postura del proyecto. **Deno es el runtime de desarrollo y de
> referencia** —la suite y las herramientas se escriben ahí—, pero no el runtime del núcleo: ni
> Stroma ni Rorqual nombran un host, y cada runtime implementa sus puertos en un paquete de
> plataforma. La compatibilidad se mantiene con el contrato compartido y las suites nativas de cada
> plataforma (sección 11), no con detección de globals ni con un default de Deno.

---

## 1. Qué quedó archivado de esa discusión

No encontré un acta, un ADR ni una entrada del registro de desarrollo que documente la discusión
como decisión cerrada. Lo que sí está archivado son los dos principios que la enmarcan, en la tesis,
hoy también archivada ([`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md)):

1. **El Context como frontera.** “Un componente no debe depender directamente de globals del host ni
   de la implementación interna del agent loop”
   ([`tesis-stroma-rorqual.md:135-145`](archive/tesis-stroma-rorqual.md#L136-L143)). Esa frase es la
   semilla de la idea: si el componente no toca globals, el host puede cambiar.
2. **La compatibilidad con Node detrás de providers opcionales.** “La compatibilidad con Node podrá
   existir detrás de providers opcionales, pero no definirá los contratos centrales del runtime”
   ([`tesis-stroma-rorqual.md:121-133`](archive/tesis-stroma-rorqual.md#L121-L133)). Es exactamente
   la arquitectura que hace posible la compatibilidad multi-runtime.

Además, el registro de desarrollo ya fijó que la interactividad es **plugin-first** (D52) y que el
bootstrap es la única capa no componible (D55)
([`development-log.md:759-776`](development-log.md#L759-L776)). La capa de plataforma es la
extensión natural de esa idea: el host también es una pieza que se elige y se compone.

Y también está archivado el límite que se decidió entonces: **“Soportar múltiples runtimes además de
Deno” era un no-objetivo inicial**
([`tesis-stroma-rorqual.md:117`](archive/tesis-stroma-rorqual.md#L117)). La discusión, por tanto, no
quedó cerrada como “hay que hacerlo”, sino como “el diseño lo permite, pero no es el objetivo de la
fase”. Lo que cambió el cálculo fue la evidencia de que la costura era barata: lo que era un
no-objetivo razonable pasó a ser una inversión de bajo coste.

Hay dos frases más que conviene recordar:

- “Workers solamente cuando exista una necesidad concreta”
  ([`tesis-stroma-rorqual.md:121-133`](archive/tesis-stroma-rorqual.md#L121-L133)). Workers no era
  un destino, era una herramienta.
- “El aislamiento real (workers, subprocesses, WebAssembly, sandbox externo) queda fuera de Stroma;
  si se necesita, será un componente o proceso aparte”
  ([`tesis-stroma-rorqual.md:920-930`](archive/tesis-stroma-rorqual.md#L920-L930)). Esto ya anticipa
  que el host y sus capacidades son una capa aparte.

---

## 2. La distinción que hay que fijar: runtime de composición vs host

La palabra “runtime” se usa para dos cosas distintas y de ahí viene la confusión:

- **Runtime de composición (Stroma):** `Context`, fibers, efectos, coeffectos, lifecycle, loader. Es
  el invariante del proyecto. No debería depender de Deno, Node, Bun ni Workers.
- **Host runtime (Deno, Node, Bun, Workers, navegador):** el proceso o isolate que ejecuta el código
  y aporta filesystem, procesos, red, timers, stdin, servidor HTTP, almacenamiento.

La idea correcta no es “Stroma como plugin de Deno”. Es:

> **Stroma es el núcleo; el host es una capa externa que aporta puertos.**

Un plugin dentro de Stroma que abstraiga Deno sería otro acoplamiento: el núcleo tendría que conocer
las formas de Deno para poder envolverlas. Lo que se quiere es lo contrario: el núcleo no conoce
ningún host; cada host implementa las interfaces que el núcleo o Rorqual definen.

---

## 3. Estado actual: Stroma ya es casi host-agnóstico

### 3.1 Inventario real

En `stroma/packages/core/src` la única referencia a Deno es `Deno.cwd()` en el loader:

- `toBase()` construye una URL `file://` con `Deno.cwd()` cuando no se pasa `base`
  ([`loader.ts:304-315`](../stroma/packages/core/src/loader/loader.ts#L304-L315)).
- El resto son comentarios que mencionan Deno (`import-component.ts`, `loader.ts`).

No hay `process`, `Buffer`, `require`, `__dirname`, `setTimeout`, `fetch` ni `node:*` en el núcleo.
Lo único que usa son estándares: `URL`, `Proxy`, `Object.create`, `Symbol`, generadores asíncronos,
promesas y `Map`/`Set`. Eso funciona en Deno, Node, Bun, Workers, navegadores y cualquier runtime
moderno con ES2022.

**El loader ya tiene la costura correcta:** `LoaderOptions` acepta `base` e `importer`
([`loader.ts:10-16`](../stroma/packages/core/src/loader/loader.ts#L10-L16)), y el importador por
defecto es un `import()` dinámico resuelto contra la base
([`loader.ts:58-62`](../stroma/packages/core/src/loader/loader.ts#L58-L62)). En Workers el host
puede inyectar un importador de registro o de Dynamic Workers; el loader no cambia.

### 3.2 Lo que ya está detrás de puertos en Rorqual

Rorqual también hizo buena parte del trabajo sin llamarlo “portabilidad”:

| Capacidad     | Puerto                                                                                                                   | Implementación por defecto                                                            | Se puede inyectar |
| ------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ----------------- |
| Filesystem    | `FsBackend` (contrato) y `LocalFileSystemPort` (puerto local) ([`fs-local.ts`](../rorqual/src/capabilities/fs-local.ts)) | `localFileSystemBackend` sobre `platform-*`                                           | Sí                |
| Procesos      | `CommandRunner` ([`shell.ts:118-120`](../rorqual/src/capabilities/shell.ts#L118-L120))                                   | `Deno.Command` ([`shell.ts:184-199`](../rorqual/src/capabilities/shell.ts#L184-L199)) | Sí                |
| Procesos MCP  | `McpStdioPort` ([`mcp-transport.ts`](../rorqual/src/mcp-transport.ts))                                                   | `Deno.Command`/`child_process`/`Bun.spawn` en `platform-*`                            | Sí                |
| Sesiones      | `SessionFileSystem` ([`sessions.ts:43-52`](../rorqual/src/sessions.ts#L43-L52))                                          | `Deno.*` ([`sessions.ts:670-701`](../rorqual/src/sessions.ts#L670-L701))              | Sí                |
| Servidor HTTP | `ServeFn` ([`http-carrier.ts`](../rorqual/src/http-carrier.ts))                                                          | `Deno.serve` ([`platform.ts`](../platforms/deno/src/platform.ts))                     | Sí                |
| CLI           | `CliOptions.input` ([`cli.ts:5-8`](../rorqual/src/cli.ts#L5-L8))                                                         | `Deno.stdin` ([`cli.ts:253`](../rorqual/src/cli.ts#L253))                             | Sí                |
| Plataforma    | constante de módulo `IS_WINDOWS` ([`paths.ts:35`](../rorqual/src/capabilities/paths.ts#L35))                             | `Deno.build.os`                                                                       | No hoy            |

La conclusión es importante: **la arquitectura ya es portable; lo que falta es mover los valores por
defecto de Deno a paquetes de plataforma y hacer explícita la elección.** No hay que reescribir
capacidades ni contratos.

### 3.3 Lo que sí es específico de Deno y no es un puerto

- **Tests:** `Deno.test` (374 llamadas) y `@std/assert` (24 imports). Es tooling de desarrollo, no
  runtime de producción; se puede mantener Deno para tests y añadir Vitest/`node:test` en paralelo.
- **Permisos de Deno:** no son parte de Stroma ni de Rorqual; son una propiedad del proceso. Al
  cambiar de host se pierden o se sustituyen por permisos de Node, seccomp, systemd o un contenedor.
- **`import()` de archivos:** el loader lo usa, pero es inyectable. En Workers no existe; se
  sustituye por registro estático o Dynamic Workers.
- **`Deno.serve`/`Deno.Command`/`Deno.stdin`:** son defaults, no contratos.

---

## 4. Diseño propuesto: núcleo + paquetes de plataforma

### 4.1 Principios

1. **El núcleo no menciona ningún host.** Ni `Deno`, ni `process`, ni `node:*`, ni `Bun`, ni
   `cloudflare:*`. Solo estándares ECMAScript/Web.
2. **Los puertos viven en el núcleo o en el paquete de dominio, no en el host.** `FsBackend`
   (contrato), `LocalFileSystemPort` (puerto local), `CommandRunner`, `SessionFileSystem` y
   `ServeFn` ya existen; el host solo los implementa.
3. **La elección de host es explícita.** El entrypoint de la aplicación importa
   `@rorqual/platform-deno`, `@rorqual/platform-node` o `@rorqual/platform-workers`. Nada de
   detección por globals en el núcleo.
4. **Los defaults de Deno salen del núcleo.** Un `localFileSystemBackend` no debe importar `Deno.*`;
   recibe un `LocalFileSystemPort`. El paquete `platform-deno` exporta `denoFileSystem` para que la
   composición lo pase. El contrato de la capacidad es `FsBackend`: un host remoto lo implementa sin
   puerto local ni `realPath`.
5. **La compatibilidad es por perfiles, no por promesa universal.** Un runtime que no tenga procesos
   no puede ofrecer `shell`; eso no es un fallo de portabilidad, es una capacidad no disponible. Se
   declara y se compone.
6. **Nada de `if (typeof Deno !== "undefined")` en código compartido.** Contamina bundles, impide
   tree-shaking y hace que el código de un host se cuele en otro.

### 4.2 Stroma: el cambio mínimo

El único cambio necesario en el núcleo es sacar `Deno.cwd()` del loader. Hay tres formas, en orden
de preferencia:

**A. Base explícita (recomendada).**

```ts
export interface LoaderOptions {
  /** Base para resolver `url` relativas. Obligatoria si el importador no resuelve por su cuenta. */
  readonly base: string | URL
  readonly importer?: ModuleImporter
}
```

El llamador pasa la base. En Deno/Node/Bun:

```ts
import { pathToFileURL } from "node:url"
const base = pathToFileURL(process.cwd() + "/")
```

En Workers, el importador ignora la base o usa una base lógica (`https://components/`). Es la opción
más honesta: si el loader resuelve URLs relativas, necesita saber contra qué.

**B. Base por defecto desde `import.meta.url`.**

```ts
function toBase(base: string | URL | undefined): URL {
  if (base instanceof URL) return base
  if (typeof base === "string") return new URL(base, new URL("./", import.meta.url))
  return new URL("./", import.meta.url)
}
```

Mantiene `new Loader(ctx)` funcionando, pero cambia el default de “cwd” a “directorio del módulo del
loader”. Es menos sorprendente para un paquete publicado y no depende de ningún host. Hay que
actualizar el comentario de `LoaderOptions.base` y documentar el cambio.

**C. `cwd` inyectado.**

```ts
export interface LoaderOptions {
  readonly base?: string | URL
  readonly cwd?: () => string
  readonly importer?: ModuleImporter
}
```

Es explícito, pero añade un parámetro que solo existe para el default. No lo recomiendo: la base ya
es la abstracción correcta.

En cualquiera de las tres, el resto de Stroma no cambia. El `importer` ya es inyectable y
`importComponent` ya envuelve el fallo en `StromaError`
([`import-component.ts:20-27`](../stroma/packages/core/src/loader/import-component.ts#L20-L27)).

### 4.3 Rorqual: paquetes de plataforma

La propuesta es separar el **harness puro** de los **defaults del host**:

```text
@rorqual/harness                 # contratos, agent loop, eventos, providers, capacidades
  src/contracts.ts
  src/agent.ts
  src/events.ts
  src/providers.ts
  src/tools.ts
  src/capabilities/fs.ts         # fsProvider exige FsBackend
  src/capabilities/fs-local.ts   # localFileSystemBackend sobre LocalFileSystemPort
  src/capabilities/shell.ts      # shellProvider exige CommandRunner
  src/capabilities/web.ts        # webProvider
  src/sessions.ts                # sessionStoreComponent exige SessionFileSystem
  src/http-carrier.ts            # carrierComponent exige ServeFn (o serve: null)
  src/cli.ts                     # cliComponent exige input

@rorqual/platform-deno           # implementaciones Deno
  fileSystem, commandRunner, serve, stdin, pathStyle

@rorqual/platform-node           # implementaciones Node
  fileSystem (node:fs/promises), commandRunner (child_process),
  serve (node:http), stdin (node:readline),
  pathStyle (process.platform)

@rorqual/platform-bun            # implementaciones Bun (Bun.file/Bun.spawn/Bun.serve)

@rorqual/platform-workers        # implementaciones Workers
  fsBackend (R2 o contenedor; contrato, no implementado),
  commandRunner (Sandbox/runner),
  serve (export default { fetch }), stdin (no disponible),
  sessions (DO), loader (registro estático o Dynamic Workers)
```

La regla de oro: **`@rorqual/harness` no importa `@rorqual/platform-*`**. Las plataformas dependen
del harness, nunca al revés. Eso es lo que permite que el mismo harness se bundlee para Workers sin
arrastrar `Deno.*` ni `node:*`.

### 4.4 Cómo se compone sin defaults mágicos

Antes:

```ts
// platforms/deno/examples/http.ts (antes)
ctx.use(fsProvider({ roots: ["."] })) // usaba Deno.* por defecto
```

Ahora (implementado en la Fase 2):

```ts
// hosts/deno/src/harness.ts (Deno)
import { denoFileSystem, denoServe } from "@rorqual/platform-deno"

const fsBackend = localFileSystemBackend({ roots: ["."], fileSystem: denoFileSystem })
ctx.use(fsProvider({ backend: fsBackend }))
// La superficie monta wire, fence, identidad y acceso; el carrier corre el pipeline.
ctx.use(carrierComponent({ serve: denoServe, pipeline: ["trust", "identity", "access"] }))
```

Cada provider exige **solo los puertos que usa**, no un bundle: `fs` no puede pedir un runner ni
`web` un servidor. La composición sigue siendo explícita y el provider sigue siendo puro.

**M15 resolvió la repetición sin un bundle de puertos.** El lanzador monta el árbol raíz y cada
arnés aporta sus `ports`, su registro de modos y su driver; el bundle `Platform` no hizo falta.

**El bundle `Platform` quedó aplazado, a propósito.** La propuesta original era un objeto único con
`name`, `pathStyle`, `fileSystem`, `commandRunner`, `serve` y `stdin`. Al implementarlo se vio que
su único consumidor serían los ejemplos y que obligaría a construir puertos que el entrypoint no
necesita (un `fs` sin `shell` arrastraría el runner). Si la Fase 3 muestra que repetir cuatro líneas
en cada entrypoint es el coste real, se añade entonces como azúcar en `platform/<host>.ts`, no como
concepto del núcleo.

**Lo que sí cambió de forma, y por qué:**

- `pathStyle` viaja en el puerto de rutas (`PathPort`, del que `LocalFileSystemPort` hereda), no en
  la opción del provider: quien resuelve rutas es quien sabe cómo se escriben en su host, y así no
  hay dos fuentes de verdad. Un `pathStyle` desconocido falla cerrado en vez de caer en POSIX.
- `cliComponent.input` pasó a `stdin`: una **fábrica** `(signal) => AsyncIterable<string>`, porque
  la entrada tiene que poder cerrarse con la invocación y cada `run()` necesita la suya.
- `carrierComponent.serve` y `sessionStoreComponent.fileSystem` son obligatorios; `serve: null`
  sigue significando «sin bind, solo `http.read`».

### 4.5 Stroma también puede tener un `Platform`

Stroma no necesita un `Platform` para su núcleo, porque no toca el host. Pero el loader sí:

```ts
export interface LoaderPlatform {
  readonly base: URL
  readonly importer: ModuleImporter
}

export function loaderFor(ctx: Context, platform: LoaderPlatform): Loader {
  return new Loader(ctx, platform)
}
```

O simplemente `new Loader(ctx, { base, importer })`, que ya existe. No hace falta una abstracción
nueva.

**Estado: implementado B, con A como forma recomendada.** `LoaderOptions.base` sigue siendo opcional
para no romper `new Loader(ctx)`, pero su default ya no consulta el host: es el directorio del
módulo del loader (`import.meta.url`). Pasar `base` explícita es el patrón documentado y el que usa
el ejemplo. Queda abierto si `base` pasa a ser obligatoria (A) en una revisión posterior.

---

## 5. Matriz de compatibilidad

La matriz distingue **núcleo** (Stroma + contratos + agent loop + eventos) de **capacidades** (fs,
mcp, shell, web, sessions, transport y CLI).

| Runtime               | Núcleo Stroma | Loader                        | HTTP/SSE               | MCP                    | `fs`                                                | `shell`            | Sesiones                  | CLI | Perfil     |
| --------------------- | ------------- | ----------------------------- | ---------------------- | ---------------------- | --------------------------------------------------- | ------------------ | ------------------------- | --- | ---------- |
| Deno                  | ✅            | ✅ `import()` + `file://`     | ✅ `Deno.serve`        | ✅ stdio + HTTP        | ✅                                                  | ✅ `Deno.Command`  | ✅ JSONL                  | ✅  | full       |
| Node                  | ✅            | ✅ `import()` + `file://`     | ✅ `node:http`         | ✅ stdio + HTTP        | ✅ `node:fs`                                        | ✅ `child_process` | ✅ JSONL                  | ✅  | full       |
| Bun                   | ✅            | ✅ `import()` + `file://`     | ✅ `Bun.serve`         | ✅ stdio + HTTP        | ✅ `Bun.file`/`node:fs`                             | ✅ `Bun.spawn`     | ✅ JSONL                  | ✅  | full       |
| Workers               | ✅            | ⚠️ registro / Dynamic Workers | ✅ `fetch` + DO        | ⚠️ HTTP con `fetch`    | ⚠️ contrato `FsBackend`; backend R2 no implementado | ❌ o contenedor    | ⚠️ DO SQLite              | ❌  | serverless |
| Navegador             | ✅            | ⚠️ registro en memoria        | ✅ cliente `fetch`/SSE | ⚠️ HTTP con `fetch`    | ⚠️ contrato; backend OPFS no implementado           | ❌                 | ⚠️ IndexedDB              | ❌  | cliente    |
| Edge (Vercel/Netlify) | ✅            | ⚠️ registro estático          | ✅ `fetch`             | ⚠️ HTTP con `fetch`    | ⚠️ contrato; sin backend                            | ❌                 | ⚠️ almacenamiento externo | ❌  | serverless |
| WASM/QuickJS          | ⚠️            | ⚠️ registro                   | ⚠️ según host          | ⚠️ HTTP si hay `fetch` | ⚠️ contrato; sin backend                            | ❌                 | ⚠️ según host             | ❌  | embebido   |

Notas:

- **Deno/Node/Bun** comparten el perfil `full`. Las diferencias son los adapters: errores POSIX,
  grupo de procesos, `AbortSignal` del servidor, `stdin`.
- **La celda de `fs` mide el backend, no el contrato.** El núcleo ya representa un filesystem remoto
  con `FsBackend` (`FsTarget`/`FsVersion` opacos); lo que no existe es un backend de R2 u OPFS. Un
  runtime con `FsBackend` disponible puede montar `fs` sin emular rutas locales, directorios ni
  symlinks.
- **Workers** no puede con `shell`; `fs` tiene contrato pero no backend R2 implementado. Puede con
  `fetch`/web, LLM, sesiones en DO y approvals. **MCP** por stdio necesita procesos y no está
  disponible; el transporte HTTP usa `fetch` y sí puede montarse si el host lo permite. La matriz
  del target workerd/celld desarrolla esto (análisis de workerd/celld, fuera del repo).
- **Navegador** puede ejecutar el núcleo y el agent loop, pero no un servidor ni procesos. Puede
  implementar `FsBackend` sobre OPFS; no está implementado. Es útil para un cliente que compone
  herramientas o para pruebas; no para el harness completo.
- **WASM/QuickJS** es teóricamente posible, pero `Proxy`, generadores asíncronos y `URL` dependen
  del host; no es un objetivo prioritario.

“Todos los runtimes” no significa “todas las capacidades en todos”. Significa que **el núcleo no
elige por ti** y que cada host declara qué puede ofrecer.

Desde M5 la declaración es código: cada paquete exporta `xxxCapabilities` y el contrato de
plataforma comprueba que lo declarado coincide con los puertos que entrega. La matriz de
[`platforms/README.md`](../platforms/README.md#capacidades-por-runtime) es la operativa para los
runtimes que corren el contrato; esta tabla conserva el mapa completo, incluidos los que no lo
corren. Una capacidad declarada no disponible no se finge con un default: la composición falla
cerrado.

---

## 6. Qué se gana y qué no

### 6.1 Lo que resuelve la capa de plataforma

- **Salir de Deno sin reescribir Stroma.** El núcleo queda intacto; cambian los adapters.
- **Probar el mismo harness en Deno, Node y Bun.** Un solo conjunto de contratos, tres runners.
- **Preparar Workers sin comprometerse.** El día que se quiera el target Workers, el núcleo ya no
  arrastra Deno; solo falta el backend de sesiones y el plano de ejecución.
- **Conservar la tesis local-first.** Node/Bun sobre un VPS es un host `full`, no un replataformado.
- **Aislar la deuda de Deno.** Los permisos, `Deno.Command` y `Deno.serve` viven en un paquete que
  se puede mantener, sustituir o dejar de usar sin tocar el núcleo.

### 6.2 Lo que no resuelve

- **No resuelve la durabilidad de runs y approvals.** Eso es un problema del modelo de ejecución de
  Workers, no de portabilidad. Sigue haciendo falta una máquina de estados persistente, Workflows o
  un runner externo.
- **No resuelve `shell`/`fs` en Workers.** Siguen necesitando contenedor/Sandbox o runner.
- **No resuelve el loader dinámico en Workers.** `import()` de archivos no existe; hace falta
  registro estático o Dynamic Workers.
- **No convierte a Stroma en un sandbox.** Los componentes siguen siendo código confiable; la
  frontera de seguridad es el host/contenedor, no el Context.
- **No elimina el coste de mantener N adapters.** Cada plataforma tiene sus rarezas; la matriz de
  tests crece.

---

## 7. Plan de implementación

### Fase 0 — Decidir la forma de la costura (1–2 días)

- Elegir base explícita (A), `import.meta.url` (B) o `cwd` inyectado (C) para el loader.
- Decidir si los providers de Rorqual exigen el puerto o mantienen un default deprecado.
- Documentar la regla: `@rorqual/harness` no importa `@rorqual/platform-*`.

### Fase 1 — Stroma sin Deno (2–4 días)

- Sacar `Deno.cwd()` de `loader.ts`; actualizar `LoaderOptions.base` y el ejemplo.
- Añadir un test que construya el loader con `base` explícita y con un importador falso.
- Añadir un chequeo de CI: `grep -R "Deno\\." stroma/packages/core/src` debe devolver 0 (fuera de
  comentarios).
- Criterio: `deno test` sigue en 401; `deno task check` verde; el núcleo no menciona Deno.

### Fase 2 — Rorqual con plataformas (1–2 semanas)

- Mover los defaults de `fs`, `shell`, `web`, `sessions`, `http` y `cli` a `src/platform/deno.ts` o
  a un paquete `@rorqual/platform-deno`.
- Hacer que los providers acepten el puerto como obligatorio (o deprecar el default).
- Actualizar `examples/*` para pasar la plataforma explícita.
- Criterio: `deno test` 401; los cinco smokes verdes; `grep -R "Deno\\." rorqual/src` solo aparece
  en `src/platform/deno.ts` (o en el paquete de plataforma).

### Fase 3 — Node y Bun (1–2 semanas)

- Implementar `@rorqual/platform-node` y `@rorqual/platform-bun`.
- Portar los adapters con los gotchas de la migración: `ENOENT`/`EACCES`/`ENOTDIR`/`ELOOP`, grupo de
  procesos, `AbortSignal` del servidor, `stdin`.
- Añadir un runner de tests cruzado (Vitest o `node:test`; Bun opcional).
- Criterio: los 401 tests pasan en Deno y Node; los smokes de `fs`, `shell`, `http` y `web-cap`
  pasan en Node.

### Fase 4 — Workers (solo núcleo, opcional)

- Implementar `@rorqual/platform-workers` con DO SQLite, D1, R2/DoH, `export default { fetch }`.
- Dejar `shell` fuera; `fs` puede montarse sobre un `FsBackend` de R2 con features reducidas
  (D251–D254), sin implementar el backend en esta fase.
- Criterio: un run con LLM, SSE y approval sobrevive a una expulsión; no entra ningún `Deno.*` ni
  `node:*` en el bundle.

La [Fase 17 cerrada](archive/fase-17-plan.md) dejó lista la parte del contrato sin implementar el
target: el `FsBackend` se inyecta en la composición y declara features, las tools se montan por
familia y la atomicidad y la guarda son promesa del backend (D251–D254). Con eso, un host R2/OPFS no
necesita emular rutas ni symlinks. La plataforma Workers (`P48`) y su exploración de arquitectura
viven ahora separadas del target navegador (`P64`) en [`mejoras/workers.md`](mejoras/workers.md),
junto con el lado R2 de `P47`.

**Esfuerzo total de portabilidad (fases 0–3): 3–5 semanas.** Es un orden de magnitud menor que la
paridad completa en Workers/celld, porque no toca el modelo de ejecución ni crea un plano de
ejecución.

### Estado de ejecución (rama `portabilidad`)

**Fases 0, 1, 2 y 3 (Node y Bun), implementadas.** Cada plataforma es un **paquete propio** en
[`platforms/`](../platforms/README.md) —`@rorqual/platform-deno`, `@rorqual/platform-node` y
`@rorqual/platform-bun`—, y `deno task check:no-host` (antes `check:no-deno`) verifica que el núcleo
de Stroma y el harness de Rorqual no nombran ningún host: los paquetes de plataforma son el único
sitio donde eso ocurre. Deno conserva dos papeles —runtime de desarrollo y de referencia, y
plataforma de primera clase—, pero ninguno de los dos define el núcleo. Para el uso diario,
[`uso-node.md`](../docs/uso-node.md) y [`uso-bun.md`](../docs/uso-bun.md) reúnen la composición y
los comandos de cada runtime sin necesidad de Deno, con lo que todavía no funciona marcado.

**Fase 0 y Fase 1.** El núcleo de Stroma quedó sin `Deno`, `process`, `node:` ni `Bun`, y el único
cambio de comportamiento es el default de `LoaderOptions.base`.

- **Costura elegida: B (`import.meta.url`) como fallback, A (base explícita) como forma
  recomendada.** `new Loader(ctx)` sigue funcionando, pero sin `base` la resolución cae en el
  directorio del módulo del loader y **nunca** en el directorio de trabajo. Queda abierto si en una
  revisión futura `base` pasa a ser obligatoria (A).
- **Tests de la costura.** Dos pruebas en
  [`loader-base.test.ts`](../stroma/packages/core/tests/loader/loader-base.test.ts): una carga un
  componente con `base` explícita y el importador real, y otra fija que sin `base` no se consulta el
  directorio de trabajo. La segunda falla contra el código anterior (sonda comprobada: con la base
  anterior el reporte era `IMPORT_FAILED` en vez de `INVALID_COMPONENT`).

**Fase 2.** Los defaults de Deno salieron de `fs`, `shell`, `web`, `sessions`, `http`, `cli` y
`paths`, y viven en `@rorqual/platform-deno`, un paquete aparte (el harness no lo importa, así que
se puede bundlear sin arrastrarlo).

- **Los puertos son obligatorios, sin ventana de deprecación.** Un default deprecado dentro del
  provider obligaría al harness a importar la plataforma, que es exactamente la dirección que la
  regla de oro prohíbe. Romper la firma una vez es más barato que arrastrar el default.
- **`pathStyle` en el puerto, no en la opción.** `PathPort` (y `LocalFileSystemPort`) declaran
  `"posix" | "win32"`; la política de roots ya no lee `Deno.build.os`. Un `pathStyle` desconocido
  falla cerrado con `TypeError` en vez de caer en POSIX. Cinco pruebas nuevas en
  [`paths.test.ts`](../rorqual/tests/paths.test.ts) fijan las dos semánticas: separador, rutas
  absolutas, contención sin distinguir mayúsculas y el `..` que escapa.
- **`cliComponent.input` pasó a `stdin`**, una fábrica `(signal) => AsyncIterable<string>`: la
  entrada se cierra con la invocación y cada `run()` tiene la suya.
- **Shell falla al construir sin entorno cuando `envAllowlist` no está vacío**, en vez de arrancar
  el proceso con un entorno que la composición creía poblado.
- **`web` conserva el `fetch` estándar como default** (es API Web, no un host).
- **Validación.** `deno test` en **408** (401 + 2 de la Fase 1 + 5 de la Fase 2); `deno lint` (91),
  `deno fmt --check` (110) y `deno task check` verdes; los cinco smokes (`store`, `shell`,
  `web-cap`, `http`, `web`) salen con 0.
- **Deuda nueva.** `P10.2`: `sessions.ts` une rutas con `/` y su puerto no declara `pathStyle`; el
  `.jsonl` de un host `win32` necesita que esa semántica llegue también al store.

**Fase 3 (Node y Bun).** `@rorqual/platform-node` implementa los mismos siete puertos sobre
`node:*`, con la traducción de errores del sistema a los nombres que las capacidades leen (`ENOENT`
→ `NotFound`, `ENOTDIR` → `NotADirectory`, `EACCES`/`EPERM` → `PermissionDenied`, `ELOOP` →
`FilesystemLoop`), grupo de procesos propio para que abortar mate a los descendientes y `node:http`
con `closeAllConnections()` en `shutdown`. `@rorqual/platform-bun` usa `Bun.spawn`, `Bun.serve`,
`Bun.stdin` y `Bun.env`, y comparte con Node los puertos que Bun implementa sobre `node:*` (`fs`,
sesiones): dos copias de `node:fs` solo darían dos sitios donde divergir.

- **La suite del harness corre en los dos runtimes.** [`tools/node/`](../tools/node) resuelve los
  especificadores con el grafo real de Deno (`deno info --json`), sirve los módulos de la caché JSR
  como `module-typescript` y aporta un shim mínimo de `Deno.test`/`errors`/`build`. Resultado: **408
  tests en Deno y 408 en Node**; el contrato de plataforma ya no se suma a `test:node`.
- **Contrato de conformidad compartido, runners nativos.** El contrato vive en
  [`tools/platform-contract/contract.ts`](../tools/platform-contract/contract.ts) y cada plataforma
  lo registra con el runner de su runtime: `test:platform:deno` (11: 8 + 3 propias),
  `test:platform:node` (12: 8 + 4 propias) y `test:platform:bun` (11: 8 + 3 propias). Cubre estados
  de error, ciclo del `.jsonl`, código y flujos del runner, entorno no heredado, binario ausente,
  aborto y servidor. Las pruebas propias de cada host (traducción `ENOENT`/`EACCES`/`ELOOP`, bind
  síncrono de Deno, bind inmediato de Bun, entorno) viven en
  `platforms/<runtime>/tests/platform.test.ts`.
- **Bun se verifica con el mismo contrato.** `deno task test:platform:bun` (Bun 1.4.3) ejecuta las
  mismas comprobaciones del contrato que Deno y Node con `bun:test` nativo; el preludio de
  `bunfig.toml` sigue siendo para la suite completa, no para los tests de plataforma. La suite
  completa bajo Bun sigue pendiente: sus tests importan `@std/assert` (JSR) y Bun no lo resuelve sin
  publicar el paquete.
- **Arranque por runtime (M15).** Cada runtime tiene su arnés en `hosts/<runtime>/` con los puertos,
  el registro de modos y el driver; los modos `ask`, `profile`, `repl`, `serve`, `web-basic` y
  `web-a2ui` se ejecutan con las tareas `example:<runtime>:*`. El árbol raíz lo monta el lanzador
  una sola vez, así que ya no hay cuatro copias por plataforma. La forma de librería
  (`examples/agent.ts`, `examples/hello.ts`) sigue siendo host-free y se comparte; la portabilidad
  del arranque la demuestra `test:modes:<runtime>`, no los ejemplos.
- **Sintaxis erasable (23 de octubre de 2026).** `FiberState` pasó de `enum` a objeto constante con
  tipo unión y se quitaron las parameter properties de los tests; `deno task test:node` ya no usa
  `--experimental-transform-types`. La suite completa corre en Node 24.15 y 26.12 (408/408), y
  `deno.json` declara `erasableSyntaxOnly` para que la sintaxis no vuelva. Deno y Bun no cambian.
- **Deuda nueva.** `P10.3`: el runner de Node necesita `deno` en `PATH` para leer el grafo de la
  suite completa; los tests de plataforma y los ejemplos ya no lo necesitan. `P10.4`: un fallo de
  bind del servidor de Node se propaga desde el handler de `error`, porque `ServeFn` no tiene canal
  de error y `Deno.serve` lo lanza de forma síncrona. `P10.5` (cerrada en `0.2.0`):
  `bunCommandRunner` y `bunMcpStdio` delegan en `@rorqual/platform-node` (`detached` +
  `kill(-pid)`).
- **Siguiente paso en su momento:** la Fase 7 (autoextensión de sesión) se construyó sobre esta
  costura y después se retiró (M16.1); hoy la extensión es despliegue de perfil. La Fase 4 (Workers)
  solo si el producto la pide, porque es replataformado y no port.

---

## 8. Riesgos y decisiones abiertas

| Riesgo                                                       | Impacto    | Mitigación                                                                                    |
| ------------------------------------------------------------ | ---------- | --------------------------------------------------------------------------------------------- |
| Cambiar el default de `base` rompe a quien dependía de `cwd` | Bajo/medio | Documentar; ofrecer `base` explícita; ventana de deprecación                                  |
| Duplicar adapters y que se desincronicen                     | Medio      | Un contrato, tests de conformidad por plataforma; matriz de CI                                |
| `grep` de CI demasiado ingenuo                               | Bajo       | Excluir comentarios o usar ESLint con `no-restricted-globals`                                 |
| `Deno.test` sigue siendo el runner principal                 | Medio      | Añadir Vitest/`node:test` en paralelo; no bloquear el port                                    |
| `import()` en Workers no existe                              | Medio      | Registro estático o Dynamic Workers; el loader ya lo permite                                  |
| Los providers con default deprecado siguen arrastrando Deno  | Medio      | Fase 2: el default sale del provider; el platform lo aporta                                   |
| La compatibilidad se confunde con paridad de capacidades     | Medio      | Documentar perfiles (`full`, `serverless`, `cliente`) y fallar cerrado cuando falta un puerto |

Decisiones que hay que tomar:

1. **¿La base del loader es obligatoria o tiene default `import.meta.url`?** **Resuelta
   provisionalmente con la Fase 1:** `base` sigue siendo opcional y el default es `import.meta.url`;
   las composiciones reales deben pasarla. Lo que queda abierto es si pasa a ser obligatoria (A),
   que sigue siendo la recomendación para cuando el coste de romper sea aceptable.
2. **¿Los providers exigen el puerto o mantienen el default Deno?** **Resuelta con la Fase 2:** se
   exige. Un default deprecado dentro del provider obligaría al harness a importar la plataforma y
   rompería la regla de oro.
3. **¿Paquetes separados o un directorio `platform/` con subpath exports?** **Resuelta a favor de
   paquetes separados:** `platforms/deno`, `platforms/node` y `platforms/bun`, con nombre propio. Un
   subpath obligaba a que el paquete del harness contuviera código de host; con paquetes cada uno
   declara sus dependencias y se puede publicar por separado.
4. **¿Se publica `@rorqual/stroma` en npm además de JSR?** Sí, si se quiere consumir desde
   Node/Workers; el núcleo no tiene dependencias. Es la brecha principal que queda (sección 11).
5. **¿Se mantiene Deno como target de primera clase?** **Resuelta con la decisión del 21 de octubre
   de 2026:** sí. Deno es primera clase como **plataforma** y como **runtime de desarrollo y de
   referencia**, pero ya no como runtime del núcleo. El coste de mantenerlo es bajo y evita una
   ruptura; lo que se abandona es la idea de que el núcleo sea Deno-native.

---

## 9. Relación con el target workerd/celld

La portabilidad multi-runtime y el target workerd/celld son **dos problemas distintos**:

- **Portabilidad:** hacer que el núcleo y los contratos no dependan de Deno. Es barato, de bajo
  riesgo y preserva todas las opciones. Se puede hacer ya.
- **Replataformado:** cambiar el modelo de ejecución a isolates, DO, estado durable y un plano de
  ejecución para `shell`/`fs`. Es caro y solo tiene sentido si el producto lo pide.

La capa de plataforma es un **prerrequisito** del replataformado, no un sustituto. Si mañana se
decide ir a Workers, el trabajo de portabilidad ya estará hecho; si no, se queda como una mejora
para Node/Bun y como una prueba de que la composición no depende de un host.

El análisis de workerd/celld vive fuera del repo.

---

## 10. Recomendación

**Sí: la postura del proyecto pasa a ser agnóstica, no Deno-first.** La compatibilidad se hace como
capas de plataforma, no como un plugin dentro de Stroma.

- **Deno** deja de ser el runtime del núcleo y se queda con dos papeles: runtime de desarrollo y de
  referencia, y plataforma de primera clase.
- **Stroma** ya no nombra Deno: el único cambio de comportamiento fue el default del loader.
- **Rorqual** ya no tiene defaults de Deno: los puertos son obligatorios y viven en `platforms/`.
- **Node/Bun** son el primer target porque conservan la tesis local-first y validan la costura con
  los 408 tests del harness y el contrato de plataforma.
- **Workers** es un target posterior y parcial: núcleo + sesiones + web, sin `shell`/`fs` reales o
  con contenedor/runner.
- **El coste** fue de 3–5 semanas para Deno/Node/Bun; no requirió reescribir Stroma ni Rorqual.

La frase que resume la decisión: **no hay que portar Stroma a todos los runtimes; hay que dejar de
atar Stroma a uno.** El resto son adapters.

---

## 11. Lo que falta para el agnosticismo completo

El código ya cumple la regla; lo que queda es **distribución y verificación**, no reescritura.

- **Distribución npm.** **P10.6**: `@rorqual/stroma`, `@rorqual/harness` y las plataformas solo
  declaran `deno.json` (JSR). No hay `package.json`, así que un consumidor Node/Bun externo todavía
  no puede hacer `npm install`; los ejemplos y los tests del repo usan un loader estático local. Es
  la brecha principal y la única que afecta al consumidor final. **Decisión tomada** en
  [`distribucion.md`](distribucion.md): doble publicación JSR + npm, siempre juntos y en la misma
  versión, con las plataformas en su registro natural. Queda la implementación: `package.json`,
  build, licencia, `imports` por paquete y script de release.
- **Suite completa bajo Node.** Corre los 408 tests, pero `tools/node/` necesita `deno` en `PATH`
  para leer el grafo y resolver `@std/assert` (**P10.3**). No afecta a las plataformas ni a los
  ejemplos, que ya no lo necesitan.
- **Suite completa bajo Bun.** Bloqueada por `@std/assert` (JSR): Bun no lo resuelve sin publicar.
  Los tests de plataforma sí corren con `bun:test` nativo. La postura no exige migrar los tests —el
  desarrollo sigue en Deno—, pero mientras el bloqueo exista la cobertura de Bun es la del contrato,
  no la de la suite completa.
- **Windows.** **P10.2**: `sessions.ts` une rutas con `/` y su puerto no declara `pathStyle`; el
  `.jsonl` de un host `win32` necesita que esa semántica llegue al store. Portabilidad de runtime no
  es lo mismo que portabilidad de sistema operativo. Desde M13.1 el lanzador compone las raíces con
  el `PathStyle` del host, así que el home se resuelve con el separador correcto; falta el e2e
  nativo (**P17**).
- **El home es del entrypoint (D117).** El harness no elige plataforma ni rutas: `resolveHome` es
  una función pura sobre el mapa de entorno que la plataforma ya entrega, y `LauncherPorts.home` es
  un dato. Un host sin entorno —Worker, navegador— no tiene home y falla cerrado con una raíz
  explícita o con el modo local; no es una brecha de portabilidad, es una capacidad no disponible.
- **Workers, navegador y edge.** No implementados a propósito (Fase 4). La matriz los declara
  `serverless`/`cliente`; el núcleo ya los soporta, faltan adapters y el replataformado del modelo
  de ejecución.
- **`LoaderOptions.base`.** Sigue opcional con fallback `import.meta.url` (**D97**); la forma A
  (base obligatoria) sigue abierta.
- **Verificación.** Las suites son tareas manuales (`deno task verify` las agrupa), no una matriz de
  CI: el remoto no tiene pipeline configurado en el repo. Mientras no haya CI, la garantía
  multi-runtime depende de ejecutar la matriz antes de cerrar un cambio.

---

## 12. Referencias

- [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md) — tesis, principios y
  no-objetivos (histórico; las referencias por línea son aproximadas).
- [`dev-docs/development-log.md`](development-log.md) — decisiones D1–D108 y deuda P8/P9/P10.
- [`stroma/packages/core/src/loader/loader.ts`](../stroma/packages/core/src/loader/loader.ts) —
  `base` e `importer`.
- [`stroma/packages/core/src/loader/import-component.ts`](../stroma/packages/core/src/loader/import-component.ts)
  — `ModuleImporter`.
- [`rorqual/src/capabilities/fs-local.ts`](../rorqual/src/capabilities/fs-local.ts) —
  `LocalFileSystemPort` y `localFileSystemBackend`.
- [`rorqual/src/contracts.ts`](../rorqual/src/contracts.ts) — `FsBackend`.
- [`rorqual/src/capabilities/shell.ts`](../rorqual/src/capabilities/shell.ts) — `CommandRunner`.
- [`rorqual/src/sessions.ts`](../rorqual/src/sessions.ts) — `SessionFileSystem`.
- [`rorqual/src/http-carrier.ts`](../rorqual/src/http-carrier.ts) — `ServeFn` y el carrier.
- [`rorqual/src/cli.ts`](../rorqual/src/cli.ts) — `CliOptions.input`.
- Análisis de workerd/celld — fuera del repo.
