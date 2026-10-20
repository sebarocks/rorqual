# Guía rápida: Rorqual en Node y Bun

**Estado:** los adaptadores de Node y Bun están implementados y verificados contra el mismo contrato
de conformidad. La **publicación** del paquete y los **ejemplos** siguen siendo de Deno: los
comandos que todavía no funcionan están marcados con ❌ y su motivo.

Verificado con Deno 2.9.7, Node 24.15 y Bun 1.4.3.

---

## 1. Composición mínima

El harness no aporta puertos: cada entrypoint elige la plataforma y los pasa. La forma es idéntica
en los dos runtimes; cambia el módulo de plataforma.

### Node

```ts
import { Context } from "@stroma/core"
import {
  agentComponent,
  approvalComponent,
  cliComponent,
  httpComponent,
  runManagerComponent,
  sessionStoreComponent,
  shellProvider,
  shellTools,
  sseComponent,
  webProvider,
  webTools,
} from "@rorqual/harness"
// Además: eventsComponent, llmProvider y toolsProvider, que vienen de la misma entrada.
import {
  nodeCommandRunner,
  nodeEnvironment,
  nodePathPort,
  nodeResolver,
  nodeServe,
  nodeSessionFileSystem,
  nodeStdin,
} from "@rorqual/platform-node"

const ctx = Context.create()
await ctx.use(eventsComponent()).await()
await ctx.use(llmProvider(...)).await()
await ctx.use(toolsProvider([...])).await()
await ctx.use(sessionStoreComponent({
  directory: ".rorqual/sessions",
  fileSystem: nodeSessionFileSystem,
  composition: [
    approvalComponent({ policy }),
    shellProvider({
      commands: ["git"],
      cwdRoots: [process.cwd()],
      runner: nodeCommandRunner,
      fileSystem: nodePathPort,
      envAllowlist: ["PATH"],
      environment: nodeEnvironment,
    }),
    shellTools(),
    webProvider({ hosts: ["api.example.com"], resolver: nodeResolver }),
    webTools(),
    agentComponent(),
  ],
})).await()
await ctx.use(runManagerComponent()).await()
await ctx.use(httpComponent({ serve: nodeServe, authToken })).await()
await ctx.use(sseComponent()).await()
```

La CLI usa `cliComponent({ stdin: nodeStdin })`.

### Bun

```ts
import {
  bunCommandRunner,
  bunEnvironment,
  bunPathPort,
  bunResolver,
  bunServe,
  bunSessionFileSystem,
  bunStdin,
} from "@rorqual/platform-bun"
```

El resto de la composición es idéntico. En Bun, `sessionStore`, `fs` y el resolvedor comparten la
implementación de Node (`node:fs` y `node:dns`), porque Bun los implementa; lo propio de Bun es
`Bun.spawn`, `Bun.serve`, `Bun.stdin` y `Bun.env`.

---

## 2. Comandos

### Funcionan

| Comando                          | Runtime | Qué hace                                                  |
| -------------------------------- | ------- | --------------------------------------------------------- |
| `deno task test`                 | Deno    | 408 tests de la suite, sin permisos                       |
| `deno task test:platform`        | Deno    | 8 de conformidad de la plataforma de Deno (con permisos)  |
| `deno task test:node`            | Node    | **416**: 408 de la suite + 8 de conformidad de Node       |
| `deno task test:platform:bun`    | Bun     | 8 de conformidad de la plataforma de Bun                  |
| `deno task check`                | Deno    | Type-check de los entrypoints y de las tres plataformas   |
| `deno task check:no-deno`        | Deno    | El harness no nombra ningún host fuera de `src/platform/` |
| `deno lint` / `deno fmt --check` | Deno    | Lint y formato de todo el workspace                       |

### Correr Stroma solo

Stroma no toca el host, así que no necesita plataforma: solo un runtime que ejecute TypeScript y
resuelva `@stroma/core`. Los dos ejemplos de Stroma corren tal cual en Node y en Bun:

