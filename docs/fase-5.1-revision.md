# Revisión de la Fase 5.1 — Plugins interactivos locales

Documento de discusión. **No aplica cambios de código.** Su objetivo es fijar por escrito los
hallazgos de la revisión del commit `65919bf` (“Fase 5.1. Implementada”) para discutirlos antes de
decidir si se corrige algo y cómo.

Esta es la **revisión 2**: cada hallazgo se verificó línea a línea contra el código y contra Stroma,
se corrigieron citas y severidades, y se añadieron observaciones que refuerzan los hallazgos
existentes sin renumerarlos. El detalle está en el Anexo C.

## Metadatos

| Campo             | Valor                                                                                                                                        |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit revisado   | `65919bf` — “Fase 5.1. Implementada”                                                                                                         |
| Rango             | `4b33d7c..65919bf`                                                                                                                           |
| Fecha de revisión | 2026-09-25 (revisión 1) · 2026-09-28 (revisión 2, verificada)                                                                                |
| Método            | Lectura del diff completo, contraste con `research/deepseek-harness` y con D52–D55; verificación línea a línea de cada cita en la revisión 2 |
| Validación        | `deno test` (115/115, re-ejecutado), `deno lint`, `deno task check`, `deno fmt --check` — en verde                                           |
| Estado            | Discusión cerrada. Etapas 0–6 **aplicadas** (2026-09-28). Lo diferido vive como deuda P8.4–P8.7 en el log                                    |
| Decisiones        | **R1–R10 aprobadas** (2026-09-28); R2 y R6 con diseño detallado en su sección, el resto con la recomendación aceptada                        |

## Resumen ejecutivo

La fase entrega el camino feliz y lo que declara en el log: `events`, `session-store`, `run-manager`
y `cli` como componentes con `inject`/`provide`, teardown por fiber, cancelación por
`AbortController`, persistencia JSONL y tests que pasan. La calidad superficial es buena (tipado
estricto, sin `any`, código formateado, manejo defensivo en varios puntos).

Sin embargo, hay una decisión estructural que **contradice el modelo plugin-first del propio
proyecto** y varios huecos que conviene cerrar antes de construir la Fase 5.2 (HTTP/SSE) y la Fase
5.3 (cliente web) encima:

- **F1 (Alto).** La composición de cada sesión está hardcodeada en `sessionStore` y crea un árbol
  `Context` raíz completo por sesión, restaurado de forma eager. Su causa próxima es el contrato
  sincrónico de `SessionStore.get`.
- **F2 (Medio, proceso).** La especificación se editó para que coincidiera con la implementación
  (D56 + cambio de redacción del plan), en vez de registrar la desviación. _Degradado desde Alto: es
  un problema de registro, no de arquitectura, y se corrige sin tocar código._
- **F3 (Medio-Alto).** El modelo de eventos duplica hechos (`run.message` +
  `tool.call`/`tool.result`) y publica de forma sincrónica, acoplando el agent loop a la velocidad
  de los observadores.
- **F4 (Medio-Alto).** La persistencia falla en bloque ante un solo `.jsonl` corrupto y no tiene
  single-writer. _Elevado en impacto: ambas mitades se combinan para dejar el harness sin arranque._
- **F5 (Medio).** `SessionStore.remove` es público y esquiva el lock de ejecuciones; API de borrado
  no alcanzable desde la CLI.
- **F6 (Medio).** Los tests no ejercitan el camino real de la CLI (enviar mensaje → ejecución →
  stream de eventos → cancelación) ni `run.failed`.
- **F7 (Bajo).** Varios detalles de UX y validación. _Un bullet de permisos quedó descartado tras
  verificarlo empíricamente._

Ninguno de estos hallazgos implica que el código “no funcione”: implican que la **arquitectura
elegida no escala a las fases siguientes** y que hay fragilidades que se volverán caras cuando haya
un servidor HTTP/SSE y estado concurrente.

La revisión 2 añade cuatro observaciones que **no cambian la numeración** y refuerzan hallazgos ya
presentes: la causa próxima del eager (contrato sincrónico de `get`, en F1), la divergencia entre
`ManagedSession.tools` y el toolset que ejecuta el agente (F1.6), la combinación de las dos mitades
de F4, y el hecho de que la CLI hoy **enmascara** la duplicación de eventos de F3.

---

## Qué prometía la fase y qué entregó

| Promesa (plan / D52–D55)                                        | Entregado                                                  | Estado                                              |
| --------------------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------- |
| `session-store` con contextos derivados por sesión              | Árbol `Context.create()` independiente por sesión (F1)     | Desviado, sin alternativa con el Stroma actual (F2) |
| `run-manager` con locks, `runId` y cancelación                  | Sí, lock por sesión y `AbortController`                    | Cumplido                                            |
| Componente `events` para publicar eventos de ejecución          | Sí, pero con hechos duplicados y fan-out sincrónico (F3)   | Parcial                                             |
| CLI con `/new /sessions /use /history /cancel /tools /quit`     | Sí, más `/help`                                            | Cumplido                                            |
| JSONL append-only básico y recuperación al iniciar              | Sí, sin cuarentena ni lock de escritura (F4)               | Parcial                                             |
| “La CLI no contiene lógica del agent loop”                      | Se cumple: solo consume servicios                          | Cumplido                                            |
| D55: “todo lo que tenga lifecycle debe ser provider/componente” | La composición de sesión no es un componente montable (F1) | Desviado                                            |

---

## F1 — Composición de sesión hardcodeada y un árbol raíz por sesión (Alto)

### Evidencia

`rorqual/src/sessions.ts:179-231`, `SessionStoreRuntime.#build()`:

```ts
const ctx = Context.create()
...
const fibers: Fiber[] = [
  ctx.use(llmProvider(this.#llm)),
  ctx.use(toolsProvider(tools)),
  ctx.use({ inject: [], provide: ["session"], apply: ... }),
]
await Promise.all(fibers.map((fiber) => fiber.await()))
const agentFiber = ctx.use(agentComponent())
```

`rorqual/src/sessions.ts:100-121`, `restore()` lee todos los `.jsonl`, y **antes** del `try` que
limpia ante error, construye la lista completa de records y luego un árbol+agente por cada sesión.

`rorqual/src/sessions.ts:52`, `sessionStoreComponent` inyecta `["llm", "tools", "events"]`.

La política de un provider por key está en `stroma/packages/core/src/runtime/registry.ts:55-60` y el
registro se crea por árbol raíz en `stroma/packages/core/src/runtime/context.ts:68-78`.

### Impacto

1. **La sesión no es declarativa.** Lo que una sesión puede ver está escrito a mano. La Fase 6
   añadirá `fs`, `web`, `shell` y `approval`; cada una obligará a editar `#build`. Esto es justo lo
   que D52 (“plugin-first”) y D55 (“nada con lifecycle fuera de un provider/componente”) querían
   evitar. La composición de una sesión debería ser una entrada montable, no una lista fija.
2. **Coste por sesión.** El `Registry` es por árbol
   (`stroma/packages/core/src/runtime/context.ts:71`), así que cada sesión reinstala `llmProvider` y
   `toolsProvider` por referencia. N sesiones = N registros, N fibers de LLM y de tools.
