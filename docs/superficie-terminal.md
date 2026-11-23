# Superficie de terminal — submejora de M17

| Campo        | Valor                                                                                                                                                                                                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Nota de diseño. Submejora de M17; no abre una `M` nueva.** M17.1–M17.4 están hechos; la entrega (b) sigue abierta.                                                                                    |
| Origen       | Revisión del cuadro comparativo del backlog archivado (D239) y de la entrega (b) de M17.                                                                                                                |
| Ámbito       | `cli.ts`, `core-commands.ts`, `presenter.ts`, `terminal.ts` y los puertos de los hosts. No toca el loop del agente, el formato de sesión ni el cliente web.                                              |
| Decisiones   | Ninguna. Preguntas abiertas: **T1–T5**.                                                                                                                                                                  |
| Documentos   | [`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md) (histórico), [`lanzador.md`](lanzador.md) (modos), [`modo-acp.md`](modo-acp.md) (otra superficie), [`development-log.md`](development-log.md). |
| Verificación | No aplica todavía. La submejora se verifica con tests de la CLI, paridad de tubería y un smoke interactivo.                                                                                              |

Esta nota no es una mejora nueva: es el trabajo que queda dentro de **M17**, la entrega (b). La TUI
no entra aquí; sigue fuera, en **P16**. El objetivo es que el REPL deje de perder entrada, tenga la
ergonomía mínima de una terminal y cierre los comandos que M17 ya prometió, sin abrir una fase de
interfaz gráfica de terminal. Las preguntas usan **T1–T5** para no confundirse con la serie `Q` ni
con las del SDK.

---

## 1. Qué ya existe

El REPL no es un lector de líneas sin más. M17.1 sacó los comandos y la presentación del bucle; hoy
hay:

- **22 comandos built-in** en una tabla, con `/help` derivado y `requires` comprobado al despachar
  ([`core-commands.ts`](../rorqual/src/core-commands.ts#L456-L479)).
- **Streaming** de `run.delta` solo con terminal interactivo (M17.2).
- **Color ANSI** con `NO_COLOR`/`TERM=dumb` y sin ANSI en tuberías (M17.3).
- **Formato por tool** para `read_file`, `write_file`, `edit_file` y `run_command` (M17.4).
- **Aprobaciones modales** `y`/`n`/`a`, reglas persistentes y `/approve`/`/deny` sin id.
- **`/cancel`** y cancelación del run al cerrar.

Lo que falta es la otra mitad: la entrada y los comandos de consulta.

## 2. Los huecos, en orden de gravedad

### 2.1 La entrada se pierde durante un run

Es el único hueco que **pierde datos del usuario**. El bucle lee la siguiente línea aunque haya un
run activo ([`cli.ts`](../rorqual/src/cli.ts#L207)), llama a `runManager.start`
([`cli.ts`](../rorqual/src/cli.ts#L254)) y el store responde `conflict` porque la sesión está
`running` ([`sessions.ts`](../rorqual/src/sessions.ts#L1044-L1048)). El mensaje se descarta y solo se
imprime el error. Los comandos sí funcionan; el texto normal, no.

La submejora propone una **cola de entrada**:

- Si hay un run activo en la sesión seleccionada, la línea se encola y se anuncia (`queued 1`).
- Al llegar `run.settled`, se envía la primera línea de la cola.
- `/cancel` cancela el run y decide qué hace con la cola (T1).
- En una tubería, las líneas se procesan en orden, sin prompts ni avisos interactivos.
- Los comandos no se encolan: se despachan como hoy.

### 2.2 No hay historial, edición ni multilínea

La entrada es una línea por turno. Deno y Bun leen líneas de un `ReadableStream`; Node usa
`readline` sin `terminal: true`
([`platform.ts`](../platforms/node/src/platform.ts#L374-L386)). No hay historial, ni flechas, ni una
forma de pegar un bloque sin que la segunda línea se convierta en otro turno. Esto **no está en M17
ni en P16**: está sin dueño.

La submejora propone un puerto de entrada opcional por host, con degradación a la lectura de líneas
actual. El historial sería local y opcional (T2).

### 2.3 Faltan tres comandos y el markdown

M17(b) prometió `/status`, `/approvals` y `/export`; ninguno existe todavía. El markdown incremental
del REPL también quedó pendiente; la nota de M22 aclara que no comparte código con el cliente web
([`markdown-cliente-web.md`](markdown-cliente-web.md)).

### 2.4 La TUI no está y no entra aquí

No hay TUI y `TerminalPort` solo expone `interactive`, `columns`, `facts` y `ask`
([`terminal.ts`](../rorqual/src/terminal.ts#L11-L24)). Una TUI necesita entrada cruda, eventos de
tecla, resize y un renderer. Eso es **P16**, no esta submejora. La submejora deja el presenter y los
comandos listos para que una TUI los reutilice, pero no los implementa.

## 3. Entregas propuestas

| Entrega | Qué hace | Tamaño | Depende de |
| ------- | -------- | ------ | ---------- |
| **S1. Cola de entrada** | Cola por sesión, aviso, envío al `run.settled`, `/cancel` y comportamiento en tubería | Pequeña | Nada |
| **S2. Comandos de consulta** | `/status`, `/approvals`, `/export`; datos de `SessionView` y del store | Pequeña | S1 para mostrar la cola en `/status` |
| **S3. Edición, historial y multilínea** | Puerto opcional de entrada, historial local y disparador de multilínea | Mediana | S1 |
| **S4. Markdown en el presenter** | Render al cerrar el mensaje, con ancho y sin ANSI en tuberías | Mediana | S3 solo para el ancho |

La TUI no es una entrega de esta submejora: sigue en **P16** y solo se abre si S1–S4 dejan el
presenter y los comandos estables.

El orden no es arbitrario: S1 cierra la pérdida de datos; S2 completa M17(b); S3 y S4 son ergonomía.

## 4. Preguntas abiertas

### T1 — ¿Dónde vive la cola y qué hace `/cancel`?

- **Cola de la CLI.** Efímera, por proceso, asociada a la sesión seleccionada. Es la más barata y
  la que arregla el bug; se pierde al cerrar.
- **Cola de la sesión.** Duradera, en el store o en un inbox como el de OpenCode. Permite reconectar
  y `steer`, pero toca el formato de sesión y el contrato de runs.
- **Híbrido.** La CLI encola en memoria y, si el run termina, envía; si el proceso muere, se pierde.

**Qué decide.** Si `steer` (inyectar en el turno en curso) existe en v1 o solo se encola para el
siguiente. También qué pasa con la cola al cambiar de sesión con `/use`, al crear una con `/new` y
al cancelar con `/cancel`: ¿se vacía, se conserva o se pregunta?

### T2 — ¿Cómo se implementan edición, historial y multilínea?

- **Puerto por plataforma.** Node con `readline` en modo terminal; Deno y Bun con su entrada cruda.
  Respeta la regla de M5 (si un runtime no puede, declara la capacidad no disponible), pero son tres
  implementaciones.
- **Editor vendorizado.** Un módulo pequeño y compartido, sin dependencias, con historial y
  multilínea; el host solo aporta bytes.
- **Solo multilínea.** Un disparador (línea en blanco, `\` final o `/paste`) sin edición ni
  historial; más barato, pero no cierra la ergonomía.

**Qué decide.** El coste por host, el sitio del historial (`<home>` o `<workspace>/.rorqual`), si el
historial es opt-in y cómo se comporta en tuberías (no debe escribir nada).

### T3 — ¿Qué markdown y con qué renderer?

- **Reutilizar el `lexer` de `marked`** que ya está vendorizado en el cliente web (M22) y escribir
  un renderer ANSI propio. Reutiliza el parser, no el DOM.
- **Renderer propio de línea.** Sin dependencia nueva, con un subconjunto (párrafos, listas, código,
  énfasis); más control y menos cobertura.
- **Render al cerrar el mensaje** (opción 1 de M22) o **sellado por bloques** durante el streaming
  (2b). La primera es más simple; la segunda evita reescribir.

**Qué decide.** El ancho, los code fences, los enlaces, el truncado y la paridad con tuberías. El
markdown no puede cambiar la salida no interactiva.

### T4 — ¿Cuándo se abre la TUI y con qué puerto?

- **No abrirla ahora.** Terminar S1–S4 y medir; la TUI sigue en P16.
- **Abrirla después de S3.** Un modo `tui` con un `TerminalPort` extendido (entrada cruda, teclas,
  resize) y un presenter nuevo; reutiliza comandos y eventos.
- **No tenerla nunca.** El cliente web es la superficie principal y el REPL se queda como modo de
  piping. Es una decisión legítima, pero hay que escribirla.

**Qué decide.** Si se invierte en un puerto de entrada cruda por plataforma, si la TUI compite con el
cliente web y cuándo se considera terminada la superficie.

### T5 — ¿Qué datos y qué formato tienen `/status`, `/approvals` y `/export`?

- **`/status`**: id, estado, modo, modelo, tokens, `lastSeq`, contención, aprobaciones pendientes y
  profundidad de la cola. Casi todo sale de `SessionView`.
- **`/approvals`**: lista de pendientes con id corto, tool y resumen; permite resolver por índice o
  id. Hoy el bucle ya guarda las solicitudes en un `Map`, pero no hay superficie para listarlas.
- **`/export`**: el `.jsonl` tal cual, un Markdown del transcript o ambos. ¿A `stdout` o a un
  archivo? Si es archivo, pasa por `fs` y su aprobación; si es `stdout`, no.

**Qué decide.** Si `/approvals` puede resolver o solo listar; si `/export` es de solo lectura; y si
los tres comandos cambian `CommandSurface` (una consulta de aprobaciones y de cola) o leen del
contexto.

## 5. Criterios de aceptación

- Una línea tecleada durante un run **no se pierde**: se encola y se ejecuta al terminar; el test
  usa una entrada falsa con dos líneas y un LLM lento.
- Una tubería con N líneas ejecuta N runs en orden, sin prompts, sin ANSI y sin historial.
- `/cancel` cancela el run y deja la cola en el estado que decida T1.
- `/status`, `/approvals` y `/export` funcionan con una sesión falsa y no cambian la salida de una
  tubería.
- El historial y la multilínea solo actúan con terminal interactivo; `NO_COLOR` y `TERM=dumb` siguen
  funcionando.
- La suite de M17 y la paridad de la salida no interactiva siguen en verde.

## 6. Fuera de alcance

- TUI, PTY persistente y entrada cruda en esta submejora.
- Cambiar el loop del agente, el formato de sesión o el contrato de runs para `steer`.
- Un editor de texto o un selector visual de aprobaciones.
- Markdown en el cliente web: ya está hecho (M22).
- Comandos nuevos fuera de `/status`, `/approvals` y `/export`.

## 7. Coste y riesgos

- **Coste.** S1 y S2 son pequeñas; S3 y S4 son medianas; la TUI es una fase aparte (P16).
- **Riesgos.** Que la cola oculte un run colgado y el usuario no sepa por qué no avanza; que el
  historial filtre prompts sensibles; que la entrada cruda rompa tuberías o CI; que el markdown
  duplique el texto en vuelo; que la TUI se cuele en la submejora y la convierta en una fase.
- **Lo que haría fallar el diseño.** Que la cola se implemente en el loop del agente y no en la CLI;
  que la edición de línea se haga obligatoria y rompa el modo no interactivo; que `/export` escriba
  archivos sin aprobación.

## 8. Relación

- **M17** es el paraguas: M17.1–M17.4 hechos, entrega (b) pendiente. Esta nota ordena esa entrega.
- **M1** aporta `run.delta`; **M6** la vista de sesión; **M4** las aprobaciones y sus reglas; **M22**
  el `lexer` de markdown del cliente web.
- **P16** sigue siendo la TUI, pero P16 es una bolsa: ACP, la UI de mismo origen, el token y la
  fuente de archivo ya se cerraron; lo que queda vivo de su lista original es la TUI y los bins
  publicados (**P10.6**). **P10.6** no se toca aquí.
- **PTC** ([`ptc.md`](ptc.md)) y **SDK** ([`sdk.md`](sdk.md)) son frentes separados; la cola y los
  comandos no dependen de ellos.
