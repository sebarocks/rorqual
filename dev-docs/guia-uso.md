# Guía de uso de Rorqual

> Las guías de usuario breves están en [`../docs/`](../docs/README.md). Este documento conserva el
> detalle operativo completo y sigue siendo la referencia provisional.

Guía práctica para probar el proyecto. Las rutas de proveedor y el modelo predeterminado deben
configurarse antes de ejecutar los modos de agente no interactivos.

- **Stroma** es el runtime de composición (componentes, fibers, efectos revertibles, coeffectos
  reactivos). Vive en `stroma/packages/core`.
- **Rorqual** es el harness de agentes construido encima. Vive en `rorqual/`.
- **Plataformas**: cada runtime tiene su paquete en `platforms/` (`deno`, `node`, `bun`) con sus
  propios ejemplos y tests. Ver [`platforms/README.md`](../platforms/README.md),
  [`guia-node.md`](guia-node.md) y [`guia-bun.md`](guia-bun.md).

El workspace se gestiona con Deno —runtime de desarrollo y de referencia—, pero el núcleo es
agnóstico de host: `stroma/` no importa a `rorqual/`, la dependencia es en un solo sentido, y los
paquetes de `platforms/` son los únicos que nombran un runtime. Para el diseño y la tesis, ver la
tesis archivada
([`dev-docs/archive/tesis-stroma-rorqual.md`](../dev-docs/archive/tesis-stroma-rorqual.md)); para el
detalle de los ejemplos, [`examples/README.md`](../examples/README.md).

---

## 1. Requisitos

```bash
deno --version    # se desarrolla con Deno 2.9 o superior
node --version    # opcional, para la plataforma Node (24.15 LTS o 26.12)
bun --version     # opcional, para la plataforma Bun (1.4.3)
```

Para usar un LLM real en los hosts, configura una ruta, descubre modelos con `connect` y elige un
default, como se explica en la sección 3. Los ejemplos con LLM simulado no necesitan credenciales ni
red externa. Algunos smokes optativos sí usan red o variables específicas.

Deno y Node no cargan `.env` automáticamente: se puede pasar `--env-file=.env` cuando exista, o
exportar las variables; Deno también necesita `--allow-env`. Bun carga `.env` automáticamente. No se
presupone que exista ningún `.env` ni que contenga secretos.

---

## 2. Verificación en un minuto (sin credenciales)

De lo más barato a lo más completo:

```bash
deno task test                                  # suite completa del workspace
deno task test:platform:deno                    # contrato y plataforma Deno
deno run examples/hello.ts                      # runtime de Stroma puro
deno run examples/agent.ts                      # agent loop con LLM simulado
deno run --allow-read=. examples/loader.ts      # loader declarativo
```

Salida esperada de `agent.ts` (no toca la red ni necesita API key):

```text
El resultado es 42.
Transcripción:
  user: ¿Cuánto es 20 + 22?
  assistant: Voy a sumar los dos números.
  tool: 42
  assistant: El resultado es 42.
```

> **Ojo:** el loader importa módulos de `examples/components/`, así que Deno lo aborta con
> `Requires read access ... run again with the --allow-read flag` si no se le da permiso. Hay que
> añadir `--allow-read=.` (el `README` de ejemplos ya lo incluye).

### Smokes (cubren los puertos reales)

Los tests usan puertos falsos (procesos, `fetch`, resolvedor). Estos smokes cubren ese hueco contra
sistemas reales y son la mejor prueba de que todo el stack funciona:

| Comando                      | Qué ejercita                                                          | Permisos que declara la tarea   |
| ---------------------------- | --------------------------------------------------------------------- | ------------------------------- |
| `deno task smoke:store`      | persistencia JSONL, cuarentena, tumbas, borrado                       | `.rorqual`                      |
| `deno task smoke:http`       | servidor HTTP/SSE contra un socket real (17 comprobaciones)           | `127.0.0.1`                     |
| `deno task smoke:web`        | las mismas `web/basic/lib/*.js` del navegador, con approval y `since` | `127.0.0.1`                     |
| `deno task smoke:surface`    | `serve` real con un artefacto `mount: "profile"` y su ruta            | `127.0.0.1`                     |
| `deno task smoke:shell`      | `Deno.Command` real: salida, código, stderr, plazo, `cwd`, veto       | `--allow-run`, `--allow-read=.` |
| `deno task smoke:web-cap`    | `fetch` real: cabeceras, tope, plazo, allowlist                       | `127.0.0.1`                     |
| `deno task smoke:deployment` | despliegue: perfil → sesión → tool → recarga tras retirar             | `.rorqual`                      |

### Plataformas Node y Bun

Los paquetes de plataforma tienen su propia suite; no necesitan que la suite del harness pase por su
runtime:

```bash
deno task test:platform:node                    # contrato y plataforma Node
deno task test:platform:bun                     # contrato y plataforma Bun
```

---

## 3. Configurar proveedores

Los hosts estándar no montan rutas built-in. Una plantilla instalada no es un proveedor listo:
primero crea una ruta, resuelve su credencial si la requiere, ejecuta `connect` y elige un modelo
del catálogo como default. La configuración vive en `<home>/providers.json`, con home en
`RORQUAL_HOME` o `~/.rorqual`. `RORQUAL_PROVIDERS_FILE` permite indicar otro archivo; el caché de
modelos permanece en `<home>/providers/<id>/models.json`.

```bash
deno task rorqual config
deno task rorqual providers list
deno task rorqual providers connect ID_DE_RUTA
deno task rorqual providers login ID_DE_RUTA   # lectura interactiva sin eco, si usa store
```

`config` presenta un menú numerado con el estado y las operaciones: ver estado, agregar proveedor,
editar una ruta, probar conexión, elegir el default, gestionar credenciales y eliminar. Cada opción
abre un asistente corto con valores por defecto entre corchetes; `0` vuelve al menú. Antes del menú
detecta variables de credenciales presentes en el entorno y pide confirmación antes de crear una
ruta detectada e importar el valor al almacén. Los cambios confirmados son inmediatos, no se
revierten al salir; guardar una credencial a mano requiere terminal interactiva (sin eco). También
se puede iniciar `web-basic` o `web-a2ui` y abrir el enlace de lanzamiento: al inicializar el
cliente sin marca de onboarding, detecta credenciales, crea automáticamente las rutas faltantes,
importa sus valores al almacén, intenta conectarlas y muestra los resultados. Si no hay default y
hay exactamente un modelo listo, lo elige; si hay varios, hay que elegir. Esto es distinto de la
confirmación previa en `config`. La detección consulta el entorno del proceso, no lee `.env` por su
cuenta. Para incluirlo en Deno, por ejemplo:

```bash
deno run --env-file=.env --allow-env --allow-net \
  --allow-read="$HOME/.agents,$HOME/.rorqual,." --allow-write="$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  hosts/deno/bin.ts web-basic  # o config / web-a2ui
```

Node requiere su propia opción `--env-file`; Bun lo carga automáticamente. La mera presencia de
variables no crea rutas al arrancar `ask`, `repl`, `serve` o `acp`. Después de la importación no se
necesita el `.env` para esa credencial, salvo que la ruta use explícitamente una referencia `env`.

Se detectan `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `GOOGLE_API_KEY` o
`GEMINI_API_KEY`; la URL de la plantilla correspondiente, si está definida, se persiste al crear.
`OPENAI_MODEL` y similares no fijan el default del host. Las rutas `openai-compatible` se crean a
mano con una `baseUrl` absoluta HTTP(S), sin credenciales, consulta ni fragmento; distintas rutas
pueden tener distintos endpoints. `connect` necesita que el proveedor liste modelos: si falla o la
lista está vacía, la ruta no está lista y no hay fallback manual. La ventana de contexto se guarda
con cada modelo descubierto: si el listado la declara (`context_length`, `max_model_len`,
`context_window`, `max_context_length` o `max_input_tokens` en un endpoint compatible) se usa esa;
si falta o no es un entero positivo creíble, la completa la tabla del plugin y models.dev. Para un
modelo local que no declare ventana y no esté en models.dev, el medidor no muestra porcentaje.
`providers.json` rechaza un campo `models` estático; consulta `providers list` o reintenta
`providers connect <id>`. Una ruta `ready` tiene endpoint, credencial resuelta si la requiere y al
menos un modelo descubierto. La edición o cambio de configuración conserva la ref default; si una
edición la vuelve inválida, el preflight la rechaza hasta elegir otra. Eliminar su ruta sí limpia el
default.

`providers.json` contiene referencias, nunca secretos: `{"store":"nombre"}` usa
`<home>/credentials.json`; `{"file":{"path":"/ruta/privada"}}` lee otro archivo;
`{"env":["MI_API_KEY"]}` permite una variable inyectada deliberadamente, útil en CI. Si una
referencia combina fuentes, se prueban en orden `store`, `file`, `env`. No pongas secretos en
`headers`, ejemplos, logs ni archivos versionados. `providers login` y `logout` requieren una ruta
con referencia `store`. La ruta puede omitir `credential` si el endpoint no la requiere.

Ejemplo de archivo de despliegue para CI, sin secretos ni modelos estáticos:

```json
{
  "version": 1,
  "routes": [{
    "id": "gateway-ci",
    "template": "openai-compatible",
    "baseUrl": "https://gateway.example.test/v1",
    "credential": { "env": ["CI_LLM_API_KEY"] }
  }]
}
```

Guárdalo en una ruta elegida y establece `RORQUAL_PROVIDERS_FILE` a esa ruta. Inyecta
`CI_LLM_API_KEY` desde el gestor de secretos del CI, proporciona un home/caché accesible y ejecuta
`deno task rorqual providers connect gateway-ci`, comprueba con `providers list` los modelos
obtenidos y pasa `--provider gateway-ci --model <id-descubierto>` al modo, o selecciona un default
descubierto mediante `config` o la web. Las flags no necesitan default persistido en `ask`, `repl`,
`serve` y `acp`, pero no eluden el preflight; `--provider` exige `--model`, mientras que `--model`
solo usa la ruta del default existente. Por ejemplo:

```bash
# Sustituye el identificador por uno del catálogo descubierto.
deno task rorqual ask --provider gateway-ci --model ID_DESCUBIERTO
```

El endpoint es ilustrativo y no funciona sin un gateway real. Deno necesita permisos de
lectura/escritura para las rutas elegidas y de red para `connect`; la tarea `rorqual` solo autoriza
`$HOME/.rorqual` y el workspace para escritura, por lo que un archivo o home fuera de esos
directorios requiere un `deno run` con permisos ajustados. No imprimas ni versiones el secreto.

`ask`, `repl` y `serve` comprueban antes de arrancar que el default o la selección explícita sea una
ruta lista y un modelo de su catálogo; en caso contrario salen con error. ACP difiere el error a la
primera petición que requiere el agente, lo informa por JSON-RPC y stderr y termina con error. Las
webs arrancan sin default para permitir la configuración, pero bloquean el alta de sesiones hasta
que el default persistido sea utilizable, incluso si se solicita otro modelo explícitamente.
`/config` en el REPL solo indica salir y ejecutar `rorqual config`.

`RORQUAL_HTTP_TOKEN` es distinto: autentica los clientes de `serve`, no configura un proveedor. El
bin de `serve` también interpreta `RORQUAL_HTTP_PORT` y `RORQUAL_HTTP_ORIGINS`. Para generar un
token HTTP local usa `deno task token` y protégelo como secreto.

El ejemplo independiente `examples/openai-agent.ts` usa otra composición: lee directamente
`OPENAI_API_KEY`, `OPENAI_MODEL` y opcionalmente `OPENAI_BASE_URL`, y no usa `providers.json`.

```bash
# Tras exportar las variables para ese ejemplo independiente:
deno run --allow-env --allow-net examples/openai-agent.ts
```

---

## 4. Las formas de usar Rorqual

El harness se arranca con el **bin del arnés de cada runtime**. Los comandos son del runtime, no de
Deno: Deno ejecuta su bin, Node el suyo y Bun el suyo, y ninguno necesita a los otros.

| Runtime | Bin                     | Se ejecuta con                              |
| ------- | ----------------------- | ------------------------------------------- |
| Deno    | `hosts/deno/bin.ts`     | `deno run …`                                |
| Node    | `hosts/node/bin.ts`     | `node --import ./tools/node/examples.mjs …` |
| Bun     | `hosts/node/bin-bun.ts` | `bun run --tsconfig-override …`             |

Mientras los paquetes no se publiquen en los registros (P10.6), el bin del repo necesita el loader
estático en Node y su `tsconfig` en Bun; Deno solo permisos. Las tareas
`deno task example:<host>:<modo>` son **atajos de desarrollo** que envuelven exactamente estos
comandos; no son la forma de ejecutar otro runtime.

En Deno el camino corto es la tarea **`rorqual`**: envuelve el bin con los permisos del despliegue,
no carga `.env` y entrega al lanzador el modo y los flags tal como los escribas, sin una tarea por
modo. Además corre con `--no-prompt`, así que un permiso faltante falla en el acto en vez de
preguntar a mitad de la ejecución:

```bash
deno task rorqual repl                 # CLI interactiva
deno task rorqual serve --port 0       # API HTTP/SSE en un puerto libre
deno task rorqual --profile dev repl   # con el perfil dev
deno task rorqual --show serve         # selección validada, sin montar
```

Los comandos `deno run` de las secciones siguientes siguen siendo la vía cuando hace falta ajustar
los permisos a mano.

### 4.1 CLI interactiva

```bash
# Deno
deno run --allow-env --allow-net \
  --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual,." hosts/deno/bin.ts repl

