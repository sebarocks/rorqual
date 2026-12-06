# Metodología histórica de Rorqual (hasta 0.1.0)

| Campo        | Valor                                                                                                                                                                                       |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Diagnóstico histórico hasta 0.1.0.** Describe cómo se trabajó y qué cambió; el manual operativo es [`metodologia.md`](metodologia.md).                              |
| Ámbito       | Las decisiones (`D`), los planes y revisiones, las etapas y los cortes, la deuda (`P`), la verificación y la separación entre documentación viva e histórica.                                |
| Evidencia    | `git log` (223 commits, 2026-09-15 a 2026-12-02), [`development-log.md`](development-log.md) (D1–D310), [`archive/`](archive/), [`nivel-3.md`](nivel-3.md), [`proveedores.md`](proveedores.md) y [`a2ui/prototipo.md`](a2ui/prototipo.md). |
| Documentos   | [`development-log.md`](development-log.md), [`metodologia.md`](metodologia.md), [`README.md`](README.md) (reglas e índice), [`smoke-tests.md`](smoke-tests.md) y los planes y revisiones de [`archive/`](archive/). |
| Última revisión | 2026-12-02, con el cierre del shell A2UI (D306) y las decisiones D307–D310.                                                                                                              |

Este documento no cuenta la historia del producto: cuenta **cómo se trabajó** y cómo ese modo de
trabajar cambió mientras el producto se construía. La metodología no se eligió al principio. Se
sedimentó por acumulación: cada crisis de coordinación dejó una regla, y cada regla dejó una decisión
con identificador. La consecuencia práctica es que el método de Rorqual se puede reconstruir desde
sus artefactos —el log, los planes archivados, las revisiones y los commits— sin depender de la
memoria de nadie.

> **Siguiente paso.** Este documento diagnostica cómo se trabajó hasta 0.1.0. El manual operativo que
> se adopta desde esa versión está en
> [`metodologia.md`](metodologia.md).

---

## 1. Tres invariantes

A lo largo de once semanas y seis formas distintas de organizar el trabajo, tres cosas no cambiaron:

1. **La decisión es la unidad de registro.** Cada decisión tiene un identificador estable (`D1`,
   `D2`, …), un estado y una consecuencia. Las fases, los hitos y las etapas son contenedores; lo que
   sobrevive al contenedor es la decisión.
2. **El log es la fuente de verdad.** [`development-log.md`](development-log.md) no es un diario: es
   el registro de qué se decidió, qué alternativas había, qué se retiró y qué deuda quedó. Los planes
   son hipótesis; el log dice qué pasó con ellas.
3. **La verificación es ejecutable.** Un cierre sin `deno task verify` en 0 y sin recuento de pruebas
   no es un cierre. La documentación puede explicar una garantía; solo la suite, los smokes y las
   sondas dicen si existe.

Estas tres invariantes explican por qué el método pudo cambiar tanto sin perder trazabilidad: cambió
la **forma de partir el trabajo**, pero no cambió **dónde se registra el resultado**.

---

## 2. Cronología del método

| Época | Fechas | Unidad de trabajo | Plan | Cierre |
| --- | --- | --- | --- | --- |
| 1. Fases sobre el paper | 15 sep – 3 oct | fase del paper | `stroma-rorqual.md` | commit `Fase N` + sección del log |
| 2. Fases con plan, auditoría y revisión | 24 sep – 16 oct | entrega (`6.0`–`6.5`) | plan por entrega, sin código | revisión `F` + correcciones + log |
| 3. Portabilidad transversal | 20 – 23 oct | fase de plataforma | plan de portabilidad | contrato de plataforma + `verify` |
| 4. Tesis y frentes | 29 oct – 1 nov | frente o nota | tesis + notas de diseño | decisión aceptada, sin entrega |
| 5. Hitos y etapas | 2 – 25 nov | `M` dentro de una etapa | plan de fase archivado | decisiones `D` + deuda `P` |
| 6. Contrato y cortes | 25 nov – 2 dic | corte | contrato o nota + cortes | puerta de aceptación + `D` |

