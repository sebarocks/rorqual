# Plan pequeño: despliegue atómico e informe veraz (C + A-lite)

> **Histórico.** Implementado (C1–C5 y A1–A4). La deuda residual se sigue en
> [`../deuda.md`](../deuda.md) (`P58`, `P59`, `P60`) y los ejes B, D y §6 siguen en estudio en
> [`../mejoras/extensiones-en-escala.md`](../mejoras/extensiones-en-escala.md). Se conserva como
> registro de diseño.

| Campo        | Valor                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | [`extensiones-en-escala.md`](extensiones-en-escala.md) §2 (problema A) y §4 (problema C)                                                    |
| Estado       | **Implementado:** C1–C5 y A1–A4. No compromete B, D ni §6 del estudio                                                                       |
| Objetivo     | Que una instalación no pueda dejar el perfil sin arranque y que la tarjeta no afirme cosas que el código no cumple                          |
| Ámbito       | `rorqual/` (despliegue, plan y tarjeta), `launcher/` (modo `profile`), `web/` (tarjeta), documentación y pruebas                            |
| Decisiones   | C: el plan «después» irresoluble se rechaza antes de escribir. A: la ausencia observada es `unverified`; `consumes` es intención, no límite |
| No objetivos | B (composición entre ámbitos), D (bucle de autoría), §6 (paquetes y registro), cerrar `ctx.get`, contención (P28), parser de JavaScript     |
| Validación   | `deno task check`, `deno task test`, `deno task test:node`, `deno task verify`; `deno task smoke:authoring-open` si hay proveedor real      |
| Estimación   | 3–5 días de implementación y pruebas; C es el bloqueante de release; A-lite puede ir después dentro del mismo corte                         |

## 0. Por qué este plan y no el estudio completo

El estudio separa cuatro problemas, pero no son de la misma naturaleza. **C es un bug de
atomicidad** que ya existe y que puede ocurrir con un manifiesto de tres líneas mal escrito.
**A-lite es una corrección de veracidad**: el informe y la tarjeta pueden afirmar lo contrario de lo
que el código hace. **B y D son decisiones de producto** y **§6** solo aplica el día que haya
registro de extensiones. Este plan toma solo C y A-lite; el resto sigue en el estudio.

**Criterio de terminado.** Una instalación cuyo plan «después» no resuelve se rechaza **antes de
escribir** por los dos canales (la tool y `profile --install`) y no deja índice, declaración ni
aprobación. La tarjeta muestra el error del plan de forma legible. El informe marca las ausencias
como `unverified` y la tarjeta y la documentación dicen que `consumes` es una declaración de
intención, no un límite. La suite pasa en Deno y Node; no cambia el formato de sesión, de perfil ni
de cierre.

## 1. Estado actual, en corto

