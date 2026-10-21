# Guía: Rorqual en Node

**Estado:** la plataforma de Node está implementada y verificada con el contrato de conformidad
compartido. Esta guía usa **solo Node**: no hace falta Deno para la librería, los ejemplos ni los
tests de la plataforma.

Verificado con Node 24.15.

Para Bun, ver [`guia-bun.md`](guia-bun.md). Para el harness en general y las rutas HTTP, ver
[`guia-uso.md`](guia-uso.md).

---

## 1. Requisitos

- Node 24.15 o superior (`node --version`).
- Estar en la raíz del repo.
- Para la CLI y el servidor HTTP: `.env` con `OPENAI_API_KEY`, `OPENAI_MODEL` y `RORQUAL_HTTP_TOKEN`
  (y `OPENAI_BASE_URL` si usas un gateway compatible). El `.env` del repo ya los trae. Node **no**
  carga `.env` solo: los comandos usan `--env-file=.env`.
- No hace falta Deno.

---

## 2. Composición mínima

El harness no aporta puertos: el entrypoint elige `@rorqual/platform-node` y los pasa. Un esqueleto
con los puertos que usan los ejemplos:

```ts
import { Context } from "@stroma/core"
import {
  agentComponent,
  eventsComponent,
  httpComponent,
  type Llm,
  llmProvider,
  runManagerComponent,
  sessionStoreComponent,
  sseComponent,
  toolsProvider,
} from "@rorqual/harness"
import { nodeServe, nodeSessionFileSystem } from "@rorqual/platform-node"

const ctx = Context.create()
const llm: Llm = { complete: () => Promise.resolve({ content: "hola" }) }
const authToken = process.env.RORQUAL_HTTP_TOKEN
if (!authToken) throw new Error("Set RORQUAL_HTTP_TOKEN")

await ctx.use(eventsComponent()).await()
await ctx.use(llmProvider(llm)).await()
await ctx.use(toolsProvider([])).await()
await ctx.use(sessionStoreComponent({
  directory: ".rorqual/sessions",
  fileSystem: nodeSessionFileSystem,
  composition: [agentComponent()],
})).await()
await ctx.use(runManagerComponent()).await()
await ctx.use(httpComponent({ serve: nodeServe, authToken })).await()
await ctx.use(sseComponent()).await()
```

Para `shell` añade `shellProvider` con `nodeCommandRunner`, `nodePathPort` y `nodeEnvironment`; para
`web`, `webProvider` con `nodeResolver`. La CLI se monta con `cliComponent` y `nodeStdin`. El patrón
completo está en [`platforms/node/examples/http.ts`](../platforms/node/examples/http.ts) y
[`examples/README.md`](../examples/README.md).

Los paquetes del workspace se resuelven con el loader del repo
([`tools/node/examples.mjs`](../tools/node/examples.mjs)), un mapa estático que **no consulta el
grafo de Deno**. No hay `node_modules` ni instalación.

---

## 3. Las cuatro formas de uso

Todas las órdenes se ejecutan desde la raíz del repo.

### 3.1 Como librería (sin credenciales)

```bash
node --experimental-transform-types \
  --import ./tools/node/examples.mjs \
  examples/agent.ts
```

`examples/hello.ts` (Stroma puro) y `examples/loader.ts` (loader declarativo) se ejecutan igual.

### 3.2 CLI interactiva

```bash
node --experimental-transform-types --env-file=.env \
  --import ./tools/node/examples.mjs \
  platforms/node/examples/cli.ts
```

Comandos: `/new`, `/sessions`, `/use <id>`, `/history`, `/cancel`, `/tools`, `/delete <id>`,
`/approve <id> allow|deny [reason]`, `/quit`.

Las sesiones se persisten en `.rorqual/sessions`. Este ejemplo no monta `approvalComponent`, así que
`/approve` solo tiene efecto en una composición que incluya la capacidad.

### 3.3 Servidor HTTP + SSE

```bash
node --experimental-transform-types --env-file=.env \
  --import ./tools/node/examples.mjs \
  platforms/node/examples/http.ts
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Comprobación rápida:

```bash
TOKEN="$(grep '^RORQUAL_HTTP_TOKEN=' .env | cut -d= -f2-)"
curl -s http://127.0.0.1:8787/health
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/sessions
```

`RORQUAL_HTTP_PORT` cambia el puerto (`RORQUAL_HTTP_PORT=8790 node ...`). El servidor falla cerrado:
sin `RORQUAL_HTTP_TOKEN` y sin `allowAnonymous` no arranca. Las rutas están en
[`guia-uso.md`](guia-uso.md#42-servidor-http--sse-con-curl).

### 3.4 Cliente web

El cliente (`web/`) es estático y sin build. Hacen falta dos procesos.

Terminal 1, el harness (paso 3.3). Terminal 2:

```bash
node --experimental-transform-types \
  --import ./tools/node/examples.mjs \
  platforms/node/examples/web.ts
