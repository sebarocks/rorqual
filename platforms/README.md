# Plataformas

Cada runtime tiene su propio paquete, con su propio `deno.json` y su propio `mod.ts`:

| Paquete                  | Runtime | Implementa                                                                        |
| ------------------------ | ------- | --------------------------------------------------------------------------------- |
| `@rorqual/platform-deno` | Deno    | Todo con `Deno.*`, incluido el store de extensiones                               |
| `@rorqual/platform-node` | Node    | Todo con `node:*`, incluido el store de extensiones                               |
| `@rorqual/platform-bun`  | Bun     | `Bun.serve`/`stdin`/`env`; `fs`, procesos, sesiones, DNS y extensiones desde Node |

## Nombres

`platform-*` nombra el **paquete que implementa los puertos** de Rorqual sobre un host concreto, no
un harness para ese host. El harness es host-free y es el mismo en los tres runtimes; lo que cambia
es a qué APIs del host se conectan los puertos. Lo que el paquete exporta lo confirma:
`denoFileSystem`, `denoServe`, `denoStdin`, no componentes de agente ni tools.

`@rorqual/harness-*` nombra el **arnés pre-compuesto** para un runtime —un `createDenoHarness()` con
sus puertos, su registro de modos y su driver, y un `bin.ts`—. Desde D313 hay dos paquetes:
`hosts/deno` y `hosts/node`, que publica el arnés de Bun en `./bun`. Su contrato de modos vive en
[`tools/platform-contract/modes.ts`](../tools/platform-contract/modes.ts). La decisión de
publicación está en [`dev-docs/distribucion.md`](../dev-docs/distribucion.md) y el diseño del
lanzador, en [`dev-docs/archive/lanzador.md`](../dev-docs/archive/lanzador.md).

## La regla

**Las plataformas dependen del harness, nunca al revés.** `@rorqual/harness` y `@rorqual/stroma` no
importan ningún paquete de este directorio: el entrypoint elige la plataforma y le pasa los puertos.

Esa dirección es lo que permite bundlear el harness para un runtime que todavía no tiene plataforma
sin arrastrar `Deno.*`, `node:*` ni `Bun.*`, y es lo que comprueba `deno task check:no-host` (nombre
histórico `check:no-deno`): busca nombres de host en los entrypoints y en `src/` de
`@rorqual/stroma` y `@rorqual/harness`, y aquí no mira.

## Capacidades por runtime

Cada plataforma **declara** qué capacidades ofrece en `src/capabilities.ts` (`denoCapabilities`,
`nodeCapabilities`, `bunCapabilities`), y el contrato de plataforma comprueba que lo declarado
coincide con los puertos que entrega. La declaración importa solo el **tipo**: el contrato corre
también bajo `node --test` y `bun:test` sin el loader del workspace, así que un paquete de
plataforma no depende de código del harness en runtime.

**Regla.** Toda capacidad nueva entra por puerto y contrato de plataforma. Si un runtime no puede,
la **declara no disponible** y el contrato lo verifica; la composición que la necesite falla cerrado
al no recibir su puerto y la capacidad no inventa un default.

| Capacidad    | Deno | Node | Bun | Puerto                  |
| ------------ | ---- | ---- | --- | ----------------------- |
| `fs`         | ✅   | ✅   | ✅  | `LocalFileSystemPort`   |
| `sessions`   | ✅   | ✅   | ✅  | `SessionFileSystem`     |
| `shell`      | ✅   | ✅   | ✅  | `CommandRunner`         |
| `http`       | ✅   | ✅   | ✅  | `ServeFn`               |
| `extensions` | ✅   | ✅   | ✅  | `ExtensionStoreFactory` |
| `mcp`        | ✅   | ✅   | ✅  | `McpStdioPort`          |
| `sandbox`    | ❌   | ❌   | ❌  | (M3)                    |

`LocalFileSystemPort` es el puerto **local** que consume `localFileSystemBackend`; el contrato de la
capacidad es `FsBackend`, que un runtime remoto (R2, OPFS) puede implementar sin `realPath` ni
symlinks. El puerto local implementa `writeFileAtomic` (temporal + `link`/`rename`, D241),
`readFile(path, maxBytes)` acotado por descriptor (D242) y `makeDir`/`remove`/`rename`/`symlink`;
las tres plataformas los implementan. Un host que solo lea puede no implementar los mutadores, y el
backend deriva sus features de los que existan. Desde la
[Fase 17 cerrada](../dev-docs/archive/fase-17-plan.md) la composición acepta un `FsBackend`
inyectado y el backend declara sus features: la columna `fs` sigue midiendo el puerto local, y un
backend remoto es una decisión del host, no una capacidad que declare este paquete (D251). Los
backends R2/OPFS y la plataforma Workers quedan en P47/P48.

