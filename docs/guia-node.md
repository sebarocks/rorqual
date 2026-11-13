# Guía: Rorqual en Node

**Estado:** la plataforma de Node está implementada y verificada con el contrato de conformidad
compartido. Esta guía usa **solo Node**: no hace falta Deno para la librería, los ejemplos ni los
tests de la plataforma.

Verificado con Node 24.15 y Node 26.12, sin flags de transformación.

Para Bun, ver [`guia-bun.md`](guia-bun.md). Para el harness en general y las rutas HTTP, ver
[`guia-uso.md`](guia-uso.md).

---

## 1. Requisitos

- Node 24.15+ (`node --version`). Probado en Node 24.15 LTS y 26.12, sin flags de transformación.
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
  bearerIdentityComponent,
  carrierComponent,
  eventsComponent,
  healthComponent,
  jsonWireComponent,
  limitsComponent,
  type Llm,
  llmProvider,
  ownerAccessComponent,
  runManagerComponent,
  sessionRoutesComponent,
  sessionStoreComponent,
  sseComponent,
  toolsProvider,
  trustComponent,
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
  directory: `${process.env.RORQUAL_HOME ?? `${process.env.HOME}/.rorqual`}/sessions`,
  workspace: process.cwd(), // queda en la cabecera v6 y agrupa la sesión
  fileSystem: nodeSessionFileSystem,
  composition: [agentComponent()],
})).await()
await ctx.use(runManagerComponent()).await()
// Superficie HTTP: el carrier corre el pipeline que la composición declara, en ese orden.
await ctx.use(jsonWireComponent()).await()
await ctx.use(trustComponent({ trustedHosts: [] })).await()
await ctx.use(bearerIdentityComponent({ token: authToken })).await()
await ctx.use(ownerAccessComponent()).await()
await ctx.use(limitsComponent()).await()
await ctx.use(carrierComponent({
  serve: nodeServe,
  pipeline: ["trust", "identity", "access", "limits"],
})).await()
await ctx.use(healthComponent()).await()
await ctx.use(sessionRoutesComponent()).await()
await ctx.use(sseComponent()).await()
```

Es el mismo catálogo de plugins que montan las composiciones `serve` y `web` del lanzador: la
diferencia entre runtimes son los puertos (`nodeServe`, `nodeSessionFileSystem`). `web` cambia la
identidad por `cookieIdentityComponent` más `authExchangeComponent` y añade `assetsUiComponent`; es
un **primer corte provisional** que hereda el handler de assets y el cliente de `serve --ui` y se
replantea (ver [`modo-serve.md`](modo-serve.md) §11).

Para `shell` añade `shellProvider` con `nodeCommandRunner`, `nodePathPort` y `nodeEnvironment`; para
`web`, `webProvider`. La CLI se monta con `cliComponent` y `nodeStdin`. El patrón completo está en
[`hosts/node/bin.ts`](../hosts/node/bin.ts) y [`examples/README.md`](../examples/README.md).

Los paquetes del workspace se resuelven con el loader del repo
([`tools/node/examples.mjs`](../tools/node/examples.mjs)), un mapa estático que **no consulta el
grafo de Deno**. No hay `node_modules` ni instalación.

---

## 3. Las cuatro formas de uso

Todas las órdenes se ejecutan desde la raíz del repo. No hace falta Deno para ninguna de ellas: son
comandos de Node o de Bun. Las tareas `deno task example:<host>:<modo>` del repo son atajos de
desarrollo, no el modo de ejecutar el runtime.

### 3.1 Como librería (sin credenciales)

```bash
node \
  --import ./tools/node/examples.mjs \
  examples/agent.ts
```

`examples/hello.ts` (Stroma puro) y `examples/loader.ts` (loader declarativo) se ejecutan igual.

### 3.2 CLI interactiva

```bash
node --env-file=.env \
  --import ./tools/node/examples.mjs \
  hosts/node/bin.ts repl
```

Comandos: `/new`, `/sessions`, `/use <id>`, `/history`, `/cancel`, `/tools`, `/delete <id>`,
`/approve [once|workspace] [reason]`, `/deny [once|workspace] [reason]`, `/quit`.

Las sesiones se persisten en el **home** (`RORQUAL_HOME` o `$HOME/.rorqual/sessions`); con `--local`
van a `<workspace>/.rorqual/sessions`. La composición `default` del bin no monta
`approvalComponent`, así que `/approve` y `/deny` solo tienen efecto en una composición que incluya
la capacidad: la `capabilities`, que se elige con un perfil (M13). Cuando una tool pide
autorización, el REPL espera `y` (permitir una vez), `n` (denegar) o `a` (recordar en el workspace);
`/quit` y Ctrl-C cancelan la solicitud pendiente.

```bash
# El home siembra profiles/dev y profiles/creator en el primer arranque: no hace falta crearlos.
# `dev` elige `capabilities` (fs de lectura y escritura, shell) y el modo `repl`; `creator` elige
# la composición de autoría y despliegue.
node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts --profile dev repl

