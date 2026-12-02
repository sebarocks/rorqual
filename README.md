# Rorqual

Stroma es un runtime de composición espaciotemporal, agnóstico del runtime. Rorqual es el harness de
agentes construido encima.

## Qué hay aquí

| Ruta                   | Qué es                                                                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `stroma/packages/core` | Runtime de composición: Context, fibers, efectos revertibles, coeffectos y loader.                                                                     |
| `rorqual/`             | Harness de agentes: LLM con streaming, tools, sesiones, prompt/tokens/compactación, `fs`, `web`, `shell`, `mcp`, approval, extensiones, HTTP/SSE, CLI. |
| `launcher/`            | Lanzador host-free: selección, modos `ask`, `profile`, `repl` y `serve` y arranque por modo (M15).                                                     |
| `hosts/`               | Arneses por runtime: `@rorqual/harness-deno`, `-node` y `-bun`, con puertos, driver y bin.                                                             |
| `platforms/`           | Un paquete por runtime: `@rorqual/platform-deno`, `-node` y `-bun`.                                                                                    |
| `web/`                 | Cliente web estático, sin build.                                                                                                                       |
| `examples/`            | Ejemplos host-free y smokes de las capacidades contra sistemas reales.                                                                                 |
| `tools/`               | Runners de test, contrato de conformidad y shims de desarrollo.                                                                                        |
| `docs/`                | Guías de uso, portabilidad, decisiones y backlog de mejoras.                                                                                           |

La regla de dirección: **las plataformas dependen del harness, nunca al revés.** `@stroma/core` y
`@rorqual/harness` no importan ningún paquete de `platforms/`, así que se pueden bundlear para un
runtime que todavía no tenga plataforma.

## Herramientas

| Runtime | Versión | Para qué                                            |
| ------- | ------- | --------------------------------------------------- |
| Deno    | 2.9+    | Tareas del repositorio, suite principal y ejemplos. |
| Node    | 24.15+  | Plataforma Node y suite del harness en Node.        |
| Bun     | 1.4.3+  | Plataforma Bun y su contrato de conformidad.        |

Deno es hoy la herramienta con la que se ejecutan las tareas y la suite del repositorio. No es una
dependencia del modelo: el núcleo y el harness solo usan estándares ECMAScript/Web, y la elección de
plataforma es explícita. Node y Bun son opcionales para trabajar en el núcleo.

No hay dependencias externas de runtime. Los tests usan `@std/assert` (JSR).

## Características

- Loop de agente con tool calls, streaming y cancelación por run.
- Proveedor compatible con OpenAI (chat completions) con streaming; o un `Llm` propio.
- Prompt por secciones, `environment`, `AGENTS.md`/`CLAUDE.md`, medidor de tokens y compactación.
- Skills conforme a Agent Skills (M24): catálogo `name`+`description` en el prompt y `load_skill`
  para traer el cuerpo y los recursos bajo demanda, desde `.rorqual/skills` y `.agents/skills`.
- `fs` con aprobación y versión opaca: `read_file`, `list_dir`, `write_file`, `edit_file`,
  `remove_path`, `make_dir`, `move_path`, `create_symlink`, lectura/escritura binaria y
  `apply_patch` (gramática de Codex). Publicación atómica, observación como plugin y tools por
  familia según las features del backend.
- `run_command` y `http_fetch` con allowlist, timeout y límites de salida o tamaño.
- MCP por stdio y HTTP, con `tool_search` para exposición diferida; por sesión, con el servidor que
  traiga el editor (`acp --client-mcp`).
- Extensiones por perfil: `install_extension`, `remove_extension`, `list_extensions` y
  `build_extension`.
- Subagentes en proceso (M11): `subagent_explore` y `subagent_work` en la composición `delegating`,
  con la autoridad del padre heredada y degradada y sin abrir solicitudes de aprobación.
- Sesiones JSONL v6 con agrupación por workspace, `fork`, `clone`, cuarentena y recarga.
- Aprobación `allow`/`deny`/`ask`, reglas por workspace, auditoría durable y modo automático de
  sesión (`--approve-all`) que audita cada autorización. `web-a2ui` nace en modo automático.
