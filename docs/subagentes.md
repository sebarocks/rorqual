# Subagentes (M11)

| Campo        | Valor                                                                                                                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Implementado (M11.0–M11.6), D193–D200.** Ficha M11 de [`mejoras-pendientes.md`](archive/mejoras-pendientes.md); responde Q12.                                                                                                                                   |
| Ámbito       | `agent`, `sessions`, `composition`, `contracts`, `providers`, una capacidad nueva `capabilities/subagent` y el registro de composiciones. No toca `@stroma/core`.                                                                                         |
| Decisiones   | D193–D200, registradas en [`development-log.md`](development-log.md).                                                                                                                                                                                     |
| Deuda        | **P22** aprobación `ask` de un hijo, **P23** profundidad configurable, **P24** presets instalables por artefacto (nivel 3), **P25** `shell`, `web` y extensiones en un preset, **P26** auditoría durable del hijo, **P27** modelo y `cwd` por invocación. |
| Verificación | `deno task verify` en 0, prueba de la regla de autoridad (un hijo no puede más que el padre) y e2e de la tool con un LLM simulado.                                                                                                                        |

## 1. Problema

Todo el trabajo ocurre en un solo hilo: no hay delegación ni paralelismo real de investigación, y el
contexto de una tarea auxiliar contamina el del agente principal. Es la última mejora del backlog
por coste ([`development-log.md`](development-log.md)).

La comparación con los otros harnesses está en
[`research/comparativa-harnesses.md`](../research/comparativa-harnesses.md). DSH tiene seis backends
de subagente; OpenCode, un subagente general con profundidad configurable; Codex, multiagente con
mensajes entre agentes; pi lo deja fuera del núcleo y lo publica como extensión de ejemplo. No
tenerlos también es una decisión legítima: lo que decide es el coste.

## 2. Punto de partida

Lo que ya existe y no hay que inventar:

