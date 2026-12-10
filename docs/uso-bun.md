# Uso en Bun

Rorqual en Bun: instalación global con Bun, los bins `rorqual-bun` y `rorqual`, modos web y
desinstalación. Los modos, el cliente web, los perfiles y las sesiones son comunes a los tres
runtimes: ver [`uso.md`](uso.md).

## Requisitos

- Bun 1.4.3 o superior.
- Node 24 o superior solo si se usa el bin `rorqual`; `rorqual-bun` no lo necesita.

## Instalación global

Para usar Rorqual en todo el sistema, sin depender de un proyecto:

```bash
bun add -g @rorqual/harness-node
rorqual-bun --version
rorqual-bun repl
rorqual-bun web-basic
```

`bun add -g` deja los bins `rorqual` y `rorqual-bun` en `$BUN_INSTALL/bin`, `~/.bun/bin` por
defecto. Bun imprime el `export PATH=…` necesario si ese directorio no está en el `PATH`.

La instalación global es la más directa para una herramienta de sistema: sirve en cualquier
workspace, incluye `web-basic` y `web-a2ui` y no necesita `bunx`.

## Instalación en un proyecto

Cuando necesites una versión fijada por proyecto o usar la librería embebida (`@rorqual/harness`,
sin dependencias de UI):

```bash
bun add @rorqual/harness
bun add @rorqual/harness-node
bunx rorqual-bun --version
```

El bin queda en `node_modules/.bin`; también puedes llamarlo desde un script:

```json
{
  "scripts": {
    "rorqual": "rorqual-bun"
  }
}
```

```bash
bun run rorqual repl
```

## Los bins `rorqual` y `rorqual-bun`

- `rorqual-bun` ejecuta el arnés de Bun.
- `rorqual` es el bin de Node: su shebang es `node`, así que requiere Node 24 o superior.
- Los dos aceptan los mismos modos y flags.

Con `bunx`, el nombre del bin elige el arnés.

## Modos web

`web-basic` y `web-a2ui` vienen incluidos en `@rorqual/harness-node`; funcionan directamente tras la
instalación global o local, sin instalar paquetes aparte.

```bash
rorqual-bun --list-modes
rorqual-bun web-basic
rorqual-bun web-a2ui
```

## Desinstalación

```bash
# Instalación global
bun remove -g @rorqual/harness-node

# Instalación en un proyecto
bun remove @rorqual/harness-node @rorqual/harness
```

La caché de Bun no estorba; si quieres vaciarla, `bun pm cache rm`.

Los **datos** viven en las raíces XDG (`~/.config/rorqual`, `~/.local/share/rorqual` y
`~/.cache/rorqual`), en `RORQUAL_HOME` si se fijó, o en `~/.rorqual` si aún no migraste. Con
`--local` o `--sessions` parte de esos datos queda en el workspace. Borrarlos es definitivo:

```bash
rm -rf ~/.config/rorqual ~/.local/share/rorqual ~/.cache/rorqual
```
