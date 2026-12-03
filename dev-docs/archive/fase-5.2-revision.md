# Revisión de la Fase 5.2 — API interactiva HTTP/SSE

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión del commit `c7e48f4`, **aplicada**: R2–R10 están implementadas en el mismo árbol y R1 queda
como regla de proceso sin cambio de código. Las decisiones duras viven en `dev-docs/development-log.md`
como D62–D74 y la deuda diferida como P8.5–P8.9.

## Metadatos

| Campo            | Valor                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------- |
| Commit revisado  | `c7e48f4` — “Fase 5.2. Implementacion” (`cb98bbc..c7e48f4`)                                         |
| Revisión         | 2026-09-30 (hallazgos) · 2026-10-01 (corrección)                                                    |
| Estado           | **Aplicada.** R2–R10 implementadas; R1 registrada como regla de proceso                             |
| Decisiones       | R1–R10; R2–R10 aplicadas, R1 sin cambio de código                                                   |
| Validación final | `deno test` 160/160 · `deno lint` · `deno task check` · `deno fmt --check` · `deno task smoke:http` |

## Veredicto

La fase entregó lo que declaraba y la validación del log era reproducible: las siete rutas del plan,
el `inject` del transporte sin `llm`, autenticación que falla cerrado, bus con backlog y secuencia,
lease de lectura que resuelve P8.7 y 19 pruebas nuevas. Lo que faltaba no era el camino feliz sino
**borde de transporte**, un **hueco de contrato** que la Fase 5.3 iba a consumir tal cual y una
**reincidencia de proceso** que la propia 5.1 había dejado escrita como regla.

## Hallazgos y resolución

| #       | Hallazgo                                                                              | Severidad       | Resolución         |
| ------- | ------------------------------------------------------------------------------------- | --------------- | ------------------ |
| **F1**  | El cambio de plan viajó en el commit de implementación (reincidencia de F2/R9)        | Medio (proceso) | R1 — regla         |
| **F2**  | La autenticación fallida no pasaba por el rate limit                                  | Medio-Bajo      | R2 → **D68**       |
| **F3**  | La cota del bus era de eventos, no de bytes; sin timeout de cuerpo ni tope de streams | Medio-Bajo      | R3 → **D68/D72**   |
| **F4**  | Historial y stream no se podían unir sin perder eventos                               | Medio           | R4 → **D69**       |
| **F5**  | `run.failed` retransmitía el error crudo del proveedor                                | Medio-Bajo      | R5 → **D70**       |
| **F6**  | Errores de dominio sin `code` acababan en `500 internal`                              | Bajo            | R6 → **D71**       |
| **F7**  | Parámetro con codificación inválida → 500 en vez de 400                               | Bajo            | R7 → **D71**       |
| **F8**  | El frame `ready` informaba la secuencia global, no la de la sesión                    | Bajo            | R8 → **D73**       |
| **F9**  | Huecos de cobertura (heartbeat, abort, saturación vía SSE, bind real)                 | Bajo            | R9 — 12 pruebas    |
| **F10** | Sin CORS ni preflight: la 5.3 cross-origin no arrancaba                               | Medio-Bajo      | R10 → **D74**      |
| **F11** | Endurecimiento menor (token en claro, comparación por longitud, `/health`)            | Informativo     | Parcial → **P8.9** |

### F1 · El plan se corrigió en el commit que lo motivó

La etapa 0 decía que la corrección de `stroma-rorqual.md` “viaja en un cambio aparte, como manda la
convención” (`dev-docs/development-log.md`), pero el commit de implementación la incluía. **Resuelto
como regla:** esta corrección no toca el plan; el puntero de deuda del plan (`D62–D67`) queda por
actualizar en un cambio aparte.

### F2 · El rate limit no cubría el forcejeo de credencial

`#authorize` retornaba antes de `#limit`, así que el único canal que un atacante controla —presentar
tokens— no tenía throttle. **Resuelto (D68):** el límite corre antes de autenticar y los intentos
fallidos se cobran a una cubeta compartida, que acota a quien rota tokens.

### F3 · El backpressure acotaba eventos, no bytes

La propiedad de D62 (“un cliente lento no bloquea al agent loop”) se cumplía; lo que no existía era
cota de memoria por cliente. **Resuelto (D68/D72):** el cuerpo de la petición tiene plazo (408) y la
respuesta SSE tiene presupuesto de bytes medido en la estrategia de cola: el frame que no cabe
cierra el stream con `stream_overflow` y libera el lease. Medido: 400 eventos de 100 KB sin lector
cierran a ~1 MiB (el presupuesto) en vez de retener ~25 MB.

