# M17b — Extensión del REPL: cola y comandos

> **Histórico.** Plan cerrado por **D263** y archivado al completarse la entrega (b) de M17. Se
> conserva como registro de diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md). **S1** (cola de entrada) y **S2** (`/status`, `/approvals`) están
> implementados y probados en
> [`../../rorqual/tests/input-queue.test.ts`](../../rorqual/tests/input-queue.test.ts) y
> [`../../rorqual/tests/cli-commands.test.ts`](../../rorqual/tests/cli-commands.test.ts); S3/S4 viven
> en [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md) como propuesta no comprometida.

| Campo        | Valor                                                                                                                                                                                                 |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Histórico. Plan de extensión de M17, no una fase; implementado** (D263) y archivado: **S1** (cola de entrada) y **S2** (`/status` y `/approvals`). |
| Origen       | Entrega (b) de M17 y revisión del cuadro comparativo del backlog archivado (D239).                                                                                                                    |
| Ámbito       | `cli.ts`, `core-commands.ts`, `presenter.ts`, `terminal.ts` y los puertos de los hosts. No toca el loop del agente, el formato de sesión ni el cliente web.                                            |
| Decisiones   | **T1 y T5 cerradas.** Cola efímera en la CLI, por sesión, **sin `steer`**; `/cancel` la vacía con aviso. `/status` y `/approvals` como consultas de solo lectura; **`/export` descartado.** T2–T4 viven en [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md). |
| Documentos   | [`../development-log.md`](../development-log.md), [`mejoras-pendientes.md`](mejoras-pendientes.md) (histórico), [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md), [`../lanzador.md`](../lanzador.md). |
| Verificación | Tests de la CLI, paridad de tubería y un smoke interactivo.                                                                                                                                           |

M17.1–M17.4 sacaron los comandos y la presentación del bucle y añadieron streaming, color ANSI y
formato por tool. La entrega (b) no necesita una fase: se reduce a dos piezas pequeñas. Este plan
las ordena y deja fuera todo lo que requiere modo crudo, edición de línea o redibujo, que es la
propuesta de [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md).

**El contrato del REPL es línea entra, línea sale.** Funciona en tuberías, CI y logs, sin prompts ni
ANSI cuando no hay terminal. Eso no es una carencia: es lo que lo hace scriptable. La TUI es otro
modo, con otro puerto de entrada y otro presenter.

---

## 1. Qué ya existe

M17.1 sacó los comandos y la presentación del bucle; hoy hay:

