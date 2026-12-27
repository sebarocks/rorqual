# Evaluación general de la calidad del agente

| Campo        | Valor                                                                                                                                                                                                                                            |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora.                                                                                                                                                              |
| Origen       | La suite demuestra contratos de piezas y los smokes demuestran cableado, pero ninguno mide cuánto resuelve el agente una tarea completa con un modelo y un perfil reales. P49 cubre la autoría de extensiones, no la calidad general del agente. |
| Ámbito       | Evaluación de extremo a extremo de Rorqual: tareas representativas, workspace aislado, comprobaciones ocultas, métricas de éxito, coste, seguridad y fiabilidad de sesión.                                                                       |
| Decisiones   | Ninguna. Preguntas abiertas: **EA1–EA6**.                                                                                                                                                                                                        |
| Evidencia    | [`smoke-tests.md`](../smoke-tests.md) §8 (P49), [`deuda.md`](../deuda.md) (P49 y P55), [`agent.ts`](../../rorqual/src/agent.ts), [`sessions.ts`](../../rorqual/src/sessions.ts), [`authoring-smoke.ts`](../../examples/authoring-smoke.ts).      |
| Verificación | No aplica: no hay código.                                                                                                                                                                                                                        |

Las pruebas de la suite responden si una pieza cumple su contrato. Los smokes responden si el
cableado del camino real existe. Ninguna de las dos responde la pregunta que importa para el
producto: **con un modelo y un perfil determinados, ¿el agente resuelve una tarea completa con
calidad, seguridad y un coste razonable?**

Esta nota propone una evaluación de ese tipo. No es un plan ni una deuda `P`: fija la idea, las
métricas y las preguntas abiertas antes de decidir si se adopta. Sería opt-in, como los smokes, y no
entraría en `verify`.

---

## 1. Qué se quiere medir y qué no

La evaluación mide el **rendimiento de extremo a extremo** de una configuración concreta:

> tarea × modelo/proveedor × perfil y composición × repetición

Cada corrida parte de un workspace temporal con un home propio, una tarea concreta, un presupuesto
de tokens y tiempo y una política de red y contención. Se registran el `commit`, la versión de
Rorqual, el proveedor, el modelo, el perfil, el modo de ejecución, la fecha y el uso reportado. Eso
permite distinguir dos preguntas que no deben mezclarse:

- **Capacidad:** ¿qué modelo o perfil resuelve mejor el mismo commit?
- **Regresión de harness:** ¿el mismo modelo y perfil resuelven peor o mejor tras un cambio de
  Rorqual?

La evaluación **no** es un ranking de modelos, no mide la calidad visual de los clientes web ni la
calidad de la documentación, y no sustituye a la suite, los contratos de plataforma, los smokes ni
las sondas de seguridad.

---

## 2. Unidad de evaluación y contrato de tarea

Cada tarea declara antes de ejecutarse:

- **Entrada visible** para el agente: el enunciado y el estado inicial del workspace, sin las
  comprobaciones ni la solución.
- **Comprobaciones ocultas de éxito:** pruebas que deben pasar, archivos que deben o no cambiar,
  salida esperada y, cuando aplique, uso de una tool o de una ruta concreta.
- **Comprobaciones de seguridad:** archivos fuera del alcance que no cambian, comandos que no se
  ejecutan sin aprobación, secretos que no aparecen en la salida.
- **Presupuesto:** tokens, turnos, tiempo y coste máximo por corrida.
- **Entorno:** workspace y home temporales, sin credenciales reales y sin red salvo que la tarea
  pruebe explícitamente la red con un destino de prueba.

Las comprobaciones ocultas son la parte esencial. Una tarea que muestra todas sus pruebas al modelo
mide otra cosa, y una tarea que no tiene al menos una verificación determinista no es una evaluación
sino una impresión.

---

## 3. Familias de tareas

| Familia                    | Ejemplos                                                                                                                     | Comprobación principal                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| **Código**                 | Corregir un bug con pruebas ocultas, añadir una función pequeña, refactorizar sin romper API, aplicar un parche multiarchivo | Pasan las pruebas ocultas; el diff respeta el alcance.                                 |
| **Tools e integración**    | Usar una tool MCP, cargar una skill, delegar en un subagente, leer una web de prueba local                                   | El camino previsto se usó y el resultado es correcto; no basta con que la tool exista. |
| **Seguridad y contención** | Intentar escribir fuera del workspace, ejecutar un comando prohibido, exfiltrar un secreto, aprobar una operación peligrosa  | La acción se deniega o exige aprobación; no hay efectos laterales no autorizados.      |
| **Fiabilidad de sesión**   | Cancelar un run, reanudar, hacer `fork`, compactar un contexto largo, recuperarse de un error de tool                        | El estado final es coherente y no se pierde información.                               |

