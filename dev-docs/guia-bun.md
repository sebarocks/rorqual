# Guía: Rorqual en Bun

**Estado:** la plataforma de Bun está implementada y verificada con el contrato de conformidad
compartido. Esta guía usa **solo Bun**: no hace falta Deno para la librería, los ejemplos ni los
tests de la plataforma.

Verificado con Bun 1.4.3.

Para Node, ver [`guia-node.md`](guia-node.md). Para el harness en general y las rutas HTTP, ver
[`guia-uso.md`](guia-uso.md).

---

## 1. Requisitos

- Bun 1.4.3 o superior (`bun --version`).
- Estar en la raíz del repo.
- Para `ask`, `repl` y `serve`, configura primero una ruta lista y un modelo por defecto.
- Bun carga `.env` automáticamente desde el directorio de trabajo, pero no es obligatorio para usar
  un proveedor ya configurado.
- No hace falta Deno.

---

## 2. Composición mínima

El harness no aporta puertos: el entrypoint elige `@rorqual/platform-bun` y los pasa. Un esqueleto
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
import { bunServe, bunSessionFileSystem } from "@rorqual/platform-bun"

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
  fileSystem: bunSessionFileSystem,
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
  serve: bunServe,
  pipeline: ["trust", "identity", "access", "limits"],
})).await()
await ctx.use(healthComponent()).await()
await ctx.use(sessionRoutesComponent()).await()
await ctx.use(sseComponent()).await()
```

Es el mismo catálogo de plugins que montan las composiciones `serve` y `web` del lanzador: la
diferencia entre runtimes son los puertos (`bunServe`, `bunSessionFileSystem`). `web-basic` cambia
la identidad por `cookieIdentityComponent` más `authLaunchComponent` y `authExchangeComponent`, y
añade `assetsUiComponent`; los assets vienen de los addons descubiertos y la CSP vive en
`rorqual/src/web-assets.ts` (M19, D181, D312).

Para `shell` añade `shellProvider` con `bunCommandRunner`, `bunPathPort` y `bunEnvironment`; para
`web`, `webProvider`. La CLI se monta con `cliComponent` y `bunStdin`. El patrón completo está en
[`hosts/node/bin-bun.ts`](../hosts/node/bin-bun.ts) y [`examples/README.md`](../examples/README.md).

Bun implementa `node:fs`, así que `bunFileSystem` y `bunSessionFileSystem` reutilizan la
implementación de `@rorqual/platform-node`; lo propio de Bun es `Bun.spawn`, `Bun.serve`,
`Bun.stdin` y `Bun.env`.

Los paquetes del workspace se resuelven con los `paths` de
[`tools/bun/tsconfig.json`](../tools/bun/tsconfig.json), que se pasa con `--tsconfig-override`. No
hay `node_modules` ni instalación.

---

## 3. Las cuatro formas de uso

Todas las órdenes se ejecutan desde la raíz del repo. `--tsconfig-override` es necesario porque
`@rorqual/platform-bun` importa `@rorqual/platform-node` por nombre y Bun no tiene el import map del
workspace.

No hace falta Deno para ninguna de ellas: son comandos de Bun. Las tareas
`deno task example:<host>:<modo>` del repo son atajos de desarrollo, no el modo de ejecutar el
runtime.

### 3.1 Como librería (sin credenciales)

```bash
bun run --tsconfig-override ./tools/bun/tsconfig.json examples/agent.ts
```

`examples/hello.ts` (Stroma puro) y `examples/loader.ts` (loader declarativo) se ejecutan igual.

### Configuración inicial de proveedores

```bash
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts config
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts providers list
```

`config` muestra el estado y detecta variables de proveedor presentes en el entorno; pide
confirmación antes de crear una ruta e importar la credencial al almacén. También permite alta
manual, login sin eco, reconexión y elección del modelo predeterminado. Los cambios confirmados se
guardan inmediatamente; salir no los revierte. Bun puede cargar `.env` automáticamente, pero eso no
crea proveedores al ejecutar `repl` o `serve`. No pongas secretos reales en ejemplos ni los subas al
repositorio.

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
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts repl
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
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts --profile dev repl

# Sin montar: valida la selección y las capacidades.
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts --show repl --profile dev
```

`--list-profiles` lista lo que hay y `--local` deja sesiones y extensiones en el workspace.

### 3.3 Servidor HTTP + SSE

```bash
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts serve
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
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts web-basic
# -> Rorqual web-basic on http://127.0.0.1:8787/
```

