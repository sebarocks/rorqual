# Revisión de la Fase 6.3 — `shell`

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión de la entrega 6.3 tal como quedó en `965cef0` (implementación `ee89468` + corrección
`A1`–`A4`), **cerrada**: cuatro hallazgos, ninguno un escape de la garantía de cierre —ningún
subprocess se lanza sin allowlist **y** una decisión `allowed`, y las vías que podrían abrirla
fallan cerradas—. F1–F4 se corrigieron en `e7d8e0c`, con su prueba y su documentación. Lo que
fallaba estaba en los **bordes de lo que se publica y de lo que se declara**: la salida del seam no
estaba dicha ni probada (F1), la extracción de la política de rutas dejaba una superficie más ancha
que su uso (F2), tres límites operativos no estaban documentados (F3) y el README no decía cómo se
compone la capacidad ni qué permisos pide (F4).

La revisión tuvo dos pasadas. La primera, una **auditoría adversarial** con catorce sondas contra el
harness y el transporte reales —no contra el puerto en memoria—, que encontró y corrigió `A1`–`A4`
(registradas en `dev-docs/development-log.md`): de ahí sale el defecto más serio de la entrega, un
`argv` gigante que tumbaba el stream de la sesión antes de que nadie pudiera aprobar. La segunda, la
revisión de la entrega contra el plan y los contratos, de la que salen F1–F4. La verificación de las
garantías positivas —autorización antes de arrancar, `cwd` canónico, límites acortables y no
ampliables, cancelación que mata— es de la primera pasada y está en “Verificación reproducible”.

## Metadatos

| Campo                    | Valor                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------- |
| Commits revisados        | `ee89468` — “Fase 6.3. Implementada” y `965cef0` — “Fase 6.3. Corrección: A1–A4”       |
| Rango                    | `3a06880..965cef0` (cierre de la 6.2 → entrega revisada)                               |
| Revisión                 | 2026-10-16 (implementación + auditoría adversarial + revisión)                         |
| Estado                   | **Cerrada.** A1–A4 y F1–F4 aplicados (R1–R5); ninguno pendiente                        |
| Decisiones               | D93 confirmada con cuatro precisiones; D90/D91 precisadas con `approval.authorize`     |
| Validación de la entrega | `deno test` 301/301 en `965cef0` · `smoke:shell` 17 · `smoke:http` 17 · `smoke:web` 31 |
| Validación posterior     | `deno test` 302/302 · `lint` 86 · `check` · `fmt --check` 99 · `smoke:shell` 17        |
| Sondas                   | `.scratch/probe*.ts` (temporales, eliminadas al cerrar la revisión)                    |

## Veredicto

El núcleo de la entrega es sólido. La allowlist se comprueba **antes** de pedir autorización y por
comparación exacta; el `cwd` se resuelve con la misma política canónica que `fs` —la que ya pasó su
revisión en la 6.1— y sin `cwd` ningún proceso hereda el directorio del harness; la autorización
vive en el servicio, así que cubre también al llamador directo, y falla cerrado en los cuatro bordes
(sin `approval`, sin sesión, con `deny` y con `cancel`); el plazo y el tope de salida se acortan
pero no se amplían desde la llamada; y el proceso recibe un `env` completo y filtrado, con
`clearEnv`, `stdin` nulo y la señal que lo mata. Las 33 pruebas de `shell.test.ts` cubren lo que el
plan enumeraba —allowlist, denegación, plazo, truncado, cancelación, `cwd` fuera de roots— y las
tres garantías que más fácil se rompen: que no se arranca sin decisión (probada con un runner que
cuenta y con la señal abortada), que el `cwd` no escapa por symlink y que la política de la sesión
decide de verdad (una política `deny` no consulta y no lanza).

El defecto más serio estaba en el **borde del dato que se publica**:

- un `argv` de megabytes —el modelo puede pedirlo, y la capacidad no lo acota— hacía que el frame
  del mensaje del asistente no cupiera en el presupuesto del stream y lo cerrara:
  `approval.requested` no llegaba, el cliente no podía aprobar y la solicitud solo se cerraba por
  plazo, mientras el detalle de la sesión engordaba hasta el tamaño del argumento (A1, corregido
  antes de esta revisión);