- Contención `read-only`, `workspace-write` y `full` con reporte de enforcement; en Linux,
  `workspace-write` envuelve los procesos de `shell` en `bwrap`.
- Modos `acp` (agente para editores), `ask`, `repl`, `serve`, `web-basic` (cliente básico),
  `web-a2ui` (cliente A2UI) y `profile`, con API HTTP+SSE.
- Cliente web estático: sesiones, markdown, tool results plegados, aprobaciones, alta con modo y
  modelo, y detalle de sesión; el shell A2UI elige el modo de ejecución al crear y lo muestra.
- Deno, Node y Bun con el mismo contrato de plataforma.

## Verificación rápida

Desde la raíz del repo:

```bash
deno task test                    # 1235 tests (~11 s)
deno run examples/hello.ts        # Stroma puro, sin host ni red
deno run examples/agent.ts        # agent loop con LLM simulado
deno run --allow-read=. examples/loader.ts   # loader declarativo
deno task smoke:deployment        # despliegue: perfil → sesión → recarga
deno task smoke:acp               # modo acp: JSON-RPC crudo contra el bin real
deno task smoke:skills            # skills: catálogo, load_skill y recursos
deno task smoke:containment       # sandbox real con bwrap: dentro, fuera y plazo
deno task verify                  # type-check + arneses + suites
```

`deno task verify` ejecuta la matriz completa: 1235 tests en Deno y en Node, el contrato de
plataforma en Deno (26), Node (27) y Bun (26), y el contrato de modos de cada arnés (21 por host).
La suite completa bajo Bun sigue pendiente por `@std/assert`; su contrato sí corre con `bun:test`.

## Uso

Stroma se compone con `Context.create()`. Un provider publica una key y un consumidor se activa
cuando está disponible; retirar el provider descarga al consumidor y revierte sus efectos.

```ts
import { Context } from "@stroma/core"

interface Clock {
  now(): number
}

declare module "@stroma/core" {
  interface Services {
    clock: Clock
  }
}

const ctx = Context.create()

const clock = ctx.use({
  inject: [],
  provide: ["clock"],
  apply: async function* (c) {
    yield c.provide("clock", { now: () => Date.now() })
  },
})
await clock.await()

const greeter = ctx.use({
  inject: ["clock"],
  provide: [],
  apply: async function* (c) {
    console.log(`activo a las ${c.clock.now()}`)
    yield () => console.log("desactivado")
  },
})
await greeter.await()
```

Rorqual añade el harness. La composición elige la plataforma de forma explícita y le pasa los
puertos; no hay detección por globals:

```ts
import {
  bearerIdentityComponent,
  carrierComponent,
  healthComponent,
  jsonWireComponent,
  limitsComponent,
  ownerAccessComponent,
  sessionRoutesComponent,
  sessionStoreComponent,
  trustComponent,
} from "@rorqual/harness"
import { denoServe, denoSessionFileSystem } from "@rorqual/platform-deno"

// Fragmento: la composición ya publicó `events`, `llm` y `tools`.
const token = Deno.env.get("RORQUAL_HTTP_TOKEN")
if (token === undefined) throw new Error("Set RORQUAL_HTTP_TOKEN")
await ctx.use(sessionStoreComponent({
  directory: ".rorqual/sessions",
  workspace: Deno.cwd(), // queda en la cabecera v6 y agrupa la sesión
  fileSystem: denoSessionFileSystem,
})).await()
// Superficie: wire, fence, identidad y acceso se montan antes que el carrier, que corre el
// pipeline en ese orden. Sin ellos el carrier no arranca (invariantes de modo-serve.md §7).
await ctx.use(jsonWireComponent()).await()
await ctx.use(trustComponent({ trustedHosts: [] })).await()
await ctx.use(bearerIdentityComponent({ token })).await()
await ctx.use(ownerAccessComponent()).await()
await ctx.use(limitsComponent()).await()
await ctx.use(carrierComponent({
  serve: denoServe,
  pipeline: ["trust", "identity", "access", "limits"],
})).await()
await ctx.use(healthComponent()).await()
await ctx.use(sessionRoutesComponent()).await()
```