3. **Arranque no escalable.** `restore()` mantiene en memoria el contenido completo de todos los
   transcripts y reconstruye todos los árboles y agentes antes de que el usuario pida nada. Con
   cientos de sesiones el CLI tarda y consume memoria inútilmente. `research/deepseek-harness` tiene
   un benchmark dedicado (`benchmarks/session-open/`) precisamente porque abrir sesiones es costoso.
   El patrón esperable es construcción _lazy_ en el primer `get`/`start`.

   **Causa próxima (añadido en la revisión 2).** El eager no es un descuido: `SessionStore.get(id)`
   es sincrónico en el contrato (`rorqual/src/contracts.ts:66-71`), así que devolver un
   `ManagedSession` exige tenerlo ya construido. Hacer lazy obliga a cambiar ese contrato
   —`open(id)` asíncrono, o separar `info(id)` (metadata, siempre disponible) de `open(id)`— y eso
   toca la CLI, `runManager` y los tests. Es barato mientras 5.2 no haya publicado el contrato.
4. **Acoplamiento latente al lifecycle del LLM.** Como el store inyecta `llm` y `tools`, si el
   provider LLM se recarga (`fiber.update()`), el store se descarga, su cleanup `store.dispose()`
   (`sessions.ts:65`) retira todas las sesiones y, al reaplicar, `restore()` las reconstruye desde
   disco. No hay pérdida de datos (los mensajes se persisten antes del `push`), pero hay recreación
   total de agentes por un cambio de configuración del LLM. Es un acoplamiento que no debería
   existir. Verificado en el runtime: al cruzar `ACTIVE`, la fiber notifica a sus consumidores
   (`stroma/packages/core/src/runtime/fiber.ts:347-354`) y `_refresh()` recalcula el epoch
   (`fiber.ts:390-407`), de modo que la descarga y recarga del consumidor son reales.
5. **Snapshot de tools.** `#toolDefinitions()` (`sessions.ts:233-238`) congela la lista al construir
   la sesión (`sessions.ts:195`). Un cambio de toolset vía `ctx.set` (que no cambia la identidad del
   provider y por tanto no recarga consumidores) no llega a las sesiones vivas. Cambiar la identidad
   sí lo refresca, pero a costa del rebuild completo del punto 4.
6. **La sesión expone un toolset distinto del que ejecuta (añadido en la revisión 2).**
   `ManagedSession.tools` devuelve el `ToolSet` vivo del árbol principal (`sessions.ts:217`),
   mientras el agente de la sesión usa la copia congelada del punto 5. Hoy coinciden porque nada
   muta tools después del arranque; en cuanto la Fase 6 cambie toolsets en caliente, `/tools`
   mostrará algo que el agente no puede llamar.

### Diagrama del estado actual

```mermaid
flowchart TB
  subgraph main[Árbol principal]
    EV[events] --> SS[sessionStore]
    LLM[llm] --> SS
    TL[tools] --> SS
    SS --> RM[runManager]
    RM --> CLI[cli]
  end
  subgraph s1[Context.create sesión 1]
    L1[llmProvider] --- T1[toolsProvider] --- SE1[session] --- A1[agent]
  end
  subgraph s2[Context.create sesión 2]
    L2[llmProvider] --- T2[toolsProvider] --- SE2[session] --- A2[agent]
  end
  SS -.->|"#build imperativo"| s1
  SS -.->|"#build imperativo"| s2
```

### Opciones (a discutir)

- **A. Hardening mínimo.** Dejar la estructura, pero construir _lazy_ y aislar la composición en una
  función con nombre. Barato; no elimina el acoplamiento ni prepara la Fase 6.
- **B. Componente de sesión por configuración + lazy (recomendada; aprobada como R2).**
  `sessionStoreComponent` recibe `composition?: Component | readonly Component[]` y monta el árbol
  bajo demanda con `ctx.use(component, { id, createdAt })`. La CLI no cambia; la Fase 6 compone sin
  tocar `sessions.ts`; se elimina el eager restore. El diseño completo está en «Detalle de las
  decisiones aprobadas (R2 y R6)». Tres precisiones de la revisión 2:
  - La composición llega como **configuración**, no como key de servicio inyectada: una key más
    sería otra dependencia del store y, por tanto, otro disparador del rebuild del punto 4.
  - No hace falta una factory: un `Component` es un descriptor sin estado —el estado vive en el
    closure de `apply`, que se ejecuta por fiber—, así que la misma instancia se monta en N árboles
    y el dato per-sesión viaja por el `config` de `ctx.use`.
  - Hacer lazy obliga a resolver antes el punto 3 (contrato de apertura), que hoy es sincrónico.
- **C. Adelantar el modelo de scope.** Introducir aislamiento lógico por sesión en Stroma (lo que el
  plan difiere a Fase 8 con “namespaces de aislamiento lógico”). Es la solución de fondo;
  `research/deepseek-harness` la resuelve con `packages/core/scope` (`createScope`, `ScopedLayers`,
  `scopeTarget`). Costosa y toca el runtime.

---

## F2 — La especificación se editó para encajar con la implementación (Medio, proceso)

### Evidencia

En `stroma-rorqual.md` el commit cambió la viñeta original:

- Antes: “Implementar el componente `session-store`, **que crea contextos derivados por sesión**.”
- Después: “Implementar `session-store`, **con un árbol `Context` aislado por sesión** y transcript
  persistente.”

El mismo commit añadió la coletilla “(después de la interactividad)” al título de la Fase 6 y añadió
D56 al log de desarrollo.

### Impacto

D56 es técnicamente correcto: `Context.derive()` comparte el `Registry` por cadena de prototipos
(`context.ts:166-171`) y `Registry.insert` rechaza un segundo provider para la misma key
(`registry.ts:55-60`). Por lo tanto, dos sesiones no pueden publicar cada una su `session`/`agent`
en el mismo árbol **con el Stroma actual**. Pero el plan pedía `derive()`, y en lugar de registrar
la desviación se reescribió el plan.

Añadido en la revisión 2 — la limitación **no es una decisión de diseño, es un hueco ya planificado
del runtime**:

- `isolate` forma parte del modelo de dependencias diseñado (`stroma-rorqual.md:242`, `812`, `824`)
  y es la salida prevista para la política de un provider por key (`stroma-rorqual.md:375`).
- Está diferido explícitamente a la Fase 8 (`stroma-rorqual.md:1155`).
- El propio docstring del registro lo dice: “los namespaces lógicos (`isolate`) llegarán en una fase
  posterior” (`stroma/packages/core/src/runtime/registry.ts:34-40`).

Sobre la convención: `docs/development-log.md:29` habla de desviaciones **respecto al paper**. Para
el plan no hay una regla escrita equivalente, pero la convención de la línea 29-32 (marcar la
desviación y registrar lo diferido como P8.x) es el espíritu aplicable. Lo que falta no es una idea,
es trabajo de runtime ya previsto que se parcheó a mano en la aplicación.

**Severidad degradada de Alto a Medio (revisión 2).** Es un problema de proceso y de registro, no de
arquitectura, y se corrige sin tocar código. Se mantiene en el documento porque un plan que se
reescribe para coincidir con el código pierde su valor como referencia: la próxima desviación ya no
tendrá contra qué compararse.

### Opciones (a discutir)

- Restaurar la redacción del plan y dejar D56 como desviación explícita, con el camino de vuelta
  (opción C de F1).
- O aceptar la limitación, pero documentarla como deuda P8 y enlazarla desde el plan.

---

## F3 — Modelo de eventos: duplicación y fan-out sincrónico (Medio-Alto)

### Evidencia

`rorqual/src/runs.ts:31-40`:

```ts
const onMessage = session.onMessage((message) => {
  events.publish({ type: "run.message", sessionId, runId: id, message })
  if (message.role === "assistant") {
    for (const call of message.toolCalls ?? []) {
      events.publish({ type: "tool.call", sessionId, runId: id, call })
    }
  } else if (message.role === "tool") {
    events.publish({ type: "tool.result", sessionId, runId: id, message })
  }
})
```

- Un mensaje `tool` se publica como `run.message` **y** como `tool.result`.
- Los `toolCall`s de un assistant se publican dentro de `run.message` **y** como `tool.call`.

`rorqual/src/events.ts:7-15`: `publish` recorre listeners de forma sincrónica, y el `catch {}`
descarta errores sin reportarlos a ningún sitio.

`rorqual/src/sessions.ts:189-192`: `session.append` notifica a los listeners en línea tras
persistir.

### Impacto

1. **Dos fuentes de verdad para el mismo hecho.** Cualquier consumidor (SSE en 5.2, web en 5.3)
   tendrá que deduplicar y decidir a qué evento creer. El test lo fija como comportamiento
   (`rorqual/tests/interactive.test.ts:94-105`), así que el contrato nace ambiguo.
2. **El fan-out sincrónico acopla el agent loop a los observadores.** Hoy son `console.log`; cuando
   el observador sea una conexión SSE lenta o un buffer con backpressure, el loop se bloquea. El
   harness de referencia separa modos de evento (`emit`/`parallel`/`serial`/`waterfall`, ver
   `research/deepseek-harness/docs/event-producer-consumer.md`); aquí no hay semántica declarada.
3. **Errores de observador invisibles.** La intención está documentada, pero no hay contador, evento
   interno ni traza. Un UI que falla silenciosamente es difícil de diagnosticar.
4. **Hoy el síntoma está enmascarado (añadido en la revisión 2).** `printEvent` solo imprime
   `run.message` cuando el rol es `assistant` (`rorqual/src/cli.ts:117-132`), así que un mensaje
   `tool` se ve una sola vez. La duplicación no produce un bug visible en la CLI: produce deuda de
   contrato que aparecerá completa en el primer consumidor que serialice el stream (SSE).

### Opciones (a discutir)

- Elegir **un** canal como canónico: p. ej. `run.message` para transcript y
  `tool.call`/`tool.result` solo para el ciclo de la tool, sin duplicar, o al revés.
- Declarar la semántica de `publish` (sincrónico a propósito para 5.1) y planear el modo no
  bloqueante antes de SSE.
- Re-publicar errores de observador en un evento interno o contarlos.

---

## F4 — Persistencia frágil y sin single-writer (Medio-Alto)

### Evidencia

- `sessions.ts:249-275` `readSessionFile` lanza ante cualquier línea inválida (`269-271`), y también
  si falta la metadata de sesión (`273`).
- `sessions.ts:100-121` `restore()` no aísla el fallo: un solo archivo corrupto aborta el arranque,
  y como el `throw` ocurre **antes** del `try`, el componente nunca llega a publicarse.
- No hay lock, lease ni `fsync`; `appendTextFile` (`sessions.ts:299-301`) usa `Deno.writeFile` con
  `append: true`.
- `listFiles` + `readTextFile` tienen una ventana TOCTOU (si se borra el archivo entre listar y
  leer, `restore` falla).

### Impacto

- **Un `.jsonl` corrupto tumba el harness entero.** Es el peor modo de fallo para datos de usuario.
  `research/deepseek-harness` tiene `packages/core/session/src/repair.ts` y cuarentena; lo mínimo es
  saltar el archivo, publicar un evento/error y seguir. Como además no existe `/delete` (F5), el
  usuario no tiene ninguna vía de escape dentro de la aplicación: solo editar o borrar archivos a
  mano.
- **Las dos mitades se combinan (añadido en la revisión 2).** No hay single-writer _ni_ fsync, y el
  arranque falla en bloque. Un `kill` durante un append, o el interleave de dos procesos sobre el
  mismo directorio, producen exactamente la línea inválida que hoy impide arrancar. Es decir: el
  fallo no requiere corrupción externa del disco, lo puede fabricar el propio sistema de escritura.
  Probabilidad media, impacto total → severidad efectiva Medio-Alto.
- **Dos procesos sobre el mismo directorio intercalan escrituras.** No es un problema de 5.1 en
  aislamiento, pero sí lo será con el servidor de 5.2. Debería registrarse como deuda P8 con el
  patrón de referencia
  (`research/deepseek-harness/packages/session/session-persistence-jsonl/src/lease.ts`, generaciones
  inmutables).
- El manejo de línea parcial por ausencia de salto final (`sessions.ts:255-256`) es correcto; no
  hace falta cambiarlo.

---

## F5 — Contratos y locks (Medio)

### Evidencia e impacto

- **`SessionStore.remove` esquiva el lock.** `runManager.removeSession` (`runs.ts:80-90`) rechaza
  borrar una sesión activa, pero `SessionStore.remove` (`sessions.ts:152-161`) es público y puede
  desmantelar el árbol (incluido su `Context`) bajo un agente en ejecución. El lock vive en el
  manager y no en el dueño de las sesiones; cualquier componente con `sessionStore` puede
  saltárselo.
- **Borrado no transaccional.** `remove` borra el archivo antes de `managed.dispose()`
  (`sessions.ts:156-158`); si el dispose falla, el archivo ya no está.
- **`removeSession` no es alcanzable desde la CLI** (no existe `/delete`): es API usada solo por
  tests. O se expone o se justifica en el contrato.
- **`run.failed` se traga el error.** Devuelve `RunResult` en lugar de rechazar (`runs.ts:53-61`), y
  la CLI nunca hace `await run.done` (`cli.ts:99-103`), así que un fallo solo se percibe si el
  evento llega, el suscriptor sigue suscrito y la sesión que falló sigue siendo la seleccionada.
- **Asimetría de recuperación.** `session.created` se publica en `create` (`sessions.ts:138`) pero
  no en `restore`; no hay evento para sesiones recuperadas.
- **Validación de transcript incompleta.** `isMessage` (`sessions.ts:277-281`) no valida
  `toolCalls`/`toolCallId`; un transcript restaurado malformado llegaría tal cual a
  `toOpenAiMessage` (`providers.ts:120`). Riesgo bajo, pero es un borde de datos durables.

### Resolución aprobada (R6)

Los tres primeros bullets se resuelven moviendo la autoridad del borrado al dueño de las sesiones:
máquina de estados `idle | running | removing` con leases (`SessionRuns.acquire`/`release`),
`RunManager.removeSession` y el `Set deleting` desaparecen, el borrado pasa a ser transaccional
mediante una tumba por `rename`, y la CLI gana `/delete`. El diseño completo está en «Detalle de las
decisiones aprobadas (R2 y R6)».

---

## F6 — Cobertura de tests (Medio)

Los 5 tests validan aislamiento, eventos, correlación de tool calls, cancelación, restauración y
comandos locales. **No** cubren:

- El camino real de la CLI: enviar mensaje → `runManager.start` → impresión de eventos → `/cancel`
  durante la llamada. El test de CLI (`tests/interactive.test.ts:139-162`) solo ejecuta comandos y
  nunca envía texto ni observa eventos en vuelo.
