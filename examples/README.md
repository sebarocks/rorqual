# Examples

Índice y recetas de los ejemplos ejecutables. Ninguno forma parte de `deno test`: los que hablan con
la red o con el disco son **opt-in** y se ejecutan a mano, igual que la prueba contra un proveedor
real del harness de referencia. El catálogo de smokes y su diferencia con la suite están en
[`dev-docs/smoke-tests.md`](../dev-docs/smoke-tests.md).

> Los ejemplos de Stroma, el loader, `openai-agent` y los smokes viven aquí; la forma canónica es
> **Deno**, pero `hello.ts`, `loader.ts` y `agent.ts` también corren en Node y Bun con el loader de
> Node o el `tsconfig` de Bun. Las cuatro formas de uso —CLI, HTTP/SSE, cliente web y librería—
> tienen una copia por runtime en [`platforms/`](../platforms/README.md); sus tareas son
> `example:<runtime>:<forma>` de `deno task`. Para ejecutar sin Deno, ver
> [`dev-docs/guia-node.md`](../dev-docs/guia-node.md) y
> [`dev-docs/guia-bun.md`](../dev-docs/guia-bun.md).

## Requisitos

- Deno 2.9 o superior (la versión con la que se desarrolla el proyecto).
- Node 24.15 o superior y Bun 1.4 o superior solo para las plataformas y sus ejemplos (opcional).
- Para los ejemplos que hablan con un LLM: `OPENAI_API_KEY` y `OPENAI_MODEL`; opcionalmente
  `OPENAI_BASE_URL` para apuntar a un gateway compatible o a un servidor local.

## Variables de entorno

| Variable               | Para qué sirve                                                 |
| ---------------------- | -------------------------------------------------------------- |
| `OPENAI_API_KEY`       | Credencial del proveedor OpenAI-compatible.                    |
| `OPENAI_MODEL`         | Modelo a invocar (por ejemplo `gpt-4o-mini`).                  |
| `OPENAI_BASE_URL`      | Endpoint alternativo; por defecto `https://api.openai.com/v1`. |
| `RORQUAL_HTTP_TOKEN`   | Token `Bearer` que autentica a los clientes del servidor HTTP. |
| `RORQUAL_HTTP_PORT`    | Puerto del servidor; por defecto `8787` (`0` pide uno libre).  |
| `RORQUAL_HTTP_ORIGINS` | Orígenes CORS separados por comas; vacío = solo mismo origen.  |

`.env` está en `.gitignore`. Deno no lo carga solo: pásalo con `--env-file=.env` (y declara el
`--allow-env` correspondiente). Las recetas de abajo usan variables en línea para que se vean.

## Generar el token de Rorqual

El token es una **cadena opaca**: el servidor solo la compara con la cabecera
`Authorization: Bearer`. No se deriva de ninguna clave, no se firma y no se persiste, así que
cualquier valor largo y aleatorio sirve:

```bash
deno task token                                  # 32 bytes en hexadecimal (recomendado)
openssl rand -hex 32                             # equivalente con OpenSSL
deno eval "console.log(crypto.randomUUID())"     # UUID; suficiente para local
```

Guárdalo en `.env` o expórtalo:

```bash
export RORQUAL_HTTP_TOKEN="$(deno task token)"
```

El carrier **falla cerrado** si no hay identidad, pero `serve` arranca sin credencial: traduce
`RORQUAL_HTTP_TOKEN` a `--token` si no se pasa, y si no hay ninguno genera 32 bytes hex, los imprime
y los usa. `web` genera un token por arranque y **no lo imprime**: imprime un enlace de lanzamiento
de un solo uso. `--anonymous` desactiva la autenticación, existe solo para desarrollo y exige
loopback. Con `serve` la única ruta sin autenticación es `GET /health`; con `web` se añaden
`GET /auth/launch` y `POST /auth/exchange`, las dos puertas de entrada a la cookie.

## Ejemplos

### Los modos, por runtime

El arranque es un **modo** del lanzador (M15, M18): `repl` para la CLI, `ask` para una consulta
one-shot, `profile` para instalar un artefacto en un perfil, `serve` para la API HTTP/SSE con bearer
y `web` para la API y el cliente en el mismo origen con cookie. Cada runtime ejecuta el bin de su
arnés (`hosts/<runtime>/bin.ts`); ninguno necesita a los otros:

```bash
# Deno
deno run --env-file=.env --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual" hosts/deno/bin.ts repl

# Node (loader del repo hasta P10.6)
node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts repl

# Bun (tsconfig del repo hasta P10.6; `.env` lo carga solo)
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts repl
```

