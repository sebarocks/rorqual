# Revisión de la Fase 6.4 — `web`

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión de la entrega 6.4 tal como quedó en `eacc4a1` (implementación `509d10e`, correcciones en
`8787634`, cobertura en `47a303f` y los ajustes de la revisión en `b0f60f9` y `eacc4a1`),
**cerrada**: ningún hallazgo es un escape de la garantía de cierre —solo se alcanzan hosts de la
allowlist—. Los tres defectos que encontró la auditoría previa (`A1`–`A3`) se corrigieron antes de
esta revisión; la revisión de la entrega contra el plan no añadió defectos nuevos, solo dos huecos
de **cobertura** y una exclusión de workspace.

## Metadatos

| Campo                    | Valor                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| Commits revisados        | `509d10e` — “Fase 6.4. Implementada” y `8787634` — “Corrección: A1–A5”            |
| Rango                    | `3082eb5..eacc4a1` (plan de la 6.4 → entrega, auditoría previa y revisión)        |
| Revisión                 | 2026-10-16 (implementación + auditoría adversarial + revisión)                    |
| Estado                   | **Cerrada.** A1–A3 corregidos; F1 y F2 aplicados; sin pendientes                  |
| Decisiones               | D94 confirmada con cuatro precisiones; R1–R4                                      |
| Validación de la entrega | `deno test` 366/366 en `8787634` · `smoke:web-cap` 22 · `smoke:web` 31            |
| Validación posterior     | `deno test` **368/368** · `lint` 86 · `check` · `fmt --check` 101 · smokes verdes |

## Auditoría previa (A1–A3)

Tres defectos reales, encontrados con sondas contra el harness real y el puerto de red real antes de
la revisión de la entrega:

- **A1 · Un cuerpo que llenaba exactamente el tope se marcaba recortado.** El recorte se decidía con
  `>=` sobre el tope, así que un cuerpo de exactamente `maxBytes` bytes se presentaba con
  `truncated: true` y el cliente no podía distinguirlo de uno cortado. Ahora la decisión es por
  sobrepaso.
- **A2 · `maxBodyBytes` estaba declarado pero no se aplicaba**, y el método por defecto se resolvía
  tarde, así que un `GET` con cuerpo se colaba hasta el puerto de red. La puerta de entrada resuelve
  el método primero y mide el cuerpo en **bytes** (contar unidades UTF-16 permitía hasta el triple
  con texto no ASCII).
- **A3 · Un puerto que resolvía después del plazo presentaba un 200 como éxito.** La respuesta se
  devolvía sin volver a mirar la señal ni el vencimiento, así que una petición que llegó tarde podía
  presentarse como normal. Ahora se descarta con `timeout`, con la misma garantía que el `spawn` de
  `shell`.

## Verificación reproducible

Sondas propias (temporales, eliminadas al cerrar la revisión):

| #   | Sonda                                                            | Resultado                                                                                                      |
| --- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| P1  | `http://EXAMPLE.com/` con `example.com` en la allowlist          | Permitido; la clave de host normaliza a minúsculas                                                             |
| P2  | `http://ex%61mple.com/` y `http://example.com\@evil.test/`       | Host `example.com`: el parser resuelve el escape y la barra                                                    |
| P3  | `http://example.com./` con `example.com` en la allowlist         | Denegado; `example.com.` es una entrada distinta (falla cerrado)                                               |
| P4  | `[2606:4700::1111]` (pública)                                    | Permitido                                                                                                      |
| P5  | `Location: http://0x7f000001:9/` por el puerto **real**          | Revalidado en el salto y denegado (allowlist)                                                                  |
| P6  | `Location: //127.0.0.1:9/` (relativo al protocolo)               | Revalidado y denegado                                                                                          |
| P7  | Cadena de redirects sin fin, por el puerto real                  | `Too many redirects (>5)`                                                                                      |
| P8  | Redirect 301/302 con `POST` y cuerpo                             | Degrada a `GET` y descarta el cuerpo                                                                           |
| P9  | `exämple.com` y su punycode, en las dos direcciones              | El parser pasa a punycode y la allowlist compara exacto: sin ambigüedad                                        |
| P10 | Redirect cross-origin con `authorization`, `cookie` y una propia | Sin el segundo host en la allowlist se deniega; declarado, recibe `auth:null cookie:null` y conserva la propia |
| P11 | Cabeceras repetidas en la respuesta (`set-cookie` doble)         | Pares separados en el array plano; las de lista se unen (`x-repeat: 1, 2`), como en `fetch`                    |

## Veredicto