- El evento `run.failed` (no aparece en ningún test).
- Recarga de providers ni la sequía de F1 (punto 4).
- Un `.jsonl` corrupto (F4, punto 1).
- El borrado **directo** por `SessionStore.remove` (el camino que hoy esquiva el lock, F5). El
  rechazo y el éxito de `runManager.removeSession` sí están cubiertos
  (`tests/interactive.test.ts:58-62` y `:133`); la revisión 1 daba el camino exitoso por ausente —
  corregido en la revisión 2.
- La coherencia entre `ManagedSession.tools` y el toolset que el agente ejecuta (F1.6, añadido en la
  revisión 2), como guarda de regresión para la Fase 6.

Para una fase cuyo objetivo declarado es “harness interactivo local”, el test que falta es
justamente el de interacción de mensajes. Y para el plan de cambios de las secciones finales, estos
tests son la red de seguridad: sin ellos, refactorizar F1 es refactorizar a ciegas.

---

## F7 — Detalles menores (Bajo)

- ~~`examples/cli.ts:12-13`: los permisos declaran `--allow-read=.rorqual/sessions` y
  `--allow-write=.rorqual/sessions`, pero `Deno.mkdir(".rorqual/sessions", { recursive: true })`
  puede requerir permiso de escritura sobre `.rorqual` en un checkout limpio.~~ **Descartado en la
  revisión 2.** Verificado con Deno 2.9.6: `Deno.mkdir(".rorqual/sessions", {
  recursive: true })`
  sobre un directorio inexistente **funciona** con solo `--allow-write=.rorqual/sessions` (sin
  permiso sobre `.rorqual`), y falla sin ningún permiso de escritura. El comando documentado en
  `examples/cli.ts:12-13` es correcto tal como está.
- `cli.ts:117-132` `printEvent` imprime el contenido de `tool.result` sin truncar.
- `cli.ts:20` instala un `ctx.effect` dentro de `run()`; si `run()` se invocara más de una vez sin
  pasar por el `finally`, se acumularían efectos. Hoy no ocurre.
- `sessions.ts:91` la normalización de `directory` es opaca para directorios con `//`.

---

## Comparación con `research/deepseek-harness`

Alineado: componentes con `inject`/`provide`, teardown por fiber, cancelación por `AbortController`,
separación transporte/harness.

| Tema               | Rorqual 5.1                 | deepseek-harness                                       |
| ------------------ | --------------------------- | ------------------------------------------------------ |
| Composición sesión | hardcodeada en `#build`     | plugins montados por scope/preset                      |
| Aislamiento        | árbol raíz nuevo por sesión | `createScope` + `ScopedLayers` (`packages/core/scope`) |
| Apertura de sesión | eager en `restore`          | lazy, con benchmark propio (`benchmarks/session-open`) |
| Persistencia       | JSONL plano append-only     | generaciones inmutables + lease + migraciones + repair |
| Eventos            | bus único sincrónico        | modos `emit`/`parallel`/`serial`/`waterfall` y scopes  |
| Contratos          | sesión como servicio global | Agent/Session explícitos; no se ensanchan interfaces   |

No se propone copiar esa madurez. Sí reconocer que el patrón de scope es exactamente lo que Stroma
difiere a Fase 8, y que D56 lo está parcheando a mano.

---

## Preguntas abiertas para la discusión

1. ¿Aceptamos el árbol raíz por sesión como diseño de la 5.x, o adelantamos parte del aislamiento
   por scope de Fase 8?
2. ¿La composición de sesión debe ser una factory inyectable (opción B de F1) o un componente de
   sesión configurable por el loader? → **Respondida por R2 (aprobada):** componente(s) por
   configuración, sin factory y sin key de servicio.
3. ¿Un único canal de eventos canónico o canales separados transcript/tool, sin duplicación?
4. ¿`publish` debe seguir siendo sincrónico en 5.1, o conviene fijar ya un modo no bloqueante
   pensando en SSE?
5. ¿`SessionStore.remove` sale del contrato público y queda solo en `RunManager`, o el lock se mueve
   al store? → **Respondida por R6 (aprobada):** el lease se mueve al store; `remove` sigue siendo
   público y seguro; `RunManager.removeSession` desaparece.
6. ¿Cuál es la política ante un `.jsonl` corrupto: cuarentena, reparación o fallo ruidoso pero
   aislado?
7. ¿Registramos el single-writer como deuda P8 explícita antes de 5.2?
8. ¿`SessionStore.get` se mantiene sincrónico (y con él la construcción eager), o se parte en
   `list()` para metadata y `open(id)` asíncrono?
9. ¿`ManagedSession.tools` pasa a exponer el toolset real de la sesión, o se elimina del contrato?
10. ¿Se congela el contrato de eventos antes de abrir 5.2, y la refactorización de composición puede
    esperar a la Fase 6?

---

## Opciones de corrección (para decidir, no para ejecutar)

| Opción | Alcance                                                                   | Coste    | Desbloquea Fase 6 | Riesgo |
| ------ | ------------------------------------------------------------------------- | -------- | ----------------- | ------ |
| 0      | Solo documental: restaurar el plan, D56 como desviación, deuda P8         | Muy bajo | No                | Nulo   |
| 1      | Hardening: cuarentena, tests faltantes, fix de locks                      | Bajo     | Parcial           | Bajo   |
| 2      | Factory de composición + lazy build + event contract unificado (F1-B, F3) | Medio    | Sí                | Medio  |
| 3      | Aislamiento por scope en Stroma (F1-C) + persistencia con lease           | Alto     | Sí, de raíz       | Alto   |

Sugerencia de secuencia de la revisión 1: **Opción 1 ahora** (cierra fragilidades y documenta) y
**Opción 2 antes de abrir 5.2**, porque el servidor HTTP/SSE heredará el contrato de eventos y la
concurrencia del `sessionStore`.

**Matiz de la revisión 2.** La Opción 2 contiene dos entregables con dependientes distintos, y
conviene no tratarlos como un bloque:

- El **contrato de eventos** (F3) sí bloquea 5.2: SSE serializa ese contrato, y cambiarlo después
  obliga a versionar el stream.
- La **composición por configuración + lazy** (F1/R2) bloquea la Fase 6 y el arranque con muchas
  sesiones, pero puede ir en paralelo a 5.2 sin contaminarla.

Secuencia propuesta: **etapas 0 y 1** primero (documentar y tender la red de tests); **etapa 4**
(contrato de eventos) antes de abrir 5.2; **etapas 2, 3, 5 y 6** antes de la Fase 6.

Dependencia adicional: R6 (aprobada) debe estar implementada **antes** del `DELETE /sessions/:id` de
5.2, aunque no bloquee el resto de la fase.

---

## Decisiones a tomar (R1–R10)

Cada decisión lleva recomendación explícita y su estado. **R1–R10 están aprobadas** (2026-09-28); R2
y R6 se detallan en la sección siguiente.