# Node
node --import ./tools/node/examples.mjs hosts/node/bin.ts repl

# Bun (`.env` lo carga solo)
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts repl
```

Atajo de desarrollo: `deno task example:<host>:repl`.

El modo `repl` monta `coreCommandsComponent` y `cliComponent` con el `stdin` del host; el registro
`commands` y la presentación (`presenter`) viven en el árbol raíz del lanzador (M17, D174–D178).

Con un terminal interactivo el REPL pinta el **texto en vuelo**: `run.delta` se escribe según llega
y el mensaje final no se repite. Es una comodidad de la superficie, no del transcript: con la
entrada o la salida redirigidas el host no aporta `output.write`, la CLI ignora los deltas y la
salida es exactamente la de una tubería —`Assistant: <respuesta>` al cerrar el turno—. Un comando
tecleado a mitad de stream cierra el renglón antes de imprimir su línea.

Con ese mismo terminal la presentación usa **color ANSI**: el prefijo del assistant, el nombre de la
tool, el estado del run y la tarjeta de aprobación. `NO_COLOR` (no vacío) y `TERM=dumb` lo
desactivan, y una tubería no recibe secuencias de escape. La paleta es del presenter: un componente
raíz que provea `presenter` la sustituye (M17.3, D177).

Con ese mismo terminal las tools de capacidades se pintan con **formato propio** (M17.4, D178): una
cabecera `<tool> <objetivo>` y un cuerpo sangrado con los hechos del resultado.

```text
read_file README.md
  260 lines · 15.6 KiB
write_file docs/nota.md
  created · 14 lines · 512 B
run_command git status
  exit 0 · 2 lines
  On branch master
  nothing to commit, working tree clean
```

Escribir sobre un archivo existente añade el tramo cambiado (`-` rojo, `+` verde) y `run_command`
pinta el código de salida en verde o rojo. La salida de una tool se sanea, así que su ANSI no llega
a la terminal. `edit_file` usa la vista de escritura; `list_dir` y las tools de un artefacto o de
MCP siguen con `Tool call:`/`Tool result:`. **Sin terminal no hay formato**: la salida de una
tubería es la de siempre, byte a byte, porque es el contrato de scripts y CI.

`/help` lista los comandos que la composición monta, con su uso y una línea de descripción, y
**oculta** los que necesitan servicios ausentes. Los built-ins son:

```text
/new /sessions /use <id> /history /entries /fork [entryId] /clone /cancel /tools
/containment /usage /compact [instrucciones] /prompt /delete <id>
/approve [once|workspace] [reason] /deny [once|workspace] [reason]
/rules /revoke <ruleId> /quit /help
```

Un componente raíz declarado en `RootOptions.plugins` puede añadir comandos (`commands.add`) o
sustituir la presentación (`presenter`); los artefactos de perfil siguen aportando solo tools. La
resolución admite el nombre exacto, sus alias y un prefijo único (`/he` → `/help`); un prefijo
ambiguo no elige: la CLI lista los candidatos.

Las sesiones se persisten como JSONL en el **home** (`RORQUAL_HOME` o `~/.rorqual/sessions`); con
`--local` van a `<workspace>/.rorqual/sessions` y con `--sessions <dir>` a donde digas. El formato
vigente es **v6**: la cabecera declara `v`, `mode` —y `workspace` cuando el entrypoint lo conoce— y
`profile` como metadata informativa, y cada entrada del árbol lleva `id`/`parentId`. Las sesiones
v0–v3 se migran en memoria; las v4 y v5 se rechazan sin migración (D162). Una sesión se muestra
**sin agrupar** si no declara el workspace. `/sessions` imprime una cabecera por workspace (o «sin
agrupar» al final); `/history`, `/containment` y `/usage` leen la vista de sesión sin montar el
árbol. Las ejecuciones no bloquean el lector, así que `/cancel` sigue disponible mientras el modelo
responde. `/prompt` muestra las secciones del sistema y `/compact` pide una compactación manual (no
se puede mientras hay un run).

**Contexto (M8/M9).** El `.jsonl` admite, además de mensajes, operaciones y aprobaciones, mensajes
`system` con `sections` (el prompt como parches por nombre), mensajes `user` con `source` (contextos
durables como `environment`) y registros `compaction` con `summary` y `firstKeptEntryId`. Son tipos
aditivos: no suben la versión del formato y un binario anterior los aparta en cuarentena en vez de
corromperlos. El historial completo se conserva; la compactación solo cambia el **contexto que ve el
modelo**.

> La composición `minimal` de [`hosts/deno/bin.ts`](../hosts/deno/bin.ts) **no** monta
> `approvalComponent`, así que `/approve` y `/deny` no tienen efecto con ella. `repl` aplica el
> perfil `dev` cuando no se pasa `--profile`, y esa composición —`capabilities`— sí monta
> `approval`, `fs` y las extensiones. `--profile minimal` recupera el árbol sin herramientas.
> `/help` oculta `/rules` y `/revoke` cuando la composición no provee `approvalRules`. La tool
> `calculate` tampoco pide autorización.
>
> **Aprobaciones interactivas.** Cuando una tool pide autorización, el REPL imprime la tarjeta y
> espera `y` (permitir esta vez), `n` (denegar) o `a` (permitir y recordar en el workspace). El
> marcador de entrada es `>`; con una solicitud pendiente pasa a `y/n/a>`. Durante un run no se
> pinta, para no mezclarse con su salida, y reaparece cuando el run termina. Mientras una solicitud
> está pendiente el prompt es **modal**, como el de `apt`: otra línea no arranca un run y se vuelve
> a pedir la decisión, aunque los comandos (`/quit`, `/help`, …) siguen disponibles.
> `/approve [once|workspace] [motivo]` y `/deny [once|workspace] [motivo]` son la vía explícita y
> contestan la solicitud **más reciente**, sin escribir su id. `/quit`, `/cancel` y Ctrl-C cierran
> la autorización pendiente del run: la cancelación viaja hasta `approval` en vez de esperar su
> plazo.

### 4.2 Servidor HTTP + SSE, con `curl`

```bash
# Deno
deno run --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." hosts/deno/bin.ts serve

# Node
node --import ./tools/node/examples.mjs hosts/node/bin.ts serve

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts serve
# -> Rorqual HTTP on http://127.0.0.1:8787
```

Atajo de desarrollo: `deno task example:<host>:serve`.

Recorrido mínimo (exporta `RORQUAL_HTTP_TOKEN` de forma segura antes de arrancar `serve` y usa el
mismo valor en esta terminal; si no se proporciona, el bin genera e imprime uno):

```bash
: "${RORQUAL_HTTP_TOKEN:?Define el token HTTP del servidor}"
TOKEN="$RORQUAL_HTTP_TOKEN"
BASE="http://127.0.0.1:8787"
AUTH="Authorization: Bearer $TOKEN"

curl -s "$BASE/health"                       # 200 {"status":"ok"}  <- única ruta sin credencial
curl -s -H "$AUTH" "$BASE/sessions"          # 200 lista
curl -s -X POST -H "$AUTH" "$BASE/sessions"  # 201 {id, createdAt}
SESSION="<id devuelto>"

curl -s -X POST -H "$AUTH" -H 'content-type: application/json' \
  -d '{"message":"¿Cuánto es 20 * (2 + 1)?"}' \
  "$BASE/sessions/$SESSION/messages"         # 202 {runId}

curl -N -H "$AUTH" "$BASE/sessions/$SESSION/events"   # SSE en vivo (run.delta incluido); Ctrl-C para salir
curl -s -H "$AUTH" "$BASE/sessions/$SESSION"          # vista: historial, estado, aprobaciones, usage y lastSeq
curl -s -X POST -H "$AUTH" -H 'content-type: application/json' \
  -d '{"instructions":"prioriza los archivos tocados"}' \
  "$BASE/sessions/$SESSION/compact"                   # compactación manual: 200 {status, firstKeptEntryId?, …}
