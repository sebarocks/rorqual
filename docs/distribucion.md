# Distribución de Stroma y Rorqual

**Estado.** Decidida; implementación pendiente. Cierra **P10.6** cuando el primer release publique
los catorce artefactos y la instalación limpia en Deno, Node y Bun pase. Desde M15 la familia
incluye el lanzador y los tres arneses; desde la Fase 16, el paquete de sandbox. El build npm y la
declaración `bin` de los arneses siguen pendientes.

## 1. Decisión

Todo paquete se publica en **JSR y en npm**, en la **misma versión**, desde el **mismo tag** y en la
**misma operación de release**. Nunca uno sin el otro.

Son diez paquetes y **catorce publicaciones**:

| Paquete                  | JSR | npm | Depende de                                                                            |
| ------------------------ | --- | --- | ------------------------------------------------------------------------------------- |
| `@stroma/core`           | sí  | sí  | —                                                                                     |
| `@rorqual/harness`       | sí  | sí  | `@stroma/core`                                                                        |
| `@rorqual/sandbox`       | sí  | sí  | `@rorqual/harness` (tipos)                                                            |
| `@rorqual/launcher`      | sí  | sí  | `@rorqual/harness`                                                                    |
| `@rorqual/platform-deno` | sí  | no  | `@rorqual/harness` (tipos)                                                            |
| `@rorqual/platform-node` | no  | sí  | `@rorqual/harness` (tipos)                                                            |
| `@rorqual/platform-bun`  | no  | sí  | `@rorqual/platform-node` (runtime), `@rorqual/harness`                                |
| `@rorqual/harness-deno`  | sí  | no  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-deno`, `@rorqual/sandbox` |
| `@rorqual/harness-node`  | no  | sí  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-node`, `@rorqual/sandbox` |
| `@rorqual/harness-bun`   | no  | sí  | `@rorqual/launcher`, `@rorqual/harness`, `@rorqual/platform-bun`, `@rorqual/sandbox`  |

Los paquetes compartidos van a ambos registros. Cada plataforma y cada arnés van a su registro
natural: el arnés de Node importa `node:*` y el de Deno `Deno.*`, así que cruzar registros agregaría
un build sin comprador. Las ausencias son deliberadas y se explican en §5.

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

`@rorqual/harness-*` nombra el **arnés pre-compuesto** para un runtime: `createDenoHarness()` con
sus puertos, su registro de modos, su driver y su `bin.ts` (M15.2). Depende del lanzador, del
harness y de su plataforma; no lleva componentes de agente propios. El `bin` de los manifiestos
espera al build npm de este documento (§4) y a P16.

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
- **`exports`**: solo `"."` por ahora. Los subpaths se añaden cuando haya un consumidor, no antes.
- **`files`**: `dist/`, README y LICENSE. Tests y ejemplos quedan fuera del artefacto.
- **`license`**: hoy no hay `LICENSE` ni campo `license` en ningún manifiesto. Es un **bloqueante de
  publicación**, no un detalle: JSR lo exige y npm lo advierte.
- **`imports` por paquete**: cada `deno.json` declara sus dependencias con especificadores `jsr:`
  (`jsr:@stroma/core@0.1.0`, por ejemplo). Hoy se resuelven por pertenencia al workspace, que no se
  publica.
- **Dependencias entre paquetes**: como los cinco se publican juntos, se declaran con la misma
  versión exacta (o `~`), no con `^`, para que no se mezclen versiones de la familia.
- **`engines`**: el mínimo de Node del artefacto se decide al implementar. El 24.15 es el requisito
  de la **suite**, no necesariamente el del JavaScript publicado. `@std/assert` es de tests y no
  debe entrar en el grafo publicado.

## 5. Las dos ausencias

- **`platform-deno` fuera de npm.** No tiene consumidor Node, y compilarla a JavaScript exige un
  segundo camino de build con los tipos de Deno (`deno types`), que no compra nada.
- **`platform-node` fuera de JSR.** No tiene consumidor Deno. Un consumidor Deno que lo necesite lo
  importa desde npm con `npm:@rorqual/platform-node`; no hace falta una copia en JSR.

`platform-bun` va a npm por arrastre, no por elección: importa valores de `platform-node`
(`translateSystemError`, los stores, el path port y el resolver), así que los dos tienen que
compartir registro. Publicarlo en JSR obligaría a publicar también `platform-node` allí.