- **22 comandos built-in** en una tabla, con `/help` derivado y `requires` comprobado al despachar
  ([`core-commands.ts`](../../rorqual/src/core-commands.ts#L456-L479)).
- **Streaming** de `run.delta` solo con terminal interactivo (M17.2).
- **Color ANSI** con `NO_COLOR`/`TERM=dumb` y sin ANSI en tuberías (M17.3).
- **Formato por tool** para `read_file`, `write_file`, `edit_file` y `run_command` (M17.4).
- **Aprobaciones modales** `y`/`n`/`a`, reglas persistentes y `/approve`/`/deny` sin id.
- **`/cancel`** y cancelación del run al cerrar.

Lo que falta es la otra mitad: la entrada y los comandos de consulta.

## 2. Los dos huecos

### 2.1 La entrada se pierde durante un run

Es el único hueco que **pierde datos del usuario**. El bucle lee la siguiente línea aunque haya un
run activo ([`cli.ts`](../../rorqual/src/cli.ts#L204-L268)) y después `runManager.start` responde
`conflict` porque la sesión está `running`; el mensaje se descarta y solo se imprime el error. Los
comandos sí funcionan; el texto normal, no.

En una tubería el problema es mayor: las líneas se leen de golpe, los runs se solapan y solo entra
el primero. La cola no es solo ergonomía interactiva; es corrección del modo no interactivo.

La **cola de entrada** que cierra el hueco es esta (T1):

- Si hay un run activo en la sesión seleccionada, la línea se encola y se anuncia (`queued N`).
- Al llegar `run.settled`, se envía la primera línea de la cola.
- `/cancel` cancela el run y **vacía la cola avisando cuántas líneas descartó** (T1).
- En una tubería, las líneas se procesan en orden, sin prompts ni avisos interactivos.
- Los comandos y las respuestas de aprobación no se encolan: se despachan como hoy.

### 2.2 Faltaban dos comandos

La entrega (b) prometió `/status`, `/approvals` y `/export`. Faltaban los dos primeros: son consultas
de solo lectura, no necesitan terminal interactivo ni edición, y su formato y sus datos son T5.
`/export` quedó descartado: a `stdout` no aporta nada sobre `/history` y llena la pantalla; a un
archivo es un feature que hoy nadie necesita (T5).

El markdown del REPL no entra aquí: se movió a la propuesta de TUI porque exige redibujo o dejar de
streamear. Tampoco entran la edición, el historial ni la multilínea.

## 3. Entregas

| Entrega | Qué hace                                                                                     | Tamaño | Depende de                    |
| ------- | -------------------------------------------------------------------------------------------- | ------ | ----------------------------- |
| **S1**  | Cola por sesión, aviso, envío al `run.settled`, `/cancel` y procesamiento en serie en tubería | Pequeña | Nada                          |
| **S2**  | `/status` y `/approvals`; datos de `SessionView` y profundidad de la cola | Pequeña | S1 para mostrar la cola en `/status` |

El orden no es arbitrario: S1 cierra la pérdida de datos; S2 completa la entrega (b). Ambas están
implementadas (D263): la cola y sus pruebas viven en [`input-queue.test.ts`](../../rorqual/tests/input-queue.test.ts)
y los dos comandos en [`cli-commands.test.ts`](../../rorqual/tests/cli-commands.test.ts).

S3 (edición, historial y multilínea) y S4 (markdown) ya no son entregas de este plan. Viven en
[`../mejoras/modo-tui.md`](../mejoras/modo-tui.md), que conserva sus identificadores.

## 4. Decisiones

### T1 — Cola en la CLI, sin `steer` (cerrada)

La cola vive en la **CLI**: efímera, por proceso y **por sesión**. No cambia el formato de sesión ni el
contrato de runs, y arregla el caso real, que es la pérdida de datos. `/use` cambia a la cola de la
sesión destino sin mover líneas, y `/new` crea una sesión con la cola vacía y deja intacta la anterior.

`/cancel` cancela el run de la sesión seleccionada y **vacía esa cola**, avisando cuántas líneas se
descartaron. Al llegar `EOF` el bucle deja de leer pero **no cierra hasta vaciar la cola**: si no, una
tubería perdería las últimas líneas.

**Descartado:** `steer` (inyectar en el turno en curso) y el inbox durable de la sesión. La idea venía de
la comparación con OpenCode ([`mejoras-pendientes.md`](mejoras-pendientes.md)), no de una
necesidad de Rorqual: exige tocar el formato de sesión y el contrato de runs, y el REPL es «línea entra,
línea sale». Tampoco hay cola híbrida ni persistencia: si el proceso muere, la cola se pierde y es
aceptable.

### T5 — `/status` y `/approvals` (cerrada); `/export` descartado

Los dos comandos son **consultas de solo lectura**: leen del contexto, imprimen líneas y no cambian la
salida de una tubería.

- **`/status`**: bloque fijo de una línea por campo, omitiendo los que no tienen dato.

  ```text
  Session 4f2a9c
    status: idle
    mode: local
    model: deepseek-chat (128000 ctx)
    tokens: context ~1310
    lastSeq: 42
    containment: bwrap (enforced, backend linux)
    approvals: 1 pending
    queue: 0
  ```

  Sale casi todo de `SessionView` (`status`, `mode`, `usage`, `lastSeq`, `containment`, `approvals`); el
  modelo de `ctx.llm.model`; `queue` es la profundidad de la cola de S1.

- **`/approvals`**: lista de pendientes con id corto, tipo y resumen; **solo lista**, no resuelve.

  ```text
  id       kind     summary
  9c31a8f0 command  run_command: rm -rf build
  b4e2d1aa plan     deploy to staging
  ```

  Sale de `SessionView.approvals`. Resolver por índice o id es superficie nueva y `/approve` y `/deny` ya
  resuelven la última sin id; si hace falta, se añade después.

- **`/export`**: **descartado.** A `stdout` no aporta nada sobre `/history` y llena la pantalla; a un
  archivo es un feature que hoy nadie necesita, y escribir pasa por `fs` y su aprobación. Fuera de la
  entrega (b).

**Cambio de contrato.** La cola es estado del bucle, así que `CommandSurface` gana dos miembros:
`queued`, la profundidad de la cola de la sesión seleccionada para `/status`, y `discardQueue()`, que
`/cancel` usa para vaciarla (T1). `/approvals` no necesita nada nuevo.

## 5. Criterios de aceptación

- Una línea tecleada durante un run **no se pierde**: se encola y se ejecuta al terminar; el test
  usa una entrada falsa con dos líneas y un LLM lento.
- Una tubería con N líneas ejecuta N runs en orden, sin prompts, sin ANSI y sin historial.
- `/cancel` cancela el run de la sesión seleccionada, **vacía su cola** y avisa cuántas líneas se
  descartaron (T1).
- `/status` y `/approvals` funcionan con una sesión falsa y no cambian la salida de una tubería.
- Los comandos y las aprobaciones siguen teniendo prioridad sobre la cola.
- La suite de M17 y la paridad de la salida no interactiva siguen en verde.

## 6. Fuera de alcance

- TUI, modo crudo, edición de línea, historial, multilínea y markdown: van a
  [`../mejoras/modo-tui.md`](../mejoras/modo-tui.md).
- Cambiar el loop del agente, el formato de sesión o el contrato de runs para `steer`.
- Un editor de texto o un selector visual de aprobaciones.
- **`/export`** (T5): a `stdout` no aporta y a archivo es un feature que hoy nadie necesita.
- Comandos nuevos fuera de `/status` y `/approvals`.

## 7. Coste y riesgos

- **Coste.** S1 y S2 son pequeñas. No hay fase, no hay migración y no hay cambios de formato.
- **Riesgos.** Que la cola oculte un run colgado y el usuario no sepa por qué no avanza; que la cola se
  confunda con `steer`.
- **Lo que haría fallar el diseño.** Que la cola se implemente en el loop del agente y no en la CLI; que
  la cola se guarde en la sesión y cambie el formato.

## 8. Relación

- **M17** es el paraguas: M17.1–M17.4 hechas y la entrega (b) es este plan. No es una `M` nueva ni
  una fase.
- **Modo TUI** ([`../mejoras/modo-tui.md`](../mejoras/modo-tui.md)) recoge S3 y S4 y las preguntas
  T2–T4. Es una propuesta no comprometida.
- **P16** queda reducida a los bins publicados, que es publicación; la TUI ya no vive ahí.
- **PTC** ([`../ptc.md`](../ptc.md)) y **SDK** ([`../sdk.md`](../sdk.md)) son frentes separados; la cola y los
  comandos no dependen de ellos.
