# Plan de la Fase 6 — Capacidades externas

Propuesta de ejecución para la Fase 6 del plan ([`stroma-rorqual.md`](../stroma-rorqual.md), sección
“Fase 6: Capacidades externas”). **No hay nada implementado todavía**: el punto de partida es el
cierre de la Fase 5.3 en `d11beb1`, con `deno test` en 183/183 y el árbol limpio. Este documento
ordena el trabajo, fija los contratos previstos y deja explícitas las decisiones que aún deben
confirmarse.

**Estado de ejecución (2026-10-16).** La 6.0 y la 6.1 están implementadas y revisadas (**D86–D89**
confirmadas); la revisión de la 6.1, con los hallazgos F1–F10 y sus correcciones, está en
`docs/fase-6.1-revision.md`. La **6.2** (`approval`) está implementada —**D90–D92** confirmadas, con
las precisiones de D86/D87 que el seam necesitó— y **revisada y corregida**: la revisión de la
entrega está en `docs/fase-6.2-revision.md`, con seis hallazgos (`F1`–`F6`, ninguno un escape de la
garantía de cierre) y las decisiones `R1`–`R7` aplicadas. Una auditoría adversarial previa a esa
revisión encontró y corrigió cuatro hallazgos (`A1`–`A4`: el orden de la cola viva del bus, la
promesa de `pending()` sin ruta que la cumpliera, el diagnóstico de un clasificador que lanza y la
aritmética del registro). El detalle vive en `docs/development-log.md`, que es el registro. La
**6.3** (`shell`) está implementada —**D93** confirmada, con la precisión de que la autorización
vive en el servicio y no en el clasificador de la tool— y **revisada y corregida**: la revisión está
en `docs/fase-6.3-revision.md` (A1–A4 de la auditoría previa y F1–F4 de la revisión, con R1–R5). La
**6.4** (`web`) está implementada y **revisada y corregida**: **D94** confirmada, con sus contratos
y su política concretados en la sección 4; la revisión está en `docs/fase-6.4-revision.md` (A1–A5 de
la auditoría previa y F1–F2 de la revisión, con R1–R6). La **6.5** está implementada y **revisada y
corregida**: **D95–D96** confirmadas, con sus contratos concretados en la sección 4; la revisión
está en `docs/fase-6.5-revision.md` (A1 de la auditoría previa y F1–F4 de la revisión, con R1–R5).
Con ella **cierra la Fase 6**. Las secciones 5–9 de este documento se conservan como propuesta: lo
que cambió al implementar y al revisar vive en el log.

## Metadatos

| Campo            | Valor                                                                                                 |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| Fase             | 6 — Capacidades externas                                                                              |
| ---------------- | ----------------------------------------------------------------------------------------------------- |
| Estado           | **Cerrada.** 6.0–6.5 implementadas y revisadas                                                        |
| Punto de partida | `e515e7b` (cierre de la 6.4); `deno test` 368/368; `deno lint` / `check` / `fmt` verdes               |
| Entregas         | 6.0 infraestructura · 6.1 `fs` solo lectura · 6.2 `approval` · 6.3 `shell` · 6.4 `web` · 6.5 política |
| Decisiones       | D86–D94 confirmadas; D95–D96 confirmadas con la 6.5                                                   |
| Deuda entrante   | P8.8 entra en 6.0; P8.5, P8.9 y P8.10–P8.12 siguen fuera                                              |
| Deuda prevista   | P9.1–P9.6, ampliada con P9.7–P9.12                                                                    |
| Validación       | `deno test` + `lint` + `check` + `fmt --check`; smokes con puertos falsos (sin red ni procesos)       |

## 1. Punto de partida

La Fase 5.3 cerró con un harness que ya expone API HTTP/SSE y un cliente web mínimo. Lo que la Fase
6 puede reutilizar:

