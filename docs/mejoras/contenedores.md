# Contenedores como entorno de sandbox (Docker/Podman)

| Campo     | Valor                                                                                                                                                  |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Origen    | Deuda **P39**, abierta al cerrar la contención de procesos de la Fase 16                                                                               |
| Estado    | **Estudio.** Documento de referencia; **fuera del plan de la Fase 16**; no compromete decisiones, entregas ni orden                                    |
| Ámbito    | Docker/Podman (y `nerdctl` si aparece) como sandbox de `shell`: granularidad, imagen, almacenamiento, ciclo de vida, kill, postura y encaje en Rorqual |
| Evidencia | Mediciones en un host Linux con Docker 29.10 (noviembre de 2026), el código de Rorqual y los harnesses comparados                                      |
| Relación  | [`mejoras-pendientes.md`](../archive/mejoras-pendientes.md) (P39, P35, P36), [`confianza.md`](../confianza.md), [`fase-16-plan.md`](../archive/fase-16-plan.md)        |

## 0. Cómo leerlo

Este documento es un **estudio**, no un plan. Responde a una pregunta concreta —¿tiene sentido usar
Docker o Podman como sandbox de `shell`, y con qué forma?— y no cambia la Fase 16 ni convierte P39
en una entrega. P39 sigue abierta y este texto se revisa cuando aparezca el caso de uso o después
del cierre de la fase.

La conclusión provisional, si se lee solo una sección, es la §11: el contenedor por comando no es la
forma; el estudio favorece un **entorno de ejecución por sesión** (con por workspace como opción y
el contenedor de todo Rorqual como postura de despliegue), con imagen pequeña fijada por digest,
rootfs de solo lectura, temporales acotados y una estrategia explícita de kill. Nada de eso está
decidido.

## 1. La pregunta

La Fase 16 contiene los **efectos de archivo** de los procesos de `shell` en Linux con `bwrap`. Lo
que queda fuera de esa promesa —la red (**P35**), las lecturas (**P36**) y la ejecución in-process
(D216)— es justo lo que un contenedor puede cerrar de paso para `shell`: la imagen es el rootfs
visible, `--network=none` corta la red y el workspace se monta como única escritura.

La pregunta útil no es «¿Docker sí o no?» sino **qué unidad aísla el contenedor y qué estado
sobrevive entre comandos**: el harness entero, un workspace, una sesión o un comando. De esa
decisión salen el coste, el ciclo de vida y el encaje en el contrato.

## 2. Punto de partida en Rorqual

- `SandboxBackend` es **argv puro** (`confine`), más un probe y las firmas de denegación. `bwrap`
  encaja porque envuelve cada comando y muere con él.
- No hay un **seam de entorno de ejecución**: el montaje de una sesión no tiene un
  `create/exec/
  cleanup` con ciclo de vida, y `shell` usa el `CommandRunner` por comando.
- El contenedor hoy es **postura externa** ([`confianza.md`](../confianza.md) §4): correr el harness
  dentro de uno. No pasa por `containment` ni aparece en el reporte.
- `fs` corre in-process y sigue acotado por sus roots; los artefactos, modos y servidores MCP
  también son in-process (D216). Un contenedor de `shell` no los contiene.
- Los subagentes comparten el proceso y heredan la contención del padre; `serve` puede tener varias
  sesiones vivas a la vez.

