# Confianza: qué contiene Rorqual y qué no

Este documento es la **postura de confianza** de Rorqual. Describe lo que el harness hace hoy, lo
que promete el contrato de modos (M3) y dónde está la contención real: el sandbox de procesos
—`bwrap` en Linux y Microsoft MXC en Windows 11 24H2+ (D321)— y, por encima de él, el contenedor. La
red, las lecturas, la ejecución in-process, macOS y las versiones de Windows anteriores a 11 24H2
quedan fuera (**P35**, **P36**, **P40**).

## 1. Dos cosas distintas

| Pregunta                                 | Quién la responde                                        | Qué no es                 |
| ---------------------------------------- | -------------------------------------------------------- | ------------------------- |
| ¿Qué permite esta sesión?                | `ExecutionMode` (`read-only`, `workspace-write`, `full`) | Una frontera de seguridad |
| ¿Cuánto puede aplicar el runtime?        | `ContainmentEnforcement` (`full`, `partial`, `none`)     | Una aprobación            |
| ¿Quién autoriza esta operación concreta? | `approval`, sus reglas persistentes y el cliente         | Contención                |

**La aprobación no es contención.** Autorizar un `run_command` no lo aísla: el proceso corre con los
permisos del harness. Del mismo modo, un modo `workspace-write` sin un backend que lo aplique no es
una jaula; por eso el contrato falla cerrado cuando no hay backend.

## 2. Lo que hay hoy

- `shell` confina por **política**: allowlist exacta de comandos, `cwd` dentro de los roots, plazo,
  tope de salida y autorización por llamada. Si la allowlist incluye un intérprete (`sh`, `python`,
  `deno`) o una herramienta que escribe (`git`), el proceso puede hacer lo que esa herramienta haga
  con los permisos del harness.
- `fs` acota por los roots del **backend local** y **la escritura es opt-in** (M10/M10b/Fase 17):
  exige `writable` en el provider, consulta el modo de la sesión, pide aprobación por llamada y
  aplica una guarda de versión opaca (el backend local usa SHA-256 del contenido) con un lock por
  `targetKey`. La observación es un componente (`fs-observation`): sin ella, o sin una decisión
  `allow`, toda escritura falla cerrada (D243). La escritura no está aislada: en `full` escribe con
  los permisos del proceso, y una sesión `read-only` o sin `writable` la deniega antes de publicar
  una solicitud. La contención real por llamada —un backend que aplique la frontera del modo— es
  **P43**, con el diseño de D258.
- `web` pide **aprobación por llamada** (`web.fetch`/`web.mutate`) y revalida redirects; una
  allowlist opcional acota hosts. La red no está contenida por los modos: un host alcanzable sigue
  siendo alcanzable. La búsqueda web (`web_search`, **D327–D329**) opera en cascada —adaptadores
  propios de nivel 1 (Brave, Tavily, SearXNG) sobre `WebFetchPort` o respaldo nativo de nivel 2 en
  dialectos oficiales de `@rorqual/providers`— bajo la clase `web.search` de `approval`: a diferencia
  del resto de clases, nace con postura `"allow"` por defecto en las composiciones con capacidades
  (endurecible a `"ask"` o `"deny"` en `approval.policy`). Los adaptadores de nivel 1 desactivan
  redirects automáticos (para no filtrar credenciales), guardan secretos en `credentials.json` (no
  en `web-search.json`) y proyectan los resultados delimitados como datos externos no confiables
  (`<web_search_results untrusted="true">`).
- `approval` decide por clase de operación, falla cerrado y desde M4a audita cada solicitud; desde
  M4b recuerda decisiones como reglas por operación exacta. Ninguna de las dos aísla.
- **El modo automático de aprobación (D309) es una decisión de despliegue, no un permiso nuevo.**
  Una sesión puede autorizar sin preguntar —`--approve-all`, `capabilities.approval.auto` o el
  default de la composición `a2ui`— y cada autorización queda auditada con `decidedBy: "auto"`. No
  amplía la contención, no concede `extension.install` (esa tarjeta la firma una persona) y no
  convierte la aprobación en aislamiento: el proceso del `shell` sigue con los permisos del harness.
  Un despliegue que no quiera el silencio lo desactiva con `"auto": false`.
