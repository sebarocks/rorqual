# El lanzador: modos de arranque y selección

> **Histórico.** Diseño implementado en M15. Se conserva como registro; el estado vigente y las
> decisiones están en [`../development-log.md`](../development-log.md) y
> [`../decisiones.md`](../decisiones.md).

| Campo            | Valor                                                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Estado           | **Implementado (M15.1–M15.3) y modo `ask` (extensión de M15).**                                                                |
| Plan             | [`fase-12-plan.md`](fase-12-plan.md): entregas M15.0–M15.4, decisiones M15-1–M15-19.                                   |
| Implementación   | `@rorqual/launcher` (`launcher/`), arneses en `hosts/{deno,node,bun}` y contrato en `tools/platform-contract/modes.ts`.        |
| Ficha            | M15 de [`mejoras-pendientes.md`](mejoras-pendientes.md). Precede a M13 y no la bloquea.                                        |
| Ámbito           | Modos, gramática de la línea de comandos, selección, driver por host y empaquetado por plataforma.                             |
| Contratos nuevos | `Selection`, `SelectionSource`, `Composition<P>`, `Handle`, `Driver`, `TerminalPort` (harness) y `start(ctx, options, ports)`. |
| No toca          | `@stroma/core`; al harness solo le añade el contrato `TerminalPort`.                                                           |
| Diseño hermano   | [`modelo-extensiones.md`](../modelo-extensiones.md): el perfil de M13 es una **fuente de selección** de este lanzador.            |

## 1. Propósito

Dar un nombre y un lugar a «arrancar Rorqual como X»: `acp`, `ask`, `profile`, `repl`, `serve`,
`web-basic`, `web-a2ui` y mañana `tui` o `acp`. Hoy cada forma de uso es un archivo por plataforma
que repite el mismo árbol raíz; añadir una forma significa escribir tres archivos y mantenerlos
alineados. El lanzador concentra esa repetición, deja los modos como datos de un registro **en
código** y deja la plataforma como lo único que cambia por host.

No es un rediseño del harness: no añade capacidades. Los puertos opcionales `write` —marcador de
entrada de `repl`— y `output.write` —trozos del texto en vuelo, M17— son de superficie, no de
modelo. Es el punto donde se enchufan M13 (el perfil como fuente de selección) y M14 (artefactos de
perfil).

## 2. Lo que había antes de M15

El diagnóstico que justificó el lanzador: cada forma de uso estaba en
`platforms/<runtime>/examples/` y repetía, en todos los casos, el mismo árbol raíz:
`eventsComponent`, el proveedor de LLM, `toolsProvider`, `sessionStoreComponent`,
`runManagerComponent`. Lo que cambiaba entre archivos era el transporte y la espera:

| Forma    | Transporte                                            | Espera          | Puertos                                |
| -------- | ----------------------------------------------------- | --------------- | -------------------------------------- |
| CLI      | `cliComponent`                                        | `ctx.cli.run()` | `stdin`, `sessionFileSystem`           |
| HTTP/SSE | `httpComponent` + `sseComponent`                      | una señal       | `serve`, `sessionFileSystem`           |
| Web      | `httpComponent` + `sseComponent` + servidor de assets | una señal       | `serve`, `sessionFileSystem`, `assets` |

Tres consecuencias:

1. Cada forma repite el árbol raíz una vez por plataforma: tres copias hoy, cuatro si se añade un
   runtime.
2. El modo no tiene nombre: es el archivo que se ejecuta.
3. Añadir una TUI o ACP hoy exige tres archivos nuevos, no un registro.

## 3. Nombre

`entrypoint` ya nombra el archivo del host que arranca —los ejemplos de hoy, los bins de mañana—. El
**lanzador** es la pieza compartida que resuelve la selección y compone. En código:
`@rorqual/launcher`; en prosa: «el lanzador».

