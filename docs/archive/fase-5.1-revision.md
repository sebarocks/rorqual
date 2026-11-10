# Revisión de la Fase 5.1 — Plugins interactivos locales

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión del commit `65919bf`, **cerrada**: los siete hallazgos están resueltos o convertidos en
deuda con identificador. Este documento es el resumen final —hallazgos con su resolución, decisiones
y qué dejó cada etapa—; las decisiones duras viven en `docs/development-log.md` como D56–D61 y la
deuda diferida como P8.4–P8.7. La versión extensa de la revisión, con la evidencia línea a línea y
el registro de cada etapa, queda en el historial de git.

## Metadatos

| Campo            | Valor                                                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------- |
| Commit revisado  | `65919bf` — “Fase 5.1. Implementada” (`4b33d7c..65919bf`)                                            |
| Revisión         | 2026-09-25 (hallazgos) · 2026-09-28 (verificación y corrección)                                      |
| Estado           | **Cerrada.** F1–F7 resueltos; deuda P8.4–P8.7 registrada y enlazada desde el plan                    |
| Decisiones       | R1–R10 aprobadas y aplicadas                                                                         |
| Validación final | `deno test` 129/129 · `deno lint` · `deno task check` · `deno fmt --check` · `deno task smoke:store` |

## Veredicto

La fase entregó el camino feliz y lo que declaraba el log: componentes con `inject`/`provide`,
teardown por fiber, cancelación por `AbortController`, persistencia JSONL y tests que pasaban. Lo
que faltaba no era funcionamiento sino **arquitectura para las fases siguientes**: la composición de
sesión no era declarativa, el arranque construía todo por adelantado, el contrato de eventos nacía
ambiguo y la persistencia se caía entera ante un archivo dañado. Nada de eso impedía usar la 5.1;
todo eso se volvía caro con un servidor HTTP/SSE encima.

## Hallazgos y resolución

| #      | Hallazgo                                                                         | Severidad       | Resolución                   |
| ------ | -------------------------------------------------------------------------------- | --------------- | ---------------------------- |
| **F1** | Composición de sesión hardcodeada, un árbol raíz por sesión y arranque eager     | Alto            | R2/R3 → **D57**, **D61**     |
| **F2** | La especificación se reescribió en el mismo commit que la implementación         | Medio (proceso) | R9 → **D56**, **P8.4**       |
| **F3** | Eventos duplicados (`run.message` + `tool.*`) y fan-out sincrónico sin semántica | Medio-Alto      | R4/R5 → **D60**, **P8.6**    |
| **F4** | Un `.jsonl` corrupto abortaba el arranque; sin cuarentena ni single-writer       | Medio-Alto      | R7/R8 → **D59**, **P8.5**    |
| **F5** | `SessionStore.remove` esquivaba el lock y el borrado no era transaccional        | Medio           | R6 → **D58**                 |
| **F6** | Los tests no cubrían el camino real de la CLI ni `run.failed`                    | Medio           | Etapa 1                      |
| **F7** | Detalles menores de UX y validación                                              | Bajo            | Etapa 3; un punto descartado |

### F1 · La sesión no era declarativa

`#build()` escribía a mano el árbol de cada sesión y `restore()` construía todos los árboles antes
de que el usuario pidiera nada; la causa próxima era el `get(id)` sincrónico del contrato, que
obliga a tener la sesión ya montada. La sesión además exponía un `ToolSet` distinto del que
ejecutaba el agente. **Resuelto:** la composición es una opción (`composition`) y las sesiones se
abren bajo demanda con `open(id)`; medido, tres sesiones en disco producen cero árboles al arrancar.

### F2 · El plan se adaptó al código

La viñeta que pedía contextos derivados se reescribió para que coincidiera con lo implementado, y la
limitación real —un provider por key, sin namespaces lógicos— quedó presentada como diseño deseado.
**Resuelto:** viñeta restaurada, D56 registrada como desviación con camino de vuelta (**P8.4**) y
una regla nueva en las convenciones: los cambios de plan no viajan en el commit que los motivó.

### F3 · Dos canales para el mismo hecho

Un mensaje `tool` se publicaba como `run.message` y como `tool.result`; las llamadas del assistant,
dentro del mensaje y como `tool.call`. El `publish` sincrónico, además, descartaba en silencio los
fallos de los observadores. **Resuelto:** `run.message` es el único canal y el ciclo de las tools se
deriva de los roles; la semántica sincrónica queda declarada en el contrato y los fallos se cuentan
y se exponen por un hook. El modo no bloqueante es **P8.6**.

### F4 · Persistencia frágil

Cualquier línea inválida abortaba el arranque del harness, sin cuarentena, sin single-writer y con
una ventana TOCTOU entre listar y leer. **Resuelto:** el archivo ilegible se aparta a `.corrupt` y
el arranque continúa, la carrera se cerró en el puerto de filesystem y la validación cubre todos los
campos del mensaje. El single-writer entre procesos queda como **P8.5**.