- **Composición por sesión.** `SessionStoreOptions.composition`
  ([`sessions.ts:26-32`](../rorqual/src/sessions.ts#L26-L32)) es el punto de extensión previsto para
  `fs`, `approval` y compañía; cada sesión monta su propio `Context.create()`
  ([`sessions.ts:439`](../rorqual/src/sessions.ts#L439)).
- **Providers como componentes normales.** `llmProvider`, `toolsProvider` y `sessionProvider`
  ([`providers.ts`](../rorqual/src/providers.ts)) son el molde de los nuevos providers.
- **La ruta de approval ya reservada.** `POST /sessions/:id/approvals/:approvalId` responde `501` y
  `web/lib/api.js` ya expone `respondApproval`
  ([`http.ts:212-229`](../rorqual/src/http.ts#L212-L229),
  [`api.js:113-121`](../web/lib/api.js#L113-L121)).
- **Puertos inyectables ya usados** para probar sin permisos: `fetch`, `serve`, `fileSystem`, `now`,
  `createId`. Los smokes corren en Deno con sockets reales pero sin credenciales ni red externa.
- **Errores estables.** `HarnessError` / `HarnessErrorCode`
  ([`errors.ts`](../rorqual/src/errors.ts)) evitan acoplar los transportes a la redacción.
- **El bus de eventos.** `HarnessEvents` ([`events.ts`](../rorqual/src/events.ts)) con `publish`,
  `subscribe`, `stream`, backlog y secuencia por sesión.

Huecos que la fase debe cubrir:

- `ToolSet` no tiene `register`: las tools son una lista fija
  ([`providers.ts:75-97`](../rorqual/src/providers.ts#L75-L97)), mientras el paper exige que el
  registro sea un efecto del componente
  ([`stroma-rorqual.md:693-720`](../stroma-rorqual.md#L693-L720)).
- Faltan los modos de evento `parallel` / `serial` / `waterfall` (**P8.8**).
- No existen los contratos ni providers `fs`, `web`, `shell` y `approval`.
- No hay intercepción ni metadata de configuración por servicio: `ctx.intercept` no existe
  ([`configuration.ts:12`](../stroma/packages/core/src/loader/configuration.ts#L12)).
- No hay clasificación explícita de reversibilidad por operación.

## 2. Objetivo y límites

**Objetivo.** Incorporar capacidades externas acotadas, cada una detrás de una política explícita y
observable, sin cambiar el agent loop: el loop sigue consumiendo solo `llm`, `tools` y `session`
([`agent.ts:15-16`](../rorqual/src/agent.ts#L15-L16)). La autorización y la política se insertan en
la ejecución de tools, no dentro del loop.

**No objetivos** (se mantienen los del paper,
[`stroma-rorqual.md:101-117`](../stroma-rorqual.md#L101-L117)):

- Rollback universal de efectos irreversibles ni aislamiento real (workers, sandbox, subprocesses).
- Escritura de archivos ni ejecución de shell sin approval.
- `isolate` de Stroma ni namespaces lógicos por sesión (**P8.4**).
- Red fuera de la allowlist; las redes privadas quedan denegadas por defecto.
- Un registry global de componentes.

## 3. Arquitectura de la fase

**Keys nuevas.** `fs`, `web`, `shell` y `approval` se añaden al mapa `Services` por declaration
merging ([`contracts.ts:290-305`](../rorqual/src/contracts.ts#L290-L305)); Stroma no conoce ninguna.

**Ubicación.** Se propone un directorio nuevo `rorqual/src/capabilities/` con un módulo por
capacidad (contratos compartidos en `contracts.ts`). Los providers son componentes normales y
exportan por `rorqual/mod.ts`.

**Montaje por sesión.** Cada capacidad se monta en la composición de la sesión:

```ts
sessionStoreComponent({
  composition: [fsProvider({ roots: [workspace] }), fsTools(), agentComponent()],
})
```

Así los roots, la allowlist y la política son **por sesión**, que es lo que el modelo de composición
permite hoy sin `isolate` (desviación de P8.4).

**Puertos inyectables** (para probar sin permisos de Deno):

| Capacidad  | Puerto real                                  | Puerto falso en tests       |
| ---------- | -------------------------------------------- | --------------------------- |
| `fs`       | `Deno.readTextFile` / `realPath` / `readDir` | filesystem en memoria       |
| `shell`    | `Deno.Command`                               | runner que registra el argv |
| `web`      | `fetch`                                      | fetch que sirve respuestas  |
| `approval` | reloj, `createId`, resolvedores              | reloj y ids controlados     |

**Pipeline de tools** (el seam que approval e intercepción necesitan):

```text
ctx.tools.execute(name, input, signal)
  → pre-execute   (waterfall: hooks, política, approval)
  → execute       (cuerpo de la tool)
  → post-execute  (waterfall: aceptar, reemplazar o bloquear el resultado)
```

El agent loop no cambia: sigue llamando `ctx.tools.execute`, y un error de autorización se convierte
en mensaje `tool` como cualquier otro fallo ([`agent.ts:53-75`](../rorqual/src/agent.ts#L53-L75)).

**Reversibilidad.** Cada operación mediada declara su clase, siguiendo
[`stroma-rorqual.md:566-603`](../stroma-rorqual.md#L566-L603): las lecturas y el registro de tools
son _reversibles_; las escrituras de archivos son _compensables_; el shell y las peticiones de red
que mutan son _irreversibles_. La clase acompaña a la operación en el log y en los eventos.

## 4. Entregas

### 6.0 · Infraestructura: modos de evento y registro de tools (**P8.8**)

**Objetivo.** Dar al bus los modos que approval e intercepción necesitan y convertir `tools` en un
registro por efecto.

- `HarnessEvents` gana una superficie de despacho sobre los observadores in-process: `serial` (en
  orden de registro, esperando a cada uno), `parallel` (espera a todos) y `waterfall` (cada
  observador recibe un valor y devuelve el siguiente, con veto). `publish`/`stream` no cambian: el
  transporte SSE sigue acoplado a `HarnessEvent`.
- Si approval e intercepción necesitan eventos propios (`approval.requested`, `approval.resolved`,
  `tools.pre_execute`, `tools.post_execute`), se amplía `HarnessEvent` y se marca cuáles son
  internos para no ensuciar el stream salvo cuando el cliente deba verlos.
- `ToolSet` gana `register(definition): () => void`; el inverso se atribuye a la fiber que registró
  (el paper lo pide explícitamente). `toolsProvider` pasa de lista fija a registro mutable y `list`
  / `execute` resuelven contra el registro vivo.

**Archivos.** `rorqual/src/events.ts`, `rorqual/src/contracts.ts`, `rorqual/src/providers.ts`, tests
nuevos `rorqual/tests/events-dispatch.test.ts` y `rorqual/tests/tools-registry.test.ts`.

**Pruebas.** Orden de `serial`; espera de `parallel`; veto y transformación de `waterfall`;
`register` y su retirada en el teardown; `list` refleja altas y bajas; el stream de transporte no se
altera.

**Cierre.** `deno test` verde sin cambios en el contrato de transporte.

### 6.1 · `fs` de solo lectura

**Objetivo.** Primera capacidad útil y acotada, sin approval (solo lee).

Contrato previsto:

```ts
interface FsStat {
  readonly path: string
  readonly size: number
  readonly kind: "file" | "directory"
}

interface FsService {
  readonly roots: readonly string[]
  readTextFile(path: string): Promise<string>
  listDirectory(path: string): Promise<readonly string[]>
  stat(path: string): Promise<FsStat>
}
```

- `fsProvider(options)`: `roots` obligatorio y no vacío; `maxBytes` por defecto 1 MiB; en esta
  entrega **solo lectura**. Puerto `FileSystemPort` inyectable.
- Resolución canónica: unir root + path, `Deno.realPath` (resuelve symlinks), comprobar que el
  resultado cae dentro de un root. Se rechazan `..`, rutas absolutas fuera y escapes por symlink.
- Límite de tamaño vía `stat` antes de leer; error si supera `maxBytes` o si no es un archivo.
- Códigos de error nuevos (o reutilizados): `outside_roots`, `too_large`, `not_found`,
  `permission_denied`.
- Tools `read_file` y `list_dir` registradas con `ctx.tools.register` (de 6.0), con `inputSchema`.

**Pruebas.** Escape con `..`; symlink que apunta fuera; archivo grande; inexistente; múltiples
roots; `list_dir` no lista fuera de roots. Todo con el puerto en memoria.

**Cierre.** Una sesión compuesta con `fsProvider` + `fsTools()` puede leer y listar; ningún permiso
de escritura hace falta.

### 6.2 · `approval`

**Objetivo.** Autorización humana o automática como componente normal, y su punto de inserción en la
ejecución de tools.

Contrato previsto:

```ts
type ApprovalOutcome = "allowed" | "denied" | "cancelled"

interface ApprovalRequest {
  readonly id: string
  readonly sessionId: string
  readonly kind: string // "shell", "fs.write", "web.mutate", …
  readonly summary: string
  readonly details?: unknown
}

interface ApprovalDecision {
  readonly outcome: ApprovalOutcome
  readonly reason?: string
  readonly scope?: "once"
}

interface ApprovalService {
  request(request: Omit<ApprovalRequest, "id">, signal?: AbortSignal): Promise<ApprovalDecision>
  resolve(id: string, decision: ApprovalDecision): boolean
  pending(): readonly ApprovalRequest[]
}
```

- `approvalComponent(options)`: política automática por `kind`, `timeoutMs`,
  `defaultOutcome: "denied"` (**fail closed**), reloj y `createId` inyectables. Una aprobación es de
  un solo uso; resolver un id desconocido o dos veces devuelve `false`.
- Sin resolvedor disponible o al vencer el plazo: `denied`. Cancelación del run: `cancelled`.
- Publica `approval.requested` / `approval.resolved` para que el cliente los observe por SSE.
- **Seam de tools:** `tools` despacha un waterfall `tools.pre_execute` con
  `{ sessionId, name, input }`. La política/approval puede devolver allow, ask (→
  `ctx.approval.request`) o deny. Si no hay `approval` disponible o la decisión no es `allowed`, la
  tool no se ejecuta y el loop registra el motivo como resultado de tool.
- **Transportes:**
  - HTTP: la ruta reservada deja de responder `501` y llama a `approval.resolve` de la sesión,
    validando que la sesión y el id existen.
  - CLI: responder interactivo que muestra la solicitud y lee allow/deny.
  - Web: `respondApproval` ya existe en `web/lib/api.js`; `web/app.js` muestra la solicitud y sus
    botones, y la retira al resolverse.

**Pruebas.** Allow, deny, cancel, timeout → deny; id desconocido; doble resolución; tool denegada
deja un mensaje `tool` con el motivo y el run no se rompe; la ruta HTTP recorre el ciclo completo.

**Cierre.** Ninguna operación sensible se ejecuta sin decisión `allowed`; el cliente puede
resolverla.

### 6.3 · `shell`

**Objetivo.** Procesos externos con allowlist, límites y approval.

```ts
interface ShellResult {
  readonly code: number
  readonly stdout: string
  readonly stderr: string
  readonly truncated: boolean
}

interface ShellService {
  run(
    request: {
      readonly command: string
      readonly args: readonly string[]
      readonly cwd?: string
      readonly timeoutMs?: number
      readonly maxOutputBytes?: number
    },
    signal?: AbortSignal,
  ): Promise<ShellResult>
}
```

- `shellProvider(options)`: `commands` allowlist obligatoria; `cwdRoots`; `timeoutMs`;
  `maxOutputBytes`; `envAllowlist`; `runner` inyectable (`Deno.Command` real o falso).
- Argumentos estructurados, nunca una cadena de shell. `cwd` validado contra `cwdRoots`.
- Al vencer el plazo o abortar, se mata el proceso. La salida se trunca al límite.
- **Siempre** pasa por `ctx.approval.request({ kind: "shell" })` antes de ejecutar; sin approval
  disponible o con deny no se lanza el proceso.
- Tool `run_command`.
- Clase de efecto: irreversible (el comando puede mutar el sistema).

**Pruebas.** Comando fuera de allowlist; approval denegado no lanza; timeout mata; truncado;
cancelación; `cwd` fuera de roots. Con runner falso no se necesita `--allow-run`.

**Cierre.** Ningún subprocess se lanza sin allowlist **y** approval.

### 6.4 · `web`

**Objetivo.** Red acotada por allowlist y política, sin acceso a la red interna.

```ts
interface WebLimits {
  readonly timeoutMs: number
  readonly maxBytes: number
  readonly maxRedirects: number
}

interface WebFetchRequest {
  readonly url: string
  readonly method?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
  readonly timeoutMs?: number
  readonly maxBytes?: number
}

interface WebResponse {
  readonly status: number
  readonly statusText: string
  /** URL final, tras los saltos seguidos. */
  readonly url: string
  readonly headers: readonly (readonly [string, string])[]
  readonly text: string
  /** Bytes del cuerpo entregado; es la autoridad del recorte, `text` es su proyección con pérdida. */
  readonly bytes: number
  readonly truncated: boolean
  readonly redirects: number
}

interface WebService {
  readonly hosts: readonly string[]
  readonly methods: readonly string[]
  readonly limits: WebLimits
  fetch(request: WebFetchRequest, signal?: AbortSignal): Promise<WebResponse>
}
```

El contrato se aparta del borrador en dos puntos, ambos por la misma razón que la 6.1 apartó `fs`
del suyo: `text`/`bytes` en lugar de `body` —un cuerpo binario no se puede prometer como texto
válido, y el recorte se decide sobre bytes— y `statusText`, `url` y `redirects` añadidos, que es lo
que hace falta para auditar por dónde pasó la petición.

- `webProvider(options)`: `hosts` allowlist obligatoria; `methods` permitidos (`GET`, `HEAD`,
  `POST`, `PUT`, `PATCH`, `DELETE`; por defecto `GET` y `HEAD`); `maxBytes` (1 MiB); `maxBodyBytes`
  (256 KiB, el cuerpo que entra por approval); `maxRedirects` (5); `timeoutMs` (30 000);
  `allowPrivateNetworks: false`; `fetch` y `resolver` inyectables.
- **Orden de la política**, todo fallo cerrado: entrada validada → URL parseada y normalizada
  (`new URL`, que ya resuelve las formas encubiertas de loopback: `2130706433`, `0x7f000001`,
  `127.1`) → esquema `http`/`https` y sin credenciales embebidas → host en la allowlist → red
  privada → **autorización** (solo si el método muta) → salto a salto con la misma puerta.
- Redirects seguidos manualmente (`redirect: "manual"`, que en Deno expone `Location` en la
  respuesta) para revalidar host y red privada en **cada** salto. Una autorización cubre la cadena
  entera: un salto no puede ampliar la autoridad, solo quedarse corta. Al cambiar de origen se
  eliminan las cabeceras sensibles (`authorization`, `cookie`, `proxy-authorization`).
- Se resuelve el host con un puerto `WebResolver` inyectable (`Deno.resolveDns` `A`+`AAAA` en el
  real) y se bloquean loopback, RFC1918, link-local, CGNAT, multicast, reservado, NAT64 y sus
  equivalentes IPv6, incluidas las IPv4 mapeadas. Un host que no resuelve también se deniega.
- Cuerpo truncado a `maxBytes` leyendo el stream, no con `res.text()`: el recorte se decide sobre
  bytes y `truncated` mira el stream real, no el hecho de haber llegado al tope.
- Plazo combinado con `AbortSignal.any` entre la señal del run y el plazo del provider, que se
  distingue de la cancelación (patrón de `spawn` en `shell`). Límites del provider acortables, nunca
  ampliables.
- Métodos que mutan (`POST`, `PUT`, `PATCH`, `DELETE`) pasan por `approval.authorize` con
  `kind: "web.mutate"`; `GET`/`HEAD` no. La autorización vive en el servicio y no en el clasificador
  de la tool (lección F1 de la 6.3): cubre también al llamador directo, y sin `approval` montado o
  sin sesión la mutación se deniega.
- Tool `http_fetch`.

**Pruebas.** Host fuera de allowlist (incluidos esquema, puerto, mayúsculas y credenciales
embebidas); redirect a host no permitido, a red privada y por encima de `maxRedirects`;
clasificación de red privada por tabla (IPv4, IPv6, mapeadas y formas encubiertas); exceso de bytes
y cuerpo que cabe justo; timeout; método no permitido; mutación sin approval —y la garantía de que
el puerto no se toca cuando la autorización deniega—; `GET` que no publica solicitud. Con `fetch` y
`resolver` falsos no se necesita `--allow-net`.

**Deuda que abre.** **P9.11 · Ventana TOCTOU del DNS.** La comprobación de red privada resuelve el
host y `fetch` vuelve a resolver por su cuenta, así que un DNS que cambie de respuesta entre ambas
—DNS rebinding— alcanzaría una dirección privada. En Deno 2.9.7 `Deno.createHttpClient({ dial })` no
invoca el callback (sonda reproducible), así que no hay fijación de conexión sin un proxy CONNECT
propio, que se decide fuera de esta entrega. Misma clase de ventana que **P9.7** abrió para `fs` y
el `cwd` de `shell`.

**Cierre.** Solo se alcanzan hosts de la allowlist y las redes privadas quedan bloqueadas.

### 6.5 · Intercepción, metadata y reversibilidad

**Objetivo.** Consolidar la política en vivo y hacer explícita la clase de cada efecto. Cierra la
Fase 6 y concreta los contratos de **D95–D96**.

**Política viva por sesión.** Cada capacidad acepta actualizaciones de política sin recargar la
fiber y las aplica **a la operación siguiente**. El estado mutable nace dentro de `apply`, no al
construir el provider: el store reutiliza el mismo `Component` para todas las sesiones de una
composición, así que un `limits` o una `policy` capturados en la construcción se compartirían entre
sesiones y la actualización de una filtraría a las demás. Las opciones se siguen validando al
construir —una composición mal configurada falla donde se declara (D88)— y el estado vivo se
inicializa con ellas.

```ts
interface FsPolicyUpdate {
  readonly maxBytes?: number
  readonly maxEntries?: number
}

interface ShellPolicyUpdate {
  readonly timeoutMs?: number
  readonly maxOutputBytes?: number
}

interface WebPolicyUpdate {
  readonly timeoutMs?: number
  readonly maxBytes?: number
  readonly maxBodyBytes?: number
  readonly maxRedirects?: number
}

interface ApprovalPolicyUpdate {
  readonly policy?: ApprovalPolicy
  readonly timeoutMs?: number
  readonly defaultOutcome?: Extract<ApprovalOutcome, "denied" | "cancelled">
}
```

- `FsService`, `ShellService`, `WebService` y `ApprovalService` ganan `update(patch)`, que valida el
  parche y sustituye el estado vivo de esa sesión. `limits`, `roots`, `hosts`, `commands`, `methods`
  y `cwdRoots` pasan a ser _getters_ de la instantánea vigente, así que un lector no ve el valor
  capturado en el montaje.
- Un parche con una clave desconocida o de **identidad o proveedor** (`fileSystem`, `runner`,
  `fetch`, `resolver`, `environment`, `createId`) lanza `TypeError`: un cambio de identidad exige
  recomponer y no se finge como actualización viva. Un validador compartido en
  `capabilities/policy.ts` aplica la misma regla en las cuatro capacidades.
- **Alcance de «política».** Vivos: auditoría, trazas, límites operacionales y la **autoridad** de
  `approval` —la política `allow`/`ask`/`deny` que gobierna `shell` y las mutaciones de `web`, que
  es la que la referencia del paper exige aplicar de inmediato
  ([`stroma-rorqual.md:897-903`](../stroma-rorqual.md#L897-L903))—. No vivos: las **allowlists**
  (`roots`, `cwdRoots`, `hosts`, `commands`, `methods`, `allowPrivateNetworks`), que son el ámbito
  de la composición; `createRootResolver` memoriza los roots canónicos y cambiarlas exige
  recomponer. Queda como deuda **P9.12**, hermana de **P9.1**.
- Una descripción de tool que incruste un límite se computa al leerla y no al registrar la tool: el
  modelo no debe ver el límite anterior a un `update`.

**Metadata por operación (D96).**

```ts
type Reversibility = "reversible" | "compensable" | "irreversible"

interface OperationMetadata {
  readonly service: string // "fs" | "shell" | "web" | …
  readonly operation: string // "readTextFile" | "run" | "fetch" | …
  readonly reversibility: Reversibility
}
```

- Cada capacidad despacha `capability.operation` con esa metadata **antes de tocar el puerto**, es
  decir auditoría antes del efecto. El hook es in-process y de modo **`serial`**: observa y cuenta,
  no veta. `events` pasa a ser dependencia obligatoria de las capacidades, así que el bus del ámbito
  de la sesión siempre está; un fallo del observador se cuenta en `observerErrors()` y no tumba la
  operación, como cualquier otro hook.
- El store registra en el `.jsonl` de la sesión un registro nuevo por operación:

  ```json
  {
    "type": "operation",
    "service": "fs",
    "operation": "readTextFile",
    "reversibility": "reversible"
  }
  ```

  `readSessionFile` acepta y salta ese tipo, así que el transcript (los mensajes) no cambia. Las
  escrituras del transcript y de la auditoría se serializan en una cola para no intercalar
  registros. Es un cambio de formato **no compatible hacia atrás**: un binario anterior a esta
  entrega pondría en cuarentena un `.jsonl` con registros `operation` (no destructivo, pero
  visible).
- **El stream de transporte no cambia**: la metadata no entra en `HarnessEvent` ni en SSE (D86). Un
  auditor se monta observando el hook, no suscribiéndose al stream.
- La clase de un observador no es autoridad: `capability.operation` es la vía de auditoría y trazas.
  Bloquear una operación mediada sigue siendo competencia de `approval` (como ya hacen `shell` y
  `web`) y del nuevo `tools.post_execute`; así nadie puede reetiquetar un efecto irreversible.

**Intercepción (D95).** Se completa el pipeline de tools que la 6.0 dejó a medias: `toolsProvider`
despacha un waterfall `tools.post_execute` con el resultado del cuerpo de la tool.

```ts
interface ToolExecutionResult {
  readonly request: ToolExecutionRequest
  readonly result: unknown
}
```

- Devolver `undefined` conserva el resultado; devolver un sobre lo reemplaza; devolver `veto(...)`
  lo corta y el registro lo traduce a un error con `permission_denied`, que el agent loop registra
  como un mensaje `tool` más: el run no se rompe. Un observador que lanza veta con `crashed: true`,
  igual que el waterfall de autorización. Un observador que devuelve una forma que no es el sobre
  conserva el resultado original, que es el desenlace seguro.
- **Desviación registrada:** no se implementa `ctx.intercept` de Stroma; la intercepción vive en
  Rorqual como política de capacidad (los seams de tools y la política de `approval`). El camino de
  vuelta queda como deuda **P9.1**.

**Reversibilidad.** La clase acompaña a la operación en el log y en el hook, según el paper
([`stroma-rorqual.md:566-603`](../stroma-rorqual.md#L566-L603)):

| Operación                                         | Clase        |
| ------------------------------------------------- | ------------ |
| `fs.readTextFile`, `fs.listDirectory`, `fs.stat`  | reversible   |
| `web.fetch` con `GET` o `HEAD`                    | reversible   |
| Registro y retirada de una tool                   | reversible   |
| Escritura de archivos (**P9.2**)                  | compensable  |
| `shell.run`                                       | irreversible |
| `web.fetch` con `POST`, `PUT`, `PATCH` o `DELETE` | irreversible |

`compensable` existe en el tipo y todavía no tiene operación: la escritura de `fs` con compensación
declarada es P9.2.

El registro cubre las operaciones que **tocan un puerto externo** (`fs`, `shell` y `web`). El
registro y la retirada de una tool son un efecto reversible de la **composición**, no de una
operación de puerto, y `approval` ya publica sus transiciones como
`approval.requested`/`approval.resolved`: por eso ninguno de los dos emite `capability.operation`.
La tabla fija la clase del paper; lo que se registra es lo que cruza el límite de la capacidad.

**Archivos.** `rorqual/src/contracts.ts`, `rorqual/src/capabilities/policy.ts` (nuevo),
`rorqual/src/capabilities/fs.ts`, `rorqual/src/capabilities/shell.ts`,
`rorqual/src/capabilities/web.ts`, `rorqual/src/capabilities/approval.ts`,
`rorqual/src/providers.ts`, `rorqual/src/sessions.ts`, `rorqual/mod.ts`, tests nuevos
`rorqual/tests/interception.test.ts`, y `examples/README.md`.

**Pruebas.** Un `update` de límite aplica a la operación siguiente y no a la anterior; un `update`
de la política de `approval` de `deny` a `allow` aplica a la ejecución siguiente; un `update` en una
sesión no afecta a otra que monta el mismo provider; un cambio de identidad o proveedor lanza y no
se finge vivo; el hook ve `{service, operation, reversibility}` correctos para `fs` lectura, `shell`
y `web` según el método; una operación denegada por la política no emite; el `.jsonl` guarda la
clase y la sesión se relee sin perder mensajes; una emisión malformada no envenena el log;
`tools.post_execute` acepta, reemplaza y veta, y un veto llega al loop como mensaje `tool` sin
romper el run; el stream de transporte no recibe registros de operación.

**Cierre.** Ninguna operación que toca un puerto externo queda sin clase declarada y registrada, y
una actualización de política no cruza de sesión ni se confunde con un cambio de identidad.

**Deuda que abre.** **P9.12 · Allowlists no vivas.** `roots`, `cwdRoots`, `hosts`, `commands`,
`methods` y `allowPrivateNetworks` son ámbito de composición y no se actualizan por `update`; la
intercepción real sobre el ámbito de acceso llega con `ctx.intercept`/`isolate` (P9.1).

## 5. Decisiones (D86–D96)

| #   | Decisión                                                                                        | Entrega |
| --- | ----------------------------------------------------------------------------------------------- | ------- |
| D86 | Los modos de evento (**P8.8**) viven en el bus de Rorqual y no alteran el stream de transporte  | 6.0     |
| D87 | `tools` es un registro por efecto: `register` devuelve la retirada y se revierte en el teardown | 6.0     |
| D88 | Las capacidades viven en `rorqual/src/capabilities/` y se montan por sesión vía `composition`   | 6.1     |
| D89 | `fs` es solo lectura, con roots obligatorios, resolución canónica y fallo cerrado               | 6.1     |
| D90 | `approval` es un provider con `request`/`resolve`, fail-closed y decisiones de un solo uso      | 6.2     |
| D91 | La autorización se inserta en el waterfall `tools.pre_execute`, nunca dentro del agent loop     | 6.2     |
| D92 | La ruta HTTP de approval se cablea a la sesión y el cliente web la resuelve                     | 6.2     |
| D93 | `shell` exige allowlist **y** approval; sin uno de los dos no se lanza el proceso               | 6.3     |
| D94 | **Confirmada.** `web` deniega redes privadas y revalida host y política en cada redirect        | 6.4     |
| D95 | **Confirmada.** La intercepción de política vive en Rorqual, sin `ctx.intercept` (deuda P9.1)   | 6.5     |
| D96 | **Confirmada.** Cada operación mediada declara su clase de reversibilidad y queda registrada    | 6.5     |

## 6. Validación de la fase

- `deno test` con los grupos nuevos (`fs`, `approval`, `shell`, `web`, `interception`), `deno lint`,
  `deno task check` y `deno fmt --check`.
- Smokes: extender `smoke:http` y `smoke:web` con el ciclo de approval, y añadir `smoke:external`
  con los puertos falsos, de modo que no requiera red ni procesos. _(6.2: `smoke:http` y `smoke:web`
  recorren el ciclo. 6.3: la mitad de `shell` se cubre con `smoke:shell` —puertos reales— y las
  pruebas de puerto falso, y la mitad de `web` queda para la 6.4. Ver “Excepciones registradas al
  cierre” en el registro. **6.4:** el hueco que el plan quería cerrar era el puerto **real**, que la
  suite con puerto falso no toca; el smoke de puertos falsos no aporta nada sobre `web.test.ts`, así
  que `smoke:external` se materializa como `smoke:web-cap` —`fetch` real contra un servidor local en
  `127.0.0.1`, con `--allow-net=127.0.0.1`— y la parte de puertos falsos vive en las pruebas.)_
- Permisos: los ejemplos documentan `--allow-read=<roots>`, `--allow-run` y `--allow-net`; el smoke
  no necesita ninguno. _(6.3: `smoke:shell` sí pide `--allow-run` y `--allow-read` porque ejercita
  los puertos reales; el smoke de puertos falsos que no necesita ninguno es el que queda pendiente
  en la mitad de `web`. **6.4:** `smoke:web-cap` pide `--allow-net=127.0.0.1` por la misma razón, y
  la suite de `web` no pide ninguno.)_
- Documentación: `examples/README.md` con los comandos y variables nuevas; `rorqual/mod.ts` exporta
  los providers y tools; el plan de `stroma-rorqual.md` se amplía en un commit propio.
- Nada de esto cambia el agent loop ni los contratos de transporte ya cerrados. _(6.3: la corrección
  `A1` sí cambió uno —un frame que no cabe por sí solo se descarta en vez de cerrar el stream—; está
  registrado en `docs/development-log.md` y como deuda P9.10. **6.5:** `tools.post_execute`
  intercepta el resultado de una tool, pero el loop sigue llamando `ctx.tools.execute` y recibiendo
  un valor o un error; la metadata de operación va por un hook in-process y el stream de transporte
  no cambia. El `.jsonl` de sesión sí cambia de formato: gana el registro `operation`, que un
  binario anterior pone en cuarentena.)_

## 7. Riesgos y decisiones abiertas

1. **Dónde viven los modos de evento.** La recomendación es el bus de Rorqual (D86) para respetar la
   frontera “fases 1–4 Stroma, 5–8 Rorqual”; si se elige el `Events` de Stroma (que ya tiene `emit`
   y `bail`), el alcance sube a una fase del runtime y hay que actualizar `stroma-rorqual.md`.
2. **Forma de approval.** La recomendación es un servicio con `request`/`resolve` más el waterfall
   de tools (D90/D91); la alternativa es modelar la petición como evento waterfall del bus, más fiel
   a DeepSeek Harness pero más acoplado al transporte.
3. **Alcance de `intercept`.** La recomendación es el mínimo en Rorqual (D95). Implementar
   `ctx.intercept` real en Stroma es una fase por sí misma y toca los contratos congelados en la
   Fase 3.
4. **Recorte de alcance.** El plan ordena por riesgo (fs → approval → shell → web). Si el alcance se
   recorta, la fase puede cerrarse tras `fs` y `approval` (6.0–6.2) y dejar 6.3/6.4 como Fase 6.x.

## 8. Deuda prevista (P9)

- **P9.1 · `ctx.intercept` / `isolate` reales en Stroma.** Vuelta de la intercepción de Rorqual al
  runtime cuando los namespaces lógicos existan (continúa P8.4).
- **P9.2 · Escritura de archivos con inverso o compensación.** `fs` de escritura con efecto
  compensable declarado; fuera de esta fase para no entregar mutación sin approval.
- **P9.3 · Sandbox de procesos y red.** Aislamiento real de componentes no confiables; el paper lo
  deja fuera del MVP.
- **P9.4 · Política de concurrencia de approvals y shell.** Límite de aprobaciones pendientes y de
  procesos simultáneos por sesión.
- **P9.5 · Endurecimiento de transporte (P8.9).** Si la API deja `127.0.0.1`: plazos de cabecera y
  de conexión ociosa, tope de conexiones y observabilidad de `dropped()`.
- **P9.6 · Deuda de la 5.3 vigente.** P8.10 (lista de sesiones no viva), P8.11 (sin prueba de DOM) y
  P8.12 (`checkJs`).
- **P9.8 · Propagación de bajas del registro raíz a los árboles de sesión.** El registro de una
  sesión copia las definiciones del árbol raíz y es dueño de su ejecución (el seam de autorización
  vive ahí), así que retirar una tool en el árbol raíz no la retira de una sesión ya montada. Las
  altas posteriores tampoco llegan. Hoy el store construye una vez por sesión y el árbol raíz no
  cambia en caliente; si la composición dinámica de la Fase 6.5 o el loader lo permiten, hace falta
  una vía de reconciliación.
- **P9.7 · Endurecimiento de `fs` y del `cwd` de `shell` (revisión de la 6.1).** Resolución por
  descriptor —la ventana entre `realPath`/`stat` y la lectura, que la 6.3 comparte para validar el
  `cwd`— y cobertura del puerto real de Deno con un `smoke:fs` sobre un directorio temporal; ahí
  quedan cubiertos los tres huecos que la suite no ve con un puerto en memoria: `NotADirectory`
  frente a `NotFound`, bytes que no son UTF-8 y el tamaño de un directorio.
- **P9.9 · Límites del proceso real de `shell`.** El tope de `maxOutputBytes` protege el contexto y
  no la memoria —el runner materializa la salida antes de que la capacidad la recorte—, y el abort
  mata al hijo directo, no a su árbol de descendientes: `Deno.Command` no ofrece grupo de procesos.
  El endurecimiento pide lectura incremental con tope y una vía de matar el grupo entero.
- **P9.10 · Presupuesto de los frames del transporte.** Desde la corrección `A1` de la 6.3, un frame
  que por sí solo supera `maxBufferedBytes` se descarta para no cerrar el stream, y el hueco solo se
  ve por la secuencia del `id`; no hay contador ni aviso. Queda para la fase de transporte: contar
  el descarte y decidir si el cliente merece un frame de aviso no terminal (el presupuesto del
  cuerpo sigue siendo la única cota de lo que un cliente lento acumula).
- **P9.11 · Ventana TOCTOU del DNS en `web` (6.4).** La comprobación de red privada resuelve el host
  con `Deno.resolveDns` y `fetch` vuelve a resolver por su cuenta, así que una respuesta DNS que
  cambie entre ambas alcanzaría una dirección privada. `Deno.createHttpClient({ dial })` no invoca
  el callback en Deno 2.9.7, así que cerrar la ventana pide un proxy CONNECT propio —con `proxy`,
  que sí funciona— o un runtime que soporte la fijación. Misma clase que P9.7.
- **P9.12 · Allowlists no vivas (6.5).** El `update` de política cubre límites operacionales, trazas
  y la autoridad de `approval`, pero no el ámbito de acceso: `roots`, `cwdRoots`, `hosts`,
  `commands`, `methods` y `allowPrivateNetworks` son parte de la composición y cambiarlos exige
  recomponer la fiber. `createRootResolver` memoriza los roots canónicos, así que una actualización
  viva pide invalidar esa memoria o resolver por descriptor. Es la mitad de la intercepción del
  paper —“limitar `fs` a una raíz”, “limitar los hosts accesibles”— que no se entrega sin
  `ctx.intercept` real (P9.1).

## 9. Orden de commits propuesto

1. `Fase 6. Plan` — este documento y la ampliación de la sección de la Fase 6 en
   `stroma-rorqual.md`, en un commit propio y sin código (convención del log).
2. `Fase 6.0. Implementada` (+ correcciones posteriores).
3. `Fase 6.1. Implementada`.
4. `Fase 6.2. Implementada`.
5. `Fase 6.3. Implementada` (si el alcance se mantiene).
6. `Fase 6.4. Implementada` (si el alcance se mantiene).
7. `Fase 6.5. Implementada` + cierre de la fase en `docs/development-log.md` (D86–D96, P9.x).

Cada entrega que lo necesite abre con un commit de plan propio y sin código que concreta su sección
de este documento —así se hizo con `Fase 6.4. Plan: web con allowlist, red privada y redirects`, y
así abre la 6.5 con `Fase 6.5. Plan: intercepción, metadata y reversibilidad`—. Después sigue el
patrón de las fases anteriores: implementación, auditoría adversarial, revisión con hallazgos y
correcciones en commits separados.