Cambia `repl` por `ask`, `serve` o `web`. Las tareas `deno task example:<host>:<modo>` son atajos de
desarrollo que envuelven estos comandos; `test:node` (la suite completa) sí necesita `deno` en
`PATH`.

En Deno, `deno task rorqual <modo> [flags]` reúne los permisos del despliegue, `.env` y
`--no-prompt` sin fijar el modo, así que los flags se escriben tal cual:

```bash
deno task rorqual repl
deno task rorqual serve --port 0
deno task rorqual --profile dev web
```

Los `deno run …` de arriba siguen disponibles para ajustar los permisos a mano.

El primer arranque siembra `profiles/dev/profile.json` en el home. `repl` aplica `dev` sin
`--profile`: `read_file`, `write_file`, `edit_file` y `run_command` —la allowlist de `shell` del
despliegue, con aprobación por llamada—. `--profile minimal` rige la composición `minimal`, sin
herramientas. En Deno ese perfil necesita el permiso de ejecución:

```bash
deno run --env-file=.env --allow-env --allow-net \
  --allow-run=cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" \
  hosts/deno/bin.ts --profile dev repl
```

La forma de librería es host-free: `deno run examples/agent.ts` o su equivalente en Node y Bun, con
los comandos de [`Node`](../dev-docs/guia-node.md) y [`Bun`](../dev-docs/guia-bun.md).

### Ejemplo de extensión de usuario

[`modes/telegram.ts`](modes/telegram.ts) es un modo de mensajería que un usuario instala en su
perfil: se ejecuta con `rorqual --profile dev telegram --chat 42 --token $TOKEN` y usa long polling
de Telegram (`getUpdates` con `timeout`), sin webhooks ni puerto público. El `--chat` es la
allowlist; cada chat tiene su sesión y la respuesta vuelve con `sendMessage`. El token es un flag
secreto y el `stop` del handle aborta el poll.

### `hello.ts` — el runtime de Stroma

```bash
deno run examples/hello.ts
```

Composición de componentes, dependencias declarativas, acceso mediado, eventos de lifecycle y
descarga reactiva. No usa el loader ni el harness: es la superficie pública de Stroma.

### `loader.ts` — loader declarativo

```bash
deno run --allow-read examples/loader.ts
```

Carga los componentes locales de [`components/`](components/) desde una configuración declarativa,
la reconcilia (alta, `disabled`), observa la composición y retira el loader. El permiso de lectura
es para el `import()` dinámico de los componentes: la base se pasa explícita
(`new Loader(ctx, { base })`) y el núcleo no consulta el directorio de trabajo.

### `agent.ts` — agent loop con LLM simulado

```bash
deno run examples/agent.ts
```

Un `Llm` de mentira pide una tool de suma y luego responde con el resultado. No requiere
credenciales ni red; sirve para ver el transcript y el ciclo de tool calls.

### `openai-agent.ts` — LLM real (opt-in)

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno run --allow-env --allow-net examples/openai-agent.ts
```

Mismo agent loop contra un endpoint OpenAI-compatible, con la tool `calculate`. Imprime el
transcript completo.

### CLI interactiva — `hosts/deno/bin.ts repl`

```bash
# Deno
OPENAI_API_KEY=... OPENAI_MODEL=... deno run --env-file=.env --allow-env --allow-net \
  --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" hosts/deno/bin.ts repl

# Node
node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts repl

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts repl
```

Comandos: `/new`, `/sessions`, `/use <id>`, `/history`, `/cancel`, `/tools`, `/delete <id>`,
`/approve [once|workspace] [reason]`, `/deny [once|workspace] [reason]`, `/quit`. Las sesiones se
persisten como JSONL en `.rorqual/sessions`. Las ejecuciones no bloquean el lector, así que
`/cancel` sigue disponible mientras el modelo responde. Este ejemplo todavía no monta
`approvalComponent`, así que `/approve` y `/deny` solo tienen efecto con una composición que la
incluya (ver la nota de la ruta de approval más abajo). Cuando la monta, el REPL contesta con
`y`/`n`/`a` y `/quit` cancela la solicitud pendiente.

Atajo de desarrollo: `deno task example:<host>:repl`.

### Consulta rápida — `hosts/deno/bin.ts ask`

```bash
# Deno
deno run --env-file=.env --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual" hosts/deno/bin.ts ask