No se llama «CLI» a propósito: un host sin proceso no tiene binario, y el transporte es un modo, no
la pieza. Un host puede traer bin (Deno, Node, Bun) o no traerlo (navegador, workerd); el lanzador
es el mismo.

| Término         | Qué es                                                                                 |
| --------------- | -------------------------------------------------------------------------------------- |
| **Lanzador**    | Pieza host-free que resuelve la selección y compone; el cierre lo decide el driver.    |
| **Entrypoint**  | Archivo del host que arranca: aporta puertos, registro y driver; hoy son los ejemplos. |
| **Modo**        | Nombre registrado en código (`repl`, `serve`) más sus opciones.                        |
| **Composición** | Función en código que devuelve componentes; es la fuente de verdad (R1 de M13).        |
| **Driver**      | Lo que hace el host después de componer: esperar una señal, exportar `fetch`, …        |
| **Arnés**       | `@rorqual/harness-<host>`: puertos + registro de modos + driver, y bin si lo hay.      |

## 4. Capas

```text
@rorqual/launcher              host-free
  selection ──► compose(registry, selection, ports) ──► handle
  driver(handle)               ← lo aporta el host

@rorqual/harness-<host>        dependen del lanzador y de su plataforma
  ports, registro de modos, driver y, si el host tiene proceso, bin

@rorqual/platform-<host>       puertos puros; no conoce modos ni composiciones
```