| #   | Estado       | Decisión                          | Opciones                                                                    | Recomendación                                                                                                                                                          | Bloquea 5.2                        |
| --- | ------------ | --------------------------------- | --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| R1  | **Aprobada** | Modelo de sesión en 5.x           | A/B (árbol propio) vs C (scope de Fase 8)                                   | A/B ahora; C queda en Fase 8 con deuda P8 registrada                                                                                                                   | No                                 |
| R2  | **Aprobada** | Forma de la composición de sesión | factory inyectable vs componente(s) de sesión por configuración             | `composition?: Component \| readonly Component[]` montado con `ctx.use(c, { id, createdAt })`; el store publica `session`; sin key de servicio nueva                   | No                                 |
| R3  | **Aprobada** | Contrato de apertura de sesión    | `get` sincrónico (eager) vs `list`/`open` (lazy)                            | `list()` metadata + `open(id)` asíncrono con caché de árboles construidos                                                                                              | No                                 |
| R4  | **Aprobada** | Canal de eventos                  | `run.message` canónico + tool.* derivados vs canales separados sin duplicar | `run.message` canónico del transcript; el ciclo de las tools se deriva de los mensajes `assistant`/`tool` (refinado en la etapa 4: los eventos `tool.*` se eliminaron) | **Sí**                             |
| R5  | **Aprobada** | Semántica de `publish`            | sincrónico declarado vs cola no bloqueante                                  | Sincrónico declarado en 5.1; abrir P8 para backpressure antes de SSE                                                                                                   | **Sí** (declarar)                  |
| R6  | **Aprobada** | Propiedad del borrado y locks     | guard en el manager vs guard en el dueño de las sesiones                    | Máquina `idle/running/removing` con leases en el store; `RunManager.removeSession` se elimina; tumba por `rename`; `/delete` en la CLI                                 | No, pero antes del `DELETE` de 5.2 |
| R7  | **Aprobada** | Política ante `.jsonl` corrupto   | cuarentena vs reparación vs fallo aislado                                   | Cuarentena: renombrar, publicar `session.corrupt`, seguir arrancando; validar `toolCalls`/`toolCallId`                                                                 | No                                 |
| R8  | **Aprobada** | Single-writer                     | registrarlo como deuda vs resolverlo ya                                     | Registrarlo como P8.x (lease + generaciones inmutables); resolverlo con el servidor de 5.2 si es multiproceso                                                          | No                                 |
| R9  | **Aprobada** | Registro de D56                   | restaurar el plan vs aceptar la redacción nueva                             | Restaurar la viñeta, D56 como desviación con camino de vuelta, P8.x para `isolate`                                                                                     | No                                 |
| R10 | **Aprobada** | `ManagedSession.tools`            | toolset real de la sesión vs eliminarlo del contrato                        | Exponer el toolset con el que la sesión realmente ejecuta, y un test que falle si divergen                                                                             | No                                 |

## Detalle de las decisiones aprobadas (R2 y R6)

### R2 — Composición de sesión por configuración

**Frontera.** El store deja de decidir _qué es_ una sesión; sigue siendo dueño de los árboles, del
journal y del ciclo de vida.

| Responsabilidad                                         | Hoy                      | Después de R2                                   |
| ------------------------------------------------------- | ------------------------ | ----------------------------------------------- |
| Árbol `Context` por sesión                              | store                    | store                                           |
| Journal JSONL                                           | store                    | store                                           |
| Servicio `session` (transcript durable)                 | store, componente inline | store, publicado en la raíz del árbol           |
| Deps compartidas (`llm`, `tools`)                       | store, hardcodeadas      | store, publicadas en el árbol                   |
| Qué es la sesión (`agent` hoy; `fs`/`approval` después) | hardcodeado en `#build`  | opción `composition` de `sessionStoreComponent` |

Forma aprobada:

```ts
export interface SessionStoreOptions {
  readonly directory?: string
  // ...
  /** Lo que la sesión *es*. Debe publicar `agent`. Por defecto: [agentComponent()]. */
  readonly composition?: Component | readonly Component[]
}

// #build(id, createdAt, initialMessages)
const ctx = Context.create()
ctx.provide("session", persistentSession) // efecto de la raíz del árbol
await Promise.all([
  ctx.use(llmProvider(this.#llm)).await(),
  ctx.use(toolsProvider(this.#toolDefinitions())).await(),
])
const fibers = toList(composition).map((component) => ctx.use(component, { id, createdAt }))
await Promise.all(fibers.map((fiber) => fiber.await()))
if (!ctx.get("agent", true)) throw new Error("La composición de sesión no publicó 'agent'")
```

Fundamento, verificado en el runtime:

1. `ctx.use(component, config)` ya existe (`context.ts:92-103`) y `config` llega como segundo
   argumento de `apply` (`component.ts:12-15`). El único dato per-sesión es `{ id, createdAt }`.
2. Un `Component` es un descriptor sin estado: el estado vive en el closure de `apply`, que se
   ejecuta por fiber (`fiber.ts`: `component.apply(this.#ctx, this.config)`). Montar la misma
   instancia en N árboles es seguro.
3. `ctx.provide` sobre la raíz del árbol es legal: la autorización de `provide` solo se exige cuando
   la fiber tiene componente, así que desaparece el componente inline actual.
4. La puerta al loader queda abierta sin tocar el store: `normalizeComponent`
   (`normalize-component.ts:19-29`) convierte módulo→`Component` en el borde.

Alternativas descartadas: key de servicio `sessionFactory` (dependencia extra → otro disparador del
rebuild de F1.4); factory `(ctx, id) => Component[]` (duplica lo que `config` resuelve y no es
serializable, cierra la puerta del loader); loader ya (posee un subárbol, no monta N; sería
adelantar la Fase 7).

Lo que R2 **no** resuelve: el store sigue inyectando `llm`/`tools` y por tanto sigue recargándose
cuando cambian. Con lazy (R3) el coste se limita a las sesiones vivas y el rebuild pasa a ser
deseable: la sesión debe ver el LLM vigente. El aborto de runs en esa recarga ya está cubierto por
D44 (`runs.ts:93-99`).

_Cierre:_ añadir `fs`/`approval` en Fase 6 no toca `sessions.ts`, y un test monta una composición
con un agente falso sin usar `agentComponent`.

### R6 — La autoridad del borrado vive en el dueño de las sesiones

**Problema.** Hoy hay dos estructuras para el mismo hecho (`active` y `deleting` en el manager) y un
`remove` público sin guard en el store. Sacar `remove` del contrato público —recomendación de la
revisión 1— es peor: el `DELETE /sessions/:id` de 5.2 (`stroma-rorqual.md:1110`) obligaría al
transporte HTTP a inyectar `runManager` solo para borrar, y cada borrador futuro (una tool de
mantenimiento, un TTL, `/delete` en la CLI) repetiría el problema.

**Diseño aprobado.**

```ts
export type SessionStatus = "missing" | "idle" | "running" | "removing"
export interface SessionLease {
  release(): void // idempotente
}
export interface SessionRuns {
  /** Derecho exclusivo de ejecución. Lanza si la sesión está ocupada o en borrado. */
  acquire(sessionId: string): SessionLease
  status(sessionId: string): SessionStatus
}
```

`acquire` y la transición a `removing` son **síncronos**: no hay ventana TOCTOU entre comprobar y
actuar. `SessionRuns` se publica como key propia para no ensanchar `SessionStore`, que queda como
contrato de consulta/CRUD.

Desaparecen `RunManager.removeSession`, el `Set deleting` y el doble chequeo. Queda `active` como
índice de handles para `cancel`/`active(id)`, con la regla explícita de que la autoridad es el
lease. `cancel` no toca el lease: se libera cuando `done` se asienta, antes de que el store se
descargue.

**Borrado transaccional.** `dispose`-antes-de-`unlink` no alcanza: si el unlink falla, la sesión
revive al reiniciar; si el dispose falla, se perdió el archivo. Secuencia: `rename` atómico a
`<id>.jsonl.deleting` → `dispose` → `unlink` de la tumba; el arranque ignora y limpia `.deleting`.
Es el mismo mecanismo que F4 necesita para `.corrupt`, así que se diseñan juntos.