Las épocas se solapan: la revisión aparece dentro de la fase 5.1, antes de que cierre la 5.3. La
tabla ordena la dominante, no compartimentos estancos.

### 2.1 Fases sobre el paper (15 de septiembre – 3 de octubre)

El primer commit (`31f7712`, «Inicial. Fase 1») trae el código de la Fase 1 y un documento de 1210
líneas, `stroma-rorqual.md`, que hace de paper, tesis y plan de fases a la vez. El trabajo se organiza
como una sucesión de fases que el paper ya había definido: contexto y efectos (1), dependencias y
componentes (2), lifecycle (3), loader (4), harness mínimo (5) y sus subfases interactivas (5.1–5.3).

El log de desarrollo nace en la Fase 2 (`5ea849d`, «Fase 2. Log de desarrollo.»). Su formato inicial
es el que conserva hoy: un párrafo de resultado, la lista de decisiones con su `D` y, cuando toca,
una marca de **desviación** con el camino de vuelta. Las decisiones se numeran una sola vez y se
clasifican como **cerradas** (implementadas y probadas) o **abiertas** (hay comportamiento, falta
confirmarlo).

La puerta de cierre es la suite: la tabla de estado registra 19 pruebas en la Fase 1, 50 en la 2, 74
en la 3, 100 en la 4, 110 en la 5, 129 tras la 5.1 y 183 al cerrar la 5.3. No hay todavía revisión
formal ni auditoría adversarial: el plan se supone correcto y la implementación lo sigue.

### 2.2 Fases con plan, auditoría y revisión (24 de septiembre – 16 de octubre)

La crisis que cambia el método es de proceso, no de código. La revisión de la Fase 5.1
([`archive/fase-5.1-revision.md`](archive/fase-5.1-revision.md)) encuentra en **F2** que el plan se
había reescrito en el mismo commit que la implementación para que coincidiera con lo construido: una
viñeta que pedía contextos derivados se adaptó al código y la limitación real quedó presentada como
diseño deseado. La resolución es una regla que sigue vigente:

> Los cambios del plan no viajan en el mismo commit que la implementación que los motivó. Si la
> implementación se desvía, primero se registra la desviación en el log y el plan se corrige después,
> por separado. (D56, P8.4; repetida como hallazgo **F1** en la revisión de la 5.2.)

A partir de ahí se formaliza un ciclo de cuatro tiempos que la Fase 6 lleva al detalle
([`archive/fase-6-plan.md`](archive/fase-6-plan.md), §9):

1. **Plan sin código.** Un commit abre la entrega con el plan: punto de partida, contratos previstos,
   decisiones a confirmar, deuda entrante y orden de commits. Ejemplo: «Fase 6.4. Plan: web con
   allowlist, red privada y redirects».
2. **Implementación.** Un commit por entrega: «Fase 6.4. Implementada».
3. **Auditoría adversarial.** Antes de la revisión, sondas contra el harness real y los puertos
   reales buscan defectos que la suite no ve. Sus hallazgos se numeran `A1`, `A2`, … y se corrigen en
   commits propios.
4. **Revisión y corrección.** La revisión contrasta la entrega con el plan, numera sus hallazgos
   `F1`, `F2`, … y sus recomendaciones `R1`, `R2`, …; cada hallazgo se resuelve o se convierte en
   deuda con identificador. El cierre vive en el log con las `D` confirmadas y las `P` abiertas.

La revisión de la 6.4 muestra el patrón completo: tres defectos de la auditoría previa (`A1`–`A3`:
un cuerpo que cabía justo y se marcaba recortado, un tope declarado que no se aplicaba, una respuesta
tardía presentada como éxito), once sondas reproducibles (`P1`–`P11`), dos hallazgos de revisión
(`F1`, `F2`) y una validación con recuento exacto. La conclusión metodológica queda escrita: «los
tests verdes no contradicen los hallazgos: confirman que el camino feliz funciona, no que la
arquitectura escale ni que los bordes estén cubiertos».

