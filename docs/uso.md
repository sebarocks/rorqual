# Uso

## Requisitos

- Deno 2.9 o superior.
- Node 24 o superior y Bun 1.4.3 o superior, solo para sus plataformas y arneses.

No hay dependencias externas de runtime. Los tests usan `@std/assert`.

## Instalación publicada

Los paquetes están en JSR y npm con la misma versión, `0.1.1`.

```bash
# Deno: librería y CLI
deno add --min-dep-age=0 jsr:@rorqual/harness@0.1.1
deno install -g -n rorqual --min-dep-age=0 \
  --allow-env --allow-net \
  --allow-read="$HOME/.agents,$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  jsr:@rorqual/harness-deno@0.1.1/bin

# Node
npm install @rorqual/harness-node@0.1.1
npx rorqual --help

# Bun
bun add @rorqual/harness-node@0.1.1
bunx rorqual --help
```

`--min-dep-age=0` solo hace falta durante las primeras 24 horas de una publicación; Deno 2.9 bloquea
versiones recién publicadas por defecto. Para la librería en Node o Bun, el paquete es
`@rorqual/harness@0.1.1`.

## Arranque desde el repositorio

```bash
git clone https://github.com/sebarocks/rorqual.git
cd rorqual

deno task rorqual config      # elige proveedor y modelo
deno task rorqual repl        # sesión interactiva
```

`deno task rorqual` ejecuta `hosts/deno/bin.ts` con los permisos del despliegue y `--no-prompt`.
Pasa el modo y los flags tal como se escriben. No carga `.env`; para eso, exporta las variables o
usa `deno run --env-file=.env`.

```bash
deno task rorqual ask
deno task rorqual serve --port 0
deno task rorqual web-basic
deno task rorqual web-a2ui
deno task rorqual acp
deno task rorqual --list-profiles
deno task rorqual --show repl --profile dev
```

`ask` lee la pregunta del terminal o de `stdin`; no hay argumento posicional:

```bash
printf '¿cómo veo los archivos ocultos?\n' | deno task rorqual ask
```

`serve` usa `--token` o `RORQUAL_HTTP_TOKEN`. Si no recibe ninguno, genera un token y lo imprime.
`--anonymous` desactiva la autenticación y exige loopback. `acp` lo lanza el editor; ejecutarlo a
mano espera JSON-RPC por `stdin`.

## Modos

| Modo        | Uso                                                                 |
| ----------- | ------------------------------------------------------------------- |
| `repl`      | CLI interactiva. Aplica el perfil `dev` por defecto.                |
| `ask`       | Una pregunta. No crea sesión ni usa tools.                          |
| `serve`     | API HTTP+SSE con bearer.                                            |
| `web-basic` | API y cliente web en el mismo origen, con cookie. Add-on opcional.  |
| `web-a2ui`  | Cliente A2UI. Aplica el perfil `a2ui` por defecto. Add-on opcional. |
| `acp`       | Agente para editores que hablan ACP.                                |
| `profile`   | Instala, retira o recolecta artefactos de un perfil.                |
| `config`    | Configura proveedores y el modelo predeterminado.                   |

`repl`, `web-basic` y `acp` aplican `dev` sin `--profile`; `web-a2ui` aplica `a2ui`. `ask`, `serve`
y `profile` arrancan en `minimal` salvo que se elija otro perfil. Un `--profile` explícito gana.

`repl` acepta `/new`, `/sessions`, `/use`, `/history`, `/entries`, `/fork`, `/clone`, `/cancel`,
`/tools`, `/containment`, `/usage`, `/compact`, `/prompt`, `/delete`, `/approve`, `/deny`, `/rules`,
`/revoke` y `/quit`. `/help` lista los que la composición monta.

El recorrido completo de la API, las rutas y el stream SSE está en
[`../dev-docs/guia-uso.md`](../dev-docs/guia-uso.md) §4.2.

## Cliente web