`web-basic` es la composición hermana: cambia `bearerIdentityComponent` por
`cookieIdentityComponent` más `authLaunchComponent` y `authExchangeComponent`, y añade
`assetsUiComponent` para servir el cliente en el mismo origen. El cliente vive en `web/basic/`. Las
dos viven en el lanzador y comparten el catálogo; el enlace de lanzamiento y el cliente básico son
de M19 (D180–D181), y ver [`docs/modo-serve.md`](docs/modo-serve.md) §8. `web-a2ui` reutiliza el
carrier y sirve su cliente en `web/a2ui/` (D289, D290).

El mismo harness se monta con `@rorqual/platform-node` o `@rorqual/platform-bun` cambiando solo los
puertos. Ver [`docs/guia-node.md`](docs/guia-node.md) y [`docs/guia-bun.md`](docs/guia-bun.md).

Las **extensiones** son despliegue de perfil: la sesión monta el índice del perfil que elige el
lanzamiento con `extensionHostComponent({ store })` y el store lo aporta la plataforma
(`denoExtensionStore`, `nodeExtensionStore`). Instalar y retirar son operaciones del perfil: por
terminal (`rorqual --profile dev profile --install manifiesto.json`) o desde el agente en la
composición **`creator`**, que monta `build_extension`, `install_extension`, `remove_extension` y
`list_extensions` con aprobación por `(perfil, id@hash)`. La composición ordinaria `capabilities`
solo monta la lectura. El perfil `creator` se siembra en el home al primer arranque; montarlo exige
elegirlo explícitamente (`--profile creator`) y cada instalación pasa por aprobación. Tras instalar
en el perfil de la sesión, la sesión recarga al cerrar el turno y la tool queda disponible. La
sesión no instala nada por su cuenta. Ver [`docs/modelo-extensiones.md`](docs/modelo-extensiones.md)
y el plan [`docs/fase-14-plan.md`](docs/archive/fase-14-plan.md).

Desde el formato de sesión **v6** la cabecera graba `profile` como metadata informativa y no hay
generación que reproducir: reabrir y `POST /sessions/:id/reload` montan el conjunto **vigente** del
perfil sin tocar el transcript. Los formatos v4 y v5 se rechazan sin migración (D162). Ver
[`docs/fase-14-plan.md`](docs/archive/fase-14-plan.md) §4.5 y §5.

El arranque se hace con el bin del arnés de cada runtime; `deno task example:<host>:<modo>` es solo
un atajo de desarrollo. Los comandos directos, las cuatro formas de uso y los atajos están en
[`examples/README.md`](examples/README.md) y [`docs/guia-uso.md`](docs/guia-uso.md):

```bash
deno task rorqual config               # configura antes de usar el agente
deno task rorqual web-basic            # alternativa: onboarding en el navegador
# También disponible: deno task rorqual web-a2ui
deno task rorqual providers list
deno task rorqual repl
deno task rorqual serve --port 0
node --import ./tools/node/examples.mjs hosts/node/bin.ts repl
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/bun/bin.ts repl
```

En Deno, la tarea `rorqual` reúne los permisos del despliegue y `--no-prompt` en un solo comando, y
deja pasar cualquier modo y sus flags tal cual (`deno task rorqual <modo> [flags]`). No carga
`.env`: exporta las variables necesarias o usa `deno run --env-file=.env` explícitamente. Como no
fija el modo, no hay una tarea por modo que recordar; y `--no-prompt` hace que un permiso faltante
falle al instante en vez de preguntar a mitad de la ejecución. Los comandos `deno run` directos
siguen disponibles para el control fino de permisos:

```bash
deno run --allow-env --allow-net --allow-read="$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm \
  hosts/deno/bin.ts repl
```