# Node
node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts ask

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts ask
```

`ask` abre un prompt de terminal, lee una línea y responde una vez. No crea sesión, no usa tools y
no lee archivos del proyecto; solo recibe los hechos allowlisted del host. Con `stdin` en tubería no
se imprime el prompt y la respuesta sigue en `stdout`:

```bash
printf '¿cómo veo los archivos ocultos?\n' | \
  deno run --env-file=.env --allow-env --allow-net \
    --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" hosts/deno/bin.ts ask
```

Atajo de desarrollo: `deno task example:<host>:ask`.

### `session-store.ts` — smoke del store

```bash
deno task smoke:store
```

Ejercita el adapter de Deno contra el sistema de archivos real: persistencia, recuperación perezosa,
cuarentena de un `.jsonl` ilegible, limpieza de tumbas y borrado con y sin ejecución activa.

### HTTP/SSE — `hosts/deno/bin.ts serve`

```bash
# Deno
OPENAI_API_KEY=... OPENAI_MODEL=... RORQUAL_HTTP_TOKEN=... deno run --env-file=.env \
  --allow-env --allow-net --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" \
  hosts/deno/bin.ts serve

# Node
node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts serve

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts serve
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Expone el harness en `http://127.0.0.1:8787`. La API key del proveedor **no sale del proceso**: el
plugin HTTP solo inyecta sesiones y ejecuciones (y el bus de eventos, para publicar la marca de
secuencia). Un error del proveedor se registra localmente con su cuerpo crudo, pero lo que viaja en
`run.failed` es solo el status. Al recibir `Ctrl-C` descarga la fiber y cierra el servidor.

La credencial se resuelve en este orden: `--token`, `RORQUAL_HTTP_TOKEN` del entorno, o una generada
de 32 bytes hex que el bin imprime. `--anonymous` solo vale para desarrollo y `--no-sse` desmonta el
stream.

Atajo de desarrollo: `deno task example:<host>:serve`.

### `http-smoke.ts` — smoke del transporte

```bash
deno task smoke:http
```

Levanta el servidor en `127.0.0.1` con un puerto libre, un LLM falso y un filesystem en memoria, y
comprueba el flujo completo contra un socket real: `/health`, autenticación, alta de sesión, run,
stream SSE y borrado. No necesita credenciales ni red externa.

### Cliente web — `web-basic`

```bash
# Deno
deno run --env-file=.env --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual" hosts/deno/bin.ts web-basic

# Node
node --env-file=.env --import ./tools/node/examples.mjs hosts/node/bin.ts web-basic

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts web-basic
# -> Rorqual HTTP on http://127.0.0.1:8787
```

`web-basic` monta la API y el cliente **en el mismo puerto y el mismo origen**: la tabla de assets
del addon (`@rorqual/web-basic`) va al asiento fallback del carrier. El arnés compone las tablas de
los addons descubiertos con `mergeWebAssets` y la CSP vive en `rorqual/src/web-assets.ts`; Deno,
Node y Bun ya no importan `web/` como texto ni leen el disco en tiempo de petición (D312). La
identidad es una cookie `HttpOnly` que deja el **enlace de lanzamiento** que imprime el bin; al ser
el mismo origen no hay CORS del producto ni segundo puerto. Ya no existen `--ui` ni `--ui-port`
(P21, D179). `web` no hereda `RORQUAL_HTTP_TOKEN`: el token se genera por arranque y no se imprime,
y se fija con `--token`.

El cliente es de dos paneles y sin build, con CSP de mismo origen; el enlace de lanzamiento es de un
solo uso. Es la entrega M19 (D180–D181) y cierra el corte provisional de M18.

Atajo de desarrollo: `deno task example:<host>:ui` (la tarea conserva el nombre y ejecuta `web`).

### `web-smoke.ts` — smoke del cliente web

```bash
deno task smoke:web
```

Levanta el harness con la allowlist CORS y un LLM falso, y ejercita las **mismas**
`web/basic/lib/*.js` que usa el navegador contra un socket real: preflight, alta de sesión, run,
stream reanudado con `lastSeq`, transcript derivado, ciclo de approval (el stream anuncia la
solicitud y el cliente la contesta con `respondApproval`) y borrado. Comprueba además que el
servidor de desarrollo sirve todos los assets declarados. No necesita credenciales, red externa ni
navegador.

### `profile-surface-smoke.ts` — smoke de la superficie de perfil (M20)

```bash
deno task smoke:surface
```