- la copia del entorno leía la cadena de prototipos del origen y no exigía propiedad propia (A2);
- las listas de configuración aceptaban NUL, una entrada que nunca podría usarse (A3);
- el resumen podía partir un par suplente (A4).

Y lo que faltaba era **declaración**: que la llamada no pasa por el seam de tools —con la
consecuencia que la revisión de la 6.2 pidió repetir— (F1), la superficie de la política de rutas
compartida (F2), los límites operativos de la allowlist y del tope de salida (F3) y cómo se compone
la capacidad con sus permisos (F4).

## Hallazgos y resolución

| #  | Hallazgo                                                                               | Estado   | Dónde quedó                                        |
| -- | -------------------------------------------------------------------------------------- | -------- | -------------------------------------------------- |
| F1 | La salida del `shell` respecto al seam de tools no está dicha ni probada               | Aplicado | `shell.ts` / `contracts.ts` / `README.md` + prueba |
| F2 | `paths.ts` exporta ayudantes internos que nadie fuera usa                              | Aplicado | `paths.ts`                                         |
| F3 | Tres límites operativos sin documentar: intérpretes, tope de salida y root por defecto | Aplicado | `shell.ts` / `examples/shell-smoke.ts`             |
| F4 | El README no explica cómo se compone `shell` ni qué permisos pide                      | Aplicado | `examples/README.md`                               |

### F1 · La salida del `shell` respecto al seam de tools no está dicha ni probada

`run_command` no declara `approval` y la autorización la pide `ShellService.run` con
`approval.authorize(...)` (`shell.ts:382-421`), así que la llamada **no** viaja por el waterfall
`tools.pre_execute`. Es la decisión correcta —es lo que cubre al llamador directo del servicio—,
pero tiene una consecuencia que quien monte la capacidad puede no esperar: un observador del seam no
ve `run_command` ni puede vetarlo, y la única autoridad es la política de `approvalComponent`. La
revisión de la 6.2 lo dejó pedido con estas palabras: “el registro de hooks del árbol raíz está
aislado a propósito […] conviene que la 6.3 lo repita, porque es el error natural de quien monte
`shell`”. No estaba repetido en el registro de la fase ni en el README, y ninguna prueba fijaba el
comportamiento (una prueba que no existe es una decisión que se puede revertir sin que nadie lo
note).

**Decisión (R5) · Aplicada.** Documentarlo donde se lee —el encabezado de `shell.ts`, el contrato de
`ShellService` y la nota de approval del README— y fijarlo con la prueba “la autorización del shell
no pasa por el seam de tools”, que monta un observador del hook que veta **todo** y comprueba que el
proceso se lanza igual: la autoridad es la política, no el hook.

### F2 · `paths.ts` exporta ayudantes internos que nadie fuera usa

La extracción que la 6.3 hizo para compartir la política de rutas con `fs` exportó el módulo entero:
`IS_WINDOWS`, `SEGMENT_SEPARATORS`, `isAbsolutePath`, `isInside`, `normalizeRelative` y `errorName`.
Ninguno se usa fuera de `paths.ts` (la comprobación es un `grep`), y todos son detalle de la
política: dejarlos públicos invita a que una capacidad futura importe `isInside` y escriba su propia
variante de la frontera, que es exactamente lo que la extracción quería evitar. La revisión de la
6.1 ya había fijado el criterio contrario en `fs`: “lista blanca cerrada y decidida”.

**Decisión (R5) · Aplicada.** La superficie del módulo queda en lo que las capacidades consumen:
`PathPort`, `RootResolution`, `createRootResolver`, `childPath` y `mapPortError`. `fs` y `shell`
siguen verdes sin tocar una línea de su comportamiento (18 + 33 pruebas).

### F3 · Tres límites operativos sin documentar

- **Un intérprete en la allowlist equivale a permitirlo todo.** La lista acota el binario, no lo que
  el binario sabe ejecutar, y el proceso corre con los permisos del harness. Es una propiedad
  inherente al diseño —y correcta—, pero el propio `smoke:shell` permite `Deno.execPath()` y se
  presentaba como el ejemplo a copiar, sin la advertencia.
