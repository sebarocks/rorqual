# Distribución de Stroma y Rorqual

**Estado.** Implementada en el árbol; el release sigue pendiente. Cierra **P10.6** cuando el primer
release publique los artefactos del mapa y la instalación limpia en Deno, Node y Bun pase. El mapa
base tiene **diez paquetes y quince publicaciones**; los clientes web son **paquetes opcionales**
(D312) y llevan el total a **doce paquetes y diecinueve publicaciones**. `@rorqual/harness-bun` ya
no es un paquete: Node y Bun comparten `@rorqual/harness-node` (D313). El build npm y los `bin`
están implementados (`tools/build-npm.ts`); los diez paquetes npm construyen `dist/`, web incluidos.
El procedimiento de release vive en `tools/release.ts` y el smoke del artefacto en
`tools/artifact-smoke.ts`.

## 1. Decisión

Los paquetes compartidos se publican en **JSR y npm**, en la **misma versión**, desde el **mismo
tag** y en la **misma operación de release**. Nunca uno sin el otro. Cada plataforma y cada arnés
van a su registro natural; las ausencias son deliberadas, se declaran con `"publish": false` y se
explican en §5.

Son diez paquetes y **quince publicaciones**:

| Paquete                  | JSR | npm | Depende de                                                                                                                           |
| ------------------------ | --- | --- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `@rorqual/stroma`        | sí  | sí  | —                                                                                                                                    |
| `@rorqual/harness`       | sí  | sí  | `@rorqual/stroma`; exporta `.`; `./agent` se declara cuando exista la fachada (D314, SDK-2–SDK-7)                                    |
| `@rorqual/launcher`      | sí  | sí  | `@rorqual/harness`                                                                                                                   |
| `@rorqual/sandbox`       | sí  | sí  | `@rorqual/harness` (tipos)                                                                                                           |
| `@rorqual/platform-deno` | sí  | no  | `@rorqual/harness` (tipos)                                                                                                           |
| `@rorqual/platform-node` | no  | sí  | `@rorqual/harness` (tipos)                                                                                                           |
| `@rorqual/platform-bun`  | no  | sí  | `@rorqual/platform-node` (runtime), `@rorqual/harness`                                                                               |
| `@rorqual/harness-deno`  | sí  | no  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-deno`, `@rorqual/sandbox`, `@rorqual/providers`                          |
| `@rorqual/harness-node`  | no  | sí  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-node`, `@rorqual/platform-bun`, `@rorqual/sandbox`, `@rorqual/providers` |
| `@rorqual/providers`     | sí  | sí  | `@rorqual/harness`; `./openrouter` reutiliza `./openai`                                                                              |

`@rorqual/stroma` es el runtime de componentes. Se publica en el scope de Rorqual porque la
organización `stroma` de npm ya existe y no es del proyecto; JSR y npm comparten así una sola
identidad (D315). La separación con Rorqual es de código y de dependencia, no de scope: el paquete
no depende del harness.

`@rorqual/providers` es **un solo paquete** (D313) con un subpath por proveedor: `./openai`,
`./openrouter`, `./anthropic` y `./google`; la raíz exporta `providerDeployment`,
`migrateProviderCache` y `llmAudit`, que es lo que el arnés monta. Reemplaza los cuatro paquetes
`llm-*` de D266.

`@rorqual/harness-node` es un solo paquete npm para Node y Bun: la raíz es el arnés de Node y
`./bun` el de Bun, con los dos `bin` (`rorqual` y `rorqual-bun`). El arnés de Bun vive en el mismo
paquete y `@rorqual/platform-bun` se conserva porque el SDK embebido en Bun y el subpath de Bun lo
necesitan.

Los paquetes web son **opcionales**: no son dependencias de los arneses; el arnés los descubre al
arrancar (D312). Cuando están instalados, añaden su modo y sus assets:

| Paquete              | JSR | npm | Depende de                                                                            |
| -------------------- | --- | --- | ------------------------------------------------------------------------------------- |
| `@rorqual/web-basic` | sí  | sí  | `@rorqual/harness`, `@rorqual/launcher` (peer npm opcional)                           |
| `@rorqual/web-a2ui`  | sí  | sí  | `@rorqual/harness`, `@rorqual/launcher` (peer npm opcional); copia propia de `/lib/*` |

Cada uno incluye su modo, sus assets y una copia de los compartidos `/lib/*`; la duplicación es
deuda hasta que exista `@rorqual/webui`. Con los dos, el total es **doce paquetes y diecinueve
publicaciones**. `@rorqual/webui` será el paquete de los compartidos y llevará el total a **trece
paquetes y veintiuna publicaciones**; su condición de cierre está en
[`web-paquetes.md`](web-paquetes.md).