Los arneses siguen la misma regla que las plataformas: `harness-deno` solo en JSR y `harness-node`/
`harness-bun` solo en npm. Publicar en los dos registros los que hoy van a uno solo es posible, pero
agrega artefactos sin comprador y un segundo toolchain. Se descarta por ahora; si aparece el
consumidor, se añade.

## 6. Invariantes

1. **Misma versión** en los catorce artefactos. El script de release falla si un manifiesto no
   coincide.
2. **Mismo tag y mismo commit** para JSR y npm.
3. **Orden de dependencias**: `core` → `harness` → `launcher` y `sandbox`; `platform-node` →
   `platform-bun` → `harness-node` → `harness-bun`; `platform-deno` y `harness-deno` después del
   lanzador.
4. **Ningún paquete en un registro sin sus dependencias de runtime** en ese registro.
5. **Un solo release script**. Nunca `npm publish` o `deno publish` a mano.
6. **El artefacto se prueba**, no solo el fuente: al menos un smoke contra `dist/` y una instalación
   limpia desde el registro.
7. **JSR sin slow types**: la API pública declara tipos explícitos. Hoy `no-slow-types` está
   desactivado en `deno.json`; publicar obliga a revisarlo.
8. **Scopes reclamados** en los dos registros: `@rorqual` y `@stroma`. Si alguno está tomado, se
   renombra antes de publicar, no después.
9. **`@std/assert` no es dependencia de runtime**. Es del runner de tests.

## 7. Procedimiento de release

1. Partir de un árbol limpio y un tag anotado `vX.Y.Z`.
2. Comprobar que los diez manifiestos declaran `X.Y.Z`.
3. Construir los artefactos npm.
4. `deno publish --dry-run` y `npm publish --dry-run` por paquete.
5. Publicar en JSR en orden de dependencias.
6. Publicar en npm en orden de dependencias.
7. Instalar desde los registros en directorios limpios (Deno, Node y Bun) y correr un smoke.
8. Si un paso falla después de publicar el primero, **no** se publica el resto: se arregla y se
   publica la misma versión para todos, o se sube la versión de la familia completa.

Tokens: `JSR_TOKEN` y `NPM_TOKEN`. El script los lee del entorno; nunca del repo.

## 8. Verificación

- `deno publish --dry-run` por paquete.
- `npm publish --dry-run` por paquete.
- Instalación limpia:
  - Deno: `deno add jsr:@rorqual/harness` y ejecutar un agente mínimo;
    `deno add
    jsr:@rorqual/harness-deno` para el bin cuando declare `bin`.
  - Node: `npm install @rorqual/harness` y ejecutar el mismo agente;
    `npm install
    @rorqual/harness-node` para el arnés.
  - Bun: `bun add @rorqual/harness` y `bun add @rorqual/harness-bun`.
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
- Subpaths de `exports`.

## 10. Consecuencias

- **Primera ejecución.** Un paquete publicado no escribe en el repositorio: el primer arranque crea
  el **home** (`RORQUAL_HOME` o `~/.rorqual`) con `sessions/`, `extensions/` y `profiles/` (D117,
  M13.1). El instalador no tiene que crear nada, pero el usuario sí necesita permiso de escritura
  sobre ese directorio; en un contenedor se monta como volumen de estado.
- **P10.6** deja de ser una decisión abierta y pasa a ser trabajo de implementación.
- **Deuda nueva**: disciplina de release, build de cuatro paquetes, licencia y revisión de slow
  types. Se registran como P12 cuando se implemente.
- **Se pierde** la propiedad "lo que se lee es lo que corre" en el artefacto npm. Se conserva en el
  JSR, que sigue publicando TypeScript.
- **No se toca** el código del harness ni de Stroma: la decisión es de empaquetado.

## 11. Versionado y migraciones antes de la primera publicación

Mientras la familia **no haya publicado su primera versión** (la `0.1.0` de §1), no hay migraciones
de formatos durables. No es una optimización: es la regla que evita sostener código para archivos que
solo existen en el árbol de desarrollo.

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
y la retirada selectiva que hoy conviven en `sessions.ts`; el lector pasará a aceptar solo la versión
vigente. Lo mismo vale para el perfil. La prueba de que la regla se cumple es que no queda ningún
camino de migración en el código.