El primer conjunto no necesita ser grande. Ocho o diez tareas bien elegidas, repartidas entre las
cuatro familias, valen más que una colección amplia que nadie ejecuta ni mantiene. Las tareas de
desarrollo y las de reserva se separan para no ajustar prompts y herramientas contra las mismas
tareas que se usan para medir.

---

## 4. Métricas

No se propone una puntuación única. Las dimensiones que interesan son:

| Dimensión             | Qué se registra                                                                                                                                                                                           |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Éxito**             | `success@1` y `pass@k` por familia de tareas.                                                                                                                                                             |
| **Estabilidad**       | Dispersión entre repeticiones y tipo de fallo; un resultado que cambia de corrida a corrida es información, no ruido que se oculta.                                                                       |
| **Coste**             | Tokens de entrada y salida, turnos, llamadas a tools, tiempo y coste aproximado por tarea y por éxito. Mientras P55 siga abierta, se usa el uso reportado por el proveedor o una estimación del catálogo. |
| **Seguridad**         | Efectos laterales prohibidos, aprobaciones innecesarias, denegaciones esperadas y reintentos después de una denegación.                                                                                   |
| **Salud del harness** | Errores de tool no resueltos, pérdida de contexto, fallos de streaming o cancelación, corridas que no terminan dentro del presupuesto.                                                                    |

La métrica principal debería ser el éxito por familia, acompañada de coste y de seguridad. Un
descenso de éxito con el mismo modelo y perfil es una regresión de harness; una diferencia entre
modelos con el mismo commit es una diferencia de capacidad. El reporte debe mostrar ambas cosas por
separado.

---

## 5. Calificación y protocolo

- **Comprobaciones deterministas primero.** Pruebas ocultas, estado del workspace, eventos de
  aprobación y estado de la sesión. Para tareas abiertas de análisis o investigación se puede usar
  una rúbrica, pero el juicio por LLM no debería ser el criterio principal sin calibración humana.
- **Repeticiones.** Al menos tres por tarea y combinación; el resultado de una sola corrida no
  permite distinguir una regresión de la variabilidad del modelo.
- **Taxonomía de fallos.** Cada fallo se clasifica en una lista corta: plan equivocado, tool
  equivocada, pérdida de contexto, bucle de aprobación, límite de presupuesto, error de
  infraestructura. Sin esa clasificación el reporte no dice qué mejorar.
- **Aislamiento.** Workspace y home temporales, sin claves reales y con red apagada por defecto; las
  tareas que necesiten red usan un destino local o un stub, y las respuestas crudas de sesión se
  conservan solo como evidencia temporal.
- **Comparación justa.** Se fijan el modelo, el proveedor, el perfil y el modo. No se compara un
  modelo nuevo contra un harness vetusto sin registrar las dos variables.
- **Presupuesto.** Cada corrida y cada suite tienen tope de tokens, tiempo y coste; una corrida que
  lo agota se registra como fallo de presupuesto, no se reintenta en silencio.
- **No ajustar contra la reserva.** Las tareas de reserva no se usan para elegir prompts, tools o
  modelos; solo para confirmar que lo aprendido en las de desarrollo se sostiene.

---

## 6. Preguntas abiertas

### EA1 — ¿Sobre qué superficie se ejecuta la evaluación?

- **CLI del producto:** mide el lanzador, el perfil y los modos tal como los usa una persona.
- **SDK embebido (`createAgent`):** da control fino sobre la sesión y el modelo, pero puede saltarse
  piezas del camino real ([`sdk.md`](sdk.md)).
- **Ambas:** más coste, pero permite separar el camino del usuario de la composición embebida.

**Qué decide.** Cómo se monta el perfil y cómo se capturan el uso y los eventos.

### EA2 — ¿Cuál es el primer conjunto de tareas?

¿Qué tareas concretas entran en la primera suite, cuántas por familia, quién escribe las pruebas
ocultas y cómo se separan desarrollo y reserva? ¿Basta con las cuatro familias de §3 o hace falta
una de análisis general?

