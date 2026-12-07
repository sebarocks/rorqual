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
- Para `ask`, `repl` y `serve`, configura primero una ruta lista y un modelo por defecto.
- Node no carga `.env` automáticamente. Si lo necesitas, añade `--env-file=.env` solo cuando exista
  el archivo; no se requiere para usar un proveedor ya configurado.
- No hace falta Deno.

---

## 2. Composición mínima

El harness no aporta puertos: el entrypoint elige `@rorqual/platform-node` y los pasa. Un esqueleto
con los puertos que usan los ejemplos:

```ts
import { Context } from "@rorqual/stroma"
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
  workspace: process.cwd(), // queda en la cabecera v1 y agrupa la sesión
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
diferencia entre runtimes son los puertos (`nodeServe`, `nodeSessionFileSystem`). `web-basic` cambia
la identidad por `cookieIdentityComponent` más `authLaunchComponent` y `authExchangeComponent`, y
añade `assetsUiComponent`; los assets vienen de los addons descubiertos y la CSP vive en
`rorqual/src/web-assets.ts` (M19, D181, D312).

Para `shell` añade `shellProvider` con `nodeCommandRunner`, `nodePathPort` y `nodeEnvironment`; para
`web`, `webProvider`. La CLI se monta con `cliComponent` y `nodeStdin`. El patrón completo está en
[`hosts/node/bin.ts`](../hosts/node/bin.ts) y [`examples/README.md`](../examples/README.md).

Los paquetes del workspace se resuelven con el loader del repo
([`tools/node/examples.mjs`](../tools/node/examples.mjs)), un mapa estático que **no consulta el
grafo de Deno**. No hay `node_modules` ni instalación.

---

## 3. Las cuatro formas de uso

Todas las órdenes se ejecutan desde la raíz del repo. No hace falta Deno para ninguna de ellas: son
comandos de Node. Las tareas `deno task example:<host>:<modo>` del repo son atajos de desarrollo, no
el modo de ejecutar el runtime.

### 3.1 Como librería (sin credenciales)

```bash
node \
  --import ./tools/node/examples.mjs \
  examples/agent.ts
```

`examples/hello.ts` (Stroma puro) y `examples/loader.ts` (loader declarativo) se ejecutan igual.

### Configuración inicial de proveedores

```bash
node --import ./tools/node/examples.mjs hosts/node/bin.ts config
node --import ./tools/node/examples.mjs hosts/node/bin.ts providers list
```

`config` muestra el estado y detecta variables de proveedor presentes en el entorno; pide
confirmación antes de crear una ruta e importar la credencial al almacén. También permite alta
manual, login sin eco, reconexión y elección del modelo predeterminado. Los cambios confirmados se
guardan inmediatamente; salir no los revierte. Para cargar un `.env` durante la detección, añade
`--env-file=.env` antes de `--import`; también puedes exportar las variables en el entorno. No
pongas secretos reales en ejemplos ni los subas al repositorio.

Las rutas viven en `RORQUAL_HOME/providers.json` (o `$HOME/.rorqual/providers.json` por defecto);
`RORQUAL_PROVIDERS_FILE` permite indicar otro archivo, por ejemplo en CI. No hay rutas montadas por
defecto ni modelos estáticos configurables: `connect` descubre el catálogo y lo guarda en el caché
del home. Una ruta `openai-compatible` necesita una `baseUrl` HTTP(S) explícita; se pueden crear
varias con identificadores y endpoints distintos. El archivo guarda referencias de credencial
`store`, `file` o `env`, no valores. Una referencia `env` explícita sí se resuelve desde el entorno
en cada uso; la detección normal importa al almacén. Un endpoint sin autenticación puede omitir la
credencial. `OPENAI_MODEL` no establece el predeterminado: selecciónalo en `config` o la web.

`ask`, `repl` y `serve` verifican antes de arrancar que el default o la pareja explícita
`--provider` y `--model` indique una ruta lista y un modelo descubierto. ACP comunica el fallo por
JSON-RPC y stderr. La web sí arranca sin proveedor para configurar uno, pero no permite crear
sesiones hasta tener un default utilizable. Consulta los detalles en [`guia-uso.md`](guia-uso.md).

### 3.2 CLI interactiva

```bash
node --import ./tools/node/examples.mjs \
  hosts/node/bin.ts repl