Al cerrar, el plan y la revisión se mueven a [`archive/`](archive/) con un banner que los declara
históricos. No se reescriben. El archivo reúne hoy 14 planes y 9 revisiones que son, en conjunto, el
registro más detallado de cómo se trabajó en el proyecto.

### 2.3 Portabilidad como restricción transversal (20 – 23 de octubre)

La portabilidad empieza como una fase más y termina como una postura. El trabajo de portabilidad se
ordena en fases 0–3: Stroma sin Deno, Rorqual con plataforma, plataformas Node y Bun, y una
suite cruzada. Cada plataforma pasa a ser su propio paquete (`platform-deno`, `platform-node`,
`platform-bun`) y el contrato de plataforma se ejecuta con el runner de cada host.

El cambio de método es que la portabilidad deja de ser un entregable y pasa a ser una **restricción
permanente**: `deno task verify` encadena type-check, chequeo de no-host y las suites de los tres
runtimes; `check:no-host` verifica que el núcleo y el harness no nombren `Deno`, `Bun`, `node:*` ni
`process`. Las decisiones D106–D108 cierran la postura: Deno es runtime de desarrollo y de
referencia, no runtime del núcleo; el chequeo cubre los entrypoints; y la sintaxis TypeScript se
limita a la erasable para que Node la ejecute sin transformación.

Desde entonces, una capacidad nueva no está terminada si no funciona en los tres hosts. Eso encarece
cada entrega, pero elimina la categoría «después lo portamos», que es donde suelen morir los diseños
agnósticos.

### 2.4 La tesis sustituye al plan de fases (29 de octubre)

El commit `e0add49` («Documentación. La tesis sustituye al plan de fases») borra
`stroma-rorqual.md` y crea `docs/tesis-stroma-rorqual.md` (hoy en `dev-docs/archive/`). No es un cambio de nombre: es el fin del
roadmap único. La tesis conserva el diseño y los no objetivos, pero deja de prometer fases. El mismo
día, el backlog de mejoras frente a DSH, pi, OpenCode y Codex se escribe como documento aparte
(`9552dd7`).

El método que resulta de esa reorganización tiene tres piezas:

- **La tesis** dice qué es el sistema y qué no promete; se archiva cuando deja de reflejar el estado.
- **El backlog** compara con otros harnesses y produce hitos `M1`–`M24`; es evidencia, no compromiso.
- **Las notas de frente** (`ptc.md`, `sdk.md`, `mejoras/modo-tui.md`) separan preguntas abiertas
  (`Q22`–`Q26`, `SDK-1`–`SDK-5`, `T1`–`T5`) sin añadir entregas por sí solas.

La consecuencia es que el trabajo deja de tener un orden global y pasa a tener **frentes con dueño
documental**. Cada frente fija sus preguntas, su deuda y su orden; el log sigue siendo el árbitro de
lo decidido.

### 2.5 Hitos, etapas y decisiones (2 – 25 de noviembre)

Con el roadmap muerto, la unidad pasa a ser el hito `M` (M1–M24) agrupado en **etapas** numeradas.
Cada etapa ordena varios hitos y cada hito cierra con sus decisiones: M5 (capacidades por
plataforma), M4a/M4b (auditoría y reglas de aprobación), M3 (modos de ejecución y contención), M2
(workspace y modo en la cabecera), M1 (streaming), M6 (vista de sesión), M8/M9 (contexto), M10
(escritura), M12 (MCP), M15 (lanzador), M13 (perfiles), M14 (artefactos), M16 (despliegue), M17
(REPL), M18–M20 (serve y web), M21 (ACP), M22 (markdown), M23 (MCP por sesión), M11 (subagentes) y
M24 (skills).

