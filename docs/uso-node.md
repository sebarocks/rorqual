# Uso en Node

Rorqual en Node: instalación global con npm, el comando `rorqual`, modos web y desinstalación. Los
modos, el cliente web, los perfiles y las sesiones son comunes a los tres runtimes: ver
[`uso.md`](uso.md).

## Requisitos

- Node 24 o superior.

## Instalación global

Para usar Rorqual en todo el sistema, sin depender de un proyecto:

```bash
npm install -g @rorqual/harness-node@0.1.1
rorqual --version
rorqual repl
```

`npm` deja los bins `rorqual` y `rorqual-bun` en el prefijo global (`npm prefix -g`), en su
directorio `bin`. Si ese directorio no está en el `PATH`, agrégalo a tu perfil de terminal:

```bash
echo "$(npm prefix -g)/bin"
```

La instalación global es la más directa para una herramienta de sistema: sirve en cualquier
workspace y no necesita `npx`.

## Instalación en un proyecto

Cuando necesites una versión fijada por proyecto, o los modos web junto al CLI:

```bash
npm install @rorqual/harness@0.1.1
npm install @rorqual/harness-node@0.1.1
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

`web-basic` y `web-a2ui` son addons opcionales; se instalan con la misma versión que el CLI. El
arnés los descubre al arrancar y cada uno aporta su modo y sus assets.

Con la **instalación global**:

```bash
npm install -g @rorqual/web-basic@0.1.1        # o @rorqual/web-a2ui@0.1.1
rorqual --list-modes
```

Con la **instalación en el proyecto**:

```bash
npm install @rorqual/web-basic@0.1.1        # o @rorqual/web-a2ui@0.1.1
npx rorqual web-basic
```

`rorqual --list-modes` confirma el descubrimiento: con el addon, el modo aparece con su descripción;
sin él, se lista como `(no instalado: …)` y el CLI rechaza el modo como desconocido.

## Desinstalación

```bash
# Instalación global
npm uninstall -g @rorqual/harness-node @rorqual/web-basic @rorqual/web-a2ui \
  @rorqual/harness @rorqual/launcher @rorqual/stroma

# Instalación en un proyecto
npm uninstall @rorqual/web-basic        # o @rorqual/web-a2ui
npm uninstall @rorqual/harness-node @rorqual/harness
```

La caché de npm no estorba; npm la reutiliza si vuelves a instalar.

Los **datos** viven en el home, `RORQUAL_HOME` o `~/.rorqual`: perfiles, sesiones, reglas,
extensiones y credenciales. Con `--local` o `--sessions` parte de esos datos queda en el workspace.
Borrar el home es definitivo:

```bash
rm -rf ~/.rorqual
```