```

Comandos: `/config`, `/new`, `/sessions`, `/use <id>`, `/history`, `/cancel`, `/tools`,
`/delete <id>`, `/approve [once|workspace] [reason]`, `/deny [once|workspace] [reason]`, `/quit`.

Las sesiones se persisten en el **home** (`RORQUAL_HOME` o `$HOME/.rorqual/sessions`); con `--local`
van a `<workspace>/.rorqual/sessions`. `repl` aplica el perfil `dev` sin `--profile`, así que monta
`approval`, `fs` y las tools de proceso; `--profile minimal` arranca el contexto sin herramientas y
sin nada que aprobar. Cuando una tool pide autorización, el REPL espera `y` (permitir una vez), `n`
(denegar) o `a` (recordar en el workspace); `/quit` y Ctrl-C cancelan la solicitud pendiente.
`/config` indica salir y ejecutar el modo `config`; no cambia de modo dentro del REPL.

```bash
# El home siembra profiles/dev y profiles/creator en el primer arranque: no hace falta crearlos.
# `dev` elige `capabilities` (fs de lectura y escritura, shell) y el modo `repl`; `creator` elige
# la composición de autoría y despliegue.
node --import ./tools/node/examples.mjs hosts/node/bin.ts --profile dev repl

# Sin montar: valida la selección y las capacidades.
node --import ./tools/node/examples.mjs hosts/node/bin.ts --show repl --profile dev
```

`--list-profiles` lista lo que hay y `--local` deja sesiones y extensiones en el workspace.

### 3.3 Servidor HTTP + SSE

```bash
node --import ./tools/node/examples.mjs \
  hosts/node/bin.ts serve
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Comprobación rápida:

```bash
# Usa en esta terminal el mismo RORQUAL_HTTP_TOKEN que recibió serve.
: "${RORQUAL_HTTP_TOKEN:?Define el token del servidor en el entorno}"
curl -s http://127.0.0.1:8787/health
curl -s -H "Authorization: Bearer $RORQUAL_HTTP_TOKEN" http://127.0.0.1:8787/sessions
```

`--port 8790` cambia el puerto (`RORQUAL_HTTP_PORT` del entorno también se traduce a `--port`). El
token HTTP de `serve` (distinto de una credencial de proveedor) se resuelve con `--token`,
`RORQUAL_HTTP_TOKEN` o uno generado que el bin imprime; `--anonymous` solo vale para desarrollo. Un
`.env` puede seguir aportando `RORQUAL_HTTP_TOKEN` si el runtime lo carga; es independiente de la
configuración de proveedores. Las rutas están en
[`guia-uso.md`](guia-uso.md#42-servidor-http--sse-con-curl).

### 3.4 Cliente web

Los modos `web-basic` y `web-a2ui` montan la API y su cliente **en el mismo puerto y el mismo
origen**, con identidad por cookie. El cliente básico es estático y sin build.

```bash
node --import ./tools/node/examples.mjs \
  hosts/node/bin.ts web-basic
# -> Rorqual web-basic on http://127.0.0.1:8787/
```

Node lee `web/basic/` con `node:fs` en la primera petición. Abre el **enlace de lanzamiento** que
imprime el bin (`http://127.0.0.1:8787/auth/launch?t=…`): deja la cookie `HttpOnly` y redirige al
cliente. Es de un solo uso y no muestra el token del operador; reiniciar emite otro. `web-basic` y
`web-a2ui` no heredan `RORQUAL_HTTP_TOKEN`; para una credencial estable entre reinicios, `--token`
más `POST /auth/exchange`. Al ser el mismo origen no hay CORS que configurar y no existe
`--ui-port`.

---

## 4. Tests de la plataforma

```bash
node --test \
  ./platforms/node/tests/contract.test.ts \
  ./platforms/node/tests/platform.test.ts
```

Son **38 tests**: los 26 del contrato compartido y 12 propios de Node. No necesitan loader ni Deno:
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

| Síntoma                                  | Causa y solución                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ERR_MODULE_NOT_FOUND: @rorqual/harness` | Falta `--import ./tools/node/examples.mjs`.                                                                               |
| `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`      | Sintaxis TS que Node no puede borrar (enum, parameter properties): usa sintaxis erasable.                                 |
| `EADDRINUSE`                             | Cambia `--port` (o `RORQUAL_HTTP_PORT`).                                                                                  |
| `401` en la API                          | Token incorrecto o falta `Authorization: Bearer`.                                                                         |
| El navegador no conecta                  | En `web-basic` o `web-a2ui`, abre el enlace de lanzamiento que imprime el bin; en `serve` desde otro origen, `--origins`. |
| Las variables de `.env` no llegan        | Node no carga `.env` solo: añade `--env-file=.env`.                                                                       |
| Un error menciona `deno`                 | Estás usando el loader de la suite (`register.mjs`); para ejemplos usa `examples.mjs`.                                    |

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
- [`dev-docs/guia-bun.md`](guia-bun.md) — la misma guía para Bun.
- [`dev-docs/guia-uso.md`](guia-uso.md) — harness, rutas HTTP y capacidades.
