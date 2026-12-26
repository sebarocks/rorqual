# Rorqual

Rorqual es un harness de agentes embebible como SDK: ejecuta un loop con tool calls, streaming y
cancelación, y conecta el modelo con tools, sesiones y permisos. Se ejecuta en Deno, Node y Bun. La
composición usa Stroma, un runtime de componentes con efectos revertibles.

Versión 0.3.0, publicada en JSR y npm.

## Formas de uso

La librería `@rorqual/harness` es la superficie principal. Sobre ella se ofrecen estas formas de
uso:

| Superficie                   | Para qué                                                                                                       |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------- |
| SDK `@rorqual/harness`       | Embeber el harness en una aplicación propia sin UI.                                                            |
| `web-a2ui`                   | Camino dorado de uso y dogfooding: cliente web con superficies A2UI y la tool `render_ui`. Incluido en el CLI. |
| `web-basic`                  | Alternativa minimalista: cliente web sin A2UI. Incluido en el CLI.                                             |
| `acp`                        | Integración con editores que hablan ACP.                                                                       |
| CLI (`repl`, `ask`, `serve`) | Automatización y uso desde terminal.                                                                           |
| `@rorqual/webui` y kit A2UI  | Base y diferenciador para construir una interfaz propia.                                                       |

El camino dorado funciona al mismo nivel en Deno, Node y Bun; no hay un runtime preferente.

## Instalación

Los paquetes se publican en JSR y npm con la misma versión. El CLI de cada runtime incluye ya los
clientes web (`web-a2ui` y `web-basic`); `@rorqual/harness` sigue libre de UI para uso como
librería.

### Deno

```bash
# Librería
deno add jsr:@rorqual/harness

# CLI
deno install -g -n rorqual \
  --allow-env --allow-net --allow-read --allow-write --allow-run \
  jsr:@rorqual/harness-deno/bin
```

### Node

```bash
# Librería
npm install @rorqual/harness

# CLI
npm install -g @rorqual/harness-node
rorqual --help
```

### Bun

```bash
# Librería
bun add @rorqual/harness

# CLI
bun add -g @rorqual/harness-node
rorqual-bun --help
```

## Empezar desde el repositorio

Requisitos para las tareas del repositorio: Deno 2.9 o superior. Node 24 o superior y Bun 1.4.3 o
superior son opcionales para ejecutar el producto en esos runtimes.

```bash
git clone https://github.com/sebarocks/rorqual.git
cd rorqual

deno task rorqual web-a2ui     # camino dorado de uso
```

`web-a2ui` arranca sin proveedor y ofrece onboarding desde la web. `web-basic` es la alternativa
minimalista. Ambos clientes sirven la API y el cliente en el mismo origen, vienen incluidos en los
arneses CLI (`@rorqual/harness-deno` y `@rorqual/harness-node`) sobre el paquete compartido
`@rorqual/webui`, y el bin imprime la URL y un enlace de lanzamiento de un solo uso.

`config` detecta credenciales en el entorno, pide confirmación y las importa al almacén. También
permite crear rutas, iniciar sesión sin eco y ejecutar `connect`. `ask`, `repl` y `serve` exigen un
proveedor listo antes de arrancar. Para usar el CLI desde el repositorio:

```bash
deno task rorqual config       # elige proveedor y modelo
deno task rorqual repl         # sesión interactiva de terminal
deno task rorqual ask "..."    # una pregunta sin tools
```

Sin credenciales ni red:

```bash
deno run examples/hello.ts      # Stroma: componentes y efectos revertibles
deno run examples/agent.ts      # loop del agente con un LLM simulado
```

`agent.ts` no usa un proveedor real. La salida es:

```text
El resultado es 42.
Transcripción:
  user: ¿Cuánto es 20 + 22?
  assistant: Voy a sumar los dos números.
  tool: 42
  assistant: El resultado es 42.
```

## Capacidades

- Loop de agente con tool calls, streaming y cancelación por run.
- Proveedores: OpenAI-compatible (chat completions), Anthropic, Google y OpenRouter; o una
  implementación propia de `Llm`.
