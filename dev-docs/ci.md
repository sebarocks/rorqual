# CI y workflows de GitHub Actions

Referencia operativa de los workflows en `.github/workflows/`: entorno del runner, pasos que
ejecutan y diferencias respecto al desarrollo local que ya han provocado fallos.

El procedimiento completo de publicación (orden de paquetes, OIDC y comprobaciones de release) está
en [`distribucion.md`](distribucion.md).

## Workflows

| Archivo                                                             | Disparador                     | Qué hace                                                          |
| ------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------------------------- |
| [`.github/workflows/verify.yml`](../.github/workflows/verify.yml)   | `push`, `pull_request`         | `deno task verify:ci` (check:version, verify, build:npm y ensayo) |
| [`.github/workflows/release.yml`](../.github/workflows/release.yml) | tags `v*`, `workflow_dispatch` | `verify` y `release` (publicación dual en JSR y npm vía OIDC)     |

### `verify.yml`

Corre un único paso, `deno task verify:ci`, que encadena con `&&`:

1. `deno task check:version` — valida versiones, exports y metadatos de todos los paquetes.
2. `deno task verify` — encadena con `&&`: type-check, `check:no-host`, `check:version`, suites
   unitarias en Deno y Node, contratos de plataforma (`deno` → `node` → `bun`) y pruebas de modos
   (`deno` → `node` → `bun`).
3. `deno task build:npm` — genera los artefactos `dist/` de los paquetes npm.
4. `deno task release --dry-run --skip-build` — ensaya la publicación en JSR y npm sin publicar.

La tarea es la única definición de la secuencia: el workflow la invoca como único paso y el mismo
comando reproduce el job en local. Como usa `&&`, un fallo impide ejecutar los siguientes.

### `release.yml`

Usa checkout completo (`fetch-depth: 0`) para validar el tag contra el árbol, configura el registro
de npm (`registry-url: https://registry.npmjs.org`) y solicita únicamente los permisos mínimos:

- `contents: read` — lectura del repositorio.
- `id-token: write` — emisión de token OIDC para autenticar contra JSR y npm sin secretos estáticos.

Antes de publicar ejecuta `deno task verify` completo y después `deno task release`.

### Diagnóstico directo de fallos sin `gh` ni token

GitHub restringe `/actions/jobs/{id}/logs` a peticiones autenticadas incluso en repositorios
públicos, pero expone públicamente las anotaciones de cada job en
`/repos/<owner>/<repo>/check-runs/{job_id}/annotations`. Por eso ambos workflows capturan la salida
de sus pasos de verificación y, solo cuando fallan (`if: failure()`), emiten las últimas 40 líneas
(sin códigos ANSI) como anotación `::error::`, consultables directamente con `curl`.

## Entorno de ejecución

Los dos workflows corren sobre el mismo entorno base (las versiones concretas de cada runtime se
fijan en los archivos YAML):

- **Sistema operativo:** `ubuntu-latest` (Linux x86_64, runner efímero limpio en cada ejecución).
- **Runtimes:** Deno (`denoland/setup-deno`), Node (`actions/setup-node`) y Bun
  (`oven-sh/setup-bun`), instalados en el mismo job.
- **Shell:** los bloques `run:` de GitHub Actions usan `bash`, pero **`/bin/sh` en Ubuntu es
  `dash`**, no `bash`. Todo código o prueba que invoque `/bin/sh` hereda la semántica de `dash`.
- **Entrada estándar y TTY:** ejecución no interactiva sin terminal. Cualquier prompt interactivo
  (por ejemplo, un prompt de permisos de Deno cuando falta un `--allow-*` y no se pasa
  `--no-prompt`) bloquea el proceso hasta agotar timeout.
- **Locale:** inglés / UTF-8 por defecto de la imagen (`en_US.UTF-8` / `C.UTF-8`), distinto del
  locale de máquina local.
- **Red y permisos:** el runner tiene red saliente (necesaria para `setup-*` y `release`), y las
  tareas de prueba de Deno declaran explícitamente sus flags `--allow-*` en `deno.json`.

## Incidencias registradas por diferencias del entorno

### Locale en el formateo de moneda (`0.1.1`)

El primer run de `v0.1.0` falló en `deno task verify` porque una prueba comparaba un literal de
moneda sensible al locale (`EUR` frente a `€`). Se corrigió comparando contra `formatCurrency`.

### `/bin/sh` = `dash` y abort de procesos con descendientes (`0.2.0`)

En local (Fedora), `/bin/sh` es `bash`, que optimiza el último comando de `sh -c "sleep 30"` con
`exec` (no crea proceso hijo). En `ubuntu-latest`, `/bin/sh` es `dash`, que bifurca `sleep 30`; el
nieto hereda los pipes de `stdout` y `stderr`.

Al ejecutarse la prueba `abortar la señal mata el proceso` del contrato de plataforma:

- **Deno (`denoCommandRunner`):** `Deno.Command.output()` enviaba `SIGTERM` solo al hijo directo
  (`dash`, que moría con `code=143`), pero esperaba EOF en `stdout`/`stderr` hasta que terminara
  `sleep 30`, agotando el plazo de 10 s del contrato. Se corrigió pasando a `Deno.Command.spawn()` y
  cancelando los lectores de `stdout`/`stderr` al abortar. `P9.9` sigue abierta porque
  `Deno.Command` no expone grupos de procesos y usar `node:child_process` + `process.kill(-pid)` o
  `Deno.kill` exigiría `--allow-run` sin lista (rompiendo el despliegue acotado de Deno) y
  `--allow-env` (`NODE_V8_COVERAGE`).