- **El tope de salida y el presupuesto del stream tienen que ir juntos.** Con `maxOutputBytes` por
  encima de `maxBufferedBytes` (1 MiB por defecto), el frame del resultado no cabe: tras A1 el
  transporte lo descarta en vez de cerrar el stream, pero el cliente pierde ese mensaje en vivo y
  solo lo recupera releyendo `GET /sessions/:id`.
- **El root por defecto del `cwd` es el directorio real del proceso.** Con un `fileSystem` inyectado
  —pruebas y capacidades embebidas— ese directorio puede no existir en el puerto, así que el root
  por defecto falla con un `not_found` que no explica la configuración.

**Decisión (R5) · Aplicada.** Los tres quedan documentados en las opciones de `ShellProviderOptions`
(`commands`, `maxOutputBytes`, `cwdRoots`), en el encabezado del módulo y en el del smoke.

### F4 · El README no explica cómo se compone `shell` ni qué permisos pide

La nota de approval del README mencionaba `shellProvider` de pasada, pero no decía cómo se compone
por sesión ni qué permisos de Deno necesita un proceso real. Un lector que quisiera usar la
capacidad no podía deducir `--allow-run`, `--allow-read` para los roots del `cwd`, ni que
`--allow-env` solo hace falta si `envAllowlist` copia variables. El índice de ejemplos es la
documentación de la superficie para quien la usa, así que el hueco es del mismo tipo que el que la
6.2 corrigió con `/approve`.

**Decisión (R5) · Aplicada.** El párrafo incluye la composición de sesión (`approvalComponent` +
`shellProvider` + `shellTools` + `agentComponent`), los permisos y la advertencia del intérprete,
enlazada con la sección del smoke.

## Decisiones (R1–R5)

| #  | Decisión                                                                                                 | Estado   | Dónde quedó                                                     |
| -- | -------------------------------------------------------------------------------------------------------- | -------- | --------------------------------------------------------------- |
| R1 | El `details` de la solicitud acota el `argv` en el origen; el transporte descarta un frame sobresaliente | Aplicada | `shell.ts` / `sse.ts` + 5 pruebas (A1)                          |
| R2 | La copia del entorno exige propiedad propia y se construye con `Object.fromEntries`                      | Aplicada | `shell.ts` + prueba (A2)                                        |
| R3 | Las listas de configuración rechazan NUL al construir, como la entrada de una llamada                    | Aplicada | `shell.ts` + prueba (A3)                                        |
| R4 | El resumen corta por puntos de código, no por unidades UTF-16                                            | Aplicada | `shell.ts` + prueba (A4)                                        |
| R5 | Salida del seam documentada y probada, superficie mínima de `paths.ts` y límites operativos escritos     | Aplicada | `paths.ts` / `shell.ts` / `contracts.ts` / `README.md` + prueba |

## Verificación reproducible

**Sondas (temporales, eliminadas al cerrar la revisión).** Catorce sobre `shell` con puertos falsos
y una sobre el transporte real, con `deno run` directamente y sin permisos de Deno:

| #   | Sonda                                                     | Resultado                                                                    |
| --- | --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| P1  | Abortar durante la solicitud de autorización              | 0 procesos; la solicitud pendiente queda cerrada; el run termina `cancelled` |
| P2  | `allowed` y abort en el mismo tick                        | 0 procesos; el error es el motivo del aborto                                 |
| P3  | `approval` montado **después** de `shell`                 | 1 proceso (lectura perezosa de la dependencia opcional)                      |
| P4  | `approval` en un contexto padre, `shell` en un hijo       | 1 proceso (un hijo ve los servicios de su padre)                             |
| P5  | Retirar `approval` en caliente                            | 0 procesos; denegado con “does not mount the approval capability”            |
| P6  | Root del `cwd` ausente que aparece después                | La primera llamada deniega; la siguiente usa el root nuevo                   |
| P7  | Symlink del `cwd` reapuntado fuera tras un uso válido     | La segunda llamada se rechaza con `outside_roots`                            |
| P8  | `envAllowlist` con `__proto__`, `constructor`, `toString` | Sin contaminación de prototipo; solo viajan las variables propias            |
| P9  | NUL en `commands`, `cwdRoots`, `envAllowlist`             | Rechazado al construir (antes: aceptado en silencio)                         |
| P10 | `shellTools` sin `shellProvider`                          | No cuelga: la fiber no se activa y no registra ninguna tool                  |
| P11 | Recorte a mitad de una secuencia UTF-8                    | U+FFFD, `truncated: true`, sin excepción                                     |
| P12 | `argv` de 2 MB en la solicitud                            | El frame pasa de 200 421 a **469 bytes**, con `argsOmitted`                  |
| P13 | Política asíncrona                                        | Denegado con “policy returned an invalid verdict: an object”                 |
| P14 | `cwd: ""` y comando en blanco                             | `cwd` resuelve al primer root; `" "` no está en la allowlist y se deniega    |