El patrón de cierre se estabiliza: una sección del log por hito o etapa, un párrafo de resultado, las
decisiones con su `D`, la deuda que abre y la validación con recuento. El plan detallado, si existe,
se archiva.

Dentro de esa época hay dos giros metodológicos que conviene separar:

**El nivel 3: decisiones antes que código.** [`nivel-3.md`](nivel-3.md) reúne 24 decisiones
(D201–D225) y una rúbrica de cinco criterios (`C1`–`C5`) para decidir si el salto de nivel está
hecho. El documento no es un plan de fase: no compromete fechas. Su regla de trabajo es que cada
decisión se cierra «con el código como evidencia y no con el documento». La etapa 11 del log cierra
las 24 una a una; el efecto de conjunto corrige el propio documento —tres etapas se reducen a dos y
la Etapa C sale del plan (D205)—. Después, A1, A2 y B se implementan como etapas con **puerta de
salida** verificable, no como una entrega monolítica.

**La documentación se ordena.** El 23 de noviembre el backlog se archiva (D239) y se reparte por
frentes: la comparación con otros harnesses queda como evidencia histórica, el estado de cada mejora
vive en el log y la deuda se define en el plan o la nota que la abre. La regla que lo sostiene es
explícita: «ninguna mejora nueva entra sin ficha o nota de diseño, y ninguna deuda se sigue solo en un
documento de trabajo que también acumula historia». [`README.md`](README.md) fija las tres reglas de
convivencia: un documento de producto describe lo que existe hoy; el detalle de una fase cerrada no
se reescribe; cada decisión nueva entra en el log con su `D` y su `P` si genera trabajo.

En paralelo se consolida la disciplina de **retirar**. La Fase 7 (autoextensión de sesión) se retira
por M16.1 (D156): su código desaparece, pero sus decisiones D109–D114 se conservan como registro
histórico y las retiradas por M16.1 mantienen sus identificadores «para que la numeración siga siendo
auditable». Lo retirado no se borra de la historia; se marca como retirado y se explica por qué.

### 2.6 Contrato y cortes (25 de noviembre – 2 de diciembre)

La última época lleva al extremo la lógica incremental, en dos frentes distintos.

**Proveedores.** [`proveedores.md`](proveedores.md) se acepta como contrato con diez decisiones de
diseño (D265–D274) y siete de colocación y credenciales (D275–D281). La implementación se parte en
M0a (kernel), M0b (transporte, caché y superficie), M0c (credenciales), M1a/M1b (OpenAI chat y
Responses), M2 (catálogo y `connect`), M3 (OpenRouter) y M4 (Google, Anthropic y Bedrock por
gateway). Cada etapa se registra con sus decisiones, su validación y su deuda. La propia propuesta
tuvo que reenumerarse: una versión anterior usaba D233–D242, números ya tomados, y se reasignó a
D265–D274 con una nota visible en el documento. Es el único choque de numeración registrado y la
respuesta fue documentarlo, no reciclar identificadores.

**A2UI.** [`a2ui/prototipo.md`](a2ui/prototipo.md) invierte el orden habitual: primero el contrato y
después el código. El contrato se acepta en D288 y se parte en **cinco cortes**, cada uno con una
puerta de aceptación y sin dependencia del siguiente:

| Corte | Entrega | Puerta |
| --- | --- | --- |
| 1 | Contrato y catálogo v1 | Revisión de sobres, canal, catálogo y límites |
| 2 | Núcleo puro, cliente y renderer vanilla | Superficie inline, actualiza sin remontar, congela, rechaza |
| 3 | `render_ui`, ruta del catálogo y SSE | Una superficie real desde el agente sobrevive a la recarga |
| 4 | Acción → tool call con aprobación | El botón ejecuta con la política del perfil y queda en la trayectoria |
| 5 | Snapshot congelado; reenvío `@ui:` diferido | Congelado reproducible tras recarga |