**Bordes.** Un stream SSE abierto no es un run y no toma lease (queda como P8: lease de lectura
explícito). La recarga del manager libera los leases vía `done` antes de que el store se descargue
(D44).

_Cierre:_ ningún camino puede borrar una sesión en ejecución, y el `DELETE` de 5.2 y el `/delete` de
la CLI llaman a `sessionStore.remove` sin conocer el manager.

---

## Cambios a realizar (etapas 0–6)

Ordenados para minimizar riesgo. Cada etapa declara su alcance y su criterio de cierre.

**Estado de ejecución (2026-09-28):** etapas 0–6 **aplicadas**. El plan de corrección está cerrado;
lo que queda abierto es la deuda P8.4–P8.7.

**Etapa 0 — Documental (coste: muy bajo). ✅ Aplicada.** Restaurar la viñeta original de la Fase 5.1
en `stroma-rorqual.md`; convertir D56 en decisión abierta con la desviación y su camino de vuelta
(opción C de F1); registrar en la deuda P8: `isolate`/namespaces lógicos, single-writer/lease,
backpressure de eventos y modos de evento del harness de referencia. Regla de proceso nueva: los
cambios de plan no viajan en el mismo commit que la implementación que los motivó. _Cierre:_ el plan
dice lo que se quiso hacer y el log dice por qué no se pudo hacer todavía.

**Etapa 1 — Red de tests (coste: bajo-medio). ✅ Aplicada.** Añadida a
`rorqual/tests/interactive.test.ts`: (a) camino real de la CLI — enviar texto, observar eventos en
vuelo y cancelar durante la llamada; (b) `run.failed`; (c) `.jsonl` corrupto que no debe impedir el
arranque; (d) borrado directo por `SessionStore.remove` sobre una sesión activa, imposible tras la
Etapa 3; (e) coherencia entre el toolset que expone la sesión y el que el agente pasa al LLM.
_Cierre:_ (a), (b) y (e) pasan y fijan comportamiento vigente; el rojo de (c) y (d) se verificó
desactivando su `ignore` (evidencia en el Anexo A).

**Desviación registrada en la Etapa 1.** El criterio original pedía que (c) y (d) quedaran en rojo,
pero eso mantendría el repositorio sin arranque verde durante las etapas 2 y 3. Se implementaron con
`ignore: true` y el motivo escrito al lado, de modo que el rojo queda como evidencia verificada y no
como estado permanente del conjunto de tests.

**Etapa 2 — Robustez de persistencia (coste: medio). ✅ Aplicada.** Cuarentena de archivos corruptos
(`rename` a `<id>.jsonl.corrupt`) con evento `session.corrupt` y arranque que no aborta; cierre de
la ventana TOCTOU (`listFiles` → `readTextFile`) haciendo que el puerto devuelva `undefined` cuando
el archivo no existe; validación completa de `isMessage` (`toolCalls`, `toolCallId`). _Cierre:_ un
`.jsonl` corrupto ya no impide arrancar y la sesión dañada queda visible en cuarentena.

**Añadido durante la Etapa 2.** Para que la cuarentena sea visible se añadió
`SessionStore.quarantined()` —consulta de solo lectura, no ensancha el rol de CRUD del contrato— y
un aviso al arrancar la CLI: un evento publicado durante `restore()` no lo ve todavía ningún
suscriptor. La validación de coherencia de protocolo (por ejemplo, exigir `toolCallId` en un mensaje
`tool`) se dejó fuera a propósito: apartar una sesión entera por eso sería desproporcionado y el
proveedor lo rechaza de forma visible.

**Etapa 3 — Locks, borrado y contratos (coste: medio). ✅ Aplicada.** R6 implementado:
`SessionStatus`, `SessionLease` y `SessionRuns.acquire/status` en el store; `remove` con guard
síncrono y borrado transaccional por tumba (`<id>.jsonl.deleting` → `dispose` → `unlink`, con vuelta
atrás si el `dispose` falla y limpieza de tumbas huérfanas al arrancar); `runManager` adquiere el
lease y perdió `removeSession` y el `Set deleting`; `/delete <id>` en la CLI; visibilidad de
`run.failed` vía `run.done` cuando el evento se pierde; evento `session.restored` para sesiones
recuperadas. En la misma pasada, los menores de F7: truncado de `tool.result`, normalización de
`directory` y `ctx.effect` fuera de `run()`. _Cierre:_ ningún camino puede borrar una sesión en
ejecución; `DELETE` y `/delete` no conocen el manager; un fallo de run es observable desde la CLI
aunque el evento se pierda.

**Nota sobre `session.restored`.** El evento se publica por simetría con `session.created`, pero hoy
ningún suscriptor puede verlo: la recuperación ocurre durante la composición del store y los
transportes se montan después. Su observabilidad real depende del buffer de eventos de P8.6; lo que
sí es visible desde ya es `quarantined()` y el aviso de arranque de la CLI.

**Etapa 4 — Contrato de eventos (coste: medio). ✅ Aplicada. — bloquea 5.2** `run.message` queda
como único canal canónico del transcript; los eventos `tool.call` y `tool.result` **se eliminaron**
(ver refinamiento de R4 más abajo); semántica de `publish` declarada en `contracts.ts` como
sincrónica, con el modo no bloqueante en P8.6; fallos de observador contados en
`HarnessEvents.observerErrors()` y ofrecidos a un hook opcional `eventsComponent({ onError })`.
_Cierre:_ el test de eventos ya no conoce ninguna duplicación y el contrato está escrito antes de
que SSE lo serialice.

**Refinamiento de R4 durante la Etapa 4.** La decisión aprobada hablaba de conservar
`tool.call`/`tool.result` como vistas sin payload. Al implementarlo quedó claro que, con el
contenido viviendo en `run.message`, ningún consumidor real las usaría: la CLI lee las llamadas del
mensaje `assistant` y el resultado del mensaje `tool`, así que los eventos habrían sido ceremonia y
habrían mantenido vivo el hecho duplicado que F3 señalaba. Se eliminaron, y el ciclo de una tool se
deriva de los roles: un mensaje `assistant` con `toolCalls` abre llamadas y un mensaje `tool` con
`toolCallId` las cierra.

**Etapa 5 — Composición por configuración + lazy (coste: medio-alto). ✅ Aplicada. — antes de Fase
6** R2 implementado (`composition?: Component | readonly Component[]` montado con
`ctx.use(c, config)` y `session` publicado por el store) y R3 (`list()` metadata + `open(id)` con
caché de árboles; `get` sincrónico eliminado). `RunManager.start` pasó a ser asíncrono y es quien
abre la sesión, así que los transportes no conocen la frontera lazy. `ManagedSession.tools` es ahora
el mismo ToolSet que resuelve el agente (R10). _Cierre:_ añadir una capacidad de Fase 6 (`fs`,
`approval`) no toca `sessions.ts`; abrir el CLI con N sesiones no construye N árboles; una
composición de prueba con agente falso funciona sin `agentComponent`.

**Hallazgo de runtime durante la Etapa 5.** Montar la composición en el mismo lote que sus
dependencias deja al agente inactivo: una fiber no se activa hasta que sus `inject` están
disponibles, y `Fiber.await()` no espera a una fiber que todavía no puede activarse, así que
devuelve de inmediato y `ctx.get("agent")` queda en `undefined`. La solución es montar y esperar
primero las dependencias compartidas y el transcript, y después la composición **en orden de
declaración**, de modo que cada componente pueda depender de los anteriores.

