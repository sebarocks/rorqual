# CI y workflows de GitHub Actions

Referencia operativa de los workflows en `.github/workflows/`: entorno del runner, pasos que
ejecutan y diferencias respecto al desarrollo local que ya han provocado fallos.

El procedimiento completo de publicación (orden de paquetes, OIDC y comprobaciones de release) está
en [`distribucion.md`](distribucion.md).

## Workflows

| Archivo                                                             | Disparador                     | Qué hace                                                                  |
| ------------------------------------------------------------------- | ------------------------------ | ------------------------------------------------------------------------- |
| [`.github/workflows/verify.yml`](../.github/workflows/verify.yml)   | `push`, `pull_request`         | `check:version`, `verify`, `build:npm` y `release --dry-run --skip-build` |
| [`.github/workflows/release.yml`](../.github/workflows/release.yml) | tags `v*`, `workflow_dispatch` | `verify` y `release` (publicación dual en JSR y npm vía OIDC)             |

### `verify.yml`

Corre cuatro pasos en secuencia:

1. `deno task check:version` — valida versiones, exports y metadatos de todos los paquetes.
2. `deno task verify` — encadena con `&&`: type-check, `check:no-host`, `check:version`, suites
   unitarias en Deno y Node, contratos de plataforma (`deno` → `node` → `bun`) y pruebas de modos
   (`deno` → `node` → `bun`). Como usa `&&`, un fallo en un paso impide ejecutar los siguientes.
3. `deno task build:npm` — genera los artefactos `dist/` de los paquetes npm.
4. `deno task release --dry-run --skip-build` — ensaya la publicación en JSR y npm sin publicar.

### `release.yml`

Usa checkout completo (`fetch-depth: 0`) para validar el tag contra el árbol, configura el registro
de npm sin caché (`package-manager-cache: false`) y solicita únicamente los permisos mínimos:

- `contents: read` — lectura del repositorio.
- `id-token: write` — emisión de token OIDC para autenticar contra JSR y npm sin secretos estáticos.

Antes de publicar ejecuta `deno task verify` completo y después `deno task release`.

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