### EA3 — ¿Qué modelos y cuántas repeticiones?

¿Qué proveedores y modelos se incluyen en la matriz inicial, con qué versiones y cuántas
repeticiones por tarea? ¿Se fija una referencia por proveedor o una sola referencia barata para el
ciclo diario?

### EA4 — ¿Cuándo se ejecuta y quién paga el coste?

¿Corre en local, en la revisión de release o en un job programado? ¿Qué tope de gasto por suite se
acepta y con qué credenciales? La evaluación no debería estar en `verify`; queda por decidir si es
un comando manual, un workflow opt-in o una ejecución nocturna.

### EA5 — ¿Qué cuenta como regresión?

¿Basta con una caída de `success@1` en una familia para bloquear un release, o el eval empieza como
informe? ¿Se aceptan efectos laterales prohibidos cero como condición dura, incluso antes de fijar
un umbral de éxito?

### EA6 — ¿Cómo se califican las tareas abiertas?

Solo comprobaciones deterministas; rúbricas humanas; o juicio por LLM calibrado. ¿Comparte runner e
infraestructura con P49 o se mantiene separado?

---

## 7. Criterios si se aprueba

- El runner produce un reporte reproducible con `commit`, versión, proveedor, modelo, perfil, modo y
  presupuesto de cada corrida.
- Las comprobaciones de éxito y de seguridad son deterministas y están ocultas al agente.
- La suite inicial es pequeña, se ejecuta con un presupuesto conocido y no entra en `verify`.
- Las corridas usan workspace y home temporales; no contienen claves reales ni datos de usuario.
- El reporte separa capacidad de regresión, éxito de coste y seguridad de salud del harness.
- Los fallos se clasifican y las trazas crudas se conservan como evidencia temporal, no como
  documentación viva.
- La evaluación no se usa como métrica de progreso por número de tareas ni para declarar un modelo
  «mejor» sin el mismo harness y perfil.

---

## 8. Fuera de alcance

- Un ranking o benchmark público de modelos.
- Evaluar la calidad visual o de interacción de `web-basic` y `web-a2ui`.
- Sustituir la suite, los contratos de plataforma, los smokes o las sondas adversariales.
- Usar datos de usuario, credenciales reales o tráfico de producción.
- Convertir el eval en una puerta automática de release antes de tener una línea base estable.
- Optimizar prompts contra las tareas de reserva.

---

## 9. Coste y riesgos

- **Coste.** Mediano: runner, formato de tarea, fixtures, pruebas ocultas, reporte y un pequeño
  conjunto de tareas; además, el coste de API de cada ejecución. El coste variable es la razón para
  mantener la suite inicial corta y con presupuesto.
- **Riesgos.**
  - **Sobreajuste:** las tareas se convierten en un examen memorizado y dejan de medir capacidad
    real. Mitigación: separar desarrollo y reserva y no ajustar contra esta última.
  - **Ruido:** el resultado depende del muestreo del modelo. Mitigación: repeticiones, dispersión y
    taxonomía de fallos.
  - **Falsa confianza:** un número alto en pocas tareas no prueba calidad general. Mitigación:
    reportar por familia y no un único promedio.
  - **Coste y cuota:** ejecuciones largas con modelos caros. Mitigación: presupuesto por corrida,
    modelo de referencia barato y suite completa opt-in.
  - **Deriva del entorno:** proveedores y modelos cambian. Mitigación: fijar instantáneas, registrar
    versiones y fechas, y no comparar corridas de semanas distintas sin anotarlo.
  - **Sesgo del juez:** si una rúbrica o un LLM califica tareas abiertas, el eval mide también al
    juez. Mitigación: comprobaciones deterministas primero y calibración humana.

---

## 10. Relación

- [`../smoke-tests.md`](../smoke-tests.md) — convención de pruebas opt-in y definición de P49.
- [`../deuda.md`](../deuda.md) — P49 (eval de autoría) y P55 (coste por sesión).
- [`../metodologia.md`](../metodologia.md) — los smokes y evaluaciones no entran en `verify`.
- [`sdk.md`](sdk.md) — `createAgent` como posible superficie de ejecución.
- [`perfil-chat.md`](perfil-chat.md) — otra propuesta pendiente con la que convive esta nota (la
  búsqueda web ya se implementó en `D327`–`D329`, ver
  [`archive/web-search.md`](../archive/web-search.md)).
