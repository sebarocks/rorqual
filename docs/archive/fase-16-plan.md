# Plan de la Fase 16 — Contención de procesos (P9.3)

> **Histórico.** Fase cerrada: E16.1–E16.3 implementadas y verificadas, con **D233–D238**
> registradas en [`../development-log.md`](../development-log.md). El sandbox de procesos contiene
> los efectos de archivo de `shell` en Linux con `bwrap`; el estado vigente está en el log, la
> postura en [`../confianza.md`](../confianza.md), el uso en [`../guia-uso.md`](../guia-uso.md) y la
> deuda en [`../mejoras-pendientes.md`](../mejoras-pendientes.md). La deuda que abre la fase es
> **P35–P40**.

> **Nota de cierre.** E16.4 se entregó como **código básico sin verificar**: `seatbelt.ts` existe
> con el contrato, el perfil y el probe, pero no se probó en un Mac real y ningún host lo monta. El
> probe de macOS devuelve el veredicto cerrado y `workspace-write` sigue fallando cerrado; la
> verificación, el ajuste del perfil, el wire en los hosts y el smoke manual pasan a **P40**. La
> aceptación de E16.4 no se cumple y este documento se conserva tal como se aprobó. El backend de
> contenedor quedó fuera de la fase como **P39**, con su estudio en
> [`../mejoras/contenedores.md`](../mejoras/contenedores.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Deuda **P9.3** de la Fase 6 («sandbox de procesos y red»), la comparación con DSH, Kilo, Codex y Autolith (`research/`), y la directriz [`plugin-first.md`](../plugin-first.md). La tabla de [`mejoras-pendientes.md`](../mejoras-pendientes.md#L93) marca el sandbox de SO como ⚠️ P9.3. |
| Estado       | **Histórico: implementada (E16.1–E16.5).** El plan se aprobó sin código; al cerrar, E16.1–E16.3 están verificadas y E16.4 quedó como código básico sin verificar (**P40**). Decisiones **D233–D238** aplicadas; deuda **P35–P40**.                                                        |
| Decisión     | El sandbox es un **backend plugin** detrás de `containment.confine`; **bwrap** en Linux y **sandbox-exec** en macOS; binarios del sistema, sin instalación ni bundle; la red y las lecturas quedan fuera de la v1.                                                                        |
| Alcance      | Contención de **efectos de archivo** de los procesos que lanza `shell`, con reporte honesto y fallo cerrado.                                                                                                                                                                              |
| Verificación | `deno task verify` verde, tests del contrato con backend falso, `smoke:containment` real en Linux (se omite sin `bwrap`) y smoke manual en macOS.                                                                                                                                         |
| Deuda        | **P35** contención de red; **P36** contención de lecturas; **P37** backend de Windows; **P38** empaquetado de binarios y fallback Landlock; **P39** backend de contenedor; **P40** Seatbelt funcional en macOS.                                                                           |

## 1. Punto de partida

**Qué pide P9.3.** Aislamiento real de componentes no confiables. Hoy todo corre in-process con los
permisos del proceso y la única contención real es el contenedor
([`confianza.md`](../confianza.md#L62-L64)). La deuda se abrió en la Fase 6 y sigue viva: no hay
backend de sistema operativo en ningún runtime.

**Qué existe y se reutiliza.**

| Pieza                       | Dónde                                                                                                                                 | Qué aporta                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Contrato de modos y reporte | [`contracts.ts#L2780`](../../rorqual/src/contracts.ts#L2780-L2822), [`containment.ts`](../../rorqual/src/capabilities/containment.ts) | `ExecutionMode`, `ContainmentEnforcement`, `SandboxBackend`, `ContainmentService`; `resolveContainment` |
| Fallo cerrado en el alta    | [`sessions.ts#L413`](../../rorqual/src/sessions.ts#L413-L425), [`#L671`](../../rorqual/src/sessions.ts#L671-L680)                     | Sin backend, `read-only`/`workspace-write` no se montan (`not_implemented`)                             |
| Reporte visible             | `SessionView.containment`, `POST /sessions`, `GET /sessions/:id`, `/containment`                                                      | El grado y el backend ya se publican                                                                    |
| Costura del lanzador        | [`compose.ts#L437`](../../launcher/src/compose.ts#L437-L438), [`contracts.ts#L347`](../../launcher/src/contracts.ts#L347)             | `mode` y `RootOptions.containment` llegan al store, pero ningún host aporta backend                     |
| Puertos de proceso          | [`shell.ts#L95`](../../rorqual/src/capabilities/shell.ts#L95-L125), [`platform.ts#L119`](../../platforms/deno/src/platform.ts#L119)   | `CommandRunSpec`/`CommandRunner`; el sandbox envuelve el spec, no el puerto                             |
| Declaración de plataforma   | [`capabilities.ts#L24`](../../platforms/deno/src/capabilities.ts#L24)                                                                 | `sandbox: false` honesto en los tres runtimes                                                           |

**Lo que falta.** No hay backend, no hay `probe`, no hay `confine`, no hay selección por SO y no hay
prueba de denegación. `--execution-mode read-only` pasa el parser y revienta el alta con
`not_implemented`.

**Por qué este corte y no otro.** Los cuatro harnesses con sandbox coinciden en el esqueleto
(contrato, backend por SO, wrap del argv, fallo cerrado) y difieren en tres ejes: lecturas, red y
escalado. La comparación deja tres datos que fijan el alcance:

- **DSH**, el pariente más cercano, limita el sandbox a efectos de archivo y no contiene la red
  ([`sandbox/README.md`](../../research/deepseek-harness/packages/sandbox/sandbox/README.md),
  [`profiles.ts#L17`](../../research/deepseek-harness/packages/sandbox/sandbox-local/src/profiles.ts#L17)).
- **Kilo y Codex** contienen la red, pero a un coste de producto: proxy autenticado con SNI y DNS
  del lado confiable, o MITM con CA y SOCKS5 (~27 k líneas solo el proxy de Codex).
- **DSH y Kilo** dejan la lectura del host abierta; **Autolith** solo la acota en Windows, y
  **Codex** es el único con reglas de `deny-read`. Un sandbox de procesos típico contiene escritura,
  no lectura.

Por eso este plan cierra **escritura de procesos** y deja red y lecturas como deuda con decisión
propia (**P35**, **P36**). Windows exige un helper nativo y queda en **P37**.

## 2. Objetivo y límites

**Objetivo.** Que una sesión `workspace-write` se monte en Linux y macOS con una frontera real del
sistema operativo alrededor de los procesos que lanza `shell`; que un host sin backend lo declare y
falle cerrado; y que el reporte diga exactamente qué se aplica.

**Dentro.**

- Backend `bwrap` en Linux y `sandbox-exec` en macOS, como plugin detrás de un único punto de
  enforcement.
- Probe de disponibilidad al arrancar; sin backend, solo `full` (comportamiento de hoy).
- Política por sesión (modo + raíces escribibles) aplicada en la llamada a `confine`.
- Clasificación de la denegación del sandbox como `permission_denied` con marca propia.
- Reporte en la vista, HTTP, CLI y `--show`; matriz de grados documentada.
- Pruebas del contrato con backend falso y `smoke:containment` real.

**Fuera.**

- **Red** (**P35**): ni `deny` ni allowlist ni proxy. La v1 deja la red como está.
- **Lecturas** (**P36**): el sandbox monta `/` en solo lectura; `shell` sigue sin acotar argumentos.
  No se promete lo contrario.
- **Windows** (**P37**): sin helper nativo no hay backend; se declara no disponible.
- **In-process**: artefactos, modos y servidores MCP siguen con el privilegio del proceso (D216).
- **Escalado por aprobación**: una denegación es terminal (D237).
- **Landlock y helpers nativos** (**P38**): la distribución sigue siendo TypeScript en JSR y npm.
- **Contenedor como backend por comando** (Q4 de la Fase 6): la v1 sigue con la postura externa; el
  backend de contenedor queda como **P39**, con spike medido y ficha en el backlog.

## 3. Decisiones propuestas

**D233 · El sandbox es un backend plugin detrás de `containment.confine`, no un puerto de host.** El
núcleo conserva el contrato, el punto de enforcement y el fallo cerrado; el backend vive en un
paquete propio (`@rorqual/sandbox`), sin APIs de host, y el host lo monta. El `CommandRunner` sigue
siendo el puerto de ejecución: el backend transforma el spec, no lo ejecuta. Un `SandboxBackend` que
no pueda envolver no cuenta como backend.

**D234 · bwrap en Linux y sandbox-exec en macOS; binarios del sistema, sin instalación ni bundle.**
El probe es funcional y asíncrono, corre una vez al arrancar y cachea el veredicto; si falta el
binario o el host no permite _user namespaces_, los modos que lo necesitan fallan cerrado con un
mensaje accionable. `RORQUAL_BWRAP` permite apuntar a un binario fuera del `PATH`. No hay
auto-instalación; empaquetar el binario queda en **P38**.

**D235 · La red queda fuera de P9.3.** El sandbox no bloquea ni permite por host; la v1 no toca la
red. Se documenta en [`confianza.md`](../confianza.md) y se abre **P35** con las tres opciones
(deny, allowlist por proxy, contenedor) y sus costes. La allowlist de `web` sigue siendo el canal
allowlisted del modelo, no una contención de procesos.

**D236 · El reporte `full|partial|none` cubre efectos de archivo del harness y de los procesos
hijos; no promete in-process ni red.** `full` significa «lo que el modo promete sobre archivos se
aplica a las operaciones de `fs` y a cada proceso lanzado»; `partial` queda para un backend que no
cubra parte de esa promesa; `none` sigue siendo el único grado de `full`, haya backend o no. La
documentación dice explícitamente que artefactos in-process y red quedan fuera (D216, **P35**).

**D237 · Sin escalado por aprobación en la v1.** Una denegación del sandbox es terminal: no hay
reintento más ancho autorizado por `approval`. Cambiar de modo exige una sesión nueva o el modo por
defecto del store. La razón es D123 (el modo es de la sesión y falla cerrado) y la lección de Codex:
su escalado retira el sandbox entero. El riesgo —que el usuario pase a `full` por comodidad— se
mitiga con el mensaje de denegación y con la documentación.

**D238 · Sin helpers nativos en la v1.** No hay launcher Landlock ni ACL de Windows: ambos exigen un
binario por plataforma y un release que JSR no publica. La puerta queda abierta en **P37**/**P38**;
el contrato no cambia si llegan.

## 4. Arquitectura

```text
host (deno | node | bun)
  ├─ puertos: CommandRunner, PathPort, SessionFileSystem…
  ├─ backend (plugin): bwrap | seatbelt   ← selecciona por SO y prueba
  └─ RootOptions.containment = backend
        │
        ▼
launcher: sessionStoreComponent({ mode, containment })
        │
        ▼
store (por sesión): containment { mode, enforcement, backend, confine }
        │
        ▼
shell.run → containment.confine(spec, roots) → runner.run(confined) → SO
```

**Contrato (núcleo).** El backend no ejecuta ni autoriza; envuelve. La autorización sigue siendo de
`approval` y la allowlist se comprueba **antes** de envolver, sobre el comando original.

```ts
// contracts.ts — tipos nuevos, sin nombrar host ni plataforma
interface SandboxPolicy {
  readonly mode: ExecutionMode
  readonly writableRoots: readonly string[]
}

interface SandboxCommand {
  readonly command: string
  readonly args: readonly string[]
}

interface SandboxRequest extends SandboxCommand {
  readonly cwd: string
}

type ConfinedCommand = SandboxCommand

interface SandboxVerdict {
  readonly available: boolean
  readonly backend: string
  /** Grados por modo; `full` siempre `none`. */
  readonly enforcement: Readonly<Record<ExecutionMode, ContainmentEnforcement>>
  readonly reason?: string
}

interface SandboxBackend {
  readonly name: string
  /** Comando de prueba, puro; lo ejecuta el host. */
  probeCommand(): SandboxCommand
  /** Grados declarados; `undefined` si el modo no está disponible. */
  enforcement(mode: ExecutionMode): ContainmentEnforcement | undefined
  confine(spec: SandboxRequest, policy: SandboxPolicy): ConfinedCommand
  /** Firmas de `stderr` que delatan una denegación del sandbox. */
  readonly denialSignatures: readonly string[]
}

interface ContainmentService {
  readonly mode: ExecutionMode
  readonly enforcement: ContainmentEnforcement
  readonly backend: string
  /** Identidad si no hay contención; envuelto si la hay. */
  confine(spec: SandboxRequest, writableRoots: readonly string[]): ConfinedCommand
}
```

El backend se construye con el `SandboxVerdict` que resuelve el host, y `enforcement` lo refleja.

**Reparto.**

| Pieza                                          | Núcleo | Plugin (`@rorqual/sandbox`) | Host |         Store         |
| ---------------------------------------------- | :----: | :-------------------------: | :--: | :-------------------: |
| Contrato y tipos                               |   ✅   |                             |      |                       |
| Punto de enforcement (`shell` llama `confine`) |   ✅   |                             |      |                       |
| Fallo cerrado y reporte                        |   ✅   |                             |      |          ✅           |
| argv, probe, firmas de denegación              |        |             ✅              |      |                       |
| Selección por SO y ejecución del probe         |        |                             |  ✅  |                       |
| Política de la sesión (modo)                   |        |                             |      |          ✅           |
| Raíces escribibles                             |        |                             |      | ✅ (las pasa `shell`) |

**Flujo de una llamada.** `run_command` → allowlist y `cwd` → `approval` → `containment.confine` →
`runner.run` → si `stderr` coincide con una firma de denegación, `HarnessError` con código
`permission_denied` y una marca `[sandbox: …]`; si el proceso de envoltura falla, el error es del
sandbox, no una denegación. El orden importa: no se pide autorización para un comando que la
allowlist ya rechaza, y no se envuelve lo que no se autorizó.

**Qué no se toca.** El formato de sesión (v6), el contrato de plataforma, Stroma, el modo por
defecto y las ramas `containment.mode === "read-only"` de `fs`/`shell` (P14 las moverá). Un
`SandboxBackend` debe responder `none` para `full`; el contrato lo prueba para que un backend no
rompa el modo histórico.

## 5. Entregas

### E16.1 · Contrato y costura (núcleo, sin plataforma)

- Añadir `SandboxPolicy`, `SandboxRequest`, `ConfinedCommand`, `SandboxVerdict` y el `confine` de
  `ContainmentService`; ampliar `SandboxBackend` con `probeCommand`, `confine` y `denialSignatures`.
- `resolveContainment` sigue leyendo `enforcement`; el backend construido con el veredicto del probe
  decide qué devuelve, y el fallo cerrado se mantiene: `read-only` y `workspace-write` sin backend
  siguen sin montarse.
- `shell` llama `confine` antes del runner, solo cuando la sesión tiene contención; clasifica la
  denegación y conserva la allowlist, el `cwd`, el plazo y el tope.
- Backend falso en tests: envuelve, deniega, falla cerrado, no se llama en `read-only`, y el
  subagente hereda el `containment` del padre.
- `deno task verify` verde; sin cambios de comportamiento para `full` ni para `read-only` sin
  backend.

**Aceptación.** El árbol de una sesión `workspace-write` con backend falso reporta
`{ mode, enforcement, backend }`; `shell` lanza el comando envuelto; una firma de denegación
devuelve `permission_denied`; sin backend, el alta falla con el mismo `not_implemented`.

### E16.2 · Backend bwrap (`@rorqual/sandbox`)

- Paquete nuevo, TypeScript puro, dependencia solo de tipos del harness; se suma a
  [`distribucion.md`](../distribucion.md).
- `bwrapBackend`: argv por modo, probe funcional y firmas de denegación. Perfil `workspace-write`:
  `--unshare-user`, `--unshare-pid`, `--die-with-parent`, `--new-session`, `--ro-bind / /`,
  `--dev /dev`, `--proc /proc`, `--bind <raíz> <raíz>` por raíz escribible, `--chdir <cwd>`,
  `--cap-drop ALL`; endurecimiento opcional (`--disable-userns`) detectado en el probe. `read-only`
  no llega a lanzar; `full` no envuelve.
- Sin `--unshare-net` (red fuera de alcance, D235).
- Tests de argv con runner falso (forma por modo, una raíz y varias, `cwd` con espacios); probe
  fallido; firma de denegación.
- `smoke:containment`: escritura dentro del workspace permitida, fuera denegada, `read-only` sin
  procesos, timeout que mata el árbol; se omite con un aviso claro si no hay `bwrap`.

**Aceptación.** En un host Linux con `bwrap`, una sesión `workspace-write` escribe en el workspace y
no fuera; el smoke pasa y el reporte dice `full`.

### E16.3 · Integración en hosts y superficie

- Los tres hosts seleccionan el backend por SO (`deno`, `node`, `bun`), ejecutan el probe con su
  runner y pasan `RootOptions.containment`.
- `RootOptionsSource` admite una promesa y `resolveRoot` la espera: el probe es asíncrono y no
  bloquea el bucle; `--show` y el arranque consumen el mismo veredicto.
- Si el modo pedido no está disponible, el alta falla con un mensaje accionable (paquete a instalar,
  `RORQUAL_BWRAP`, o `--execution-mode full`); `--show` y el arranque informan el veredicto del
  probe.
- `PlatformCapabilities.sandbox` no cambia: el backend no es un puerto de plataforma (D233). La
  disponibilidad la publica el probe del host y `--show` la muestra con el motivo. Si algún día el
  backend se promueve a puerto, la declaración cambia con él.
- Documentación: [`confianza.md`](../confianza.md) (qué contiene y qué no, requisitos por SO),
  [`guia-uso.md`](../guia-uso.md) (modos, instalación de `bwrap`, mensajes),
  [`lanzador.md`](../lanzador.md) (`--execution-mode` y `--show`),
  [`mejoras-pendientes.md`](../mejoras-pendientes.md) (P9.3 y P35–P39),
  [`nivel-3.md`](../nivel-3.md#L543) (fila de contención) y el README.

**Aceptación.** `--show` distingue backend disponible, ausente y motivo; un host sin `bwrap` monta
`full` y falla cerrado en `workspace-write`; la guía permite instalar y verificar sin leer código.

### E16.4 · Backend Seatbelt (macOS)

- `seatbeltBackend`: perfil `(version 1)(deny default)` con lectura del host, escritura en el
  workspace y temporales, `process-exec`/`process-fork`, y el mínimo de `sysctl`/`mach-lookup` que
  necesitan los comandos; sin reglas de red (D235).
- Probe funcional con `sandbox-exec -p` y un comando inocuo; mismo contrato y mismas firmas.
- `smoke:containment` en macOS (omitido fuera de darwin); sin CI, se documenta como verificación
  manual.
- Windows: `sandbox: false` y mensaje que remite a **P37**.

**Aceptación.** En macOS, `workspace-write` escribe dentro y no fuera; el reporte dice `full`; el
mismo contrato y los mismos tests de contrato que bwrap.

### E16.5 · Cierre

- `development-log.md`: D233–D238 y el cierre de P9.3; `mejoras-pendientes.md`: P9.3 cerrada y
  P35–P39 abiertas.
- Mover este plan a `archive/` con banner de fase cerrada y actualizar el índice de
  [`docs/README.md`](../README.md).
- Repaso de [`tesis-stroma-rorqual.md`](../tesis-stroma-rorqual.md) y [`nivel-3.md`](../nivel-3.md)
  donde P9.3 aparezca como deuda.

## 6. Matriz de grados

| Backend        | `read-only`           | `workspace-write` | `full` |
| -------------- | --------------------- | ----------------- | ------ |
| `bwrap`        | `full` (sin procesos) | `full`            | `none` |
| `sandbox-exec` | `full` (sin procesos) | `full`            | `none` |
| sin backend    | no se monta           | no se monta       | `none` |

`read-only` no necesita el sandbox para su política actual —no lanza procesos y `fs` deniega la
escritura—, pero el contrato exige un backend para montarlo (Q1). `full` sobre archivos significa:
`fs` solo escribe bajo sus raíces y `shell` solo dentro del workspace y temporales. No incluye
artefactos in-process (D216), red (**P35**) ni lecturas (**P36**). Si un backend no cubre el árbol
de descendientes, el grado baja a `partial` y se documenta el motivo.

## 7. Pruebas y verificación

| Nivel          | Qué prueba                                                                       | Dónde                               |
| -------------- | -------------------------------------------------------------------------------- | ----------------------------------- |
| Contrato       | Probe, fallo cerrado, `confine`, firmas, subagentes, reporte, `full` con backend | `rorqual/tests/containment.test.ts` |
| Backend (unit) | argv por modo, raíces, `cwd`, probe fallido, denegación                          | `sandbox/tests/*` con runner falso  |
| Backend (e2e)  | Escritura dentro/fuera, `read-only` sin procesos, timeout y árbol                | `smoke:containment`                 |
| Host           | Selección por SO, veredicto, mensaje accionable, `--show`                        | `hosts/*/tests`, `launcher/tests`   |
| Documentación  | Que la guía y `confianza.md` digan lo mismo que la matriz                        | revisión                            |

`deno task verify` completo (Deno y Node, contratos y modos) más el smoke nuevo. El repositorio no
tiene CI: el e2e de Linux se corre en local y el de macOS se documenta como manual. El smoke no
puede fingir: si `bwrap` falta, lo dice y se omite; no hay backend falso en el e2e.

## 8. Riesgos

| Riesgo                                              | Mitigación                                                                                    |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `bwrap` ausente o _user namespaces_ deshabilitados  | Probe al arrancar, mensaje accionable, fallo cerrado; `RORQUAL_BWRAP`; **P38** como salida    |
| El perfil rompe herramientas que escriben en `/tmp` | Decidir **Q3** antes de E16.2; temporales explícitos y probados                               |
| `.git` escribible                                   | **Q2**: carveout de solo lectura como Codex/Autolith, o documentarlo                          |
| Denegación confundida con fallo del comando         | Firmas por backend, marca propia y tests de clasificación                                     |
| Falsa sensación de jaula                            | D236 en el contrato y en `confianza.md`; D216 y **P35**/**P36** visibles en la guía           |
| El usuario pasa a `full` por comodidad              | Mensaje de denegación claro y `--show` con el motivo; escalado en una fase posterior (**Q6**) |
| Seatbelt es más difícil de acotar que bwrap         | Empezar por bwrap (E16.2), Seatbelt después (E16.4), con el mismo contrato                    |
| Coste de un proceso extra por comando               | Aceptable; se mide en el smoke y se documenta                                                 |

## 9. Deuda que abre

- **P35 · Contención de red.** Deny, allowlist por proxy o contenedor; costes y agujeros de Kilo y
  Codex. Sin decisión hasta que haya un caso de uso.
- **P36 · Contención de lecturas.** `shell` no acota argumentos; `fs` sí. Perfil de _mounts_
  restringido o reglas de `deny-read`; es el eje que hace falta si el objetivo es exfiltración.
- **P37 · Backend de Windows.** AppContainer/token restringido/Job Object con helper nativo.
- **P38 · Empaquetado de binarios y fallback Landlock.** Bundle con hash por plataforma, o launcher
  Landlock para hosts sin _user namespaces_.
- **P39 · Backend de contenedor.** Docker/Podman (y `nerdctl` si aparece consumidor) como backend
  opt-in: cierra red y lecturas para `shell` de paso, a cambio de imagen, latencia y limpieza del
  contenedor. Spike medido; la ficha está en [`mejoras-pendientes.md`](../mejoras-pendientes.md) y
  el estudio —granularidad, números y experimentos pendientes— en
  [`mejoras/contenedores.md`](../mejoras/contenedores.md). Queda **fuera** de esta fase.

## 10. Preguntas abiertas

1. **¿`read-only` necesita backend?** **Respondida (E16.1): se mantiene el fallo cerrado.** El modo
   se monta con el mismo backend y no lanza procesos, tal como fija la matriz de §6; montarlo sin
   sandbox sería una excepción al contrato que la v1 no necesita.
2. **¿`.git` escribible en `workspace-write`?** **Respondida (E16.2): queda escribible y se
   documenta.** El backend es puro y no puede saber si `<raíz>/.git` existe; un `--ro-bind` a una
   ruta ausente rompería el perfil. El carveout queda como decisión posterior si aparece el caso de
   uso.
3. **¿`/tmp` compartido, `TMPDIR` privado o nada?** **Respondida (E16.2): `tmpfs` privado por
   proceso.** Las herramientas que escriben temporales funcionan y lo que dejan no se ve en el host;
   un socket del host en `/tmp` no es alcanzable desde la sesión, y eso se documenta.
4. **¿`partial` cuando no hay contención de descendientes?** macOS no tiene Job Object; el perfil se
   hereda, pero el reaping es más débil. Decide E16.4.
5. **¿Hace falta un campo `scope` en el reporte?** La v1 lo resuelve con documentación (D236); un
   campo `process`/`host` sería más explícito y más caro.
6. **¿Escalado por aprobación?** Fuera de la v1 (D237). Si vuelve, es una decisión propia y no una
   rama de `shell`.

## 11. Orden de commits

1. `Fase 16. Plan` — este documento y la entrada del índice, sin código.
2. `P9.3. Contrato y costura` — E16.1, con D233/D236/D237 y tests.
3. `P9.3. Backend bwrap` — E16.2, con D234 y el smoke.
4. `P9.3. Integración y superficie` — E16.3 y la documentación de uso.
5. `P9.3. Backend Seatbelt` — E16.4, con D238 y la nota de Windows.
6. `Fase 16. Implementada` — E16.5, cierre en el log, P9.3 cerrada y P35–P39 abiertas.

## 12. Referencias

- [`archive/fase-6-plan.md`](fase-6-plan.md#L592-L640) — definición de P9.3 y deuda P9.
- [`confianza.md`](../confianza.md) — postura vigente y receta de contenedor.
- [`plugin-first.md`](../plugin-first.md#L37-L58) — qué es núcleo y qué es plugin.
- [`modelo-extensiones.md`](../modelo-extensiones.md#L502-L507) — backends como composición o
  puertos.
- `research/deepseek-harness/packages/sandbox/` — `confine(argv, policy)`, probe, reporte
  `full|partial`.
- `research/kilocode/packages/kilo-sandbox/` — bwrap/Seatbelt, red `deny|proxy` (para **P35**).
- `research/codex/codex-rs/sandboxing/` — Seatbelt/bwrap+seccomp y política como dato.
- `research/autolith/docs/architecture.org#L389-L401` — perfil por defecto y política binaria de
  red.
