# Examples

Índice y recetas de los ejemplos ejecutables. Ninguno forma parte de `deno test`: los que hablan con
la red o con el disco son **opt-in** y se ejecutan a mano, igual que la prueba contra un proveedor
real del harness de referencia.

## Requisitos

- Deno 2.9 o superior (la versión con la que se desarrolla el proyecto).
- Para los ejemplos que hablan con un LLM: `OPENAI_API_KEY` y `OPENAI_MODEL`; opcionalmente
  `OPENAI_BASE_URL` para apuntar a un gateway compatible o a un servidor local.

## Variables de entorno

| Variable             | Para qué sirve                                                 |
| -------------------- | -------------------------------------------------------------- |
| `OPENAI_API_KEY`     | Credencial del proveedor OpenAI-compatible.                    |
| `OPENAI_MODEL`       | Modelo a invocar (por ejemplo `gpt-4o-mini`).                  |
| `OPENAI_BASE_URL`    | Endpoint alternativo; por defecto `https://api.openai.com/v1`. |
| `RORQUAL_HTTP_TOKEN` | Token `Bearer` que autentica a los clientes del servidor HTTP. |
| `RORQUAL_HTTP_PORT`  | Puerto del servidor; por defecto `8787` (`0` pide uno libre).  |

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

`httpComponent` **falla cerrado**: sin `authToken` (y sin `allowAnonymous`) el servidor no arranca.
`allowAnonymous` existe solo para desarrollo y pruebas; la única ruta sin autenticación es
`GET /health`.

## Ejemplos

### `hello.ts` — el runtime de Stroma

```bash
deno run examples/hello.ts
```

Composición de componentes, dependencias declarativas, acceso mediado, eventos de lifecycle y
descarga reactiva. No usa el loader ni el harness: es la superficie pública de Stroma.

### `loader.ts` — loader declarativo

```bash
deno run examples/loader.ts
```

Carga los componentes locales de [`components/`](components/) desde una configuración declarativa,
la reconcilia (alta, `disabled`), observa la composición y retira el loader.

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

### `cli.ts` — CLI interactiva

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... deno run \
  --allow-env=OPENAI_API_KEY,OPENAI_MODEL,OPENAI_BASE_URL \
  --allow-net --allow-read=.rorqual/sessions --allow-write=.rorqual/sessions examples/cli.ts
```

Comandos: `/new`, `/sessions`, `/use <id>`, `/history`, `/cancel`, `/tools`, `/delete <id>`,
`/quit`. Las sesiones se persisten como JSONL en `.rorqual/sessions`. Las ejecuciones no bloquean el
lector, así que `/cancel` sigue disponible mientras el modelo responde.

### `session-store.ts` — smoke del store

```bash
deno task smoke:store
```

Ejercita el adapter de Deno contra el sistema de archivos real: persistencia, recuperación perezosa,
cuarentena de un `.jsonl` ilegible, limpieza de tumbas y borrado con y sin ejecución activa.

### `http.ts` — servidor HTTP/SSE

```bash
OPENAI_API_KEY=... OPENAI_MODEL=... RORQUAL_HTTP_TOKEN=... deno run \
  --allow-env=OPENAI_API_KEY,OPENAI_MODEL,OPENAI_BASE_URL,RORQUAL_HTTP_TOKEN,RORQUAL_HTTP_PORT \
  --allow-net --allow-read=.rorqual/sessions --allow-write=.rorqual/sessions examples/http.ts
```

Expone el harness en `http://127.0.0.1:8787`. La API key del proveedor **no sale del proceso**: el
plugin HTTP solo inyecta sesiones y ejecuciones. Al recibir `Ctrl-C` descarga la fiber y cierra el
servidor.

### `http-smoke.ts` — smoke del transporte

```bash
deno task smoke:http
```

Levanta el servidor en `127.0.0.1` con un puerto libre, un LLM falso y un filesystem en memoria, y
comprueba el flujo completo contra un socket real: `/health`, autenticación, alta de sesión, run,
stream SSE y borrado. No necesita credenciales ni red externa.

## Recorrido HTTP con curl

Con el servidor de `examples/http.ts` en marcha:

```bash
TOKEN="$RORQUAL_HTTP_TOKEN"
BASE="http://127.0.0.1:8787"
AUTH="Authorization: Bearer $TOKEN"
```

```bash
curl -s "$BASE/health"                                     # 200, sin credencial
curl -s -H "$AUTH" "$BASE/sessions"                        # 200, lista con estado
curl -s -X POST -H "$AUTH" "$BASE/sessions"                # 201, {id, createdAt}
SESSION="<id devuelto>"

curl -s -X POST -H "$AUTH" -H 'content-type: application/json' \
  -d '{"message":"¿Cuánto es 20 * (2 + 1)?"}' \
  "$BASE/sessions/$SESSION/messages"                       # 202, {runId}

curl -N -H "$AUTH" "$BASE/sessions/$SESSION/events"        # SSE en vivo; Ctrl-C para salir
curl -s -H "$AUTH" "$BASE/sessions/$SESSION"               # 200, metadata y transcript
curl -s -X POST -H "$AUTH" "$BASE/sessions/$SESSION/cancel" # 200, {cancelled}
curl -s -X DELETE -H "$AUTH" "$BASE/sessions/$SESSION"     # 204
```

| Método   | Ruta                                  | Éxito                                   |
| -------- | ------------------------------------- | --------------------------------------- |
| `GET`    | `/health`                             | `200 {status}`                          |
| `POST`   | `/sessions`                           | `201 {id, createdAt}`                   |
| `GET`    | `/sessions`                           | `200 {sessions, quarantined}`           |
| `GET`    | `/sessions/:id`                       | `200 {id, createdAt, status, messages}` |
| `DELETE` | `/sessions/:id`                       | `204`                                   |
| `POST`   | `/sessions/:id/messages`              | `202 {runId}`                           |
| `POST`   | `/sessions/:id/cancel`                | `200 {cancelled}`                       |
| `GET`    | `/sessions/:id/events`                | `200 text/event-stream`                 |
| `POST`   | `/sessions/:id/approvals/:approvalId` | `501` hasta la Fase 6                   |

Los errores usan un mismo sobre:

```json
{ "error": { "code": "conflict", "message": "Session is running: <id>" } }
```

Códigos de dominio: `not_found` (404), `conflict` (409), `invalid_input` (400), `payload_too_large`
(413), `not_implemented` (501). De transporte: `unauthorized` (401), `rate_limited` (429) e
`internal` (500).

El stream SSE manda un frame `ready` con la última secuencia, y después `id`, `event` y `data` por
evento. Sin `?since=` empieza en vivo; para reanudar tras una desconexión, manda `Last-Event-ID` (lo
hace `EventSource` solo) o `?since=<última secuencia>`. El transporte no repite el historial: eso se
lee de `GET /sessions/:id`.

## Permisos por ejemplo

| Ejemplo            | Red         | Entorno | Disco                          |
| ------------------ | ----------- | ------- | ------------------------------ |
| `hello.ts`         | —           | —       | —                              |
| `loader.ts`        | —           | —       | —                              |
| `agent.ts`         | —           | —       | —                              |
| `openai-agent.ts`  | sí          | sí      | —                              |
| `cli.ts`           | sí          | sí      | `.rorqual/sessions`            |
| `session-store.ts` | —           | —       | `.rorqual` (vía `smoke:store`) |
| `http.ts`          | sí          | sí      | `.rorqual/sessions`            |
| `http-smoke.ts`    | `127.0.0.1` | —       | —                              |