**SDK-1 está cerrada (D314):** `createAgent` es el subpath `@rorqual/harness/agent` y no hay paquete
`@rorqual/agent`; el mapa se queda en diez paquetes base y doce con web. El subpath se declara en
`exports` cuando exista la fachada, y solo importa `@rorqual/stroma` y `@rorqual/harness`. Su
composición y sus aprobaciones siguen en SDK-2–SDK-7.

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
`createNodeHarness()`/`createBunHarness()` con sus puertos, su registro de modos, su driver y sus
`bin` (M15.2). Depende del lanzador, del harness, de su plataforma, de los proveedores y del
sandbox; no lleva componentes de agente propios. Desde D313, `harness-node` cubre Node y Bun con la
raíz y el subpath `./bun`, y `harness-bun` ya no existe como paquete. `harness-deno` publica además
el subpath `./bin`, que es lo que `deno install -g` instala como CLI.

## 4. Un fuente, dos artefactos

En cada paquete conviven los dos manifiestos y el build del artefacto npm:

```text
stroma/packages/core/
  mod.ts, src/…        # el fuente, uno solo
  deno.json            # JSR: exports -> ./mod.ts, license, imports, publish
  package.json         # npm: exports -> ./dist/mod.js, types -> ./dist/mod.d.ts
  tsconfig.build.json  # solo para el artefacto npm
  dist/                # artefacto construido; no se versiona
```

- **El fuente no cambia.** Los imports siguen siendo `@rorqual/harness`; JSR resuelve por `imports`
  con `jsr:` y npm por `node_modules`.
- **Build**: `tools/build-npm.ts` compila los diez paquetes npm del mapa en orden de dependencias
  con `tsc` (`declaration: true`, `rewriteRelativeImportExtensions: true`, `allowJs` para la copia
  A2UI del lanzador). El toolchain vive en `.scratch/npm-build` y el script lo instala si falta.
  `dist/` publica JavaScript y declaraciones; las declaraciones reescriben sus especificadores `.ts`
  a `.js` porque `tsc` no lo hace por sí solo. Los tests y `tsconfig.build.json` quedan fuera del
  artefacto. Los clientes web también construyen `dist/` para npm: Node no procesa TypeScript dentro
  de `node_modules`, así que publicarlos como fuente rompía el descubrimiento del addon.
- **`exports`**: los paquetes publican `"."`; `@rorqual/providers` añade sus cuatro subpaths,
  `@rorqual/harness-node` añade `"./bun"` y `@rorqual/harness-deno` añade `"./bin"`.
  `@rorqual/harness` añadirá `"./agent"` cuando exista la fachada (D314); los demás subpaths se
  añaden cuando haya un consumidor, no antes.
- **`files`**: `dist/`, README y LICENSE. Tests y ejemplos quedan fuera del artefacto.
- **`license`**: todos los manifiestos declaran `"license": "MIT"` y cada paquete npm lleva su copia
  de `LICENSE`; JSR incluye la licencia del paquete o la de la raíz.
- **`imports` por paquete**: los paquetes web declaran sus dependencias con especificadores `jsr:`.
  En el workspace, Deno reescribe las referencias a miembros por sus equivalentes de registro al
  publicar, así que los paquetes base no necesitan repetirlas; el build npm sí exige que
  `package.json` declare las dependencias, y `check:version` las compara con el mapa.
- **Dependencias entre paquetes**: como los paquetes se publican juntos, se declaran con la misma
  versión exacta (`0.1.0`), no con `^`, para que no se mezclen versiones de la familia.
- **`engines`**: todos los paquetes npm declaran `"node": ">=24"`, el mínimo que ejecuta el
  artefacto.
- **`@std/assert` no es dependencia de runtime**: es del runner de tests y no entra en el grafo
  publicado.
- **Ausencias**: un paquete que no publica en JSR declara `"publish": false`; `check:version` falla
  si la ausencia no está declarada o si un paquete JSR la declara. Así, `deno publish` desde la raíz
  publica solo el mapa JSR.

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
  librería también. Los cuatro `llm-*` de D266 se pliegan en sus subpaths (D313).
- **`web-basic` y `web-a2ui` en ambos.** Son opcionales; cada uno trae su modo y sus assets, y el
  arnés los descubre con `discoverAddons`. `web-a2ui` copia la porción de `/lib/*` que importa hasta
  que exista `@rorqual/webui`; el arnés sirve una sola copia cuando los cuerpos coinciden.