Levanta `serve` con un socket real y un artefacto del perfil con `mount: "profile"`, sin escribir en
el home: el artefacto se sirve como `data:` URL y el store es en memoria. Comprueba que la ruta que
registra responde por el socket —con la admisión del modo delante—, que su respuesta viene del
artefacto y que una ruta que nadie registró sigue siendo 404 con el sobre. Requiere
`--allow-net=127.0.0.1` (la tarea lo declara).

### `shell-smoke.ts` — smoke del runner real de `shell`

```bash
deno task smoke:shell
```

Los tests de `shell` usan un puerto de procesos falso, así que no tocan `Deno.Command`. Este smoke
cubre ese hueco con los puertos por defecto y el comando permitido `Deno.execPath()` (portable, sin
`sh` ni `echo`): salida, código de salida, stderr, truncado por llamada, el plazo que mata el
proceso, el `cwd` resuelto contra el root real y el ciclo de autorización completo —la solicitud se
publica, el smoke la resuelve y solo entonces arranca el proceso; una denegada no arranca nada—.
Requiere `--allow-run` (la tarea lo declara) y `--allow-read=.` para canonicalizar los roots.

### `containment-smoke.ts` — smoke de la contención real con `bwrap` (Fase 16)

```bash
deno task smoke:containment
```

Los tests del backend prueban el `argv` con un runner falso; este smoke cruza el kernel. Monta una
sesión `workspace-write` con el backend `bwrap` y los puertos de Deno: escribe dentro del workspace
y la escritura fuera se deniega y se clasifica con la marca `[sandbox: bwrap]`, `read-only` no lanza
procesos y el plazo mata el árbol del sandbox. Sin `bwrap` —o con namespaces de usuario
deshabilitados— se omite con el motivo del probe, no finge una contención que no se aplicó. Requiere
`--allow-run` (lanza `bwrap`), `--allow-read=.` y `--allow-write=.` para el workspace y las sesiones
bajo `.scratch/`, y `--allow-env=RORQUAL_BWRAP` para apuntar a otro binario.

### `web-capability-smoke.ts` — smoke del puerto real de red de `web`

```bash
deno task smoke:web-cap
```

Los tests de `web` usan un `fetch` falso, así que no tocan la red. Este smoke cubre ese hueco con el
puerto por defecto de Deno contra un servidor local de verdad: cuerpo y cabeceras, el tope de bytes,
el plazo que corta una respuesta lenta, la allowlist de hosts, la revalidación de cada salto de
redirect y el ciclo de autorización de una mutación, que no sale hasta que el smoke la resuelve.
Requiere `--allow-net=127.0.0.1` (la tarea lo declara) y no usa red externa ni credenciales.

### `mcp-stdio-smoke.ts` — smoke de MCP por stdio (M12)

```bash
deno task smoke:mcp
```

Lanza `mcp-server-stub.ts` con `denoMcpStdio`, hace `initialize`, descubre la tool `echo` y la llama
por dos caminos: el cliente directo y la capa de sesión (`toolsProvider` + `mcpToolsComponent`, con
aprobación `allow`). Es el único smoke que cruza el puerto de plataforma, el framing por líneas y el
registro de tools en una sola ejecución; los tests de `mcp-*` usan transportes y catálogos falsos.

### `mcp-http-smoke.ts` — smoke de MCP por HTTP (M12.4)

```bash
deno task smoke:mcp-http
```

Levanta un servidor MCP en loopback y lo recorre con el cliente: `initialize` con `Mcp-Session-Id`,
`tools/list` por SSE y `tools/call` por JSON. El servidor rechaza cualquier petición posterior sin
la sesión, así que el smoke prueba que el transporte la conserva. No usa `fetch` falso: es el camino
HTTP completo contra un servidor real.

### `deployment-smoke.ts` — smoke de despliegue de extensiones (M16)

```bash
deno task smoke:deployment
```

Recorrido completo con el store real de Deno y el importador nativo, sin red ni credenciales:
`installProfileArtifact` instala `line_count` en un perfil, una sesión abierta con ese perfil monta
el artefacto y su tool desde el primer turno, un LLM guionizado la usa, reabrir la sesión la vuelve
a montar y `removeProfileArtifact` + recarga la desmontan. El artefacto vive en
`.rorqual/smoke-deployment/profiles/dev/extensions/<componente>/<hash>/mod.js`; la tarea declara
`--allow-read=.rorqual` y `--allow-write=.rorqual`.