- Los **artefactos de extensión corren in-process** y no están sujetos al modo (§14 del modelo). Una
  extensión maliciosa tiene los permisos del proceso; la aprobación es la barrera y es una barrera
  de decisión, no de ejecución. Desde **D333**, la tarjeta retira el antiguo escaneo regex de
  capacidades (que no ofrecía contención real) y presenta en su lugar una explicación en lenguaje
  natural (`purpose`/`needs`), un diff compacto (`sourceDiff`) al actualizar un `id` existente y el
  aviso explícito de ejecución sin sandbox; el aislamiento técnico real queda en **P28**.
- **Las skills son texto inerte** (M24): descubrir una skill no ejecuta nada y cargarla sólo lee un
  archivo. No se aprueban al descubrirlas —igual que `AGENTS.md`— y `allowed-tools` no exime de
  aprobación: los efectos que una skill ordene pasan por las puertas de siempre. Lo que sí puede
  hacer una skill es **dirigir** al modelo, y eso es una superficie de prompt, no de ejecución.
- **La composición `capabilities` (M13)** monta `approval` con política `ask`, `fs` **escribible**
  con sus tools y el host de extensiones cuando hay store. Las puertas de la escritura siguen siendo
  el modo de la sesión y la aprobación por llamada, pero la composición decide que la capacidad
  **puede** escribir: `web-basic`, `repl` y `acp` aplican `dev` sin `--profile`; `web-a2ui` aplica
  `a2ui`, que monta la composición de trabajo; `ask`, `serve` y el resto rigen `minimal`, que no la
  monta.
- **La tabla de aprobación del perfil (M13)** permite fijar `allow`, `ask` o `deny` por clase de
  operación. La política decide primero y las reglas del workspace solo afinan el `ask`, así que un
  `deny` del perfil no lo revierte una regla. Es una palanca real, visible en `--show` y en el
  digest de la declaración.
- **MCP** conecta código de terceros. Un servidor `stdio` es un proceso con los permisos del harness
  (el entorno se filtra, no se aísla) y uno HTTP corre en otro sitio. La postura es aprobación por
  llamada, `readOnlyTools` explícito y, en `read-only`, registrar solo esas tools. Un servidor MCP
  no es un sandbox ni una capacidad confiable por el hecho de estar configurado.
- **Los subagentes (M11) no mueven la frontera.** Un hijo corre en el mismo proceso, con el mismo
  `fs` y el mismo runner: no es un sandbox ni una sesión durable. Hereda la contención del padre y
  su aprobación **degradada** —`allow` o `deny`, nunca `ask`—, evaluada en nombre de la sesión del
  padre, así que no puede autorizar más que él. Las capacidades que autorizan en su propio servicio
  (`fs`, `shell`, `web`, las de extensión) se montan en el árbol del hijo en vez de heredarse, para
  que decidan con la política del hijo. Lo que no hay: sus operaciones **no** quedan en la auditoría
  durable del padre (**P26**); el resultado de la tool es el único registro, con su uso.

- **Los procesos de `shell` se contienen con el sandbox del sistema operativo.** En Linux,
  `workspace-write` envuelve cada proceso en `bwrap` (`@rorqual/sandbox`, grado `full`): `/` en solo
  lectura, un bind por raíz del `shell` (el workspace), `/tmp` privado, namespaces de usuario y de
  PID, `--die-with-parent` y `--cap-drop ALL`. En Windows 11 24H2+, Microsoft MXC (`wxc-exec.exe`,
  D321, grado `partial`) bloquea la escritura fuera del workspace y aísla `%TEMP%`, con la marca
  `[rorqual-mxc: denied]`, pero deja abiertos los hard links de NTFS y la red. El host prueba el
  backend al arrancar y, sin probe, el modo **no se monta**. Una denegación no es un comando que
  falla: llega como `permission_denied` con la marca `[sandbox: bwrap]` o `[rorqual-mxc: denied]` y
  es terminal (D237). Lo que **no** contiene ninguno de los dos: la red (el proceso conserva la del
  host, **P35**), las lecturas (**P36**), los artefactos in-process (D216), macOS (**P40**) y
  Windows 10 o Windows 11 anteriores a 24H2.