# -> Rorqual web on http://127.0.0.1:8788
```

Abre `http://127.0.0.1:8788`, pon la API `http://127.0.0.1:8787` y el token de `.env`. El origen del
cliente debe estar en `RORQUAL_HTTP_ORIGINS`; el `.env` del repo ya apunta a
`http://127.0.0.1:8788`. Si cambias el puerto del cliente, expórtalo en esa terminal
(`RORQUAL_WEB_PORT=8790 node ...`) y actualiza `RORQUAL_HTTP_ORIGINS` en `.env`.

---

## 4. Tests de la plataforma

```bash
node --experimental-transform-types --test \
  ./platforms/node/tests/contract.test.ts \
  ./platforms/node/tests/platform.test.ts
```

Son **12 tests**: los 8 del contrato compartido y 4 propios de Node. No necesitan loader ni Deno: el
contrato solo importa tipos del harness y la plataforma se carga por ruta relativa.

Los tests propios cubren la traducción de `ENOENT`/`ENOTDIR`/`EACCES`/`EPERM`/`ELOOP` a los nombres
que leen las capacidades, un `EACCES` real de `node:fs`, el entorno del proceso y `nodePathStyle`.
El contrato compartido está en
[`tools/platform-contract/contract.ts`](../tools/platform-contract/contract.ts).

---

## 5. Qué puerto aporta Node

| Puerto              | Implementación       |
| ------------------- | -------------------- |
| `FileSystemPort`    | `node:fs/promises`   |
| `PathPort`          | `node:fs/promises`   |
| `SessionFileSystem` | `node:fs/promises`   |
| `CommandRunner`     | `node:child_process` |
| `WebResolver`       | `node:dns/promises`  |
| `ServeFn`           | `node:http`          |
| `StdinPort`         | `node:readline`      |
| `environment`       | `process.env`        |

---

## 6. Diferencias que el contrato absorbe

- **Errores.** Node informa `code` (`ENOENT`, `ENOTDIR`, `EACCES`, `EPERM`, `ELOOP`); el adaptador
  lo traduce al `name` que leen las capacidades (`NotFound`, `NotADirectory`, `PermissionDenied`,
  `FilesystemLoop`) y conserva el original como `cause`.
- **Grupos de procesos.** El runner usa `detached` + `kill(-pid)` (y `taskkill /T` en Windows), así
  que abortar mata a los descendientes de un `sh -c`.
- **Bind del servidor.** `node:http` no lanza al escuchar: el fallo de bind se propaga desde el
  handler de `error` (**P10.4**), y `onListen` puede llegar después de montar el componente. Espera
  la dirección como promesa; no asumas que ya está.
- **Permisos.** Node no tiene un modelo de permisos por proceso: una capacidad se deniega por su
  política (`approval`, roots, allowlists), no por el runtime.

---

## 7. Problemas comunes

| Síntoma                                              | Causa y solución                                                                       |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `ERR_MODULE_NOT_FOUND: @rorqual/harness`             | Falta `--import ./tools/node/examples.mjs`.                                            |
| `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`                  | Falta `--experimental-transform-types`.                                                |
| `EADDRINUSE`                                         | Cambia `RORQUAL_HTTP_PORT` o `RORQUAL_WEB_PORT`.                                       |
| `401` en la API                                      | Token incorrecto o falta `Authorization: Bearer`.                                      |
| El navegador no conecta                              | CORS: el origen debe estar en `RORQUAL_HTTP_ORIGINS`.                                  |
| Las variables de `.env` no llegan                    | Node no carga `.env` solo: añade `--env-file=.env`.                                    |
| Un error menciona `deno`                             | Estás usando el loader de la suite (`register.mjs`); para ejemplos usa `examples.mjs`. |
| El aviso `ExperimentalWarning: Transform Types` sale | Es esperado con Node 24 y `--experimental-transform-types`.                            |

---

## 8. Lo que esta guía no cubre

- **La suite completa del harness en Node** (`tools/node/run.mjs`) sigue leyendo el grafo de Deno
  para resolver `@std/assert` (**P10.3**). No es necesaria para la plataforma, los ejemplos ni los
  tests de esta guía.
- **La publicación** de `@rorqual/harness` y `@rorqual/platform-node` en npm sigue pendiente. Por
  eso se ejecuta desde el repo con el loader, en vez de con `npm install`.
- **Los smokes** (`smoke:http`, `smoke:web`, …) son scripts de Deno y no forman parte de esta guía.

---

## Enlaces

- [`platforms/node/`](../platforms/node/) — implementación y ejemplos.
- [`tools/node/examples.mjs`](../tools/node/examples.mjs) — loader de los ejemplos.
- [`docs/guia-bun.md`](guia-bun.md) — la misma guía para Bun.
- [`docs/guia-uso.md`](guia-uso.md) — harness, rutas HTTP y capacidades.
