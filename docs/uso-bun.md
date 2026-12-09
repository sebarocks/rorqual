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
bun add -g @rorqual/harness-node@0.1.1
rorqual-bun --version
rorqual-bun repl
```

`bun add -g` deja los bins `rorqual` y `rorqual-bun` en `$BUN_INSTALL/bin`, `~/.bun/bin` por
defecto. Bun imprime el `export PATH=…` necesario si ese directorio no está en el `PATH`.

La instalación global es la más directa para una herramienta de sistema: sirve en cualquier
workspace y no necesita `bunx`.

## Instalación en un proyecto

Cuando necesites una versión fijada por proyecto, o los modos web junto al CLI:

```bash
bun add @rorqual/harness@0.1.1
bun add @rorqual/harness-node@0.1.1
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

Con `bunx`, el nombre del bin elige el arnés; `--list-modes` muestra la pista de instalación de
addons con `bun add` solo en el bin de Bun.

## Modos web

`web-basic` y `web-a2ui` son addons opcionales; se instalan con la misma versión que el CLI. El
arnés los descubre al arrancar y cada uno aporta su modo y sus assets.

Con la **instalación global**, el addon va al mismo lugar que el CLI:

```bash
bun add -g @rorqual/web-basic@0.1.1        # o @rorqual/web-a2ui@0.1.1
rorqual-bun --list-modes
```

Con la **instalación en el proyecto**, el addon va junto al CLI:

```bash
bun add @rorqual/web-basic@0.1.1        # o @rorqual/web-a2ui@0.1.1
bunx rorqual-bun web-basic
```

`rorqual-bun --list-modes` confirma el descubrimiento: con el addon, el modo aparece con su
descripción; sin él, se lista como `(no instalado: …)` y el CLI rechaza el modo como desconocido.

## Desinstalación

```bash
# Instalación global
bun remove -g @rorqual/harness-node @rorqual/web-basic @rorqual/web-a2ui

# Instalación en un proyecto
bun remove @rorqual/web-basic        # o @rorqual/web-a2ui
bun remove @rorqual/harness-node @rorqual/harness
```

La caché de Bun no estorba; si quieres vaciarla, `bun pm cache rm`.

Los **datos** viven en el home, `RORQUAL_HOME` o `~/.rorqual`: perfiles, sesiones, reglas,
extensiones y credenciales. Con `--local` o `--sessions` parte de esos datos queda en el workspace.
Borrar el home es definitivo:

```bash
rm -rf ~/.rorqual
```