### F4 · Historial y stream no se podían unir

`GET /sessions/:id` no publicaba marca de secuencia y el stream sin `since` empezaba en vivo, así
que lo ocurrido entre ambas lecturas se perdía en silencio. **Resuelto (D69):** el detalle devuelve
`lastSeq` por sesión y el flujo detalle → `events?since=lastSeq` está probado de extremo a extremo.

### F5 · `run.failed` sacaba el error crudo del proveedor

D64 valía para el grafo de componentes, no para el flujo de datos: el error del upstream llegaba
íntegro a los clientes por SSE. **Resuelto (D70):** se propaga el status y el cuerpo queda en el
proceso por `onResponseError`.

### F6 y F7 · Errores que no eran 500

`open` durante un borrado lanzaba `Error` pelado (→ 500) y un parámetro mal codificado lanzaba
`URIError` fuera del mapeo (→ 500). **Resuelto (D71):** `HarnessError` `conflict` e `invalid_input`.

### F8 · `ready.seq` era global

**Resuelto (D73):** `ready` lleva la marca de la sesión y el `since` pedido; el valor autoritativo
para reanudar es el `id` del último frame.

### F9 · Cobertura

**Resuelto (R9):** 12 pruebas nuevas —marca por sesión y unión historial/stream, forcejeo de
credencial, parámetro mal codificado, vencimiento de cuerpo, bind inyectable con dirección y
shutdown, CORS y preflight, heartbeat, desbordamiento con liberación del lease, tope de streams,
cierre por teardown y conflicto al abrir durante el borrado—.

### F10 · CORS

`OPTIONS` respondía 404 y no había política de origen. **Resuelto (D74):** mismo origen por defecto
(sin cabeceras) y allowlist explícita con preflight por rutas registradas, leída de
`RORQUAL_HTTP_ORIGINS` en el ejemplo.

### F11 · Menores

Quedan en **P8.9** junto con lo que no se corrigió: timeouts de cabeceras/ocioso, tope de conexiones
y observabilidad de `dropped()`.

## Decisiones (R1–R10)

| #   | Decisión                                                                | Dónde quedó       |
| --- | ----------------------------------------------------------------------- | ----------------- |
| R1  | Corrección del plan y estado de fase en commit propio                   | Regla de proceso  |
| R2  | Rate limit también sobre credenciales fallidas                          | **D68**           |
| R3  | Cota de bytes, cierre por desborde, tope de streams y timeout de cuerpo | **D68**, **D72**  |
| R4  | Marca de secuencia en el detalle de sesión                              | **D69**           |
| R5  | Sanear errores del proveedor antes de publicarlos                       | **D70**           |
| R6  | Errores de dominio siempre con `HarnessError`                           | **D71**           |
| R7  | `URIError` de parámetros → `invalid_input`                              | **D71**           |
| R8  | `ready` con el punto de reanudación de la sesión                        | **D73**           |
| R9  | Pruebas de heartbeat, abort, saturación, bind y bordes                  | 12 pruebas nuevas |
| R10 | Mismo origen por defecto con allowlist configurable                     | **D74**           |

## Deuda que queda

| Id       | Qué                                                                              | Cuándo resolverla                                      |
| -------- | -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **P8.5** | Single-writer de la persistencia JSONL                                           | Cuando la misma configuración la abran varios procesos |
| **P8.8** | Modos de evento (`parallel`/`serial`/`waterfall`)                                | Fase 6 (approval e intercepción)                       |
| **P8.9** | Timeouts de cabeceras/ocioso, tope de conexiones y observabilidad de `dropped()` | Antes de exponer la API fuera de `127.0.0.1`           |

## Verificación

```
deno test             → 160 passed | 0 failed
deno lint             → Checked 62 files
deno task check       → sin errores
deno fmt --check      → Checked 68 files
deno task smoke:http  → 9 comprobaciones contra un socket real
```

Los tests verdes de la entrega original describían el camino feliz; los de la corrección nacieron de
los hallazgos y cubren los bordes que faltaban.

## Dónde vive cada cosa

- **Decisiones y deuda:** `dev-docs/development-log.md` — D62–D74, P8.5–P8.9.
- **Plan y fases siguientes:** `stroma-rorqual.md` — la 5.3 consume `lastSeq` y la allowlist de
  origen; el puntero `D62–D67` queda por actualizar a `D62–D74` en un cambio aparte (R1).
- **Verificación manual del transporte:** `deno task smoke:http` (`examples/http-smoke.ts`).
- **Recorrido HTTP y códigos:** `examples/README.md`.