- **El árbol derivado por sesión.** `#build` crea un `Context.create()` propio y monta ahí `llm`,
  `tools` con el bus de esa sesión, `session`, `events`, auditoría, reglas y `containment`; después
  la composición, con un `SessionConfig` por sesión
  ([`sessions.ts:1386-1403`](../rorqual/src/sessions.ts#L1386-L1403)). Un subagente en proceso es
  ese mismo montaje con otra composición.
- **Un `Session` efímero.** `memorySessionProvider` ya existe
  ([`providers.ts:558-578`](../rorqual/src/providers.ts#L558-L578)), y el contrato documenta que un
  `Session` sin `context()` usa `messages()`.
- **Las definiciones completas del registro.** `ToolSet.definitions()` existe con esta
  justificación: «es la vista que necesita un árbol derivado para heredar las tools sin perder nada»
  ([`contracts.ts:146-158`](../rorqual/src/contracts.ts#L146-L158)).
- **Un registro de composiciones.** `SessionCompositionEntry` tiene nombre, descripción, `kinds`,
  validación de opciones y `build`
  ([`composition.ts:84-93`](../rorqual/src/composition.ts#L84-L93)).

Lo que falta:

- **El loop no es reutilizable.** `agentComponent` devuelve solo el texto final y lanza al agotar
  los turnos ([`agent.ts:42-78`](../rorqual/src/agent.ts#L42-L78)); un subagente necesita además el
  uso, el motivo terminal y la salida parcial. La key `agent` no estorba —el hijo tiene registro
  propio—: lo que estorba es que el ciclo solo exista como servicio montado.
- **La política de aprobación no se puede leer.** `ApprovalService` publica `authorize`, `request`,
  `resolve`, `pending`, `scopes` y `update`, pero no la política viva
  ([`contracts.ts:2426-2458`](../rorqual/src/contracts.ts#L2426-L2458)). Heredar y degradar la tabla
  del padre exige esa lectura: es el contrato que añade M11.1.
- **Cuatro capacidades autorizan fuera del seam de tools.** `fs` (en la escritura), `shell`, `web`
  mutante y la instalación autorizan dentro de su servicio, contra el `approval` del árbol que las
  montó ([`fs.ts:281`](../rorqual/src/capabilities/fs.ts#L281),
  [`shell.ts:412-442`](../rorqual/src/capabilities/shell.ts#L412-L442),
  [`web.ts:631`](../rorqual/src/capabilities/web.ts#L631),
  [`extension-tools.ts:89`](../rorqual/src/capabilities/extension-tools.ts#L89)). Heredar su
  definición dejaría la decisión en el padre, así que un preset monta esas capacidades **en el árbol
  del hijo** y no hereda sus tools (D198).
- **La composición es del proceso, no de la sesión.** `composition` es opción del store, resuelta
  una vez al lanzar y reutilizada por todas las sesiones
  ([`sessions.ts:112`](../rorqual/src/sessions.ts#L112),
  [`compose.ts:251`](../launcher/src/compose.ts#L251)).
- **No hay allowlist de tools por agente.** El conjunto de una sesión es el del árbol raíz más lo
  que registre la composición; el único mecanismo parecido es `exposure: "deferred"` con
  `tool_search`.
- **`fork` no sirve para sembrar el hijo.** Adquiere el lease de la sesión origen
  ([`sessions.ts:896`](../rorqual/src/sessions.ts#L896)) y el `RunManager` ya lo tiene tomado
  durante el run ([`runs.ts:29`](../rorqual/src/runs.ts#L29)).
- **`approval` se monta dentro de la composición**, no en la fase compartida
  ([`composition.ts:286-300`](../rorqual/src/composition.ts#L286-L300)). Hoy una composición **es**
  también una declaración de autoridad.

## 3. Las dos restricciones de partida

No son preguntas abiertas; son el marco de todo el plan.

**El hijo no amplía autoridad.** Capacidad y autoridad son ejes distintos y se resuelven en lugares
distintos. Un subagente puede tener otras tools, otro prompt y otro modelo —eso es composición—,
pero no puede autorizar más que el padre. Si el padre está en `read-only`, el hijo está en
`read-only`; si el padre deniega `fs.write`, el hijo lo deniega. Lo contrario convierte al padre en
un gadget de escalada: «no puedo escribir, delego en quien sí».

**Sin sandboxing.** M11 no depende de P9.3 ni lo adelanta. Sin backend de plataforma la contención
es el modo declarado y reportado, no una jaula; un hijo en proceso comparte el proceso, el `fs` y el
runner del padre, así que **no crea frontera nueva**. La contención del hijo es el modo heredado, y
nada más. Esto se declara en [`confianza.md`](confianza.md) para que nadie lea «delegación» como
«aislamiento».

## 4. Diseño

```
tool subagent_explore | subagent_work { prompt }  ← M11.3/M11.4; M11.5 añade tasks
        ↓  profundidad, cupo, preset de la tool
compositionResolver.resolve(preset, techo)        ← M11.1
        ↓  { name, kinds, tools, mount(target) }
Context.create() del hijo                         ← M11.2
        ↓  fase 1: llm del padre, tools filtradas, session, events, containment heredado,
        ↓           approval con la política del padre degradada
        ↓  fase 2: la composición del preset
runLoop(deps)                                     ← M11.0
        ↓  resultado + uso
respuesta de la tool
```

### 4.1 Qué hereda y qué elige el hijo

| Eje         | Herencia                                        | Elección                                                             |
| ----------- | ----------------------------------------------- | -------------------------------------------------------------------- |
| Contención  | `min(modo del padre)`                           | —                                                                    |
| Aprobación  | Política viva del padre, degradada              | —                                                                    |
| `kinds`     | Subconjunto de los del padre                    | El preset declara los suyos, acotados por el techo                   |
| Tools       | Definiciones del padre que autorizan en el seam | Allowlist del preset                                                 |
| Capacidades | —                                               | El preset monta `fs` en el árbol del hijo, con los puertos del padre |
| Prompt      | —                                               | Secciones del preset, más la declaración de ámbito                   |
| Modelo      | El del padre                                    | — (P27)                                                              |
| `cwd`       | El del padre                                    | — (P27)                                                              |
| Transcript  | —                                               | Efímero, propio del hijo                                             |

El hijo **no** hereda el transcript del padre. Si la tarea necesita contexto, el prompt lo lleva.
Eso es lo que hace barato el montaje y lo que separa al subagente de un `fork`.

El montaje añade una sección de prompt que declara el ámbito: el hijo actúa dentro de los permisos
fijados al arrancar, no los puede ampliar, y cuando una operación se deniega no debe reintentarla
sino declarar la limitación en su respuesta. Es una frase y evita la clase de fallo más cara: el
hijo insistiendo en una operación denegada hasta agotar sus turnos.

### 4.2 Autoridad: dónde se decide

Tres reglas, todas verificables, todas fuera de la composición:

1. **Contención.** `modo(hijo) = min(modo(padre))` sobre el orden
   `read-only < workspace-write < full`. El modo no se lee del preset y el hijo no lo recalcula:
   hereda el `ContainmentService` del padre, que ya pasó `resolveContainment` al crear la sesión
   ([`containment.ts:43-76`](../rorqual/src/capabilities/containment.ts#L43-L76)). Recalcularlo no
   es posible ni útil: el `SandboxBackend` es opción del store, no del árbol, y sin un preset que
   elija modo el mínimo es siempre el del padre.
2. **`kinds`.** Los `kinds` del preset deben ser subconjunto de los del padre. Un preset no puede
   introducir una clase de operación que el padre no produce.
3. **Aprobación.** El hijo recibe la política del padre degradada: un `allow` del padre sigue siendo
   `allow`; `ask` y `deny` se convierten en `deny`, y un `kind` sin veredicto cae en `deny`. En v1
   un hijo no tiene canal humano, así que no pregunta: falla cerrado. Un hijo nunca es más permisivo
   que el padre y `ask` no se degrada hacia arriba.

La degradación de `ask` es lo que evita dos problemas concretos: que el humano reciba solicitudes de
un agente que no arrancó, y que una decisión de un hijo escriba una regla persistente del workspace
—las reglas de [`approval-rules.ts`](../rorqual/src/capabilities/approval-rules.ts) son del
workspace y las comparten todas las sesiones.

La degradación se evalúa en **cada llamada** contra la política viva del padre, con la identidad de
su sesión: si un embedder la endurece con `update`, el hijo también lo nota, y el snapshot de
montaje no puede convertir la garantía en una foto vieja. Un `kind` que la política del padre no
nombre cae en `deny`, nunca en `ask`: `policyFromTable` cae en `ask` por defecto
([`composition.ts:394-411`](../rorqual/src/composition.ts#L394-L411)), y esa es la trampa que la
degradación tiene que evitar.

**Qué tools se pueden heredar.** El hijo ejecuta el cuerpo de la definición que hereda, y cuatro
capacidades autorizan dentro de su propio servicio, contra el `approval` del árbol que las montó
([`fs.ts:281`](../rorqual/src/capabilities/fs.ts#L281),
[`shell.ts:412-442`](../rorqual/src/capabilities/shell.ts#L412-L442),
[`web.ts:631`](../rorqual/src/capabilities/web.ts#L631),
[`extension-tools.ts:89`](../rorqual/src/capabilities/extension-tools.ts#L89)). Heredar esas
definiciones saltaría la política degradada y podría abrir una solicitud en la sesión del padre.

Por eso la autoridad sigue al **árbol donde corre la tool**, no al prompt del hijo: la definición
declara dónde autoriza (`authority: "service"`) y el resolvedor rechaza esos nombres; la capacidad
que el preset necesita la monta el propio preset en el árbol del hijo, con los puertos del padre, de
modo que su `authorize` lee el `approval` del hijo. En v1 eso cubre `fs` —lectura y escritura—, que
es lo que hace útil a `subagent_work`; montar `shell`, `web` o el host de extensiones es **P25**.

### 4.3 Profundidad y cupo

Profundidad fija en **1**: un hijo no puede delegar. Se aplica dos veces, por composición (ningún
preset monta una tool `subagent*`) y por ejecución (el montaje rechaza registrar un nombre
`subagent*` en un árbol hijo). El cupo sustituye a la profundidad como palanca real de coste: máximo
de hijos vivos por llamada, y `maxTurns` propio del hijo.

El preset lo elige la **tool**, no el modelo: la entrada de composición registra una tool por preset
(D199), así que el nombre del preset no viaja en el input y el modelo no puede inventarlo.

## 5. Decisiones propuestas (D193–D200)

**D193 · El subagente es un árbol derivado con composición elegida y autoridad heredada.** El hijo
se monta en un `Context.create()` propio, con `Session` efímero y las tools filtradas del padre. La
composición decide capacidad; la herencia decide autoridad; las dos no se mezclan.

**D194 · El resolvedor de composición es un seam con techo.** `resolve(name, ceiling)` devuelve un
handle montable opaco; hoy lo implementa el registro en código, y el nivel 3 lo implementaría con el
loader sin que el subagente cambie. La capacidad nunca lee `root.sessionCompositions`.

**D195 · La aprobación de un hijo es `allow` del padre o `deny`, leída de la política viva.** La
tabla se hereda degradando `ask` y `deny` a `deny`, se evalúa en cada llamada con la identidad de la
sesión del padre y cae en `deny` para un `kind` que la política no nombre. El servicio de aprobación
gana una lectura de su política (`policy()`), que es el único contrato que M11.1 cambia fuera de la
capacidad. Un hijo no abre solicitudes de aprobación en v1; la deuda es **P22**.

**D196 · Profundidad fija en 1; el cupo es la palanca de coste, y la capacidad vive en una entrada
nueva.** El tope vive en la entrada de composición, no en un ajuste de usuario. La entrada
registrada `delegating` es opt-in: `capabilities` no gana la tool, así que ningún perfil existente
cambia su superficie. La profundidad configurable es **P23**.

**D197 · El nivel 3 no se espera.** La resolución de composición se define como seam ahora porque el
nivel 3 cambia su implementación y no su contrato. Esperar lo encarece: agrega retención de
revisiones vivas, aprobación con grafo y recomposición en caliente a un problema que hoy no tiene
ninguna de las tres. Un preset de subagente instalable por artefacto es **P24**.

**D198 · La autoridad sigue al árbol donde corre la tool: se hereda solo lo que autoriza en el seam,
y el preset monta sus capacidades.** Cuatro capacidades —`fs` en la escritura, `shell`, `web`
mutante e instalación— autorizan en su servicio contra el `approval` del árbol que las montó, así
que heredar su definición saltaría la política degradada. El resolvedor rechaza esas tools y el
preset monta la capacidad que necesita en el árbol del hijo, con los puertos del padre: allí
`authorize` lee el `approval` del hijo y no el del padre. En v1 el preset monta `fs`; `shell`, `web`
y el host de extensiones son **P25**.

**D199 · Una tool por preset; ni preset, ni modelo, ni `cwd` en el esquema.** El modelo elige la
tool (`subagent_explore`, `subagent_work`), no un identificador de preset. `model` y `cwd` piden
cambios de contrato que v1 no necesita —`LlmRequest` no lleva modelo y `fs` no tiene `cwd`— y quedan
como **P27**.

**D200 · Sin auditoría durable del hijo en v1.** Sus hooks `capability.operation` y
`approval.settled` viajan por el bus del hijo, que nadie persiste: el resultado de la tool es el
único registro. [`confianza.md`](confianza.md) lo declara, y persistirlos con atribución es **P26**.

## 6. Contratos propuestos

```ts
/** Un preset de subagente: composición registrada, con las tools que puede montar. */
export interface SubagentPreset {
  readonly name: string
  readonly description: string
  /** Clases de operación del preset; deben ser subconjunto de las del padre. */
  readonly kinds: readonly string[]
  /**
   * Nombres de tool del padre que el hijo hereda. Un nombre ausente del registro del padre, o una
   * tool que autoriza en su propio servicio, es un error al resolver.
   */
  readonly tools: readonly string[]
  /** Árbol de la fase 2: prompt y capacidades que corre el hijo, como `fs`. */
  readonly build?: () => readonly Component[]
}

/** Techo que el resolvedor aplica y que la capacidad no puede relajar. */
export interface AuthorityCeiling {
  readonly mode: ExecutionMode
  readonly kinds: readonly string[]
  /** Política efectiva del padre, ya ligada a su sesión; el resolvedor la degrada. */
  readonly approval: ApprovalPolicy
}

/** Lo que devuelve el resolvedor: un handle montable, no un árbol de componentes. */
export interface ResolvedPreset {
  readonly name: string
  readonly kinds: readonly string[]
  readonly tools: readonly string[]
  /** Política del hijo: `allow` del padre o `deny`, nunca `ask` (D195). */
  readonly approval: ApprovalPolicy
  /** Monta la fase 2 sobre el árbol del hijo y devuelve su retirada. */
  mount(target: Context, config?: unknown): Promise<() => Promise<void>>
}

/** Resuelve un preset contra un techo. Es la costura que el nivel 3 reimplementaría. */
export interface CompositionResolver {
  resolve(name: string, ceiling: AuthorityCeiling): ResolvedPreset
}

/** Opciones de una invocación. El prompt es la tarea; el resto lo fija la tool. */
export interface SubagentRequest {
  readonly prompt: string
  /** Preset que la tool monta; lo fija la entrada de composición, no el modelo. */
  readonly preset: string
  readonly signal: AbortSignal
}

/** Resultado terminal: salida del hijo, uso atribuible y motivo. */
export interface SubagentResult {
  readonly output: string
  /** Totales del transcript del hijo, con la forma que devuelve `usageTotals`. */
  readonly usage?: { readonly input: number; readonly output: number }
  readonly stopReason: "completed" | "aborted" | "error" | "max-turns"
  readonly diagnostic?: string
}

/** Servicio `subagent`: corre un preset y devuelve su resultado (M11.2). */
export interface SubagentService {
  readonly presets: readonly SubagentPreset[]
  run(request: SubagentRequest): Promise<SubagentResult>
}
```

El `inputSchema` de la tool expone solo `prompt` (obligatorio); M11.5 añade `tasks`. No expone
preset, profundidad, cupo, política, modelo ni `cwd`: el preset lo fija la tool y el resto no son
decisiones del modelo (D199). Abrirlos es una pregunta de entregas posteriores (§11).

`ApprovalService` gana `policy(): ApprovalPolicy`, la lectura de la autoridad viva que el resolvedor
degrada. No cambia ningún otro método: `authorize` sigue siendo la única puerta de decisión. Y
`ToolDefinition` gana `authority?: "seam" | "service"` —por defecto `seam`—, la marca que permite al
resolvedor rechazar una tool heredable sin inspeccionar su cuerpo.

## 7. Entregas

| Entrega | Contenido                                                                                                                                                                                                                            | Depende de |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- |
| M11.0   | `runLoop(deps)` extraído de [`agent.ts`](../rorqual/src/agent.ts) con resultado `{ output, stopReason }`; `agentComponent` queda como adaptador que conserva el error de `max-turns`. Sin cambio de comportamiento.                  | —          |
| M11.1   | `compositionResolver` y `AuthorityCeiling`: `policy()` en la aprobación, `authority` en la definición de tool, `kinds` subconjunto, degradación perezosa con `deny` de reserva, allowlist limitada al seam y validación al resolver. | M11.0      |
| M11.2   | `subagentComponent`: montaje del árbol hijo en dos fases, contención heredada como servicio, `approval` con la política degradada, `Session` efímero, dispose en `finally`.                                                          | M11.1      |
| M11.3   | La tool `subagent` como fábrica sobre un preset: contrato, `inputSchema` con `prompt`, profundidad 1, cancelación compuesta y resultado con uso.                                                                                     | M11.2      |
| M11.4   | Entrada `delegating`: `subagent_explore` (fs de solo lectura) y `subagent_work` (fs escribible), cada preset con su árbol montado desde los puertos del padre, cupo y `maxTurns`.                                                    | M11.3      |
| M11.5   | Fan-out acotado: `tasks` de 1 a 4, cupo por llamada y agregación de resultados en orden.                                                                                                                                             | M11.3      |
| M11.6   | Documentación —[`confianza.md`](confianza.md) (sin frontera nueva y sin auditoría del hijo), [`README.md`](README.md), este plan— y `deno task verify` en 0.                                                                         | M11.4      |

El orden no es negociable en los cuatro primeros: el resolvedor con techo antes del montaje, y el
montaje antes de la tool. M11.5 y M11.6 se pueden intercambiar.

## 8. Pruebas previstas

- **Autoridad.** Un hijo con padre en `read-only` no escribe ni con un preset que declara
  `fs.write`. Un hijo con padre que deniega `fs.write` no escribe. Un hijo con padre que permite
  `fs.write` escribe sin pedir aprobación. Un hijo nunca recibe `ask`, tampoco para un `kind` que la
  política del padre no nombre. Endurecer la política del padre después del montaje alcanza al hijo.
- **`kinds`.** Un preset que declara un `kind` que el padre no produce falla al resolver, no al
  ejecutar; un padre sin `kinds` declarados no admite ninguno.
- **Tools.** La allowlist del preset recorta el conjunto; un nombre ausente del registro del padre
  es un error de composición; un nombre que autoriza en su propio servicio (`run_command`,
  `http_fetch`, instalación) es un error de composición; el hijo no ve ninguna tool `subagent*`.
- **Sin solicitudes.** La corrida de un hijo no publica `approval.requested` en el bus del padre.
- **Capacidad del preset.** Un preset que monta `fs` escribe con la política del hijo y no con la
  del padre: si la política degradada deniega, la escritura se deniega aunque el padre la permita.
- **Ciclo de vida.** El resultado espera al dispose del subárbol; cancelar la señal del padre aborta
  al hijo; ningún fiber del hijo sobrevive a la llamada; dos llamadas concurrentes no comparten
  estado.
- **Loop.** `runLoop` ejecuta el mismo ciclo con un `ToolSet` inyectado y `maxTurns` propio; el
  comportamiento del camino actual no cambia.
- **Uso.** El resultado del hijo trae `usage` y el medidor del padre no lo cuenta dos veces.

## 9. No objetivos

- **Backends fuera de proceso.** ACP, Codex, Claude Code y SDK quedan fuera: sin sandbox, delegar a
  un proceso externo pierde la garantía de no-escalada, porque cada backend trae su propio modelo de
  permisos y no se le puede pasar la política del padre.
- **Transcripción del padre en el hijo.** Eso es un `fork`; `fork` no se puede usar con el padre en
  ejecución y copiar mensajes es otro diseño.
- **Sesiones hijas durables.** En v1 el `Session` del hijo es efímero. Persistirlas exige un campo
  de parentesco en `SessionInfo` y `SessionRecord` para que `list()` y `groups()` no las confundan
  con sesiones de usuario, y una semilla de mensajes en `SessionCreateOptions`.
- **Subagentes en background con aviso de finalización.** La v1 es síncrona: la tool espera. El
  aparato de notificaciones, reanudación y sesiones huérfanas es lo que DSH necesitó para su modo
  background y no se justifica antes de tener demanda.
- **Mensajes entre agentes.** `send_message` entre padre e hijo es otra capacidad.
- **`shell`, `web` y extensiones en un preset.** v1 monta solo `fs` en el árbol del hijo. Las demás
  capacidades que autorizan en su servicio piden sus puertos, sus límites y su política, y quedan
  como **P25**.
- **Auditoría durable del hijo.** Sus operaciones no llegan al `.jsonl` del padre: exigiría
  atribución por agente en el formato (**P26**).
- **Modelo y `cwd` por invocación.** Piden ampliar `LlmRequest` y darle un `cwd` al `fs` (**P27**).
- **Sandboxing.** P9.3 sigue siendo su propio eje.

## 10. Riesgos

| Riesgo                                              | Mitigación                                                                                            |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| El hijo escala privilegio por composición           | El techo se valida al resolver; las tres reglas de §4.2 se prueban por separado                       |
| Fuga de fibers y hooks del subárbol                 | `Context.create()` no cuelga del padre: el dispose va en `finally`, y un test lo comprueba            |
| Coste de tokens por delegación en bucle             | Profundidad 1, cupo por llamada y `maxTurns` del hijo; el resultado lleva `usage` para atribuirlo     |
| El hijo aparece como actividad del padre            | El árbol hijo publica con su propia identidad; la tool devuelve el resultado en vez de emitir `run.*` |
| El hijo hereda una tool que autoriza en su servicio | El resolvedor rechaza esos nombres y el preset monta la capacidad en el árbol del hijo (D198)         |
| El nivel 3 fuerza a rehacer el resolvedor           | El seam devuelve un handle montable opaco, no componentes; cambiar registro por loader queda detrás   |
| Duplicar `approval` y que la política diverja       | El hijo no monta una política propia: degrada la viva del padre en cada llamada, y no escribe reglas  |

## 11. Preguntas abiertas

**Q12 — ¿Profundidad de subagente uno o configurable desde el principio?** Uno, y no configurable
(D196). Los tres harnesses que lo tienen arrancan en 1: DSH con `maxDepth` del host en 1 y el header
persistido como suelo monótono, Codex con `DEFAULT_AGENT_MAX_DEPTH = 1`, OpenCode con
`experimental.subagent_depth` en 1. Ninguno encontró valor en más profundidad sin una capa de
orquestación encima; lo que sí usan como control de coste es un cupo de concurrencia. Configurarla
antes de tener un caso de uso sería una palanca sin consumidor, y el tope en un ajuste de usuario es
justo lo que un techo de autoridad no debe permitir. Queda como **P23**.

Quedan como preguntas de entregas posteriores, con la decisión de v1 ya anotada:

1. ¿El preset se elige por nombre desde la tool o solo desde la composición? En v1, lo fija la tool:
   una tool por preset (D199), y el modelo no inventa presets.
2. ¿El cupo es de la entrada de composición o del despliegue? En v1, de la composición.
3. ¿El hijo comparte el bus de eventos del padre o publica en el suyo? En v1 publica en el suyo, y
   por eso sus operaciones no se auditan (**P26**). Compartirlo obligaría a decidir con qué
   `sessionId` viaja cada evento.
4. ¿La compactación del hijo usa el `Session` efímero, que no tiene árbol de entradas? Sin árbol no
   puede compactar; en v1 el hijo corta por `maxTurns` y un contexto que no cabe falla con error, no
   se compacta.

## 12. Criterios de aceptación

1. Un subagente se crea, trabaja y devuelve su resultado sin dejar fibers ni hooks.
2. Un hijo nunca puede más que su padre: contención, `kinds` y aprobación, probados por separado y
   con un caso que falla; y ninguna tool heredada autoriza fuera del seam.
3. El camino del agente sin subagentes no cambia de comportamiento: la suite existente pasa sin
   modificaciones.
4. `deno task verify` en 0 y la documentación de confianza declara que los subagentes no mueven la
   frontera y que sus operaciones no se auditan (**P26**).
5. Ninguna decisión del modelo puede aumentar la autoridad del hijo; el `inputSchema` no expone ni
   profundidad, ni cupo, ni política, ni preset, ni modelo, ni `cwd`.
6. La corrida de un hijo no publica `approval.requested` en el bus del padre.
