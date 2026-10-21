# Guía rápida: Rorqual en Node y Bun

**Estado:** los adaptadores de Node y Bun están implementados y verificados con el contrato de
conformidad compartido. Cada plataforma tiene ya sus **ejemplos** (CLI, HTTP/SSE, web y el smoke de
servidor) y sus **tests** con el runner nativo. La **publicación** de los paquetes sigue pendiente;
lo que todavía no funciona está en la tabla de abajo.

Verificado con Deno 2.9.7, Node 24.15 y Bun 1.4.3.

---

## 1. Composición mínima

El harness no aporta puertos: cada entrypoint elige la plataforma y los pasa. La forma es idéntica
en los tres runtimes; cambia el módulo de plataforma.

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

| Comando                          | Runtime | Qué hace                                                                |
| -------------------------------- | ------- | ----------------------------------------------------------------------- |
| `deno task test`                 | Deno    | 408 de la suite del harness, sin permisos                               |
| `deno task test:node`            | Node    | 408 de la suite, con el loader del repo                                 |
| `deno task test:platform:deno`   | Deno    | 11: 8 del contrato + 3 propias (con permisos)                           |
| `deno task test:platform:node`   | Node    | 12: 8 del contrato + 4 propias; sin loader ni `deno`                    |
| `deno task test:platform:bun`    | Bun     | 11: 8 del contrato + 3 propias                                          |
| `deno task check`                | Deno    | Type-check de los entrypoints y de las tres plataformas                 |
| `deno task check:no-deno`        | Deno    | El harness no nombra ningún host; las plataformas están en `platforms/` |
| `deno lint` / `deno fmt --check` | Deno    | Lint y formato de todo el workspace                                     |

### Correr Stroma solo

Stroma no toca el host, así que no necesita plataforma: solo un runtime que ejecute TypeScript y
resuelva `@stroma/core`. Los dos ejemplos de Stroma corren tal cual en Node y en Bun:

| Ejemplo              | Node                                                                                        | Bun                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `examples/hello.ts`  | `node --experimental-transform-types --import ./tools/node/examples.mjs examples/hello.ts`  | `bun run --tsconfig-override ./tools/bun/tsconfig.json examples/hello.ts`  |
| `examples/loader.ts` | `node --experimental-transform-types --import ./tools/node/examples.mjs examples/loader.ts` | `bun run --tsconfig-override ./tools/bun/tsconfig.json examples/loader.ts` |

El `--import` de Node es el resolvedor del repo
([`tools/node/examples.mjs`](../tools/node/examples.mjs)): sin él, `@stroma/core` no existe para
Node. Es un mapa estático de los paquetes del workspace, así que **no necesita Deno**. En Bun hacen
falta los `paths` de [`tools/bun/tsconfig.json`](../tools/bun/tsconfig.json). El loader de Stroma
funciona en los dos porque `base` es explícita y el `import()` dinámico de `.ts` existe en ambos
runtimes.

### Smoke de servidor por plataforma

Cada plataforma trae un ejemplo ejecutable que monta un servidor HTTP con sesiones, crea una sesión
por HTTP, lanza un run con un LLM de mentira y lee el transcript. No pide red externa ni
credenciales:

| Comando                        | Runtime | Qué prueba                                                   |
| ------------------------------ | ------- | ------------------------------------------------------------ |
| `deno task example:deno:serve` | Deno    | `denoServe` + `denoSessionFileSystem` contra el harness real |
| `deno task example:node:serve` | Node    | `nodeServe` + `nodeSessionFileSystem`                        |
| `deno task example:bun:serve`  | Bun     | `bunServe` + `bunSessionFileSystem`                          |

`example:deno`, `example:node` y `example:bun` son alias de los tres anteriores.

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
# Node, con el mapa de paquetes del workspace (no necesita Deno)
node --experimental-transform-types --import ./tools/node/examples.mjs mi-script.ts

# Bun, con los paths del workspace
bun run --tsconfig-override ./tools/bun/tsconfig.json mi-script.ts
```

Node ejecuta TypeScript pero no transforma sintaxis como las propiedades del constructor, de ahí
`--experimental-transform-types`. Bun resuelve `@stroma/core` y `@rorqual/harness` con los `paths`
de [`tools/bun/tsconfig.json`](../tools/bun/tsconfig.json); Node necesita un loader porque no tiene
import map. Para un script que solo importa los paquetes del workspace, `examples.mjs` basta; la
suite completa (`tools/node/run.mjs`) usa `register.mjs`, que lee el grafo de Deno (P10.3).

### Las cuatro formas, por runtime

Las tres formas que tocan el host tienen un entrypoint por plataforma; la librería es host-free y se
comparte.

| Forma           | Deno                          | Node                          | Bun                          |
| --------------- | ----------------------------- | ----------------------------- | ---------------------------- |
| CLI interactiva | `deno task example:deno:cli`  | `deno task example:node:cli`  | `deno task example:bun:cli`  |
| HTTP + SSE      | `deno task example:deno:http` | `deno task example:node:http` | `deno task example:bun:http` |
| Cliente web     | `deno task example:deno:web`  | `deno task example:node:web`  | `deno task example:bun:web`  |
| Como librería   | `deno run examples/agent.ts`  | ver el comando de abajo       | ver el comando de abajo      |

Las tareas de Node incluyen `--experimental-transform-types`, el loader mínimo de ejemplos
([`tools/node/examples.mjs`](../tools/node/examples.mjs), que no consulta el grafo de Deno) y
`--env-file=.env`; las de Bun incluyen su `tsconfig` (y Bun carga `.env` solo). Los tres archivos de
cada forma son casi idénticos a propósito: la diferencia es exactamente lo que cambia de un runtime
a otro.

La forma de librería no depende del host, así que `examples/agent.ts` corre en los tres:

```bash
deno run examples/agent.ts
node --experimental-transform-types --import ./tools/node/examples.mjs examples/agent.ts
bun run --tsconfig-override ./tools/bun/tsconfig.json examples/agent.ts
```

### Node: receta rápida

Desde la raíz del repo, con Node 24.15 (no hace falta Deno):

```bash
# 1) librería (sin credenciales)
node --experimental-transform-types --import ./tools/node/examples.mjs examples/agent.ts

