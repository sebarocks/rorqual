# Plan de la Fase 12 — Lanzador y modos de arranque (M15)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Etapa 5 de [`mejoras-pendientes.md`](../mejoras-pendientes.md): **M15** (lanzador y modos de arranque). Diseño cerrado en [`lanzador.md`](../lanzador.md)                                                             |
| Estado       | **Cerrada (M15.0–M15.4).** La suite está en 702 tests, los contratos en 21/22/21, los modos en 11/11/11 y `deno task verify` pasa completo                                                                            |
| Decisiones   | Las preguntas de [`lanzador.md`](../lanzador.md) §16 se responden aquí; las estructurales se registran como **D137–D140** al cerrar cada entrega; la deuda posterior es **P16**                                       |
| Estrategia   | **Selección como dato, registro de modos en código, árbol raíz compartido y driver por host.** El lanzador es host-free; los arneses `@rorqual/harness-*` aportan puertos, driver y bin, y las plataformas no cambian |
| Verificación | `deno task verify` completo, contrato de modos por plataforma, e2e de `repl` y `serve` por host y retirada de los ejemplos duplicados                                                                                 |
| Deuda        | **P16**: TUI/ACP, UI en el mismo origen, token por URL, driver para un host sin proceso, fuente de archivo (M13), bins publicados antes del build npm y estabilización de la salida de `--show`                       |

## 1. Punto de partida