### F5 · Locks y borrado

`remove` era público y podía desmantelar el árbol bajo una ejecución en vuelo, y borraba el archivo
antes de disponer el árbol. **Resuelto:** la autoridad vive en el dueño de las sesiones
(`idle/running/removing` con leases) y el borrado es transaccional con tumba; la CLI gana `/delete`
y el manager perdió `removeSession`.

### F6 · Cobertura

No existía ninguna prueba del camino real de la CLI ni de `run.failed`. **Resuelto:** el archivo
pasó de 5 a 19 pruebas; las dos que describían los defectos nacieron en rojo contra el código de
entonces.

### F7 · Menores

Truncado de `tool.result` en la CLI, normalización de `directory` y el `ctx.effect` que se acumulaba
entre invocaciones. El cuarto punto —los permisos de `examples/cli.ts`— se descartó al verificarlo:
el comando documentado ya era correcto.

## Decisiones (R1–R10)

Todas aprobadas y aplicadas. Esta tabla es el índice hacia donde quedó cada una.

| #   | Decisión                                                                 | Dónde quedó       |
| --- | ------------------------------------------------------------------------ | ----------------- |
| R1  | Árbol raíz por sesión en la 5.x; aislamiento por scope en la Fase 8      | **D56**, **P8.4** |
| R2  | La composición de sesión es configuración, no código del store           | **D57**, **D61**  |
| R3  | `list()` metadata + `open(id)` con caché; el `get` sincrónico se elimina | **D61**           |
| R4  | `run.message` canónico; sin eventos `tool.*`                             | **D60**           |
| R5  | `publish` sincrónico declarado; backpressure diferido                    | **D60**, **P8.6** |
| R6  | La autoridad del borrado vive en el dueño de las sesiones                | **D58**           |
| R7  | Cuarentena no destructiva y validación completa del transcript           | **D59**           |
| R8  | Single-writer como deuda explícita                                       | **P8.5**          |
| R9  | Plan restaurado; D56 como desviación con camino de vuelta                | **D56**           |
| R10 | `ManagedSession.tools` es el toolset que el agente ejecuta               | **D61**           |

## Qué dejó cada etapa

| Etapa | Resultado                                                                                                                                    |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **0** | Plan restaurado, D56 como desviación, deuda P8.4–P8.7 y regla de proceso para cambios de plan                                                |
| **1** | Cinco pruebas nuevas: CLI real con cancelación, `run.failed`, corrupción, borrado bajo ejecución y coherencia de tools                       |
| **2** | Cuarentena de transcripts ilegibles, TOCTOU cerrada en el puerto, `isMessage` completo, `session.corrupt`, `quarantined()` y aviso en la CLI |
| **3** | Leases y máquina de estados, borrado transaccional con tumba, `/delete`, `run.failed` vía `run.done`, `session.restored` y los menores de F7 |
| **4** | Un único canal de eventos, semántica de `publish` declarada y fallos de observador contados                                                  |
| **5** | Composición configurable, apertura bajo demanda, `start` asíncrono y `tools` real de la sesión                                               |
| **6** | Deuda enlazada desde el plan y smoke opt-in del store contra el sistema de archivos real                                                     |

## Deuda que queda

| Id       | Qué                                                                            | Cuándo resolverla                            |
| -------- | ------------------------------------------------------------------------------ | -------------------------------------------- |
| **P8.4** | Aislamiento lógico por sesión (`isolate`); hoy cada sesión usa un árbol propio | Fase 8, como prevé el plan                   |
| **P8.5** | Single-writer de la persistencia JSONL (lease, generaciones inmutables)        | Antes de que la 5.2 admita más de un proceso |
| **P8.6** | Publicación no bloqueante, buffer de arranque y modos de evento                | Antes de exponer SSE                         |
| **P8.7** | Lease de lectura para observadores largos                                      | Con el transporte de la 5.2                  |

## Verificación

```
deno test             → 129 passed | 0 failed | 0 ignored
deno lint             → Checked 53 files
deno task check       → sin errores
deno fmt --check      → Checked 58 files
deno task smoke:store → 9 comprobaciones contra el sistema de archivos real
```

Los tests verdes no contradicen los hallazgos: confirman que el camino feliz funciona, no que la
arquitectura escale ni que los bordes estén cubiertos. De eso último se ocupan ahora las pruebas de
la etapa 1 y el smoke opt-in.

## Dónde vive cada cosa

- **Decisiones y deuda:** `docs/development-log.md` — D56–D61, P8.4–P8.7, convenciones y la
  comparación con los patrones de `research/deepseek-harness` citados en cada entrada de deuda.
- **Plan y fases siguientes:** `stroma-rorqual.md` — la Fase 5.1 apunta a P8.4/P8.5, la 5.2 a
  P8.6/P8.7 y la Fase 8 a P8.4.
- **Verificación manual del store:** `deno task smoke:store` (`examples/session-store.ts`).
- **Revisión extensa:** historial de git de este archivo.