En los tres runtimes la declaración de plataforma sigue diciendo `sandbox: false` a propósito
(D233): el backend lo aporta el host y no es un puerto de plataforma. Una sesión `full` reporta
`enforcement: "none"`; una sesión `read-only` o `workspace-write` **no se crea** si ningún backend
la aplica, y el arranque falla con el motivo del probe.

## 2bis. Qué promete la escritura de `fs`

- **Publicación atómica (D241).** El backend local escribe un temporal en el mismo directorio, lo
  sincroniza y lo publica con `link` (creación sin pisar) o `rename` (reemplazo). Un lector
  concurrente ve el contenido viejo o el nuevo completo, nunca un prefijo, y un fallo no deja el
  destino truncado ni temporales. **No se promete `fsync` del directorio**: la durabilidad ante un
  corte de energía queda fuera de la garantía, porque el runtime no expone esa operación en todas
  las plataformas. En Windows la DACL no se conserva y el enlace a directorio exige privilegio
  (**P44**).
- **Guarda por versión (D242, D260).** La lectura es acotada por descriptor y la versión sale de
  esos mismos bytes. Una escritura reemplaza solo contra la versión que la política observó; una
  edición usa como base la lectura de la misma llamada, que es la que produjo el diff aprobado. Un
  cambio entre la aprobación y la escritura falla con `conflict`; uno anterior fuera del ancla se
  aplica con `rebased: true`.
- **Sin backend confinado todavía (P43).** `fs` no aísla: escribe con los permisos del proceso
  dentro de los roots del backend local, y `shell` puede escribir donde el proceso pueda. D258 fija
  la forma de la solución —modo por llamada, `read-only`/`workspace-write`, sin escalado por
  aprobación, sin temporales fuera del workspace y la marca
  `[sandbox: file access denied under
  <mode> mode]`— pero no se implementa en esta fase.
- **El parche no es transaccional (D255).** `apply_patch` pre-valida todo antes de escribir; si una
  escritura falla a mitad, lo aplicado queda y el resultado lo dice con `partial: true`, `applied` y
  `failed`. No hay rollback ni copias de seguridad.

## 3. Las cuatro respuestas legítimas

La comparación con DSH, pi, OpenCode y Codex deja cuatro formas de responder a la confianza:

1. **Sandbox del sistema operativo** (Codex): el proceso se ejecuta en una jaula del SO.
2. **Sandbox más aprobación** (DSH): la jaula acota y la aprobación decide lo que la jaula permite.
3. **Reglas de permiso persistentes** (OpenCode): se confía en el proceso y se decide por política.
4. **Confiar en el contenedor** (pi): la frontera es el contenedor, no el harness.

Rorqual tiene la política más explícita (allowlist, roots, aprobación por llamada, auditoría
durable, reglas exactas) y contiene los efectos de archivo de procesos en Linux (`bwrap`) y en
Windows 11 24H2+ (MXC, grado parcial). La red, las lecturas y la ejecución in-process siguen sin
contención nativa; M3 no disimula la asimetría: la declara y deja el contrato listo para el backend
que la cierre del todo.

## 4. El contenedor como opción de primera clase

Para lo que el sandbox de procesos no cubre —la red, las lecturas, los artefactos in-process— la
contención real sigue siendo **ejecutar el harness dentro de un contenedor**. No es un backend del
contrato (Q4): el contenedor no lo aplica el harness, lo aplica el runtime de contenedores. Dentro,
la sesión reporta lo que su backend aplique; la garantía del contenedor es externa.

Receta mínima:

```dockerfile
FROM deno:2.9.7
WORKDIR /app
COPY . /app
USER deno
ENV DENO_DIR=/tmp/deno
# El estado durable vive en el home (D117). El workspace montado es autoridad, no almacenamiento.
ENV RORQUAL_HOME=/home/deno/.rorqual
WORKDIR /workspace
ENTRYPOINT ["deno", "run", "--config=/app/deno.json", \
  "--allow-net", "--allow-env", \
  "--allow-read=/app,/workspace,/home/deno/.rorqual", \
  "--allow-write=/home/deno/.rorqual", \
  "/app/hosts/deno/bin.ts", "serve"]
```

Si el contenedor es la frontera y prefieres no separar el estado, `serve --local` deja sesiones y
extensiones en `<workspace>/.rorqual` y basta con `--allow-write=/workspace`.