**La sonda del transporte real (A1).** Sesión con `shellProvider` + `shellTools`, un LLM que pide
`run_command` con un argumento de 2 MB, `GET /sessions/:id/events` por el despachador HTTP y un
cliente que resuelve la solicitud cuando llega:

```text
antes    ready, run.started, run.message, error {"code":"stream_overflow"}   (2 000 451 bytes de detalle)
después  ready, run.started, run.message, approval.requested, approval.resolved, …, run.completed
         (sin `error`, 1 proceso lanzado tras la aprobación)
```

**Garantías verificadas en esta pasada.** (1) Ningún proceso se lanza sin allowlist y decisión
`allowed`: con política `deny`, sin capacidad `approval`, sin sesión, con la autorización retirada
en caliente y con el run cancelado durante la espera, el runner no se invoca ni una vez. (2) El
`cwd` no escapa: `..`, ruta absoluta fuera, symlink que apunta fuera y archivo en lugar de
directorio se rechazan antes de pedir autorización, y un symlink reapuntado después de un uso válido
se vuelve a validar. (3) Los límites son del provider: una llamada acorta el plazo y el tope, nunca
los amplía. (4) La cancelación mata: la señal que recibe el runner queda abortada al vencer el plazo
y al cancelarse el run, y un runner que resuelve en la carrera no presenta el resultado como éxito.
(5) El aislamiento por sesión sigue vigente: cada sesión monta su `approval` y su `shell`, y el
servicio de una no resuelve la solicitud de otra (6.2). (6) `shellTools` sin `shellProvider` no
cuelga ni registra la tool: el fallo es por ausencia del comando.

**Comandos.** `deno test` (**302 tests**: 33 en `shell.test.ts`, 13 en `sse.test.ts`, 29 en
`approval.test.ts`), `deno lint` (83 archivos), `deno task check` y `deno fmt --check` (97) pasan;
`smoke:shell` (17 comprobaciones, con el `Deno.Command` real), `smoke:http` (17), `smoke:web` (31) y
`smoke:store` pasan.

## Dónde vive cada cosa

| Pieza                                  | Dónde                                       |
| -------------------------------------- | ------------------------------------------- |
| Contratos `ShellResult`/`ShellService` | `rorqual/src/contracts.ts:588-650`          |
| `ApprovalOperation` y `authorize`      | `rorqual/src/contracts.ts:695-735`          |
| Política del provider y `run`          | `rorqual/src/capabilities/shell.ts:206-345` |
| Tool `run_command`                     | `rorqual/src/capabilities/shell.ts:343-380` |
| Autorización en el servicio            | `rorqual/src/capabilities/shell.ts:382-421` |
| Plazo, señal y truncado                | `rorqual/src/capabilities/shell.ts:424-505` |
| Resumen y detalle acotados (A1)        | `rorqual/src/capabilities/shell.ts:511-554` |
| Validación de entrada y de opciones    | `rorqual/src/capabilities/shell.ts:558-611` |
| Política de rutas compartida           | `rorqual/src/capabilities/paths.ts:70-160`  |
| Frame sobresaliente descartado (A1)    | `rorqual/src/sse.ts:162-176`, `222-240`     |
| Pruebas de la capacidad                | `rorqual/tests/shell.test.ts` (33)          |
| Pruebas de `authorize`                 | `rorqual/tests/approval.test.ts:855-935`    |
| Prueba del frame sobresaliente         | `rorqual/tests/sse.test.ts:341-370`         |
| Smoke del runner real                  | `examples/shell-smoke.ts`                   |
| Documentación de uso                   | `examples/README.md` (nota de approval)     |