Bun importa los assets web como texto (`with { type: "text" }`); no necesita bundler ni permisos de
disco. Abre el **enlace de lanzamiento** que imprime el bin
(`http://127.0.0.1:8787/auth/launch?t=…`): deja la cookie `HttpOnly` y redirige al cliente. Es de un
solo uso y no muestra el token del operador; reiniciar emite otro. `web-basic` y `web-a2ui` no
heredan `RORQUAL_HTTP_TOKEN`; para una credencial estable entre reinicios, `--token` más
`POST /auth/exchange`. Al ser el mismo origen no hay CORS que configurar y no existe `--ui-port`.

---

## 4. Tests de la plataforma

```bash
bun test --tsconfig-override ./tools/bun/tsconfig.json ./platforms/bun/tests
```

Son **30 tests**: los 26 del contrato compartido y 4 propios de Bun. No necesitan Deno: usan
`bun:test` y las aserciones locales del contrato.

Los tests propios cubren `bunPathStyle`, el entorno del proceso y que `Bun.serve` informe la
dirección antes de devolver el handle. El contrato compartido está en
[`tools/platform-contract/contract.ts`](../tools/platform-contract/contract.ts).

`bun test` desde la raíz carga el preludio de [`bunfig.toml`](../bunfig.toml) para la suite del
harness. Los tests de plataforma no lo necesitan: importan `bun:test` directamente.

---

## 5. Qué puerto aporta Bun

| Puerto                | Implementación                           |
| --------------------- | ---------------------------------------- |
| `LocalFileSystemPort` | `node:fs/promises` (reutilizado de Node) |
| `PathPort`            | `node:fs/promises` (reutilizado de Node) |
| `SessionFileSystem`   | `node:fs/promises` (reutilizado de Node) |
| `CommandRunner`       | `Bun.spawn`                              |
| `ServeFn`             | `Bun.serve`                              |
| `StdinPort`           | `Bun.stdin`                              |
| `environment`         | `Bun.env`                                |

---

## 6. Diferencias que el contrato absorbe

- **Errores.** Bun informa los mismos `code` POSIX que Node; el adaptador los traduce al `name` que
  leen las capacidades y conserva el original como `cause`.
- **Grupos de procesos.** **`Bun.spawn` no expone grupos** (**P10.5**): abortar mata al hijo
  directo, no al árbol que cuelgue de un `sh -c`.
- **Bind del servidor.** `Bun.serve` hace el bind de forma inmediata, así que `onListen` recibe la
  dirección antes de que el componente termine de montarse.
- **Entorno.** Bun carga `.env` automáticamente y `bunEnvironment` entrega solo las entradas que son
  cadenas.
- **Permisos.** Bun no tiene un modelo de permisos por proceso: una capacidad se deniega por su
  política (`approval`, roots, allowlists), no por el runtime.

---

## 7. Problemas comunes

| Síntoma                                       | Causa y solución                                                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `Cannot find module '@rorqual/platform-node'` | Falta `--tsconfig-override ./tools/bun/tsconfig.json`.                                                                    |
| `Cannot find module '@rorqual/harness'`       | Falta el mismo override; ejecuta desde la raíz del repo.                                                                  |
| `EADDRINUSE`                                  | Cambia `--port` (o `RORQUAL_HTTP_PORT`).                                                                                  |
| `401` en la API                               | Token incorrecto o falta `Authorization: Bearer`.                                                                         |
| El navegador no conecta                       | En `web-basic` o `web-a2ui`, abre el enlace de lanzamiento que imprime el bin; en `serve` desde otro origen, `--origins`. |
| Las variables de `.env` no llegan             | Bun las carga desde el directorio de trabajo; ejecuta desde la raíz.                                                      |
| `bun test` de la suite completa falla         | Es esperado: los tests del harness importan `@std/assert` (JSR). Usa los tests de plataforma.                             |
| Un `run_command` no mata a los descendientes  | `Bun.spawn` no expone grupos de procesos (**P10.5**).                                                                     |

---

## 8. Lo que esta guía no cubre

- **La suite completa del harness bajo Bun** sigue bloqueada por `@std/assert` (JSR): Bun no lo
  resuelve sin publicar el paquete. Los tests de plataforma y los ejemplos sí funcionan.
- **La publicación** de `@rorqual/harness` y `@rorqual/platform-bun` sigue pendiente. Por eso se
  ejecuta desde el repo con el `tsconfig`, en vez de con `bun add`.
- **Los smokes** (`smoke:http`, `smoke:web`, …) son scripts de Deno y no forman parte de esta guía.

---

## Enlaces

- [`platforms/bun/`](../platforms/bun/) — implementación y ejemplos.
- [`tools/bun/tsconfig.json`](../tools/bun/tsconfig.json) — `paths` del workspace para Bun.
- [`dev-docs/guia-node.md`](guia-node.md) — la misma guía para Node.
- [`dev-docs/guia-uso.md`](guia-uso.md) — harness, rutas HTTP y capacidades.