**Proveedores.** No hay rutas preconfiguradas. `config` detecta credenciales de proveedor en el
entorno, pide confirmación y las importa al almacén; también permite crear rutas, iniciar sesión sin
eco, ejecutar `connect` y elegir el modelo predeterminado. Las webs `web-basic` y `web-a2ui` pueden
arrancar sin proveedor y ofrecen onboarding: al abrir el cliente por primera vez detectan e importan
credenciales de rutas faltantes automáticamente e informan el resultado. `ask`, `repl` y `serve`
exigen una selección lista antes de arrancar; `acp` comunica el error por JSON-RPC y stderr en la
primera petición que requiere el agente. En `repl`, `/config` pide salir y ejecutar el modo
`config`; no cambia de modo.

Las rutas y el default se guardan en `<home>/providers.json` (`RORQUAL_HOME` o `~/.rorqual`);
`RORQUAL_PROVIDERS_FILE` permite otro archivo, por ejemplo en CI. El catálogo se descubre con
`connect` y se guarda en el caché del home, no se enumeran modelos en `providers.json`. La ventana de
contexto viaja con cada modelo descubierto; si el listado no la declara o el valor no es creíble, la
completa models.dev. Una ruta
`openai-compatible` exige `baseUrl` explícita y permite varias instancias con ids y endpoints
propios. Las credenciales son referencias `store`, `file` o `env`, nunca valores en la
configuración; `env` explícito sigue resolviéndose desde el entorno. En CI inyecta el secreto por un
mecanismo seguro y permite acceso al archivo de configuración y al caché. `OPENAI_MODEL` no
selecciona el default de los hosts; usa `config` o la web. Los flags `--provider` y `--model` pueden
elegir otra ruta y modelo descubiertos para una ejecución, sin eludir el preflight.

Un `.env` cargado puede aportar variables para la detección en `config` o el primer onboarding web;
por sí solo no crea rutas en otros modos. `RORQUAL_HTTP_TOKEN` es independiente: autentica clientes
de `serve`, no es una credencial de proveedor. Node requiere `--env-file=.env` para cargarlo; Bun lo
carga automáticamente. No guardes secretos reales en ejemplos ni en el repositorio. Ver la
[`guía de uso`](docs/guia-uso.md) para detalles y comandos.

`bwrap` en `--allow-run` es lo que habilita el sandbox de procesos: sin ese permiso, el probe del
host falla, `workspace-write` no se monta y el arranque lo dice con la acción a mano.

Cambia `repl` por `serve` (API) o `web-basic` (API y cliente en el mismo origen; el bin imprime el
enlace de lanzamiento). `web-a2ui` es el cliente A2UI, en paralelo. `rorqual ask` abre un prompt de
una sola pregunta y responde sin crear sesión ni usar tools; también acepta una línea por `stdin`:
`printf '¿cómo veo los archivos ocultos?\n' | rorqual ask`. Para instalar un artefacto en un perfil
existente, `--profile dev profile --install manifiesto.json` pide confirmación por terminal y no
crea sesión. Hasta P10.6, Node y Bun usan el loader y el `tsconfig` del repo; cuando los paquetes se
publiquen, el bin se instala y no necesita el repo.

**Home y perfiles.** El estado durable vive normalmente en el **home**: `RORQUAL_HOME` o
`~/.rorqual`. `--local` mueve sesiones, extensiones y reglas a `<workspace>/.rorqual` (D119), pero
no cambia el home de perfiles, proveedores ni credenciales; `--sessions` fija la raíz de sesiones.
Un **perfil** es un archivo del home que elige una composición registrada en código y fija opciones
que esa composición declara (M13). Un home nuevo trae `profiles/dev/profile.json`, sembrado en el
primer arranque que lo toca y nunca reescrito: elige `capabilities` y `repl`, y **no se aplica sin
`--profile dev`**:

```json
{
  "v": 1,
  "composition": "capabilities",
  "mode": "repl",
  "capabilities": { "fs": { "maxBytes": 1048576 } }
}
```

```bash
rorqual --list-profiles              # nombre, composición y plataforma
rorqual --profile dev repl           # el modo puede venir del perfil
rorqual --show repl --profile dev    # selección validada, sin montar
```