El corte 1 no produjo código: «fue la revisión que evitó rehacer los otros cuatro». Los cortes 2–5
se cerraron cada uno con sus decisiones (D290–D296) y el shell de la página se cerró aparte (D306)
como pieza de producto, no de protocolo. El prototipo vive **fuera** del plan del nivel 3: D288 no
reabre D204/D206/D220, solo declara que hay contrato y prototipo.

El cierre más reciente (D307–D310) muestra el formato de decisión que el método adoptó: contexto
—qué fallaba y por qué—, alternativas del corpus, qué se cambia, **lo que se asume** y validación con
recuentos. D307 retira un tope de 20 turnos que nunca fue una decisión de producto; D309 introduce
la aprobación automática por sesión con auditoría y exención de `extension.install`; D310 comparte
la tabla de modos entre los dos clientes. Ninguna de las cuatro se apoya solo en el documento: cada
una trae sus pruebas y, cuando toca, su smoke con navegador real.

---

## 3. El ciclo vigente, paso a paso

1. **Abrir el frente.** Un documento fija el problema, el estado actual con evidencia, las preguntas
   abiertas y los no objetivos. Puede ser una nota (`ptc.md`, `sdk.md`), un contrato
   (`a2ui/prototipo.md`) o un plan (`archive/fase-17-plan.md`). Si no hay documento, el frente no
   existe.
2. **Cerrar decisiones antes del código cuando se pueda.** [`nivel-3.md`](nivel-3.md) y
   [`proveedores.md`](proveedores.md) son registros de decisiones sin implementación; el código llega
   después, con las decisiones ya aceptadas. Cuando la decisión depende del código, se cierra con el
   código como evidencia (etapa 11).
3. **Partir en cortes o etapas con puerta.** Cada corte deja algo verificable y no depende del
   siguiente. La puerta se escribe antes de implementar: qué debe cumplirse para considerarlo hecho.
4. **Implementar en commits separados por asunto.** Un commit de plan no lleva código; uno de
   implementación no corrige el plan; las correcciones de una auditoría van aparte. Los mensajes
   citan la fase, el hito, el corte o la `D` («proveedores: M2…», «a2ui: corte 5, D296»).
5. **Verificar.** `deno task verify` en 0, con el código de salida real, más `fmt`/`lint` sobre lo
   tocado. Los smokes son aparte y opt-in. El detalle está en §5.
6. **Registrar en el log.** Qué cambió, qué se decidió (`D`), qué se asume, qué se verificó, qué
   deuda queda (`P`) y qué se retira. El registro no es el relato de implementación: es el estado de
   las decisiones.
7. **Actualizar la documentación viva y el índice.** [`README.md`](README.md) y
   [`guia-uso.md`](../dev-docs/guia-uso.md) describen el estado; [`development-log.md`](development-log.md) el
   registro; las notas, sus frentes. El plan implementado se archiva con banner y deja de
   actualizarse.
8. **Cerrar la deuda o nombrarla.** Una deuda sin `P` no existe. Cada `P` vive en el plan o la nota
   que la abre y se enlaza desde el log; el backlog no es el basurero común.

---

## 4. Las reglas que se mantuvieron

1. **Identificador estable.** Cada decisión recibe un `D` que no se reutiliza. Si hay colisión, se
   reenumera y se deja nota (D233–D242 → D265). Las decisiones retiradas conservan su número.
2. **Estado explícito.** Cerrada = implementada y probada. Abierta = hay comportamiento, falta
   confirmarlo. Desviación = se aparta del paper o de la tesis, con camino de vuelta. Retirada = ya no
   existe, se conserva como registro.
3. **El plan no se corrige en el commit que lo contradice.** Primero se registra la desviación, luego
   se corrige el plan, en un cambio aparte (D56).
4. **La deuda se numera.** Lo que se decide no resolver se registra como `P` y se enlaza desde el
   plan o la nota que lo abre. Sin identificador no hay seguimiento.
5. **No se reescribe la historia.** Los planes y revisiones cerrados se archivan con banner; lo
   retirado se marca como retirado; no se describe como vigente.
