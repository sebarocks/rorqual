# Modo código/PTC — nota de diseño

| Campo        | Valor                                                                                                                                                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Nota de diseño. No aprobada; no hay implementación ni entrega.**                                                                                                                                                                     |
| Origen       | Revisión del cuadro comparativo del backlog archivado (D239) y comparación con DSH, pi, OpenCode y Codex.                                                                                                                              |
| Ámbito       | Una tool de código (`run_code`), un intérprete aislado, el binding de tools, la aprobación y la auditoría de llamadas anidadas. No toca `@rorqual/stroma`.                                                                             |
| Decisiones   | Ninguna. Cinco preguntas abiertas: **Q22–Q26**.                                                                                                                                                                                        |
| Documentos   | [`archive/mejoras-pendientes.md`](../archive/mejoras-pendientes.md) (histórico), [`confianza.md`](../confianza.md), [`plugin-first.md`](../plugin-first.md), [`nivel-3.md`](../nivel-3.md) (P28), [`subagentes.md`](../subagentes.md). |
| Verificación | No aplica: no hay código.                                                                                                                                                                                                              |

Este documento no decide nada. Separa el problema, lo que hacen los cuatro comparados y las cinco
preguntas que hay que responder antes de escribir una línea. **No es una `M` ni una fase**: si se
aprueba, entra como fase propia con su plan y sus `D`.

Las preguntas usan **Q22–Q26** porque continúan la serie del proyecto; Q1–Q21 están respondidas en
el backlog archivado y en [`development-log.md`](../development-log.md). No hay una recomendación
cerrada: cada pregunta presenta opciones y lo que decide.

---

## 1. Qué problema resuelve

Rorqual ya ejecuta comandos: `run_command` lanza argv estructurado con allowlist, aprobación por
llamada, `cwd` acotado, plazo, tope de salida y, en Linux, `bwrap`
([`shell.ts`](../../rorqual/src/capabilities/shell.ts#L405)). Lo que no puede hacer es **ejecutar un
programa que llame tools**. Cada llamada del modelo vuelve al transcript con su resultado completo;
un trabajo de diez lecturas y tres filtros ocupa contexto diez veces, aunque al modelo solo le
importe el resumen.

El modo código —PTC, _programmatic tool calling_, o _code mode_— cambia eso: el modelo escribe un
programa, el programa llama tools, y **solo el programa y su salida entran al contexto**. Las
llamadas anidadas se autorizan y se auditan, pero no se convierten en mensajes del transcript. El
valor no es "ejecutar código": es **gastar menos contexto y orquestar mejor**. Los cuatro comparados
lo tienen y Rorqual no.

No confundir con dos cosas que ya existen:

- **`run_command`.** Ejecuta un comando del sistema; no hay binding de tools ni presupuesto de
  contexto. La allowlist del host excluye intérpretes a propósito
  ([`root.ts`](../../hosts/deno/src/root.ts#L31-L36)): añadirlos es una decisión de despliegue, no
  de perfil.
- **Artefactos de extensión.** Corren in-process y pueden llamar servicios, pero son código de
  despliegue aprobado por hash, no código que el modelo escribe en un turno (D216).

## 2. Qué hacen los cuatro comparados

| Harness  | Forma                                                      | Aislamiento                                                       | Qué entra al contexto                                           |
| -------- | ---------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| DSH      | PTC: SDK generado sobre el catálogo y tool `run_code`      | Runtime propio; las tools son la superficie                       | El programa y su salida; las subllamadas se registran aparte    |
| pi       | `CodemodeSandbox` sobre QuickJS compilado a WebAssembly    | VM con solo las tools inyectadas; sin fs, red, procesos ni timers | Solo la salida y el valor de retorno                            |
| OpenCode | Intérprete propio de un subconjunto de JavaScript          | Solo APIs del host; sin red, fs, procesos, imports ni módulos     | Solo la salida y el valor de retorno                            |
| Codex    | Crates `code-mode`, `code-mode-runtime` y `code-mode-host` | Host de código por proceso; transporte local o gRPC               | El programa y su resultado; las subllamadas tienen traza propia |

La forma concreta cambia, pero el contrato común es el mismo: **un programa llama tools; el harness
autoriza y audita cada llamada; el transcript recibe el programa y su salida, no cada intermedio**.
DSH lo llama PTC y lo separa del modo de presentación de tools (nota de DSH); pi lo documenta como
una VM donde la única capacidad son las tools; OpenCode renuncia a sandboxear JavaScript arbitrario
y ejecuta solo el lenguaje que implementa.

## 3. Qué tiene Rorqual y qué falta

Lo que ya existe y se puede reutilizar:

- **El registro de tools.** `ToolDefinition` con esquema JSON, `ToolSet`, exposición directa o
  diferida (`tool_search`) y namespacing de MCP (`mcp__<servidor>__<tool>`).
- **La puerta de autorización.** `approval.authorize` por operación, con `allow`/`deny`/`ask`,
  reglas persistentes y auditoría durable de M4.
- **El bus de eventos y la vista de sesión.** `run.*`, `approval.*` y la proyección de M6.
- **El sandbox de procesos.** `containment.confine` y `bwrap` para el camino de subproceso.
- **El replay de sesiones.** M7 y el formato v6, que habría que extender si las subllamadas se
  persisten.

Lo que falta:

- **Un runtime de script.** No hay intérprete, ni tool `run_code`, ni una VM.
- **El binding de tools.** No hay una API que el programa vea para llamar `read_file`, `http_fetch`
  o una tool MCP.
- **La política de llamadas anidadas.** No está decidido si se aprueba el script una vez o cada
  llamada, ni cómo se comporta `ask` en medio de un programa.
- **El registro de subllamadas.** No hay un registro durable que permita auditar "este script leyó
  estos cinco archivos y llamó a esta tool MCP", ni una historia de replay.
- **El presupuesto de contexto.** No hay regla sobre qué sale del programa (texto, JSON, imágenes,
  errores) ni cómo se recorta.
- **La contención.** Un script in-process queda fuera del sandbox de la Fase 16 (D216); un script en
  subproceso conserva la red (**P35**) y las lecturas (**P36**).

## 4. Tres formas de construirlo

| Forma                             | Qué es                                                                              | Reutiliza                                          | No resuelve                                                                      | Coste          |
| --------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------- | -------------- |
| **A. `run_script` sobre `shell`** | Una tool que escribe un temporal y lo ejecuta con un intérprete de la allowlist     | Aprobación, `cwd`, plazo, salida, `bwrap`          | No hay binding de tools ni ahorro de contexto; el script ve el sistema           | Pequeño        |
| **B. PTC en proceso con VM**      | Un `run_code` con un intérprete aislado y las tools como única capacidad            | Registro de tools, aprobación, bus; encaja con P28 | Hay que vendorizar o escribir el intérprete; el replay y la auditoría son nuevos | Grande         |
| **C. PTC en subproceso**          | Un `run_code` que lanza un intérprete del host y le habla por RPC para llamar tools | `bwrap`, el runner, el registro                    | El script conserva fs y red; el RPC hay que autenticarlo y cerrarlo              | Mediano/grande |

**La única lectura firme es que A no es PTC.** A cierra "el modelo puede ejecutar código que
escribe", que es una fila distinta de la comparación. B y C cierran el modo código; la diferencia
entre las dos es la contención y el coste. Elegir A y llamarlo PTC sería el error que la tabla
original cometía.

## 5. Las cinco preguntas abiertas

### Q22 — ¿Qué intérprete y qué lenguaje?

- **a) QuickJS/WebAssembly vendorizado.** JavaScript completo, aislamiento real, sin acceso al host.
  Coste: un binario WASM vendorizado, su procedencia, su versión y su política de `WebAssembly`.
- **b) Subconjunto propio de JavaScript.** Sin dependencia de runtime, control total del lenguaje y
  diagnósticos claros; a cambio, es un intérprete que hay que escribir y mantener.
- **c) Intérprete del host en subproceso.** Deno, Node o Python; se reutiliza `bwrap`, pero el
  script ve el sistema y el binding necesita un RPC.
- **d) Sin intérprete nuevo.** Solo A (`run_script`), que no es PTC.

