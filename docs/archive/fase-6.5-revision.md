# Revisión de la Fase 6.5 — intercepción, metadata y reversibilidad

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión de la entrega 6.5 tal como quedó en `461aefd` (“Fase 6.5. Implementada”), con la corrección
`A1` de la auditoría previa en `dbf305f`, **cerrada**: ningún hallazgo es un escape de la garantía
de cierre —ninguna operación que toca un puerto externo queda sin clase registrada, y una
actualización de política no cruza de sesión ni se confunde con un cambio de identidad—. La
auditoría previa encontró un defecto de **integridad del log** (`A1`), corregido antes de esta
revisión; la revisión de la entrega contra el plan añadió tres huecos de documentación (`F1`–`F3`) y
uno de encuadre del modelo (`F4`), sin defectos nuevos.

## Metadatos

| Campo                    | Valor                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| Commits revisados        | `461aefd` — “Fase 6.5. Implementada” y `dbf305f` — “Corrección: A1 y cobertura”   |
| Rango                    | `ecf9246..dbf305f` (plan de la 6.5 → entrega y auditoría previa)                  |
| Revisión                 | 2026-10-16 (implementación + auditoría adversarial + revisión)                    |
| Estado                   | **Cerrada.** A1 corregido; F1–F4 aplicados; sin pendientes                        |
| Decisiones               | D95–D96 confirmadas con cuatro precisiones; R1–R5; P9.12                          |
| Validación de la entrega | `deno test` 390/390 en `461aefd` · smokes `store`/`shell`/`web-cap`/`http`/`web`  |
| Validación posterior     | `deno test` **401/401** · `lint` 88 · `check` · `fmt --check` 103 · smokes verdes |

## Auditoría previa (A1)

Un defecto real, encontrado con una sonda contra el harness real (store + `.jsonl` en memoria):

- **A1 · Un `type` en la metadata sobrescribía el tipo del registro de auditoría.** El store
  construía el registro con `{ type: "operation", ...metadata }`, así que una emisión con una clave
  `type` propia la escribía al final y ganaba: la línea quedaba como `{"type":"message",…}` sin
  mensaje, el lector la rechazaba y **la sesión entera iba a cuarentena**. El guardia
  `isOperationMetadata` solo miraba `service`, `operation` y `reversibility`, así que no lo veía, y
  el vector está al alcance de cualquier componente in-process que despache el hook. Se corrige
  construyendo el registro **campo a campo**, y la prueba
  `una emisión no puede cambiar el tipo del
  registro de auditoría` falla contra el código anterior
  (sonda reproducible) y pasa con el fix. Es un defecto de integridad del log, no de la garantía de
  cierre: la capacidad seguía ejecutando su política; lo que se perdía era la legibilidad de la
  sesión.

## Verificación reproducible

Sondas propias (temporales, eliminadas al cerrar la revisión; las que fijan garantías quedaron como
pruebas):

| #  | Sonda                                                                | Resultado                                                                                   |
| -- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| P1 | Metadata con `type:"message"` despachada por el hook                 | El registro sigue siendo `operation`; sin el fix, la sesión se ponía en cuarentena (**A1**) |
| P2 | `ctx.fs.limits` mutado tras leerlo                                   | La política no cambia: la instantánea es una copia, no una referencia viva                  |
| P3 | `tools.pre_execute` que deniega y observador de `tools.post_execute` | El waterfall de resultado no se despacha: sin resultado no hay intercepción                 |
| P4 | `approval.update({timeoutMs})` con una solicitud pendiente           | La solicitud conserva su plazo y se resuelve por su id                                      |
| P5 | Cadena de un redirect con un solo `web.fetch`                        | Un único registro `operation`, con la clase del método pedido                               |
| P6 | `fs.readTextFile` con un stream SSE abierto                          | `lastSeq()` sigue en `0`: la metadata no entra en el stream de transporte (D86)             |
| P7 | `.jsonl` con `{"type":"operation","service":"fs"}`                   | La sesión va a cuarentena: el lector no acepta un registro de auditoría malformado          |
| P8 | Observador de `capability.operation` que lanza                       | La operación termina bien y el fallo se cuenta en `observerErrors()`                        |

## Veredicto

**Cerrada.** Las cuatro afirmaciones de la entrega se sostienen:

1. **Política viva por sesión.** `fs`, `shell`, `web` y `approval` aceptan `update(patch)` sin
   recargar la fiber; el estado mutable nace en cada `apply`, así que el mismo `Component` montado
   en dos sesiones no comparte política (probado para `fs` y para la autoridad de `approval`), y
   `limits` es la instantánea vigente.
2. **La actualización distingue política de identidad.** Las claves de identidad o proveedor
   (`roots`, `cwdRoots`, `hosts`, `commands`, `methods`, `fileSystem`, `runner`, `fetch`,
   `environment`, `createId`) y cualquier clave desconocida lanzan `TypeError`; los valores
   inválidos lanzan el mismo error que el montaje.
3. **Metadata registrada.** Cada operación que toca un puerto emite
   `{ service, operation,
   reversibility }` por `capability.operation` antes del efecto; el store
   lo persiste como `{"type":"operation",…}` y lo escribe **antes** del mensaje que lo provocó; una
   operación denegada por la política no emite.
