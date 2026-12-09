# Uso

Rorqual se instala desde los paquetes publicados. La instalación, los permisos y la desinstalación
dependen del runtime:

| Guía                       | Contenido                                                              |
| -------------------------- | ---------------------------------------------------------------------- |
| [Uso en Deno](uso-deno.md) | Instalación global desde JSR, permisos, modos web y desinstalación.    |
| [Uso en Node](uso-node.md) | Instalación global con npm, modos web y desinstalación.                |
| [Uso en Bun](uso-bun.md)   | Instalación global con Bun, `rorqual-bun`, modos web y desinstalación. |

Los paquetes están en JSR y npm con la misma versión, `0.1.1`. Los requisitos son Deno 2.9 o
superior, Node 24 o superior o Bun 1.4.3 o superior, según el runtime. Esta guía cubre lo común:
modos, cliente web, home, perfiles y sesiones. La referencia operativa completa está en
[`../dev-docs/guia-uso.md`](../dev-docs/guia-uso.md).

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

`ask` lee la pregunta del terminal o de `stdin`; no hay argumento posicional:

```bash
printf '¿cómo veo los archivos ocultos?\n' | rorqual ask
```

`serve` usa `--token` o `RORQUAL_HTTP_TOKEN`. Si no recibe ninguno, genera un token y lo imprime.
`--anonymous` desactiva la autenticación y exige loopback. `acp` lo lanza el editor; ejecutarlo a
mano espera JSON-RPC por `stdin`.

El recorrido completo de la API, las rutas y el stream SSE está en
[`../dev-docs/guia-uso.md`](../dev-docs/guia-uso.md) §4.2. Los modos de ejecución y la aprobación se
explican en [`capacidades.md`](capacidades.md).

## Cliente web

`web-basic` sirve el cliente en el mismo origen. Muestra las sesiones agrupadas por workspace,
markdown, resultados de tools plegados, aprobaciones y el alta con modo y modelo. `web-a2ui` usa el
shell A2UI: elige el modo de ejecución al crear la sesión y renderiza superficies con `render_ui`.

Los dos clientes son **paquetes opcionales**, publicados en JSR y npm con la misma versión: no son
dependencias del arnés, el CLI los descubre al arrancar y cada uno aporta su modo y sus assets. Se
instalan en el mismo proyecto que el arnés y con la misma versión:

- [Deno](uso-deno.md#modos-web): `deno add` y el bin ejecutado desde el proyecto.
- [Node](uso-node.md#modos-web): `npm install` y `npx rorqual web-basic`.
- [Bun](uso-bun.md#modos-web): `bun add` y `bunx rorqual-bun web-basic`.

`rorqual --list-modes` confirma el descubrimiento: con el addon, el modo aparece con su descripción;
sin él, se lista como `(no instalado: …)` y el CLI rechaza el modo como desconocido.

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
rorqual --list-profiles
rorqual --profile dev repl
rorqual --show repl --profile dev
```

`--show` valida la selección sin montar nada. Un perfil v1 se rechaza; no se migra.

`dev` monta `capabilities`: `approval`, `fs` escribible, las tools de escritura y las extensiones
cuando hay store. `shell` y `web` solo se montan si el despliegue los declara. `minimal` no monta
herramientas. `creator` monta lo mismo que `capabilities` más las tools de extensión y el builder.
`a2ui` es la composición de trabajo más `render_ui`.

Para instalar o retirar un artefacto de un perfil:

```bash
rorqual --profile dev profile --install ./manifiesto.json
rorqual --profile dev profile --remove <id>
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