**Qué decide.** La política de cero dependencias de runtime, la portabilidad en Deno/Node/Bun, el
tamaño del artefacto y el nivel de contención. **Impacto.** Si la respuesta es (a), hay un asset que
empaquetar y actualizar; si es (b), hay una fase de implementación de lenguaje; si es (c), el modo
comparte los agujeros de `shell`.

### Q23 — ¿Cómo se expone el catálogo de tools?

- **Namespace generado.** `tools.read_file(...)`, `tools.mcp.github.search(...)`, con esquemas y
  nombres saneados. Es lo que hacen DSH y pi; el modelo ve una API, no una lista de strings.
- **Despacho dinámico.** `callTool(name, args)`, más simple, pero el modelo tiene que conocer los
  nombres y los esquemas fuera del programa.
- **Los dos.** Namespace para las tools expuestas y despacho para las diferidas.

**Qué decide.** Qué tools ve el script: el catálogo completo, el expuesto por `exposure`, o el que
el script pida con `tool_search`. También decide si `run_code` puede llamar a `run_code` (DSH lo
excluye), si puede llamar a subagentes y si las tools MCP conservan su nombre largo. **Impacto.**
Tamaño del prompt, ergonomía del modelo, compatibilidad con M12.3 y M24 y superficie de autoridad.

### Q24 — ¿Qué se aprueba: el script o cada llamada anidada?

- **Una aprobación por script.** Rápido, pero un script puede encadenar diez operaciones bajo una
  sola decisión y rompe la invariante de aprobación por llamada de M4.
- **Una aprobación por llamada anidada.** Conserva la política, pero un script de veinte llamadas
  produce veinte solicitudes; hace falta agrupar, pausar o denegar por defecto.
- **Híbrido.** El script declara las tools que puede usar; cada llamada pasa por la política viva y
  `ask` se resuelve en lote o se prohíbe dentro del script.