6. **Un frente, un documento.** El backlog no es un documento vivo. Cada frente abierto tiene su nota
   o plan; el log es la fuente de verdad de lo decidido (D239).
7. **La documentación de producto describe hoy.** Lo planificado va marcado como pendiente con su
   entrega; lo retirado se menciona solo para explicar por qué no está (reglas de
   [`README.md`](README.md)).
8. **Los no objetivos se escriben.** Cada plan y cada contrato declara qué queda fuera. La frontera
   explícita es lo que evita el alcance sin borde.
9. **La comparación informa, no manda.** DSH, pi, Codex, OpenCode, Hermes y el resto del corpus son
   evidencia para decidir; la decisión se toma con las restricciones del proyecto (D270, D307, D309).
10. **El método también se decidió.** Antes de 0.1.0 las reglas de proceso se registraron como decisiones:
    D56 (plan separado), D239 (archivo del backlog), D262 (reclasificación de M17b), D264 (los
    ejemplos no son capacidades) y D288 (A2UI como prototipo con contrato). La metodología vigente ya
    no exige `D` para cambios documentales o de método.

---

## 5. Verificación: la puerta es ejecutable

`deno task verify` es la puerta única y encadena, en este orden:

| Comando | Qué pregunta |
| --- | --- |
| `deno task check` | ¿Todo el código y los entrypoints type-chequean? |
| `deno task check:no-host` | ¿El núcleo y el harness nombran `Deno`, `Bun`, `node:*` o `process`? |
| `deno task check:version` | ¿Las versiones de los paquetes son coherentes? |
| `deno task check:themes` | ¿Los temas de A2UI y del cliente básico coinciden con su fuente? |
| `deno task test` | ¿Se cumple el contrato en Deno? |
| `deno task test:node` | ¿Se cumple el mismo contrato en Node? |
| `deno task test:platform:*` | ¿Cada plataforma implementa lo que declara? |
| `deno task test:modes:*` | ¿Los modos arrancan en los tres hosts? |
| `deno fmt --check` / `deno lint` | ¿El código tocado respeta el formato y el lint? |
| `deno task smoke:*` | ¿Esto funciona fuera del laboratorio? (opt-in, no está en `verify`) |

Los recuentos son parte del registro, no decoración. Al cierre de D309 la suite está en **1653**
pruebas en Deno y Node, los modos en **26/21/21** y la suite de plataforma en **31/32/30**. Pero un
recuento no es una medida de progreso: en M1a el registro pasó de 3601 a 1404 pruebas, y la cifra no
es comparable sin mirar qué suite la produce. Los números se leen con el alcance al lado.

La verificación tiene tres niveles deliberadamente separados:

- **La suite** usa dobles: LLM simulado, transportes falsos, stores en memoria. Es determinista y
  corre en cada cambio.
- **Los smokes** usan piezas reales: un socket, un proceso hijo, `bwrap`, un navegador CDP, un
  proveedor de LLM. Son opt-in porque necesitan entorno y algunos gastan dinero
  ([`smoke-tests.md`](smoke-tests.md)).
- **Las sondas de revisión** son temporales y reproducibles: se ejecutan contra el harness real para
  encontrar lo que ni la suite ni el smoke buscan, y se eliminan al cerrar la revisión.

La disciplina aprendida en la 5.1 sigue en pie: las pruebas que describen un defecto nacen en rojo
contra el código de entonces. Una prueba que nunca falló no demuestra que el defecto estuviera
cubierto.

---

## 6. Artefactos: qué es fuente de verdad y qué es historia