curl -s -H "$AUTH" "$BASE/sessions"                   # grupos por workspace + cuarentena
curl -s -X DELETE -H "$AUTH" "$BASE/sessions/$SESSION"  # 204
```

Rutas:

| Método    | Ruta                                  | Éxito                                                                             |
| --------- | ------------------------------------- | --------------------------------------------------------------------------------- |
| `GET`     | `/health`                             | `200 {status}`                                                                    |
| `GET`     | `/execution-modes`                    | `200 {default, modes}`; cada modo dice `available` y su enforcement               |
| `GET`     | `/models`                             | `200 {default?, providers}`; snapshot del catálogo descubierto, sin red           |
| `POST`    | `/sessions`                           | `201 {id, createdAt, workspace?, containment}`; cuerpo opcional `{ mode, model }` |
| `GET`     | `/sessions`                           | `200 {groups, quarantined}`; `workspace: null` es «sin agrupar»                   |
| `GET`     | `/sessions/:id`                       | `200` vista de sesión (ver abajo)                                                 |
| `DELETE`  | `/sessions/:id`                       | `204`                                                                             |
| `POST`    | `/sessions/:id/messages`              | `202 {runId}`                                                                     |
| `POST`    | `/sessions/:id/cancel`                | `200 {cancelled}`                                                                 |
| `POST`    | `/sessions/:id/compact`               | `200 {status, reason?, firstKeptEntryId?, tokensBefore?}`; 409 si corre           |
| `GET`     | `/sessions/:id/events`                | `200 text/event-stream`                                                           |
| `POST`    | `/sessions/:id/approvals/:approvalId` | `200 {resolved, approvalId, outcome}`                                             |
| `GET`     | `/approval-rules`                     | `200 {rules}` (solo con almacén de reglas)                                        |
| `DELETE`  | `/approval-rules/:ruleId`             | `200 {revoked, ruleId}` (solo con almacén de reglas)                              |
| `OPTIONS` | cualquier ruta registrada             | `204` preflight (solo con allowlist)                                              |

`POST /sessions` acepta `{ mode, model }` y ambos quedan fijos en la cabecera: no hay ruta para
cambiarlos. `mode` inválido responde `400`; un modo que este despliegue no puede aplicar responde
`501`. `model` es `{ provider, model }` y se valida contra `GET /models`; una ref desconocida
responde `400` (`invalid_input`).

Los errores usan un sobre común: `{"error":{"code":"conflict","message":"…"}}`. Códigos: `not_found`
(404), `conflict` (409), `invalid_input` (400), `payload_too_large` (413), `request_timeout` (408),
`too_many_streams` (429), `not_implemented` (501), `outside_roots` (403), `too_large` (413),
`permission_denied` (403), `timeout` (504), `unauthorized` (401), `rate_limited` (429), `internal`
(500).

El servidor usa `--token` o `RORQUAL_HTTP_TOKEN`; sin ninguno genera un token y lo imprime.
`--anonymous` es solo para desarrollo y exige loopback; la única ruta sin autenticación es
`GET /health`. El preflight de proveedor se realiza antes del bind.

**Vista de sesión (M6, M8, M9).** `GET /sessions/:id` devuelve una proyección con `id`, `createdAt`,
`workspace?`, `profile?`, `model?`, `catalog?`, `mode`, `status`, `messages`, `lastSeq`,
`approvals`, `approvalScopes`, `approvalMode?`, `containment?`, `usage?`, `compaction?` y `prompt?`,
que reúne lo que un cliente necesita sin conocer la composición del árbol. `approvalMode` es `ask` o
`auto` y viaja si la composición monta `approval`: la sesión montada informa su estado vivo y la
cerrada, el modo con que nació, así que el cliente no deduce el silencio por la ausencia de
tarjetas. `usage` es la estimación del contexto y los totales de tokens del historial; `compaction`
la última frontera; `prompt` las secciones replegadas. No monta la sesión: si no está abierta, las
aprobaciones vienen vacías porque no hay servicio vivo que consultar. `GET /sessions` sirve el
listado agrupado por `workspace`, con el estado de cada sesión; agrupar no crea directorios ni mueve
archivos (D119/D126).

**Unir historial y stream sin perder eventos:** lee `GET /sessions/:id`, quédate con `lastSeq` y
abre `events?since=<lastSeq>`. Para reanudar tras una desconexión, el valor autoritativo es el `id`
del último frame (o `Last-Event-ID`). El transporte no repite el historial.

**Compactación (M9).** `POST /sessions/:id/compact` llama al servicio de la sesión con
`{ instructions? }` y responde `{status, reason?, firstKeptEntryId?, tokensBefore?}`. Una sesión que
está ejecutando responde `409` (cortar el contexto de una ejecución en vuelo dejaría al loop con una
petición a medias) y una composición sin compactación responde `501`. Tras compactar se publica
`session.compacted` con `{firstKeptEntryId, tokensBefore}`; el cliente recarga la vista.

**Recarga de artefactos (M14.13, M16.1; A2.2).** `POST /sessions/:id/reload` desmonta y vuelve a
montar el árbol contra el **índice vigente** del perfil; el transcript no cambia. Responde
`{id, profile?}` y publica `session.reloaded`. Exige una sesión sin ejecución en curso (`409`) y un
lanzamiento con el mismo perfil (`400` si no); una sesión sin perfil no se recarga. Sin generación
(D158), recargar es volver a montar el **plan del proceso** (D225): un artefacto instalado durante
el run no entra en ese plan y monta en el siguiente arranque, no en la recarga. `--remove` a una
sesión ya creada; editar `profile.json` exige reiniciar el proceso. No hay un cargador de desarrollo
aparte: instalar y recargar es el ciclo completo, y el kit de conformidad de autoría no forma parte
del plan (D155).

**Streaming (M1).** El stream publica `run.delta` con el texto del modelo mientras llega. Su carga
es `{type, sessionId, runId, text}`. Es un evento de proceso: **no se persiste** y no sustituye a
`run.message`, que sigue llegando completo al cerrar el turno. Un cliente puede pintarlo para bajar
la latencia, pero el historial se reconstruye solo con `run.message`; una reconexión puede perder
deltas y nunca el mensaje final. El cliente web lo pinta y vacía el buffer cuando llega el assistant
cerrado; la CLI sigue imprimiendo el mensaje cerrado, porque su salida es por líneas.

### 4.3 Cliente web

El cliente (`web/basic/`) es estático y **sin build**: el modo `web-basic` monta la API y el cliente
en el mismo puerto y mismo origen, con identidad por cookie. El modo `serve` monta solo la API con
identidad bearer.

```bash
# Deno
deno run --allow-env --allow-net --allow-read="$HOME/.agents,$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  hosts/deno/bin.ts web-basic

# Node
node --import ./tools/node/examples.mjs hosts/node/bin.ts web-basic

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts web-basic
# -> Rorqual web-basic on http://127.0.0.1:8787/
# -> Abre el cliente con el enlace de lanzamiento (un solo uso):
#    http://127.0.0.1:8787/auth/launch?t=…
```

`web-basic` aplica el perfil `dev` cuando no se pasa `--profile`, así que las sesiones nacen con
`fs`, `run_command` y `http_fetch`, y con aprobación por llamada. En Deno eso exige `--allow-run`
con la allowlist del despliegue y `bwrap` para `workspace-write`; sin ellos las tools de proceso
fallan cerradas. `--profile minimal` arranca el cliente sin herramientas.

Atajo de desarrollo: `deno task example:<host>:ui`.

`web-a2ui` es la composición en paralelo: reutiliza el carrier y sirve su cliente en `web/a2ui/`,
con el catálogo en `/a2ui/catalog.json`. Arranca con `hosts/deno/bin.ts web-a2ui` (o
`deno task rorqual web-a2ui`); la raíz redirige a `/a2ui/`. Su shell elige el **modo de ejecución**
al crear la sesión —igual que `web-basic`— y la cabecera muestra el modo y, si la sesión no
pregunta, «sin aprobaciones». La composición `a2ui` nace en **modo automático de aprobación** —las
sesiones autorizan sin preguntar y cada operación queda auditada—; un perfil la vuelve a preguntas
con `capabilities.approval.auto: false` (ver «Modo automático»).

Abre el **enlace de lanzamiento** que imprime el bin: deja la cookie `HttpOnly` y redirige al
cliente. Es de un solo uso y vive en memoria del proceso, así que reiniciar emite uno nuevo; el
token del operador nunca viaja en la URL ni lo lee la página. La entrada no es un formulario: no hay
token en la página, ni base URL configurable, ni `sessionStorage`. `web-basic` no hereda
`RORQUAL_HTTP_TOKEN` (el bin solo traduce el entorno a flags en `serve`); si quieres una credencial
estable entre reinicios, pasa `--token` y usa `POST /auth/exchange` desde un script.

Desde el cliente: barra lateral de sesiones agrupadas por workspace (crear, seleccionar, borrar en
dos pasos, cuarentena de archivos ilegibles), panel de conversación con historial, tool calls,
aprobaciones con sus ámbitos, texto en vuelo de `run.delta`, envío y cancelación del run. **Nueva**
abre un diálogo que elige el **modo de ejecución** (`read-only`, `workspace-write`, `full`); el modo
se fija al crear la sesión y no se cambia en caliente. La cabecera dice el modo y, en una sesión con
aprobación automática, añade «sin aprobaciones». El pie de la barra lateral tiene **Ajustes**, un
modal con pestañas a la izquierda: **Proveedores** y **Tema**.

**Proveedores** muestra el modelo predeterminado arriba y una fila por ruta; cada fila abre un
editor inline con la credencial y, detrás de «Avanzado», el endpoint y la referencia del almacén.
«Agregar proveedor» crea la ruta, guarda la credencial y ejecuta `connect` en una sola operación. El
default se guarda en `providers.json`, no en `localStorage`. El primer arranque no abre un modal:
detecta las credenciales del entorno, crea y conecta las rutas faltantes y, si el agente queda
deshabilitado, deja un aviso sobre la conversación que lleva a esta pestaña. Cerrar Ajustes con un
default listo marca el onboarding como completado; si no hay default, el aviso sigue visible. El
modelo se fija al crear la sesión, así que cambiar el default afecta sesiones nuevas. **Tema**
conserva sus preferencias visuales en `localStorage`; no contiene credenciales.

**Detalles** muestra id, workspace, perfil, modelo, modo, contención, uso, compactación y prompt de
la sesión activa. `GET /execution-modes` alimenta el alta y `/providers` alimenta la pestaña
Proveedores; el alta usa el predeterminado del despliegue al crear una sesión. El stream se consume
con `fetch` y reanuda desde `lastSeq`/`Last-Event-ID`; sin cookie, la página lo dice en vez de
reintentar.

Cada cliente publica su tabla de assets en su paquete (`@rorqual/web-basic`, `@rorqual/web-a2ui`) y
el arnés las compone con `mergeWebAssets`; las rutas, los tipos de contenido y la CSP viven en
`rorqual/src/web-assets.ts`. La CSP es de mismo origen (`default-src 'self'`, `connect-src 'self'`).

`web-basic` no monta CORS: cliente y API comparten origen. En `serve`, un cliente servido desde otro
origen pasa por `--origins` (`RORQUAL_HTTP_ORIGINS` en el bin).

### 4.4 Agente en un editor (ACP)

El modo `acp` hace que un editor arranque Rorqual como **proceso hijo** y converse con él por
JSON-RPC sobre `stdin`/`stdout`, sin abrir una terminal. Habla ACP v1 estable: sesiones, streaming,
llamadas de tools, diffs y aprobaciones (M21).

```bash
# Deno
deno run --allow-env --allow-net \
  --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual,." \
  --allow-run=cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc hosts/deno/bin.ts acp

# Node
node --import ./tools/node/examples.mjs hosts/node/bin.ts acp