| Ejemplo              | Node                                                                                        | Bun                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `examples/hello.ts`  | `node --experimental-transform-types --import ./tools/node/register.mjs examples/hello.ts`  | `bun run --tsconfig-override ./tools/bun/tsconfig.json examples/hello.ts`  |
| `examples/loader.ts` | `node --experimental-transform-types --import ./tools/node/register.mjs examples/loader.ts` | `bun run --tsconfig-override ./tools/bun/tsconfig.json examples/loader.ts` |

El `--import` de Node es el resolvedor del repo
([`tools/node/register.mjs`](../tools/node/register.mjs)): sin él, `@stroma/core` no existe para
Node. En Bun hacen falta los `paths` de [`tools/bun/tsconfig.json`](../tools/bun/tsconfig.json). El
loader de Stroma funciona en los dos porque `base` es explícita y el `import()` dinámico de `.ts`
existe en ambos runtimes.

### Ejemplos por plataforma

Cada plataforma trae un ejemplo ejecutable que monta un servidor HTTP con sesiones, crea una sesión
por HTTP, lanza un run con un LLM de mentira y lee el transcript. No pide red externa ni
credenciales:

| Comando                  | Runtime | Qué prueba                                                   |
| ------------------------ | ------- | ------------------------------------------------------------ |
| `deno task example:deno` | Deno    | `denoServe` + `denoSessionFileSystem` contra el harness real |
| `deno task example:node` | Node    | `nodeServe` + `nodeSessionFileSystem`                        |
| `deno task example:bun`  | Bun     | `bunServe` + `bunSessionFileSystem`                          |

Los tres archivos —[`platforms/deno/examples/serve.ts`](../platforms/deno/examples/serve.ts),
[`platforms/node/examples/serve.ts`](../platforms/node/examples/serve.ts) y
[`platforms/bun/examples/serve.ts`](../platforms/bun/examples/serve.ts)— son casi idénticos **a
propósito**: la diferencia entre ellos es exactamente lo que hay que cambiar para mover el harness
de runtime.

Un detalle que el ejemplo fija y que conviene copiar: `onListen` **puede llegar después** de montar
el componente. En Deno y en Bun el bind es inmediato; en Node `listen` termina en su callback, así
que la dirección se espera como promesa. Asumir que ya está es un ejemplo que solo funciona en dos
de los tres runtimes.

Un script del repo, con la plataforma real:

```bash
# Node, con el resolvedor de especificadores del repo
node --experimental-transform-types --import ./tools/node/register.mjs mi-script.ts

# Bun, con los paths del workspace
bun run --tsconfig-override ./tools/bun/tsconfig.json mi-script.ts
```

Node ejecuta TypeScript pero no transforma sintaxis como las propiedades del constructor, de ahí
`--experimental-transform-types`. Bun resuelve `@stroma/core` y `@rorqual/harness` con los `paths`
de [`tools/bun/tsconfig.json`](../tools/bun/tsconfig.json); Node necesita el loader
([`tools/node/register.mjs`](../tools/node/register.mjs)) porque no tiene import map.

### Todavía no funcionan

| Comando                                  | Runtime  | Por qué                                                                             |
| ---------------------------------------- | -------- | ----------------------------------------------------------------------------------- |
| `bun test` sobre la suite completa       | Bun      | Los tests importan `@std/assert` (JSR), que Bun no resuelve sin publicar el paquete |
| `node examples/*.ts`                     | Node     | Los ejemplos usan `Deno.env`, `Deno.serve`, `Deno.cwd` y `Deno.Command`             |
| `bun run examples/*.ts`                  | Bun      | Lo mismo, y además `@stroma/core` sin el override de `tsconfig`                     |
| `node tools/node/run.mjs` sin `--import` | Node     | Sin el loader no hay resolución de `@std/assert` ni de los paquetes del workspace   |
| `deno task smoke:*` fuera de Deno        | Node/Bun | Son scripts de Deno que abren sockets, procesos y sesiones reales                   |
| `npm install @rorqual/harness`           | Node     | El paquete no está publicado en npm                                                 |
| `bun add @rorqual/harness`               | Bun      | El paquete no está publicado; JSR tampoco está publicado para consumo externo       |