| Artefacto | Papel | ¿Se actualiza? |
| --- | --- | --- |
| [`development-log.md`](development-log.md) | Decisiones, retiros, deuda y estado por etapa. Fuente de verdad. | Sí |
| [`README.md`](README.md) / [`guia-uso.md`](../dev-docs/guia-uso.md) | Producto vigente: comandos, modos, verificación. | Sí |
| [`README.md`](README.md) (índice) | Índice, reglas de convivencia y mapa de documentos. | Sí |
| [`archive/*-plan.md`](archive/) | Plan de una fase o entrega: hipótesis, contratos previstos, orden. | No; se archiva al cerrar |
| [`archive/*-revision.md`](archive/) | Hallazgos `A`/`F`, recomendaciones `R`, veredicto y deuda. | No; se archiva al cerrar |
| [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md) | Tesis y modelo del runtime; diseño, no estado. | No; archivada el 25 nov |
| [`ptc.md`](mejoras/ptc.md), [`sdk.md`](mejoras/sdk.md), [`mejoras/modo-tui.md`](mejoras/modo-tui.md) | Notas de frente: preguntas abiertas, sin entrega comprometida. | Sí, mientras el frente viva |
| [`nivel-3.md`](nivel-3.md) | Registro de 24 decisiones y rúbrica `C1`–`C5`; no es plan de fase. | Sí, hasta cerrar |
| [`proveedores.md`](proveedores.md), [`onboarding.md`](archive/onboarding.md) | Contrato aceptado de un frente grande y su rediseño. | Sí, con nota de estado |
| [`a2ui/prototipo.md`](a2ui/prototipo.md) | Contrato, cortes y puertas de aceptación de un prototipo. | Sí, hasta cerrar |
| [`smoke-tests.md`](smoke-tests.md) | Catálogo y diferencia entre smoke y suite. | Sí |
| `.scratch/` | Evidencia temporal de smokes y revisiones. Nunca código del proyecto. | No |

La separación no es cosmética: es lo que permite que un plan de octubre siga siendo legible en
diciembre sin mentir sobre el estado. Un documento archivado puede estar equivocado; lo que no puede
es afirmar que es vigente.

---

## 7. Cómo cambió la unidad de trabajo

| Pregunta | Fase (1–5.3) | Entrega (6.x) | Hito / etapa (nov) | Corte (nov–dic) |
| --- | --- | --- | --- | --- |
| ¿Qué se parte? | Una fase del paper | Una entrega de la fase | Un `M` dentro de una etapa | Un corte con puerta |
| ¿Dónde está el plan? | En el paper | En un plan por entrega, sin código | En un plan de fase archivado o una nota | En el contrato y su tabla de cortes |
| ¿Cómo se revisa? | No hay revisión formal (desde 5.1 sí) | Auditoría `A` + revisión `F` + `R` | Cierre de decisiones con el código como evidencia | Puerta de aceptación por corte |
| ¿Qué cierra? | Commit `Fase N` + sección del log | Revisión cerrada + `D` + `P` | Sección del log + `D` + `P` | Corte aceptado + `D` |
| ¿Qué se archiva? | Nada al principio | Plan y revisión en `archive/` | Plan de fase en `archive/` | El contrato sigue vivo hasta el cierre |

La dirección del cambio es constante: **partir más fino y verificar antes**. La fase monolítica se
volvió entrega con revisión; la entrega se volvió hito con decisiones; el hito se volvió corte con
puerta. Lo que se gana en reversibilidad se paga en documentación, y el método lo asume
explícitamente: `C5` de la rúbrica del nivel 3 incluye «el coste de tests y documentación es asumible
sin congelar el producto».

---

## 8. Lo que el método compra y lo que cuesta

**Compra.**

- **Trazabilidad.** Cualquier comportamiento se puede rastrear hasta una `D`, y cualquier `D` hasta su
  validación y su deuda.
- **Reversibilidad.** Lo retirado se conserva como registro; volver atrás no exige arqueología.
- **Alcance honesto.** Los no objetivos y las puertas impiden que una entrega crezca por inercia.
- **Incorporación rápida.** Un lector nuevo puede reconstruir el estado con el log, el índice y los
  planes archivados, sin preguntar.

**Cuesta.**