La composición `capabilities` monta `approval`, `fs` escribible con sus tools —lectura, escritura,
mutaciones, bytes y `apply_patch`— y las extensiones cuando hay store; `shell` y `web` solo si el
despliegue los declara. Los tres arneses declaran `shell` con una allowlist de desarrollo (`cat`,
`cp`, `find`, `git`, `grep`, `head`, `ls`, `mkdir`, `mv`, `rg`, `rm`, `sed`, `tail`, `wc`) y
`web: true`, así que `--profile dev` da las tools de `fs`, `run_command` y `http_fetch` con
aprobación por llamada. En Deno, ese perfil necesita además `--allow-run` con la misma lista y
`bwrap` para el sandbox de procesos.

`web-basic`, `repl` y `acp` aplican `dev` **sin** `--profile`; `web-a2ui` aplica `a2ui`, que es la
misma composición de trabajo más la tool `render_ui`. La composición sin herramientas se llama
`minimal` y se recupera con `--profile minimal`; `ask`, `serve` y `profile` siguen arrancando en
`minimal` salvo que el operador elija otro perfil.

## Comandos

| Comando                           | Qué hace                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------- |
| `deno task test`                  | Suite del harness, Stroma, lanzador y cliente web (1235).                             |
| `deno task test:node`             | La misma suite bajo Node (1235).                                                      |
| `deno task test:platform:deno`    | Contrato de plataforma Deno (26).                                                     |
| `deno task test:platform:node`    | Contrato de plataforma Node (27).                                                     |
| `deno task test:platform:bun`     | Contrato de plataforma Bun (26).                                                      |
| `deno task test:modes:deno`       | Contrato de modos del arnés de Deno (21).                                             |
| `deno task test:modes:node`       | Contrato de modos del arnés de Node (21).                                             |
| `deno task test:modes:bun`        | Contrato de modos del arnés de Bun (21).                                              |
| `deno task verify`                | Todo lo anterior más `check` y `check:no-host`.                                       |
| `deno task check`                 | Type-check de entrypoints, arneses y ejemplos.                                        |
| `deno task check:no-host`         | Falla si el núcleo o el harness nombran un host.                                      |
| `deno task rorqual <modo>`        | Arranca el bin de Deno con permisos y `--no-prompt`, sin cargar `.env`.               |
| `deno task example:<host>:<modo>` | Atajo de desarrollo para `ask`, `repl`, `serve` y `web-basic` (tarea `example:*:ui`). |
| `deno task smoke:<nombre>`        | Smokes contra sistemas reales: `store`, `http`, `web`, `mcp`, `containment`, etc.     |
| `deno lint` / `deno fmt --check`  | Lint y formato.                                                                       |

## Plataformas

| Runtime             | Núcleo | Plataforma | Verificación                                                                             |
| ------------------- | ------ | ---------- | ---------------------------------------------------------------------------------------- |
| Deno                | ✅     | ✅         | 1235 del harness + 26 de contrato                                                        |
| Node                | ✅     | ✅         | 1235 del harness + 27 de contrato                                                        |
| Bun                 | ✅     | ✅         | 26 de contrato; suite completa pendiente                                                 |
| Workers / navegador | ✅     | —          | Núcleo sí; `fs` con contrato `FsBackend`, backend R2/OPFS no implementado; MCP solo HTTP |

«Todos los runtimes» no significa «todas las capacidades en todos»: significa que el núcleo no elige
por ti y que cada host declara qué puede ofrecer. Un runtime sin procesos no puede ofrecer `shell`;
eso es una capacidad no disponible, no un fallo de portabilidad. Un runtime sin filesystem local
puede implementar `FsBackend` sobre R2 u OPFS; hoy no existe ese backend.

## Documentación

El índice completo, con el estado de cada documento, está en [`docs/README.md`](docs/README.md). Los
documentos vivos son:

- [`docs/modelo-extensiones.md`](docs/modelo-extensiones.md) — despliegue de perfil: artefactos,
  índice, aprobación, recarga y contrato de autoría.
- [`docs/guia-uso.md`](docs/guia-uso.md) — guía práctica, comandos, LLM real, HTTP/SSE y CLI.
- [`docs/onboarding.md`](docs/onboarding.md) — implementación del onboarding y la configuración de
  proveedores: rutas, catálogo, credenciales, default y preflight.
