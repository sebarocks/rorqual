# Plan de la Fase 11 — Cliente MCP (M12)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                      |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Origen       | Etapa 5 de [`mejoras-pendientes.md`](../mejoras-pendientes.md): **M12** (MCP y descubrimiento de tools)                                                                                    |
| Estado       | **Cerrada (M12.0–M12.5).** La suite está en 650 tests y `deno task verify` pasa completo                                                                                                   |
| Decisiones   | Q13 se responde en este plan (aprobación por llamada). Las decisiones estructurales se registraron como **D133–D136**; la deuda posterior es **P15**                                       |
| Estrategia   | **Protocolo y formato en el núcleo; transporte como puerto; cliente en la composición raíz; tools, contención, aprobación y exposición por sesión.** Sin SDK ni dependencias nuevas (D131) |
| Verificación | `deno task verify` completo, pruebas de protocolo con transporte falso, contrato `mcp` en las tres plataformas, e2e de stdio y de HTTP contra servidores de prueba                         |
| Deuda        | **P15**: reconexión automática, recursos y prompts MCP, OAuth, sampling/roots/elicitation, SSE legado y WebSocket                                                                          |

## 1. Punto de partida

La etapa 5 está abierta: M10 y M10b cerraron la escritura con contrato portable (D130, D132) y la
suite está en **587 tests** con `deno task verify` limpio. Lo que la tesis y el backlog señalan como
siguiente del ciclo es MCP y los subagentes
([`tesis-stroma-rorqual.md:804`](../tesis-stroma-rorqual.md#L804),
[`mejoras-pendientes.md:534`](../mejoras-pendientes.md#L534)). M12 depende de M5 y M4, ambos
cerrados.

**Lo que hay hoy.**

- **No hay JSON-RPC ni un proceso bidireccional.** El único puerto de procesos es `CommandRunner`
  ([`shell.ts:124`](../../rorqual/src/capabilities/shell.ts#L124)), que lanza, espera y devuelve
  bytes: `Deno.Command.output` ([`platform.ts:105`](../../platforms/deno/src/platform.ts#L105)),
  `child_process.spawn` con `stdio: "ignore"` en Node y `Bun.spawn` en Bun. No hay `stdin`
  escribible, ni lectura por líneas, ni correlación de peticiones.
- **El registro de tools lista siempre todo.** `ToolSet.list()` devuelve el registro completo
  ([`contracts.ts:127`](../../rorqual/src/contracts.ts#L127)); el agente lo pide en cada turno
  ([`agent.ts:53`](../../rorqual/src/agent.ts#L53)). El registro rechaza nombres duplicados
  ([`providers.ts:505`](../../rorqual/src/providers.ts#L505)) y el store copia las definiciones a
  cada sesión ([`sessions.ts:1124`](../../rorqual/src/sessions.ts#L1124)), así que una tool
  registrada en la raíz no cambia en las sesiones ya abiertas.
- **La lista de capacidades de plataforma es cerrada.** `PlatformCapability` no incluye `mcp`
  ([`contracts.ts:1911`](../../rorqual/src/contracts.ts#L1911)), el contrato repite la lista
  ([`contract.ts:36`](../../tools/platform-contract/contract.ts#L36)) y una prueba fija que `mcp` es
  una clave desconocida
  ([`platform-capabilities.test.ts:54`](../../rorqual/tests/platform-capabilities.test.ts#L54)).
- **El seam de autorización ya existe.** Una tool declara `approval` por llamada
  ([`contracts.ts:104`](../../rorqual/src/contracts.ts#L104)), el registro lo clasifica y despacha
  `tools.pre_execute` ([`providers.ts:365`](../../rorqual/src/providers.ts#L365)), y las reglas
  persistentes se atan a `kind`, `tool` y la huella del input
  ([`contracts.ts:1806`](../../rorqual/src/contracts.ts#L1806)).
- **Hay precedentes reutilizables.** `web` usa el `fetch` estándar con puerto inyectable y
  `redirect: "manual"` ([`web.ts:126`](../../rorqual/src/capabilities/web.ts#L126)); el parser de
  SSE del proveedor es privado ([`providers.ts:307`](../../rorqual/src/providers.ts#L307)); el
  entorno del proceso se expone sin tipar como puerto
  ([`platform.ts:128`](../../platforms/deno/src/platform.ts#L128)).

**Lo que hace la comparación.** DSH usa el SDK oficial y reparte el cliente en un paquete
([nota del cliente MCP](../../research/deepseek-harness/.agents/notes/archived/feature/2026-07-07-mcp-client-plugin.md)):
`serverName` lo pone la configuración y no el `serverInfo` remoto, los nombres públicos son
`mcp__<server>__<tool>` normalizados a 64 caracteres con hash cuando cambian, `list_changed`
resincroniza la generación y la reconexión tiene presupuesto acotado. pi y Codex añaden exposición
diferida (`tool_search` por BM25 en pi, `ToolExposure` en Codex)
([`comparativa-harnesses.md:241`](../../research/comparativa-harnesses.md#L241)). Rorqual toma la
identidad y el namespacing de DSH, la exposición diferida como seam y deja el SDK fuera: el proyecto
no tiene dependencias de runtime y el framing mínimo es pequeño.

## 2. Objetivo y límites

**Objetivo.** Que un entrypoint pueda conectar servidores MCP por stdio o HTTP, publicar sus tools
como tools nativas del registro —con nombre estable, esquema intacto, autorización por llamada y
resultado acotado— y que una sesión vea solo las tools que su modo de ejecución permite. La
capacidad es **opt-in**: sin `mcpClientComponent` no hay conexiones ni tools nuevas.

**Límites.**

- Solo **tools**. Recursos, plantillas de prompt, instrucciones del servidor, sampling, roots y
  elicitation quedan en P15.
- No se implementa el servidor MCP ni `resources/*`, `prompts/*` ni `completion/*`.
- No se usa el SDK oficial ni se añaden dependencias: JSON-RPC y SSE se implementan en el repo.
- No hay reconexión automática en M12: una conexión perdida desregistra y falla cerrado; P15.
- No hay configuración por archivo: los servidores se declaran en la composición (M13 los podrá
  seleccionar después).
- No se toca el formato de sesión ni el replay.
- No se abre superficie HTTP/SSE nueva: las tools MCP viajan por el registro y la aprobación
  existentes.

## 3. Estrategia

| Capa                                         | Qué posee en M12                                                                                                        |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Núcleo (`contracts.ts`)                      | `McpToolDescriptor`, `McpCallResult`, `McpServerInfo`, `ToolExposure` y `ToolSet.expose`; `mcp` en `PlatformCapability` |
| Protocolo (`src/mcp-jsonrpc.ts`)             | Framing JSON-RPC 2.0, correlación por `id`, errores, notificaciones y límites de línea                                  |
| Cliente (`src/mcp-client.ts`)                | `initialize`, `tools/list` paginado, `tools/call`, `notifications/*`, plazos y mapeo de errores                         |
| Transportes (`src/mcp-transport.ts`)         | `McpStdioPort` y `McpProcess`; transporte stdio por líneas y HTTP sobre `fetch`/SSE                                     |
| Componente (`src/capabilities/mcp.ts`)       | `mcpClientComponent`: monta el handle y cierra las conexiones al retirar la fiber                                       |
| Tools (`src/capabilities/mcp-tools.ts`)      | `mcpToolsComponent` por sesión: nombres públicos, contención, aprobación, mapeo de resultado, exposición                |
| Búsqueda (`src/capabilities/tool-search.ts`) | `toolSearchComponent`: política de exposición diferida sobre `ToolSet.expose`                                           |
| Plataformas (`platforms/*`)                  | `denoMcpStdio`, `nodeMcpStdio`, `bunMcpStdio`; declaración `mcp` y prueba de conformidad                                |
| Documentación                                | Guía de uso, tesis, portabilidad, README, `plugin-first.md`, backlog y log                                              |

**Regla de reparto (D131).** El **protocolo**, el **formato** del nombre público y el **punto de
enforcement** son núcleo. El **transporte** es un puerto de plataforma (o `fetch`, que es API Web).
La **decisión** de autorización, la contención y la elección de exposición son componentes de la
sesión. El **cliente** es infraestructura de composición: mantiene conexiones y catálogo, no decide
política.

**Por qué el cliente en la raíz y las tools por sesión.** Un servidor MCP es un proceso o una
conexión costosa; abrir uno por sesión multiplica procesos y pierde el estado del servidor. Pero una
tool registrada solo en la raíz no puede consultar el modo de ejecución de la sesión, y M3 promete
que `read-only` no muta. La separación resuelve las dos cosas: la raíz conecta una vez y publica el
catálogo como handle; cada sesión monta `mcpToolsComponent`, que registra las tools que su modo
permite y aplica la autorización. Es el mismo reparto que `fsProvider` (backend compartido) y
`fsWriteTools` (tools opt-in por composición).

## 4. Contratos propuestos

```ts
/** Cómo se expone una tool al modelo (núcleo: el registro decide qué lista). */
export type ToolExposure = "direct" | "deferred"

export interface ToolDefinition extends ToolSummary {
  /** Por defecto `direct`: se lista desde el principio. */
  readonly exposure?: ToolExposure
  readonly approval?: (
    input: unknown,
  ) => ToolApproval | undefined | Promise<ToolApproval | undefined>
  execute(input: unknown, signal?: AbortSignal): unknown | Promise<unknown>
}

export interface ToolSet {
  list(): readonly ToolSummary[]
  definitions(): readonly ToolDefinition[]
  register(definition: ToolDefinition): () => void
  /**
   * Hace visibles tools `deferred` de este registro. Idempotente; los nombres desconocidos se
   * ignoran y devuelve los que quedaron expuestos. El estado es de la sesión: un fork no lo hereda.
   */
  expose(names: readonly string[]): readonly string[]
  execute(name: string, input: unknown, signal?: AbortSignal): Promise<unknown>
}

/** Identidad de un servidor MCP en la composición. */
export interface McpServerConfig {
  /** Identidad local, no el `serverInfo` remoto: `^[A-Za-z0-9_-]{1,32}$`, única entre servidores. */
  readonly serverName: string
  /** Un servidor que no conecta falla la composición salvo `optional: true`. */
  readonly optional?: boolean
  /** Exposición de sus tools; por defecto `direct`. */
  readonly exposure?: ToolExposure
  /** Nombres MCP que el operador declara de solo lectura; no piden autorización. */
  readonly readOnlyTools?: readonly string[]
  /** Plazo de `tools/call` para este servidor; por defecto 60 s. */
  readonly callTimeoutMs?: number
  readonly transport: McpStdioConfig | McpHttpConfig
}

export interface McpStdioConfig {
  readonly kind: "stdio"
  readonly command: string
  readonly args?: readonly string[]
  /** Directorio de trabajo, obligatorio: el harness no lee el del proceso. */
  readonly cwd: string
  /** Variables que se añaden al entorno filtrado del proceso. */
  readonly env?: Readonly<Record<string, string>>
}

export interface McpHttpConfig {
  readonly kind: "http"
  /** `https:` obligatorio salvo loopback. */
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
}

/** Proceso bidireccional del puerto de plataforma. */
export interface McpProcess {
  /** Escribe bytes en `stdin`; resuelve cuando el flujo los aceptó. */
  write(bytes: Uint8Array): Promise<void>
  /** Lee el siguiente tramo de `stdout`; `null` al cerrarse. */
  read(): Promise<Uint8Array | null>
  /** Diagnóstico del servidor; se consume y se acota, no se publica. */
  readonly stderr: ReadableStream<Uint8Array>
  /** Código de salida; solo resuelve cuando el proceso muere. */
  readonly exited: Promise<number>
  kill(): void
}

export interface McpStdioPort {
  spawn(spec: {
    readonly command: string
    readonly args: readonly string[]
    readonly cwd: string
    readonly env: Readonly<Record<string, string>>
    readonly signal: AbortSignal
  }): Promise<McpProcess>
}

/** Tool MCP tal como la ve la sesión. */
export interface McpToolDescriptor {
  readonly serverName: string
  /** Nombre exacto MCP; solo viaja en `tools/call`. */
  readonly rawName: string
  /** Nombre público registrado en el `ToolSet`. */
  readonly publicName: string
  readonly description?: string
  readonly inputSchema: unknown
  /** Exposición declarada por el operador para este servidor. */
  readonly exposure: ToolExposure
  /** `true` si el operador lo declaró en `readOnlyTools`; no pide autorización. */
  readonly readOnly: boolean
}

export interface McpCallResult {
  /** Bloques `content` crudos, validados por tipo; lo no conocido se conserva como `unknown`. */
  readonly content: readonly unknown[]
  readonly structuredContent?: unknown
  readonly isError?: boolean
}

/** Handle del cliente: catálogo y ejecución. No decide política y no es un servicio. */
export interface McpCatalog {
  /** Abre las conexiones y descubre tools. Idempotente; falla cerrado si un servidor obligatorio falla. */
  start(signal?: AbortSignal): Promise<void>
  /** Cierra transportes, mata procesos y vacía el catálogo. Idempotente. */
  dispose(): Promise<void>
  readonly servers: readonly McpServerInfo[]
  tools(serverName?: string): readonly McpToolDescriptor[]
  call(
    serverName: string,
    rawName: string,
    input: unknown,
    signal?: AbortSignal,
  ): Promise<McpCallResult>
  /** Avisa de una resincronización del catálogo; devuelve la retirada. */
  onToolsChanged(listener: (serverName: string) => void): () => void
  /** Estado de una conexión: `connecting` | `ready` | `failed` | `closed`. */
  status(serverName: string): McpServerStatus
}

export type McpServerStatus = "idle" | "connecting" | "ready" | "failed" | "closed"

export interface McpServerInfo {
  readonly serverName: string
  readonly status: McpServerStatus
  readonly toolCount: number
}

export interface McpClientOptions {
  readonly servers: readonly McpServerConfig[]
  /** Puerto del transporte stdio; obligatorio si algún servidor lo usa. */
  readonly stdio?: McpStdioPort
  /** Entorno del proceso que se filtra para el hijo; sin él, solo `env` explícito. */
  readonly environment?: () => Readonly<Record<string, string>>
  /** `fetch` del transporte HTTP; por defecto el estándar. Se inyecta en las pruebas. */
  readonly fetch?: typeof fetch
  /** Diagnóstico de conexión y de resincronización. */
  readonly onError?: (error: unknown, serverName: string) => void
}
```

`McpToolDescriptor`, `McpCallResult` y `McpServerInfo` viven en `contracts.ts`; `McpCatalog`,
`McpClientOptions` y `McpStdioPort` viven en `capabilities/mcp.ts`, igual que `CommandRunner` en
`shell.ts`. **El cliente no se publica como servicio**: se crea en código y se pasa a
`mcpClientComponent` y a `mcpToolsComponent`. Así una extensión no puede llamar a `catalog.call`
saltándose la aprobación; su puerta son las tools, como en `fs`.

## 5. Protocolo y transportes

### 5.1 JSON-RPC 2.0

- **stdio**: un mensaje JSON por línea, UTF-8, separado por `\n`; no hay `Content-Length`. Una línea
  mayor que `maxLineBytes` cierra la conexión: no se puede parsear sin riesgo y un servidor que
  escribe sin límites no es confiable.
- **HTTP**: `POST` con `Content-Type: application/json` y
  `Accept: application/json, text/event-stream`. La respuesta es un JSON único o un stream SSE; se
  toma el mensaje cuyo `id` coincide y se ignoran las notificaciones del mismo stream. No se abre el
  `GET` de servidor a cliente en M12: solo se procesan notificaciones dentro de una respuesta.
- **Correlación**: `id` numérico creciente por conexión; una respuesta con `id` desconocido se
  descarta y una con `id` duplicado es un error de protocolo.
- **Notificaciones** (sin `id`): `notifications/tools/list_changed` dispara la resincronización;
  `notifications/message` y las de progreso se ignoran y se cuentan.
- **Peticiones del servidor** (`sampling/createMessage`, `roots/list`, `elicitation/create`): se
  responden con el error JSON-RPC `-32601` porque el cliente declara `capabilities: {}`. No se finge
  una capacidad que no existe.

### 5.2 Ciclo de vida

1. `initialize` con `protocolVersion` (la última estable que implemente el repo; hoy `2025-06-18`),
   `capabilities: {}` y `clientInfo: { name: "rorqual", version: "0.1.0" }`.
2. Si la versión del servidor no tiene forma de fecha (`YYYY-MM-DD`), se cierra como protocolo
   incompatible; si la tiene y difiere, se acepta y se anota: M12 solo usa `tools/*`.
3. `notifications/initialized`.
4. `tools/list` con cursores: se pide la primera página y se sigue `nextCursor` hasta `maxPages`. Un
   nombre repetido en el mismo servidor invalida la lista y conserva la generación anterior.
5. En cada llamada, `tools/call` con `{ name: rawName, arguments: input }`. El nombre público nunca
   viaja al servidor.

### 5.3 Nombres públicos

`mcp__<serverName>__<rawName>`; si el resultado no cumple `^[A-Za-z0-9_-]{1,64}$` —por caracteres
inválidos, por longitud o por ambos— se normaliza y se añade `_<12 hex>` de SHA-256 de
`(serverName, rawName)`, con la misma regla que DSH. Invariantes:

1. La identidad es `(serverName, rawName)`; el nombre público es una función determinista de ella.
2. Dos servidores con el mismo `serverName` son un error de composición, no un shadowing.
3. Un conflicto con una tool ajena a este servidor hace rollback de la generación completa de ese
   servidor: no se registra ninguna de sus tools.
4. El nombre público no se parsea para recuperar el nombre crudo: el ejecutor lo cierra por
   clausura.

### 5.4 Límites

| Límite                     | Valor por defecto | Dónde se aplica                               |
| -------------------------- | ----------------- | --------------------------------------------- |
| Plazo de `initialize`      | 15 s              | cliente                                       |
| Plazo de `tools/call`      | 60 s              | cliente, configurable por servidor            |
| Tamaño de línea (stdio)    | 1 MiB             | transporte; desbordar cierra la conexión      |
| Resultado MCP              | 64 KiB            | tools, antes de entrar al mensaje `tool`      |
| Tools por servidor         | 128               | descubrimiento; más allá se trunca y se anota |
| Páginas de `tools/list`    | 32                | descubrimiento                                |
| Servidores por composición | 16                | `mcpClientComponent`                          |
| Cabeceras HTTP             | 64                | transporte                                    |

Los límites son constantes de M12, no política viva: no hay `update` en caliente.

### 5.5 Seguridad

- **Entorno del hijo**: entorno del proceso filtrado por `/KEY|PASSWORD|SECRET|TOKEN/i` y
  `RORQUAL_*`, más el `env` explícito del servidor. Se conserva `PATH`/`HOME`/`TMPDIR` para que
  `npx` y `uvx` funcionen. Un servidor configurado por el operador necesita esas variables; un
  comando elegido por el modelo (`shell`) no las recibe.
- **HTTP**: `https:` obligatorio salvo `localhost`, `127.0.0.1` o `[::1]`; se rechazan redirects (un
  `3xx` es error) para que la URL autorizada no se convierta en otra; las cabeceras son del operador
  y se acotan. Sin OAuth en M12 (P15).
- **Proceso**: `spawn` sin `stdin` heredado, con `kill` en la retirada de la fiber y en el aborto.
  Un servidor stdio corre con los permisos del harness: la frontera real sigue siendo la postura de
  [`confianza.md`](../confianza.md). El modo de sesión limita **qué tools se registran**, no lo que
  un servidor puede hacer una vez que se ejecuta.

## 6. Cliente, tools y exposición

### 6.1 `mcpClientComponent` (raíz)

- `createMcpClient` no conecta: valida la configuración y devuelve el handle. Las conexiones se
  abren en el `apply` de `mcpClientComponent` y se cierran al retirar la fiber.
- Valida la configuración al construir: `serverName` único y con la forma declarada, transporte
  completo, límites bien tipados, `optional` booleano. Un servidor `stdio` sin `stdio` en las
  opciones es un error de configuración que se lanza al crear el cliente, no al llamar.
- En `apply`, conecta cada servidor, hace `initialize` y descubre tools; el catálogo queda en el
  handle que la composición ya tiene en la mano. Un servidor `optional` que falla se registra como
  `failed` y no aporta tools; uno obligatorio que falla lanza, cierra las conexiones ya abiertas y
  la composición falla cerrada.
- Mantiene la generación vigente por servidor y la sustituye en `list_changed`. Si una
  resincronización falla, **conserva** la generación anterior y avisa por el `onError` que el
  entrypoint pasó a `createMcpClient`, no por un evento nuevo.
- En la retirada, cierra transportes, mata procesos y vacía el catálogo. No hay reconexión.
- El handle no conoce sesiones ni aprobación: `call` solo habla con el servidor. Por eso no es un
  servicio: una extensión que lo alcanzara se saltaría la puerta de las tools.

### 6.2 `mcpToolsComponent` (sesión)

- Recibe el catálogo en código (`mcpToolsComponent(catalog)`) e inyecta `tools` y `containment`
  (opcional). En `apply`, calcula la lista de tools que el modo permite: en `read-only`, solo las
  que el descriptor marca `readOnly`; en `workspace-write` y `full`, todas.
- Registra cada tool con `exposure` heredado del servidor, `description` y `inputSchema` intactos.
  Un fallo de registro hace rollback de la generación de ese servidor.
- **Aprobación**: declara `kind: "mcp.call"` con `summary` `<server>:<rawName>` y `details` con los
  argumentos acotados a 4 KiB, salvo que el descriptor marque `readOnly`. La declaración vive en la
  definición que registra la sesión, así que el registro de la sesión la aplica antes de ejecutar:
  una llamada directa al handle no es el camino de las tools.
- **Ejecución**: llama a `mcp.call`, valida el resultado y lo proyecta:
  - bloques `text` se unen con `\n`;
  - `image`, `audio` y `resource` con `blob` se sustituyen por un diagnóstico textual con tipo y
    tamaño (sin binarios en el transcript);
  - `resource` con `text` se incluye si cabe en el tope de resultado;
  - `structuredContent` se añade como JSON si es serializable y cabe;
  - `isError: true` lanza un `Error` con el texto del servidor, que el agent loop registra como
    mensaje `tool` de error;
  - el total se recorta a 64 KiB con un marcador que dice cuánto se omitió.
- Escucha `mcp.onToolsChanged` y reemplaza la generación de registros de ese servidor.
- En la retirada, desregistra lo suyo; el `ToolSet` de la sesión no queda con tools huérfanas.

### 6.3 Exposición diferida y `toolSearchComponent`

- `ToolSet.list()` devuelve `direct` más las `deferred` ya expuestas en esa sesión. El modelo no ve
  las diferidas, así que no gasta contexto en esquemas que no usará.
- `ToolSet.expose` es el único cambio de registro: no decide cuándo, solo hace visible. El estado
  vive en el registro de la sesión y no se persiste.
- `toolSearchComponent` registra `tool_search` con `{ query: string }`, puntúa por coincidencia
  exacta de nombre, prefijo, tokens del nombre y tokens de la descripción —sin dependencias ni BM25—
  y devuelve hasta ocho resúmenes. Expone los elegidos y el turno siguiente los lista con su
  esquema. Es opt-in: sin tools diferidas no se monta.
- Si un servidor MCP usa `exposure: "deferred"`, el entrypoint debe montar `toolSearchComponent` en
  la composición de la sesión; el plan lo documenta como requisito de composición.

## 7. Aprobación y contención (Q13)

**Q13 respondida: las tools MCP pasan por autorización por llamada, no por servidor.** Un servidor
no se confía en bloque: el `serverName` lo elige el operador, pero las tools y sus efectos los elige
el servidor remoto, que es código de terceros. Permitir «todo este servidor» convierte una decisión
de despliegue en una autorización permanente sobre un conjunto de tools que puede cambiar en la
siguiente resincronización.

La clase es **`mcp.call`**; el `tool` de la solicitud es el nombre público y el resumen nombra
`server:tool`. La política de la sesión puede permitir por prefijo (`mcp__github__*`) o por clase, y
las reglas persistentes de M4b pueden fijar una llamada exacta por la huella del input. Es la misma
autoridad de siempre: no se añade una segunda lista de permisos.

**Anotaciones MCP.** `readOnlyHint` y `destructiveHint` las declara el servidor y pueden mentir; M12
las ignora como autoridad. El operador puede declarar `readOnlyTools` —nombres explícitos— para que
esas llamadas no pidan autorización, igual que `web` no pide para `GET`/`HEAD`. Declarar una tool
que muta como solo lectura es un error del operador, no del harness.

**Contención.** En `read-only` solo se registran las `readOnlyTools`: el modelo no ve el resto y una
llamada a un nombre no registrado falla como tool desconocida. En `workspace-write` y `full` se
registran todas y la autorización por llamada es la puerta. El modo es de la sesión y se consulta al
montar `mcpToolsComponent`, no en cada llamada: el modo no cambia en vivo (M3).

## 8. Plataformas

`PlatformCapability` gana **`mcp`**, ligado al transporte de proceso: `mcp: true` exige
`McpStdioPort`. HTTP no necesita clave porque usa `fetch`, que es API Web y no ata el harness a un
host. La consecuencia conocida es que un host sin procesos declara `mcp: false` y aun así puede
componer el transporte HTTP; la clave describe el puerto, no la capacidad completa, y la matriz de
portabilidad lo dice con esa precisión.

| Runtime             | `mcp` | Transporte stdio                                      | Transporte HTTP                |
| ------------------- | ----- | ----------------------------------------------------- | ------------------------------ |
| Deno                | ✅    | `Deno.Command.spawn` con `stdin`/`stdout` canalizados | `fetch`                        |
| Node                | ✅    | `spawn` con `stdin: "pipe"` y grupo de procesos       | `fetch`                        |
| Bun                 | ✅    | `Bun.spawn` con `stdin: "pipe"`                       | `fetch`                        |
| Workers / navegador | ❌    | no disponible                                         | `fetch`, si el host lo permite |

- El contrato de plataforma añade `mcpStdio` a `ProbePlatform`, `mcp` a
  `PLATFORM_CONTRACT_CAPABILITIES`, `mcp` a `COMPLETE` en la prueba del harness y una prueba que
  lanza `cat` (o un script equivalente) y comprueba escritura, lectura, cierre y `kill` al abortar.
  En Windows, sin `posixShell`, la prueba se omite como ya hace el resto del contrato.
- Los tres paquetes declaran `mcp: true` e implementan el puerto. Bun necesita ampliar el tipo
  interno de `Bun.spawn` que hoy fija `stdin: "ignore"`.
- Un host sin procesos no exporta el puerto; el entrypoint que configure un servidor stdio falla al
  componer, no al llamar.

## 9. Sesión, eventos y auditoría

- **Formato de sesión sin cambios.** Una llamada MCP produce un mensaje `assistant` con `toolCalls`
  y un mensaje `tool` con el nombre público y el resultado acotado; son los mismos registros que
  cualquier tool. El replay no necesita un escenario nuevo.
- **Auditoría durable.** La aprobación resuelta ya escribe su registro `approval` (M4a). M12 **no**
  añade un registro `operation`: no hay una operación de capacidad con puerto propio que auditar, y
  duplicar la traza de una llamada que ya tiene aprobación engorda el `.jsonl` sin información
  nueva. Una tool declarada en `readOnlyTools` no deja registro, y es correcto: no muta por
  declaración del operador.
- **Sin eventos nuevos.** El bus no gana tipos `mcp.*`: el estado de una conexión es de la
  composición y se consulta por `catalog.status`. Si una UI lo necesita, se decide en P15 junto con
  la reconexión. Los fallos de resincronización se informan por el `onError` del cliente.
- **Errores.** Un fallo de protocolo se traduce a `HarnessError` con código estable
  (`invalid_input`, `timeout`, `not_found` para un nombre desconocido) y un mensaje que dice si el
  fallo fue del servidor, del transporte o del plazo. El modelo ve un error de tool, no un stack.

## 10. Composición

```ts
// El handle se crea en código: no es un servicio alcanzable por una extensión.
const mcp = createMcpClient({
  servers: [
    {
      serverName: "github",
      transport: {
        kind: "stdio",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-github"],
        cwd: Deno.cwd(),
        env: { GITHUB_TOKEN: Deno.env.get("GITHUB_TOKEN")! },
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
ctx.use(mcpClientComponent(mcp)).await()

// Sesión: registra las tools que el modo permite y pide autorización por llamada.
sessionStoreComponent({
  composition: [
    ...defaultComposition({ instructions: { fileSystem: denoFileSystem } }),
    mcpToolsComponent(mcp),
    // Solo si hay servidores con exposure: "deferred".
    toolSearchComponent(),
  ],
  // …
})
```

`defaultComposition` no cambia: montar MCP sigue siendo una decisión explícita del entrypoint, como
`fs` y `shell`. Si todos los servidores siguen en `idle` porque `mcpClientComponent` no se montó,
`mcpToolsComponent` falla al montar con un error de composición. Si están `failed` o `closed` —todos
opcionales— no registra tools y la sesión sigue: la ausencia de un servidor opcional no impide
trabajar.

## 11. Entregas

1. **M12.0 — Plan y decisiones.** ✅ Este documento; Q13 resuelta y la tabla de decisiones cerrada.
2. **M12.1 — Protocolo y transportes sobre fakes.** ✅ Tipos nuevos (`ToolExposure`, `expose`,
   `McpCatalog`, configuración y puerto), `src/mcp-jsonrpc.ts`, `src/mcp-transport.ts`,
   `src/mcp-client.ts`; transporte stdio por líneas y HTTP por `fetch`/SSE; nombres públicos;
   pruebas con transporte en memoria —handshake, paginación, `list_changed`, `call`, error, plazo,
   aborto y petición del servidor—.
3. **M12.2 — Plataformas y cliente raíz.** ✅ `mcp` en el contrato, `McpStdioPort` en Deno/Node/Bun,
   `mcpClientComponent`, handle del cliente, exportaciones de `mod.ts`, smoke real de stdio y
   recuentos del contrato (21/22/21).
4. **M12.3 — Tools, contención y exposición.** ✅ `mcpToolsComponent`, aprobación `mcp.call`,
   `readOnlyTools`, mapeo de resultados, `toolSearchComponent` y pruebas de sesión, modo,
   autorización y exposición.
5. **M12.4 — HTTP de extremo a extremo.** ✅ SSE real, `Mcp-Session-Id`, límites de cuerpo y plazo,
   prueba con un servidor local y smoke de ejemplo; documentación del transporte.
6. **M12.5 — Documentación y cierre.** ✅ Guía de uso, tesis, portabilidad, README,
   `plugin-first.md`, backlog, P15 y sección «Etapa 5 — M12» del log con las `D` registradas.

## 12. Pruebas previstas

- **JSON-RPC**: línea válida, varias en un chunk, línea partida, mensaje sin `id`, respuesta
  duplicada, `id` desconocido, línea sobre `maxLineBytes`, error de parseo.
- **Nombres**: válido, con puntos y barras, de 128 caracteres, con `serverName` inválido, duplicado,
  colisión entre servidores y rollback de generación.
- **Cliente**: orden `initialize` → `initialized` → `list`; versión incompatible; paginación hasta
  `maxPages`; nombre repetido; `list_changed` que resincroniza; resincronización que falla y
  conserva la generación; `tools/call` con argumentos y nombre crudo; `isError`; plazo; aborto con
  `notifications/cancelled`; petición del servidor respondida con `-32601`; desconexión que rechaza
  las llamadas pendientes.
- **Transporte stdio**: escritura y lectura por líneas, `stderr` acotado, cierre del proceso, `kill`
  al abortar, proceso que no arranca (`NotFound`).
- **Transporte HTTP**: respuesta JSON, respuesta SSE con el `id` correcto, notificación mezclada,
  `Mcp-Session-Id`, `3xx` rechazado, `http:` no loopback rechazado, cuerpo sobre el tope.
- **Tools**: registro con nombre público; descripción y esquema intactos; `read-only` que registra
  solo `readOnlyTools`; `workspace-write` que registra todas; aprobación `allow`/`deny`/`ask`; tool
  en `readOnlyTools` que no pide; resultado de texto, imagen, recurso, `structuredContent` y
  recorte; `isError` como error de tool; retirada de la sesión que desregistra; servidor que cambia
  la lista y la sesión se actualiza.
- **Exposición**: `list()` oculta las diferidas; `expose` idempotente; `tool_search` puntúa y
  expone; el turno siguiente las lista; un fork no hereda lo expuesto.
- **Plataforma**: el contrato `mcp` exige el puerto y lo ejercita; una plataforma que declara
  `mcp: false` no puede entregarlo.
- **Sesión**: un mensaje `tool` MCP se relee sin cambios de formato; el replay no se altera.
- **Verify**: `deno task verify` completo y `deno fmt`/`deno lint` limpios.

## 13. Decisiones

| ID     | Pregunta                                                   | Opciones                                                       | Recomendación                                                                                                                                     | Bloquea |
| ------ | ---------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| M12-1  | ¿Solo tools o también recursos, prompts e instrucciones?   | Tools; tools + recursos; todo                                  | **Solo tools**; recursos, prompts, instrucciones y sampling quedan en P15                                                                         | M12.0   |
| M12-2  | ¿SDK oficial o JSON-RPC propio?                            | SDK `@modelcontextprotocol/client`; implementación propia      | **Propia**: cero dependencias de runtime (README), framing y SSE acotados; el SDK oficial se reserva como oráculo de pruebas (M12-27)             | M12.1   |
| M12-3  | ¿Qué transportes entran?                                   | stdio; stdio + HTTP; + SSE legado/WebSocket                    | **stdio y streamable HTTP**; los legados, P15                                                                                                     | M12.1   |
| M12-4  | ¿`mcp` es una capacidad de plataforma?                     | Sí, ligada al puerto stdio; no, puerto opcional sin clave      | **Sí**: `mcp: true` exige `McpStdioPort`; HTTP no la necesita porque usa `fetch`. La clave describe el proceso, no la capacidad completa          | M12.2   |
| M12-5  | ¿Dónde vive el cliente?                                    | Raíz, compartido; por sesión; por llamada                      | **Raíz**: una conexión por servidor y un handle; las tools se registran por sesión                                                                | M12.2   |
| M12-6  | ¿Cómo se nombran las tools?                                | Nombre crudo; `server__tool`; `mcp__server__tool` normalizado  | **`mcp__<server>__<raw>`**, normalizado a `[A-Za-z0-9_-]` y 64 caracteres con hash cuando cambia                                                  | M12.2   |
| M12-7  | ¿`serverName` sale de la configuración o del `serverInfo`? | Configuración; remoto; ambos con reconciliación                | **Configuración**; el remoto no es estable, no es único y puede cambiar                                                                           | M12.2   |
| M12-8  | ¿Cómo se exponen las tools?                                | Todas directas; diferidas con `tool_search`; por sesión        | **Directas por defecto y diferidas opt-in**; `ToolSet.expose` en el núcleo y `toolSearchComponent` como plugin                                    | M12.3   |
| M12-9  | **Q13**: ¿aprobación por llamada o permiso por servidor?   | Por llamada; por servidor; mixta                               | **Por llamada** (`kind: "mcp.call"`); la política de sesión puede permitir por prefijo y las reglas de M4b fijan una llamada exacta               | M12.3   |
| M12-10 | ¿Cuenta `readOnlyHint` del servidor?                       | Sí; no; solo como sugerencia al operador                       | **No**: lo declara el servidor y puede mentir; `readOnlyTools` es una lista explícita del operador                                                | M12.3   |
| M12-11 | ¿Qué pasa en modo `read-only`?                             | Se registran todas; solo `readOnlyTools`; ninguna              | **Solo `readOnlyTools`**: lo que no está registrado no se puede llamar                                                                            | M12.3   |
| M12-12 | ¿Qué forma tiene el resultado?                             | Texto concatenado; JSON canónico; ambos                        | Texto concatenado y `structuredContent` acotado si cabe; imágenes y blobs como diagnóstico                                                        | M12.3   |
| M12-13 | ¿Entorno del proceso stdio?                                | Entorno vacío (como `shell`); filtrado del proceso + `env`     | **Filtrado** (sin `KEY`/`PASSWORD`/`SECRET`/`TOKEN` ni `RORQUAL_*`) + `env` explícito; conserva `PATH`/`HOME`                                     | M12.1   |
| M12-14 | ¿Seguridad de HTTP?                                        | Cualquier URL del operador; `https:` salvo loopback; allowlist | **`https:` salvo loopback**, sin redirects, cabeceras acotadas; sin OAuth (P15)                                                                   | M12.4   |
| M12-15 | ¿Reconexión automática?                                    | Sí, con backoff; no, falla cerrado                             | **No en M12**: una conexión perdida desregistra; backoff y presupuesto, P15                                                                       | M12.2   |
| M12-16 | ¿Un servidor que no arranca?                               | Falla la composición; se ignora con aviso; reintenta           | **Falla** salvo `optional: true`, que lo marca `failed` y sigue                                                                                   | M12.2   |
| M12-17 | ¿Formato de sesión?                                        | Registro nuevo `mcp.call`; reutilizar `tool`/`approval`        | **Reutilizar**: mensajes `tool` y `approval`; replay sin cambios                                                                                  | M12.3   |
| M12-18 | ¿Auditoría `capability.operation`?                         | Sí, por llamada; no, ya hay `approval`                         | **No**: la aprobación durable es la traza; duplicarla no aporta                                                                                   | M12.3   |
| M12-19 | ¿Composición por defecto?                                  | Monta MCP; no monta                                            | **No monta**: opt-in como `fs`, `shell` y `web`                                                                                                   | M12.2   |
| M12-20 | ¿Notificaciones y peticiones del servidor?                 | Ignorar; responder `-32601`; implementar sampling/roots        | **Ignorar logs/progreso y responder `-32601`** a sampling/roots/elicitation; no se declaran capacidades                                           | M12.1   |
| M12-21 | ¿Resincronización y paginación?                            | Una página; cursores con tope; sin `list_changed`              | **Cursores con tope y `list_changed`**; si falla, conserva la generación anterior                                                                 | M12.2   |
| M12-22 | ¿Llamadas concurrentes?                                    | Serializar por servidor; correlacionar `id`                    | **Correlacionar** y permitir concurrencia; el agente es secuencial hoy y correlacionar no cuesta                                                  | M12.1   |
| M12-23 | ¿Versión de protocolo?                                     | Fijar una; declarar la última y aceptar la del servidor        | Declarar `2025-06-18` y aceptar una versión con forma de fecha; M12 solo usa `tools/*`                                                            | M12.1   |
| M12-24 | ¿Paquete nuevo?                                            | `@rorqual/mcp`; dentro de `@rorqual/harness`                   | **Dentro del harness**: es una capacidad, no un host; el puerto vive en `platform-*`                                                              | M12.1   |
| M12-25 | ¿El cliente publica servicio?                              | Sí, `mcp` en `Services`; no, handle por código                 | **No**: un servicio alcanzable por una extensión se saltaría la aprobación; la composición pasa el handle                                         | M12.2   |
| M12-26 | ¿Los fallos de resincronización publican evento?           | Evento `mcp.*`; `onError` del cliente; silencio                | **`onError`**, sin ampliar el union de eventos; un evento propio se decide con la reconexión (P15)                                                | M12.2   |
| M12-27 | ¿Se usa el SDK oficial como oráculo de conformidad?        | No; solo como dependencia de desarrollo; también en runtime    | **Solo como dependencia de desarrollo en P15**: contrastar el cliente propio contra la implementación de referencia, sin enviarlo en el artefacto | —       |

## 14. Riesgos y límites

- **Procesos compartidos.** Un servidor stdio es un proceso del harness con sus permisos; varias
  sesiones comparten su estado. Un servidor con estado por usuario no es un caso de M12 y se
  documenta como limitación, no como aislamiento.
- **Catálogo y sesiones ya abiertas.** Una resincronización de la raíz no reescribe las definiciones
  que la sesión copió; `mcpToolsComponent` se suscribe y reemplaza su generación, pero una sesión
  creada sin ese componente no ve cambios. Es el mismo comportamiento que las tools heredadas hoy.
- **Cero dependencias cuesta protocolo.** El framing, SSE, paginación y errores son código propio;
  un detalle del spec mal implementado se descubre con servidores reales. Los smokes con servidores
  de prueba mitigan, no eliminan; el oráculo con el SDK oficial (P15, M12-27) es la red que se añade
  cuando el protocolo crezca.
- **HTTP sin OAuth.** Muchos servidores remotos exigen el flujo de autorización de MCP; sin él, M12
  sirve para servidores con cabecera estática o locales. P15.
- **Sin reconexión.** Un servidor que se cae obliga a recomponer; en un harness de larga duración es
  una molestia real. Se acepta para no mezclar reconexión con el primer contrato.
- **Aprobación por llamada.** Un servidor con tools de solo lectura que el operador no declare
  preguntará en cada llamada; es ruido deliberado y se corrige con `readOnlyTools` o con la política
  de la sesión.
- **La clave `mcp` describe el proceso.** Un host con `fetch` y sin procesos puede usar HTTP y
  declarar `mcp: false`; la documentación debe decirlo para que nadie lea la matriz como «MCP no
  disponible».
- **Superficie pública.** `ToolSet`, `ToolDefinition` y `mod.ts` crecen; `expose` y `exposure` son
  aditivos, pero una implementación de `ToolSet` fuera del repo tendría que añadirlos. El repo es el
  único consumidor.
- **Sin servicio `mcp`.** Una extensión no puede consultar el catálogo ni el estado de un servidor;
  solo puede usar las tools. Es deliberado (la aprobación es la puerta) y, si una UI lo necesita, se
  resuelve en P15 con un evento o un servicio de solo lectura.

## 15. Deuda nueva (P15)

Reconexión automática con presupuesto y backoff; recursos (`resources/list`, `resources/read`) y
plantillas de prompt; instrucciones del servidor como sección de prompt; OAuth y descubrimiento de
autorización; sampling, roots y elicitation; transporte SSE legado y WebSocket; eventos `mcp.*` para
la UI; exposición diferida con búsqueda BM25 si el `tool_search` léxico no alcanza.

**Oráculo de conformidad (M12-27).** Cuando se amplíe MCP, usar el SDK oficial como **dependencia de
desarrollo** en las pruebas: un arnés que ejecute el cliente propio y el SDK contra el mismo
servidor de prueba y compare el handshake, la paginación y los resultados. No entra en el artefacto
publicado ni en la matriz de `deno task verify`; es una herramienta de contraste, no una dependencia
de runtime.

## 16. Documentación a corregir

1. **[`README.md`](../../README.md)**: fila de `docs/`, tabla de plataformas (`mcp` en
   Deno/Node/Bun, no en Workers/navegador), comandos y recuentos.
2. **[`docs/guia-uso.md`](../guia-uso.md)**: sección de MCP con composición, `serverName`,
   exposición, `readOnlyTools` y límites; receta para un servidor stdio local y uno HTTP.
3. **[`docs/tesis-stroma-rorqual.md`](../tesis-stroma-rorqual.md)**: tabla de puertos
   (`McpStdioPort`), tabla de capacidades (`mcp`) y estado de la etapa 5.
4. **[`docs/stroma-portabilidad.md`](../stroma-portabilidad.md)**: matriz con `mcp` y la precisión
   de «proceso sí, HTTP no»; qué falta para OPFS/R2 no se toca.
5. **[`docs/plugin-first.md`](../plugin-first.md)**: M12 como entrega que sí cumple el reparto
   (protocolo/registro en el núcleo, transporte y política en componentes); P14 y P15 separadas.
6. **[`docs/confianza.md`](../confianza.md)**: un servidor MCP es código de terceros con los
   permisos del harness; la aprobación por llamada y el entorno filtrado son la postura.
7. **[`docs/mejoras-pendientes.md`](../mejoras-pendientes.md)**: estado de M12 con enlace a este
   plan, Q13 respondida y P15 registrada.
8. **[`platforms/README.md`](../../platforms/README.md)**: el puerto `McpStdioPort` y la declaración
   `mcp`.
9. **[`examples/README.md`](../../examples/README.md)**: el smoke de MCP con su servidor de prueba.
10. **[`docs/development-log.md`](../development-log.md)**: sección «Etapa 5 — M12» con las
    decisiones cerradas (`D133+`) y la validación.

## 17. No objetivos

- Implementar un servidor MCP o el ecosistema de recursos.
- Copiar el árbol de paquetes de DSH o su SDK.
- Convertir MCP en una fuente de verdad de la composición: los servidores se declaran en código.
- Reemplazar `shell`/`web`: MCP es otra fuente de tools, no un sustituto de las capacidades locales.
- Un gestor de servidores en runtime, recarga en caliente o descubrimiento por red.
- Persistir el catálogo MCP en el `.jsonl`: es estado de la composición, no del transcript.