- Prompt por secciones, `AGENTS.md`/`CLAUDE.md`, medidor de tokens y compactación.
- Skills: catálogo `name`+`description` y `load_skill` para cargar el cuerpo bajo demanda.
- `fs`: lectura, escritura atómica, mutaciones, binarios, symlinks y `apply_patch`.
- `run_command`, `http_fetch` y `web_search` (en cascada: Brave, Tavily, SearXNG o respaldo nativo
  del proveedor LLM) con allowlist, timeout y límites de salida o tamaño.
- MCP por stdio y HTTP, con `tool_search` para exposición diferida.
- Subagentes en proceso: `subagent_explore` y `subagent_work`.
- Extensiones por perfil: instalar, retirar, listar y construir.
- Sesiones JSONL con versión, agrupación por workspace, `fork`, `clone`, cuarentena y recarga.
- Aprobación `allow`/`deny`/`ask`, reglas por workspace, auditoría y modo automático.
- Contención `read-only`, `workspace-write` y `full` con techo de ejecución por despliegue
  (`--max-execution-mode`); en Linux, `workspace-write` envuelve los procesos de `run_command` en
  `bwrap`, y en Windows 11 24H2+ usa Microsoft MXC.
- Superficies: CLI, HTTP+SSE, cliente web, ACP y librería.

## Modos del CLI

| Modo        | Qué hace                                                                                    |
| ----------- | ------------------------------------------------------------------------------------------- |
| `repl`      | CLI interactiva con historial, aprobaciones y comandos.                                     |
| `ask`       | Una pregunta; no crea sesión ni usa tools.                                                  |
| `serve`     | API HTTP+SSE con bearer token.                                                              |
| `web-a2ui`  | Camino dorado: cliente web con superficies A2UI y la tool `render_ui`. Incluido en el CLI.  |
| `web-basic` | Alternativa minimalista: API y cliente web sin A2UI en el mismo origen. Incluido en el CLI. |
| `acp`       | Agente para editores que hablan ACP.                                                        |
| `profile`   | Instala, retira o recolecta artefactos de un perfil.                                        |
| `config`    | Configura proveedores y el modelo predeterminado.                                           |

`repl`, `web-basic` y `acp` aplican el perfil `dev` cuando no se pasa `--profile`; `web-a2ui` aplica
`a2ui`. `ask`, `serve` y `profile` arrancan en `minimal` salvo que se elija otro perfil.

## Plataformas

| Runtime            | Núcleo | Plataforma | Notas                                                                     |
| ------------------ | ------ | ---------- | ------------------------------------------------------------------------- |
| Deno               | sí     | sí         | `Deno.*`; incluye el store de extensiones.                                |
| Node               | sí     | sí         | `node:*`; incluye el store de extensiones.                                |
| Bun                | sí     | sí         | `Bun.spawn`/`serve`/`stdin`/`env`; el resto desde Node.                   |
| Cloudflare Workers | sí     | no         | Núcleo y contrato `FsBackend`; backend R2 no implementado. MCP solo HTTP. |
| Navegador          | sí     | no         | Núcleo y contrato `FsBackend`; backend OPFS/IndexedDB no implementado.    |

No hay dependencias externas obligatorias de runtime; los tests usan `@std/assert`. En Windows,
`@rorqual/harness-node` declara `@microsoft/mxc-sdk` como dependencia opcional para el sandbox MXC.

Un runtime sin procesos no puede ofrecer `run_command`. Eso es una capacidad no disponible, no un
fallo de portabilidad. Cada plataforma declara sus capacidades y el contrato comprueba que las
implementa.

## Arquitectura

El repositorio separa Stroma y Rorqual. La dependencia va en una sola dirección.

- **Stroma** (`stroma/packages/core`, publicado como `@rorqual/stroma`): `Context` tipado,
  componentes y fibers, efectos revertibles, coeffectos y loader declarativo. Un componente se
  activa cuando sus dependencias están disponibles; retirarlo descarga a sus consumidores y revierte
  sus efectos en LIFO.
- **Rorqual** (`rorqual/`): LLM, tools, sesiones, aprobación, contención y superficies.
- **Plataformas** (`platforms/`): implementan los puertos de Rorqual sobre un runtime concreto.
- **Arneses** (`hosts/`): componen harness, plataforma y lanzador para un runtime, y exponen un
  `bin.ts`.

