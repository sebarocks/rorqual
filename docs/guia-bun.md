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
- Para la CLI y el servidor HTTP: `.env` con `OPENAI_API_KEY`, `OPENAI_MODEL` y `RORQUAL_HTTP_TOKEN`
  (y `OPENAI_BASE_URL` si usas un gateway compatible). Bun **carga `.env` solo**.
- No hace falta Deno.

---

## 2. Composición mínima

El harness no aporta puertos: el entrypoint elige `@rorqual/platform-bun` y los pasa. Un esqueleto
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
  workspace: process.cwd(), // queda en la cabecera v6 y agrupa la sesión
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
diferencia entre runtimes son los puertos (`bunServe`, `bunSessionFileSystem`). `web` cambia la
identidad por `cookieIdentityComponent` más `authExchangeComponent` y añade `assetsUiComponent`; es
un **primer corte provisional** que hereda el handler de assets y el cliente de `serve --ui` y se
replantea (ver [`modo-serve.md`](modo-serve.md) §11).

Para `shell` añade `shellProvider` con `bunCommandRunner`, `bunPathPort` y `bunEnvironment`; para
`web`, `webProvider`. La CLI se monta con `cliComponent` y `bunStdin`. El patrón completo está en
[`hosts/bun/bin.ts`](../hosts/bun/bin.ts) y [`examples/README.md`](../examples/README.md).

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

### 3.2 CLI interactiva

```bash
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/bun/bin.ts repl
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
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/bun/bin.ts --profile dev repl

# Sin montar: valida la selección y las capacidades.
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/bun/bin.ts --show repl --profile dev
```

`--list-profiles` lista lo que hay y `--local` deja sesiones y extensiones en el workspace.

### 3.3 Servidor HTTP + SSE

```bash
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/bun/bin.ts serve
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
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/bun/bin.ts web
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Bun importa `web/` como texto (`with { type: "text" }`); no necesita bundler ni permisos de disco.
Abre `http://127.0.0.1:8787` y pega el token que imprime el bin en el cliente (o arranca con
`--token`): lo canjea por la cookie en `POST /auth/exchange` y de ahí en adelante manda la cookie.
`web` no hereda `RORQUAL_HTTP_TOKEN`. Al ser el mismo origen no hay CORS que configurar y no existe
`--ui-port`. El flujo de URL de lanzamiento (el bin imprime una URL con el token y el canje redirige
a `/`) está pendiente; hoy el bin imprime el token. Ver [`modo-serve.md`](modo-serve.md) §11.

---

## 4. Tests de la plataforma

```bash
bun test --tsconfig-override ./tools/bun/tsconfig.json ./platforms/bun/tests
```

Son **28 tests**: los 24 del contrato compartido y 4 propios de Bun. No necesitan Deno: usan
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

| Síntoma                                       | Causa y solución                                                                              |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `Cannot find module '@rorqual/platform-node'` | Falta `--tsconfig-override ./tools/bun/tsconfig.json`.                                        |
| `Cannot find module '@rorqual/harness'`       | Falta el mismo override; ejecuta desde la raíz del repo.                                      |
| `EADDRINUSE`                                  | Cambia `--port` (o `RORQUAL_HTTP_PORT`).                                                      |
| `401` en la API                               | Token incorrecto o falta `Authorization: Bearer`.                                             |
| El navegador no conecta                       | En `web`, comprueba el canje de la cookie; en `serve` desde otro origen, `--origins`.         |
| Las variables de `.env` no llegan             | Bun las carga desde el directorio de trabajo; ejecuta desde la raíz.                          |
| `bun test` de la suite completa falla         | Es esperado: los tests del harness importan `@std/assert` (JSR). Usa los tests de plataforma. |
| Un `run_command` no mata a los descendientes  | `Bun.spawn` no expone grupos de procesos (**P10.5**).                                         |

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
- [`docs/guia-node.md`](guia-node.md) — la misma guía para Node.
- [`docs/guia-uso.md`](guia-uso.md) — harness, rutas HTTP y capacidades.