**Etapa 6 — Deuda P8 (coste: bajo). ✅ Aplicada.** Deuda registrada y enlazada desde el plan:
`isolate` (**P8.4**), single-writer con lease y generaciones inmutables (**P8.5**), backpressure,
buffer de arranque y modos de evento (**P8.6**), y lease de lectura para streams (**P8.7**). Los
enlaces viven en la Fase 5.1, la Fase 5.2 y la Fase 8 de `stroma-rorqual.md`. _Cierre:_ cada
diferimiento tiene identificador y camino de vuelta.

**Añadido durante la Etapa 6.** Las verificaciones contra el sistema de archivos real que se venían
haciendo a mano en las etapas 2, 3 y 5 se consolidaron en `examples/session-store.ts`, ejecutable
con `deno task smoke:store`. Cubre persistencia, cuarentena, tumba huérfana, apertura bajo demanda y
borrado con y sin ejecución activa, sin ampliar los permisos de `deno test`.

### Resumen de cambios por archivo

| Archivo                             | Cambio                                                                                                                                                                                             | Etapa      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `stroma-rorqual.md`                 | Viñeta de la Fase 5.1 restaurada; Fase 6 sin la coletilla; referencias a la deuda P8                                                                                                               | 0          |
| `docs/development-log.md`           | D56 como desviación con camino de vuelta; decisiones de composición (R2) y leases (R6); entradas P8.x                                                                                              | 0, 6       |
| `rorqual/tests/interactive.test.ts` | Cinco tests nuevos: CLI real, `run.failed`, corrupción, borrado directo y coherencia de tools                                                                                                      | 1          |
| `rorqual/src/sessions.ts`           | Cuarentena + TOCTOU + `isMessage`; máquina de estados y leases; borrado transaccional; `composition`; `list`/`open` lazy                                                                           | 2, 3, 5    |
| `rorqual/src/contracts.ts`          | `session.corrupt` y `QuarantinedSession`; `SessionStatus`/`SessionLease`/`SessionRuns`; quitar `removeSession`; eventos sin duplicación y semántica de `publish`; `SessionStore` con `list`/`open` | 2, 3, 4, 5 |
| `rorqual/src/runs.ts`               | Adquiere y libera el lease; sin `deleting` ni `removeSession`; mensajes por un solo canal                                                                                                          | 3, 4       |
| `rorqual/src/events.ts`             | Semántica de `publish` declarada; errores de observador contados o republicados                                                                                                                    | 4          |
| `rorqual/src/cli.ts`                | `/delete`; `printEvent` con truncado de `tool.result`; `run.failed` observable; `/help` actualizado                                                                                                | 3          |
| `rorqual/mod.ts`                    | Exportar los tipos nuevos y, si aplica, la composición por defecto                                                                                                                                 | 2, 3, 5    |
| `examples/cli.ts`                   | Composición explícita (opcional); sin permisos nuevos                                                                                                                                              | 5          |
| `examples/session-store.ts`         | Smoke opt-in contra el sistema de archivos real (`deno task smoke:store`)                                                                                                                          | 6          |

---

## Anexo A — Validación ejecutada

```
deno test            → 115 passed | 0 failed
deno lint            → Checked 52 files (sin errores)
deno task check      → deno check stroma/packages/core/mod.ts rorqual/mod.ts (sin errores)
deno fmt --check     → Checked 56 files (sin errores)
```

Verificación adicional de la revisión 2:

```
deno test (re-ejecutado)                        → 115 passed | 0 failed (exit 0)
deno fmt --check (incluido este documento)      → Checked 57 files (sin errores)
Deno 2.9.6, directorio limpio, solo --allow-write=.rorqual/sessions:
  Deno.mkdir(".rorqual/sessions", { recursive: true })  → OK   (F7.1 descartado)
  sin permiso de escritura                              → falla (comportamiento esperado)
Verificación en runtime de los acoplamientos citados:
  context.ts:68-78 (Registry por árbol), registry.ts:55-60 (un provider por key),
  fiber.ts:347-354 y 390-407 (notificación a consumidores y recálculo de epoch)
  loader/normalize-component.ts:5-6,19-29 (ComponentFactory disponible)
```

Los tests verdes no contradicen los hallazgos: confirman que el camino feliz funciona, no que la
arquitectura escale ni que los bordes estén cubiertos.

Ejecución de la Etapa 1 (2026-09-28):

```
deno test  → 118 passed | 0 failed | 2 ignored (tres repeticiones idénticas, exit 0)
Rojo verificado desactivando el `ignore` de las dos pruebas pendientes:
  (c) .jsonl corrupto           → StromaError: cannot access undeclared key: sessionStore
  (d) SessionStore.remove       → AssertionError: Expected function to reject
```

Ejecución de la Etapa 2 (2026-09-28):

```
deno test        → 121 passed | 0 failed | 1 ignored (exit 0); la prueba (c) quedó activa y verde
Contra el adapter Deno real (no solo el filesystem en memoria):
  archivo ilegible               → movido a broken.jsonl.corrupt, evento session.corrupt, arranque OK
  prefijo válido + cola truncada → sesión recuperada sin cuarentena (caso real de un kill)
  archivo ausente entre listar y leer → se omite sin cuarentena ni error
```

Ejecución de la Etapa 3 (2026-09-28):

```
deno test → 125 passed | 0 failed | 0 ignored (exit 0); la prueba (d) quedó activa y verde
Contra el adapter Deno real:
  crear y borrar una sesión → sin rastro del .jsonl ni de la tumba; status pasa a "missing"
  tumba .deleting huérfana  → limpiada al arrancar; la sesión no reaparece
  borrado con run activo    → rechazado por el guard del store (antes lo permitía)
```

Ejecución de la Etapa 4 (2026-09-28):

```
deno test → 127 passed | 0 failed | 0 ignored (exit 0)
Contrato verificado por test:
  un mensaje con tool calls → 4 run.message (user, assistant, tool, assistant) y ningún evento tool.*
  observador que lanza     → la ejecución termina igual y observerErrors() lo cuenta
  CLI                      → imprime llamada y resultado leídos del transcript
```

Ejecución de la Etapa 5 (2026-09-28):

```
deno test → 129 passed | 0 failed | 0 ignored (exit 0)
Contra el adapter Deno real, con 3 sesiones en disco y una composición de prueba:
  tras el arranque            → 3 sesiones listadas y 0 árboles montados
  primer run                  → 1 árbol; abrir de nuevo la misma sesión no monta otro
  composición sin 'agent'     → create() falla con "Session composition did not provide 'agent'"
  open() de un id inexistente → undefined
```

Ejecución de la Etapa 6 (2026-09-28):

```
deno test        → 129 passed | 0 failed | 0 ignored (exit 0)
deno task smoke:store → 9 comprobaciones ok contra el sistema de archivos real (exit 0)
Enlaces añadidos: Fase 5.1 (P8.4, P8.5), Fase 5.2 (P8.6, P8.7) y Fase 8 (P8.4) de stroma-rorqual.md
```

## Anexo B — Referencias de código citadas