**C.** `install_extension` resuelve el plan «después» solo si el plan «antes» resolvió; si la
tarjeta trae `planError` no hay huella y la comprobación se salta
([`extension-tools.ts:132-145`](../../rorqual/src/capabilities/extension-tools.ts#L132-L145)).
Después escribe árbol, índice, declaración y aprobación
([`profile-install.ts:100-135`](../../rorqual/src/capabilities/profile-install.ts#L100-L135)) y
**luego** sella
([`extension-tools.ts:146-158`](../../rorqual/src/capabilities/extension-tools.ts#L146-L158),
[`profile-plan.ts:104`](../../rorqual/src/capabilities/profile-plan.ts#L104)). Si el sellado falla,
el artefacto queda instalado, declarado y aprobado, pero sin cierre; el arranque siguiente falla
cerrado en todos los modos salvo `profile`
([`compose.ts:390-391`](../../launcher/src/compose.ts#L390-L391)).

El mismo agujero tiene dos variantes que el estudio no cubre:

1. **El camino humano.** `profile --install` muestra `id@hash`, pide confirmación, instala y sella
   ([`profile.ts:151-166`](../../launcher/src/modes/profile.ts#L151-L166)); no muestra ni resuelve
   el plan. La guía dice que «una negativa no escribe nada»
   ([`docs/uso.md`](../../docs/uso.md#L126)), pero una afirmación no valida el plan.
2. **El despliegue a otro perfil.** Si el destino tiene declaración, `installProfileArtifact` la
   escribe y el sellado no se intenta nunca
   ([`extension-tools.ts:155-158`](../../rorqual/src/capabilities/extension-tools.ts#L155-L158),
   [`profile-install.ts:121`](../../rorqual/src/capabilities/profile-install.ts#L121)).

No hay prueba de esta secuencia. `grep planError` en `rorqual/tests` y `launcher/tests` no devuelve
casos de despliegue.

**A.** El sondeo del estudio se reproduce: `const { fs } = ctx`, `ctx["fs"]`, una plantilla con
`Deno.cwd()` y una plantilla con `await fetch(u)` se aceptan y el informe dice `fs: false`,
`globals: []` o `network: none`, todos con estado `verified`. La causa es que `analyzeSource` marca
la ausencia como `observed`
([`extension-build.ts:65-82`](../../rorqual/src/capabilities/extension-build.ts#L65-L82)),
`mergeCapabilityReports` deja que lo observado pise lo declarado
([`extension-build.ts:91-112`](../../rorqual/src/capabilities/extension-build.ts#L91-L112)) y el
único detector de `fs` es la expresión regular `ctx.fs`. El informe tiene seis campos y no incluye
`approval` ni `prompt` ([`contracts.ts:1145-1157`](../../rorqual/src/contracts.ts#L1145-L1157)).

Los tests que hoy fijan la conducta vieja son tres: dos en `extension-build.test.ts` (47-51 y 89-94)
y uno en `launcher/tests/modes.test.ts:805`. Se actualizan en este plan; no se «rompen».

## 2. C — despliegue atómico

### C1. Pre-validación en la tool (bloqueante)

**Qué.** En `install_extension`, resolver el plan «después» **sin** `.catch(() => undefined)` antes
de escribir. Si `view.error` existe, lanzar `HarnessError` con `invalid_input` y el mensaje del
plan, sin tocar el store. Si `view.fingerprint` existe y no coincide con la huella que mostró la
tarjeta, lanzar `planChangedError` como hoy. Si el store falla al leer, propagar el error; no
convertirlo en «no hay plan que comprobar».

**Por qué la distinción importa.** `resolveInstallPlan` distingue `beforeError` de `error`: un
`beforeError` puede ser una reparación legítima —el nodo nuevo provee la clave que faltaba— y debe
permitirse. `error` significa que el plan «después» no resuelve; instalar ese nodo no puede quedar
consistente y hay que rechazarlo.

**Dónde.**
[`extension-tools.ts:132-145`](../../rorqual/src/capabilities/extension-tools.ts#L132-L145).

Si `view` es `undefined` (el perfil no tiene declaración), no hay plan que validar: la instalación
queda instalada y no declarada, y C4 evita sellar. La pre-validación no inventa un plan que el
perfil no tiene.

**Aceptación.**

- Un manifiesto con `consumes: ["http"]` en un perfil cuyo plan de sesión solo publica `tools`
  devuelve error y no escribe nada.
- Un error de lectura del índice durante la comprobación no escribe nada.
- Un plan «antes» roto que el nodo nuevo repara sigue permitido; el caso se cubre en la prueba
  unitaria de `resolveInstallPlan`.

### C2. Pre-validación en el camino humano (bloqueante)

**Qué.** En `profile --install`, después de leer el manifiesto y antes de la confirmación por
terminal, resolver el plan «después» con `plan.available`. Si no resuelve, imprimir el motivo y
lanzar `planError` (código `invalid_plan`, salida 1) **sin** preguntar y **sin** escribir. Si
resuelve, sellar con la huella calculada, como ya hace después de instalar.

**Dónde.** [`profile.ts:139-166`](../../launcher/src/modes/profile.ts#L139-L166). La entrada del
camino humano es un `CreateComponentInput`, no un `ExtensionManifest`; extraer un
`manifestFromCreateInput` (o adaptar `resolveInstallPlan` para aceptar el input) para no duplicar la
construcción del nodo sintético.

**Aceptación.** Un `profile --install` con un plan «después» irresoluble no llama al terminal, no
anexa índice, no registra aprobación y no escribe el cierre. La retirada (`--remove`) sigue
funcionando como recuperación: si el nodo retirado era el que rompía el plan, el sellado posterior
funciona.

### C3. Despliegue a otro perfil (bloqueante)

**Qué.** Si el perfil destino tiene declaración, resolver el plan «después» contra las claves del
último cierre del destino (`readClosure` → `scopeKeys`) antes de escribir, y sellar con esas mismas
claves. Si el destino tiene declaración pero no tiene cierre, rechazar con un mensaje que pida
arrancar ese perfil una vez (o instalar desde él); sin claves base no se puede verificar. Si el
destino **no** tiene declaración, conservar la conducta actual: el artefacto queda instalado y no
declarado, es inerte y no puede romper el arranque.

**Dónde.**
[`extension-tools.ts:155-158`](../../rorqual/src/capabilities/extension-tools.ts#L155-L158) y un
lector de `scopeKeys` del cierre en `profile-plan.ts` (hermano de `readApprovedClosureHashes`).

**Aceptación.** Un destino con declaración y cierre, y un manifiesto irresoluble, no escribe ni
declara nada. Un destino sin declaración sigue instalando el artefacto inerte (la prueba existente
de «instalar en otro perfil» se conserva, con `declared: false` en el resultado).

### C4. La tarjeta no invita a aprobar lo que no se puede instalar (bloqueante)

**Qué.**

- Añadir `declared: boolean` a `ProfileInstallResult` (la instalación ya sabe si escribió la
  declaración). La tool sella solo si `declared` y `planAvailable` está definido; hoy sella siempre
  y, sin declaración, falla **después** de escribir.
- Incluir el error del plan en el `summary` de la tarjeta (sufijo corto) y en `details.planError`
  (completo). Los presentadores deben mostrar la línea **aunque no haya `details.plan`**: hoy
  `formatPlanDetails` y `planCardLines` solo pintan la tarjeta si hay plan, y el error queda
  sepultado en un JSON truncado
  ([`web/ui/lib/approval.js:56-84`](../../web/ui/lib/approval.js#L56-L84),
  [`presenter.ts:257-285`](../../rorqual/src/presenter.ts#L257-L285)).
- El `execute` de C1 es la barrera real; la tarjeta es para que el humano no apruebe a ciegas.

**Aceptación.** La tarjeta de un plan irresoluble muestra `planError` en el resumen y en el detalle
legible, sin plan; el `execute` la rechaza aunque la política sea `allow`.

### C5. Pruebas de C (bloqueante)

| Caso                                                        | Archivo                                    | Qué fija                                                                   |
| ----------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| Tool: plan «después» irresoluble                            | `rorqual/tests/extension-deploy.test.ts`   | Error, `recordLines` vacío, declaración intacta, sin aprobación, sin árbol |
| Tool: fallo de lectura del store en la comprobación         | `rorqual/tests/extension-deploy.test.ts`   | El error se propaga y no se escribe                                        |
| Tarjeta: `planError` visible                                | `rorqual/tests/extension-deploy.test.ts`   | `details.planError`, resumen con marca, `details.plan` ausente             |
| Humano: plan irresoluble no pregunta ni escribe             | `launcher/tests/modes.test.ts`             | `invalid_plan`, `indexes`/`approvals` vacíos, `prompts` vacío              |
| Humano: `--remove` repara un plan roto                      | `launcher/tests/modes.test.ts`             | El cierre se escribe y el plan vuelve a resolver                           |
| Otro perfil con declaración: plan irresoluble               | `rorqual/tests/extension-deploy.test.ts`   | No escribe en el destino                                                   |
| Otro perfil sin declaración                                 | `rorqual/tests/extension-deploy.test.ts`   | Instala inerte; `declared: false`                                          |
| `installProfileArtifact` con y sin declaración              | `rorqual/tests/extensions.test.ts`         | `declared` refleja lo escrito                                              |
| `resolveInstallPlan`: `beforeError` repara, `error` rechaza | nuevo `rorqual/tests/install-plan.test.ts` | La distinción que sostiene la decisión                                     |

### C6. Sellado transaccional (deuda, no bloqueante)

La pre-validación cierra el caso determinista del estudio. Queda una carrera: entre la comprobación
y el sellado, otro proceso puede cambiar la declaración, el índice o el cierre; el sellado falla con
la declaración ya escrita. Cubrirlo exige sellar dentro de la secuencia de escritura o revertir la
declaración y el índice a la entrada anterior. No es necesario para el release y no se implementa
aquí; se registra como deuda (**P58 propuesta**) con el diseño de las dos opciones.

## 3. A-lite — informe veraz y `consumes` como intención

### A1. La ausencia observada no es una observación (bloqueante)

**Qué.** En `analyzeSource`, marcar `verified` solo lo que el escaneo **encuentra**. La ausencia
—`fs: false`, `shell: false`, `network: none`, `timers: false`, `globals: []`, `hooks: []`— pasa a
`unverified`; un hook con nombre dinámico ya lo está. La detección positiva sigue `verified`.

**Semántica de los tres estados**, que hay que dejar escrita en el contrato:

- `verified`: el escaneo lo encontró. No significa «probó que no hay».
- `declared`: el autor lo afirmó y el escaneo no lo observó.
- `unverified`: ni observado ni declarado; incluye la ausencia que un escaneo de texto no puede
  probar.

**Dónde.** [`extension-build.ts:65-82`](../../rorqual/src/capabilities/extension-build.ts#L65-L82) y
el comentario de `CapabilityReport` en
[`contracts.ts:1145-1157`](../../rorqual/src/contracts.ts#L1145-L1157). `mergeCapabilityReports` no
cambia de forma: si lo observado es `unverified`, lo declarado vuelve a mandar con estado
`declared`, que es lo honesto.

**Aceptación.**

| Fuente                              | `analyzeSource` esperado                                                   |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `const { fs } = ctx`                | `fs: false, unverified`                                                    |
| `ctx["fs"]`                         | `fs: false, unverified`                                                    |
| `` const x = `${Deno.cwd()}` ``     | `globals: [], unverified`                                                  |
| `` const x = `${await fetch(u)}` `` | `network: none, unverified`                                                |
| `ctx.fs.readTextFile("a")`          | `fs: true, verified`                                                       |
| `fetch(u)`                          | `network: direct, verified`                                                |
| `ctx.web.fetch(...)`                | `network: ctx, verified`                                                   |
| fuente limpia                       | todas las ausencias `unverified`                                           |
| `const r = /window/`                | `checkSource` sigue rechazando (falso positivo del lint; fuera de alcance) |

La tabla no promete que el escaneo _vea_ el uso por destructuring; promete que **no afirma su
ausencia**. Ese es el arreglo de veracidad.

### A2. La tarjeta dice qué observó y qué no (bloqueante)

**Qué.**

- Un helper `summarizeCapabilities(report)` en `extension-build.ts` que devuelva una línea legible:
  `network: none (unverified) · timers: false (unverified) · fs: false (unverified) · shell: false
  (unverified) · hooks: [] (unverified) · globals: [] (unverified)`.
- `describeInstall` añade `details.capabilitySummary` y `details.surface` con esta frase (en inglés,
  como el resto de la tarjeta): «consumes is declared intent, not a limit: the artifact runs
  in-process and can read other published keys (for example approval or prompt) with ctx.get».
- Los presentadores muestran `capabilitySummary` y `surface` como líneas, y `planError` aunque no
  haya plan. Mismo criterio en el REPL y en el cliente web.
- La descripción de `install_extension` y la guía explican los tres estados; no se inventa un
  catálogo de claves con autoridad ni se enumeran todas.

**Dónde.**
[`extension-tools.ts:431-460`](../../rorqual/src/capabilities/extension-tools.ts#L431-L460),
[`presenter.ts:200-208`](../../rorqual/src/presenter.ts#L200-L208),
[`web/ui/lib/approval.js:26-84`](../../web/ui/lib/approval.js#L26-L84).

**Aceptación.** La tarjeta de una fuente limpia muestra `fs: false (unverified)` y no
`fs: false (verified)`; la de `ctx.fs.readTextFile` muestra `fs: true (verified)`; `surface` nombra
`ctx.get` y `approval`. El detalle legible no se corta antes de esas líneas.

### A3. Documentación y guía de autoría (bloqueante)

**Qué.**

- [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md): añadir el informe de capacidades
  y sus estados en §9 o §13; decir que `consumes` es intención y que el artefacto corre in-process;
  añadir el invariante «una instalación no deja una declaración sin cierre» y la recuperación con
  `profile --remove`.
- [`docs/uso.md`](../../docs/uso.md): el `profile --install` resuelve el plan y aborta con el motivo
  si no resuelve; el `install_extension` rechaza el manifiesto irresoluble; la tarjeta muestra qué
  se observó y qué no.
- [`examples/authoring-open-smoke.ts`](../../examples/authoring-open-smoke.ts): el `AUTHORING.md`
  que lee el modelo añade que `consumes` no es un sandbox y que un plan irresoluble se rechaza.
- [`extensiones-en-escala.md`](extensiones-en-escala.md): enlazar este plan desde la cabecera; el
  estudio sigue siendo estudio y no cambia su estado. C y A-lite se leen como planificados **en este
  documento**, no en el estudio; B, D y §6 siguen en estudio.
- [`prompt-autoria.md`](prompt-autoria.md): alinear la frase sobre `consumes` si la propuesta lo
  presenta como límite; no es una entrega de este plan.

### A4. Pruebas de A (bloqueante)

| Caso                          | Archivo                                  | Qué fija                                                                  |
| ----------------------------- | ---------------------------------------- | ------------------------------------------------------------------------- |
| Tabla de fuentes de A1        | `rorqual/tests/extension-build.test.ts`  | Destructuring, computado, plantilla, regex, acceso directo                |
| Fusión declarado/observado    | `rorqual/tests/extension-build.test.ts`  | `declared` manda si lo observado es `unverified`; `verified` manda si vio |
| Fuente limpia                 | `rorqual/tests/extension-build.test.ts`  | Todas las ausencias `unverified` (hoy espera `verified`)                  |
| Tarjeta: resumen y superficie | `rorqual/tests/extension-deploy.test.ts` | `capabilitySummary`, `surface`, `details.capabilities`                    |
| Presentador REPL              | `rorqual/tests/streaming.test.ts`        | `approval.requested` con `planError`/`capabilitySummary`                  |
| Formato web                   | `web/tests/approval.test.ts`             | `planError` sin plan, `capabilitySummary`, `surface`                      |
| Camino humano: informe        | `launcher/tests/modes.test.ts`           | `network: none, unverified` en la aprobación durable                      |

### A5. Versión del análisis (opcional, deuda)

El cierre de A-lite cambia el significado de los informes ya guardados: una aprobación vieja dice
`verified` sobre una ausencia. Para auditar sin ambigüedad conviene un identificador de versión del
análisis en el informe o en la aprobación. No es necesario para el release y toca el contrato; queda
como deuda (**P59 propuesta**), no en este plan.

## 4. Orden y esfuerzo

| Día | Trabajo                                                                                          | Depende de |
| --- | ------------------------------------------------------------------------------------------------ | ---------- |
| 1   | C1 + C2 + pruebas de pre-validación                                                              | —          |
| 2   | C3 + C4 + `declared` + pruebas de tarjeta y otro perfil                                          | C1, C2     |
| 3   | A1 + tabla de pruebas de `analyzeSource` y fusión                                                | —          |
| 4   | A2 + presentadores (REPL y web) + pruebas                                                        | A1         |
| 5   | A3 documentación, `deno task check`, `deno task test`, `deno task test:node`, `deno task verify` | todo       |

C y A-lite no se bloquean entre sí; el orden pone primero el bug que puede dejar un perfil sin
arranque. Si el tiempo aprieta, C1–C4 son el mínimo publicable; A1–A2 pueden ir en el mismo release
o en el siguiente, pero no más tarde: son la diferencia entre una tarjeta informativa y una tarjeta
que miente.

## 5. Riesgos y límites

- **Cambio de comportamiento.** Instalaciones que hoy se aceptan con un plan roto pasan a
  rechazarse. Es el objetivo; el mensaje tiene que ser accionable («corrige `consumes` o instala el
  proveedor que falta») y la guía tiene que decirlo.
- **Otro perfil sin cierre.** Rechazarlo es más seguro que escribir una declaración que no se puede
  sellar; la salida es arrancar ese perfil una vez o instalar desde él. Se documenta y se prueba.
- **`unverified` en casi todos los campos.** La tarjeta se vuelve menos tranquilizadora; el precio
  es la veracidad. Añadir la leyenda de los tres estados y no prometer ausencia.
- **Pruebas que cambian.** `extension-build.test.ts:47-94` y `launcher/tests/modes.test.ts:805`
  esperan hoy `verified` para ausencias; se actualizan con la tabla de A1. No son regresiones.
- **Carrera residual.** El sellado sigue ocurriendo después de la escritura; P58. La pre-validación
  cubre el caso determinista del estudio, que es el que puede ocurrir con un manifiesto mal escrito.
- **Perfiles ya rotos.** El plan no los repara; la recuperación documentada es `profile --remove` o
  editar la declaración. Una orden de reparación queda como deuda (**P60 propuesta**).
- **No hay contención.** Este plan no hace seguro un artefacto in-process; cierra la veracidad de la
  tarjeta y la atomicidad del despliegue. La contención es P28 y sigue fuera.

## 6. Lo que no se hace

- No se cierra `ctx.get` ni se cambia `consumes` a límite: se documenta como intención.
- No se implementa B (composición entre ámbitos), D (bucle de autoría) ni §6 (paquetes, lockfile,
  registro).
- No se escribe un parser de JavaScript ni se arregla el falso positivo del lint (`/window/`); A1 es
  conservador en los estados, no en la detección.
- No se cambia la forma de `CapabilityReport`, el formato de sesión v6, el perfil v2 ni el cierre
  v1.
- No se añade contención (P28) ni una orden de reparación (P60).

## 7. Criterio de aceptación final

- [x] `install_extension` rechaza el plan «después» irresoluble antes de escribir y no deja índice,
      declaración, aprobación ni cierre.
- [x] `profile --install` rechaza el mismo manifiesto antes del terminal y no escribe.
- [x] Un despliegue a otro perfil con declaración sella o rechaza antes de escribir; uno sin
      declaración queda inerte y lo dice (`declared: false`).
- [x] La tarjeta muestra `planError` de forma legible y el `execute` no instala un plan irresoluble.
- [x] `analyzeSource` marca las ausencias `unverified` y la tabla de fuentes se cumple.
- [x] La tarjeta muestra `capabilitySummary` y `surface`; la documentación dice que `consumes` es
      intención y que el artefacto corre in-process.
- [x] Las pruebas nuevas y actualizadas pasan en Deno y Node; `deno task verify` en 0.
- [x] B, D, §6 y la contención siguen intactos y sin promesas nuevas en la documentación.