# Bun
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts acp
```

En un editor se configura como agente externo, con el comando completo y `acp` como argumento. El
modo **no** imprime nada humano: `stdout` es solo protocolo y los avisos van a `stderr`, así que un
fallo de arranque lo muestra el editor sin romper la conexión.

Tres cosas que conviene saber antes de configurarlo:

- **Un proceso por workspace.** La raíz de `fs`, el `cwd` de `shell` y el `cwd` que pide el editor
  tienen que coincidir. Un `session/new` con otro directorio se rechaza con `-32602` y un mensaje
  que dice cuál es el workspace del proceso; no se finge. `additionalDirectories` tampoco se admite.
- **Las aprobaciones necesitan una composición que las monte.** Con `--profile minimal` no hay nada
  que aprobar ni archivos que escribir; el agente avisa por `stderr`. El modo `acp` aplica `dev` sin
  `--profile`, así que el caso normal ya monta `capabilities`:

  ```bash
  rorqual acp                    # aplica dev (capabilities)
  rorqual --profile minimal acp  # contexto sin herramientas
  ```

- **El plazo de la aprobación pasa al máximo.** En un editor la tarjeta la cierra una persona, y el
  proceso no puede distinguir «no la ha mirado» de «no está»: la solicitud no caduca a los cinco
  minutos.

Los servidores MCP del editor, por defecto, **no se montan**: un editor los reenvía siempre y
Rorqual los ignora con un aviso por `stderr`, porque montarlos ejecuta un proceso con el entorno que
elija el cliente. Con `--client-mcp` sí se montan, uno por sesión, con sus tools junto a las del
agente:

```bash
rorqual --profile dev acp --client-mcp
```

Cada llamada a una tool MCP sigue pasando por aprobación, y el servidor se cierra con la sesión. Si
no arranca, se informa y la sesión sigue viva sin sus tools. Tampoco acepta un `cwd` ni un
`systemPrompt` por sesión —esos sí se rechazan con `-32602`—, y no aplica modos de ACP. Al reabrir
un hilo, `session/load` reenvía la conversación para que el editor la pinte, y `session/resume`
continúa sin repetir mensajes.

Para probarlo sin editor, el smoke habla JSON-RPC crudo contra el bin real:

```bash
deno task smoke:acp
```

### 4.4 Como librería

Todo el harness se compone en un `Context` de Stroma; el paquete público es
[`rorqual/mod.ts`](../rorqual/mod.ts) y se importa como `@rorqual/harness`:

```ts
import { Context } from "@stroma/core"
import {
  agentComponent,
  calculateTool,
  llmProvider,
  memorySessionProvider,
  toolsProvider,
} from "@rorqual/harness"

const ctx = Context.create()
const llm = { complete: () => Promise.resolve({ content: "hola" }) }

for (
  const fiber of [
    ctx.use(llmProvider(llm)),
    ctx.use(toolsProvider([calculateTool()])),
    ctx.use(memorySessionProvider()),
  ]
) {
  await fiber.await()
}

await ctx.use(agentComponent()).await()
console.log(await ctx.agent.run("¿Cuánto es 20 + 22?"))
await ctx.fiber.dispose()
```

`examples/agent.ts` es exactamente esta forma con un LLM simulado que pide una tool y luego
responde. Es host-free, así que el mismo archivo corre en los tres runtimes:

```bash
deno run examples/agent.ts
node --import ./tools/node/examples.mjs examples/agent.ts
bun run --tsconfig-override ./tools/bun/tsconfig.json examples/agent.ts
```

### 4.5 Perfiles de despliegue (M13)

Un **perfil** es un archivo del home que elige una composición registrada en código y fija las
opciones que esa composición declara. No aporta módulos, rutas ni secretos: es un dato inerte que el
lanzador valida antes de montar nada.

Un hogar recién creado arranca con cuatro perfiles sembrados: **`dev`**, que declara el plugin
incorporado `capabilities` —`read_file`, `list_dir`, `write_file`, `edit_file`, `remove_path`,
`make_dir`, `move_path`, `create_symlink`, las tools binarias y `apply_patch`, más `run_command` con
la allowlist de `shell` del despliegue—, **`minimal`**, que declara la composición `minimal` sin
herramientas, **`creator`**, que declara la composición de autoría y despliegue, y **`a2ui`**, que
declara la composición del agente de trabajo más la tool `render_ui` y es el implícito del modo
`web-a2ui`. La siembra ocurre en el primer arranque que toca el hogar, es idempotente y no pisa una
declaración existente.

`web-basic`, `repl` y `acp` aplican `dev` **sin** `--profile`; `web-a2ui` aplica `a2ui`. `ask`,
`serve` y `profile` arrancan en `minimal` salvo que el operador elija un perfil. Un `--profile`
explícito siempre gana, así que `--profile minimal` es la vuelta al contexto sin herramientas.

```text
<home>/                       # RORQUAL_HOME o ~/.rorqual
  sessions/<id>.jsonl
  extensions/<id>/
  profiles/dev/profile.json       # sembrado al primer arranque
  profiles/minimal/profile.json   # sembrado al primer arranque
  profiles/creator/profile.json   # sembrado al primer arranque
  profiles/dev/extensions/index.jsonl
  profiles/dev/extensions/approvals.jsonl
  profiles/dev/declarations/<hash>.json
```

```json
{
  "v": 2,
  "plugins": [{ "id": "capabilities" }],
  "mode": "repl",
  "executionMode": "full",
  "capabilities": {
    "fs": { "maxBytes": 1048576, "maxPatchFiles": 20 },
    "approval": { "policy": { "fs.write": "ask", "fs.delete": "ask", "fs.patch": "ask" } }
  }
}
```

| Flag                               | Qué hace                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------- |
| `--profile <nombre>`               | Lee `profiles/<nombre>/profile.json` y lo usa como defaults.              |
| `--list-profiles`                  | Lista nombre, composición y plataforma; marca el perfil ilegible.         |
| `--show <modo> --profile <nombre>` | Valida la selección y el cierre **sin montar**; `--json` lo da como dato. |
| `--local`                          | Mueve sesiones, extensiones y reglas a `<workspace>/.rorqual`.            |
| `--sessions <dir>`                 | Fija la raíz de sesiones; gana al perfil y al home.                       |
| `--execution-mode <modo>`          | Modo de ejecución de las sesiones nuevas.                                 |
| `--approve-all`                    | Autoriza sin preguntar; cada operación queda auditada.                    |
| `--verbose`                        | Imprime la auditoría de cada petición al proveedor: ruta, origen, estado. |

Reglas que conviene conocer:

- **Precedencia:** línea de comandos > perfil > default. Sin modo en la línea, el modo sale del
  perfil; con modo explícito, gana el de la línea.
- **El perfil no puede inventar capacidades.** Una capacidad que la composición no monta, o una
  opción que no declara, es un error con el nombre del campo. `shell` solo se monta si el despliegue
  declara su allowlist en código; `web` se monta con `web: true` y la red es abierta salvo que el
  despliegue acote `webHosts`. Los tres arneses de hoy declaran `shell` con una allowlist de
  desarrollo (`cat`, `cp`, `find`, `git`, `grep`, `head`, `ls`, `mkdir`, `mv`, `rg`, `rm`, `sed`,
  `tail`, `wc`) y montan `web` abierto.
- **`approval.policy` es una tabla por clase de operación** (`shell`, `fs.write`, `fs.delete`,
  `fs.patch`, `web.fetch`, `web.mutate`, `extension.install`, las que declare el despliegue). Lo
  omitido decide `ask`; la política decide primero y las reglas persistentes solo afinan el `ask`.
  `approval.auto` —un booleano— pone la sesión en modo automático: convierte el `ask` en `allow`,
  audita cada autorización y deja pasar los `deny`.
- **La composición por defecto es `minimal`.** Un perfil es la forma de elegir `capabilities`, que
  monta `approval`, `fs` escribible con sus tools y las extensiones cuando hay store. `delegating`
  es la misma composición más subagentes (M11): registra `subagent_explore` —solo lectura— y
  `subagent_work` —escribe con la política degradada del hijo— y no cambia la superficie de quien no
  la elige. Hasta M19 la composición base se llamaba `default`: un perfil que todavía la nombre
  falla cerrado, y el mensaje trae la reescritura.
- **Los perfiles de fábrica se siembran, no se imponen.** `profiles/dev/profile.json`,
  `profiles/minimal/profile.json` y `profiles/creator/profile.json` se escriben solo si faltan; si
  ya existen no se tocan, aunque no validen. En Deno, `run_command` necesita además el permiso de
  ejecución con la allowlist del despliegue:

  ```bash
  deno run --allow-env --allow-net \
    --allow-run=cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
    --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual,." \
    hosts/deno/bin.ts --profile dev repl
  ```

  Node y Bun no piden permiso aparte. `--show repl --profile dev` valida la selección sin montar.
- **El perfil también declara extensiones.** Con `--profile`, cada sesión monta las declaraciones de
  `profiles/<nombre>/extensions/index.jsonl` con `scope: "profile"` (S1). El archivo `profile.json`
  no las contiene: viven en el índice de su ámbito. Hace falta una composición que monte el host
  (`capabilities`). Para instalar un artefacto:

  ```bash
  deno run --allow-env --allow-net \
    --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" \
    hosts/deno/bin.ts --profile dev profile --install ./manifiesto.json
  ```

  El manifiesto es el **mismo** que usa el agente desde M16.2 (`id`, `purpose`, `format`, `link`,
  `scope`, `mount`, `entry`, `files`, `provides`, `consumes`, `effects`, `deps` y `capabilities`;
  ver [`fase-14-plan.md`](../dev-docs/archive/fase-14-plan.md) §4.1): una sola definición de lo que
  es un artefacto aceptable, así que el camino humano puede instalar lo que el agente produjo.
  `mount` es `session` por omisión, `profile` para una extensión de superficie (M20) y `mode` para
  un modo (B). La forma corta anterior (`id`, `purpose`, `inject`, `provide`, `source`, `files` y,
  desde M20, `mount`) se sigue aceptando. Puede traer un `descriptor` de publicación (`version` del
  autor, `format` y `link`, `harness`, `treeHash`, `entryHash?`, `sourceHash?`, `builtWith?` y
  `provenance`) que se valida contra la versión del núcleo y contra el árbol antes de escribir
  (M14.8, D210). Antes de preguntar, el comando resuelve el plan «después» contra las claves del
  lanzador: si no resuelve —por ejemplo, un `consumes` que ningún nodo provee— aborta con el motivo
  (código `invalid_plan`, salida 1) sin preguntar y sin escribir índice, declaración, aprobación ni
  cierre. El comando muestra `id@hash` —la raíz del árbol— y pide confirmación por el terminal; una
  negativa no escribe nada. Para retirarlo:

  ```bash
  deno run --allow-env --allow-net \
    --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" \
    hosts/deno/bin.ts --profile dev profile --remove line_count
  ```

  La retirada anexa un `remove` al índice y pide confirmación; no borra el árbol, que se conserva
  hasta que ninguna sesión abierta lo monte (M14.9). La aprobación queda en `approvals.jsonl`
  (M14.6, M14.7). Si un perfil quedó con una declaración que no resuelve, `profile --remove` del
  nodo que sobra es la recuperación: vuelve a sellar el cierre con el plan resultante.

  La tarjeta de instalación —del agente y del canal humano— muestra qué **observó** el escaneo de
  capacidades, no qué no hace: `verified` significa que lo encontró, `declared` que lo afirmó el
  autor y `unverified` que ni se observó ni se declaró (una ausencia no es una observación). Dice
  además que `consumes` es **intención, no un límite**: el artefacto corre in-process y puede leer
  otras claves publicadas (`approval`, `prompt`, …) con `ctx.get`.

### El agente que despliega: la composición `creator`

`creator` es una **composición registrada**, no un modo: se elige con un perfil (D161). Monta lo
mismo que `capabilities` más el host de extensiones, las tools `build_extension`,
`install_extension`, `remove_extension` y `list_extensions`, y el plugin de autoría con su builder.
El perfil `creator` se siembra en el home al primer arranque, así que basta con elegirlo:

```bash
deno run --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." hosts/deno/bin.ts repl --profile creator
```

Si el home venía de una versión anterior, el perfil aparece en el siguiente arranque que toque el
hogar; para declararlo a mano, el contenido es
`{ "v": 2, "plugins": [{ "id": "creator" }], "mode": "repl" }` en `profiles/creator/profile.json`.
Un perfil escrito con `"v": 1` no se migra: se rechaza, y el mensaje trae la declaración
equivalente.

Con esa sesión abierta, el ciclo es: `build_extension` valida el módulo y devuelve el manifiesto con
su hash y el informe de capacidades que el escaneo observó; `install_extension` muestra la tarjeta
por `(perfil, id@hash)` y, con aprobación, escribe el artefacto en el perfil; el plan del proceso es
fijo, así que la tool queda disponible en el **siguiente arranque**, no en la recarga. La tarjeta y
el `execute` resuelven el plan «después» antes de escribir: un manifiesto cuyo `consumes` no se
satisface se rechaza y no deja índice, declaración, aprobación ni cierre. Instalar en **otro**
perfil pide una segunda confirmación; si el destino declara extensiones, su plan se verifica contra
las claves de su último cierre y se sella con ellas, y si declara y no tiene cierre se rechaza
pidiendo arrancarlo una vez. Un destino sin declaración recibe el artefacto inerte
(`declared: false`). Quitar reduce privilegios: `remove_extension` confirma por el canal y no pide
la aprobación de instalación.

La cabecera v6 graba `profile` como metadata informativa (D158): el montaje lo decide el
lanzamiento, así que abrir sin `--profile` usa la composición por defecto. Para aplicar una
instalación o una retirada a una sesión ya creada, reinicia el proceso (el plan es del proceso,
D225); la recarga remonta el mismo plan y exige el mismo `--profile` y una sesión sin ejecución en
curso. Editar `profile.json` no basta: su digest se lee al arrancar. No hay cargador de desarrollo
separado ni kit de autoría (D155): instalar y reiniciar es el ciclo.

### 4.6 Consulta rápida: `ask`

`rorqual ask` abre un prompt de terminal, lee una línea y responde una vez. No crea sesión, no usa
tools y no lee archivos del proyecto; el modelo solo recibe los hechos allowlisted del host
(sistema, shell, terminal y locale). Es útil para una duda puntual sin entrar en el `repl`.

```bash
deno run --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual" hosts/deno/bin.ts ask