4. **Intercepción de resultados.** `tools.post_execute` acepta, reemplaza y veta el resultado; el
   veto llega al agent loop como un mensaje `tool` y el run termina; un observador que lanza veta
   con `crashed` y el fallo se cuenta. El agent loop y el contrato SSE no cambian.

## Hallazgos y resolución

### F1 · El alcance de `tools.post_execute` no estaba dicho

El waterfall solo ve **resultados con éxito**: si el cuerpo de la tool lanza, el error sigue su
camino sin pasar por el hook. El contrato decía «intercepción del resultado», que se puede leer como
«de la llamada». Se documenta en `ToolExecutionResult` y en el README de ejemplos, y una prueba fija
que una llamada denegada por `tools.pre_execute` no llega al waterfall de resultado.

### F2 · `approval.update` no reprograma una solicitud pendiente

El plazo de una solicitud se fija al pedirla; una actualización de `timeoutMs` aplica a las
siguientes y no a las que ya esperan. Es la lectura correcta de «operaciones futuras», pero no
estaba dicha: se documenta en `ApprovalService.update` y una prueba fija que la solicitud en vuelo
se resuelve por su id después de un `update`.

### F3 · `maxBodyBytes` es política viva pero no está en `WebLimits`

`web.update` acepta `maxBodyBytes` y lo aplica, pero `WebService.limits` —`timeoutMs`, `maxBytes`,
`maxRedirects`— no lo expone porque describe el cuerpo de la **respuesta**. La asimetría es
deliberada y ahora está dicha en `WebPolicyUpdate`; añadirlo a `WebLimits` habría cambiado un
contrato de la 6.4 para ganar introspección de un límite de petición.

### F4 · El hook de auditoría es de confianza, y no estaba encuadrado

`capability.operation` es un hook in-process: cualquier componente puede despacharlo y, por tanto,
forjar un registro. Es un límite del modelo —Stroma no es un sandbox, como dice el paper— y no un
defecto de la entrega, pero el README lo presentaba sin decirlo. Se añade la advertencia: la
garantía es que la capacidad declara la clase y el store la persiste, no que un componente no pueda
mentir.

## Decisiones (R1–R5)

- **R1 · La intercepción de resultados cubre solo el camino feliz.** Un fallo de la tool es un
  mensaje `tool` con su error, como antes; observarlo o reemplazarlo exigiría otro hook y queda
  fuera. El veto de un resultado ya entregado sí está cubierto.
- **R2 · La autoridad viva no toca operaciones en vuelo.** Una solicitud pendiente conserva su plazo
  y su política de decisión; `update` gobierna lo que empieza después. Reprogramar una espera en
  curso sería cambiar las reglas a mitad de la operación.
- **R3 · `maxBodyBytes` no entra en `WebLimits`.** Se mantiene la forma del contrato de la 6.4; el
  límite de petición se documenta donde se actualiza.
- **R4 · La auditoría no es a prueba de un componente hostil.** Es el mismo límite que el paper
  declara para el modelo de composición (confinamiento de acceso, no aislamiento). El endurecimiento
  real es `isolate`/sandbox, fuera de esta fase.
- **R5 · `compensable` sigue sin operación.** El tipo se conserva porque la clasificación del paper
  lo pide y la escritura de `fs` con compensación declarada es **P9.2**; hoy no hay ninguna
  operación de esa clase.

## Nota sobre el alcance de la auditoría

La auditoría y la revisión se hicieron con los **puertos falsos** —filesystem, runner y red en
memoria— y con el store real sobre un `.jsonl` en memoria. No se tocaron procesos, red externa ni
disco: los puertos reales de Deno los cubren `smoke:shell`, `smoke:web-cap`, `smoke:http`,
`smoke:web` y `smoke:store`, que se ejecutaron tras la corrección y siguen verdes. La ventana de
`fs`/`shell` por descriptor (**P9.7**) sigue abierta y es ajena a esta entrega; la auditoría no la
reabre.

## Dónde vive cada cosa

- **Contratos.** `rorqual/src/contracts.ts`: `Reversibility`, `OperationMetadata`,
  `ToolExecutionResult`, los hooks `tools.post_execute` y `capability.operation`, los cuatro
  `*PolicyUpdate`, `update` en los cuatro servicios y la mudanza de `ApprovalPolicy`/
  `ApprovalPolicyContext` (reexportados desde `capabilities/approval.ts`).
- **Política viva compartida.** `rorqual/src/capabilities/policy.ts`: `readPolicyPatch` y los
  validadores que antes duplicaban `shell` y `web`.
- **Capacidades.** `capabilities/fs.ts`, `capabilities/shell.ts`, `capabilities/web.ts` y
  `capabilities/approval.ts`: estado mutable en `apply`, `limits` como getter, metadata, y
  descripciones de tool computadas al leerlas.
- **Seam de tools.** `rorqual/src/providers.ts`: `tools.post_execute` tras el cuerpo de la tool.
- **Auditoría.** `rorqual/src/sessions.ts`: registro `operation`, observador del hook con cola de
  escrituras serializada, y lector que acepta y salta el tipo.
- **Pruebas.** `rorqual/tests/interception.test.ts` (33) y el ajuste de `fs.test.ts` (el bus es
  dependencia obligatoria de `fs`).
- **Documentación.** `docs/fase-6-plan.md` (sección 6.5 concretada), `stroma-rorqual.md` (párrafo de
  la Fase 6), `examples/README.md` (política viva y auditoría) y `rorqual/mod.ts` (tipos nuevos).
