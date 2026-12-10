# Uso en Deno

Rorqual en Deno: instalación global desde JSR, permisos, modos web y desinstalación. Los modos, el
cliente web, los perfiles y las sesiones son comunes a los tres runtimes: ver [`uso.md`](uso.md).

## Requisitos

- Deno 2.9 o superior.
- `bwrap` en Linux para el sandbox de procesos (opcional).

## Instalación global

Para usar Rorqual en todo el sistema, sin depender de un proyecto:

```bash
deno install -g -n rorqual \
  --allow-env --allow-net \
  --allow-read="$HOME/.config/rorqual,$HOME/.local/share/rorqual,$HOME/.cache/rorqual,$HOME/.rorqual,$HOME/.agents,." \
  --allow-write="$HOME/.config/rorqual,$HOME/.local/share/rorqual,$HOME/.cache/rorqual,$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  jsr:@rorqual/harness-deno/bin
```

`deno install -g` deja el lanzador en `~/.deno/bin` (o en `$DENO_INSTALL_ROOT/bin`); si ese
directorio no está en el `PATH`:

```bash
export PATH="$HOME/.deno/bin:$PATH"
rorqual --version
rorqual repl
rorqual web-basic
```

La instalación global es la más directa para una herramienta de sistema: sirve en cualquier
workspace, incluye `web-basic` y `web-a2ui` y deja los permisos fijados en el lanzador. Incluir
`$HOME/.rorqual` en los permisos permite detectar un home heredado de `0.1.x` y ejecutar
`rorqual migrate-home`.

## Librería en un proyecto

Si además usas la API de Rorqual desde código (sin dependencias de UI):

```bash
deno add jsr:@rorqual/harness
```

## Permisos

Deno no concede nada por defecto: cada capacidad del CLI es un permiso. En la instalación global
quedan fijados en el lanzador.

| Permiso         | Para qué                                                                       |
| --------------- | ------------------------------------------------------------------------------ |
| `--allow-env`   | credenciales y configuración que llegan por el entorno                         |
| `--allow-net`   | proveedores, `serve` y MCP por HTTP                                            |
| `--allow-read`  | workspace, skills (`$HOME/.agents`), raíces XDG y `~/.rorqual` heredado        |
| `--allow-write` | raíces XDG, `~/.rorqual` heredado y workspace: sesiones, reglas y tools        |
| `--allow-run`   | procesos: `run_command` con la allowlist; `bwrap` habilita el sandbox en Linux |

`--allow-run` con la allowlist limita qué binarios puede ejecutar `run_command`. Sin ese permiso,
las tools de proceso fallan cerradas.

Deno no guarda aprobaciones: pide los permisos en cada ejecución. Hay tres caminos:

- **Por categoría** (el bloque de instalación): es el mínimo que necesita el despliegue y el
  recomendado.
- **`--allow-all`** (`-A`): no hay que enumerar nada, pero el proceso puede leer y escribir
  cualquier archivo, usar la red y lanzar cualquier binario.

  ```bash
  deno install -g -n rorqual --allow-all jsr:@rorqual/harness-deno/bin
  ```

- **Preguntar al iniciar**: si el CLI se ejecuta sin flags, Deno pide cada permiso en el terminal.
  Sirve para `repl`, no para `serve` ni `acp` sin terminal, y `deno install -g` con flags deja los
  permisos fijados en el lanzador; cambiarlos exige reinstalar.

## Modos web

`web-basic` y `web-a2ui` vienen incluidos en `@rorqual/harness-deno/bin`; no hace falta instalar
paquetes adicionales ni configurar un import map aparte.

```bash
rorqual --list-modes
rorqual web-basic
rorqual web-a2ui
```

## Desinstalación

```bash
# Comando global, con el nombre que se le dio al instalar
deno uninstall -g rorqual

# Dependencias del proyecto, si se agregaron
deno remove @rorqual/harness
```

Los paquetes de la caché de Deno (`~/.cache/deno` o `DENO_DIR`) no estorban; Deno los reutiliza si
vuelves a instalar.

Los **datos** viven en las raíces XDG (`~/.config/rorqual`, `~/.local/share/rorqual` y
`~/.cache/rorqual`), en `RORQUAL_HOME` si se fijó, o en `~/.rorqual` si aún no migraste. Con
`--local` o `--sessions` parte de esos datos queda en el workspace. Borrarlos es definitivo:

```bash
rm -rf ~/.config/rorqual ~/.local/share/rorqual ~/.cache/rorqual
```