**Qué decide.** Si `ask` puede pausar un programa a mitad, cuánto dura la solicitud, qué pasa con
`read-only`, si una regla `always` cubre las llamadas siguientes y cómo se comporta cada superficie
(REPL, ACP, web) cuando el script pide permiso. **Impacto.** Contratos de `approval`, UX de las tres
superficies y fatiga de aprobación.

### Q25 — ¿Cómo se auditan y se reproducen las llamadas anidadas?

- **No persistirlas.** Solo el script y su salida quedan en la sesión. Barato, pero se pierde la
  auditoría de M4 y el replay de M7 no puede reconstruir qué pasó.
- **Un registro nuevo por subllamada.** `code` o `subcall` con `parentId`, tool, hash del input,
  desenlace y orden. Es el camino de DSH, pero cambia el formato de sesión (v7) y el replay.
- **Reutilizar `operation`.** Menos formato nuevo, pero sobrecarga un registro que hoy significa
  otra cosa.

**Qué decide.** Qué ve el modelo (solo la salida), qué ve el revisor (la traza), qué hace el replay
(reejecutar el script con resultados journalizados, como pi, o tratarlo como opaco) y cómo se
redactan los inputs. **Impacto.** Formato de sesión, M7, M4, store, vista HTTP y presupuesto de la
sesión.

### Q26 — ¿Dónde corre y qué contención promete?

- **VM in-process con solo tools.** La contención la da el host: el programa no tiene fs, red ni
  procesos; solo las tools que se le inyectan. Es la forma de pi y encaja con P28.
- **Subproceso bajo `bwrap`.** Reutiliza la Fase 16, pero el script conserva la red (**P35**) y las
  lecturas (**P36**) salvo que el backend las cierre; el RPC de tools hay que autenticarlo.
- **In-process sin VM.** `eval` o `Function` con el poder del proceso: no es una frontera, y D216 ya
  declaró que los artefactos in-process no tienen contención.

**Qué decide.** Qué grado de contención declara el reporte (`full`/`partial`), si `run_code` hereda
el modo de la sesión, qué tools puede llamar (fs, shell, web, MCP, subagentes), si cuenta como
artefacto o como capacidad, y qué se hace con `WebAssembly`, `eval` y `Function` dentro del
intérprete. **Impacto.** Postura de [`confianza.md`](../confianza.md), D216, P28, P35 y P36.

## 6. Fuera de alcance

- Un kernel o notebook persistente entre turnos.
- Instalar paquetes o dependencias desde el script.
- Python y JavaScript a la vez en v1; Q22 elige.
- Acceso directo a fs, red o procesos por fuera de las tools.
- Sustituir `run_command`: los dos caminos conviven.
- Una UI nueva; las aprobaciones usan las superficies de M4/M17/M21.
- Orquestación multiagente: los subagentes ya existen (M11) y su autoridad no se amplía.

## 7. Coste y riesgos

- **Coste.** A es pequeño; B es grande (fase con runtime, binding, aprobación, auditoría, replay y
  superficies); C es mediano/grande y comparte los agujeros de `shell`.
- **Riesgos.** Un intérprete que filtra capacidades del host; una aprobación que se vuelve un
  "aceptar todo"; un transcript que duplica las subllamadas y gasta el contexto que pretendía
  ahorrar; un replay que no puede reconstruir el programa; una dependencia de runtime que rompe
  `check:no-host`; y el crecimiento de alcance hacia un notebook.
- **Lo que haría fallar el diseño.** Que la VM no sea realmente una frontera; que la traza no
  permita responder "quién aprobó qué"; que el coste de aprobar supere el ahorro de contexto.

## 8. Qué haría falta para aprobarlo

1. Responder Q22–Q26 con una `D` cada una.
2. Escribir un plan de fase con entregas: contrato y runtime, binding de tools, aprobación y
   auditoría, superficies, replay y documentación.
3. Fijar el formato de sesión y el alcance del replay antes de tocar el transcript.
4. Verificar que no aparece un host en el núcleo (`check:no-host`), que no hay dependencia de
   runtime no vendorizada y que el artefacto se prueba en Deno, Node y Bun.
5. Decidir si el asset del intérprete entra en [`distribucion.md`](../distribucion.md) o se queda
   como parte del arnés.

## 9. Relación y orden

- **No depende de nada para discutirse.** La nota se puede revisar ya.
- **No compite con el SDK** ([`sdk.md`](sdk.md)), que es **P10.6** y distribución, ni con la
  propuesta de TUI ([`mejoras/modo-tui.md`](modo-tui.md)), que es independiente. **M17b**
  ([`archive/m17b-plan.md`](../archive/m17b-plan.md)) ya está cerrada (D263): la cola y los comandos
  del REPL no compiten con PTC, que es la grande y va después.
- **Usa** el registro de tools (M12), la aprobación y su auditoría (M4), la vista de sesión (M6), el
  replay (M7), la compactación (M9) y la autoridad de subagentes (M11).
- **Abre deuda propia** si se aprueba: la primera es el formato de subllamadas y el replay; la
  segunda, la contención del intérprete.