La dirección de [`platforms/README.md`](../../platforms/README.md#la-regla) no cambia: las plataformas
siguen exportando solo puertos y el arnés es quien compone. `@rorqual/harness-*` es el nombre que
[`platforms/README.md`](../../platforms/README.md#nombres) ya tenía reservado para esto.

## 5. Las piezas

```ts
// Una selección es dato: sin rutas, sin módulos y sin plataforma.
export interface Selection {
  readonly v: 1
  readonly mode: string
  readonly options: Readonly<Record<string, unknown>>
}

// De dónde sale la selección. Hoy argv; con M13, un archivo; en un host sin proceso, bindings.
export type SelectionSource = (
  argv: readonly string[],
  environ: Readonly<Record<string, string | undefined>>,
) => Selection

export interface Composition<P extends object> {
  readonly name: string
  readonly description: string
  readonly flags: readonly FlagSpec[]
  /** Componentes del modo, montados después del árbol raíz. */
  mount(ctx: Context, ports: P, options: Selection["options"]): readonly Component[]
  /** Bucle propio del modo, si lo tiene (`repl`); un one-shot (`ask`) usa los puertos. */
  start?(ctx: Context, options: Selection["options"], ports: P): Promise<void>
}

export interface Handle {
  readonly ctx: Context
  /** Bucle propio del modo, si lo tiene (`repl`); `compose` lo copia de la composición. */
  readonly start?: () => Promise<void>
  stop(): Promise<void>
}

export type Driver = (handle: Handle, signal: AbortSignal) => Promise<void>
```

Reglas:

- `compose(registry, selection, ports)` monta el árbol raíz (`events`, `llm`, `tools`,
  `sessionStore`, `runManager`), monta la composición del modo y devuelve el `Handle`. **No
  bloquea**: la vida del proceso la decide el driver.
- El driver ejecuta `handle.start` si existe y mantiene el host vivo según su naturaleza: una señal,
  un `fetch` exportado, el ciclo de la página.
- El registro es `ReadonlyMap<string, Composition<P>>` y **se inyecta**; el lanzador nunca enumera
  modos.
- Un modo o un puerto ausente falla cerrado con un error que nombra el modo y el host.
- Las opciones de la selección son **JSON serializables** y se validan al montar con el mismo
  validador que el flag (R4 de M13).
- La selección **no** lleva `platform`: el host es el binario o el entrypoint, nunca un dato.

**Nota de implementación (M15.1).** El código difiere del boceto en tres puntos, todos reflejados en
[`fase-12-plan.md`](fase-12-plan.md) §4: `Composition.components` es una función de las
opciones (para que `--show` refleje `--no-sse`), `Composition.validate` permite que una combinación
inválida falle como error de uso en `parse`, y `compose` recibe los `secrets` que `parse` separó de
la selección. `Harness<P>` y `signalDriver` viven también en el lanzador (M15.2).

## 6. Modos

| Modo      | Componentes                                                        | Bucle del modo               | Driver           | Puertos                                                                         |
| ----------- | -------------------------------------------------------------- | ---------------------------- | ---------------- | ------------------------------------------------------------------------------- |
| `acp`     | `acp.server`                                                       | `ctx.acp.run()`              | esperar la señal | `stdin`, `output`, `diagnostics`, `pathPort` y `sessionFileSystem` (M21)        |
| `ask`     | ninguno                                                            | `terminal.ask` + `llm`       | esperar la señal | `terminal`, `sessionFileSystem`                                                 |
| `profile` | ninguno                                                            | `terminal.ask` + instalación | esperar la señal | `terminal`, `extensionStore`, `sessionFileSystem`                               |
| `repl`    | `coreCommandsComponent` + `cliComponent`                           | `ctx.cli.run()`              | esperar la señal | `stdin`, `write`, `output.write` y `terminal` (opcionales), `sessionFileSystem` |
| `serve`   | carrier, superficies y admisión (M18)                              | —                            | esperar la señal | `serve`, `sessionFileSystem`                                                    |
| `web-basic` | lo anterior + assets, enlace de lanzamiento e identidad cookie | —                            | esperar la señal | `serve`, `assets`, `sessionFileSystem`                                          |
| `web-a2ui`  | lo anterior + cliente A2UI, redirección a `/a2ui/` y catálogo  | —                            | esperar la señal | `serve`, `assets`, `sessionFileSystem`                                          |

`acp` es el único modo que **reclama `output` de forma exclusiva**: `stdout` es el canal JSON-RPC
del editor y cualquier línea humana lo rompería. Por eso el lanzador informa sus propios fallos por
`diagnostics` —que cae en `output` cuando el host no lo aporta, así que los demás modos no cambian—
y `acp` no monta `cli` ni `presenter`. Las presentaciones que el usuario pide (`--help`, `--show`)
siguen por `output` en todos los modos. Ver [`modo-acp.md`](../modo-acp.md) §4.4 y §5.

En `repl`, el puerto `write` es opcional: un host interactivo lo aporta para pintar el marcador de
entrada sin salto de línea; con la entrada o la salida redirigidas no se pasa y la CLI no pinta
prompt, así que un pipe no recibe marcadores. El mismo host adjunta `output.write` a la salida para
los trozos del texto en vuelo (`run.delta`); sin él la CLI ignora los deltas y la respuesta se pinta
entera, así que la salida de una tubería no cambia (M17). El host que tiene terminal lo aporta
también: `interactive` decide el color ANSI y `columns` queda disponible para el formato por ancho;
sin terminal, o sin TTY, la presentación es texto plano (M17.3) y las tools conservan sus líneas de
siempre (`Tool call:`/`Tool result:`) en lugar del formato por tool (M17.4, D178).

`web-basic` **sí** es un modo desde **D179** (M18): es la composición hermana de `serve` sobre el
mismo catálogo de plugins. Revierte la decisión anterior —«servir el cliente es una opción de
`serve`»— porque el cliente pasó a vivir en el mismo origen que la API: con `assetsUiComponent` en
el asiento fallback desaparecen la opción `--ui`, el segundo puerto y la allowlist de orígenes del
producto. El modo `web-basic` monta identidad por cookie y el enlace de lanzamiento
`GET /auth/launch`; `serve` conserva el bearer. Ver [`modo-serve.md`](../modo-serve.md) §8.

El corte provisional de `web-basic` se cerró en **M19** (D181): el cliente es de dos paneles y de
mismo origen, el catálogo de assets es uno solo para los tres arneses y la CSP no abre destinos
externos. Lo que el lanzador fija es el modo y sus puertos, no la forma interna que hoy los cumple.

`ask` es un modo **one-shot**: no declara flags, abre el prompt del puerto `terminal`, lee una
línea, llama al LLM con `tools: []` y escribe la respuesta. No monta agente, prompt durable ni
tools, y no crea sesión; el árbol raíz sigue montando el store, que asegura el directorio de
sesiones. La pregunta no viaja en la selección, así que `--show ask` y `--help ask` no necesitan una
entrada.

`profile` es el otro modo **one-shot** (M14.7–M14.9): no monta componentes ni sesión. Con
`--install` lee un manifiesto (`id`, `purpose`, `inject`, `provide`, `source`), calcula el `id@hash`
y pregunta por el terminal; solo con `y`/`yes` escribe el módulo, el `install` del índice del perfil
y la aprobación durable (D150). Con `--remove <id>` anexa el `remove` y conserva el módulo hasta que
ninguna sesión abierta lo monte; no pide la aprobación de instalación. `--install` y `--remove` son
mutuamente excluyentes. El perfil destino es la procedencia de `--profile`, así que `start` recibe
la `Selection`; sin `--profile` falla con error de uso. No hay `--yes`.

El contrato `TerminalPort` vive en `@rorqual/harness`, no en el lanzador: las plataformas lo
implementan sin depender del lanzador. Expone `interactive`, `columns`, `ask` y una allowlist de
hechos (`os`, `arch`, `shell`, `term`, `locale`); el host decide qué nombres conoce y no hay volcado
de entorno. Quedan fuera de esta entrega el listado de archivos con `fs` y la salida ANSI generada
por el modelo.

El árbol raíz conserva `calculateTool()` para `repl` y `serve`; `ask` no lo ve porque su petición
lleva `tools: []`. La garantía es la lista vacía, no un filtro del registro.

## 7. Línea de comandos

```text
rorqual ask
rorqual --profile <nombre> profile --install <manifiesto.json>
rorqual --profile <nombre> profile --remove <id>
rorqual repl [--sessions <dir>] [--execution-mode <read-only|workspace-write|full>]
rorqual serve [--port 8787] [--token <t>] [--anonymous] [--origins a,b] [--no-sse]
rorqual web-basic [--port 8787] [--token <t>] [--anonymous] [--no-sse]
rorqual web-a2ui [--port 8787] [--token <t>] [--anonymous] [--no-sse]
rorqual --list-modes
rorqual --show serve
rorqual --help | --version
```

`--verbose` es un flag de la raíz y vale en cualquier modo: enciende la línea de auditoría del
transporte de proveedores (`llm: ruta=… origen=… modelo=… estado=…`) para diagnosticar problemas de
API. Sin el flag esa línea no se imprime y la salida del modo queda limpia.

El lanzador interpreta **solo hasta el primer token que no reconoce**; a partir de ahí, todo es del
modo, que imprime su propio `--help`. Es la regla de DSH y evita dos males: un namespace de
subcomandos que crece sin control y un `--help` que no sabe de qué modo habla.

`--show <modo>` imprime la selección validada y el **cierre** que montaría, sin montar nada: los
nodos del árbol de sesión en orden de montaje, con sus claves, y la huella del plan (D218). `--json`
da lo mismo como dato para una máquina. Con la composición en nodos (A1) deja de ser una promesa
parcial: lo que imprime es el árbol que se monta, ni más ni menos.

La línea `contención:` publica el veredicto del probe del host para el modo pedido:
`contención: workspace-write (full, backend bwrap)` cuando el sandbox se puede aplicar, y
`contención: workspace-write no disponible · <motivo>` cuando no. Usa el mismo `resolveContainment`
que el alta de sesión, así que no promete un grado que el store rechazaría; si el modo no está
disponible, `--show` lo describe igual y el arranque falla cerrado con la acción
(`--execution-mode full`).

Los datos de despliegue (`RootOptionsSource`) pueden ser una función **asíncrona** del layout: el
probe de contención es I/O y se resuelve solo cuando el arranque necesita el árbol —`--show` o
montar—, nunca en `--help`, `--version` o `--list-modes`. Los hosts de la Fase 16 lo usan para
aportar `containment` y `containmentVerdict`.

## 8. Arranque de `serve`, `web-basic` y `web-a2ui`

- El carrier **falla cerrado** sin identidad: `serve` sin `--token` genera 32 bytes en hexadecimal y
  los imprime; `web-basic` genera un token por arranque y **no lo imprime**: imprime un enlace de
  lanzamiento de un solo uso. `--anonymous` queda para desarrollo y exige loopback; el fence se
  monta siempre. El bin traduce `RORQUAL_HTTP_TOKEN`, `RORQUAL_HTTP_ORIGINS` y `RORQUAL_HTTP_PORT` a
  flags **solo en `serve`**; en `web-basic` no los lee, así que genera el token si falta `--token`.
- La composición declara el `pipeline` (`trust`, `identity`, `access`, `limits`, `observe`) y monta
  los interceptores antes que el carrier; un eslabón del pipeline sin interceptor montado no
  arranca.
- `web-basic` sirve cliente y API en el **mismo origen** con `assetsUiComponent` en el asiento
  fallback, así que no hay segundo puerto ni CORS del producto. La retirada de `--ui`/`--ui-port`
  cerró P21.
- `web-a2ui` reutiliza ese carrier y sirve su cliente en `/a2ui/`; la raíz redirige al shell y el
  catálogo se publica en `/a2ui/catalog.json` (D289, D290). Su perfil implícito es `a2ui`, que
  registra la tool `render_ui` y la composición homónima (D293).
- Con `--profile`, `serve`, `web-basic` y `web-a2ui` montan además la **superficie del perfil**
  (M20, D182): el host de los artefactos con `mount: "profile"`, después del carrier y una sola vez
  por proceso. Sin perfil seleccionado no se monta y el modo arranca como antes.
- El flujo de lanzamiento está implementado (M19): el bin imprime
  `http://<bind>:<puerto>/auth/launch?t=…`, la ruta deja la cookie `HttpOnly` y redirige a `/`; el
  enlace es de un solo uso y reiniciar emite otro. `POST /auth/exchange` sigue disponible para
  clientes de script.

## 9. Costuras abiertas

Las filas con coste entran en las entregas 1 y 2; las de coste cero son decisiones que se respetan
desde el principio. Son las formas que se eligen hoy para que un host sin socket, sin proceso o sin
`argv` no obligue a reescribir el arranque.

| Costura                                         | Qué implica hoy                         | Coste       | Si se omite                                              |
| ----------------------------------------------- | --------------------------------------- | ----------- | -------------------------------------------------------- |
| `compose()` devuelve `Handle`; driver aparte    | `launch` = `compose` + driver           | ~10 líneas  | el arranque asume «montar y bloquear» y hay que partirlo |
| El registro de modos se inyecta                 | `createXHarness()` → `{ ports, modes }` | 1 parámetro | el lanzador enumera modos y cada host lo toca            |
| `Composition<P>` genérico sobre los puertos     | `P` es el tipo de puertos del host      | tipos       | un `Ports` universal obliga a stubs de `serve`/`fs`      |
| La selección es dato versionado                 | `Selection { v, mode, options }`        | bajo        | M13 inventa otro modelo y hay dos                        |
| La selección tiene fuente                       | `resolveFromArgv`                       | 1 firma     | `argv` cableado; workerd y QuickJS no tienen `argv`      |
| `serve: null` como camino soportado             | ya existe y está probado                | cero        | no se puede montar el transporte sin bind                |
| `check:no-host` cubre el lanzador               | una línea en la tarea                   | cero        | el núcleo deja de ser bundleable para hosts sin Node     |
| El `bin` vive en `harness-*`, no en el lanzador | decisión de empaquetado                 | cero        | un host sin proceso hereda un bin inútil                 |
| `web-basic` como composición hermana de `serve` | un modo más en el registro              | cero        | `--ui`, segundo puerto y CORS del producto (P21)         |
| La selección no lleva `platform`                | no hacerlo                              | cero        | import dinámico de `platform-*`                          |

El detalle que importa: `carrierComponent({ serve: null })` desactiva el bind y deja solo
`http.read` ([`http-carrier.ts`](../../rorqual/src/http-carrier.ts)); un host por petición monta el
mismo transporte y despacha desde su propio `fetch`. No hace falta puerto nuevo para eso.

## 10. Invariantes

1. El lanzador y las composiciones no nombran un host; `check:no-host` los cubre.
2. El lanzador no accede a globals del host (`argv`, `env`, `stdout`, señales): se los pasan.
3. Un modo no disponible falla cerrado y nombra el host.
4. Las opciones de una selección son JSON serializables y se validan al montar (R4 de M13).
5. La selección no contiene rutas ni módulos (R2/I4 de
   [`modelo-extensiones.md`](../modelo-extensiones.md)).
6. El registro vive en código; un modo nuevo es una entrada con `mount` y, si tiene bucle propio,
   `start`.
7. `platforms/*` sigue exportando solo puertos; el arnés es quien compone.
8. `start` recibe los puertos del host; un modo one-shot no inventa un servicio para su entrada y su
   salida.

## 11. Pruebas

- Núcleo del lanzador, host-free: gramática (corte en el primer token desconocido), `--show`,
  validación de opciones, modo ausente falla cerrado, `stop()` idempotente.
- Contrato por plataforma: cada arnés declara sus modos y el contrato comprueba que **todos montan**
  con puertos falsos, incluido `ask` con un terminal guionizado. Es la prueba de portabilidad que
  hoy dan los ejemplos.
- Un e2e por modo contra el arnés real: `repl` con `stdin` de un guion; `serve` con `/health` y un
  run; `web-basic` con el cliente y el canje por cookie. `ask` se cubre en la suite del lanzador
  (pregunta, respuesta, EOF, línea vacía y puerto ausente) y en el contrato de modos. `profile` se
  cubre con un store falso: instala con `y`, la negativa no escribe y sin `--profile` falla con
  código de uso.
- Al retirar los ejemplos, la prueba de portabilidad **se muda**, no se pierde: el contrato del
  arnés por plataforma pasa a ser el que demuestra que el harness completo se compone.

## 12. Relación con M13 y M14

- **M13 está implementada** (D141–D146, [`fase-13-plan.md`](fase-13-plan.md)). El perfil
  entra como una **fuente de selección**: un archivo del home que elige un modo y una composición
  registrada y fija las opciones que esa composición declara. El lanzador no cambió de forma; se
  añadieron `resolveLayout`, `ProfileReader`, la semilla de `parse` y `resolveComposition`, y
  `Selection` subió a v2 para llevar su procedencia.
- **El perfil es un archivo, no un documento de build** (Q15). Un despliegue que necesite lo
  contrario serializa una `Selection` y la pasa como dato: el lanzador ya la acepta.
- **El home de D117 existe**: `LauncherPorts.home` es un puerto, `--local` es la excepción de D119 y
  las raíces se resuelven en `resolveLayout`. El lanzador no lee entorno.
- **Los perfiles de fábrica se siembran al arrancar.** `launch` escribe `profiles/dev/profile.json`
  y `profiles/creator/profile.json` si faltan —idempotente y sin pisar una declaración existente—
  antes de leer `--profile`, para que ambos funcionen en un home recién creado. Las declaraciones
  viven en `launcher/src/shipped.ts` y un home que no admite escritura arranca igual, sin ellos.
- **M14** no depende del lanzador: sus artefactos se montan en el árbol de sesión. El lanzador es
  donde el modo decide qué composición pasa al store, un solo lugar para las tres plataformas.

## 13. Entregas

1. **Núcleo**: `Selection`, `SelectionSource`, `Composition<P>`, `Handle`, `Driver`, `compose`,
   `resolveFromArgv`, modos `repl` y `serve`; pruebas host-free. En el paquete nuevo
   `@rorqual/launcher`; no toca el harness ni las plataformas.
2. **Arneses**: `@rorqual/harness-{deno,node,bun}` con `createXHarness()`, su registro y su bin;
   tareas `example:*` apuntando al bin; contrato por plataforma. Los comandos de Node conservan el
   loader del workspace (`tools/node/examples.mjs`).
3. **`serve --ui`**: mapa de assets por host, token impreso, línea de CORS. **Retirada por M18**
   (D179): la sustituye la composición `web-basic` con `assetsUiComponent` en el mismo origen. El
   mapa se unificó en `hosts/shared/assets.ts` y el cliente se reescribió en **M19** (D181).
4. **Fuente de archivo**: cuando M13 cierre, sin tocar el núcleo.
5. **Superficie como plugins (M18)**: el carrier, las superficies, la admisión y las composiciones
   `serve` y `web-basic` sustituyen el runtime HTTP único; hecha (D179).

Cada entrega es útil sola; la 2 espera al build npm de [`distribucion.md`](../distribucion.md) §4 solo
para el bin de Node.

## 14. Riesgos

- **Duplicación durante la migración.** Los ejemplos y los bins conviven; hay que retirar los
  ejemplos en la misma entrega en que el contrato del arnés los sustituya.
- **El nombre.** `entrypoint` y «lanzador» son dos palabras para cosas distintas; usarlas mal
  convierte el documento en el problema que evita.
- **`--show` como promesa.** Imprime el cierre del árbol de sesión y la huella del plan; si algún
  día deja de cubrir lo que se monta, hay que decirlo.
- **Tres bins.** Tres manifiestos, tres tareas y tres formas de arrancar; es el precio de tener tres
  runtimes, no del lanzador.

## 15. No objetivos

- TUI, ACP, navegador, workerd, WinterJS o QuickJS.
- Modos declarados por host y verificados por contrato: se deja la puerta abierta, no se construye.
- Perfiles en archivo (M13).
- Servir cliente y API en el mismo origen. **Ya no es un no objetivo**: D179 lo adoptó como modo
  `web-basic`.
- Detección de plataforma por globals.
- Un bin en el lanzador.

## 16. Preguntas abiertas

1. ¿El bin de Node espera al build npm de [`distribucion.md`](../distribucion.md) §4, o Deno y Bun
   salen antes?
2. ¿El token se genera cuando falta `--token`, o se mantiene el fallo cerrado como hoy?
3. ¿Los ejemplos por plataforma se retiran o quedan como smokes de capacidad?
4. ¿`--sessions <dir>` alcanza hasta D117, o el lanzador espera al home?
5. ¿El driver de un host sin proceso se diseña en este documento o aparte, cuando haya un host que
   lo necesite?

**Resueltas en el plan.** La 1 es M15-9 (no se publica ningún bin antes de P10.6), la 2 es M15-8
(genera 32 bytes hex e imprime), la 3 es M15-11 (se retiran; los smokes de `examples/` se quedan),
la 4 es M15-12 (`--sessions` con el default actual y el home con M13/D117) y la 5 queda fuera de
M15, en **P16**.

**Resueltas en M13.** La 4 quedó cerrada por `resolveLayout`: `--sessions` gana, `--local` cuelga de
`<workspace>/.rorqual` y el resto del home. La pregunta de §12 —documento o archivo— es **archivo**
(Q15, D142), y el perfil no elige plataforma: la verifica (M13-13).