`web-basic` sirve el cliente en el mismo origen. Muestra las sesiones agrupadas por workspace,
markdown, resultados de tools plegados, aprobaciones y el alta con modo y modelo. `web-a2ui` usa el
shell A2UI: elige el modo de ejecución al crear la sesión y renderiza superficies con `render_ui`.

Los dos clientes son **paquetes opcionales**. En el repositorio ya están en el workspace, así que
`deno task rorqual web-basic` funciona sin instalar nada. Con un CLI publicado hay que añadir el
paquete (`deno add --min-dep-age=0 jsr:@rorqual/web-basic@0.1.1`,
`npm install @rorqual/web-basic@0.1.1` o `bun add @rorqual/web-basic@0.1.1`); sin él, el comando no
existe y `--list-modes` muestra la instrucción de instalación.

## Node y Bun

El arranque usa el bin del arnés de cada runtime. Los atajos `deno task example:<runtime>:<modo>`
son solo de desarrollo.

```bash
# Node (loader del repositorio mientras no haya paquetes publicados)
node --import ./tools/node/examples.mjs hosts/node/bin.ts repl

# Bun (tsconfig del repositorio mientras no haya paquetes publicados)
bun run --tsconfig-override ./tools/bun/tsconfig.json hosts/node/bin-bun.ts repl
```

## Home y perfiles

El estado durable vive en el **home**: `RORQUAL_HOME` o `~/.rorqual`.

- `--local` mueve sesiones, extensiones y reglas a `<workspace>/.rorqual`. No cambia el home de
  perfiles, proveedores ni credenciales.
- `--sessions <dir>` fija la raíz de sesiones.
- `--execution-mode <read-only|workspace-write|full>` fija el modo de las sesiones nuevas.
- `--approve-all` pone las sesiones nuevas en modo automático de aprobación.

Un **perfil** es un archivo del home que elige una composición y fija sus opciones. Un home nuevo
siembra `dev`, `minimal`, `creator` y `a2ui`; no se pisan si ya existen. El formato vigente es v2:

```json
{
  "v": 2,
  "plugins": [{ "id": "capabilities" }],
  "mode": "repl"
}
```

```bash
deno task rorqual --list-profiles
deno task rorqual --profile dev repl
deno task rorqual --show repl --profile dev
```

`--show` valida la selección sin montar nada. Un perfil v1 se rechaza; no se migra.

`dev` monta `capabilities`: `approval`, `fs` escribible, las tools de escritura y las extensiones
cuando hay store. `shell` y `web` solo se montan si el despliegue los declara. `minimal` no monta
herramientas. `creator` monta lo mismo que `capabilities` más las tools de extensión y el builder.
`a2ui` es la composición de trabajo más `render_ui`.

Para instalar o retirar un artefacto de un perfil:

```bash
deno task rorqual --profile dev profile --install ./manifiesto.json
deno task rorqual --profile dev profile --remove <id>
```

El comando muestra `id@hash` y pide confirmación por el terminal. Una negativa no escribe nada.

## Sesiones

Las sesiones se guardan como JSONL en el home, en `<workspace>/.rorqual` con `--local`, o en
`--sessions`. El formato vigente es **v1**: la cabecera declara `v`, `mode` y `workspace`, y
`profile` como metadata informativa. No hay migración: un archivo que no declare `v: 1` se aparta en
cuarentena.

Las sesiones se agrupan por workspace. `fork` y `clone` crean una sesión nueva; los archivos
ilegibles se apartan en cuarentena. `POST /sessions/:id/reload` vuelve a montar el plan del proceso
sin cambiar el transcript.

## Permisos en Deno

La tarea `rorqual` incluye los permisos del despliegue y `--no-prompt`. Para ajustarlos a mano:

```bash
deno run --allow-env --allow-net --allow-read="$HOME/.agents,$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  hosts/deno/bin.ts repl
```

`--allow-run` con la allowlist habilita `run_command`. `bwrap` habilita el sandbox de procesos en
Linux. Sin ellos, las tools de proceso fallan cerradas. Node y Bun no piden permisos aparte.

Los modos de ejecución y la aprobación se explican en [`capacidades.md`](capacidades.md).