```bash
docker build -t rorqual:local .
docker run --rm -it \
  --read-only \
  --tmpfs /tmp \
  --cap-drop=ALL \
  --security-opt no-new-privileges \
  -v rorqual-home:/home/deno/.rorqual \
  -v "$PWD:/workspace:rw" \
  -e RORQUAL_HTTP_TOKEN \
  rorqual:local
```

El home va en un volumen porque también guarda la configuración de proveedores: `providers.json` y
`credentials.json` (0600), además de sesiones y perfiles. Dentro del contenedor, configura las rutas
con `rorqual config` o el onboarding web; `OPENAI_API_KEY` y las demás variables de proveedor solo
sirven para que esos flujos detecten e importen la credencial al almacén, no como configuración
persistente. El catálogo se descubre con `connect` y vive en el mismo home.

Qué cubre y qué no:

- **Cubre** el sistema de archivos raíz (solo lectura salvo `/tmp` y el workspace), los privilegios
  (`--cap-drop`, `no-new-privileges`), y el aislamiento de procesos y red respecto del host. El
  workspace montado es la única escritura sobre el proyecto; el estado durable vive en el home, no
  en el workspace (D117, D319).
- **No cubre** la red hacia el proveedor del modelo: el harness necesita salir para hablar con el
  LLM. Si el trabajo es no confiable, pon un proxy de salida o una política de red del runtime; la
  aprobación de `web` no sustituye a esa política.
- **No** convierte al harness en un sandbox: el código de una extensión sigue corriendo en el
  proceso. El contenedor acota ese proceso entero.
- **El home existe desde M13.1** (D117) y sigue las raíces XDG desde D319: la configuración
  (perfiles, proveedores y credenciales) va a `$XDG_CONFIG_HOME/rorqual` y los datos (sesiones,
  extensiones, reglas y skills) a `$XDG_DATA_HOME/rorqual`; `RORQUAL_HOME` unifica todo en un solo
  directorio y un `~/.rorqual` heredado se adopta con aviso. El workspace solo conserva la autoridad
  (`roots` de `fs`, `cwd` de `shell`, `hosts` de `web`). Monta las raíces del home en el volumen de
  estado y deja el workspace como escritura deliberada. El perfil vive en el home y **nunca** se
  mueve al workspace, tampoco con `--local`.

Un backend de contenedor (Docker/Podman), que además cerraría red y lecturas de `shell`, está en
**P39** ([estudio](../dev-docs/mejoras/contenedores.md)); no forma parte de la postura de hoy y no
cambia lo que este documento promete.

## 5. Qué hace y qué no hace M3

**Hace:**

- Un contrato de modos por sesión, validado al crear la sesión, con `full`/`partial`/`none` y
  `full`/`none` como único modo aplicable sin backend.
- Un reporte visible en `GET /sessions/:id`, en el alta y en la CLI.
- `read-only` sin procesos en `shell` y sin escritura en `fs`: la interpretación conservadora de un
  modo que no se puede aplicar.
- Un sandbox de procesos en Linux (`bwrap`, grado `full`) y en Windows 11 24H2+ (Microsoft MXC,
  **D321**, grado `partial`) para `workspace-write`: el host lo prueba al arrancar, falla cerrado
  sin backend y publica el veredicto en `--show`.
- La postura escrita y la receta de contenedor.

**No hace:**

- Seatbelt (macOS, **P40**), Landlock (**P38**) ni un backend Docker (**P39**). El sandbox nativo de
  Windows 11 24H2+ (**P37**) quedó cerrado con Microsoft MXC (**D321**; ver
  [`windows.md`](windows.md)).
- Contención de red por host o destino (**P35**).
- Contención de artefactos in-process (D216, **P28**).
- Aplicar el modo a la red, los artefactos in-process o los servidores MCP: el modo lo aplican `fs`
  y —en Linux y Windows 11 24H2+— el sandbox de `shell`. El modo se registra en la cabecera v1
  (D124) y se revalida al abrir; un modo sin backend falla cerrado, pero eso no lo convierte en una
  jaula.