- **Bun (`bunCommandRunner`):** `Bun.spawn` tenía el mismo bloqueo al esperar EOF tras matar solo al
  hijo directo (`P10.5`), aunque en CI no llegaba a ejecutarse porque `test:platform:deno` cortaba
  antes. Se corrigió delegando `bunCommandRunner` y `bunMcpStdio` en `@rorqual/platform-node`
  (`detached` + `process.kill(-pid)`), cerrando `P10.5`.
- **Reproducción en local:** la prueba en `tools/platform-contract/contract.ts` usa ahora
  `sh -c "sleep 30; true"` para impedir la optimización `exec` de `bash` y detectar regresiones en
  cualquier shell POSIX.

### `nodeMcpStdio.exited` bloqueado en `close` con `stdout` en modo `"readable"` (`0.2.1`)

Al ejecutarse `test:platform:bun` en `ubuntu-latest`, `el puerto MCP escribe y lee por los flujos
del proceso` agotó el timeout de 5 s de `bun test` tras `child.kill()` + `await child.exited`:

- **Causa:** `nodeMcpStdio` resolvía `exited` con `child.once("close")` (que espera al cierre de
  `stdout` y `stderr`, no solo a la muerte del proceso). Al leer un trozo con
  `stdout[Symbol.asyncIterator]()`, el stream queda en modo `"readable"` pausado. En `ubuntu-latest`
  (`/bin/sh` = `dash`), `sh -c "cat"` bifurca `cat`; cuando `dash` muere antes de que `cat` cierre
  su pipe, `#handleOnExit` de Bun llama `stdout.resume()`, que no drena un stream con listener
  `"readable"`, y `stdout` nunca emite `"close"`. El mismo bloqueo ocurría también en Node y Bun si
  quedaban bytes sin leer en `stdout` antes de llamar `kill()`.
- **Corrección:** `nodeMcpStdio` resuelve `exited` con `child.once("exit")` (y comprueba
  `exitCode`/`signalCode` ya asentados), igual que `denoMcpStdio` (`child.status`) y el contrato de
  `McpProcess.exited`.
- **Reproducción en local:** `tools/platform-contract/contract.ts` deja salida pendiente en `stdout`
  antes de matar el proceso MCP, y `platforms/bun/tests/platform.test.ts` ejercita explícitamente un
  nieto que retiene `stdout` unos milisegundos tras morir el padre.

### Trusted Publishing en npm: `npm publish` directo (`0.2.1`)

En el primer intento de `release.yml` sobre `v0.2.1`, los 10 paquetes de JSR se publicaron bien pero
npm rechazó `@rorqual/stroma` con `403 Forbidden - OIDC permission denied for this action` porque el
Trusted Publisher de npm no tenía habilitada la publicación directa (`npm publish`) y exigía modo
*staged publish*.

Se habilitó `npm publish` directo con OIDC en los 11 paquetes npm para mantener la publicación en
una sola pasada en orden de dependencias (`tools/release.ts`), manteniendo provenance firmado con
Sigstore y sin `NPM_TOKEN` estático. Como `tools/release.ts` es idempotente (`alreadyPublishedJsr` /
`alreadyPublishedNpm`), re-ejecutar el job de `v0.2.1` omite JSR y completa npm.

### `release --dry-run` con la versión ya publicada (`0.3.0`)

Tras publicar `0.3.0`, el run de `verify` en `master` falló en el paso `release dry-run`
(`deno task release --dry-run --skip-build`): `npm publish --dry-run` rechaza empaquetar una versión
que ya existe en el registro (`You cannot publish over the previously published versions: 0.3.0`).
No es una diferencia de entorno: el mismo comando falla igual en local.

- **Causa:** `dryRunJsr` y `dryRunNpm` no consultaban `alreadyPublishedJsr` / `alreadyPublishedNpm`,
  a diferencia de la publicación real, que ya es idempotente y omite los paquetes publicados.
- **Corrección:** ambos dry-runs omiten ahora los paquetes cuya versión ya está en el registro y lo
  anuncian en la salida. `deno task release --dry-run --skip-build` termina en 0 tras un release y
  sigue haciendo el ensayo completo de una versión nueva.
- **Cobertura:** `deno task verify` no incluía `build:npm` ni el ensayo de release; `P65` cerró la
  brecha con `deno task verify:ci`, que ejecuta la secuencia completa y es lo que invoca el
  workflow.

## Mejoras pendientes

### Endurecimiento del release OIDC sin staging manual por paquete

Para conservar una puerta de aprobación humana en la publicación a npm sin tener que aprobar 11
paquetes manualmente en `npmjs.com`:

1. **Proteger los tags `v*` en GitHub** mediante un Ruleset que limite la creación y actualización de
   tags de release al mantenedor.
2. **Deshabilitar publicación por tokens en npm** (dejar los paquetes en modo *solo OIDC /
   disallow tokens* en la configuración de cada paquete).
3. **Añadir un GitHub Actions Environment (p. ej. `release`) con *Required reviewers*:** declarar
   `environment: release` en [`.github/workflows/release.yml`](../.github/workflows/release.yml) y
   vincular ese mismo nombre de environment en el Trusted Publisher de cada paquete en `npmjs.com`.
   Así un solo clic de aprobación humana autoriza la publicación ordenada de toda la familia.