# 2) CLI interactiva (necesita .env con OPENAI_API_KEY y OPENAI_MODEL)
node --experimental-transform-types --env-file=.env \
  --import ./tools/node/examples.mjs platforms/node/examples/cli.ts

# 3) servidor HTTP/SSE (necesita .env con RORQUAL_HTTP_TOKEN)
node --experimental-transform-types --env-file=.env \
  --import ./tools/node/examples.mjs platforms/node/examples/http.ts

# 4) cliente web, en otra terminal (primero el harness del paso 3)
node --experimental-transform-types \
  --import ./tools/node/examples.mjs platforms/node/examples/web.ts
```

El cliente queda en `http://127.0.0.1:8788` y el harness en `http://127.0.0.1:8787`. Si cambias
`RORQUAL_WEB_PORT`, actualiza `RORQUAL_HTTP_ORIGINS` en `.env` (por defecto ya apunta a 8788). El
`.env` del repo ya trae el proveedor OpenRouter y el token; si no existe, exporta `OPENAI_API_KEY`,
`OPENAI_MODEL`, `OPENAI_BASE_URL` y `RORQUAL_HTTP_TOKEN`.

Los atajos `deno task example:node:cli|http|web` hacen lo mismo, pero requieren Deno como runner de
tareas. `test:node` usa `tools/node/register.mjs` y sí necesita `deno` en `PATH` (P10.3).

### Todavía no funcionan

| Comando                                  | Runtime  | Por qué                                                                                                                                  |
| ---------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `bun test` sobre la suite completa       | Bun      | Los tests importan `@std/assert` (JSR), que Bun no resuelve sin publicar el paquete                                                      |
| `node examples/openai-agent.ts` etc.     | Node     | Los ejemplos que quedan en `examples/` son de Deno (`Deno.env`, `Deno.serve`, …); `hello.ts`, `loader.ts` y `agent.ts` sí corren en Node |
| `bun run examples/openai-agent.ts` etc.  | Bun      | Lo mismo para los que usan `Deno`; los host-free necesitan el override de `tsconfig`                                                     |
| `node tools/node/run.mjs` sin `--import` | Node     | Sin el loader no hay resolución de `@std/assert` ni de los paquetes del workspace                                                        |
| `deno task smoke:*` fuera de Deno        | Node/Bun | Son scripts de Deno que abren sockets, procesos y sesiones reales                                                                        |
| `npm install @rorqual/harness`           | Node     | El paquete no está publicado en npm                                                                                                      |
| `bun add @rorqual/harness`               | Bun      | El paquete no está publicado; JSR tampoco está publicado para consumo externo                                                            |

Los comandos de suite están cubiertos por `deno.json`; `deno task test:platform` es un alias de
`test:platform:deno`, y `deno task test:platform:bun` añade `~/.bun/bin` al `PATH` porque es donde
el instalador de Bun lo deja. `test:platform:node` no necesita el loader de Deno: el contrato solo
importa tipos del harness y la plataforma se carga por ruta relativa.

`bun test` tiene que correr desde la raíz del repo: el preludio que aporta `Deno.test` sale de
[`bunfig.toml`](../bunfig.toml). Los tests de plataforma no lo necesitan: usan `bun:test`
directamente.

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

1. **Publicar** `@stroma/core`, `@rorqual/harness` y los paquetes de plataforma (npm y/o JSR) para
   que un proyecto Node o Bun pueda instalarlos en vez de mapear el repo.
2. **Suite completa bajo Bun**: necesita resolver `@std/assert` (publicación, o un vendor del
   paquete). Los tests de plataforma ya corren con `bun:test` nativo.
3. **Smokes cruzados**: los smokes de `fs`, `shell`, `http` y `web-cap` solo corren en Deno; el
   contrato de conformidad cubre esos mismos puertos contra Node y Bun, pero no el recorrido
   completo del harness con LLM y SSE.
4. **Loader en Node para la suite del harness**: `test:node` sigue necesitando `deno` en `PATH` para
   leer el grafo (P10.3). Los ejemplos (`examples.mjs`) y los tests de plataforma ya no lo
   necesitan; la suite completa sí.
