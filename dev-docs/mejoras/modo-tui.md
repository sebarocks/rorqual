# Modo TUI — propuesta

| Campo        | Valor                                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora.                                                                                                                     |
| Origen       | **S3** y **S4** de M17b, separadas al reclasificar la entrega (b) (D262); preguntas **T2–T4**.                                                                                                          |
| Ámbito       | Modo `tui`: entrada cruda, editor de línea, historial, multilínea, pegado, renderer, layout y aprobaciones.                                                                                            |
| Decisiones   | Ninguna. Preguntas abiertas: **T2**, **T3** y **T4**.                                                                                                                                                    |
| Documentos   | [`archive/m17b-plan.md`](../archive/m17b-plan.md), [`development-log.md`](../development-log.md), [`lanzador.md`](../archive/lanzador.md), [`markdown-cliente-web.md`](../archive/markdown-cliente-web.md), [`a2ui/ui-generativa.md`](../a2ui/ui-generativa.md). |
| Verificación | No aplica: no hay código.                                                                                                                                                                              |

El REPL es **línea entra, línea sale**: pipeable, sin modo crudo, sin historial y sin redibujo. Esta
nota recoge lo que no cabe ahí y que antes se había mezclado con M17b. No es una fase ni un
compromiso: es una propuesta para que la decisión no se vuelva a improvisar.

**La TUI sería un modo propio, no un flag de `repl`.** Distinto puerto de entrada, distinto
presenter y distintos tests. `repl` conserva la paridad de tubería y no gana modos crudos.

---

## 1. Por qué es un modo aparte

El `TerminalPort` actual solo expone `interactive`, `columns`, `facts` y `ask`
([`terminal.ts`](../../rorqual/src/terminal.ts#L11-L24)). Una TUI necesita, además:

- entrada cruda y eventos de tecla;
- resize y ancho real;
- pegado entre corchetes y multilínea;
- historial y edición de línea;
- control de cursor para redibujar el texto en vuelo;
- un renderer y un layout propios.

Eso no es “más magia” en el REPL: es un contrato distinto. Mantener `repl` sin modo crudo es lo que
garantiza que siga funcionando en CI, scripts y tuberías.

Las entregas **S3** y **S4** se conservan con su identificador para no perder la trazabilidad; su
destino es este documento.

## 2. Qué incluye

| Entrega | Qué hace                                                                                                   | Tamaño | Depende de |
| ------- | ------------------------------------------------------------------------------------------ | ------- | ---------- |
| **S3**  | Edición de línea, historial local, multilínea y pegado; puerto de entrada cruda por host                    | Mediana | T2         |
| **S4**  | Markdown y presentación: render por bloques o al cerrar, ancho, code fences y estilos ANSI                 | Mediana | T3         |

La TUI puede empezar por S3 y dejar S4 para después. También puede quedarse solo en S3 si el
markdown del REPL no compensa el coste. Eso lo decide T4 y, si se aprueba, su plan.

## 3. Preguntas abiertas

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

- **No abrirla ahora.** Terminar S1 y S2 y medir; la TUI espera a que haya demanda real.
- **Abrirla después de S3.** Un modo `tui` con un `TerminalPort` extendido (entrada cruda, teclas,
  resize) y un presenter nuevo; reutiliza comandos y eventos.
- **No tenerla nunca.** El cliente web es la superficie principal y el REPL se queda como modo de
  piping. Es una decisión legítima, pero hay que escribirla.

**Qué decide.** Si se invierte en un puerto de entrada cruda por plataforma, si la TUI compite con
el cliente web y cuándo se considera terminada la superficie. También decide si el modo es
**inline** (transcript en el scrollback y prompt abajo) o de **pantalla alternativa**; la
recomendación de esta nota es empezar inline para no perder copiar/pegar ni los logs.

## 4. Criterios si se aprueba

- Solo actúa con terminal interactivo; una tubería no cambia de salida ni escribe historial.
- El historial es opt-in, con permisos restrictivos y sin secretos por defecto.
- `NO_COLOR`, `TERM=dumb` y el ancho desconocido siguen teniendo una degradación razonable.
- Las aprobaciones modales siguen funcionando y no se mezclan con el texto en vuelo.
- El redibujo no duplica el mensaje ni pierde líneas al hacer resize.
- La suite del REPL y la paridad no interactiva siguen en verde.
- Si S4 no se aprueba, la TUI puede existir sin markdown; si S3 no se aprueba, no hay TUI.

## 5. Fuera de alcance

- Pantalla completa, paneles, editor de texto o IDE.
- Plugins de UI y código arbitrario en el cliente.
- Paridad con el cliente web o con A2UI: son superficies distintas.
- Cambiar el formato de sesión, el loop del agente o el contrato de runs.
- `steer` y la cola de entrada: la cola vive en el plan archivado
  ([`archive/m17b-plan.md`](../archive/m17b-plan.md)).
- Un selector visual de aprobaciones como requisito de v1.

## 6. Coste y riesgos

- **Coste.** S3 es mediana y triplica la superficie de entrada si se hace por host; S4 es mediana y
  comparte parser con el cliente web, no DOM.
- **Riesgos.** Que el modo crudo rompa CI o tuberías si no se aísla; que el historial filtre prompts
  sensibles; que el renderer duplique el texto en vuelo; que la TUI compita con el cliente web; que
  el alcance crezca hasta una pantalla completa.
- **Lo que haría fallar el diseño.** Que la TUI se implemente como un flag de `repl` y contamine el
  modo no interactivo; que el historial sea obligatorio; que el markdown cambie la salida de una
  tubería.

## 7. Relación

- **M17b** ([`archive/m17b-plan.md`](../archive/m17b-plan.md)) queda cerrada (D263) con S1 y S2: la
  cola y los comandos del REPL.
- **P16** queda reducida a los bins publicados, que es publicación; la TUI vive aquí.
- **M22** ([`markdown-cliente-web.md`](../archive/markdown-cliente-web.md)) aporta el `lexer` y las
  decisiones de render del cliente web; esta nota no reutiliza su DOM.
- **A2UI** ([`a2ui/ui-generativa.md`](../a2ui/ui-generativa.md)) es la composición `web-a2ui`, en
  paralelo al modo `web-basic`; no comparte entregas con la TUI y su prototipo vive aparte (D288,
  D289, D290).
- **PTC** ([`ptc.md`](../ptc.md)) y **SDK** ([`sdk.md`](../sdk.md)) son frentes separados.
