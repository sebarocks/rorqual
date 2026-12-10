# Uso en Node

Rorqual en Node: instalación global con npm, el comando `rorqual`, modos web y desinstalación. Los
modos, el cliente web, los perfiles y las sesiones son comunes a los tres runtimes: ver
[`uso.md`](uso.md).

## Requisitos

- Node 24 o superior.

## Instalación global

Para usar Rorqual en todo el sistema, sin depender de un proyecto:

```bash
npm install -g @rorqual/harness-node
rorqual --version
rorqual repl
rorqual web-basic
```

`npm` deja los bins `rorqual` y `rorqual-bun` en el prefijo global (`npm prefix -g`), en su
directorio `bin`. Si ese directorio no está en el `PATH`, agrégalo a tu perfil de terminal:

```bash
echo "$(npm prefix -g)/bin"
```

La instalación global es la más directa para una herramienta de sistema: sirve en cualquier
workspace, incluye `web-basic` y `web-a2ui` y no necesita `npx`.

## Instalación en un proyecto

Cuando necesites una versión fijada por proyecto o usar la librería embebida (`@rorqual/harness`,
sin dependencias de UI):

```bash
npm install @rorqual/harness
npm install @rorqual/harness-node
npx rorqual --version
```

El bin queda en `node_modules/.bin`. Además de `npx`, puedes llamarlo con un script del proyecto o
por ruta directa:

```json
{
  "scripts": {
    "rorqual": "rorqual"
  }
}
```

```bash
npm run rorqual -- repl
./node_modules/.bin/rorqual repl
```

## Modos web

`web-basic` y `web-a2ui` vienen incluidos en `@rorqual/harness-node`; funcionan directamente tras la
instalación global o local, sin instalar paquetes aparte.

```bash
rorqual --list-modes
rorqual web-basic
rorqual web-a2ui
```

## Desinstalación

```bash
# Instalación global
npm uninstall -g @rorqual/harness-node

# Instalación en un proyecto
npm uninstall @rorqual/harness-node @rorqual/harness
```

La caché de npm no estorba; npm la reutiliza si vuelves a instalar.

Los **datos** viven en las raíces XDG (`~/.config/rorqual`, `~/.local/share/rorqual` y
`~/.cache/rorqual`), en `RORQUAL_HOME` si se fijó, o en `~/.rorqual` si aún no migraste. Con
`--local` o `--sessions` parte de esos datos queda en el workspace. Borrarlos es definitivo:

```bash
rm -rf ~/.config/rorqual ~/.local/share/rorqual ~/.cache/rorqual
```