### `authoring-smoke.ts` — smoke de autoría con un proveedor real (opt-in)

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring
```

Monta la composición `creator` con el store real de Deno sobre un home temporal en `.scratch/`, pide
al modelo que escriba el fuente de una extensión con `build_extension`, la instale con
`install_extension` y exige el recorrido completo: índice, objeto, `session.reloaded`, y que
`line_count` monte y responda. A diferencia de `smoke:deployment`, usa un LLM real: gasta tokens,
necesita red y no es determinista. Conserva el home, el workspace, `transcript.txt` y `smoke.log`
también cuando pasa. El contrato, qué significa un fallo y la deuda del eval están en
[`dev-docs/smoke-tests.md`](../dev-docs/smoke-tests.md).

### `authoring-open-smoke.ts` — smoke de capacidad: autoría sin fuente (opt-in)

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno task smoke:authoring-open
```

El prompt no trae el código: el modelo lee `AUTHORING.md` del workspace y escribe una extensión
`slugify` que debe pasar cuatro casos fijos. Exige el mismo recorrido —índice, objeto, recarga, tool
montada y salidas correctas—, pero puede fallar por el modelo, el prompt o la documentación: es un
canario de capacidad, no una puerta de CI. El smoke guiado sigue siendo el que aísla el harness.
Detalle y diferencia en [`dev-docs/smoke-tests.md`](../dev-docs/smoke-tests.md).

### `skills/release-notes/` — skill de ejemplo y `skills-smoke.ts` (M24)

Una skill completa en el formato Agent Skills: frontmatter con `license`, `compatibility`,
`metadata` y `allowed-tools`, cuerpo Markdown y dos recursos (`references/format.md`,
`scripts/collect.sh`). Su `description` es la que el modelo ve en el catálogo; el cuerpo sólo viaja
cuando hace falta.

```bash
deno task smoke:skills
```

El smoke monta `skillsComponent` con el puerto real de Deno y `projectDirs: ["examples/skills"]`,
comprueba que el catálogo anuncia `release-notes` sin filtrar el cuerpo, y activa la skill con
`load_skill`: el resultado trae el cuerpo, el directorio base y los recursos listados. No usa red ni
credenciales.

La skill se valida con la herramienta de referencia del estándar (requiere `uv`; el comando se
ejecuta a mano, no forma parte de `deno task verify`):

```bash
uvx --from skills-ref agentskills validate examples/skills/release-notes
```

### Política viva y auditoría (Fase 6.5)

Cada capacidad publica un servicio cuyo `update(patch)` cambia su **política viva** sin recargar la
fiber, y el cambio aplica a la operación siguiente de esa sesión:

```ts
ctx.fs.update({ maxBytes: 4096 }) // límites operacionales
ctx.shell.update({ timeoutMs: 5_000, maxOutputBytes: 8192 })
ctx.web.update({ maxBytes: 2048, maxRedirects: 2 })
ctx.approval.update({ policy: (op) => op.kind === "shell" ? "deny" : "allow" }) // autoridad
```

Solo se aceptan claves de política: un cambio de **identidad o proveedor** (`roots`, `cwdRoots`,
`hosts`, `commands`, `methods`, `fileSystem`, `runner`, `fetch`, `createId`) se rechaza con
`TypeError` porque exige recomponer el componente. El estado es de la sesión: actualizar una no toca
a las demás que montan el mismo provider.

Cada operación mediada —`fs`, `shell` y `web`— emite por el hook in-process `capability.operation`
su metadata `{ service, operation, reversibility }` (`reversible` para una lectura, `irreversible`
para un proceso o una mutación) antes de tocar su puerto. El store de sesiones la persiste como un
registro `{"type":"operation",…}` en el `.jsonl`, y un componente de auditoría se monta observando
el mismo hook:

```ts
const audit: Component = {
  inject: ["events"],
  provide: [],
  apply: async function* (ctx) {
    yield ctx.events.on("capability.operation", (metadata) => console.error(metadata))
  },
}
```

El hook es de modo `serial`: observa y no puede vetar ni reetiquetar. Es in-process y de confianza
—el modelo de composición no es un sandbox—, así que un componente hostil podría despachar el hook
por su cuenta; la garantía es que la capacidad declara la clase y el store la persiste, no que un
componente no pueda mentir. Para interceptar el resultado de una tool existe el waterfall
`tools.post_execute`, que recibe `{ request, result }` y puede conservarlo (devolver `undefined`),
reemplazarlo (devolver el sobre con otro `result`) o vetarlo (`veto(motivo)`), en cuyo caso el agent
loop registra un mensaje `tool` con el motivo. Si el cuerpo de la tool lanza, no hay resultado que
interceptar: el error sigue su camino.

