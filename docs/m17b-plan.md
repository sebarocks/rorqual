# M17b — Extensión del REPL: cola y comandos

| Campo        | Valor                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Plan de extensión de M17. No es una fase.** Pendiente y no crítico: **S1** (cola de entrada) y **S2** (comandos de consulta).                                                                       |
| Origen       | Entrega (b) de M17 y revisión del cuadro comparativo del backlog archivado (D239).                                                                                                                    |
| Ámbito       | `cli.ts`, `core-commands.ts`, `presenter.ts`, `terminal.ts` y los puertos de los hosts. No toca el loop del agente, el formato de sesión ni el cliente web.                                            |
| Decisiones   | Ninguna todavía. Preguntas abiertas: **T1** (cola) y **T5** (comandos). **T2–T4** viven en [`mejoras/modo-tui.md`](mejoras/modo-tui.md).                                                              |
| Documentos   | [`development-log.md`](development-log.md), [`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md) (histórico), [`mejoras/modo-tui.md`](mejoras/modo-tui.md), [`lanzador.md`](lanzador.md). |
| Verificación | Tests de la CLI, paridad de tubería y un smoke interactivo.                                                                                                                                           |

M17.1–M17.4 sacaron los comandos y la presentación del bucle y añadieron streaming, color ANSI y
formato por tool. La entrega (b) no necesita una fase: se reduce a dos piezas pequeñas. Este plan
las ordena y deja fuera todo lo que requiere modo crudo, edición de línea o redibujo, que es la
propuesta de [`mejoras/modo-tui.md`](mejoras/modo-tui.md).

**El contrato del REPL es línea entra, línea sale.** Funciona en tuberías, CI y logs, sin prompts ni
ANSI cuando no hay terminal. Eso no es una carencia: es lo que lo hace scriptable. La TUI es otro
modo, con otro puerto de entrada y otro presenter.

---

## 1. Qué ya existe

M17.1 sacó los comandos y la presentación del bucle; hoy hay:

- **22 comandos built-in** en una tabla, con `/help` derivado y `requires` comprobado al despachar
  ([`core-commands.ts`](../rorqual/src/core-commands.ts#L456-L479)).
- **Streaming** de `run.delta` solo con terminal interactivo (M17.2).
- **Color ANSI** con `NO_COLOR`/`TERM=dumb` y sin ANSI en tuberías (M17.3).
- **Formato por tool** para `read_file`, `write_file`, `edit_file` y `run_command` (M17.4).
- **Aprobaciones modales** `y`/`n`/`a`, reglas persistentes y `/approve`/`/deny` sin id.
- **`/cancel`** y cancelación del run al cerrar.

Lo que falta es la otra mitad: la entrada y los comandos de consulta.

## 2. Los dos huecos

### 2.1 La entrada se pierde durante un run

Es el único hueco que **pierde datos del usuario**. El bucle lee la siguiente línea aunque haya un
run activo ([`cli.ts`](../rorqual/src/cli.ts#L204-L268)) y después `runManager.start` responde
`conflict` porque la sesión está `running`; el mensaje se descarta y solo se imprime el error. Los
comandos sí funcionan; el texto normal, no.

En una tubería el problema es mayor: las líneas se leen de golpe, los runs se solapan y solo entra
el primero. La cola no es solo ergonomía interactiva; es corrección del modo no interactivo.

Este plan propone una **cola de entrada**:

- Si hay un run activo en la sesión seleccionada, la línea se encola y se anuncia (`queued N`).
- Al llegar `run.settled`, se envía la primera línea de la cola.
- `/cancel` cancela el run y decide qué hace con la cola (T1).
- En una tubería, las líneas se procesan en orden, sin prompts ni avisos interactivos.
- Los comandos y las respuestas de aprobación no se encolan: se despachan como hoy.

### 2.2 Faltan tres comandos

La entrega (b) prometió `/status`, `/approvals` y `/export`; ninguno existe todavía. No necesitan terminal
interactivo ni edición: son consultas y salida de texto. Su formato y sus datos son T5.

El markdown del REPL no entra aquí: se movió a la propuesta de TUI porque exige redibujo o dejar de
streamear. Tampoco entran la edición, el historial ni la multilínea.

## 3. Entregas

| Entrega | Qué hace                                                                                     | Tamaño | Depende de                    |
| ------- | -------------------------------------------------------------------------------------------- | ------ | ----------------------------- |
| **S1**  | Cola por sesión, aviso, envío al `run.settled`, `/cancel` y procesamiento en serie en tubería | Pequeña | Nada                          |
| **S2**  | `/status`, `/approvals` y `/export`; datos de `SessionView` y del store                       | Pequeña | S1 para mostrar la cola en `/status` |

El orden no es arbitrario: S1 cierra la pérdida de datos; S2 completa la entrega (b).

S3 (edición, historial y multilínea) y S4 (markdown) ya no son entregas de este plan. Viven en
[`mejoras/modo-tui.md`](mejoras/modo-tui.md), que conserva sus identificadores.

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

La recomendación es la **cola de la CLI**: no cambia el formato de sesión y arregla el caso real. En
v1 no hay `steer`; `/cancel` vacía la cola y avisa cuántas líneas se descartaron.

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
- Los comandos y las aprobaciones siguen teniendo prioridad sobre la cola.
- La suite de M17 y la paridad de la salida no interactiva siguen en verde.

## 6. Fuera de alcance

- TUI, modo crudo, edición de línea, historial, multilínea y markdown: van a
  [`mejoras/modo-tui.md`](mejoras/modo-tui.md).
- Cambiar el loop del agente, el formato de sesión o el contrato de runs para `steer`.
- Un editor de texto o un selector visual de aprobaciones.
- Comandos nuevos fuera de `/status`, `/approvals` y `/export`.

## 7. Coste y riesgos

- **Coste.** S1 y S2 son pequeñas. No hay fase, no hay migración y no hay cambios de formato.
- **Riesgos.** Que la cola oculte un run colgado y el usuario no sepa por qué no avanza; que
  `/export` escriba archivos sin aprobación; que la cola se confunda con `steer`.
- **Lo que haría fallar el diseño.** Que la cola se implemente en el loop del agente y no en la CLI;
  que la cola se guarde en la sesión y cambie el formato; que `/export` escriba sin aprobación.

## 8. Relación

- **M17** es el paraguas: M17.1–M17.4 hechas y la entrega (b) es este plan. No es una `M` nueva ni
  una fase.
- **Modo TUI** ([`mejoras/modo-tui.md`](mejoras/modo-tui.md)) recoge S3 y S4 y las preguntas
  T2–T4. Es una propuesta no comprometida.
- **P16** queda reducida a los bins publicados, que es publicación; la TUI ya no vive ahí.
- **PTC** ([`ptc.md`](ptc.md)) y **SDK** ([`sdk.md`](sdk.md)) son frentes separados; la cola y los
  comandos no dependen de ellos.