- [`docs/smoke-tests.md`](docs/smoke-tests.md) — smoke tests opt-in: qué son, catálogo y diferencia
  con la suite.
- [`docs/guia-node.md`](docs/guia-node.md) y [`docs/guia-bun.md`](docs/guia-bun.md) — uso sin Deno.
- [`docs/lanzador.md`](docs/lanzador.md) — lanzador: selección, modos, costuras e invariantes.
- [`docs/plugin-first.md`](docs/plugin-first.md) — directriz plugin-first: qué queda en el núcleo y
  qué es un plugin en cada capacidad.
- [`docs/confianza.md`](docs/confianza.md) — postura de confianza: qué contiene el harness, qué no y
  la receta de contenedor.
- [`docs/stroma-portabilidad.md`](docs/stroma-portabilidad.md) — análisis, fases y lo que falta para
  la portabilidad completa.
- [`docs/distribucion.md`](docs/distribucion.md) — publicación dual JSR + npm: mapa, invariantes y
  procedimiento de release.
- [`docs/development-log.md`](docs/development-log.md) — decisiones de diseño (D1–D290) y deuda,
  fase por fase.
- [`docs/ptc.md`](docs/ptc.md) — nota de diseño del modo código/PTC, con cinco preguntas abiertas.
- [`docs/sdk.md`](docs/sdk.md) — nota del SDK de integración, atada a P10.6 y a `distribucion.md`.
- [`docs/mejoras/modo-tui.md`](docs/mejoras/modo-tui.md) — propuesta (no comprometida) de modo TUI:
  entrada cruda, historial, multilínea y markdown.
- [`docs/a2ui/ui-generativa.md`](docs/a2ui/ui-generativa.md) — visión de la composición `web-a2ui`,
  en paralelo al modo `web-basic`, con el shell construido y el contrato del prototipo (D288–D306):
  sidebar, pestañas Chat/Trayectoria, superficies y sistema de diseño.
- [`docs/a2ui/prototipo.md`](docs/a2ui/prototipo.md) — contrato de datos del prototipo A2UI,
  conforme a v1.0, con el catálogo v1, sus cinco cortes y el shell cerrados.
- [`platforms/README.md`](platforms/README.md) — contrato de plataforma y cómo añadir un runtime.
- [`examples/README.md`](examples/README.md) — las cuatro formas de uso y los smokes.

Los planes de las fases cerradas, la tesis, el backlog archivado y el registro de lo retirado están
en [`docs/archive/`](docs/archive/): se conservan como historia de diseño, no como estado vigente.
La tesis de composición espaciotemporal está en
[`docs/archive/tesis-stroma-rorqual.md`](docs/archive/tesis-stroma-rorqual.md) y el plan de M17b, ya
implementado (D263), en [`docs/archive/m17b-plan.md`](docs/archive/m17b-plan.md). El backlog M1–M24
y la deuda P1–P40 se conservan en
[`docs/archive/mejoras-pendientes.md`](docs/archive/mejoras-pendientes.md), **archivado por D239**.

## Principios

1. **El Context como frontera.** Un componente no toca globals de la plataforma; recibe un contexto
   que media dependencias, efectos, listeners y recursos.
2. **El núcleo no conoce ninguna plataforma.** `Deno.*`, `node:*` y `Bun.*` viven solo en
   `platforms/`.
3. **La composición elige.** Los puertos son obligatorios y explícitos; no hay defaults mágicos.
4. **Deno es una plataforma más y, hoy, la herramienta del repo.** No define la arquitectura ni
   tiene un estatus de referencia en el modelo.
5. **Cada efecto tiene dueño e inverso.** Retirar una fiber revierte lo que instaló, en LIFO.
6. **Plugin-first.** El núcleo posee el contrato, el formato, el log y el punto de enforcement; la
   política, los backends, las tools y la presentación son componentes reemplazables. Ver
   [`docs/plugin-first.md`](docs/plugin-first.md).

Antes de cerrar un cambio, `deno task verify` debe salir con 0.