Un contenedor por sesión o por workspace **no es un `SandboxBackend` puro**: necesita crear el
entorno al montar, ejecutar cada comando dentro y limpiarlo al cerrar. DSH lo dice de forma
explícita: un contenedor «replaces the whole `ctx.shell`/`ctx.fs` capability rather than adding a
backend here»
([`README.md`](../../research/deepseek-harness/packages/sandbox/sandbox/README.md#L32)). Esa es la
primera consecuencia de diseño: P39 no es un backend más, es un seam nuevo.

## 3. Lo que hace el corpus

Ninguno de los harnesses comparados crea un contenedor nuevo por comando como sandbox principal.

| Harness      | Sandbox                                                                                    | Unidad        | ¿Contenedor por comando?                        |
| ------------ | ------------------------------------------------------------------------------------------ | ------------- | ----------------------------------------------- |
| **DSH**      | `bwrap`/Landlock/Seatbelt/Windows por llamada                                              | Proceso       | No: contenedor/microVM «reemplaza la capacidad» |
| **Kilo**     | `bwrap`/Seatbelt (apagado por defecto) + proxy de red                                      | Proceso       | No                                              |
| **Codex**    | Seatbelt (macOS), `bwrap`+seccomp (Linux); `external-sandbox` = «ya estoy dentro»          | Proceso       | No                                              |
| **Autolith** | `cl-exec-sandbox` (bwrap/Seatbelt/AppContainer)                                            | Proceso       | No                                              |
| **pi**       | Todo el proceso en Docker/Docker Sandboxes/OpenShell; microVM Gondolin para las tools      | Entorno       | No: el proceso entero o la tool en una VM       |
| **Hermes**   | Backends Docker/SSH/Modal/Daytona/Vercel; `docker run -d … sleep infinity` + `docker exec` | Agente/sesión | No: contenedor persistente con `exec`           |

Fuentes: DSH [`README.md`](../../research/deepseek-harness/packages/sandbox/sandbox/README.md#L12) y
[`:167`](../../research/deepseek-harness/packages/sandbox/sandbox/README.md#L167); Codex
[`protocol.rs`](../../research/codex/codex-rs/protocol/src/protocol.rs#L1240) (`external-sandbox` es
«the process is already in an external sandbox»); pi
[`containerization.md`](../../research/pi/packages/coding-agent/docs/containerization.md#L1); Hermes
[`docker.py`](../../research/hermes-agent/tools/environments/docker.py#L1019); la tabla comparativa
en [`comparativa-harnesses.md`](../../research/comparativa-harnesses.md#L121).

La consecuencia: el contenedor se usa para aislar **un entorno** (proceso entero, VM de tools,
contenedor persistente por agente), no para aislar **un proceso** por comando. Lo segundo lo hacen
`bwrap`/Seatbelt/Landlock en milisegundos.

## 4. Las cuatro granularidades

| Unidad             | Qué separa             |            Arranque | Coste por comando | Estado entre comandos                | Kill                                     | Complejidad                             |
| ------------------ | ---------------------- | ------------------: | ----------------: | ------------------------------------ | ---------------------------------------- | --------------------------------------- |
| **Rorqual entero** | harness vs host        |               1 vez |    el del proceso | todo el harness                      | parar el contenedor                      | mínima; ya es postura externa           |
| **Por workspace**  | workspace vs workspace | 1 vez por workspace |   ~62 ms (`exec`) | compartido por las sesiones del repo | parar el contenedor                      | media: registro por workspace, reaper   |
| **Por sesión**     | sesión vs sesión       |    1 vez por sesión |   ~62 ms (`exec`) | propio de la sesión                  | parar el contenedor + kill por ejecución | media-alta: ciclo de vida en el montaje |
| **Por comando**    | comando vs comando     |         ~290–350 ms |           ~340 ms | ninguno (fresco)                     | SIGTERM al cliente                       | baja en contrato, alta en latencia      |

- **Rorqual entero** no es una decisión de sandbox: es la receta de
  [`confianza.md`](../confianza.md) §4. Cero código y la frontera más simple, pero todas las
  sesiones comparten el mismo entorno y no hay aislamiento entre ellas.
- **Por workspace** es el compromiso natural de un usuario local: un contenedor por repo, caché y
  toolchain compartidos, sesiones del mismo workspace se ven entre sí. Ahorra contenedores vivos y
  arranques, y hereda el problema de concurrencia dentro del repo.
- **Por sesión** alinea la frontera con el modo, el ciclo de vida y la confianza: cada sesión tiene
  su árbol de procesos, su `/tmp` y su caché; los subagentes comparten la del padre. Es la unidad
  que el estudio favorece, y la que más trabajo de ciclo de vida pide.
- **Por comando** es la única que encaja hoy en `SandboxBackend` sin seam nuevo, y la peor en coste:
  20 comandos pasan de ~1,5 s a ~6,8 s.

## 5. Mediciones

Host: Fedora, Docker 29.10 (rootful; `docker info` declara `seccomp` y `cgroupns`, sin `selinux`),
driver `overlay2`, cgroup v2 con `systemd`, runtime `runc`. Imágenes ya en caché:
`debian:bookworm-slim` (74,9 MB, 1 capa), `node:22-bookworm-slim` (227 MB, 5 capas),
`codicer-codex:latest` (1,63 GB, 8 capas). Podman está instalado pero no arranca en este host
(`/run/user/1000` es de solo lectura). Los números son medianas de 3–5 ejecuciones con la caché
caliente; no son un benchmark y el host tenía otros contenedores en marcha.

### 5.1 Arranque contra tamaño de imagen

| Imagen                  |  Tamaño | Capas | `run --rm … true` |
| ----------------------- | ------: | ----: | ----------------: |
| `debian:bookworm-slim`  | 74,9 MB |     1 |        335–396 ms |
| `node:22-bookworm-slim` |  227 MB |     5 |        340–353 ms |
| `codicer-codex:latest`  | 1,63 GB |     8 |        336–375 ms |

El tamaño y el número de capas **no** dominan el arranque en caliente. El coste es el ciclo de vida:
`create` (89–154 ms), `start -a` (275–307 ms) y `rm` (26–29 ms). La cadena CLI → `dockerd` →
`containerd` → `runc` monta y desmonta namespaces, overlay, cgroups y seccomp en cada comando nuevo.

### 5.2 Disco por contenedor

Cinco contenedores de la misma imagen con `--read-only` y `--tmpfs /tmp`:

- `SizeRw = 0` en los cinco; `SizeRootFs ≈ 74,8 MB` por contenedor (virtual, la imagen se almacena
  una vez).
- Escribir 10 MB en `/tmp` con `--read-only` deja `SizeRw = 0` y 10,79 MiB de **memoria** del
  contenedor: es `tmpfs`, no disco.
- Sin `--read-only`, esos mismos 10 MB aparecen en la capa escribible (`SizeRw = 10 485 760`).

**La imagen no se copia por sesión.** Lo que crece por sesión es la capa escribible si no es de solo
lectura, y sobre todo los **volúmenes de caché** (`~/.npm`, `~/.cargo`, `node_modules` fuera del
workspace): ahí es donde una sesión puede comerse cientos de MB.

### 5.3 Memoria en reposo

- ~415 KB de cgroup por contenedor con `sleep`.
- ~2,3 MB de RSS por `containerd-shim` (3 shims, 7 MB en total).
- El `tmpfs` no se contabiliza aquí: su coste es el del trabajo que escribe en él.

### 5.4 Amortización

| Modelo                         |                               20 comandos |
| ------------------------------ | ----------------------------------------: |
| Contenedor por comando         |                     ~6,8 s (20 × ~340 ms) |
| Contenedor por sesión + `exec` | ~1,55 s (292 ms de apertura + 20 × 62 ms) |

`docker exec` cuesta 62–65 ms por comando: sigue siendo ~8× `bwrap` (7–9 ms), pero cinco veces más
barato que crear y destruir un contenedor por comando.

### 5.5 Kill: el coste oculto del `exec`

- **Contenedor por comando**: SIGTERM al cliente detiene el contenedor; **SIGKILL lo deja vivo**
  (`docker ps` seguía mostrando el contenedor «Up»). Hace falta `--cidfile` + `rm -f` en el aborto,
  o aceptar el huérfano.
- **Contenedor por sesión con `exec`**: matar el cliente de `docker exec` (SIGTERM **o** SIGKILL)
  **no mata el proceso dentro**. `docker top` seguía mostrando el `sleep 30` después de matar el
  cliente. Un plazo que se cumple en el cliente deja el comando corriendo en el contenedor.

Con `bwrap`, matar el proceso mata el árbol (`--die-with-parent`). Para el modelo por sesión hace
falta una de estas, y hay que probarla:

- envolver cada `exec` en `setsid`/`timeout` dentro del contenedor y señalizar el grupo de procesos;
- un supervisor por ejecución que reenvíe la señal;
- `docker kill` del contenedor, que mata también a los demás comandos de esa sesión.

Sin eso, el plazo de `shell` miente.

### 5.6 SELinux y el entorno de las pruebas

El host aplica SELinux. Ejecutar `docker` o `podman` desde el shell del harness (`unconfined_t`)
produce, **por invocación**, dos o tres líneas en el audit del host:

```text
SELINUX_ERR op=security_bounded_transition seresult=denied
  oldcontext=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023
  newcontext=unconfined_u:unconfined_r:container_runtime_t:s0-s0:c0.c1023
AVC avc: denied { nnp_transition nosuid_transition } for comm="bash"
  tcontext=unconfined_u:unconfined_r:container_runtime_t:s0-s0:c0.c1023
  tclass=process2 permissive=0
```

Es la transición al dominio `container_runtime_t` la que se deniega; no es un acceso a archivos, no
afecta al contenedor y no es una brecha: el cliente se queda en `unconfined_t` y habla con el
daemon. El ruido es real y motivó parar las pruebas. Consecuencias:

- Las pruebas de contenedor **no** se hacen desde el shell del harness en un host así: se hacen en
  un entorno desechable o desde una sesión donde la transición esté permitida.
- En Fedora, los binds se montan con `:Z`/`:z` por higiene de etiquetas, aunque el caso medido no
  fuera un problema de etiquetas de archivo.
- No se relabeló nada (no se usó `:Z`) y no quedaron contenedores, imágenes, volúmenes ni redes
  creados por el estudio.
- `getenforce` dentro del sandbox de comandos decía `Disabled`; el host sí aplica. Por eso el ruido
  no se veía desde dentro.

## 6. Economía de la imagen

- **Capas compartidas**: la imagen se guarda una vez por host y todos los contenedores la comparten.
  Una imagen de 2 GB con node, Python y LibreOffice no cuesta 2 GB por sesión: cuesta 2 GB una vez
  (pull, disco, page cache), más la capa escribible de cada contenedor, que con `--read-only` es
  cero.
- **Lo que sí crece**: los volúmenes de caché y de estado del trabajo. Un `npm install` de 300 MB
  por sesión son 1,5 GB con cinco sesiones; el workspace bindeado ya escribe en el host.
- **Imagen mínima**: para la allowlist por defecto de `shell` (`git`, `ls`, `grep`…) basta una base
  de ~100–150 MB con `bash`, `coreutils`, `git`, `rg` y `ca-certificates`. Node/Python/LibreOffice
  son una decisión de **cobertura de herramientas**, no de aislamiento; entran como variantes o como
  imagen del despliegue.
- **Política**: digest fijado, `--pull=never` en el camino del sandbox, `image inspect` en el probe
  y ningún `pull` automático; actualizar la imagen es trabajo del despliegue. `docker image prune` y
  el reaper de contenedores forman parte de la operación.
- **Arranque en frío**: no medido. La primera ejecución de una imagen paga el pull y el page cache;
  el modelo por sesión lo amortiza una vez por sesión viva, el de por comando lo paga en el primer
  comando de cada contenedor.

## 7. Recursos por sesión

Modelo de referencia: rootfs de solo lectura, `--tmpfs /tmp` con tope, `HOME`/caché en un volumen
por sesión y binds del workspace.

| Recurso            | Por sesión                   | Nota                                                |
| ------------------ | ---------------------------- | --------------------------------------------------- |
| Disco              | ~0 sin volumen               | imagen una vez; el volumen de caché es lo que crece |
| RAM                | `tmpfs` (con tope) + ~2,7 MB | cgroup + shim; el trabajo pone el resto             |
| Contenedores vivos | 1                            | con reaper de inactividad                           |
| Procesos           | PID namespace propio         | el kill del contenedor mata el árbol                |

El riesgo del `tmpfs` es la RAM: un build que escribe 2 GB en `/tmp` son 2 GB de memoria. Hay que
poner tope (`--tmpfs /tmp:size=…`), usar un volumen de disco con cuota, o ambas cosas. El riesgo de
los volúmenes es el disco: sin recolección, la caché de cada sesión se acumula.

## 8. Postura de seguridad

- **El socket de Docker es root-equivalente.** Un backend de contenedor contiene los comandos del
  modelo, no al harness: los artefactos in-process, las extensiones, los servidores MCP y la tool
  `fs` siguen con los permisos del proceso (D216). Montar el socket dentro del contenedor destruiría
  la frontera.
- **Podman rootless es preferible** (sin daemon root, mapeo de usuario); Docker rootful es un atajo
  con un coste de confianza que hay que declarar. El host de las mediciones no permitía Podman.
- **Red**: `--network=none` funciona y no afecta al LLM, que es in-process. Puede cerrar **P35**
  para `shell` si el despliegue lo elige; no es lo que el modo promete hoy.
- **Lecturas**: el proceso solo ve la imagen y los binds; eso cierra **P36** para `shell` de hecho.
  La tool `fs` sigue acotada por sus roots, no por el contenedor.
- **Entorno y credenciales**: el proceso arranca con el entorno filtrado del `shell`; no se montan
  `~/.ssh` ni el socket; `--user uid:gid` mantiene la propiedad de los archivos del workspace.
- **Cadena de suministro**: imagen por digest, sin `pull` automático, procedencia verificable.
- **SELinux**: `:Z` en los binds en hosts que lo apliquen; y el contexto desde el que se lanza el
  runtime tiene que estar permitido (§5.6).

## 9. Encaje en Rorqual

Un contenedor por sesión o workspace pide un **seam de entorno de ejecución**, no un
`SandboxBackend`:

- `create`: al montar la sesión (o al primer comando de `shell`), con las raíces escribibles de la
  sesión y la política de red; si falla, la sesión falla cerrada como hoy.
- `exec`: cada `run_command` dentro del entorno, con su `cwd`, su entorno filtrado y su plazo.
- `kill`: por ejecución, con la estrategia de §5.5.
- `cleanup`: al desmontar la sesión o al vencer el plazo de inactividad, con reaper por etiquetas
  para los procesos que mueran mal.
- `fs` sigue in-process y escribe el mismo workspace que el bind; el contenedor no lo sustituye.
- Los subagentes comparten el entorno del padre (heredan la contención); si alguna vez se quiere uno
  por subagente, es otra decisión.
- `serve` con varias sesiones: un contenedor por sesión viva, con límites y reaper; por workspace se
  reduce el número a costa de compartir.

El reporte `containment` tendría que decir qué cubre el backend (`bwrap` o contenedor) y qué no
(in-process, red si es `host`), como ya hace el contrato con `full`/`partial`/`none`.

## 10. Opciones

| Opción               | Aísla                  | Coste         | Riesgo principal                       | Cuándo                                            |
| -------------------- | ---------------------- | ------------- | -------------------------------------- | ------------------------------------------------- |
| **A. Todo Rorqual**  | harness vs host        | cero código   | sin aislamiento entre sesiones         | CI, despliegue, «el harness no toca el host»      |
| **B. Por workspace** | workspace vs workspace | medio         | sesiones del mismo repo se interfieren | usuario local con un repo; caché compartida       |
| **C. Por sesión**    | sesión vs sesión       | medio-alto    | ciclo de vida y kill por ejecución     | `serve`, sesiones concurrentes, subagentes        |
| **D. Por comando**   | comando vs comando     | alto (0,34 s) | latencia y churn                       | aislamiento estricto de one-shots, no por defecto |

## 11. Lo que el estudio favorece

1. **No** un contenedor por comando: es la peor relación latencia/aislamiento y no es lo que hace el
   corpus.
2. **Por sesión** como unidad por defecto, con **por workspace** como opción de compartición y el
   **contenedor de todo Rorqual** como postura de despliegue. Ninguna de las tres es una decisión.
3. Imagen pequeña fijada por digest por defecto; el despliegue puede fijar una más grande; sin
   `pull` automático; volúmenes de caché con tope y recolección.
4. Rootfs de solo lectura, `--tmpfs` acotado, binds del workspace, `--network=none` por defecto para
   `shell`, `--user uid:gid`, sin socket dentro, etiquetas y reaper.
5. `kill` explícito por ejecución, probado con un smoke que mate un `sleep` y compruebe que no queda
   nada.
6. `bwrap` sigue siendo el default de Linux; el contenedor es opt-in para las sesiones que necesitan
   contener red y lecturas.

## 12. Experimentos pendientes y necesidad de un entorno Docker

Las mediciones de §5 son de un host con imágenes en caché y Docker rootful, y con el ruido de
SELinux descrito. Para cerrar el estudio faltan:

| Experimento                             | Qué mide                                                | Por qué importa                            |
| --------------------------------------- | ------------------------------------------------------- | ------------------------------------------ |
| Arranque en frío por imagen             | primer `run` tras limpiar page cache                    | decide si el coste por sesión es tolerable |
| `pull` de imagen mínima vs 2 GB         | tiempo y bytes                                          | operación y primera experiencia            |
| Kill con `setsid`/`timeout` dentro      | ¿muere el árbol? ¿queda proceso?                        | el plazo de `shell` no puede mentir        |
| 5–10 sesiones vivas                     | RAM de shims/cgroups, contenedores                      | coste de `serve` concurrente               |
| Trabajo realista (`npm install`, build) | crecimiento de volumen vs `tmpfs`                       | el disco/RAM real, no el de `true`         |
| Podman rootless + `:Z`                  | arranque, kill, etiquetas                               | postura recomendada y Fedora               |
| Concurrencia de `exec`                  | dos comandos en la misma sesión y en sesiones distintas | interferencia y límites                    |

**Entorno necesario.** Una VM o runner Linux desechable con Docker Engine y Podman rootless, usuario
normal con `sudo`, ≥20 GB libres, red para `pull` y capacidad de limpiar (`docker system prune`,
`podman system reset`). Las pruebas se lanzan desde una sesión normal, **no** desde el shell del
harness en este host Fedora: así se evita el ruido de §5.6 y se reproduce el contexto real. Si el
host es Fedora, comprobar los contextos y usar `:Z` en los binds.

Lo que se puede hacer sin ese entorno: este documento, el guion de medición y la matriz de decisión.
El código espera a la decisión de forma y a los números que falten.

## 13. Preguntas abiertas

1. ¿La unidad por defecto es sesión o workspace? ¿Se elige por despliegue?
2. ¿La imagen la fija el despliegue entero o cada workspace (Dockerfile del repo)?
3. ¿`--network=none` es el default de `shell` o una política del despliegue?
4. ¿Los temporales van a `tmpfs` con tope, a un volumen por sesión o a un directorio del workspace?
5. ¿El kill por ejecución se resuelve con `timeout`/`setsid` dentro, con un supervisor o matando el
   contenedor?
6. ¿Qué pasa con `read-only` y `shell` si el contenedor puede leer sin escribir? Hoy `shell` no
   corre en `read-only`; un contenedor de solo lectura podría cambiarlo, y es una decisión de modo.
7. ¿Los subagentes comparten el contenedor del padre? ¿Y `serve` con sesiones de varios workspaces?
8. ¿Cómo se reporta el alcance extra (red y lecturas) sin fingir que el modo lo promete?
9. ¿Qué límites y GC se documentan como parte del contrato de operación?

## 14. Relación con la deuda

- **P35** (red) y **P36** (lecturas): un contenedor por sesión los cerraría **para `shell`**; no
  cambia `web`, `fs` ni la ejecución in-process.
- **P39**: este estudio es su ficha de análisis; no la cierra.
- **D216**: los artefactos siguen in-process; el contenedor no los contiene.
- **D235** y **D237**: la red fuera de la Fase 16 y la denegación terminal siguen vigentes; el
  contenedor no las reinterpreta.
- **Fase 16**: este estudio está fuera de su plan; no añade entregas ni retrasa E16.4/E16.5.

## 15. Reproducir las mediciones

Con las imágenes en caché, desde una sesión normal (no desde el shell del harness en un host con
SELinux):

```bash
# arranque contra tamaño de imagen
docker run --rm --read-only --tmpfs /tmp --network=none \
  --entrypoint /bin/sh debian:bookworm-slim -c 'exit 0'

# capa escribible: read-only + tmpfs vs capa normal
docker run -d --read-only --tmpfs /tmp --network=none --name rq-ro debian:bookworm-slim sleep 300
docker exec rq-ro sh -c 'dd if=/dev/zero of=/tmp/x bs=1M count=10 2>/dev/null; true'
docker inspect -s rq-ro --format '{{.SizeRw}}'

# amortización: apertura + 20 exec
docker run -d --name rq-exec --read-only --tmpfs /tmp --network=none debian:bookworm-slim sleep 300
time for i in $(seq 1 20); do docker exec rq-exec true; done

# kill del cliente de exec: el proceso de dentro sobrevive
docker exec rq-exec sleep 30 & kill -TERM $!; docker top rq-exec

# SELinux en el host (requiere root)
ausearch -m AVC,USER_AVC,SELINUX_ERR -ts recent | grep -E 'container_runtime_t|docker'
```

Limpiar al terminar: `docker rm -f rq-ro rq-exec`.

## 16. Referencias

- [`comparativa-harnesses.md`](../../research/comparativa-harnesses.md#L121) — tabla de sandbox del
  corpus.
- DSH [`README.md`](../../research/deepseek-harness/packages/sandbox/sandbox/README.md#L12) — «use a
  container, microVM, or remote executor when the whole environment must be isolated».
- Codex [`protocol.rs`](../../research/codex/codex-rs/protocol/src/protocol.rs#L1240) —
  `external-sandbox`.
- pi [`containerization.md`](../../research/pi/packages/coding-agent/docs/containerization.md#L1) —
  proceso entero en Docker, microVM Gondolin para tools.
- Hermes [`docker.py`](../../research/hermes-agent/tools/environments/docker.py#L1019) —
  `docker run -d … sleep infinity` + `docker exec` por agente.
- Kilo `packages/kilo-sandbox/src/bubblewrap.ts` y `seatbelt.ts` — sandbox de SO por comando.
- Autolith [`architecture.org`](../../research/autolith/docs/architecture.org#L390) —
  `cl-exec-sandbox`.
