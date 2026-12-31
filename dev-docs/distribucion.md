# Distribución de Stroma y Rorqual

**Estado.** `0.3.0` está publicada en JSR y npm. El mapa vigente (`tools/packages.ts`) tiene **trece
paquetes y veintiuna publicaciones**: diez paquetes en JSR y once en npm. `@rorqual/harness-bun` ya
no es un paquete: Node y Bun comparten `@rorqual/harness-node` (D313). Los clientes web `web-basic`
y `web-a2ui` se incluyen en los arneses CLI (D317) y comparten `@rorqual/webui` (D318, D320,
recortado a primitivas mínimas en D330); `@rorqual/harness-node` declara `@microsoft/mxc-sdk` como
dependencia opcional para el sandbox de Windows (D321). El build npm y los `bin` están implementados
(`tools/build-npm.ts`); los once paquetes npm construyen `dist/`. El procedimiento de release vive
en `tools/release.ts` y el smoke del artefacto en `tools/artifact-smoke.ts`.

## 1. Decisión

Los paquetes compartidos se publican en **JSR y npm**, en la **misma versión**, desde el **mismo
tag** y en la **misma operación de release**. Nunca uno sin el otro. Cada plataforma y cada arnés
van a su registro natural; las ausencias son deliberadas, se declaran con `"publish": false` y se
explican en §5.

El mapa vigente (`tools/packages.ts`) es:

| Paquete                  | JSR | npm | Depende de / notas                                                                                                                                                                                                                                                                 |
| ------------------------ | --- | --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@rorqual/stroma`        | sí  | sí  | —                                                                                                                                                                                                                                                                                  |
| `@rorqual/harness`       | sí  | sí  | `@rorqual/stroma`; exporta `.`; `./agent` se declara cuando exista la fachada (D314, SDK-2, SDK-4, SDK-5 y SDK-7)                                                                                                                                                                                  |
| `@rorqual/launcher`      | sí  | sí  | `@rorqual/harness`                                                                                                                                                                                                                                                                 |
| `@rorqual/sandbox`       | sí  | sí  | `@rorqual/harness` (tipos)                                                                                                                                                                                                                                                         |
| `@rorqual/providers`     | sí  | sí  | `@rorqual/harness`; subpaths `./openai`, `./openrouter`, `./anthropic` y `./google`                                                                                                                                                                                                |
| `@rorqual/platform-deno` | sí  | no  | `@rorqual/harness` (tipos)                                                                                                                                                                                                                                                         |
| `@rorqual/platform-node` | no  | sí  | `@rorqual/harness` (tipos)                                                                                                                                                                                                                                                         |
| `@rorqual/platform-bun`  | no  | sí  | `@rorqual/platform-node` (runtime), `@rorqual/harness`                                                                                                                                                                                                                             |
| `@rorqual/webui`         | sí  | sí  | —; subpaths `./client`, `./themes`, `./markdown` y `./widgets`                                                                                                                                                                                                                     |
| `@rorqual/web-basic`     | sí  | sí  | `@rorqual/webui` (assets puros)                                                                                                                                                                                                                                                    |
| `@rorqual/web-a2ui`      | sí  | sí  | `@rorqual/webui` (assets puros)                                                                                                                                                                                                                                                    |
| `@rorqual/harness-deno`  | sí  | no  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-deno`, `@rorqual/sandbox`, `@rorqual/providers`, `@rorqual/webui`, `@rorqual/web-basic` y `@rorqual/web-a2ui`; subpath `./bin`                                                                                         |
| `@rorqual/harness-node`  | no  | sí  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-node`, `@rorqual/platform-bun`, `@rorqual/sandbox`, `@rorqual/providers`, `@rorqual/webui`, `@rorqual/web-basic` y `@rorqual/web-a2ui`; subpath `./bun`; bins `rorqual` y `rorqual-bun`; `@microsoft/mxc-sdk` opcional |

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

Los clientes web (`@rorqual/web-basic` y `@rorqual/web-a2ui`) son **paquetes puros de assets** y se
incluyen directamente en los arneses CLI (D317); ya no son opcionales ni se descubren al arrancar.
`@rorqual/webui` reúne la capa compartida `/lib/*`, el sistema de diseño, los temas y los subpaths
programáticos (D318, D320). La arquitectura vigente de los clientes está en
[`web-paquetes.md`](web-paquetes.md), cuyo cuerpo conserva el diseño histórico de D312.

**SDK-1 está cerrada (D314):** `createAgent` es el subpath `@rorqual/harness/agent` y no hay paquete
`@rorqual/agent`; el mapa vigente no cambia por ello. El subpath se declara en `exports` cuando
exista la fachada, y solo importa `@rorqual/stroma` y `@rorqual/harness`. Su composición y sus
aprobaciones siguen en SDK-2, SDK-4, SDK-5 y SDK-7.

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
- **Build**: `tools/build-npm.ts` compila los once paquetes npm del mapa en orden de dependencias
  con `tsc` (`declaration: true`, `rewriteRelativeImportExtensions: true`, `allowJs` para la copia
  A2UI del lanzador). El toolchain vive en `.scratch/npm-build` y el script lo instala si falta.
  `dist/` publica JavaScript y declaraciones; las declaraciones reescriben sus especificadores `.ts`
  a `.js` porque `tsc` no lo hace por sí solo. Los tests y `tsconfig.build.json` quedan fuera del
  artefacto. Los clientes web también construyen `dist/` para npm: Node no procesa TypeScript dentro
  de `node_modules`.
- **`exports`**: los paquetes publican `"."`; `@rorqual/providers` añade sus cuatro subpaths,
  `@rorqual/webui` añade `./client`, `./themes`, `./markdown` y `./widgets`, `@rorqual/harness-node`
  añade `"./bun"` y `@rorqual/harness-deno` añade `"./bin"` (D320). `@rorqual/harness` añadirá
  `"./agent"` cuando exista la fachada (D314); los demás subpaths se añaden cuando haya un
  consumidor, no antes.
- **`files`**: `dist/`, README y LICENSE. Tests y ejemplos quedan fuera del artefacto.
- **`license`**: todos los manifiestos declaran `"license": "MIT"` y cada paquete npm lleva su copia
  de `LICENSE`; JSR incluye la licencia del paquete o la de la raíz.
- **Dependencias**: en el workspace Deno resuelve por `imports` y referencias de miembro; el build
  npm exige que `package.json` declare las dependencias y `check:version` las compara con el mapa.
  Los paquetes web declaran solo `@rorqual/webui` (D318) y los arneses declaran las tres capas web
  como dependencias directas (D317).
- **Dependencias entre paquetes**: como los paquetes se publican juntos, se declaran con la misma
  versión exacta (`0.2.2`), no con `^`, para que no se mezclen versiones de la familia.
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
- **`webui`, `web-basic` y `web-a2ui` en ambos.** Son paquetes puros de datos y se incluyen
  directamente en los arneses CLI (D317); `webui` es la capa compartida y publica los subpaths
  programáticos (D318, D320).

Publicar en los dos registros un paquete que hoy va a uno solo es posible, pero agrega artefactos
sin comprador y un segundo toolchain. Se descarta por ahora; si aparece el consumidor, se añade.

## 6. Invariantes

1. **Misma versión** en todos los artefactos del mapa. `check:version` falla si un manifiesto no
   coincide.
2. **Mismo tag y mismo commit** para JSR y npm.
3. **Orden de dependencias**: `stroma` → `harness` → `launcher`, `sandbox`, `providers` y
   `platform-deno` → `platform-node` → `platform-bun` → `webui` → `web-basic` → `web-a2ui` →
   `harness-deno` y `harness-node`. Es el mismo orden del build npm y de `tools/packages.ts`.
4. **Ningún paquete en un registro sin sus dependencias de runtime** en ese registro.
5. **Un solo procedimiento de release**. `tools/release.ts` es la única vía: chequea versión, árbol
   limpio y tag, construye, corre el smoke y publica en orden de dependencias. Nunca se publica un
   paquete suelto a mano.
6. **El artefacto se prueba**, no solo el fuente: `build:npm`, `npm pack`, una instalación limpia
   desde el registro y un smoke contra `dist/`. `deno task smoke:artifacts` cubre la parte local.
7. **JSR sin slow types**. P61 quedó cerrada: el arnés ya no usa la ampliación global de tipos;
   `@rorqual/stroma` se especializa con un mapa explícito en `contracts.ts` y el lanzador repite el
   patrón con `LauncherServices`. Los diez paquetes JSR pasan el dry-run sin `--allow-slow-types`;
   ninguno lo publica.
8. **Scope reclamado**: `@rorqual` en los dos registros. El paquete de Stroma vive ahí como
   `@rorqual/stroma` (D315); no hay un scope `@stroma` en uso. Si el scope está tomado, se renombra
   antes de publicar, no después.
9. **`@std/assert` no es dependencia de runtime**. Es del runner de tests.

## 7. Procedimiento de release

1. Partir de un árbol limpio y un tag anotado `vX.Y.Z`.
2. `deno task release --dry-run`: chequea la versión, construye los once artefactos npm, corre el
   smoke del artefacto (`smoke:artifacts`) y los dry-runs de JSR y npm. No exige el tag, así que se
   puede ensayar antes de etiquetar. Los paquetes cuya versión ya está publicada se omiten, igual
   que en la publicación real, para que el ensayo siga siendo idempotente.
3. `deno task release`: repite los chequeos y publica. Exige el tag `vX.Y.Z` sobre `HEAD` y un árbol
   limpio. Publica en JSR y npm en orden de dependencias, por paquete, sin flags de slow types.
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

- `deno task build:npm` en 0; cada uno de los once paquetes npm tiene su `mod.js` y su `mod.d.ts`, y
  las declaraciones no referencian `.ts`.
- `deno task publish:dry-run` en 0; revisar que la lista de archivos de cada paquete JSR no incluya
  tests ni `dist/`, y que ningún paquete lleve `--allow-slow-types`. El `package.json` sí viaja en
  los paquetes que lo tienen: JSR lo usa para metadatos y compatibilidad.
- `npm publish --dry-run` por paquete; revisar el tarball con `npm pack` y que no lleve tests ni
  `src/`.
- `deno task smoke:artifacts`: empaqueta los once paquetes npm, los instala en un directorio limpio
  y comprueba que los paquetes web importan en Node como datos puros, que el CLI anuncia `web-basic`
  y `web-a2ui` sin pasos extra, que `@rorqual/harness` no arrastra UI y que un consumidor TypeScript
  compila con `skipLibCheck: false`.
- La matriz completa se ensaya en un directorio vacío: `npm pack` de los once paquetes npm,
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
- El CLI se prueba con los clientes web incluidos: `--list-modes` muestra `web-basic` y `web-a2ui`,
  `rorqual web-basic` arranca y `/` carga, y `rorqual web-a2ui` arranca. No hay pasos de instalación
  de addons ni pistas de «no instalado».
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
  `createAgent` es el subpath `@rorqual/harness/agent`; SDK-2, SDK-4, SDK-5 y SDK-7 siguen abiertas y la fachada no
  existe todavía.
- El reparto de los clientes web y sus assets: [`web-paquetes.md`](web-paquetes.md).
- El `openapi.json` de `serve` y la generación de un cliente futuro.
- Los subpaths de `exports` más allá de `./bun`, `./bin`, los de proveedores y los de
  `@rorqual/webui`.

## 10. Consecuencias

- **Primera ejecución.** Un paquete publicado no escribe en el repositorio: el primer arranque crea
  el **home** con las raíces XDG (`~/.config/rorqual`, `~/.local/share/rorqual`, `~/.cache/rorqual`,
  `~/.local/state/rorqual`), `RORQUAL_HOME` si se fija, o `~/.rorqual` heredado (D117, D319). El
  instalador no tiene que crear nada, pero el usuario sí necesita permiso de escritura sobre esas
  raíces; en un contenedor se montan como volumen de estado.
- El primer release publicó el SDK embebido y los arneses; desde `0.2.0` los clientes web viajan
  dentro de los arneses CLI (D317) y comparten `@rorqual/webui` (D318).
- **Implementado en D313**: el paquete de proveedores, el fin de `hosts/shared`, la retirada de
  `harness-bun`, los artefactos npm del mapa actual, los `bin` y los `publish: false`.
- **Implementado en el corte de release**: `tools/release.ts`, `tools/artifact-smoke.ts`, el subpath
  `./bin` de `harness-deno`, el build npm de los clientes web y el cierre de **P61** con las
  fachadas `contracts.ts`/`launcher/src/app.ts` sin ampliación global de tipos.
- **Deuda**: la copia del núcleo A2UI en el lanzador y su prueba de paridad con la copia del
  cliente. La duplicación de `/lib/*` quedó cerrada con `@rorqual/webui` (D318).
- **Se pierde** la propiedad "lo que se lee es lo que corre" en el artefacto npm. Se conserva en el
  JSR, que sigue publicando TypeScript.
- **No se toca** el código del kernel ni de Stroma: la decisión es de empaquetado. El paquete de
  proveedores y los arneses sí cambian de forma.

## 11. Versionado y migraciones desde la primera publicación

La familia publicó `0.1.0`; esa es la línea base. El formato de sesión quedó en **v1** y el perfil
en **v2**, sin lectores de versiones anteriores ni migradores. `0.1.1` es un parche del CLI y no
cambia ningún formato.

Desde este tag:

1. **Un cambio de formato sube versión con su migración probada**, o retira la versión anterior con
   un error que la nombra (precedente D162). No se reutiliza una versión publicada.
2. **El estado local es durable.** Las raíces XDG (o `RORQUAL_HOME`) y `<workspace>/.rorqual`
   contienen sesiones, perfiles, extensiones y credenciales de usuarios reales; borrarlos ya no es
   parte del procedimiento. Un cambio de formato que los afecte necesita migración o una retirada
   explícita.
3. **Cada formato conserva su primera versión publicada.** Sesión v1 y perfil v2 son las versiones
   que leen los binarios de la familia; un archivo con otra versión se rechaza con un error
   explícito.
4. **Los documentos que fijan números concretos se actualizan al cambiar el formato.** D276 y
   [`proveedores.md`](proveedores.md) son el precedente.

La prueba de que la regla se cumple es que no queda ningún camino de migración en el código para
formatos que nunca se publicaron. Lo que se publique a partir de `0.1.0` sí puede necesitar
migración.