`sandbox` es la primera capacidad opcional: se declara no disponible en los tres runtimes hasta que
M3 defina el contrato de modos y una plataforma implemente un backend. `mcp` cubre el transporte
**stdio** (proceso bidireccional); el transporte HTTP usa `fetch`, que es API Web y no necesita
puerto de plataforma. Las capacidades que no son puertos del contrato —`web` (fetch estándar) y
`cli` (stdin)— se documentan en la matriz de
[portabilidad](../dev-docs/stroma-portabilidad.md#5-matriz-de-compatibilidad).

## Por qué paquetes y no subpaths

Un subpath (`@rorqual/harness/platform/deno`) obliga a que el paquete del harness **contenga**
código de host: sus dependencias de desarrollo, su `check` y su publicación arrastran los tres
runtimes. Con paquetes, cada uno declara lo suyo y se puede publicar por separado.

## Ejemplos

Cada plataforma trae las cuatro formas de uso, más un smoke de servidor. Los archivos de una misma
forma son casi idénticos **a propósito**: la diferencia es exactamente lo que cambia de runtime.

| Forma            | Deno                 | Node                 | Bun                 |
| ---------------- | -------------------- | -------------------- | ------------------- |
| CLI interactiva  | `example:deno:cli`   | `example:node:cli`   | `example:bun:cli`   |
| HTTP + SSE       | `example:deno:http`  | `example:node:http`  | `example:bun:http`  |
| Cliente web      | `example:deno:web`   | `example:node:web`   | `example:bun:web`   |
| Servidor (smoke) | `example:deno:serve` | `example:node:serve` | `example:bun:serve` |

Los comandos se invocan con `deno task`. Los de Node incluyen el loader mínimo de ejemplos
(`tools/node/examples.mjs`), que no consulta el grafo de Deno, y `--env-file=.env`; los de Bun, su
`tsconfig` (Bun carga `.env` solo). Para ejecutar sin Deno, ver las guías de
[`Node`](../dev-docs/guia-node.md) y [`Bun`](../dev-docs/guia-bun.md). La forma de librería no
depende del host y se comparte: `examples/agent.ts` y `examples/hello.ts`.

## Tests

Cada plataforma tiene su propia suite, con el runner de su runtime:

| Paquete                  | Archivos                                           | Runner      | Tarea                |
| ------------------------ | -------------------------------------------------- | ----------- | -------------------- |
| `@rorqual/platform-deno` | `platforms/deno/tests/{contract,platform}.test.ts` | `Deno.test` | `test:platform:deno` |
| `@rorqual/platform-node` | `platforms/node/tests/{contract,platform}.test.ts` | `node:test` | `test:platform:node` |
| `@rorqual/platform-bun`  | `platforms/bun/tests/{contract,platform}.test.ts`  | `bun:test`  | `test:platform:bun`  |

**El contrato es uno solo.**
[`tools/platform-contract/contract.ts`](../tools/platform-contract/contract.ts) fija la frontera
común —errores, ciclo del `.jsonl`, proceso, servidor y store de extensiones (escritura atómica,
versiones por contenido, índice e importación real del módulo)— y cada plataforma lo registra con su
runner nativo. No se copia tres veces: una copia por plataforma dejaría de detectar exactamente la
divergencia que el contrato existe para detectar. Lo específico de cada host vive en
`platform.test.ts` (traducción de errores POSIX, bind síncrono de Deno, bind inmediato de Bun,
etc.).

`deno task test:platform` es un alias de `test:platform:deno`. Las suites se ejecutan con estas
tareas: `deno test` a secas descubre también `platforms/*/tests` y falla, porque Deno no entiende
`bun:test` y las pruebas de Deno piden `--allow-*`.

## Store de extensiones

La Fase 7 añade el puerto `ExtensionStoreFactory`, que cada plataforma implementa:

| Plataforma | Export               | Base de escritura                    |
| ---------- | -------------------- | ------------------------------------ |
| Deno       | `denoExtensionStore` | `Deno.*` y URL `file://` propia      |
| Node       | `nodeExtensionStore` | `node:fs/promises` y `pathToFileURL` |
| Bun        | `bunExtensionStore`  | reexporta el de Node                 |

El store escribe `<base>/<sesión>/<componente>/<hash>/mod.js` de forma atómica y mantiene
`<base>/<sesión>/index.jsonl`. En Deno, la tarea o el ejemplo necesita `--allow-read` y
`--allow-write` sobre el directorio de extensiones; la aprobación no concede permisos del host. Una
plataforma que no pueda importar un archivo en runtime (Workers, navegador) no exporta este puerto:
la composición falla cerrado en vez de fingir una capacidad.

## Añadir una plataforma

1. Crear `platforms/<runtime>/` con `deno.json` (nombre `@rorqual/platform-<runtime>`) y `mod.ts`.
2. Implementar los puertos que el runtime pueda ofrecer; los que no, no se exportan y la composición
   falla cerrado al no poder pasarlos.
3. Añadir el paquete al `workspace` del `deno.json` raíz y a las tareas `check` y `example:*`.
4. Añadir `tests/contract.test.ts` (el contrato compartido con el runner del runtime) y
   `tests/platform.test.ts` (lo específico del host), más su tarea `test:platform:<runtime>`. El
   contrato incluye `createExtensionStore(directory)` y el store de extensiones.
5. Copiar los cuatro ejemplos de una plataforma existente y cambiar solo lo que cambia de runtime.
6. Satisfacer el contrato en los tres runtimes que hoy lo corren. Una plataforma nueva que no lo
   pase no está terminada.
