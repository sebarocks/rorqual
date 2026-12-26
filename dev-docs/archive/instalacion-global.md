# Instalación global: binario y addons

> **Histórico.** Nota cerrada sobre la limitación de `0.1.1` con los addons web, superada por
> `D317`–`D319` (`0.2.0`): los addons opcionales se retiraron y `@rorqual/web-basic` y
> `@rorqual/web-a2ui` (sobre `@rorqual/webui`) vienen incluidos en los arneses CLI. Las guías
> vigentes viven en [`../../docs/uso-deno.md`](../../docs/uso-deno.md),
> [`../../docs/uso-node.md`](../../docs/uso-node.md),
> [`../../docs/uso-bun.md`](../../docs/uso-bun.md) y
> [`../../docs/versiones.md`](../../docs/versiones.md). Se conserva como registro histórico.

El binario `rorqual` funciona en los tres runtimes. Los addons web no siempre: el arnés resuelve el
paquete del addon desde su propia instalación (`import.meta.resolve` y luego `import`), y eso choca
con cómo cada gestor acomoda los paquetes globales.

## 1. Instalar el binario sin `npx`/`bunx`

| Runtime | Comando                                                            | Bin                                            |
| ------- | ------------------------------------------------------------------ | ---------------------------------------------- |
| Deno    | `deno install -g -n rorqual … jsr:@rorqual/harness-deno@0.1.1/bin` | `~/.deno/bin/rorqual`                          |
| npm     | `npm install -g @rorqual/harness-node@0.1.1`                       | `$(npm prefix -g)/bin/rorqual` y `rorqual-bun` |
| Bun     | `bun add -g @rorqual/harness-node@0.1.1`                           | `$BUN_INSTALL/bin/rorqual` y `rorqual-bun`     |

- `rorqual` tiene shebang `node`: necesita Node 24 o superior aunque se instale con Bun.
  `rorqual-bun` tiene shebang `bun` y no lo necesita.
- En Deno los permisos quedan fijados en el lanzador de `deno install -g`; para cambiarlos hay que
  reinstalar.
- Sin instalación global, el bin de un proyecto queda en `node_modules/.bin` y se invoca con
  `npm run`/`bun run` o por ruta directa (`./node_modules/.bin/rorqual`).

## 2. El problema con los addons

`discoverAddons` intenta resolver el especificador desnudo del addon (`@rorqual/web-basic`) y, si
resuelve, lo importa. El especificador se resuelve con el mapa o el árbol del CLI, no con el del
proyecto donde se ejecuta.

### npm

Evidencia en un prefijo aislado:

- `npm install -g @rorqual/harness-node@0.1.1 @rorqual/web-basic@0.1.1` deja el addon en
  `<prefix>/lib/node_modules/@rorqual/web-basic`, pero sus imports de `@rorqual/harness` y
  `@rorqual/launcher` no resuelven: npm anida las dependencias del CLI en
  `…/@rorqual/harness-node/node_modules`. El CLI falla cerrado con:

  ```text
  addon "web-basic" (@rorqual/web-basic) is installed but failed to import:
  Cannot find package '@rorqual/harness'
  ```
- Agregar `@rorqual/harness` y `@rorqual/launcher` a la raíz global mueve el error a
  `@rorqual/stroma`.
- Con `@rorqual/harness`, `@rorqual/launcher` y `@rorqual/stroma` en la raíz global, el CLI descubre
  `web-basic` y `web-a2ui`, y `web-basic --anonymous` responde `{"status":"ok"}` en `/health` y
  `200` en `/`.

El addon global necesita su cierre de dependencias en la raíz global.

### Deno

- El lanzador de `deno install -g` es un script con un `deno.json` propio. En una prueba con un
  script local, ese archivo era `{"workspace": []}`: sin `imports` no hay mapa.
- Con ese config, el especificador desnudo no resuelve. Deno emite el mensaje corto:

  ```text
  Import "@rorqual/web-basic" not a dependency
  ```

  `isMissingModule` no reconoce esa variante (la de 0.1.1 es «… and not in import map»), así que el
  CLI termina con código 1 en vez de seguir sin el addon.
- Con un `imports` vacío en el config, el CLI arranca y lista el addon como `(no instalado: …)`.
- `deno install -g --config ./deno.json` copia el import map al config del lanzador —los destinos
  relativos quedan como `file:` absolutos— y entonces el addon se descubre y sirve.
- No se pudo inspeccionar el config generado para una entrada `jsr:`: el entorno de esta revisión no
  alcanzaba jsr.io. El registro del smoke de 0.1.1 dice que el CLI base arranca, lo que sugiere que
  ese config sí incluye `imports`.

### Bun

- `bun add -g @rorqual/harness-node@0.1.1` y después `bun add -g @rorqual/web-basic@0.1.1`: los
  paquetes globales comparten un solo árbol, el addon resuelve sus imports, `--list-modes` lo
  descubre y `/health` responde.

## 3. Qué se usa mientras tanto

- **Node**: instalar el cierre en la raíz global.

  ```bash
  npm install -g @rorqual/harness-node@0.1.1 @rorqual/web-basic@0.1.1 \
    @rorqual/harness@0.1.1 @rorqual/launcher@0.1.1 @rorqual/stroma@0.1.1
  ```

  Alternativa: el CLI en el proyecto (`npm install` local y `npx`), que resuelve el addon desde el
  `node_modules` del proyecto.

- **Deno**: `deno install -g --config ./deno.json` con el import map del addon, o ejecutar el bin
  desde el proyecto con su import map.

- **Bun**: nada extra.

## 4. Condición de cierre

Aceptada por **D317** para `0.2.0` (ver [`decisiones.md`](decisiones.md) y
[`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md)): retirar el descubrimiento de
addons, mover el cableado común del modo web a `@rorqual/launcher` y declarar `@rorqual/web-basic` y
`@rorqual/web-a2ui` (paquetes puros de assets) como dependencias directas de `@rorqual/harness-deno`
y `@rorqual/harness-node`. La opción previa de declarar el cierre como `dependencies` del addon en npm
se descartó porque duplica `@rorqual/launcher` en `node_modules` y rompe `instanceof LauncherError`.
Cuando D317 esté implementada y verificada en los tres runtimes, esta nota se retira.