Publicar en los dos registros un paquete que hoy va a uno solo es posible, pero agrega artefactos
sin comprador y un segundo toolchain. Se descarta por ahora; si aparece el consumidor, se añade.

## 6. Invariantes

1. **Misma versión** en todos los artefactos del mapa. `check:version` falla si un manifiesto no
   coincide.
2. **Mismo tag y mismo commit** para JSR y npm.
3. **Orden de dependencias**: `core` → `harness` → `launcher`, `sandbox` y `platform-*` →
   `platform-bun` → `providers` → `harness-deno` y `harness-node` → `web-basic` → `web-a2ui`. Los
   web son opcionales y dependen de `harness`/`launcher`; se publican después de los arneses, no
   antes. Es el mismo orden del build npm.
4. **Ningún paquete en un registro sin sus dependencias de runtime** en ese registro.
5. **Un solo procedimiento de release**. `tools/release.ts` es la única vía: chequea versión, árbol
   limpio y tag, construye, corre el smoke y publica en orden de dependencias. Nunca se publica un
   paquete suelto a mano.
6. **El artefacto se prueba**, no solo el fuente: `build:npm`, `npm pack`, una instalación limpia
   desde el registro y un smoke contra `dist/`. `deno task smoke:artifacts` cubre la parte local.
7. **JSR sin slow types** salvo `@rorqual/harness`, por **P61**: el
   `declare module "@rorqual/stroma"` de `contracts.ts` es un módulo ambiental que JSR rechaza.
   `@rorqual/providers` ya declara sus tipos públicos y su dry-run pasa sin el flag, pero el release
   lo publica igual con `--allow-slow-types` por política mientras P61 siga abierta. El resto
   publica sin el flag. Condición de cierre de P61: la ampliación de servicios adopta una forma que
   JSR acepta y el dry-run del arnés termina en 0 sin `--allow-slow-types`.
8. **Scope reclamado**: `@rorqual` en los dos registros. El paquete de Stroma vive ahí como
   `@rorqual/stroma` (D315); no hay un scope `@stroma` en uso. Si el scope está tomado, se renombra
   antes de publicar, no después.
9. **`@std/assert` no es dependencia de runtime**. Es del runner de tests.

## 7. Procedimiento de release

1. Partir de un árbol limpio y un tag anotado `vX.Y.Z`.
2. `deno task release --dry-run`: chequea la versión, construye los diez artefactos npm, corre el
   smoke del artefacto (`smoke:artifacts`) y los dry-runs de JSR y npm. No exige el tag, así que se
   puede ensayar antes de etiquetar.
3. `deno task release`: repite los chequeos y publica. Exige el tag `vX.Y.Z` sobre `HEAD` y un árbol
   limpio. Publica en JSR y npm en orden de dependencias, por paquete: `@rorqual/harness` y
   `@rorqual/providers` llevan `--allow-slow-types` (P61) y el resto no. No usa `deno publish` desde
   la raíz justamente para no aplicar ese flag a todos.
4. Instalar desde los registros en directorios limpios (Deno, Node y Bun) y correr un smoke. Es el
   criterio de cierre de P10.6.
5. Si un paso falla después de publicar el primero, **no** se publica el resto: se arregla y se
   publica la misma versión para todos, o se sube la versión de la familia completa.

Tokens: `JSR_TOKEN` y `NPM_TOKEN`. El script los lee del entorno; nunca del repo. `NPM_TOKEN` se
expone como `NODE_AUTH_TOKEN`, que npm usa si tu `.npmrc` lo referencia (setup-node lo hace) o si
publicas con `npm login`. Sin token, Deno y npm usan autenticación interactiva u OIDC. El **primer
publish de npm** necesita un token granular (el trusted publisher no puede crear la primera
versión); después se configura trusted publishing para el release desde CI.
`.github/workflows/verify.yml` corre la verificación y el ensayo de release en cada push;
`.github/workflows/release.yml` ejecuta `deno task release` por tag con OIDC.

## 8. Verificación

- `deno task build:npm` en 0; cada uno de los diez `dist/` tiene su `mod.js` y su `mod.d.ts`, y las
  declaraciones no referencian `.ts`.
- `deno task publish:dry-run` en 0; revisar que la lista de archivos de cada paquete JSR no incluya
  tests ni `dist/`, y que el arnés y proveedores lleven el flag de P61. El `package.json` sí viaja
  en los paquetes que lo tienen: JSR lo usa para metadatos y compatibilidad.