Los cuatro comandos de suite (`test`, `test:platform`, `test:node`, `test:platform:bun`) están
cubiertos por `deno.json`; `deno task test:platform:bun` añade `~/.bun/bin` al `PATH` porque es
donde el instalador de Bun lo deja.

`bun test` tiene que correr desde la raíz del repo: el preludio que aporta `Deno.test` sale de
[`bunfig.toml`](../bunfig.toml).

---

## 3. Qué puerto aporta cada plataforma

| Puerto              | Deno              | Node                 | Bun                 |
| ------------------- | ----------------- | -------------------- | ------------------- |
| `FileSystemPort`    | `Deno.*`          | `node:fs/promises`   | `node:fs/promises`  |
| `PathPort`          | `Deno.*`          | `node:fs/promises`   | `node:fs/promises`  |
| `SessionFileSystem` | `Deno.*`          | `node:fs/promises`   | `node:fs/promises`  |
| `CommandRunner`     | `Deno.Command`    | `node:child_process` | `Bun.spawn`         |
| `WebResolver`       | `Deno.resolveDns` | `node:dns/promises`  | `node:dns/promises` |
| `ServeFn`           | `Deno.serve`      | `node:http`          | `Bun.serve`         |
| `StdinPort`         | `Deno.stdin`      | `node:readline`      | `Bun.stdin`         |
| `environment`       | `Deno.env`        | `process.env`        | `Bun.env`           |

Bun comparte los puertos de filesystem, sesiones y resolución con Node a propósito: Bun implementa
`node:fs` y `node:dns`, y `Bun.dns.lookup` devuelve una sola dirección, que no basta para el bloqueo
de red privada (necesita **todas** las que publica el host).

---

## 4. Diferencias que el contrato absorbe

- **Errores.** Node y Bun informan `code` (`ENOENT`, `ENOTDIR`, `EACCES`, `EPERM`, `ELOOP`); el
  adaptador lo traduce al `name` que las capacidades leen (`NotFound`, `NotADirectory`,
  `PermissionDenied`, `FilesystemLoop`) y conserva el original como `cause`.
- **Grupos de procesos.** Node usa `detached` + `kill(-pid)` (y `taskkill /T` en Windows), así que
  abortar mata a los descendientes de un `sh -c`. **`Bun.spawn` no expone grupos** (**P10.5**):
  abortar mata al hijo directo.
- **Bind del servidor.** `Deno.serve` lanza de forma síncrona si no puede escuchar; `node:http` y
  `Bun.serve` no tienen ese canal (**P10.4**): en Node el error se propaga desde el handler de
  `error`.
- **Permisos.** Deno pide `--allow-*`; Node y Bun no tienen ese modelo. Una capacidad denegada lo es
  por su política (`approval`, roots, allowlists), no por el runtime.

---

## 5. Qué falta

1. **Publicar** `@stroma/core` y `@rorqual/harness` (npm y/o JSR) para que un proyecto Node o Bun
   pueda instalarlos en vez de mapear el repo.
2. **Portar los ejemplos** a las tres plataformas o escribir un ejemplo por runtime. Hoy los
   `examples/*.ts` son de Deno y siguen siendo el humo manual de la suite.
3. **Suite completa bajo Bun**: necesita resolver `@std/assert` (publicación, o un vendor del
   paquete). El contrato de la plataforma ya corre.
4. **Smokes cruzados**: los smokes de `fs`, `shell`, `http` y `web-cap` solo corren en Deno; el
   contrato de conformidad cubre esos mismos puertos contra Node y Bun, pero no el recorrido
   completo del harness con LLM y SSE.