La etapa 5 sigue abierta después de M12. Están cerradas M10 (D130), M10b (D132) y M12 (D133–D136);
lo que queda del orden propuesto es M15, M13, M14 y, al final, M11
([`mejoras-pendientes.md`](../mejoras-pendientes.md#L634)). El backlog es explícito en que M15 no
depende de nada y conviene antes que M13, porque el perfil de M13 es una **fuente de selección** de
este lanzador ([`lanzador.md`](../lanzador.md#L220)).

**Lo que hay hoy.**

- **Quince archivos de ejemplo repetían el mismo árbol raíz** (antes de M15.2):
  `platforms/<runtime>/examples/` tenía `cli.ts`, `http.ts`, `serve.ts`, `web.ts` y `web-assets.ts`
  por plataforma. El árbol repetido era `eventsComponent`, el proveedor de LLM, `toolsProvider`,
  `sessionStoreComponent` y `runManagerComponent`, y solo cambiaban el host, el `cwd`, el filesystem
  y el `serve`. Los nueve de `repl`/`serve` ya se retiraron en M15.2; el árbol vive en
  `launcher/src/compose.ts` y cada host tiene su bin en `hosts/<runtime>/bin.ts`.
- **El modo no tenía nombre.** Un modo era el archivo que se ejecuta; añadir una TUI o ACP eran tres
  archivos nuevos. Hoy el registro vive en código (`repl`, `serve`) y las tareas `example:<host>:*`
  apuntan al bin del arnés.
- **Los puertos ya existen y son reales.** `denoStdin`/`nodeStdin`/`bunStdin`,
  `denoServe`/`nodeServe`/`bunServe` y los tres `SessionFileSystem` están en las plataformas;
  `httpComponent({ serve: null })` ya desactiva el bind y deja solo `httpServer.fetch`
  ([`http.ts:74`](../../rorqual/src/http.ts#L74)), y `cliComponent` ya separa la entrada (`stdin`)
  de la salida (`output`) ([`cli.ts:13`](../../rorqual/src/cli.ts#L13-L17)).
- **El árbol raíz no está factorizado.** `sessionStoreComponent` exige `fileSystem`, `workspace` y,
  opcionalmente, `composition`, `mode`, `containment` y `approvalRules`
  ([`sessions.ts:39`](../../rorqual/src/sessions.ts#L39)); `runManagerComponent` inyecta
  `sessionStore`, `sessionRuns` y `events`; `toolsProvider` y el proveedor de LLM se montan antes
  que el store. Nada de eso está en una pieza compartida.
- **La pureza de host llega solo al núcleo y al harness.** `check:no-host` mira
  `stroma/packages/core` y `rorqual/` ([`deno.json`](../../deno.json)): un paquete nuevo quedaría
  fuera de la comprobación si no se añade.

**Lo que falta para M15.**

1. Un paquete `@rorqual/launcher` con la selección, la gramática, el registro de modos y el ciclo
   `compose`/`driver`.
2. Tres arneses `@rorqual/harness-{deno,node,bun}` con los puertos de su host, el registro, el
   driver y un bin.
3. La sustitución de los quince ejemplos por tres bins, sin perder la prueba de que el harness
   completo se compone en los tres runtimes.
4. El contrato que garantiza que **todos los modos montan** con puertos falsos en cada host.

## 2. Objetivo y límites

**Objetivo.** Que un host arranque Rorqual con un nombre —`repl`, `serve`— a partir de una selección
como dato, sin repetir el árbol raíz por forma de uso y sin que el núcleo conozca el host. La
capacidad es **estructural**: no añade tools, capacidades ni puertos; mueve el punto donde se decide
qué se monta.

**Límites.**

- No se toca el formato de sesión, el agent loop, el registro de tools ni los contratos de
  plataforma. El único cambio aditivo en `@rorqual/harness` es la exportación de la constante del
  directorio de sesiones (M15-16).
- No hay modos nuevos fuera de `repl` y `serve`; `serve --ui` es una opción de `serve`, no un modo.
- No hay perfiles en archivo ni fuente de selección persistida: eso es M13. El tipo
  `SelectionSource` queda abierto.
- No hay TUI, ACP, navegador, Workers ni un driver para un host sin proceso: P16.
- No se sirven cliente y API en el mismo origen, ni se lee el token de la URL: P16.
- No hay bins publicados en npm/JSR en esta fase: los tres se ejecutan desde el repo con su runtime
  (Node con el loader estático) y la declaración `bin` de los manifiestos espera al build de
  [`distribucion.md`](../distribucion.md#L47) y a P10.6.
- El lanzador no importa `platforms/*` ni accede a globals del host (`argv`, `env`, `stdout`,
  señales): todo entra como dato o como puerto.

## 3. Estrategia

| Capa                        | Qué posee en M15                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Núcleo del lanzador         | `Selection`, `SelectionSource`, `Composition<P>`, `Handle`, `Driver`, `RootOptions`, la gramática y `launch`                 |
| Modos                       | `repl` y `serve` (con `--ui`), montan el transporte y, si aplica, el bucle propio                                            |
| Árbol raíz                  | `events`, `llm`, `tools`, `sessionStore`, `runManager`; lo monta el lanzador con los datos de despliegue que aporta el arnés |
| Arneses (`hosts/*`)         | Puertos del host, registro de modos, driver, bin y mapa de assets; dependen de `launcher`, `harness` y `platform-*`          |
| Plataformas (`platforms/*`) | Sin cambios: siguen exportando solo puertos                                                                                  |

**Regla de reparto (D131).** La **forma** de la selección, la gramática, el registro de modos y el
ciclo de vida son núcleo porque son lo que M13 va a reutilizar. Los **puertos** son de plataforma.
La **decisión** de qué composición y qué opciones se montan es del arnés (código del host). El
lanzador no decide política ni conoce capacidades.

**Por qué el árbol raíz vive en el lanzador y no en cada arnés.** Es literalmente el código que hoy
está copiado quince veces; dejarlo en cada arnés trasladaría la copia, no la eliminaría. Lo que no
puede vivir en el lanzador son las **decisiones de despliegue** (proveedor de LLM, tools,
composición de sesión, contención, almacén de reglas): viajan como `RootOptions` construidas en
código por el arnés, nunca leídas de la selección. La regla es la de M13: la composición es código y
la selección solo la elige.

## 4. Contratos propuestos

```ts
// Puertos base: lo que el lanzador necesita de cualquier host.
export interface LauncherPorts {
  readonly sessionFileSystem: SessionFileSystem
  /** `cwd` del host; el lanzador no lo adivina. */
  readonly workspace: string
  /** Salida de líneas del host; el lanzador no escribe en `stdout` por su cuenta. */
  readonly output: (line: string) => void
}

// Una selección es dato versionado: sin rutas, sin módulos, sin plataforma y sin secretos.
export interface Selection {
  readonly v: 1
  readonly mode: string
  /** Opciones del árbol raíz: las comparten todos los modos. */
  readonly root: {
    readonly sessions?: string
    readonly executionMode?: ExecutionMode
  }
  /** Opciones del modo, ya validadas por sus flags. */
  readonly options: Readonly<Record<string, unknown>>
}

/** Valores marcados `secret` por un flag; nunca entran en `Selection` ni en `--show`. */
export type Secrets = Readonly<Record<string, string>>

export interface FlagSpec {
  readonly name: string // "port", sin guiones
  readonly kind: "boolean" | "string" | "number" | "list"
  readonly description: string
  readonly default?: unknown
  readonly secret?: boolean
}

export interface Composition<P extends LauncherPorts> {
  readonly name: string
  readonly description: string
  readonly flags: readonly FlagSpec[]
  /** Nombres de los componentes que el modo monta; es lo que imprime `--show`. */
  readonly components: (options: Readonly<Record<string, unknown>>) => readonly string[]
  /** Valida la combinación de opciones; lanza un error de uso desde `parse`. */
  readonly validate?: (options: Readonly<Record<string, unknown>>, secrets: Secrets) => void
  /** Componentes del modo, montados después del árbol raíz. No bloquea. */
  readonly mount: (
    ctx: Context,
    ports: P,
    options: Readonly<Record<string, unknown>>,
    secrets: Secrets,
  ) => readonly Component[] | Promise<readonly Component[]>
  /** Bucle propio del modo, si lo tiene (`repl`). */
  readonly start?: (ctx: Context, options: Readonly<Record<string, unknown>>) => Promise<void>
}

export interface Handle {
  readonly ctx: Context
  readonly selection: Selection
  /** Copia de `Composition.start`, si existe. */
  readonly start?: () => Promise<void>
  /** Idempotente: retirar dos veces no falla ni vuelve a revertir. */
  stop(): Promise<void>
}

export type Driver = (handle: Handle, signal: AbortSignal) => Promise<void>

/** Datos de despliegue que el arnés aporta en código; no se serializan ni se persisten. */
export interface RootOptions {
  readonly llm: Llm
  readonly tools?: readonly ToolDefinition[]
  readonly events?: {
    readonly onError?: (error: unknown, source: ObserverSource) => void
  }
  /** Composición de cada árbol de sesión. Por defecto `defaultComposition()`. */
  readonly sessionComposition?: Component | readonly Component[]
  readonly containment?: SandboxBackend
  readonly approvalRules?: ApprovalRuleStore
}
```

La resolución de la línea de comandos se separa del montaje para que `--show` y las pruebas no
monten nada:

```ts
export type Parsed =
  | { readonly kind: "selection"; readonly selection: Selection; readonly secrets: Secrets }
  | { readonly kind: "help"; readonly mode?: string }
  | { readonly kind: "version" }
  | { readonly kind: "list-modes" }
  | { readonly kind: "show"; readonly selection: Selection; readonly secrets: Secrets }

export type ModeRegistry<P extends LauncherPorts = LauncherPorts> = ReadonlyMap<
  string,
  Composition<P>
>

export interface LaunchConfig<P extends LauncherPorts> {
  /** Nombre del host para los mensajes: `deno`, `node`, `bun`. */
  readonly host: string
  readonly argv: readonly string[]
  readonly version: string
  readonly ports: P
  readonly root: RootOptions
  readonly registry: ModeRegistry<P>
  readonly driver: Driver
  /** Señal del host: la traduce el arnés, no el lanzador. */
  readonly signal?: AbortSignal
}

export function parse<P extends LauncherPorts>(
  argv: readonly string[],
  registry: ModeRegistry<P>,
): Parsed
export function compose<P extends LauncherPorts>(
  registry: ModeRegistry<P>,
  selection: Selection,
  ports: P,
  root: RootOptions,
  secrets?: Secrets,
): Promise<Handle>
export function launch<P extends LauncherPorts>(config: LaunchConfig<P>): Promise<number>
```

Reglas:

- `compose` monta el árbol raíz, monta la composición del modo y devuelve el `Handle`. **No
  bloquea**: la vida del proceso la decide el driver. Si algo falla a mitad, retira lo montado antes
  de propagar el error.
- `compose` monta el store con `mode` de la selección, el `fileSystem` de los puertos, el
  `workspace` de los puertos, `containment` de `RootOptions` y `approvalRules` de `RootOptions`. Un
  modo de ejecución que promete contención (`read-only`) y no tiene backend falla cerrado, como hoy.
- `launch` = `parse` + render de comandos + `compose` + `driver`; devuelve el código de salida (0
  correcto, 2 uso incorrecto, 1 fallo de composición) y no llama a `exit`.
- `LauncherError` con códigos estables (`usage`, `unknown_mode`, `missing_port`, `unavailable`,
  `invalid_selection`) y `exitCode`; el bin imprime el mensaje y asigna el código.
- Un modo o un puerto ausente falla cerrado con un error que **nombra el modo y el host**.
- El registro es `ModeRegistry<P>` y **se inyecta**; el lanzador nunca enumera modos ni importa un
  arnés. `parse` solo lee nombre, descripción y flags, así que la varianza del `mount` no estorba.

## 5. Selección, gramática y secretos

La selección tiene dos niveles porque el árbol raíz se monta antes que el modo y necesita saber dos
cosas que no son del transporte: el directorio de sesiones y el modo de ejecución. `root` las lleva;
`options` lleva lo del modo (`port`, `token`, `ui`, …). Los flags comunes (`--sessions`,
`--execution-mode`) se aceptan en todos los modos y aterrizan en `root`, así que la gramática de
[`lanzador.md`](../lanzador.md#L144) se conserva sin un nivel de subcomandos.

```text
rorqual repl [--sessions <dir>] [--execution-mode <read-only|workspace-write|full>]
rorqual serve [--hostname <h>] [--port 8787] [--token <t> | --anonymous] [--origins a,b]
              [--no-sse] [--ui] [--ui-port 8788]
              [--sessions <dir>] [--execution-mode <modo>]
rorqual --list-modes
rorqual --show serve
rorqual serve --help
rorqual --help | --version
```

- **Corte en el primer token desconocido.** Antes del modo, el lanzador interpreta `--help`,
  `--version` y `--list-modes`; el primer token que no empieza por `-` es el modo. A partir de ahí
  todo es del modo, que imprime su propio `--help`. Es la regla de DSH
  ([`args.ts`](../../research/deepseek-harness/apps/cli/src/args.ts)) y evita un namespace que crece
  sin control.
- **Los secretos no entran en la selección.** Un flag con `secret: true` (`--token`) se valida, se
  guarda en `Secrets` y se pasa solo al `mount` del modo. `--show` imprime `<redacted>`; un
  `Selection` se puede registrar, comparar y, cuando M13 lo permita, persistir, sin arrastrar una
  credencial.
- **Validación al parsear.** Los valores se convierten a su `kind`, se validan con la lista de
  `FlagSpec` y se rechazan los flags que el modo no declara. Un `--port` no numérico, un
  `--execution-mode` desconocido o `--ui` en `repl` son error de uso (código 2), no composición a
  medias.
- **La selección es JSON serializable.** Se comprueba con `isJsonSerializable` (ya exportado por el
  harness) antes de montar; un `v` distinto de 1 se rechaza con un mensaje que nombra la versión.
- **`--help` y `--version` no montan**; `--list-modes` lista nombre y descripción; `--show` imprime
  la selección validada (secretos redactados), las opciones del modo y `components`, y **no** el
  árbol de sesión —ese lo decide `SessionStoreOptions.composition`—.

## 6. Modos

| Modo         | Componentes                           | Bucle del modo  | Puertos                           |
| ------------ | ------------------------------------- | --------------- | --------------------------------- |
| `repl`       | `cliComponent({ stdin, output })`     | `ctx.cli.run()` | base + `stdin`                    |
| `serve`      | `httpComponent` y `sseComponent`      | —               | base + `serve`                    |
| `serve --ui` | lo anterior más el servidor de assets | —               | base + `serve` + `assets` (M15.3) |

- `web` **no** es un modo: servir el cliente es una opción de `serve`, porque en un host sin socket
  «web» no existe y el cliente ya vive en otro origen ([`lanzador.md`](../lanzador.md#L137)).
- `serve` usa `hostname` `127.0.0.1` y `port` 8787 por defecto; `--port 0` es válido y es lo que
  usan las pruebas para no chocar con un puerto ocupado.
- `--token` y `--anonymous` son excluyentes; con los dos, error de uso. Sin `--token` y sin
  `--anonymous`, el modo genera 32 bytes en hexadecimal con `crypto.getRandomValues`, los imprime
  por `output` y los usa como `authToken`. `httpComponent` sigue fallando cerrado si no hay ninguno
  de los dos caminos: el lanzador no relaja esa garantía.
- `--origins` se parte por comas, se recortan los valores y se descartan los vacíos, como hoy en los
  ejemplos.
- `--no-sse` omite `sseComponent`; el stream `GET /sessions/:id/events` deja de existir y el resto
  de la API sigue.
- `--ui` exige el puerto `assets` del host; sin él, `serve --ui` falla cerrado nombrando el host, no
  monta un cliente vacío. `--ui-port` es 8788 por defecto y `0` pide uno libre; el arnés imprime la
  línea de CORS que el cliente necesita en `RORQUAL_HTTP_ORIGINS`. **No** abre el navegador.
- `repl` monta `cliComponent` con `output` del host y arranca `ctx.cli.run()`; al terminar la
  entrada (EOF) el driver detiene el `Handle`.

## 7. Árbol raíz y datos de despliegue

| Componente               | Qué aporta la selección                                                 | Qué aporta el arnés (`RootOptions`/puertos)                                                        |
| ------------------------ | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `eventsComponent`        | —                                                                       | `events.onError` (opcional)                                                                        |
| proveedor de LLM         | —                                                                       | `llm` ya construido (`openAiCompatibleProvider` o un stub)                                         |
| `toolsProvider`          | —                                                                       | `tools` (por defecto, lista vacía)                                                                 |
| `sessionStoreComponent`  | `root.sessions` (por defecto `.rorqual/sessions`), `root.executionMode` | `ports.workspace`, `ports.sessionFileSystem`, `containment`, `approvalRules`, `sessionComposition` |
| `runManagerComponent`    | —                                                                       | —                                                                                                  |
| `approvalRulesComponent` | —                                                                       | solo si hay `approvalRules`; publica el mismo almacén que el store                                 |
| modo                     | `options` y `secrets`                                                   | `ports` del modo                                                                                   |

- El orden es `events` → `llm` → `tools` → `sessionStore` → `runManager` → modo; es el de los
  ejemplos y el que respeta las dependencias declaradas.
- La composición de sesión por defecto es `defaultComposition()`. Un despliegue que quiera `fs`,
  `shell`, `web`, `mcp` o `approval` pasa su propia lista; el lanzador no decide política.
- **Sin `approval` en la composición de sesión, una tool que declara aprobación se deniega**: es el
  comportamiento actual del registro cuando no hay observador de `tools.pre_execute`
  ([`providers.ts:398`](../../rorqual/src/providers.ts#L398)). El plan lo documenta en vez de
  inventar una política por defecto.
- El default `.rorqual/sessions` se toma de la constante que el harness exporta (M15-16) para no
  duplicar el literal. Con D117, el default pasa a `<home>/sessions` (M13, P16).

## 8. Arneses por host

Cada arnés es un paquete pequeño con la misma forma:

```ts
export interface Harness<P extends LauncherPorts> {
  readonly name: string
  readonly ports: P
  readonly modes: ModeRegistry<P>
  readonly driver: Driver
}

export interface DenoHarnessOptions {
  readonly output?: (line: string) => void
  readonly workspace?: string
}

export function createDenoHarness(options?: DenoHarnessOptions): Harness<LauncherPorts>
```

| Arnés                   | Directorio   | Puertos                                                            | Driver          | Bin                             |
| ----------------------- | ------------ | ------------------------------------------------------------------ | --------------- | ------------------------------- |
| `@rorqual/harness-deno` | `hosts/deno` | `denoSessionFileSystem`, `Deno.cwd()`, `denoStdin`, `denoServe`    | señal de Deno   | `bin.ts` con `deno`             |
| `@rorqual/harness-node` | `hosts/node` | `nodeSessionFileSystem`, `process.cwd()`, `nodeStdin`, `nodeServe` | `process`       | `bin.ts` con el loader del repo |
| `@rorqual/harness-bun`  | `hosts/bun`  | `bunSessionFileSystem`, `process.cwd()`, `bunStdin`, `bunServe`    | `process` (Bun) | `bin.ts` con `bun`              |

- **Dirección.** `hosts/*` dependen de `@rorqual/launcher`, `@rorqual/harness` y su `platform-*`;
  nada depende de `hosts/*`. Las plataformas siguen exportando solo puertos.
- **Registro.** Los arneses empiezan con los modos por defecto del lanzador y pueden añadir los
  suyos; el registro se pasa en código y `--list-modes` lo lee de ahí.
- **Driver.** `repl`: arrancar el bucle y esperar a que termine o a la señal; `serve`: esperar la
  señal y cerrar con `stop()`. El arnés traduce su señal del host a un `AbortSignal`; el lanzador no
  registra señales.
- **Assets.** Cada arnés resuelve su mapa en `hosts/<host>/src/assets.ts`: Deno y Bun importan el
  cliente como texto y Node lo lee con `node:fs/promises` en la primera petición
  ([`assets.ts`](../../hosts/node/src/assets.ts#L1)). El puerto `assets` es
  `(request) => Promise<Response>`.
- **Versión.** `src/version.ts` por arnés; el manifiesto la repite y el script de release de
  [`distribucion.md`](../distribucion.md#L91) comprueba que coincidan. `--version` imprime el nombre
  y la versión, con la forma `rorqual <versión>`.
- **El bin es tres líneas**: construir `RootOptions`, llamar a `launch` y asignar el código de
  salida. No hay lógica de composición en el bin.

## 9. Migración de ejemplos y tareas

Los nueve archivos de `repl`/`serve` se retiraron en M15.2 y los seis del cliente web se retiran en
M15.3, cada vez con su sustituto en la misma entrega:

| Archivo actual                            | Sustituto                                            | Entrega  |
| ----------------------------------------- | ---------------------------------------------------- | -------- |
| `platforms/<host>/examples/cli.ts`        | `<host>/bin.ts` con el modo `repl`                   | M15.2 ✅ |
| `platforms/<host>/examples/http.ts`       | `<host>/bin.ts` con el modo `serve`                  | M15.2 ✅ |
| `platforms/<host>/examples/serve.ts`      | e2e de `serve` en `hosts/<host>/tests/modes.test.ts` | M15.2 ✅ |
| `platforms/<host>/examples/web.ts`        | `bin.ts` con `serve --ui`                            | M15.3 ✅ |
| `platforms/<host>/examples/web-assets.ts` | `<host>/src/assets.ts`, el mismo mapa que hoy        | M15.3 ✅ |

Cambios de tareas y manifiestos:

- `deno.json`: `workspace` gana `./launcher` y `./hosts/*`; `check` cambia los quince ejemplos por
  `launcher/mod.ts`, `hosts/*/mod.ts` y `hosts/*/bin.ts`; `test` gana `launcher/tests`;
  `check:no-host` gana `launcher/mod.ts` y `launcher/src` (los arneses **no** entran: nombran su
  host a propósito). `verify` gana `test:modes:deno`, `test:modes:node` y `test:modes:bun`.
- Tareas `example:*`: `example:<host>:cli` → `example:<host>:repl`; `example:<host>:http` →
  `example:<host>:serve`; `example:<host>:web` → `example:<host>:ui`; `example:<host>` apunta a
  `example:<host>:serve`. Se conservan los nombres de los smokes de `examples/`.
- `tools/node/examples.mjs` y `tools/bun/tsconfig.json`: añaden `@rorqual/launcher` y los tres
  arneses al mapa estático.
- `tools/node/tests.mjs`: añade `launcher/tests` a los directorios que descubre, para que la suite
  del lanzador corra también bajo Node sin tocar `register.mjs`.
- Los smokes existentes (`smoke:http`, `smoke:web`, `smoke:mcp`, …) no se tocan: usan el harness y
  las capacidades, no los ejemplos de plataforma.

## 10. Contrato de modos y pruebas

El contrato de plataforma actual comprueba puertos con `ProbePlatform`
([`contract.ts`](../../tools/platform-contract/contract.ts#L48)). M15 añade un contrato hermano para
los modos:

```ts
export interface ModeProbe<P extends LauncherPorts> {
  readonly host: string
  readonly harness: Harness<P>
  /** Puertos falsos: `sessionFileSystem` en memoria, `serve: null`, `stdin` guionizado. */
  readonly ports: P
  readonly root: RootOptions
}

export function runModesContract<P extends LauncherPorts>(
  probe: ModeProbe<P>,
  register: Register,
): void
```

Qué comprueba, por host:

1. El registro declara `repl` y `serve` y cada uno tiene `components` no vacío.
2. **Todos los modos montan** con los puertos falsos y se detienen: `compose` → `stop()` → `stop()`
   de nuevo (idempotente) sin error.
3. `serve` con `serve: null` no hace bind y `--show serve` imprime la selección sin montar.
4. Un modo inexistente falla con `unknown_mode`; `serve --ui` sin `assets` falla con `missing_port`
   nombrando el host; `repl` sin `stdin` igual.
5. `--token` no aparece en `--show` (`<redacted>`); `--execution-mode` inválido es error de uso.
6. Un `Selection` con `v: 2` se rechaza.

El contrato es el que hereda la prueba de portabilidad que hoy dan los ejemplos: si un host no puede
componer el harness completo, se ve aquí, no en un archivo de ejemplo.

## 11. Entregas

1. **M15.0 — Plan y decisiones.** ✅ Este documento: preguntas de [`lanzador.md`](../lanzador.md)
   §16 respondidas y tabla de decisiones cerrada.
2. **M15.1 — Núcleo del lanzador.** ✅ Paquete `launcher/` con `Selection`, `parse`, `compose`,
   `launch`, `Handle`, `Driver`, los modos `repl` y `serve`, `LauncherError` y 50 pruebas host-free
   con puertos falsos. Solo toca el harness para exportar `DEFAULT_SESSION_DIRECTORY` (M15-16); no
   hay bin todavía.
3. **M15.2 — Arneses, bins y migración.** ✅ Paquetes `hosts/{deno,node,bun}` con
   `createXHarness()`, registro, driver y `bin.ts` de los tres (Node con el loader del repo), tareas
   y manifiestos, retirada de `cli.ts`, `http.ts` y `serve.ts` de los nueve ejemplos afectados,
   contrato `tools/platform-contract/modes.ts` (10 pruebas por host) y e2e de `repl` y `serve`.
4. **M15.3 — `serve --ui`.** ✅ Puerto `assets` por arnés (`hosts/<host>/src/assets.ts`),
   `--ui`/`--ui-port` (incluido `0`), token impreso y línea de CORS; retirada de `web.ts` y del
   servidor de assets de los ejemplos; e2e de un asset servido en los tres hosts.
5. **M15.4 — Documentación y cierre.** ✅ Guías, tesis, portabilidad, distribución, README,
   `platforms/README.md`, backlog y [`lanzador.md`](../lanzador.md) como implementado; **D137–D140**
   y **P16** registradas en el log y `deno task verify` limpio.

La fuente de archivo de M13 no entra: cuando M13 cierre, será una `SelectionSource` más y no se toca
el núcleo ([`lanzador.md`](../lanzador.md#L237)).

## 12. Pruebas previstas

- **Gramática.** `--help`, `--version`, `--list-modes`; `--show` de un modo; corte en el primer
  token desconocido; flag desconocido del modo; `--port` no numérico; `--execution-mode` inválido;
  `--ui` en `repl`; `--token` y `--anonymous` juntos.
- **Selección.** `v` correcta, `v` desconocida, JSON serializable, `root` con `sessions` y
  `executionMode`, secretos fuera del `Selection` y redactados en `--show`.
- **Ciclo.** `compose` monta en orden y devuelve el `Handle`; el modo monta después del árbol raíz;
  un `mount` que falla retira lo anterior; `stop()` idempotente; `start` opcional.
- **Fallos cerrados.** Modo ausente (`unknown_mode`), `repl` sin `stdin` y `serve --ui` sin `assets`
  (`missing_port`, con host en el mensaje); `read-only` sin backend de contención.
- **Token.** `serve` sin `--token` ni `--anonymous` genera uno, lo imprime y exige ese `Bearer`; con
  `--anonymous` no autentica; con los dos flags hay error de uso.
- **`repl`.** Un guion por `stdin` que crea una sesión, envía un mensaje y sale; el bucle termina y
  `stop()` cierra. Un observador que falla no interrumpe la sesión.
- **`serve`.** `/health`, crear sesión, enviar mensaje y ver el desenlace por SSE; `--no-sse` sin
  `GET /sessions/:id/events`; token generado impreso y aceptado; `--origins` con CORS y preflight;
  `--port 0` informa el puerto real.
- **`serve --ui`.** Un asset servido con su tipo, la ruta desconocida `404` y la línea de CORS.

**M15.3 implementada.** Cada arnés monta su mapa de assets y el e2e levanta API y cliente en dos
puertos efímeros, comprueba `/health` y sirve `index.html`; el contrato de modos pasa a 11 pruebas
por host.

- **Contrato de modos.** Todos los modos montan con puertos falsos; `stop` idempotente; los fallos
  cerrados del §10.
- **Suites.** `launcher/tests` en Deno y en Node; `test:modes:{deno,node,bun}`; `deno task verify`
  completo; `deno lint` y `deno fmt` limpios.

**M15.1 implementada.** 50 pruebas en `launcher/tests`: gramática y secretos, ciclo de composición,
fallos cerrados por puerto, `repl` con `stdin` guionizado y `serve` con `serve: null`, con un
`serve` falso, con token generado y con `--ui` servido desde el puerto `assets`.

## 13. Decisiones

| ID     | Pregunta                                           | Opciones                                                    | Recomendación                                                                                                                                            | Bloquea |
| ------ | -------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| M15-1  | ¿Paquete nuevo o dentro del harness?               | `@rorqual/launcher`; módulo dentro de `@rorqual/harness`    | **Paquete nuevo** en `launcher/`: es arranque, no una capacidad; el harness no crece y `check:no-host` lo cubre                                          | M15.1   |
| M15-2  | ¿Quién monta el árbol raíz?                        | Cada arnés; el lanzador                                     | **El lanzador**, con `RootOptions` construidas en código por el arnés; los modos solo añaden transporte                                                  | M15.1   |
| M15-3  | ¿Qué son los puertos del lanzador?                 | Un `Ports` universal; base + modo                           | **Base** `{ sessionFileSystem, workspace, output }` y `stdin`/`serve`/`assets` opcionales por modo; ausente, falla cerrado con el host                   | M15.1   |
| M15-4  | ¿La selección tiene un nivel o dos?                | Plana (`mode` + `options`); dos niveles                     | **Dos niveles**: `root` (sesiones y modo de ejecución) y `options` (transporte), porque el árbol raíz se monta antes que el modo                         | M15.1   |
| M15-5  | ¿Los secretos viajan en la selección?              | Sí, como opción; canal aparte                               | **Canal aparte** (`Secrets` solo al `mount`): la selección se puede registrar y persistir, y `--show` redacta                                            | M15.1   |
| M15-6  | ¿Gramática de subcomandos?                         | Namespace anidado; corte en el primer token desconocido     | **Corte**; el modo imprime su `--help` y los flags comunes se aceptan en todos                                                                           | M15.1   |
| M15-7  | ¿`web` es un modo?                                 | Modo propio; opción de `serve`                              | **Opción `--ui`** de `serve`: en un host sin socket «web» no existe y el cliente ya es otro origen                                                       | M15.3   |
| M15-8  | ¿Qué pasa si `serve` no recibe token?              | Falla cerrado; genera e imprime uno                         | **Genera 32 bytes hex** y los imprime; `--anonymous` queda para desarrollo; `httpComponent` sigue fallando cerrado sin ninguno                           | M15.1   |
| M15-9  | ¿Los bins salen antes del build npm?               | Sí, desde el fuente; no, tras P10.6                         | **No se publica ninguno**: los tres corren desde el repo; la declaración `bin` espera al `dist` de [`distribucion.md`](../distribucion.md#L47) y a P10.6 | M15.2   |
| M15-10 | ¿Dónde viven los arneses?                          | Dentro de `platforms/`; directorio nuevo `hosts/`           | **`hosts/{deno,node,bun}`**: un arnés depende de la plataforma; meterlo en `platforms/` invertiría la dirección                                          | M15.2   |
| M15-11 | ¿Se retiran los ejemplos de plataforma?            | Se conservan como smokes; se retiran                        | **Se retiran** en la misma entrega que los bins; los smokes de `examples/` se quedan y la portabilidad se muda al contrato de modos                      | M15.2   |
| M15-12 | ¿`--sessions` llega ya a D117?                     | `<home>/sessions`; default actual                           | **Default actual** `.rorqual/sessions`; el home llega con M13/D117 y entonces cambia el default                                                          | M15.1   |
| M15-13 | ¿Qué promete `--show`?                             | El árbol de sesión; la selección y los componentes del modo | **Selección validada + `components`**: el árbol lo decide la composición de sesión y no se promete                                                       | M15.1   |
| M15-14 | ¿Dónde está el driver?                             | En el lanzador; en el host                                  | **Tipo en el lanzador, implementación en el arnés**: el lanzador no registra señales ni conoce el proceso                                                | M15.1   |
| M15-15 | ¿Dónde se prueba que todos los modos montan?       | Tests de cada arnés; contrato compartido                    | **`tools/platform-contract/modes.ts`** que cada host registra; es la prueba de portabilidad que hoy dan los ejemplos                                     | M15.2   |
| M15-16 | ¿Se duplica el default del directorio de sesiones? | Duplicar el literal; exportarlo del harness                 | **Exportar `DEFAULT_SESSION_DIRECTORY`** desde el harness: cambio aditivo de una línea, evita dos literales en dos paquetes                              | M15.1   |
| M15-17 | ¿De dónde sale `--version`?                        | Import attributes del manifiesto; constante por arnés       | **`src/version.ts` por arnés**, con el manifiesto repitiendo la versión; el release de [`distribucion.md`](../distribucion.md#L91) comprueba igualdad    | M15.2   |
| M15-18 | ¿Qué devuelve `launch`?                            | Lanza siempre; devuelve código                              | **Devuelve código** (0/1/2) y no llama a `exit`; el bin lo asigna                                                                                        | M15.1   |
| M15-19 | ¿El bin traduce el entorno heredado?               | Solo flags; traducir `RORQUAL_HTTP_*`                       | **Traduce** `RORQUAL_HTTP_TOKEN`, `RORQUAL_HTTP_ORIGINS` y `RORQUAL_HTTP_PORT` a flags de `serve` si no se pasaron; el lanzador no lee entorno           | M15.2   |

## 14. Riesgos y límites

- **Duplicación durante la migración.** Mientras conviven ejemplos y bins hay dos formas de
  arrancar; la retirada va en la misma entrega que el contrato que la sustituye.
- **El nombre.** `entrypoint`, «lanzador» y «arnés» son tres términos para tres cosas; usarlos mal
  convierte el documento en el problema que evita.
- **`--show` como promesa.** Lista los componentes del modo, no el árbol de sesión; decirlo es parte
  del contrato, no una nota al pie.
- **Tres bins, tres manifiestos.** Es el precio de tres runtimes, no del lanzador; el bin no lleva
  lógica de composición.
- **El bin de Node puede quedar esperando.** Hasta P10.6, Node solo arranca desde el repo con el
  loader; la documentación no debe prometer `npm install`.
- **El token en la salida.** Generar e imprimir el token es cómodo y deja la credencial en la
  terminal y en el historial del shell; `--anonymous` no lo cambia, solo lo evita. No se imprime en
  `--show`, pero la disciplina de rotación sigue siendo del operador.
- **`read-only` sin sandbox.** `serve --execution-mode read-only` sin `containment` falla cerrado en
  el store; un e2e que olvide pasarlo descubrirá el fallo, no un modo degradado.
- **Cobertura de `check:no-host`.** Si el lanzador no se añade a la tarea, la pureza de host se
  pierde en el paquete más nuevo; es una línea y va en M15.1.
- **Assets por host.** Deno y Bun importan texto; Node lee al arrancar. El puerto `assets` unifica
  la forma, no la implementación; el mapa sigue siendo por host.
- **Superficie pública nueva.** `@rorqual/launcher` y `@rorqual/harness-*` son API publicada y
  añaden semver propio en la familia; la versión única se comprueba en el release.
- **Windows.** Las señales no se comportan igual en los tres hosts; el driver espera un
  `AbortSignal`, así que el problema queda en cada arnés y no en el núcleo.

## 15. Deuda nueva (P16)

TUI y ACP como modos futuros; driver para un host sin proceso (bindings, `fetch` exportado); servir
cliente y API en el mismo origen; token desde la URL o un almacén seguro en el cliente; perfil como
fuente de archivo (M13); estabilizar la salida de `--help`/`--show` como contrato si un consumidor
la usa; bins publicados y el campo `bin` en los manifiestos cuando exista el build npm; unificar el
default de sesiones con el home de D117 (M13); e2e de `serve --ui` en Windows.

## 16. Documentación a corregir

1. [`README.md`](../../README.md): tabla de comandos (`example:*` → modos), filas de `launcher/` y
   `hosts/`, recuentos y enlace a este plan.
2. [`docs/guia-uso.md`](../guia-uso.md): modos, gramática, token generado, `serve --ui` y la nota de
   que los ejemplos por plataforma ya no existen.
3. [`docs/guia-node.md`](../guia-node.md) y [`docs/guia-bun.md`](../guia-bun.md): arranque por el
   arnés y el loader del workspace hasta P10.6.
4. [`examples/README.md`](../../examples/README.md): las formas de uso pasan a ser modos del bin;
   los smokes se quedan.
5. [`platforms/README.md`](../../platforms/README.md): `@rorqual/harness-*` deja de estar reservado
   y pasa a existir, con su dirección de dependencia.
6. [`docs/tesis-stroma-rorqual.md`](../tesis-stroma-rorqual.md): estado de M15, etapa 5 y tabla de
   plataformas; el lanzador no es una capacidad.
7. [`docs/stroma-portabilidad.md`](../stroma-portabilidad.md): la portabilidad del arranque se
   demuestra con el contrato de modos, no con ejemplos.
8. [`docs/mejoras-pendientes.md`](../mejoras-pendientes.md): M15 implementada, §8 y §10
   actualizados.
9. [`docs/lanzador.md`](../lanzador.md): estado «implementado» y preguntas §16 resueltas con enlace
   a este plan.
10. [`docs/distribucion.md`](../distribucion.md): el `bin` de Node y Bun queda atado a P10.6.
11. [`docs/development-log.md`](../development-log.md): sección «Etapa 5 — M15» con **D137–D140**,
    P16 y la validación.

## 17. No objetivos

- TUI, ACP, navegador, Workers, WinterJS o QuickJS como modos.
- Perfiles en archivo y selección persistida (M13).
- Servir cliente y API en el mismo origen; abrir el navegador al arrancar.
- Token por URL o por variable leída por el lanzador: el token entra por flag o lo genera el modo.
- Detección de plataforma por globals; `import` dinámico de `platforms/*`.
- Un registro de modos en runtime, YAML o recarga en caliente.
- Duplicar en el lanzador la política de `approval`, `fs` o contención: se montan por composición.
- Un `--show` que prometa el árbol de sesión o el contenido de una sesión concreta.

## 18. Preguntas abiertas

1. ~~¿`serve --ui` reutiliza el mapa de assets de cada arnés o mueve el cliente a un paquete
   `@rorqual/web-assets`?~~ **Resuelto en M15.3**: el mapa vive en `hosts/<host>/src/assets.ts`;
   Deno y Bun usan imports de texto y Node lee al primer uso. Un paquete compartido obligaría a un
   build para Node y no ahorra las dos implementaciones.
2. ¿El `bin` de Deno se declara en `deno.json` en M15.2 o espera a que la publicación de JSR lo
   soporte? M15.2 entrega `bin.ts` y la tarea; el manifiesto queda para P16.
3. ¿`repl` necesita historial persistente o entrada multínea? Hoy es una línea por turno; si se
   cambia, será con su decisión y su deuda.
4. ¿La salida de `--help` y `--show` es presentación o contrato? Se mantiene como presentación hasta
   que un consumidor la use (P16).
5. ¿El arnés de Bun reutiliza el de Node cuando `platform-bun` reexporta `platform-node`? Se decide
   en M15.2; el puerto es el mismo y el driver de Bun puede diferir.