printf '¿cómo veo los archivos ocultos?\n' | \
  deno run --allow-env --allow-net \
    --allow-read="$HOME/.rorqual,." --allow-write="$HOME/.rorqual" hosts/deno/bin.ts ask
```

Con `stdin` en tubería no se imprime el prompt y la respuesta sigue en `stdout`. El comando sigue
exigiendo el home para montar el store de sesiones, pero no crea ninguna; la pregunta no se
persiste. La salida es texto plano: no hay ANSI ni renderizado. Atajo de desarrollo:
`deno task example:<host>:ask`.

---

## 5. Capacidades y composición por sesión

Las capacidades se montan **por sesión**, en la `composition` del store. El harness no aporta
defaults del host: cada puerto se pasa explícito, y en Deno los entrega `@rorqual/platform-deno`.
Patrón para `shell` y `web`:

```ts
import { denoCommandRunner, denoPathPort, denoSessionFileSystem } from "@rorqual/platform-deno"

sessionStoreComponent({
  workspace: Deno.cwd(), // el entrypoint lo conoce; el harness no lo adivina
  fileSystem: denoSessionFileSystem,
  composition: [
    approvalComponent({ policy }), // allow / deny / ask
    shellProvider({
      commands: ["git"],
      cwdRoots: [workspace],
      runner: denoCommandRunner,
      fileSystem: denoPathPort,
    }),
    shellTools(), // registra run_command
    webProvider({ hosts: ["api.example.com"], methods: ["GET"] }),
    webTools(), // registra http_fetch
    agentComponent(),
  ],
})
```

### Contexto: prompt, instrucciones, tokens y compactación (M8/M9)

`defaultComposition(options)` agrupa la composición de contexto recomendada: `promptComponent`,
`environmentContextComponent`, `instructionsComponent`, `tokenMeterComponent`, `compactionComponent`
y `agentComponent`. Es el «bundle en código»: los entrypoints y el futuro lanzador lo usan, y un
despliegue puede pasar opciones, omitir piezas (`instructions: false`, `skills: false`,
`compaction: false`) o componer a mano.

```ts
sessionStoreComponent({
  workspace: Deno.cwd(),
  fileSystem: denoSessionFileSystem,
  composition: defaultComposition({
    instructions: { fileSystem: denoFileSystem }, // AGENTS.md/CLAUDE.md del workspace y ancestros
    prompt: { persona: "Eres el asistente de este repositorio." },
    meter: { contextWindowTokens: 128_000 },
    compaction: { reserveTokens: 16_384, keepRecentTokens: 20_480 },
  }),
})
```

- `promptComponent` publica `prompt`: cualquier componente —incluidas las extensiones que genera el
  agente— puede registrar secciones o contextos con `ctx.prompt.section(...)`/`context(...)` y ceder
  el inverso como etapa de su efecto. El prompt se confirma en el `.jsonl` como mensajes `system`
  con parches por nombre.
- `environmentContextComponent` aporta workspace, modo y fecha como contexto durable y refrescable.
- `instructionsComponent` descubre `AGENTS.md` y `CLAUDE.md` del workspace y sus ancestros, con
  presupuesto en bytes; sin `fileSystem` no aporta sección.
- `tokenMeterComponent` mide el contexto con el uso del proveedor y la estimación 4 chars/token.
  `compactionComponent` compacta por umbral y también con `/compact` o el transporte HTTP. El umbral
  necesita una ventana: declárala en el proveedor (`contextWindow`) o en el medidor
  (`contextWindowTokens`).
- Los tres servicios (`prompt`, `tokenMeter`, `compaction`) están en `Services`: una extensión o un
  despliegue los reemplaza montando otro componente con la misma key.

### Skills: instrucciones bajo demanda (M24)

Una **skill** es un directorio `<nombre>/SKILL.md` con frontmatter YAML y cuerpo Markdown, en el
formato [Agent Skills](https://agentskills.io/specification). Rorqual lo consume como cliente: no
publica skills ni un registro, y no añade campos propios. Una skill es **dato**: texto que entra en
el prompt y en un tool result, nunca código que el harness ejecute.

```md
---
name: release-notes
description: Turn the git history since the last tag into release notes. Use when the user asks for release notes or a changelog.
license: MIT
compatibility: Needs git through run_command.
metadata:
  author: ana
allowed-tools: run_command read_file
---

# Release notes