| Hallazgo    | Ubicación                                                                                                                                                                                                                                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1          | `rorqual/src/sessions.ts:52,65,100-121,179-231,233-238`; `rorqual/src/contracts.ts:66-71`; `stroma/packages/core/src/runtime/context.ts:68-78`; `stroma/packages/core/src/runtime/registry.ts:55-60`; `stroma/packages/core/src/runtime/fiber.ts:347-354,390-407`                                                                     |
| F2          | `stroma-rorqual.md:1093,242,375,812,824,1155`; `docs/development-log.md:29-32,798-804`; `stroma/packages/core/src/runtime/registry.ts:34-40`                                                                                                                                                                                          |
| F3          | `rorqual/src/runs.ts:31-40`; `rorqual/src/events.ts:7-15`; `rorqual/src/sessions.ts:189-192`; `rorqual/src/cli.ts:117-132`                                                                                                                                                                                                            |
| F4          | `rorqual/src/sessions.ts:100-121,249-275,299-301`                                                                                                                                                                                                                                                                                     |
| F5          | `rorqual/src/sessions.ts:138,152-161,277-281`; `rorqual/src/runs.ts:53-61,80-90`; `rorqual/src/cli.ts:99-103`; `rorqual/src/providers.ts:120`                                                                                                                                                                                         |
| F6          | `rorqual/tests/interactive.test.ts:94-105,139-162`                                                                                                                                                                                                                                                                                    |
| F7          | `rorqual/src/cli.ts:20,117-132`; `rorqual/src/sessions.ts:91`                                                                                                                                                                                                                                                                         |
| Comparación | `research/deepseek-harness/packages/core/scope/src/index.ts`; `research/deepseek-harness/docs/event-producer-consumer.md`; `research/deepseek-harness/packages/core/session/src/repair.ts`; `research/deepseek-harness/packages/session/session-persistence-jsonl/src/lease.ts`; `research/deepseek-harness/benchmarks/session-open/` |

## Anexo C — Cambios respecto a la revisión 1

| #  | Cambio                                                                                                                                                                         | Motivo                                                                                                                                                     |
| -- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | F7.1 (permisos de `examples/cli.ts`) descartado y tachado                                                                                                                      | Verificado empíricamente con Deno 2.9.6: el comando documentado funciona                                                                                   |
| 2  | F2 degradado de Alto a Medio (proceso)                                                                                                                                         | Es registro, no arquitectura; se corrige sin tocar código                                                                                                  |
| 3  | F4 elevado a Medio-Alto en impacto                                                                                                                                             | Sin single-writer ni fsync, el propio sistema de escritura puede fabricar la línea inválida que bloquea el arranque                                        |
| 4  | Cita corregida: “Registry por árbol” `context.ts:134` → `context.ts:68-78`                                                                                                     | La línea 134 era `Context.get`; el registro se crea en 68-78                                                                                               |
| 5  | Cita corregida: normalización de `directory` `sessions.ts:160-167` → `sessions.ts:91`                                                                                          | 160-167 era `dispose`                                                                                                                                      |
| 6  | Citas corregidas: `isMessage` 285-289 → 277-281; `session.created` 136 → 138; `remove` 152-168 → 152-161; `printEvent` 117-138 → 117-132                                       | Verificación línea a línea                                                                                                                                 |
| 7  | F1 punto 3 ampliado con la causa próxima (contrato sincrónico de `get`)                                                                                                        | Explica por qué el eager no es un descuido y qué cuesta hacerlo lazy                                                                                       |
| 8  | F1 punto 6 nuevo: divergencia `ManagedSession.tools` vs toolset del agente                                                                                                     | Evidencia adicional para el snapshot de tools (F1.5) y para F6                                                                                             |
| 9  | F3 punto 4 nuevo: la CLI enmascara la duplicación                                                                                                                              | Explica por qué la duplicación no produce bug visible todavía                                                                                              |
| 10 | F1 opción B precisada: factory como configuración (no como key) y `ComponentFactory` ya disponible                                                                             | Evita introducir una dependencia más que dispare el rebuild del punto 4                                                                                    |
| 11 | Sección nueva: Decisiones a tomar (R1–R10)                                                                                                                                     | Respuestas propuestas a las preguntas abiertas                                                                                                             |
| 12 | Sección nueva: Cambios a realizar (etapas 0–6)                                                                                                                                 | Plan ordenado con criterios de cierre                                                                                                                      |
| 13 | Matiz a la secuencia: separar contrato de eventos (bloquea 5.2) de composición por configuración (antes de Fase 6)                                                             | Tienen dependientes distintos y no necesitan ir juntos                                                                                                     |
| 14 | Anexo A ampliado con la verificación de la revisión 2                                                                                                                          | Trazabilidad de lo comprobado                                                                                                                              |
| 15 | F6 corregido: el camino exitoso de `runManager.removeSession` **sí** estaba cubierto (`interactive.test.ts:133`); lo que falta es el borrado directo por `SessionStore.remove` | Verificación línea a línea del test de restauración                                                                                                        |
| 16 | Etapa 1 precisada en consecuencia: (d) pasa a ser “borrado directo” y (e) pasa a ser guarda de regresión, no test rojo                                                         | La revisión 1 daba por ausente un test que ya existía                                                                                                      |
| 17 | **R2 aprobada** y detallada: composición por configuración con `ctx.use(c, { id, createdAt })`, `session` publicado por el store y sin key de servicio nueva                   | Decisión del 2026-09-28; descarta la factory de la recomendación inicial                                                                                   |
| 18 | **R6 aprobada** y detallada: reemplaza la recomendación de la revisión 1 (sacar `remove` del contrato) por leases en el dueño de las sesiones, tumba por `rename` y `/delete`  | El `DELETE` de 5.2 convertiría al manager en cuello de botella de todo borrado futuro                                                                      |
| 19 | Etapas 2, 3 y 5 reescritas para incorporar R2/R6 (cuarentena y tumba, máquina de estados, composición configurable) y añadido el resumen de cambios por archivo                | El plan debe reflejar las decisiones aprobadas                                                                                                             |
| 20 | Preguntas abiertas 2 y 5 marcadas como respondidas; F1-B y F5 con su resolución aprobada                                                                                       | Trazabilidad decisión → hallazgo                                                                                                                           |
| 21 | Etapa 2 ejecutada con un añadido sobre el plan: `SessionStore.quarantined()` y aviso al arrancar la CLI, para que la cuarentena sea visible en vez de silenciosa               | Un evento publicado durante `restore()` no lo ve ningún suscriptor; sin esto, una sesión desaparecería sin rastro                                          |
| 22 | R4 refinada en la Etapa 4: los eventos `tool.call`/`tool.result` se eliminaron en vez de conservarse sin payload                                                               | Con el contenido en `run.message`, ningún consumidor real los usaba y mantenían vivo el hecho duplicado de F3                                              |
| 23 | Etapa 5 ejecutada con dos cambios de contrato sobre el plan: `SessionStore.get` se reemplazó por `open(id)` y `RunManager.start` pasó a ser asíncrono                          | El `get` sincrónico era lo que obligaba a construir eager; el manager es quien materializa la sesión para que los transportes no conozcan la frontera lazy |
| 24 | Etapa 6 ejecutada con un añadido sobre el plan: `examples/session-store.ts` y la tarea `smoke:store`, que consolidan las verificaciones manuales contra el adapter Deno real   | Esas comprobaciones se hacían a mano en las etapas 2, 3 y 5 y se perdían; ahora son repetibles sin ampliar los permisos de `deno test`                     |