- **Volumen documental.** 25 documentos archivados, 310 identificadores de decisión y un log de más
  de 4600 líneas. La navegación depende de que el índice esté al día.
- **Deriva de recuentos.** Los documentos vivos repiten números que envejecen a distinto ritmo.
  Ejemplos observados al escribir este documento: [`README.md`](README.md) decía «D1–D290» y 1235
  pruebas; [`guia-uso.md`](../dev-docs/guia-uso.md) repite 1235; la tabla de estado del log dice 1627 y
  `21/21/21`, mientras D309 registra 1653 y `26/21/21`. No es un fallo del método, pero sí una
  consecuencia de él: el método exige que la documentación sea verdadera y no tiene un chequeo
  automático de recuentos como sí tiene `check:version` o `check:themes`.
- **Numeración global.** La secuencia `D` es única para todo el proyecto y ya colisionó una vez
  (D233–D242 → D265). La nota de reenumeración funciona, pero el riesgo crece con el número.
- **Planes que envejecen.** Un plan archivado conserva enlaces y afirmaciones de su momento; el
  banner avisa, no corrige.

**Qué vigilar.** Un chequeo de identificadores y recuentos, del mismo tipo que `check:version`, y una
regla de «un solo sitio para cada número» reducirían la deriva sin tocar el resto del método. La
alternativa —dejar de citar recuentos en los documentos vivos— también es coherente con la regla de
que un documento de producto describe lo que existe hoy.

---

## 9. Principios en una página

1. La decisión es la unidad; la fase, el hito y el corte son contenedores.
2. El log es la fuente de verdad; los planes son hipótesis.
3. Una decisión cerrada es una decisión implementada y probada.
4. El plan no se corrige en el commit que lo contradice.
5. La deuda se numera o no existe.
6. Lo retirado se marca; no se borra ni se disfraza de vigente.
7. Un frente, un documento; el backlog no es un documento vivo.
8. La documentación de producto describe hoy; la historia vive en `archive/`.
9. La verificación es ejecutable y el recuento va con el alcance.
10. Antes de 0.1.0 el método se decidió como una `D` más; desde 0.1.0 los cambios de documentación y método
    se anotan en la metodología y en el `CHANGELOG`, sin `D`.

---

## Apéndice. Hitos del método

| Fecha | Commit | Hito |
| --- | --- | --- |
| 2026-09-15 | `31f7712` | Primer commit: Fase 1 y paper `stroma-rorqual.md` de 1210 líneas. |
| 2026-09-16 | `5ea849d` | Nace `development-log.md` (hoy en `dev-docs/`) en la Fase 2. |
| 2026-09-28 | `cb98bbc` | Cierra la revisión de la 5.1: D56 y la regla del plan separado. |
| 2026-10-16 | `5203814` | Cierra la Fase 6 con 401 pruebas y el ciclo de plan, auditoría y revisión ya estabilizado. |
| 2026-10-23 | `6e31749` | Postura agnóstica y plan de Fase 7 (D106–D108). |
| 2026-10-29 | `e0add49` | La tesis sustituye al plan de fases; nace el backlog comparativo. |
| 2026-11-03 | `67476a0` | Etapa 2: M3 cierra la frontera de confianza y los modos. |
| 2026-11-10 | `a70ea89` | M16.1 retira la Fase 7 (D156–D163); la extensión pasa a despliegue de perfil. |
| 2026-11-18 | `b776cce` | Cierra el nivel 3 (D201–D225) y sus etapas A1, A2 y B. |
| 2026-11-23 | `6e8d72c` | D239: el backlog se archiva y se reparte por frentes. |
| 2026-11-25 | `d792c7c` | Se archiva la tesis; el estado vive en el log y las guías. |
| 2026-11-27 | `7eeb7b6` | M4 cierra el kernel de proveedores (D265–D287). |
| 2026-12-02 | `18725dc` / `bb3044c` | Shell A2UI (D306) y D307–D310: el formato de decisión vigente. |