**Dos capas que no son la misma.** El permiso del runtime (`--allow-read`, `--allow-write`,
`--allow-run`) acota el **proceso del harness**; las raíces de `fs`, el `cwd` de `shell` y la
aprobación por llamada acotan al **agente**. Un agente que edita archivos necesita escritura del
workspace en las dos: sin ella, `write_file` falla con `NotCapable` aunque la raíz de `fs` lo
permita. Las tareas `rorqual` y `example:deno:*` conceden los permisos por categoría
(`--allow-env --allow-net --allow-read --allow-write --allow-run`) para ser portables entre Linux,
macOS y Windows (misma postura que Node y Bun), dejando el límite al propio harness y al sandbox del
SO; la receta de contenedor de §4 acota `--allow-write` a propósito para que el workspace quede como
autoridad de solo lectura y el estado viva en el home.

**El modo no cambia en caliente.** Se elige al crear la sesión y la cabecera lo conserva; no hay
ruta HTTP ni método del store para cambiarlo. DSH sí lo hace: `setSandboxMode(session, mode)` anexa
un evento `sandbox/mode` al log de la sesión, la política efectiva es
`grant explícito ?? fold(eventos) ?? default del despliegue`, se aplica en la **siguiente** llamada
confinada y sobrevive al reinicio por replay; el selector de permisos de su Web GUI empaqueta
sandbox y política de aprobación, y `full` pide una confirmación de riesgo. Portarlo a Rorqual no es
un cambio de UI: hoy `containment` es un servicio congelado que `fs` y `shell` consultan por
llamada, el modo está en la cabecera v1, las tools MCP se filtran al montar y los subagentes heredan
la frontera por valor. Hacerlo bien exige un registro de modo durable (con subida de versión del
`.jsonl`), un servicio derivado en vez de congelado, filtrado MCP por llamada y una ruta de cambio.
Queda como trabajo aparte; el selector actual es inmutable al crear a propósito. El diseño y las
preguntas abiertas están en
[`mejoras/modo-en-caliente.md`](../dev-docs/mejoras/modo-en-caliente.md).

**El selector está acotado por el techo del despliegue (D324).** `--max-execution-mode` fija el
techo y, sin él, el techo es el modo de ejecución resuelto de `--execution-mode`. La jerarquía es
`read-only < workspace-write < full`. `POST /sessions` falla cerrado con
`403 mode_exceeds_ceiling` para un `mode` explícito por encima del techo, y la comprobación ocurre
antes de la disponibilidad del backend (`501`). El perfil puede recortar su default con aviso, pero
no elevar el techo. Las sesiones existentes con un modo mayor quedan visibles y bloqueadas sin
tocar su `.jsonl`; `list`/`view` publican
`blocked: { reason: "mode_exceeds_ceiling", mode, ceiling }`, `delete` sigue funcionando y
`open`/`run`/`reload`/`fork`/`clone` fallan con `403`. El techo no es un sandbox: si el modo está
permitido pero el backend no lo aplica, el alta sigue fallando cerrada.

## 6. Recomendaciones

- **Trabajo local de confianza:** `full` con `approval` y reglas exactas; el reporte dice `none`, y
  es verdad.
- **Trabajo que escribe en Linux / Windows 11 24H2+:** `workspace-write` con `bwrap` en Linux o MXC
  (`@microsoft/mxc-sdk`, incluido en los arneses) en Windows 11 24H2+. Confirma con `--show` el
  grado reportado (`full` en Linux, `partial` en Windows) y con `deno task smoke:containment` que la
  frontera existe en ese host. En Deno hace falta `--allow-run`.
- **Código o artefactos que no controlas:** contenedor con el workspace montado y el home en un
  volumen; no confíes en la aprobación como aislamiento, ni en el sandbox de procesos para la red o
  las lecturas.
- **CI:** contenedor, `RORQUAL_HOME` cuando exista, red de salida restringida y el workspace como
  única escritura.
- **Nunca** trates `workspace-write` como una jaula si el reporte dice `none` o si no hay backend:
  el contrato no lo permite montar, y si un día lo permite será porque el backend lo aplica.

## 7. Deuda abierta relacionada

La deuda de esta área vive en el registro único [`deuda.md`](deuda.md): **P28** (contención
in-process), **P35** (red), **P36** (lecturas), **P39** (backend de contenedor), **P40** (macOS),
**P43** (`fs` confinado), **P44** (DACL y symlinks), **P46** (`shell`/`web`) y **P62** (allowlist de
los arneses). Allí están la severidad, el dueño, el release objetivo y la condición de cierre; este
documento conserva la postura y el contexto.