## Recorrido HTTP con curl

Con el modo `serve` del bin en marcha (`hosts/deno/bin.ts serve`):

```bash
TOKEN="$RORQUAL_HTTP_TOKEN"
BASE="http://127.0.0.1:8787"
AUTH="Authorization: Bearer $TOKEN"
```

```bash
curl -s "$BASE/health"                                     # 200, sin credencial
curl -s -H "$AUTH" "$BASE/sessions"                        # 200, grupos por workspace + cuarentena
curl -s -X POST -H "$AUTH" "$BASE/sessions"                # 201, {id, createdAt, workspace?, containment}
SESSION="<id devuelto>"

curl -s -X POST -H "$AUTH" -H 'content-type: application/json' \
  -d '{"message":"¿Cuánto es 20 * (2 + 1)?"}' \
  "$BASE/sessions/$SESSION/messages"                       # 202, {runId}

curl -N -H "$AUTH" "$BASE/sessions/$SESSION/events"        # SSE en vivo (run.delta incluido)
curl -s -H "$AUTH" "$BASE/sessions/$SESSION"               # 200, vista de sesión: historial, estado,
#   lastSeq, approvals y scopes — lo que espera decisión se ve aquí aunque el cliente llegue tarde

# Para no perder nada entre leer el historial y suscribirse:
#   LAST=$(curl -s -H "$AUTH" "$BASE/sessions/$SESSION" | jq .lastSeq)
#   curl -N -H "$AUTH" "$BASE/sessions/$SESSION/events?since=$LAST"
curl -s -X POST -H "$AUTH" "$BASE/sessions/$SESSION/cancel" # 200, {cancelled}

# Cuando una tool pide autorización, el stream publica `approval.requested` con su `request.id`:
curl -s -X POST -H "$AUTH" -H 'content-type: application/json' \
  -d '{"outcome":"allowed","reason":"revisado"}' \
  "$BASE/sessions/$SESSION/approvals/$APPROVAL"            # 200, {resolved, approvalId, outcome}

curl -s -X DELETE -H "$AUTH" "$BASE/sessions/$SESSION"     # 204
```

| Método    | Ruta                                  | Éxito                                                         |
| --------- | ------------------------------------- | ------------------------------------------------------------- |
| `GET`     | `/health`                             | `200 {status}`                                                |
| `POST`    | `/sessions`                           | `201 {id, createdAt, workspace?, containment}`                |
| `GET`     | `/sessions`                           | `200 {groups, quarantined}` (`workspace: null` = sin agrupar) |
| `GET`     | `/sessions/:id`                       | `200` vista de sesión (`mode`, historial, `lastSeq`, …)       |
| `DELETE`  | `/sessions/:id`                       | `204`                                                         |
| `POST`    | `/sessions/:id/messages`              | `202 {runId}`                                                 |
| `POST`    | `/sessions/:id/cancel`                | `200 {cancelled}`                                             |
| `GET`     | `/sessions/:id/events`                | `200 text/event-stream`                                       |
| `OPTIONS` | cualquier ruta registrada             | `204` con preflight (solo con allowlist)                      |
| `POST`    | `/sessions/:id/approvals/:approvalId` | `200 {resolved, approvalId, outcome}`                         |

Los errores usan un mismo sobre:

```json
{ "error": { "code": "conflict", "message": "Session is running: <id>" } }
```

Códigos de dominio: `not_found` (404), `conflict` (409), `invalid_input` (400), `payload_too_large`
(413), `request_timeout` (408), `too_many_streams` (429), `not_implemented` (501) y los de las
capacidades: `outside_roots` (403), `too_large` (413), `permission_denied` (403) y `timeout` (504,
una operación mediada que no terminó en su plazo: el proceso de `shell`, por ejemplo). De
transporte: `unauthorized` (401), `rate_limited` (429) e `internal` (500).

La ruta de approval contesta una solicitud pendiente y es de **un solo uso**: un id desconocido, uno
ya resuelto o una sesión cuya composición no monte `approvalComponent` responden `404`, y el cuerpo
—`{outcome: "allowed" | "denied" | "cancelled", reason?, scope?}`— se valida en el transporte
(`400 invalid_input` si falta o no es válido). Ni el modo `serve` ni el modo `repl` de los bins
montan la capacidad todavía: la composición de la sesión debe incluir `approvalComponent()`, y una
tool que exija autorización la declara con `approval(input)` en su definición. Los smokes la montan
y recorren el ciclo completo.

