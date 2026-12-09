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
  --allow-read="$HOME/.agents,$HOME/.rorqual,." \
  --allow-write="$HOME/.rorqual,." \
  --allow-run=bwrap,cat,cp,find,git,grep,head,ls,mkdir,mv,rg,rm,sed,tail,wc \
  jsr:@rorqual/harness-deno@0.1.1/bin
```

`deno install -g` deja el lanzador en `~/.deno/bin` (o en `$DENO_INSTALL_ROOT/bin`); si ese
directorio no está en el `PATH`:

```bash
export PATH="$HOME/.deno/bin:$PATH"
rorqual --version
rorqual repl
```

La instalación global es la más directa para una herramienta de sistema: sirve en cualquier
workspace y los permisos quedan fijados en el lanzador.

## Librería en un proyecto

Si además usas la API de Rorqual desde código:

```bash
deno add jsr:@rorqual/harness@0.1.1
```

## Permisos

Deno no concede nada por defecto: cada capacidad del CLI es un permiso. En la instalación global
quedan fijados en el lanzador.

| Permiso         | Para qué                                                                       |
| --------------- | ------------------------------------------------------------------------------ |
| `--allow-env`   | credenciales y configuración que llegan por el entorno                         |
| `--allow-net`   | proveedores, `serve` y MCP por HTTP                                            |
| `--allow-read`  | workspace, skills (`$HOME/.agents`), home y sesiones                           |
| `--allow-write` | home y workspace: sesiones, reglas, extensiones y tools de escritura           |
| `--allow-run`   | procesos: `run_command` con la allowlist; `bwrap` habilita el sandbox en Linux |

`--allow-run` con la allowlist limita qué binarios puede ejecutar `run_command`. Sin ese permiso,
las tools de proceso fallan cerradas.

Deno no guarda aprobaciones: pide los permisos en cada ejecución. Hay tres caminos:

- **Por categoría** (el bloque de instalación): es el mínimo que necesita el despliegue y el
  recomendado.
- **`--allow-all`** (`-A`): no hay que enumerar nada, pero el proceso puede leer y escribir
  cualquier archivo, usar la red y lanzar cualquier binario.

  ```bash
  deno install -g -n rorqual --allow-all jsr:@rorqual/harness-deno@0.1.1/bin
  ```

- **Preguntar al iniciar**: si el CLI se ejecuta sin flags, Deno pide cada permiso en el terminal.
  Sirve para `repl`, no para `serve` ni `acp` sin terminal, y `deno install -g` con flags deja los
  permisos fijados en el lanzador; cambiarlos exige reinstalar.

## Modos web

`web-basic` y `web-a2ui` son addons opcionales; se instalan con la misma versión que el CLI.

```bash
deno add jsr:@rorqual/web-basic@0.1.1        # o jsr:@rorqual/web-a2ui@0.1.1
rorqual --list-modes
rorqual web-basic
```

`rorqual --list-modes` confirma el descubrimiento: con el addon, el modo aparece con su descripción;
sin él, se lista como `(no instalado: …)` y el CLI rechaza el modo como desconocido.

## Desinstalación

```bash
# Comando global, con el nombre que se le dio al instalar
deno uninstall -g rorqual

# Dependencias del proyecto, si se agregaron
deno remove @rorqual/harness
deno remove @rorqual/web-basic     # o @rorqual/web-a2ui, si se instaló el addon
```

Los paquetes de la caché de Deno (`~/.cache/deno` o `DENO_DIR`) no estorban; Deno los reutiliza si
vuelves a instalar.

Los **datos** viven en el home, `RORQUAL_HOME` o `~/.rorqual`: perfiles, sesiones, reglas,
extensiones y credenciales. Con `--local` o `--sessions` parte de esos datos queda en el workspace.
Borrar el home es definitivo:

```bash
rm -rf ~/.rorqual
```
