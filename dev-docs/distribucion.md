# Distribución de Stroma y Rorqual

**Estado.** Decidida; el empaquetado de los clientes web ya está implementado (D312) y el release
sigue pendiente. Cierra **P10.6** cuando el primer release publique los artefactos del mapa y la
instalación limpia en Deno, Node y Bun pase. El mapa base tiene **diez paquetes y quince
publicaciones**; los clientes web son **paquetes opcionales** (D312) y llevan el total a **doce
paquetes y diecinueve publicaciones**. `@rorqual/harness-bun` ya no es un paquete: Node y Bun
comparten `@rorqual/harness-node`. El build npm y la declaración `bin` de los arneses siguen
pendientes; los web exportan TS por ahora.

## 1. Decisión

Los paquetes compartidos se publican en **JSR y npm**, en la **misma versión**, desde el **mismo
tag** y en la **misma operación de release**. Nunca uno sin el otro. Cada plataforma y cada arnés
van a su registro natural; las ausencias son deliberadas y se explican en §5.

Son diez paquetes y **quince publicaciones**:

| Paquete                  | JSR | npm | Depende de                                                                                                                           |
| ------------------------ | --- | --- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@stroma/core`           | sí  | sí  | —                                                                                                                                    |
| `@rorqual/harness`       | sí  | sí  | `@stroma/core`; exporta `.` y `./agent`                                                                                              |
| `@rorqual/launcher`      | sí  | sí  | `@rorqual/harness`                                                                                                                   |
| `@rorqual/sandbox`       | sí  | sí  | `@rorqual/harness` (tipos)                                                                                                           |
| `@rorqual/platform-deno` | sí  | no  | `@rorqual/harness` (tipos)                                                                                                           |
| `@rorqual/platform-node` | no  | sí  | `@rorqual/harness` (tipos)                                                                                                           |
| `@rorqual/platform-bun`  | no  | sí  | `@rorqual/platform-node` (runtime), `@rorqual/harness`                                                                               |
| `@rorqual/harness-deno`  | sí  | no  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-deno`, `@rorqual/sandbox`, `@rorqual/providers`                          |
| `@rorqual/harness-node`  | no  | sí  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-node`, `@rorqual/platform-bun`, `@rorqual/sandbox`, `@rorqual/providers` |
| `@rorqual/providers`     | sí  | sí  | `@rorqual/harness`; `./openrouter` reutiliza `./openai`                                                                              |

`@rorqual/harness-node` es un solo paquete npm para Node y Bun. Publica dos `bin` (`rorqual` y
`rorqual-bun`) o uno que detecta `globalThis.Bun`; el arnés de Bun vive como subpath del mismo
paquete. `@rorqual/platform-bun` se conserva porque el SDK embebido en Bun y el subpath de Bun lo
necesitan.

Los paquetes web son **opcionales**: no son dependencias de los arneses; el arnés los descubre al
arrancar (D312). Cuando están instalados, añaden su modo y sus assets:

| Paquete              | JSR | npm | Depende de                                                        |
| -------------------- | --- | --- | ----------------------------------------------------------------- |
| `@rorqual/web-basic` | sí  | sí  | `@rorqual/harness`, `@rorqual/launcher`                           |
| `@rorqual/web-a2ui`  | sí  | sí  | `@rorqual/harness`, `@rorqual/launcher`; copia propia de `/lib/*` |

Cada uno incluye su modo, sus assets y una copia de los compartidos `/lib/*`; la duplicación es
deuda hasta que exista `@rorqual/webui`. Con los dos, el total es **doce paquetes y diecinueve
publicaciones**. `@rorqual/webui` será el paquete de los compartidos y llevará el total a **trece
paquetes y veintiuna publicaciones**; su condición de cierre está en
[`web-paquetes.md`](web-paquetes.md).

El mapa asume que `createAgent` es un subpath de `@rorqual/harness`. Si SDK-1 elige un paquete
`@rorqual/agent`, el mapa suma un paquete y dos publicaciones; se actualiza al cerrar esa pregunta.

Los paquetes compartidos van a ambos registros. Cada plataforma y cada arnés van a su registro
natural: el arnés de Node importa `node:*` y el de Deno `Deno.*`, así que cruzar registros agregaría
un build sin comprador. Las ausencias se explican en §5.

## 2. Por qué ambos

- **JSR** es la casa de Deno y Bun: publica TypeScript, no exige build, genera documentación y
  resuelve `jsr:@rorqual/harness` de forma nativa.
- **npm** es la casa de Node: `npm install @rorqual/harness` es la experiencia que P10.6 nombra.
- La capa de compatibilidad npm de JSR transpila TS y genera `.d.ts`, pero el paquete aterriza como
  `@jsr/rorqual__harness`, no está en npmjs y "go to definition" apunta al JavaScript transpilado.
  No cierra P10.6; solo lo aproxima.

## 3. Nomenclatura

`@rorqual/platform-*` nombra el **paquete que implementa los puertos** de Rorqual sobre un host
concreto, no un harness para ese host. El harness es host-free y es el mismo en los tres runtimes;
lo que cambia es a qué APIs del host se conectan los puertos.

La prueba es lo que exporta el paquete: `denoFileSystem`, `denoServe`, `denoStdin`, no componentes
de agente ni tools. Por eso el prefijo `platform-` describe la capa y agrupa las tres en cualquier
listado.

`@rorqual/harness-*` nombra el **arnés pre-compuesto** para un runtime: `createDenoHarness()` o
`createNodeHarness()`/`createBunHarness()` con sus puertos, su registro de modos, su driver y su
`bin.ts` (M15.2). Depende del lanzador, del harness, de su plataforma y de los proveedores; no lleva
componentes de agente propios. Desde la fusión Node+Bun, `harness-node` cubre los dos runtimes y
`harness-bun` deja de existir como paquete. El `bin` de los manifiestos espera al build npm de este
documento (§4) y a P16.

## 4. Un fuente, dos artefactos

En cada paquete conviven los dos manifiestos:

```text
stroma/packages/core/
  mod.ts, src/…        # el fuente, uno solo
  deno.json            # JSR: exports -> ./mod.ts, license, imports
  package.json         # npm: exports -> ./dist/index.js, types -> ./dist/index.d.ts
  tsconfig.build.json  # solo para el artefacto npm
```

- **El fuente no cambia.** Los imports siguen siendo `@rorqual/harness`; JSR resuelve por `imports`
  con `jsr:` y npm por `node_modules`.
- **Build**: `tsc` con `declaration: true` y `rewriteRelativeImportExtensions: true` para los
  especificadores `.ts`, o `tsdown` si se prefiere bundle. `erasableSyntaxOnly` ya garantiza que el
  fuente es emitible.
- **`exports`**: los paquetes publican `"."`; `@rorqual/harness` añade `"./agent"` para el SDK
  embebido y `@rorqual/harness-node` añade el subpath de Bun. Los demás subpaths se añaden cuando
  haya un consumidor, no antes.
- **`files`**: `dist/`, README y LICENSE. Tests y ejemplos quedan fuera del artefacto.
- **`license`**: `LICENSE` existe en la raíz (MIT), pero ningún manifiesto declara `license`. Es un
  **bloqueante de publicación**: JSR lo exige y npm lo advierte. Hay que añadir `"license": "MIT"` a
  cada manifiesto y copiar el archivo dentro de cada paquete npm.
- **`imports` por paquete**: cada `deno.json` declara sus dependencias con especificadores `jsr:`
  (`jsr:@stroma/core@0.1.0`, por ejemplo). En el workspace se resuelven por pertenencia, que no se
  publica. Los paquetes web ya declaran `@rorqual/harness` y `@rorqual/launcher` con `jsr:` (D312);
  el resto sigue pendiente.
- **Dependencias entre paquetes**: como los paquetes se publican juntos, se declaran con la misma
  versión exacta (o `~`), no con `^`, para que no se mezclen versiones de la familia. Deno unfurla
  `^0.1.0` por defecto; si se quiere exacta, hay que declarar `imports` explícitos por paquete.
- **`engines`**: el mínimo de Node del artefacto se decide al implementar. El 24.15 es el requisito
  de la **suite**, no necesariamente el del JavaScript publicado. `@std/assert` es de tests y no
  debe entrar en el grafo publicado.

## 5. Las ausencias

- **`platform-deno` fuera de npm.** No tiene consumidor Node, y compilarla a JavaScript exige un
  segundo camino de build con los tipos de Deno (`deno types`), que no compra nada.
- **`platform-node` fuera de JSR.** No tiene consumidor Deno. Un consumidor Deno que lo necesite lo
  importa desde npm con `npm:@rorqual/platform-node`; no hace falta una copia en JSR.
- **`platform-bun` fuera de JSR.** Va a npm por arrastre, no por elección: importa valores de
  `platform-node` (`translateSystemError`, los stores, el path port y el resolver), así que los dos
  tienen que compartir registro. Publicarlo en JSR obligaría a publicar también `platform-node`
  allí.
- **`harness-deno` fuera de npm.** Importa `Deno.*` y los assets de los clientes; no tiene
  consumidor Node.
- **`harness-node` fuera de JSR.** Importa `node:*` y `Bun.*`; no tiene consumidor Deno. Cubre Node
  y Bun en un solo paquete npm.
- **`providers` en ambos.** Los arneses de los dos registros lo necesitan y un consumidor de
  librería también.
- **`web-basic` y `web-a2ui` en ambos.** Son opcionales; cada uno trae su modo y sus assets, y el
  arnés los descubre con `discoverAddons`. `web-a2ui` copia la porción de `/lib/*` que importa hasta
  que exista `@rorqual/webui`; el arnés sirve una sola copia cuando los cuerpos coinciden.

Publicar en los dos registros un paquete que hoy va a uno solo es posible, pero agrega artefactos
sin comprador y un segundo toolchain. Se descarta por ahora; si aparece el consumidor, se añade.

## 6. Invariantes

1. **Misma versión** en todos los artefactos del mapa. El script de release falla si un manifiesto
   no coincide.
2. **Mismo tag y mismo commit** para JSR y npm.
3. **Orden de dependencias**: `core` → `harness` → `launcher`, `sandbox` y `platform-*` →
   `platform-bun` → `providers` → `harness-deno` y `harness-node` → `web-basic` → `web-a2ui`. Los
   web son opcionales y dependen de `harness`/`launcher`; se publican después de los arneses, no
   antes.
4. **Ningún paquete en un registro sin sus dependencias de runtime** en ese registro.
5. **Un solo release script**. Nunca `npm publish` o `deno publish` a mano.
6. **El artefacto se prueba**, no solo el fuente: al menos un smoke contra `dist/` y una instalación
   limpia desde el registro.
7. **JSR sin slow types**: la API pública declara tipos explícitos. Hoy `no-slow-types` está
   desactivado en `deno.json`; publicar obliga a revisarlo. `@rorqual/harness` falla el chequeo por
   el `declare module "@stroma/core"` de `contracts.ts`, que JSR rechaza como módulo ambiental. La
   decisión de release es **publicarlo con `--allow-slow-types`** hasta que la ampliación de
   servicios tenga una forma que JSR acepte; la deuda queda registrada con esa condición y el
   `dry-run` con el flag termina en 0.
8. **Scopes reclamados** en los dos registros: `@rorqual` y `@stroma`. Si alguno está tomado, se
   renombra antes de publicar, no después.
9. **`@std/assert` no es dependencia de runtime**. Es del runner de tests.

## 7. Procedimiento de release

1. Partir de un árbol limpio y un tag anotado `vX.Y.Z`.
2. Comprobar que todos los manifiestos del mapa declaran `X.Y.Z`.
3. Construir los artefactos npm.
4. `deno publish --dry-run` y `npm publish --dry-run` por paquete. `@rorqual/harness` lleva
   `--allow-slow-types` por la ampliación de `@stroma/core`; el resto publica sin el flag.
5. Publicar en JSR en orden de dependencias.
6. Publicar en npm en orden de dependencias.
7. Instalar desde los registros en directorios limpios (Deno, Node y Bun) y correr un smoke.
8. Si un paso falla después de publicar el primero, **no** se publica el resto: se arregla y se
   publica la misma versión para todos, o se sube la versión de la familia completa.

Tokens: `JSR_TOKEN` y `NPM_TOKEN`. El script los lee del entorno; nunca del repo.

## 8. Verificación

- `deno publish --dry-run` por paquete; revisar que la lista de archivos no incluya tests ni
  archivos fuera del paquete.
- `npm publish --dry-run` por paquete; revisar el tarball con `npm pack`.
- Instalación limpia:
  - Deno: `deno add jsr:@rorqual/harness` y ejecutar un agente mínimo;
    `deno add
    jsr:@rorqual/harness-deno` para el CLI cuando declare `bin`.
  - Node: `npm install @rorqual/harness` y ejecutar el mismo agente;
    `npm install
    @rorqual/harness-node` para el arnés; `npx rorqual`.
  - Bun: `bun add @rorqual/harness` y `bun add @rorqual/harness-node`; `bunx rorqual` o el bin
    `rorqual-bun`.
- El CLI base se prueba **sin** los paquetes web: `--help` y `--list-modes` no deben anunciar
  `web-basic` ni `web-a2ui`. Después se instala `@rorqual/web-basic` y se comprueba que el modo
  aparece, que `rorqual web-basic` arranca y que `/` carga. Lo mismo con `@rorqual/web-a2ui` y
  `/a2ui`. En Deno, el `deno add jsr:@rorqual/web-basic` es el paso que lo hace descubrible.
- El smoke corre contra el artefacto instalado, no contra el workspace. Si solo se prueba el fuente,
  el release puede romper el `dist/` y nadie se entera.

## 9. Lo que no se decide aquí

- La política de versionado completa (semver, cuándo 1.0). El corte de migraciones antes de la
  primera publicación se decide en §11.
- Un CLI publicado como artefacto propio.
- **P10.3**: el runner de Node necesita `deno` en `PATH`; es infraestructura de tests, no del
  artefacto.
- **P11.6**: la suite completa bajo Bun sigue bloqueada por `@std/assert`; la distribución no la
  arregla.
- El SDK embebido y sus preguntas: [`sdk.md`](mejoras/sdk.md).
- El reparto de los clientes web y sus assets: [`web-paquetes.md`](web-paquetes.md).
- El `openapi.json` de `serve` y la generación de un cliente futuro.
- Los subpaths de `exports` más allá de `./agent` y el subpath de Bun.

## 10. Consecuencias

- **Primera ejecución.** Un paquete publicado no escribe en el repositorio: el primer arranque crea
  el **home** (`RORQUAL_HOME` o `~/.rorqual`) con `sessions/`, `extensions/` y `profiles/` (D117,
  M13.1). El instalador no tiene que crear nada, pero el usuario sí necesita permiso de escritura
  sobre ese directorio; en un contenedor se monta como volumen de estado.
- **P10.6** deja de ser una decisión abierta y pasa a ser trabajo de implementación. El primer
  release publica el SDK embebido y los arneses; los paquetes web son **opcionales** y se publican
  después. El CLI base no queda bloqueado por los assets.
- **Deuda nueva**: disciplina de release, build de los paquetes npm (ocho sin web; diez con web),
  licencia, el `--allow-slow-types` del arnés mientras la ampliación de `@stroma/core` no tenga una
  forma que JSR acepte, la duplicación de `/lib/*` hasta `@rorqual/webui`, la copia del núcleo A2UI
  en el lanzador y el descubrimiento opcional en Deno/JSR. Se registran como `P` cuando se
  implemente.
- **Se pierde** la propiedad "lo que se lee es lo que corre" en el artefacto npm. Se conserva en el
  JSR, que sigue publicando TypeScript.
- **No se toca** el código del harness ni de Stroma: la decisión es de empaquetado. La fusión
  Node+Bun y los paquetes web sí cambian el empaquetado de los arneses.

## 11. Versionado y migraciones antes de la primera publicación

Mientras la familia **no haya publicado su primera versión** (la `0.1.0` de §1), no hay migraciones
de formatos durables. No es una optimización: es la regla que evita sostener código para archivos
que solo existen en el árbol de desarrollo.

Reglas:

1. **Cada formato durable empieza en su primera versión.** Sesión, perfil, selección, catálogo o
   cualquier otro formato que nazca en este periodo se numera desde `1`; no hay versiones anteriores
   que leer, aceptar ni retirar.
2. **Ningún lector de versiones previas.** Un archivo que declare otra versión se rechaza con un
   error explícito; no se migra, no se cuarentena y no se acepta como si fuera la vigente. Se borra
   el código de migración en vez de conservarlo sin usuarios.
3. **La primera versión publicada es la línea base.** Desde ese tag, un cambio de formato o sube
   versión con su migración probada, o retira la versión anterior con un error que la nombra
   (precedente D162). Esa decisión se toma al publicar, no antes.
4. **El estado local es descartable.** `RORQUAL_HOME` y `<workspace>/.rorqual` se pueden borrar sin
   ceremonia; ningún dato pre-0.1.0 se promete estable. Un despliegue que necesite conservarlos
   espera a la primera versión publicada.
5. **Los documentos que fijaban números concretos se renumeran al implementar.** D276 de
   [`proveedores.md`](proveedores.md) es la primera instancia de esta regla: perfil y cabecera de
   sesión pasan a su primera versión, sin lectores de las anteriores.

**Consecuencia.** Al implementar los formatos nuevos se eliminará la cadena de migradores de sesión
y la retirada selectiva que hoy conviven en `sessions.ts`; el lector pasará a aceptar solo la
versión vigente. Lo mismo vale para el perfil. La prueba de que la regla se cumple es que no queda
ningún camino de migración en el código.