# Sin montar: valida la selección y las capacidades.
node --import ./tools/node/examples.mjs hosts/node/bin.ts --show repl --profile dev
```

`--list-profiles` lista lo que hay y `--local` deja sesiones y extensiones en el workspace.

### 3.3 Servidor HTTP + SSE

```bash
node --env-file=.env \
  --import ./tools/node/examples.mjs \
  hosts/node/bin.ts serve
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Comprobación rápida:

```bash
TOKEN="$(grep '^RORQUAL_HTTP_TOKEN=' .env | cut -d= -f2-)"
curl -s http://127.0.0.1:8787/health
curl -s -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8787/sessions
```

`--port 8790` cambia el puerto (`RORQUAL_HTTP_PORT` del entorno también se traduce a `--port`). La
credencial se resuelve con `--token`, `RORQUAL_HTTP_TOKEN` o una generada que el bin imprime;
`--anonymous` solo vale para desarrollo. Las rutas están en
[`guia-uso.md`](guia-uso.md#42-servidor-http--sse-con-curl).

### 3.4 Cliente web

El cliente (`web/`) es estático y sin build: `web` monta la API y el cliente **en el mismo puerto y
el mismo origen**, con identidad por cookie.

```bash
node --env-file=.env \
  --import ./tools/node/examples.mjs \
  hosts/node/bin.ts web
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Node lee `web/` con `node:fs` en la primera petición. Abre `http://127.0.0.1:8787` y pega el token
que imprime el bin en el cliente (o arranca con `--token`): lo canjea por la cookie en
`POST /auth/exchange` y de ahí en adelante manda la cookie. `web` no hereda `RORQUAL_HTTP_TOKEN`. Al
ser el mismo origen no hay CORS que configurar y no existe `--ui-port`. El flujo de URL de
lanzamiento (el bin imprime una URL con el token y el canje redirige a `/`) está pendiente; hoy el
bin imprime el token. Ver [`modo-serve.md`](modo-serve.md) §11.

---

## 4. Tests de la plataforma

```bash
node --test \
  ./platforms/node/tests/contract.test.ts \
  ./platforms/node/tests/platform.test.ts
```

Son **29 tests**: los 24 del contrato compartido y 5 propios de Node. No necesitan loader ni Deno:
el contrato solo importa tipos del harness y la plataforma se carga por ruta relativa.

Los tests propios cubren la traducción de `ENOENT`/`ENOTDIR`/`EACCES`/`EPERM`/`ELOOP` a los nombres
que leen las capacidades, un `EACCES` real de `node:fs`, el entorno del proceso y `nodePathStyle`.
El contrato compartido está en
[`tools/platform-contract/contract.ts`](../tools/platform-contract/contract.ts).

---

## 5. Qué puerto aporta Node

| Puerto                | Implementación       |
| --------------------- | -------------------- |
| `LocalFileSystemPort` | `node:fs/promises`   |
| `PathPort`            | `node:fs/promises`   |
| `SessionFileSystem`   | `node:fs/promises`   |
| `CommandRunner`       | `node:child_process` |
| `ServeFn`             | `node:http`          |
| `StdinPort`           | `node:readline`      |
| `environment`         | `process.env`        |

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

| Síntoma                                  | Causa y solución                                                                          |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `ERR_MODULE_NOT_FOUND: @rorqual/harness` | Falta `--import ./tools/node/examples.mjs`.                                               |
| `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`      | Sintaxis TS que Node no puede borrar (enum, parameter properties): usa sintaxis erasable. |
| `EADDRINUSE`                             | Cambia `--port` (o `RORQUAL_HTTP_PORT`).                                                  |
| `401` en la API                          | Token incorrecto o falta `Authorization: Bearer`.                                         |
| El navegador no conecta                  | En `web`, comprueba el canje de la cookie; en `serve` desde otro origen, `--origins`.     |
| Las variables de `.env` no llegan        | Node no carga `.env` solo: añade `--env-file=.env`.                                       |
| Un error menciona `deno`                 | Estás usando el loader de la suite (`register.mjs`); para ejemplos usa `examples.mjs`.    |

---

## 8. Lo que esta guía no cubre

- **La suite completa del harness en Node** (`tools/node/run.mjs`) sigue leyendo el grafo de Deno
  para resolver `@std/assert` (**P10.3**). No es necesaria para la plataforma, los ejemplos ni los
  tests de esta guía.
- **Node 26.** La suite completa corre también en Node 26.12 (408) sin flags: el núcleo y los tests
  usan sintaxis erasable. Node 24 LTS sigue siendo la referencia; Node 26 entra en LTS este mes.
- **La publicación** de `@rorqual/harness` y `@rorqual/platform-node` en npm sigue pendiente. Por
  eso se ejecuta desde el repo con el loader, en vez de con `npm install`.
- **Los smokes** (`smoke:http`, `smoke:web`, …) son scripts de Deno y no forman parte de esta guía.

---

## Enlaces

- [`platforms/node/`](../platforms/node/) — implementación y ejemplos.
- [`tools/node/examples.mjs`](../tools/node/examples.mjs) — loader de los ejemplos.
- [`docs/guia-bun.md`](guia-bun.md) — la misma guía para Bun.
- [`docs/guia-uso.md`](guia-uso.md) — harness, rutas HTTP y capacidades.