Read the commits with `git log --no-merges <base>..HEAD`, group them and follow
[references/format.md](references/format.md).
```

El componente es `skillsComponent({ fileSystem, userRoots })`; `defaultComposition` ya lo monta y
`skills: false` lo omite. Sin puerto de filesystem es inerte: ni sección, ni servicio, ni tool.

**Raíces y precedencia.** Del workspace hacia arriba se prueban `.rorqual/skills` y
`.agents/skills`, parando en el primer ancestro con `.git`; **sin `.git` se escanea sólo el
workspace**, para no descubrir skills ajenas al proyecto. Después las raíces de usuario:
`<home>/skills` y `<usuario>/.agents/skills`, que el despliegue pasa en `userRoots`
(`userSkillsRoots()` y `resolveUserDirectory()` las resuelven desde el entorno). Gana el proyecto
sobre el usuario, el directorio cercano sobre el ancestro y `.rorqual` sobre `.agents`; una colisión
deja un diagnóstico.

**El catálogo.** La sección `skills` del prompt anuncia sólo `name` y `description` —escapados y
recortados— y se acota por `maxSkills` (64), bytes (16 KiB) y `descriptionChars` (500). El cuerpo no
viaja hasta que el modelo llama a `load_skill`, que devuelve el cuerpo, el **directorio base** para
resolver rutas relativas y la lista de recursos (hasta 32, sin leerlos). Si las instrucciones ya no
están en la conversación, el modelo las vuelve a cargar.

**Comandos de la CLI.**

| Comando                   | Qué hace                                                                           |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `/skills`                 | Lista el catálogo, los `allowed-tools` declarados y los diagnósticos.              |
| `/skills reload`          | Vuelve a descubrir sin reiniciar la sesión; el cambio entra en el turno siguiente. |
| `/skill <nombre> [texto]` | Carga el cuerpo y arranca un turno con el texto de la persona al final.            |

**Límites que conviene conocer.**

- `allowed-tools` se acepta y **se ignora como autoridad**: ninguna skill amplía la política de la
  sesión, y sus efectos pasan por la aprobación de siempre. Se muestra en `/skills` como dato.
- Los scripts de una skill se ejecutan con `run_command`, que exige `cwd` dentro de `cwdRoots` y una
  allowlist de nombres. Una skill del workspace con un intérprete permitido funciona; una skill de
  usuario con scripts no, porque su `cwd` queda fuera de las raíces. Decláralo en `compatibility`.
- Los recursos de una skill de usuario tampoco son legibles con `read_file` por la misma contención.
- No hay watcher (P31): una skill nueva aparece con `/skills reload` o al abrir otra sesión. El
  cuerpo, en cambio, se relee en cada activación.
- El parser es un subconjunto documentado: admite BOM, CRLF, escalares, comillas, bloques `|` y `>`,
  `metadata` anidado y dos puntos sin comillas en la descripción; no admite anclas, alias,
  etiquetas, JSON inline ni listas de primer nivel. Lo que no puede leer se omite con un
  diagnóstico.

**Conformidad.** Se cumplen los requisitos del estándar con tres matices declarados: el `name` del
frontmatter no direcciona (manda el nombre del directorio, que es el id), `allowed-tools` no exime
de aprobación, y los recursos de una skill de usuario no son legibles desde `fs` hasta P34. La skill
de ejemplo vive en [`examples/skills/release-notes`](../examples/skills/release-notes/SKILL.md) y
pasa `skills-ref validate`; `deno task smoke:skills` la descubre, la anuncia y la carga con el
puerto real.

### Escritura, mutaciones y parches (M10/M10b/Fase 17)

La lectura es la composición por defecto; escribir es **opt-in**. Se monta el backend local,
`fsProvider` con `writable: true`, la **política de observación** como componente y las familias de
tools que el backend permita:

```ts
// El backend local resuelve roots, symlinks y la versión; la capacidad aporta la política.
const fsBackend = localFileSystemBackend({ roots: [workspace], fileSystem: denoFileSystem })
const composition = [
  // …prompt, entorno, instrucciones, medidor y compactación
  fsProvider({ backend: fsBackend, writable: true }),
  fsObservationPolicy(), // sin ella, toda escritura falla cerrada (D243)
  fsTools(), // read_file, list_dir
  fsWriteTools(), // write_file, edit_file, remove_path
  fsDirTools(), // make_dir
  fsMoveTools(), // move_path
  fsLinkTools(), // create_symlink
  fsByteTools(), // read_binary_file, write_binary_file
  fsPatchTools(), // apply_patch
  approvalComponent({ policy: (op) => op.kind === "fs.write" ? "ask" : "allow" }),
  agentComponent(),
]
```

La composición por defecto monta la política estándar y solo las familias que `fsBackend.features`
declara: un backend sin directorios no registra `make_dir`, en vez de registrar una tool que falla
(D252). Un backend remoto (R2/OPFS) se inyecta con `fsBackend` y no necesita `fileSystem` (D251).

**Observación (D243, D260).** `fs-observation` mantiene el mapa por sesión. Escribir un archivo
existente exige haberlo leído y que la versión no haya cambiado desde entonces; crear no exige
lectura. `edit_file` y los `Update` de un parche usan como base la lectura **de la misma llamada**,
no la que hizo el modelo turnos atrás: un cambio externo fuera del ancla se aplica y el resultado
marca `rebased: true`; un cambio entre la aprobación y la escritura sigue fallando con `conflict`.
Sin política montada, o sin decisión de la política, la escritura falla cerrada.

**Publicación atómica (D241).** El backend local escribe un temporal en el mismo directorio, lo
sincroniza y lo publica con `link` (creación sin pisar) o `rename` (reemplazo). Un lector ve el
contenido viejo o el nuevo completo, nunca un prefijo; no quedan temporales tras un fallo; el modo
POSIX se conserva. No se promete `fsync` del directorio: la durabilidad ante un corte de energía no
es parte de la garantía. En Windows la DACL no se preserva y el enlace a directorio exige privilegio
(**P44**).

**Herramientas nuevas.**

| Tool                | Hace                                                            | Aprobación  |
| ------------------- | --------------------------------------------------------------- | ----------- |
| `make_dir`          | Crea un directorio; `parents` por defecto `true`                | `fs.write`  |
| `remove_path`       | Borra un archivo o un directorio **vacío**                      | `fs.delete` |
| `move_path`         | Mueve sin sobrescribir; cruzar dispositivos es `invalid_input`  | `fs.delete` |
| `create_symlink`    | Crea un enlace; los dos extremos deben caer dentro de los roots | `fs.write`  |
| `read_binary_file`  | Lee bytes como base64; tope `maxBytes`                          | —           |
| `write_binary_file` | Escribe bytes desde base64; base = lectura de la misma llamada  | `fs.write`  |
| `apply_patch`       | Aplica un parche de varios archivos (ver abajo)                 | `fs.patch`  |

`remove_path` y `move_path` rechazan un root declarado; un directorio con entradas no se borra
(recursivo en **P45**). El servicio expone los mismos métodos y aplica las mismas puertas:
`makeDirectory`, `removePath`, `movePath`, `createSymlink`, `readBinaryFile`, `writeBinaryFile` y
`applyPatch`.

**Límites y política viva.** `maxBytes` acota lo leído, lo escrito y cada archivo de un parche;
`maxEntries` el listado; `maxPatchFiles` (20) y `maxPatchBytes` (512 KiB) el parche. `fs.update`
cambia los límites de esa sesión y no los de otra que comparta backend.

**`apply_patch` (D255–D256).** Habla la gramática de Codex y se autoriza **una sola vez** por
parche, después de pre-validar y antes de escribir:

```text
*** Begin Patch
*** Add File: src/new.ts
+export const x = 1
*** Update File: src/app.ts
*** Move to: src/main.ts
@@ function main() {
 const a = 1
-const b = 2
+const b = 3
*** End of File
*** Delete File: src/old.ts
*** End Patch
```

- El bloque buscado debe ser **único** en el nivel que acierta de la escalera exacto → sin espacios
  finales → sin espacios a ambos lados; si aparece dos veces, `invalid_input` con el remedio de dar
  más contexto. Un match no exacto se informa con `fuzzy`.
- `Add` no pisa ni crea directorios padre (usa `make_dir`); `Update` exige lectura previa; `Delete`
  solo borra archivos; `Move to:` exige la feature `move`, no sobrescribe y se hace como crear el
  destino + borrar el origen (no es atómico como conjunto).
- Si algo falla en la validación no se toca ningún archivo. Si una escritura falla a mitad, lo
  aplicado queda y el resultado lo dice con `partial: true`, `applied` y `failed`; no hay rollback.
- `*** Environment ID:` se rechaza y la gramática no admite binarios, symlinks ni directorios.

El resultado para el modelo es compacto (`{ path, operation, bytes, version?, replacements? }` y, en
el parche, `{ files, additions, deletions, partial? }`): el diff queda en `toolResult` del mensaje
como metadato de UI y no viaja al proveedor (D257).

```ts
await ctx.fs.writeTextFile("notes.txt", "nueva versión") // tras ctx.fs.readTextFile("notes.txt")
await ctx.fs.editTextFile("notes.txt", { oldText: "nueva", newText: "otra" })
await ctx.fs.makeDirectory("docs/guias")
await ctx.fs.applyPatch(patchText)
```

**Autorización y auditoría.** `fs.write` cubre crear, reemplazar, editar, `make_dir`, symlink y
bytes; `fs.delete` cubre `remove_path` y el origen de `move_path`; `fs.patch` es una clase propia
para que un despliegue que solo declara `fs.write` sea preguntado por los parches. Cada decisión se
audita como operación `irreversible`, y el resumen lleva el delta, nunca el contenido entero.

### MCP: servidores externos (M12)

MCP es **opt-in**. El cliente se monta en la raíz y las tools en la composición de la sesión; el
handle se pasa en código, no como servicio, para que una extensión no pueda llamar al servidor
saltándose la aprobación.

```ts
import {
  createMcpClient,
  mcpClientComponent,
  mcpToolsComponent,
  toolSearchComponent,
} from "@rorqual/harness"
import { denoEnvironment, denoMcpStdio } from "@rorqual/platform-deno"

const mcp = createMcpClient({
  servers: [
    {
      serverName: "github",
      transport: {
        kind: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        cwd: Deno.cwd(),
        env: { GITHUB_TOKEN: Deno.env.get("GITHUB_TOKEN") ?? "" },
      },
      readOnlyTools: ["search_repositories", "get_file_contents"],
    },
    {
      serverName: "search",
      exposure: "deferred",
      transport: { kind: "http", url: "https://mcp.example.com/mcp" },
    },
  ],
  stdio: denoMcpStdio,
  environment: denoEnvironment,
})

// Raíz: una conexión por servidor, compartida por todas las sesiones.
await ctx.use(mcpClientComponent(mcp)).await()

sessionStoreComponent({
  composition: [
    ...defaultComposition(),
    mcpToolsComponent(mcp), // registra las tools de la sesión
    toolSearchComponent(), // solo si hay servidores con exposure: "deferred"
  ],
})
```

- **Identidad.** `serverName` lo pone la composición, no el `serverInfo` remoto. Las tools se
  registran como `mcp__<serverName>__<nombre>` y ese nombre es el que ve el modelo y el que aparece
  en el `.jsonl`; al servidor solo viaja el nombre crudo.
- **Transportes.** `stdio` lanza el comando con el entorno filtrado (sin `KEY`/`PASSWORD`/`SECRET`/
  `TOKEN` ni `RORQUAL_*`, con `PATH`/`HOME` conservados). `http` exige `https:` salvo loopback, no
  sigue redirects y conserva `Mcp-Session-Id`.
- **Aprobación.** Cada llamada que no esté en `readOnlyTools` declara `kind: "mcp.call"` con el
  resumen `servidor:tool` y los argumentos acotados. Las anotaciones MCP (`readOnlyHint`, …) **no**
  son autoridad: la lista de solo lectura es del operador. La política de la sesión puede permitir
  por prefijo (`mcp__github__*`).
- **Modo.** En `read-only` solo se registran las `readOnlyTools`; el resto no existe para el modelo.
  En `workspace-write` y `full` se registran todas y la aprobación por llamada es la puerta.
- **Exposición.** `exposure: "deferred"` no lista las tools hasta que `tool_search` las encuentra y
  las expone. Sin `toolSearchComponent`, las diferidas no aparecen.
- **Resultado.** Texto concatenado, binarios como diagnóstico con tipo y tamaño, y
  `structuredContent` como JSON; todo recortado a 64 KiB. `isError` llega al modelo como error de
  tool.
- **Límites.** 60 s por `tools/call`, 1 MiB por línea stdio, 128 tools por servidor y 16 servidores
  por composición. No hay reconexión automática: una conexión perdida desregistra sus tools y el
  proceso se recompone. Recursos, prompts, OAuth y sampling quedan en **P15**.

Un servidor MCP es **código de terceros** que corre con los permisos del harness: la aprobación por
llamada y el entorno filtrado son la postura, no un sandbox. La explicación está en
[`confianza.md`](confianza.md).

Smokes reales: `deno task smoke:mcp` (stdio, cliente y capa de sesión) y `deno task smoke:mcp-http`
(HTTP, SSE y `Mcp-Session-Id`).

### Política viva (Fase 6.5)

Cada capacidad publica un servicio cuyo `update(patch)` cambia su política **sin recargar la
fiber**, y aplica a la operación siguiente de esa sesión:

```ts
ctx.fs.update({ maxBytes: 4096 })
ctx.shell.update({ timeoutMs: 5_000, maxOutputBytes: 8192 })
ctx.web.update({ maxBytes: 2048, maxRedirects: 2 })
ctx.approval.update({ policy: (op) => op.kind === "shell" ? "deny" : "allow" })
```

Solo se aceptan claves de política. Un cambio de **identidad o proveedor** (`roots`, `cwdRoots`,
`hosts`, `commands`, `methods`, `fileSystem`, `runner`, `fetch`, `createId`) se rechaza con
`TypeError`, porque exige recomponer el componente. El estado es de la sesión: actualizar una no
toca a las demás que montan el mismo provider.

### Auditoría e intercepción

Cada operación mediada (`fs`, `shell`, `web`) emite por el hook in-process `capability.operation` su
metadata `{ service, operation, reversibility }` antes de tocar su puerto. El store la persiste como
`{"type":"operation",…}` en el `.jsonl`, y cualquier componente puede observar el mismo hook:

```ts
import type { Component } from "@stroma/core"

const audit: Component = {
  inject: ["events"],
  provide: [],
  apply: async function* (ctx) {
    yield ctx.events.on("capability.operation", (metadata) => console.error(metadata))
  },
}
```

Para interceptar el **resultado** de una tool existe el waterfall `tools.post_execute`, que recibe
`{ request, result }` y puede conservarlo (devolver `undefined`), reemplazarlo (devolver el sobre
con otro `result`) o vetarlo (`veto(motivo)`).

Las aprobaciones tienen su propio registro durable: la capacidad `approval` despacha el hook
`approval.settled` al cerrar una solicitud y el store lo escribe como `{"type":"approval",…}` antes
de que la operación que esperaba la decisión continúe. El registro lleva `approvalId`, `kind`,
`summary`, `outcome`, `reason`, `decidedBy` (cliente, plazo, cancelación, desmontaje o modo
automático) y, cuando la operación instala un artefacto, `artifact` con `id@hash` y su ámbito. El
input no se guarda completo: `inputDigest` es su SHA-256 canónico. Se lee en
`SessionEntryInfo.approval` y no entra al transcript. Un componente de auditoría puede observar el
mismo hook.

### Autorización

- Una tool declara que exige autorización con `approval(input)` en su definición.
- Una capacidad que **no** pasa por el seam de tools autoriza con `approval.authorize(operation)`,
  que aplica la misma política antes de publicar la solicitud. Es lo que hace `shellProvider`: cada
  `run_command` pide autorización en el servicio, y sin decisión `allowed` no arranca ningún
  proceso. Por eso una llamada del `shell` **no** viaja por `tools.pre_execute` y un observador de
  ese hook no la ve ni puede vetarla.

### Reglas persistentes (M4b)

Una decisión puede recordarse como regla del workspace. La regla ata **la operación exacta** —clase,
tool y huella del input—, así que aprobar un `git status` no aprueba un `git push`. La política de
código manda: las reglas solo afinan el caso `ask`, y entre reglas `deny` gana a `allow`.

En los hosts, el almacén se monta sobre `layout.rules`: **`<home>/rules` por defecto**; con
`--local`, `<workspace>/.rorqual/rules`. Sin home ni `--local` (solo `--sessions`) no hay raíz de
reglas y `a`/`/approve workspace` no están disponibles. Esa es la raíz que usa la opción `a` del
prompt y la que `/rules` y `/revoke` consultan.

```ts
import {
  agentComponent,
  approvalComponent,
  approvalRulesComponent,
  jsonlApprovalRuleStore,
  sessionStoreComponent,
} from "@rorqual/harness"
import { denoSessionFileSystem } from "@rorqual/platform-deno"

// El almacén es del workspace y el entrypoint elige el directorio. Con D117, `<home>/rules`.
const rules = jsonlApprovalRuleStore({
  directory: ".rorqual/rules",
  workspace: Deno.cwd(), // el entrypoint lo conoce; el harness no lo adivina
  fileSystem: denoSessionFileSystem,
})

await ctx.use(approvalRulesComponent({ store: rules })).await()
await ctx.use(sessionStoreComponent({
  directory: ".rorqual/sessions",
  fileSystem: denoSessionFileSystem,
  approvalRules: rules, // el mismo almacén llega al árbol de cada sesión
  composition: [approvalComponent(), agentComponent()],
})).await()
```

Una decisión con `scope: "workspace"` guarda la regla antes de resolver la operación. Si la regla no
se puede guardar, un `allow` se convierte en `deny`: el cliente pidió recordar y no se puede fingir
que se recordó. Sin almacén, `scopes()` solo ofrece `once` y el transporte rechaza `workspace`; el
registro `approval` del `.jsonl` dice el ámbito efectivo y, si falló, `ruleError`.

- **Listar y revocar:** `GET /approval-rules` y `DELETE /approval-rules/:ruleId`; en la CLI,
  `/rules` y `/revoke <ruleId>`. El cliente web muestra «Recordar para este workspace» cuando
  `GET /sessions/:id` incluye `"workspace"` en `approvalScopes` (la vista de M6).
- **Almacenamiento:** `rules.jsonl` append-only con líneas `rule`/`revoke`, filtrado por workspace y
  tolerante a líneas corruptas. El ámbito `session` de una decisión («solo esta conversación») queda
  diferido; el modo automático de la sesión es otra cosa (ver abajo).
- **Límite:** el workspace se identifica por la ruta que pasa el entrypoint; una ruta reutilizada
  por otro proyecto ve las reglas del anterior, la misma limitación que la agrupación de sesiones
  (D119). La cuenta explícita de workspace la resolverá.

### Modo automático (sin preguntas)

Una sesión puede autorizar sin publicar solicitudes. No es una tabla de política por clase —eso es
`approval.policy`— sino un **modo de la sesión**: convierte el `ask` de la política en `allow`, deja
pasar los `deny` y **audita cada autorización** con `decidedBy: "auto"`, así que el `.jsonl` dice
qué se permitió y con qué huella aunque nadie haya visto una tarjeta. La vista de la sesión lo
publica como `approvalMode: "auto"` —la sesión montada informa su estado vivo; la cerrada, el modo
del lanzamiento—, la cabecera de los clientes agrega «sin aprobaciones» y el lanzador lo anuncia al
arrancar.

- **Al lanzar:** `--approve-all` fuerza el modo automático en las sesiones nuevas. Exige una
  composición que monte `approval` (los perfiles `dev` y `a2ui` la montan; `minimal` no).
- **Por perfil:** `capabilities.approval.auto` en `profile.json`. Un `auto` declarado siempre gana y
  `--approve-all` pisa lo que diga el perfil, solo eso:

  ```json
  {
    "v": 2,
    "plugins": [{ "id": "a2ui" }],
    "mode": "web-a2ui",
    "capabilities": { "approval": { "auto": false } }
  }
  ```

- **Por defecto:** la composición `a2ui` —la del modo `web-a2ui`— nace en modo automático (D309);
  ese `false` del ejemplo es la vuelta a preguntar.
- **Lo que no concede:** instalar o actualizar un artefacto (`extension.install`) sigue pidiendo la
  decisión de una persona (D167), y la contención no cambia: ni el `fs`, ni la allowlist del
  `shell`, ni la red se amplían por autorizar sin preguntar. Mientras el modo está activo las reglas
  del workspace no se consultan, porque afinan el `ask`.
- **En vivo:** `approval.update({ auto })` cambia el modo de la sesión para la operación siguiente.

### Contención y modos (M3)

El modo de una sesión se declara al crear el store y se puede sobrescribir por sesión. El store lo
valida y publica el reporte `containment`; sin backend, solo `full`/`none` es aplicable y los modos
que prometen contención **no se crean**:

```ts
import { agentComponent, sessionStoreComponent } from "@rorqual/harness"
import { denoSessionFileSystem } from "@rorqual/platform-deno"

await ctx.use(sessionStoreComponent({
  directory: ".rorqual/sessions",
  workspace: Deno.cwd(), // queda en la cabecera v6 y agrupa la sesión
  fileSystem: denoSessionFileSystem,
  mode: "workspace-write", // default del store
  containment: backend, // SandboxBackend; sin él, solo `full`
  composition: [agentComponent()],
})).await()

const session = await ctx.sessionStore.create({ mode: "read-only" })
session.service("containment") // { mode, enforcement, backend }
```

- **Modos:** `read-only` no lanza procesos (`shell` falla con `permission_denied`);
  `workspace-write` y `full` mantienen la allowlist, los roots y la aprobación. La contención
  adicional la aplica el backend (`confine`) sobre el `argv` ya autorizado; el harness no la finge.
- **Reporte:** `full`/`partial`/`none` en `GET /sessions/:id`, en el alta (`POST /sessions` acepta
  `{ mode }`) y en la CLI (`/containment`). Sin backend, `full` reporta `none`.
- **Fallo cerrado:** `mode: "read-only"` sin backend falla al construir el store; `create({ mode })`
  con un modo no aplicable falla el alta con `not_implemented`. No hay degradación silenciosa.
- **Registro durable:** la cabecera v6 guarda el modo efectivo (D124) y abrir una sesión lo
  revalida; un modo que este binario no aplica falla cerrado (`not_implemented`) en vez de
  degradarse al default. Una sesión v0–v2 no tiene modo en la cabecera y usa el del store.
- **Contención real:** en Linux, el sandbox de procesos con `bwrap` (siguiente sección); para todo
  lo demás, el contenedor. La postura, la receta y lo que queda fuera están en
  [`confianza.md`](confianza.md).

### Sandbox de procesos con `bwrap` (Linux, Fase 16)

Una sesión `workspace-write` envuelve cada proceso de `shell` en `bubblewrap`: el workspace es la
única escritura, `/` está en solo lectura, `/tmp` es privado y el proceso arranca en sus propios
namespaces de usuario y de PID con `--die-with-parent`. El backend lo aporta el host
(`@rorqual/sandbox`) y el lanzador lo prueba al arrancar; sin él, el modo no se monta.

**Requisitos.** `bubblewrap` instalado y namespaces de usuario habilitados. En Deno el bin necesita
`bwrap` en `--allow-run` (las tareas `deno task rorqual` y `example:deno:*` ya lo incluyen).
`RORQUAL_BWRAP` apunta a un binario fuera del `PATH`, y en ese caso esa ruta también entra en
`--allow-run`.

```bash
sudo apt install bubblewrap    # Debian/Ubuntu
sudo dnf install bubblewrap    # Fedora
sudo pacman -S bubblewrap      # Arch
deno task smoke:containment    # prueba la frontera real; se omite sin bwrap, con el motivo
```

**Comprobar antes de montar.** `--show` publica el veredicto del probe en la línea `contención`:

```text
$ deno task rorqual --show repl --execution-mode workspace-write
...
contención: workspace-write (full, backend bwrap)
```

Sin backend, `--show` dice `no disponible` con el motivo, y el arranque falla cerrado con la acción:

```text
deno: execution mode "workspace-write" is not available: the bwrap probe failed (exit 1): bwrap:
setting up uid map: Permission denied. Install bubblewrap and check that the kernel allows user
namespaces, or point RORQUAL_BWRAP at the binary. Start with --execution-mode full to run without
containment.
```

**Una denegación no es un fallo del comando.** Cuando el sandbox bloquea una escritura, la tool
devuelve `permission_denied` con la marca `[sandbox: bwrap]` y el texto del sistema
(`Read-only file system`). No hay reintento más ancho autorizado por aprobación (D237): para seguir,
escribe dentro del workspace o abre una sesión `full`; el modo no se cambia en caliente.

**Qué no cubre.** La red (el proceso conserva la del host, **P35**), las lecturas (**P36**), los
artefactos in-process (D216), macOS (**P40**) y Windows (**P37**). `.git` queda escribible con el
workspace (Q2) y `/tmp` es privado por proceso (Q3): un socket del host en `/tmp` no se ve desde la
sesión. Un backend de contenedor (Docker/Podman), que cerraría red y lecturas de paso, está en
**P39**.

Un host que quiera montarlo aporta el probe: `probeSandbox({ runner, platform, cwd })` de
`@rorqual/sandbox` devuelve el veredicto y el backend, y el host los pasa como `containment` y
`containmentVerdict` en sus `RootOptions` (la fuente puede ser asíncrona).

### Despliegue de extensiones (M16, cerrada)

La extensión es **despliegue de perfil**, no autoextensión de sesión (D156). La sesión monta el
índice del perfil que eligió el lanzamiento y el agente no instala desde la sesión: instalar y
retirar son operaciones del perfil con su propia aprobación. Las tools del despliegue
(`install_extension`, `remove_extension`, `list_extensions`, `build_extension`) las monta la
composición `creator`; la ordinaria monta solo la lectura. La Fase 14 está cerrada (D173).

```ts
import { agentComponent, extensionHostComponent, sessionStoreComponent } from "@rorqual/harness"
import { denoExtensionStore, denoSessionFileSystem } from "@rorqual/platform-deno"

// `home` es la raíz del harness: el store deriva profiles/ y extensions/objects/. Sin perfil, la
// sesión monta el árbol base y el store no se usa.
const extensions = denoExtensionStore({ home: "~/.rorqual" })

sessionStoreComponent({
  fileSystem: denoSessionFileSystem,
  profile: "dev",
  composition: [
    extensionHostComponent({ store: extensions }),
    agentComponent(),
  ],
})
```

Instalar en el perfil desde la terminal (camino humano/CI, sin abrir sesión):

```bash
rorqual --profile dev profile --install manifiesto.json
```

El artefacto es un **árbol** cuya raíz es la identidad (16 hex del manifiesto canónico de archivos),
nunca un query string. El store es global y content-addressed:

```text
<home>/extensions/objects/<raíz>/mod.js     # entrada
<home>/extensions/objects/<raíz>/assets/…   # archivos para ctx.artifact(ruta)
```

Dos perfiles que declaran el mismo artefacto comparten el objeto. `ctx.artifact(ruta)` lee un
archivo del árbol sin nombrar rutas del home; una clave ausente falla cerrado.

El índice del perfil (`index.jsonl`) es append-only y cada `install` declara su ámbito —siempre
`profile`; `session` está reservado y se rechaza—, su `hash` (la raíz), `format`, `link` y su
`intent` (qué inyecta y qué provee). Un `inject` que el árbol no publica deja el artefacto en
`failed` con el servicio nombrado (D118): no hay espera silenciosa. Sin generación ni snapshot
(D158), la cabecera v6 graba `profile` como metadata informativa y `POST /sessions/:id/reload`
vuelve a montar el plan del proceso sin tocar el transcript; el índice solo se lee al resolver el
plan de un arranque nuevo. Los formatos v4 y v5 se rechazan sin migración (D162).

Un **modo** es un artefacto con `mount: "mode"` cuyo `mod.js` exporta una `Composition` (nombre,
flags, componentes, `mount`, `start`, `stop`, `ports` y `provides`). Se instala igual que cualquier
artefacto; el perfil lo declara y el índice lo guarda con `mount: "mode"`. En el **siguiente
arranque** `--list-modes --profile <perfil>` lo muestra y `rorqual <modo>` lo ejecuta: corre
in-process con el privilegio del proceso y sin sandbox (D216), así que el arranque lo anuncia. Un
modo que pisa un built-in es error del plan; uno cuyo cierre no está aprobado no se activa.

El montaje con perfil usa el **plan del perfil** (A2.2): el lanzador cruza los `plugins` declarados
con el índice instalado, ordena por ámbito y verifica el cierre aprobado en
`<perfil>/extensions/closure.json`. Un artefacto declarado y no instalado es error del plan; uno
instalado y no declarado no se monta; `disabled` queda inactivo. Si el cierre falta o no coincide
con el plan, no se monta ningún artefacto y se reporta: la sesión arranca sin ellos. `--show`
imprime el plan, su huella y si está aprobado; `--show --json` lo da como dato.

El validador exige un árbol de texto: `mod.js` de como máximo 64 KiB (256 KiB si es bundle) y assets
de hasta 256 KiB, con topes por árbol; sin imports ni globals de host (`Deno`, `process`, `Bun`,
`require`, especificadores de runtime, `eval`, `new Function`, `fetch`, `globalThis`, `import()`
dinámico), y listas `inject`/`provide` disjuntas de hasta 16 keys. Un artefacto que registra una
tool debe inyectar `tools` y ceder la retirada como etapa del efecto:

```js
export const component = {
  inject: ["tools"],
  provide: [],
  apply: async function* (ctx) {
    yield ctx.tools.register({
      name: "line_count",
      description: "Count the lines of a text.",
      inputSchema: {
        type: "object",
        properties: { text: { type: "string" } },
        required: ["text"],
        additionalProperties: false,
      },
      execute(input) {
        return String(input.text.split("\n").length)
      },
    })
  },
}
```

El servicio `extensions` es de **solo lectura** para la sesión: `list()` devuelve el estado, las
tools publicadas y las dependencias sin resolver de lo que el perfil declaró.

#### Superficie del perfil: `mount: "profile"` (M20, D182)

Un artefacto puede aportar **superficie** en vez de tools. Con `mount: "profile"` corre una sola vez
por proceso, en el árbol del proceso y hermano de las sesiones (S3-lite), y registra rutas en el
carrier de `serve`/`web`. El manifiesto lo declara y el índice lo guarda; omitido es `session`, que
es el comportamiento anterior.

```js
export const component = {
  inject: ["http"],
  provide: [],
  apply: async function* (ctx) {
    yield ctx.http.register({
      method: "GET",
      path: "/surface/hello",
      access: "principal", // obligatorio: sin `access` la ruta no se registra
      handler: () => new Response(JSON.stringify({ ok: true })),
    })
  },
}
```

Se instala como cualquier artefacto, con `mount: "profile"` en el manifiesto:

```json
{
  "id": "surface",
  "purpose": "Surface route",
  "format": "source",
  "scope": "profile",
  "mount": "profile",
  "entry": "…",
  "provides": [],
  "consumes": ["http"]
}
```

El efecto llega en el **siguiente arranque** de `serve`/`web` con `--profile`; no hay HMR, y las
sesiones no lo montan. Una ruta registrada pasa por la misma admisión que las demás —fence,
identidad, acceso y cuota— y una ruta que nadie registró sigue siendo 404 con el sobre. El arranque
reporta cada artefacto de superficie montado y cada fallo por la salida del modo. El smoke
`deno task smoke:surface` lo recorre de punta a punta contra un socket real.

El smoke `deno task smoke:deployment` recorre instalar en el perfil → montar en la sesión → usar la
tool → reabrir → retirar del perfil → recargar. Las pruebas unitarias están en
[`rorqual/tests/extensions.test.ts`](../rorqual/tests/extensions.test.ts) y el contrato de
plataforma cubre los stores de Deno, Node y Bun.

**Límites.** El código corre in-process: la aprobación es la barrera, no un sandbox. No hay Workers,
aislamiento de ejecución, límite de tiempo ni componentes remotos. Un tope de 16 artefactos montados
por sesión acota la caché; el perfil puede bajarlo con `extensions.maxExtensions`. La extensión es
un único archivo y no hay resolución de dependencias en runtime. Ver
[`fase-14-plan.md`](../dev-docs/archive/fase-14-plan.md).

---

## 6. Problemas comunes

| Síntoma                                                       | Causa y solución                                                                                                                                                             |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Requires read access to "examples/components/…"`             | `loader.ts` necesita `--allow-read=.`.                                                                                                                                       |
| Las variables de `.env` no llegan al proceso                  | Deno no carga `.env` solo: usa `--env-file=.env` **y** `--allow-env`. Node tampoco: `--env-file=.env` o expórtalas. Bun lo carga solo.                                       |
| El servidor no arranca por el modelo                          | Configura y conecta una ruta y elige un default, o pasa `--provider` y `--model` descubiertos.                                                                               |
| El navegador no conecta con la API                            | En `web-basic` o `web-a2ui`, abre el enlace de lanzamiento del bin. En `serve`, un cliente de otro origen necesita `--origins`.                                              |
| `429` en vez de `401` al probar tokens                        | El límite por credencial se aplica **antes** de autenticar: los intentos inválidos se cobran a una cubeta compartida.                                                        |
| Un `run_command` que debería funcionar da `permission_denied` | El binario no está en `commands`; además Deno exige `--allow-run`, y `--allow-read` para canonicalizar los `cwdRoots`.                                                       |
| El stream termina con `stream_overflow`                       | Presupuesto de bytes en vuelo (1 MiB por defecto): el cliente no drena. Un frame que por sí solo excede el presupuesto se descarta y el hueco se ve en el `id` de secuencia. |

**Advertencias de seguridad que conviene tener presentes:**

- La allowlist de `shell` acota **el binario, no lo que el binario hace**. Permitir un intérprete
  (`sh`, `python`, `deno`) equivale a permitirlo todo, y el proceso corre con los permisos del
  harness.
- El modelo de composición **no es un sandbox**. Los hooks son in-process y de confianza; la
  garantía es que la capacidad declara la clase de operación y el store la persiste, no que un
  componente no pueda mentir.

---

## 7. Dónde seguir

| Documento                                                                                 | Contenido                                                                              |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`docs/README.md`](README.md)                                                             | Índice de la documentación y estado de cada documento.                                 |
| [`dev-docs/archive/onboarding.md`](archive/onboarding.md)                                 | Onboarding y configuración de proveedores (histórico; hoy §3 y Ajustes > Proveedores). |
| [`dev-docs/smoke-tests.md`](../dev-docs/smoke-tests.md)                                   | Smoke tests opt-in y su diferencia con la suite.                                       |
| [`dev-docs/archive/tesis-stroma-rorqual.md`](../dev-docs/archive/tesis-stroma-rorqual.md) | Diseño y tesis de las dos capas (histórico).                                           |
| [`dev-docs/modelo-extensiones.md`](modelo-extensiones.md)                                 | Modelo de despliegue de extensiones por perfil.                                        |
| [`dev-docs/development-log.md`](../dev-docs/development-log.md)                           | Decisiones de diseño (D1–D310), fase por fase.                                         |
| [`dev-docs/guia-node.md`](guia-node.md)                                                   | Guía de Node: composición, ejemplos y tests.                                           |
| [`dev-docs/guia-bun.md`](guia-bun.md)                                                     | Guía de Bun: composición, ejemplos y tests.                                            |
| [`dev-docs/archive/lanzador.md`](archive/lanzador.md)                                     | Diseño del lanzador: selección, modos y costuras (histórico).                          |
| [`dev-docs/plugin-first.md`](../dev-docs/plugin-first.md)                                 | Qué queda en el núcleo y qué es un plugin en cada capacidad.                           |
| [`dev-docs/confianza.md`](confianza.md)                                                   | Postura de confianza y receta de contenedor.                                           |
| [`dev-docs/stroma-portabilidad.md`](../dev-docs/stroma-portabilidad.md)                   | Plan y estado de la portabilidad entre runtimes.                                       |
| [`dev-docs/distribucion.md`](../dev-docs/distribucion.md)                                 | Publicación dual JSR + npm.                                                            |
| [`dev-docs/archive/mejoras-pendientes.md`](../dev-docs/archive/mejoras-pendientes.md)     | Backlog histórico (archivado por D239).                                                |
| [`dev-docs/ptc.md`](../dev-docs/ptc.md)                                                   | Nota de diseño del modo código/PTC (Q22–Q26).                                          |
| [`dev-docs/sdk.md`](../dev-docs/sdk.md)                                                   | Nota del SDK de integración (P10.6).                                                   |
| [`dev-docs/archive/m17b-plan.md`](../dev-docs/archive/m17b-plan.md)                       | Plan histórico de M17b (D263): cola y comandos.                                        |
| [`dev-docs/mejoras/modo-tui.md`](../dev-docs/mejoras/modo-tui.md)                         | Propuesta de modo TUI (no comprometida).                                               |
| [`examples/README.md`](../examples/README.md)                                             | Recetas de cada ejemplo, recorrido HTTP y permisos por ejemplo.                        |
| [`platforms/README.md`](../platforms/README.md)                                           | Paquetes de plataforma, sus ejemplos y sus tests.                                      |
| [`rorqual/mod.ts`](../rorqual/mod.ts)                                                     | Superficie pública del harness.                                                        |
| [`stroma/packages/core/mod.ts`](../stroma/packages/core/mod.ts)                           | Superficie pública del runtime.                                                        |