La regla: `platforms/` depende del harness, nunca al revés. `@rorqual/stroma` y `@rorqual/harness`
no importan `Deno.*`, `node:*` ni `Bun.*`, así que se pueden bundlear para un runtime que todavía no
tenga plataforma.

El ejemplo ejecutable más pequeño del harness es [`examples/agent.ts`](examples/agent.ts). La
composición completa de `serve` está en [`dev-docs/modo-serve.md`](dev-docs/modo-serve.md).

## Límites

- La suite completa bajo Bun está pendiente por `@std/assert`; los contratos de plataforma y de
  modos sí corren con `bun:test`.
- No hay backend `FsBackend` para R2 u OPFS.
- No hay puerto de `sandbox` en las plataformas. La contención de procesos la aporta el host: en
  Linux, `workspace-write` usa `bwrap` (grado `full`); en Windows 11 24H2+ usa Microsoft MXC (grado
  `partial`). En macOS y en Windows 10 o Windows 11 anteriores a 24H2 no hay contención nativa y los
  modos que la prometen fallan cerrados.
- La red de los procesos de `run_command` no está contenida.

## Documentación

La documentación de usuario está en [`docs/`](docs/README.md):

- [`docs/uso.md`](docs/uso.md): modos, cliente web, perfiles y sesiones.
- [`docs/uso-deno.md`](docs/uso-deno.md): instalación global en Deno, permisos y desinstalación.
- [`docs/uso-node.md`](docs/uso-node.md): instalación global con npm, modos web y desinstalación.
- [`docs/uso-bun.md`](docs/uso-bun.md): instalación global con Bun, bins y desinstalación.
- [`docs/proveedores.md`](docs/proveedores.md): rutas, credenciales y catálogo.
- [`docs/capacidades.md`](docs/capacidades.md): tools, skills, MCP, subagentes, extensiones,
  aprobación y contención.
- [`docs/plataformas.md`](docs/plataformas.md): Deno, Node, Bun y el contrato de puertos.
- [`docs/versiones.md`](docs/versiones.md): superficies, compatibilidad y migración entre versiones.
- [`dev-docs/decisiones.md`](dev-docs/decisiones.md): decisiones del proyecto.
- [`dev-docs/deuda.md`](dev-docs/deuda.md): registro único de deuda.
- [`dev-docs/development-log.md`](dev-docs/development-log.md): registro de trabajo.
- [`dev-docs/metodologia.md`](dev-docs/metodologia.md): método de desarrollo.

## Desarrollo

```bash
deno task test                    # suite
deno task verify                  # type-check, contratos y suites
deno task check:no-host           # el núcleo no nombra un host
deno fmt --check && deno lint
```

| Ruta                   | Qué es                                    |
| ---------------------- | ----------------------------------------- |
| `stroma/packages/core` | Runtime de composición.                   |
| `rorqual/`             | Harness de agentes.                       |
| `launcher/`            | Lanzador: selección, perfiles y modos.    |
| `hosts/`               | Arneses por runtime y sus bins.           |
| `platforms/`           | Puertos por runtime.                      |
| `web/`                 | Clientes web estáticos.                   |
| `examples/`            | Ejemplos y smokes.                        |
| `tools/`               | Runners, contrato de conformidad y shims. |

Las reglas de trabajo están en [`AGENTS.md`](AGENTS.md) y
[`dev-docs/README.md`](dev-docs/README.md).

## Principios

1. Los componentes reciben un `Context` y no leen globals de la plataforma.
2. El núcleo no conoce ninguna plataforma.
3. La composición elige: los puertos son explícitos y obligatorios.
4. Deno es una plataforma más y la herramienta con la que se ejecutan las tareas del repositorio.
5. Cada efecto tiene dueño e inverso: retirar una fiber revierte lo que instaló.
6. Plugin-first: el núcleo posee el contrato, el formato, el log y el punto de enforcement; la
   política, los backends, las tools y la presentación son reemplazables.

## Licencia

MIT. Ver [`LICENSE`](LICENSE).
