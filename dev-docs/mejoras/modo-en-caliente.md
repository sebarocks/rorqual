# Cambiar el modo de ejecución durante la conversación — propuesta

| Campo        | Valor                                                                                                                                                                                                                                                                        |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Pedido de producto al cerrar D309/D310: el shell A2UI ya elige el modo al crear y nace sin preguntas, y falta poder corregirlo sobre la marcha. El párrafo de [`confianza.md`](../../dev-docs/confianza.md#L223) ya describía el port de DSH y lo dejaba como trabajo aparte |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora                                                                                                                                                                                           |
| Ámbito       | Store de sesiones, `containment`, `fs`, `shell`, MCP por sesión, subagentes, formato `.jsonl`, HTTP/SSE, CLI, ACP y los dos clientes web                                                                                                                                     |
| Decisiones   | Ninguna. Preguntas abiertas **V1–V10**                                                                                                                                                                                                                                       |
| Relación     | [`confianza.md`](../../dev-docs/confianza.md), [`docs/uso.md`](../../docs/uso.md), [`modo-acp.md`](../modo-acp.md), [`contenedores.md`](contenedores.md) (**P43**), [`development-log.md`](../development-log.md) (D309, D310)                                               |
| Verificación | No aplica: no hay código. La propuesta incluye el plan de pruebas (§9)                                                                                                                                                                                                       |

## 0. Cómo leerlo

Esta nota responde una pregunta concreta: **¿qué haría falta para cambiar `read-only` /
`workspace-write` / `full` sin cerrar la conversación?** No es un plan ni una entrega; el modo hoy
se fija al crear a propósito y el texto de [`confianza.md`](../../dev-docs/confianza.md#L223) dice
por qué. La propuesta no cambia la postura de confianza: cambia **cuándo** se puede decidir y deja
el rastro durable de cada cambio.

Si se lee una sola sección, que sea la §5. El resto sitúa el problema, descarta alternativas y
enumera lo que hay que decidir antes de escribir código.

## 1. El pedido

Hoy el modo de ejecución se elige en el alta —el diálogo de `web-basic` y el de `web-a2ui` (D310)—,
se graba en la cabecera de la sesión y no cambia. La consecuencia práctica es que un error de
elección se paga cerrando la conversación: crear otra sesión, perder el hilo y volver a explicar el
contexto.

Los casos que piden el cambio en caliente son tres y no son el mismo:

1. **Endurecer** a mitad de tarea: el agente se puso a escribir fuera de lo previsto y la persona
   quiere convertirlo en `read-only` sin matar el run.
2. **Habilitar** lo que faltaba: la tarea resultó necesitar procesos y la sesión nació `read-only`.
3. **Corregir la elección del alta**: se eligió `full` por costumbre y se quiere volver a
   `workspace-write` para el resto de la conversación.

Los tres son cambios de **sesión**, no de proceso: el backend del despliegue y el `--execution-mode`
del arranque no se tocan. DSH, que es la referencia que la persona tiene en la cabeza, ya lo hace
así y su interfaz lo empaqueta con la política de aprobación.

## 2. Punto de partida en Rorqual

### 2.1 Lo que ya se puede

- El alta acepta `{ mode }` y lo valida contra el backend
  ([`readSessionCreate`](../../rorqual/src/http-sessions.ts#L463)).
- La cabecera v3 graba el modo con el que nació la sesión
  ([`sessions.ts`](../../rorqual/src/sessions.ts#L1346)) y abrir la sesión lo revalida: un modo sin
  backend falla cerrado, no se degrada a `full`
  ([`sessions.ts`](../../rorqual/src/sessions.ts#L925)).
- El reporte `{ mode, enforcement, backend }` viaja en la vista y en `GET /sessions/:id`
  ([`containment.ts`](../../rorqual/src/capabilities/containment.ts#L70)).
- La aprobación automática ya tiene una puerta viva: `approval.update({ auto })` cambia el modo de
  autorización para la operación siguiente
  ([`approval.ts`](../../rorqual/src/capabilities/approval.ts#L446)), aunque ninguna ruta la usa.
- `POST /sessions/:id/reload` remonta el árbol contra el perfil vigente
  ([`sessions.ts`](../../rorqual/src/sessions.ts#L858)): es la única operación que hoy desmonta y
  vuelve a montar una sesión.

### 2.2 Lo que está congelado y quién lo lee

`resolveContainment` devuelve un servicio **congelado** (`Object.freeze`) que el store publica en el
árbol de la sesión ([`containment.ts`](../../rorqual/src/capabilities/containment.ts#L46)). Cada
consumidor lo lee en un momento distinto:

| Consumidor      | Cuándo lee el modo                                                                                                              | Qué pasaría con un cambio en caliente                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `fs`            | **Por operación**: `ctx.get("containment")` dentro de `guardWrite` ([fs.ts](../../rorqual/src/capabilities/fs.ts#L175))         | Ya respeta un cambio: la escritura siguiente se deniega           |
| `shell`         | **Al montar**: captura el servicio en `apply` ([shell.ts](../../rorqual/src/capabilities/shell.ts#L291)) y lo usa en cada `run` | Un cambio no llega: hay que leerlo por ejecución                  |
| MCP por sesión  | **Al montar**: filtra tools no read-only al registrar ([mcp-tools.ts](../../rorqual/src/capabilities/mcp-tools.ts#L60))         | Un cambio no llega: hay que re-registrar o filtrar por llamada    |
| Subagentes      | **Al crear el hijo**: heredan la frontera por valor ([subagent.ts](../../rorqual/src/capabilities/subagent.ts#L255))            | Los hijos siguientes heredan la nueva; uno vivo conserva la vieja |
| `<environment>` | En cada ensamblado del prompt: `session.containment.mode` ([environment.ts](../../rorqual/src/capabilities/environment.ts#L43)) | Con un servicio derivado, el turno siguiente lo dice              |
| Vista           | `resolveContainment(entry.mode, sandbox)` ([sessions.ts](../../rorqual/src/sessions.ts#L980))                                   | Hay que leer el modo efectivo, no solo el de la cabecera          |

La conclusión de la tabla es la misma que adelanta
[`confianza.md`](../../dev-docs/confianza.md#L223): el servicio no es un valor que se pueda
sustituir sin más —`shell` y MCP lo capturan al montar— y el modo no es solo un dato de la cabecera.

### 2.3 El formato

El `.jsonl` es **append-only** y la cabecera se escribe una sola vez al crear
([`sessions.ts`](../../rorqual/src/sessions.ts#L1346)). El formato vigente es **v7**
([`sessions.ts`](../../rorqual/src/sessions.ts#L257)) y el lector es estricto: un registro con forma
desconocida no se interpreta y la sesión entera se aparta en cuarentena. «El archivo conserva la
versión con la que nació»: abrirlo no lo reescribe y los registros que se le añaden tienen que ser
válidos para esa versión.

Eso deja fuera, por el invariante del formato, dos atajos: **reescribir la cabecera** y **anexar un
registro nuevo a un archivo v7** sin dejar de ser v7.

### 2.4 El remontaje que ya existe

`reload` desmonta y vuelve a montar, y es la tentación evidente: cambiar el modo es «reload con otro
`containment`». Tiene tres costes que no son de UI:

- exige `--profile` y una sesión `idle`;
- descarta el estado efímero del árbol: límites vivos de `fs`, plazos de `approval`, servidores MCP
  abiertos, superficies de A2UI, tools registradas por la composición;
- no se puede pedir durante un run, que es justo cuando aparece la necesidad.

Sirve como plan B (§6), no como mecanismo.

## 3. Cómo lo hace DSH

El párrafo de [`confianza.md`](../../dev-docs/confianza.md#L223) resume la referencia:

> `setSandboxMode(session, mode)` anexa un evento `sandbox/mode` al log de la sesión, la política
> efectiva es `grant explícito ?? fold(eventos) ?? default del despliegue`, se aplica en la
> **siguiente** llamada confinada y sobrevive al reinicio por replay; el selector de permisos de su
> Web GUI empaqueta sandbox y política de aprobación, y `full` pide una confirmación de riesgo.

Cuatro ideas que conviene conservar:

1. **El evento es la verdad.** No hay un campo mutable en memoria que se pueda perder: el log dice
   el modo y el replay lo reconstruye. Es el mismo patrón que ya usan las operaciones
   (`capability.operation`) y las aprobaciones (`approval.settled`) en Rorqual.
2. **La aplicación es por llamada.** La política confinada se evalúa cuando se ejecuta algo, no
   cuando se pulsa el botón. Un proceso ya lanzado no cambia de frontera a mitad de vuelo.
3. **El fold tiene prelación.** `grant explícito ?? fold(eventos) ?? default del despliegue` es una
   regla de tres niveles; en Rorqual el equivalente sería
   `modo de la cabecera ?? default del
   store`, más el último `settings` del camino de la hoja.
4. **El riesgo se confirma.** `full` no se cambia con un clic distraído.

Lo que **no** hay que copiar sin más: DSH no tiene el problema del sandbox por comando (`bwrap`) ni
el filtrado de tools MCP por sesión; su selector vive en una GUI y el de Rorqual tiene que servir a
HTTP, CLI y ACP.

## 4. Las cuatro piezas que faltan

El párrafo de confianza ya las nombra; esta nota las separa para dimensionarlas:

1. **Un registro durable del modo** (y de la aprobación), con subida de versión del `.jsonl`.
2. **Un servicio derivado en vez de congelado**, que los consumidores lean por llamada.
3. **Filtrado MCP por llamada o re-registro** cuando el modo cambia.
4. **Una ruta de cambio** y su selector en los transportes y clientes.

Las cuatro son independientes salvo por el orden: sin (1) el cambio no sobrevive al reinicio; sin
(2) no se aplica; sin (4) no se puede pedir.

## 5. Diseño propuesto

### 5.1 El registro `settings` y el fold

Un registro nuevo, válido solo en archivos **v8**:

```json
{
  "type": "settings",
  "id": "e17",
  "parentId": "e16",
  "mode": "workspace-write",
  "approval": "ask",
  "at": "2026-12-03T12:00:00.000Z"
}
```

- `mode` ∈ `read-only` | `workspace-write` | `full`; `approval` ∈ `ask` | `auto`; ambos opcionales,
  pero el registro no puede venir vacío.
- La validación es la del lector: forma estricta, `at` ISO, `id`/`parentId` únicos y encadenados
  como cualquier entrada del árbol. Un registro malformado aparta la sesión en cuarentena, como hoy.
- La cabecera **no se toca**: sigue diciendo con qué modo nació la sesión, que es el dato de
  auditoría. El modo efectivo es un **fold**: el último `settings.mode` del camino de la hoja, o el
  de la cabecera si no hay ninguno. Lo mismo para `approval`, con el default de la composición como
  tercer nivel.
- Se expone en `SessionEntryInfo.settings` ([`contracts.ts`](../../rorqual/src/contracts.ts#L1322))
  y el transcript lo salta, igual que `operation` o `approval`.

### 5.2 El servicio derivado

El store deja de publicar un valor resuelto y publica un **derivado** por sesión:

```ts
class LiveContainment implements ContainmentService {
  #current: ContainmentService
  constructor(initial: ContainmentService) {
    this.#current = initial
  }
  get mode() {
    return this.#current.mode
  }
  get enforcement() {
    return this.#current.enforcement
  }
  get backend() {
    return this.#current.backend
  }
  get denialSignatures() {
    return this.#current.denialSignatures
  }
  confine(spec: SandboxRequest, writableRoots: readonly string[]): ConfinedCommand {
    return this.#current.confine(spec, writableRoots)
  }
  swap(next: ContainmentService) {
    this.#current = next
  }
}
```

El objeto se crea una vez por sesión abierta, se publica en `containment`
([`sessions.ts`](../../rorqual/src/sessions.ts#L1532)), viaja en `SessionConfig.containment` (el
`<environment>` y los subagentes lo leen de ahí) y solo el store puede hacer `swap`. Los
consumidores siguen viendo una `ContainmentService`; el contrato no cambia. La diferencia es que
`mode` y `confine` leen el valor **vigente** en cada uso.

Con eso, `containmentReport` y la vista no necesitan nada: sus getters ya devuelven el valor
corriente.

### 5.3 Los lectores

| Consumidor      | Cambio                                                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `fs`            | Ninguno: ya lee por operación.                                                                                                          |
| `shell`         | Leer `containment` dentro de `run` (como `fs`) y no capturarlo en `apply`.                                                              |
| MCP por sesión  | Re-registrar las tools del servidor cuando el modo cambie (la maquinaria de `generation` existe) o, en su defecto, denegar por llamada. |
| Subagentes      | Ninguno: el hijo hereda el modo vigente al crearse; uno ya lanzado conserva su frontera.                                                |
| `<environment>` | Ninguno: el texto se reevalúa en cada ensamblado y el holder devuelve el valor nuevo.                                                   |
| Vista / reporte | Leer el modo efectivo (el holder, o `entry.mode` ya plegado).                                                                           |

El caso de `shell` merece una nota: el `argv` se envuelve **después** de autorizar y con el
`containment` de ese instante ([shell.ts](../../rorqual/src/capabilities/shell.ts#L338)). Pasar a
lectura por ejecución no cambia la secuencia; solo cambia de dónde sale el valor.

### 5.4 Persistencia, replay y `fork`

- **Escritura.** El store es el dueño del archivo. Si la sesión está montada, usa el mismo escritor
  serializado del árbol (el que ya escribe mensajes y auditoría) para que dos cambios concurrentes
  no se intercalen; si está cerrada, anexa el registro directamente en la hoja y actualiza la
  entrada en memoria. El registro se escribe **antes** de aplicar el `swap`: el log es la verdad.
- **Replay.** `readSessionFile` pliega los `settings` del camino de la hoja y devuelve el modo y la
  aprobación efectivos; `#containmentFor` resuelve el modo con el backend del despliegue y falla
  cerrado si este arranque no lo aplica. Una sesión `workspace-write` que se reabre sin `bwrap`
  sigue sin abrirse (D123), como hoy.
- **Hoja frente a archivo.** El fold sigue el **camino de la hoja que se está leyendo**, no el
  archivo entero. El diseño exige que `fork`, que corta en `entryId`
  ([`fork`](../../rorqual/src/sessions.ts#L1092)), materialice en la cabecera nueva el modo de
  **ese** corte; hoy hereda el de la cabecera de origen, que sin `settings` es lo mismo. Una rama
  anterior al cambio conserva la frontera de su momento, que es lo que promete una bifurcación.
- **Versiones anteriores.** Un archivo v3–v7 no puede recibir un `settings` (§2.3): cambiarlo en el
  sitio exigiría reescribirlo. Recomendación: rechazar el cambio con `invalid_input` y un mensaje
  que diga «esta sesión nació en un formato anterior; `fork` para cambiarla». `fork` ya produce un
  archivo v8 con el modo vigente, así que el camino existe sin añadir un puerto de escritura.

### 5.5 Transiciones, backend y confirmación

| Transición                      | Exige backend | Confirmación |
| ------------------------------- | ------------- | ------------ |
| `read-only` → `workspace-write` | sí            | no           |
| `read-only` → `full`            | no            | sí           |
| `workspace-write` → `read-only` | no            | no           |
| `workspace-write` → `full`      | no            | sí           |
| `full` → `read-only`            | no            | no           |
| `full` → `workspace-write`      | sí            | no           |
| mismo modo                      | —             | no (no-op)   |

Reglas:

- **Endurecer nunca falla por backend**: `read-only` no necesita sandbox (niega los procesos y las
  escrituras por política).
- **Ampliar a `workspace-write` exige que el backend lo aplique** en este despliegue; si no,
  `not_implemented` (501) y el modo no cambia.
- **`full` es la ampliación real**: no exige backend porque no hay frontera que aplicar, y por eso
  mismo pide confirmación explícita. La confirmación es del cliente (un diálogo que dice qué
  significa, como el del alta), y el registro queda igual: quién lo pidió no viaja hoy en el log,
  pero el `at` y el salto de modo sí.
- **Un proceso ya lanzado conserva su envoltura.** La frontera se aplica a la siguiente operación
  confinada; un comando en vuelo termina como empezó. Es exactamente la semántica de DSH y la única
  honesta: no se puede reescribir el `argv` de un proceso que ya corre.
- **Idempotente.** Repetir el modo vigente no escribe un registro nuevo.

### 5.6 La aprobación automática, en el mismo panel

El selector de DSH empaqueta sandbox y política de aprobación; el de Rorqual debería hacer lo mismo.
La diferencia es que `approval` se construye por composición y ya tiene una puerta viva
(`update({ auto })`, D309):

- El store publica un segundo holder, `sessionSettings`, con la aprobación efectiva (fold de
  `settings.approval`, con el default de lanzamiento como respaldo: la opción `approvalMode` que el
  store ya recibe de la composición desde D309). `approval` lo consulta como `optional` y `auto()`
  lee el holder; sin holder, se queda con la opción del montaje.
- La ruta escribe el registro y mueve el holder. No hace falta montar la sesión para cambiar la
  aprobación, y el cambio se aplica a la operación siguiente porque `auto()` se evalúa por llamada.
- `approval.update({ auto })` sigue existiendo para un árbol montado a mano; la ruta no la usa para
  evitar dos verdades: el log manda y el holder lo refleja.

Con eso, el panel del cliente puede ofrecer `Ejecución: [read-only | workspace-write | full]` y
`Aprobación: [preguntar | automática]` en el mismo sitio.

### 5.7 HTTP, SSE y la vista

Una ruta nueva, con la forma de las que ya existen (`/fork`, `/reload`, `/cancel`):

```http
POST /sessions/:id/settings
{"mode":"workspace-write","approval":"ask"}
```

- Al menos uno de los dos campos; el resto se conserva.
- `200` con la proyección de la vista: `{ mode, approvalMode, containment }`.
- `400 invalid_input` (modo o valor desconocido), `404 not_found`, `409 conflict` (sesión abriéndose
  o cerrándose), `501 not_implemented` (sin backend para el modo pedido).
- `access: principal`, como las demás rutas de sesión.
- Evento SSE `session.settings` con `{ sessionId, mode?, approval? }` para que un cliente que no
  pidió el cambio actualice su cabecera sin un `GET` extra. El union de eventos gana ese tipo
  ([`contracts.ts`](../../rorqual/src/contracts.ts#L2118)).

La vista ya publica `mode` y `containment`; con el fold, `mode` es el **efectivo** y `approvalMode`
sale del holder o del fold, así que la cabecera de los clientes se corrige sola al recargar.

### 5.8 CLI y ACP

- **CLI**: `/mode` muestra el modo y el reporte; `/mode <modo>` lo cambia. `/auto [on|off]` para la
  aprobación. El prompt de confirmación para `full` reutiliza el `y/n` que ya usa
  [`approval-answers.ts`](../../rorqual/src/approval-answers.ts), no inventa otro.
- **ACP**: `session/set_mode` existe en el protocolo y hoy no se anuncia porque el modo es fijo
  ([`modo-acp.md`](../modo-acp.md#L56)). Es una decisión aparte: en ACP `set_mode` son los _modos
  del agente_ (ask/architect/…), no el sandbox, y mapearlos sin más confundiría dos conceptos. La
  propuesta lo deja como pregunta abierta (V10); mientras tanto, un editor conserva el modo elegido
  al crear, como hoy.

### 5.9 Los clientes

- Un control en la cabecera —junto al rótulo del modo que ya existe— con las tres opciones y el
  estado de aprobación. En `web-basic` y en `web-a2ui`, con el mismo componente compartido si el
  patrón de `execution-modes.js` se repite.
- `full` abre un diálogo de riesgo que dice lo que el modo no promete (sin sandbox; el `fs` sigue
  acotado; la aprobación no es contención).
- Mientras hay un run, el control sigue habilitado y el texto dice «aplica a la siguiente llamada».
- El evento SSE reconcilia el estado si el cambio lo hizo otro cliente o la CLI.
- El diálogo de alta no cambia: el modo inicial sigue eligiéndose ahí.

## 6. Alternativas descartadas

| Alternativa                                          | Por qué no                                                                                                                          |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Remontar la sesión con otro `containment` (`reload`) | Pierde límites vivos, MCP, aprobaciones pendientes y superficies; exige `idle` y perfil. Sirve como plan B si el holder se complica |
| Mutar el servicio congelado sin registro             | El cambio no sobrevive al reinicio: reabrir vuelve a la cabecera y **amplía** la frontera en silencio. Inaceptable para una cerca   |
| Guardar el modo en el cliente                        | El servidor no lo aplica; otro cliente, la CLI o el replay lo ignoran                                                               |
| Reescribir la cabecera del `.jsonl`                  | Rompe el append-only y el invariante «el archivo conserva su versión»; exige un puerto de escritura nuevo en las tres plataformas   |
| Sidecar `sessions/<id>.settings.json`                | Segunda fuente de verdad; cuarentena, borrado, `fork` y agrupación tendrían que moverlo también                                     |
| Solo permitir endurecer (nunca ampliar) en caliente  | Es el subconjunto seguro y no necesita confirmación; no cubre el caso 2 del pedido. Decisión de producto (V2)                       |
| Solo `full` al crear                                 | Deja fuera los tres casos y obliga a la sesión nueva que el pedido quiere evitar                                                    |

## 7. Postura de confianza y riesgos

- **No cambia qué contiene un modo**: `full` sigue sin sandbox, `workspace-write` sigue exigiendo
  backend y `read-only` sigue sin lanzar procesos. Cambia cuándo se decide, y cada decisión queda en
  el log.
- **Ampliar es el riesgo real.** Un cambio a `full` a mitad de una tarea concede al turno en curso
  lo que no tenía. Mitigación: confirmación explícita, registro durable y la cabecera diciéndolo.
- **`--anonymous` y loopback.** Sin autenticación, cualquier principal —incluido un `curl` del
  propio agente por `run_command`— puede hablar con la API. Hoy ya puede crear una sesión `full`
  (`POST /sessions` no compara con `--execution-mode`, §5 de `confianza.md`); una ruta de cambio
  facilita la autoescalada de la sesión en curso. No es una brecha nueva, pero conviene decidir el
  **techo del despliegue** (V9) antes o junto con esto.
- **Subagentes.** Un hijo vivo conserva su frontera; el cambio alcanza a los que se creen después.
  No es una propagación, es la misma regla de herencia por valor que ya documenta D198.
- **Concurrencia.** Dos cambios simultáneos se serializan en el escritor del store; gana el último
  registro. La UI reconcilia con el evento.
- **Prompt y modelo.** El bloque `<environment>` dice el modo vigente en el siguiente ensamblado;
  dentro de un turno, el modelo puede no enterarse hasta la llamada siguiente. Es la semántica de
  DSH; si se quiere anunciarlo, es una sección de contexto, no un mensaje de usuario (V8).

## 8. Qué NO entra

- Cambiar el modelo o el proveedor de la sesión.
- Cambiar el perfil, la composición o los artefactos montados (eso es `reload`, M14.13).
- Cambiar el workspace o las raíces de `fs`/`shell`.
- Cambiar la tabla `approval.policy` por clase (es política de despliegue, no de sesión).
- Elegir otro backend de sandbox.
- El **techo** del despliegue (`--execution-mode` como máximo): es una decisión propia (V9).

## 9. Pruebas

- **Store**: `setSettings` con sesión montada y cerrada; modo inválido; `workspace-write` sin
  backend (501); no-op sin registro; persistencia y reapertura; fold sobre la hoja; `fork`
  materializando el modo del corte; archivo v7 rechazado con mensaje.
- **Formato**: registro `settings` válido e inválido; cuarentena de un registro malformado; el
  lector migra en memoria de v7 a v8 como hoy, sin reescribir: los archivos viejos siguen abriéndose
  y no admiten `settings`.
- **Capacidades**: `shell` deja de lanzar tras endurecer y vuelve a lanzar tras ampliar con backend;
  `fs` deniega y permite por operación; MCP re-registra o deniega; `<environment>` dice el modo
  nuevo; el subagente siguiente hereda el nuevo.
- **Aprobación**: `auto` cambia en caliente, audita con `decidedBy: "auto"` y sobrevive a la
  reapertura.
- **HTTP/SSE**: la ruta con sus códigos, el evento `session.settings` y la proyección de la vista.
- **Clientes**: selector en los dos shells, confirmación de `full`, estado durante el run,
  reconciliación por SSE (CDP).
- **Humo**: extender `smoke:containment` con un cambio de modo y una escritura denegada después;
  ampliar `smoke:web-onboarding-cdp` con el selector.

## 10. Fases y tamaño

| Fase | Qué                                                                                   | Tamaño   | Depende de |
| ---- | ------------------------------------------------------------------------------------- | -------- | ---------- |
| F1   | Holder, fold, registro v8, `setSettings`, lectores por llamada (`shell`, MCP) y vista | 2–3 días | V1, V3, V4 |
| F2   | Holder `sessionSettings`, puente con `approval` y registro de la aprobación           | 1 día    | F1, V6     |
| F3   | HTTP `/settings`, evento SSE y comando `/mode` + `/auto`                              | 1 día    | F1         |
| F4   | Selector en `web-basic` y `web-a2ui` con confirmación de `full`                       | 1 día    | F3         |
| F5   | ACP (si V10 dice sí), propagación a subagentes, docs y humos                          | 1 día    | F1–F4      |

El total ronda la semana de trabajo, con F1 como la única fase que toca el núcleo del store y del
formato.

## 11. Documentos que cambian al implementarlo

- [`confianza.md`](../../dev-docs/confianza.md#L223): el párrafo «el modo no cambia en caliente»
  pasa a describir el mecanismo y su condición (confirmación en `full`, sin propagación a hijos
  vivos).
- [`confianza.md`](../../dev-docs/confianza.md#L226-L244): «El modo no cambia en caliente» y «El
  selector no es un tope»: el modo ya no se fija al crear.
- [`modo-acp.md`](../modo-acp.md#L56): la fila de `session/set_mode` según V10.
- El texto del diálogo de alta de los dos clientes («el modo se fija al crear») y la ayuda
  compartida de [`execution-modes.js`](../../web/ui/lib/execution-modes.js), que dejan de ser
  ciertos.
- `README.md`, la tabla de características: el modo por sesión deja de ser inmutable.
- [`development-log.md`](../development-log.md): la decisión con su `D` cuando se implemente.

## 12. Preguntas abiertas

| #   | Pregunta                                                                               | Recomendación                                                                               |
| --- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| V1  | ¿El cambio se aplica a mitad de turno?                                                 | Sí, a la siguiente operación confinada; un proceso en vuelo conserva su envoltura           |
| V2  | ¿Ampliar a `full` se permite en caliente, y con qué confirmación?                      | Sí, con confirmación del cliente y registro; evaluar si el despliegue puede prohibirlo (V9) |
| V3  | ¿Registro `settings` en v8 o reescritura de la cabecera?                               | Registro y fold; la cabecera queda como dato de nacimiento                                  |
| V4  | ¿Qué pasa con las sesiones v3–v7?                                                      | Rechazar el cambio con mensaje y `fork`; upgrade-in-place solo si la fricción es real       |
| V5  | ¿El fold sigue la hoja o el archivo entero?                                            | La hoja del corte; `fork` materializa el modo de su corte                                   |
| V6  | ¿La aprobación automática comparte registro y panel?                                   | Sí: `settings.approval`, holder `sessionSettings` y la misma ruta                           |
| V7  | ¿MCP se filtra por llamada o se re-registra?                                           | Re-registrar con el evento de cambio; denegar por llamada mientras tanto                    |
| V8  | ¿Se le dice al modelo que el modo cambió?                                              | El `<environment>` ya lo dice al reensamblar; un aviso explícito solo si se pide            |
| V9  | ¿Hay un techo de despliegue (`--execution-mode` como máximo) antes de abrir el cambio? | Decidirlo junto con esto: sin techo, cualquier principal puede crear o escalar a `full`     |
| V10 | ¿Se anuncia `session/set_mode` en ACP?                                                 | No en la primera fase; mapear la semántica de _modos del agente_ antes de exponerlo         |

El siguiente paso es decidir V1–V4 y V9. Con eso, F1 se puede planificar sin tocar transportes ni
clientes; F2–F5 esperan a que exista la ruta.