- `npm publish --dry-run` por paquete; revisar el tarball con `npm pack` y que no lleve tests ni
  `src/`.
- `deno task smoke:artifacts`: empaqueta los diez paquetes, los instala en un directorio limpio y
  comprueba que los addons web importan en Node, que el CLI base no anuncia modos ausentes, que los
  modos aparecen con los addons y que un consumidor TypeScript compila con `skipLibCheck: false`.
- La matriz completa se ensaya en un directorio vacío: `npm pack` de los diez paquetes npm,
  instalación en orden, `tsc` de un consumidor con `skipLibCheck: false` e import de
  `@rorqual/harness`, `@rorqual/harness-node`, `@rorqual/harness-node/bun` y los subpaths de
  proveedores. `rorqual --help`, `--version` y `--list-modes` corren desde el artefacto instalado.
- Instalación limpia desde los registros:
  - Deno: `deno add jsr:@rorqual/harness` y ejecutar un agente mínimo;
    `deno install -g -n rorqual … jsr:@rorqual/harness-deno/bin` para el CLI.
  - Node: `npm install @rorqual/harness` y ejecutar el mismo agente;
    `npm install
    @rorqual/harness-node` para el arnés; `npx rorqual`.
  - Bun: `bun add @rorqual/harness` y `bun add @rorqual/harness-node`; `bunx rorqual` o el bin
    `rorqual-bun`.
- El CLI base se prueba **sin** los paquetes web: `--help` no los anuncia y `--list-modes` los
  muestra como no instalados con la pista (`npm install …`). Después se instala `@rorqual/web-basic`
  y se comprueba que el modo aparece sin pista, que `rorqual web-basic` arranca y que `/` carga. Lo
  mismo con `@rorqual/web-a2ui` y `/a2ui`. En Deno, el `deno add jsr:@rorqual/web-basic` es el paso
  que lo hace descubrible.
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
- El SDK embebido y sus preguntas: [`sdk.md`](mejoras/sdk.md). **SDK-1 resuelta (D314):**
  `createAgent` es el subpath `@rorqual/harness/agent`; SDK-2–SDK-7 siguen abiertas y la fachada no
  existe todavía.
- El reparto de los clientes web y sus assets: [`web-paquetes.md`](web-paquetes.md).
- El `openapi.json` de `serve` y la generación de un cliente futuro.
- Los subpaths de `exports` más allá de `./bun`, `./bin` y los de proveedores.

## 10. Consecuencias

- **Primera ejecución.** Un paquete publicado no escribe en el repositorio: el primer arranque crea
  el **home** (`RORQUAL_HOME` o `~/.rorqual`) con `sessions/`, `extensions/` y `profiles/` (D117,
  M13.1). El instalador no tiene que crear nada, pero el usuario sí necesita permiso de escritura
  sobre ese directorio; en un contenedor se monta como volumen de estado.
- **P10.6** deja de ser una decisión abierta y pasa a ser trabajo de implementación. El primer
  release publica el SDK embebido y los arneses; los paquetes web son **opcionales** y se publican
  después. El CLI base no queda bloqueado por los assets.
- **Implementado en D313**: el paquete de proveedores, el fin de `hosts/shared`, la retirada de
  `harness-bun`, los diez artefactos npm (web incluidos), los `bin` y los `publish: false`.
- **Implementado en el corte de release**: `tools/release.ts`, `tools/artifact-smoke.ts`, el subpath
  `./bin` de `harness-deno` y el build npm de los clientes web.
- **Deuda**: **P61** (el módulo ambiental de `@rorqual/stroma` que obliga a `--allow-slow-types` en
  el arnés; proveedores lleva el flag por política), la duplicación de `/lib/*` hasta
  `@rorqual/webui`, la copia del núcleo A2UI en el lanzador y el descubrimiento opcional en
  Deno/JSR. Se registran como `P` cuando se implemente.
- **Se pierde** la propiedad "lo que se lee es lo que corre" en el artefacto npm. Se conserva en el
  JSR, que sigue publicando TypeScript.
- **No se toca** el código del kernel ni de Stroma: la decisión es de empaquetado. El paquete de
  proveedores y los arneses sí cambian de forma.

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

**Implementado antes del primer tag.** `SESSION_FORMAT_VERSION` es `1`; `sessions.ts` solo lee v1 y
aparta el resto en cuarentena, sin migradores ni retirada selectiva. Las fixtures de replay y las
guías vivas usan v1. El perfil sigue en v2: renumerarlo es la parte de §11 que queda pendiente y no
bloquea este tag.