Una capacidad que no pasa por el seam de tools autoriza con `approval.authorize(operation)`, que
aplica **la misma** política (`allow`/`deny`/`ask`) antes de decidir si publica una solicitud. Es lo
que hace `shellProvider` (6.3): cada `run_command` pide autorización en el servicio —así un llamador
directo del servicio también queda cubierto— y sin una decisión `allowed` no arranca ningún proceso.
Por eso una llamada del `shell` no viaja por el waterfall `tools.pre_execute`: un observador de ese
hook no la ve ni puede vetarla, y la autoridad es la política de `approvalComponent`.

`shellProvider` se compone por sesión, como las demás capacidades, y el proceso real pide permisos
de Deno:

```ts
import { denoCommandRunner, denoPathPort, denoSessionFileSystem } from "@rorqual/platform-deno"

sessionStoreComponent({
  // El harness no aporta defaults del host: cada puerto se pasa explícito.
  workspace: Deno.cwd(), // el entrypoint lo conoce; queda en la cabecera v3
  fileSystem: denoSessionFileSystem,
  composition: [
    approvalComponent({ policy }), // decide allow/deny/ask por `kind` ("shell")
    shellProvider({
      commands: ["git"],
      cwdRoots: [workspace],
      runner: denoCommandRunner,
      fileSystem: denoPathPort,
    }),
    shellTools(), // registra `run_command`
    agentComponent(),
  ],
})
```

`--allow-run` para los binarios de la allowlist, `--allow-read` para canonicalizar los roots del
`cwd` y `--allow-env` solo si `envAllowlist` copia variables (`smoke:shell` es el ejemplo que los
declara). La allowlist acota **el binario**, no lo que el binario hace: permitir un intérprete
(`sh`, `python`, `deno`) equivale a permitirlo todo, y el proceso corre con los permisos del
harness.

`webProvider` (6.4) sigue el mismo patrón para la red, con `webTools()` registrando `http_fetch`:

```ts
// `denoServe` si el harness abre el servidor; `denoStdin` si la CLI lee la entrada estándar.
import { denoSessionFileSystem } from "@rorqual/platform-deno"

sessionStoreComponent({
  workspace: Deno.cwd(),
  fileSystem: denoSessionFileSystem,
  composition: [
    approvalComponent({ policy }), // decide allow/deny/ask por `kind` ("web.mutate")
    webProvider({
      hosts: ["api.example.com"],
      methods: ["GET", "HEAD", "POST"],
    }),
    webTools(), // registra `http_fetch`
    agentComponent(),
  ],
})
```

`--allow-net` para los hosts de la allowlist. Cada salto —la URL pedida y cada redirect— revalida el
esquema y la allowlist, así que una redirección no puede sacar la petición de la política. `GET` y
`HEAD` no consultan a `approval`; los métodos que mutan (`POST`, `PUT`, `PATCH`, `DELETE`) exigen
una decisión `allowed` con `kind: "web.mutate"`, aplicada en el servicio y no en el clasificador de
la tool.

El límite por credencial se aplica **antes** de autenticar, así que el forcejeo de token también
tiene techo: los intentos inválidos se cobran a una cubeta compartida y, al agotarse, la respuesta
es `429` en vez de `401`. El cuerpo de una petición tiene un plazo (30 s por defecto) para evitar
que un cliente a medias retenga la conexión.

El stream SSE manda un frame `ready` con `seq` —la marca de la sesión, **no** lo que el cliente ya
vio— y el `since` que se pidió. Para unir historial y stream: lee `GET /sessions/:id`, quédate con
`lastSeq` y abre `events?since=<lastSeq>`; así no se pierde lo publicado entre ambas lecturas. Para
reanudar tras una desconexión, el valor autoritativo es el `id` del último frame recibido (o
`Last-Event-ID`, que `EventSource` manda solo). Sin `since`, el stream empieza en vivo. El
transporte no repite el historial: eso se lee de `GET /sessions/:id`.

Cada stream tiene un presupuesto de bytes en vuelo (1 MiB por defecto): si un cliente no drena y un
frame no cabe, el stream termina con `event: error` y `{code: "stream_overflow"}` en vez de acumular
memoria. Un frame que **por sí solo** supera el presupuesto —no cabría ni con el cliente drenando—
se descarta y el stream sigue: el `id` de secuencia deja ver el hueco y el historial completo se lee
de `GET /sessions/:id`. Además hay un tope de 8 streams simultáneos por credencial
(`too_many_streams`).