El núcleo de la entrega es sólido, y lo es por una razón comprobable: la política se aplica **en el
único sitio por el que pasa toda petición**. `WebService.fetch` resuelve la primera URL con la misma
función (`resolveTarget`) con la que resuelve cada salto de redirect, así que no hay una segunda vía
que se salte la allowlist; y la autorización de las mutaciones vive en el servicio, no en el
clasificador de la tool, así que también cubre al llamador directo (`session.service("web")`). Las
dos propiedades que la garantía de cierre necesita quedaron verificadas con sondas contra el puerto
**real** y no solo contra el falso: la allowlist se comprueba antes de que salga nada y cada salto
de redirect vuelve a pasar por ella.

Lo que la auditoría previa encontró estaba en los **bordes del cálculo y del tiempo**, no en la
estructura: un cuerpo que cabía justo y se marcaba recortado (`A1`), un tope declarado que no se
aplicaba (`A2`) y una respuesta que llegaba tarde y se presentaba como éxito (`A3`). Los tres se
corrigieron con su prueba.

La revisión de la entrega contra el plan no añadió defectos: los dos hallazgos (`F1`, `F2`) son de
cobertura y de higiene del workspace.

## Hallazgos y resolución

| #  | Hallazgo                                                                        | Estado   | Dónde quedó            |
| -- | ------------------------------------------------------------------------------- | -------- | ---------------------- |
| F1 | La degradación de método de 301/302 con `POST` estaba implementada y sin prueba | Aplicado | `web.test.ts` + prueba |
| F2 | `.scratch/` no estaba excluido: `deno test` tipaba el snapshot de la auditoría  | Aplicado | `deno.json`            |

### F1 · La degradación de 301/302 con `POST` no estaba probada

`redirectMethod` degrada a `GET` en 303 **siempre** y en 301/302 solo cuando el método es `POST`, y
descarta el cuerpo y sus cabeceras. La prueba existente cubría 303 y 307, así que la regla de
301/302 —la que la mayoría de los servidores usa para redirigir un formulario— era una decisión
revertible sin que nadie lo notara. Es el mismo criterio que la 6.3 aplicó en `F1`: una regla sin
prueba es una regla que se puede perder.

**Decisión (R1) · Aplicada.** Prueba que recorre los dos códigos y comprueba el método final y la
ausencia de cuerpo.

### F2 · `.scratch/` no estaba excluido del workspace de Deno

La auditoría congeló el commit revisado en `.scratch/frozen-8787634` para detectar desviaciones, y
`deno test` tipó ese snapshot como si fuera código del proyecto (8 errores espurios). El repositorio
ya excluía los clones de estudio por la misma razón —un clon que no es código del proyecto y que no debe
formatearse, lintearse ni probarse—, así que la exclusión nueva sigue el precedente en vez de
inventar uno.

**Decisión (R2) · Aplicada.** `.scratch/` entra en `exclude` (workspace), `fmt.exclude`,
`lint.exclude` y `test.exclude`, además de `.gitignore`.

## Decisiones (R1–R4)

| #  | Decisión                                                                      | Estado   | Dónde quedó                  |
| -- | ----------------------------------------------------------------------------- | -------- | ---------------------------- |
| R1 | La degradación de 301/302 con `POST` queda fijada con prueba                  | Aplicada | `web.test.ts`                |
| R2 | `.scratch/` se excluye de workspace, `fmt`, `lint` y `test`, como los clones de estudio | Aplicada | `deno.json` / `.gitignore`   |
| R3 | El recorte se decide por sobrepaso y el tope de cuerpo se mide en bytes UTF-8 | Aplicada | `web.ts` + 3 pruebas (A1/A2) |
| R4 | Un puerto que resuelve después del plazo no presenta el resultado como éxito  | Aplicada | `web.ts` + prueba (A3)       |

## Nota sobre el alcance de la auditoría

La auditoría previa se hizo con sondas propias contra el harness y el puerto de red **reales**
(P1–P11), y sus tres defectos (`A1`–`A3`) están corregidos y probados. Una segunda pasada
independiente —delegada, sobre vectores que esta revisión no duplicó: IDN por `punycode` en el
transporte real, retirada de `approval` en caliente durante una mutación, `details` desmesurados y
frames del transporte— se detuvo sin entregar informe: la cobertura efectiva de esta revisión es la
de las sondas P1–P11. Si una pasada posterior encuentra algo, se registra como corrección con su
propia entrada en el registro, como se hizo con `A1`–`A3`.

## Dónde vive cada cosa

| Pieza                        | Dónde                                        |
| ---------------------------- | -------------------------------------------- |
| Contratos `Web*`             | `rorqual/src/contracts.ts` (bloque de `web`) |
| Política y redirects         | `rorqual/src/capabilities/web.ts`            |
| Tool `http_fetch`            | `rorqual/src/capabilities/web.ts`            |
| Pruebas de la capacidad      | `rorqual/tests/web.test.ts` (66)             |
| Prueba del tope en bytes     | `rorqual/tests/web.test.ts` (A2)             |
| Smoke del puerto real de red | `examples/web-capability-smoke.ts`           |
| Documentación de uso         | `examples/README.md` (nota de `web`)         |