Con `allowedOrigins` (o `RORQUAL_HTTP_ORIGINS`) un navegador servido desde otro origen puede
consumir la API: esos orígenes reciben `Access-Control-Allow-Origin` y el preflight `OPTIONS`
responde con los métodos registrados y las cabeceras `authorization`, `content-type` y
`last-event-id` (la reanudación del stream). Sin allowlist el servidor es de mismo origen y no emite
cabeceras CORS.

## Recorrido del cliente web

El cliente vive en `@rorqual/web-basic` y es estático y sin build; el modo `web-basic` lo sirve **en
el mismo origen** que la API:

```bash
deno run --env-file=.env --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual" hosts/deno/bin.ts web-basic
```

Abre `http://127.0.0.1:8787` y pega el token que imprime el bin (o arranca con `--token`): el
cliente lo canjea por la cookie y de ahí en adelante la manda en cada petición. El cliente lista
sesiones, crea y borra, muestra el historial y el ciclo de las tool calls, envía mensajes, cancela
ejecuciones y sigue la sesión seleccionada con SSE. La cookie es `HttpOnly`, así que el cliente no
la lee. El stream se consume con `fetch` porque el mismo cliente funciona contra `serve`, donde
manda la cabecera `Authorization` y `EventSource` no permite cabeceras propias. El flujo de URL de
lanzamiento está pendiente: hoy el bin imprime el token y el cliente lo pide en la página. Las
solicitudes de approval de la sesión seleccionada aparecen sobre el transcript con sus botones
**Permitir** y **Denegar**, y se retiran cuando se resuelven (por la UI, por otro cliente o por
plazo); el badge del run muestra `approval` mientras espera.

## Smoke de onboarding web con CDP

`web-onboarding-cdp-smoke.ts` conduce `web-basic` y `web-a2ui` en un Chromium headless por CDP,
contra un home temporal y un proveedor local falso. Comprueba el primer arranque, el alta manual con
`connect` y su ventana de contexto, el default persistido, la recarga, el alta de sesión y la
ausencia de secretos en la proyección; después arranca con `OPENAI_API_KEY` y `OPENAI_BASE_URL` para
probar la detección, la importación al almacén y la elección automática del único modelo listo.

```bash
BROWSER=chromium deno task smoke:web-onboarding-cdp
```

Necesita un Chromium compatible con CDP (`BROWSER`, por defecto `microsoft-edge`), `DENO_DIR`
poblado y permiso para lanzar procesos. No usa claves reales y borra el home temporal al terminar.

## Permisos por ejemplo

La tabla es de Deno: Node y Bun no tienen un modelo de permisos y solo necesitan sus variables de
entorno.

| Ejemplo                        | Red         | Entorno | Disco                                   |
| ------------------------------ | ----------- | ------- | --------------------------------------- |
| `hello.ts`                     | —           | —       | —                                       |
| `loader.ts`                    | —           | —       | —                                       |
| `agent.ts`                     | —           | —       | —                                       |
| `openai-agent.ts`              | sí          | sí      | —                                       |
| `hosts/*/bin.ts` (`repl`)      | sí          | sí      | `.rorqual/sessions`                     |
| `session-store.ts`             | —           | —       | `.rorqual` (vía `smoke:store`)          |
| `hosts/*/bin.ts` (`serve`)     | sí          | sí      | `.rorqual/sessions`                     |
| `http-smoke.ts`                | `127.0.0.1` | —       | —                                       |
| `hosts/*/bin.ts` (`web-basic`) | `127.0.0.1` | sí      | assets del addon                        |
| `web-smoke.ts`                 | `127.0.0.1` | —       | —                                       |
| `web-onboarding-cdp-smoke.ts`  | `127.0.0.1` | sí      | home temporal, lanza navegador y host   |
| `profile-surface-smoke.ts`     | `127.0.0.1` | —       | —                                       |
| `shell-smoke.ts`               | —           | —       | lectura (vía `smoke:shell`)             |
| `containment-smoke.ts`         | —           | sí      | `.scratch` (smoke:containment)          |
| `web-capability-smoke.ts`      | `127.0.0.1` | —       | —                                       |
| `deployment-smoke.ts`          | —           | —       | `.rorqual` (vía `smoke:deployment`)     |
| `authoring-smoke.ts`           | sí          | sí      | `.scratch` (vía `smoke:authoring`)      |
| `authoring-open-smoke.ts`      | sí          | sí      | `.scratch` (vía `smoke:authoring-open`) |
| `skills-smoke.ts`              | —           | —       | lectura de `examples/skills`            |
