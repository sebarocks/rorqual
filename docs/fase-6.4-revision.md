# Revisión de la Fase 6.4 — `web`

Revisión de la entrega 6.4 tal como quedó en `eacc4a1` (implementación `509d10e`, correcciones
`A1`–`A5` en `8787634`, cobertura en `47a303f` y los ajustes de la revisión en `b0f60f9` y
`eacc4a1`), **cerrada**: ningún hallazgo es un escape de la garantía de cierre —solo se alcanzan
hosts de la allowlist y la red privada queda bloqueada—. Los cinco defectos que encontró la
auditoría previa (`A1`–`A5`) se corrigieron antes de esta revisión; la revisión de la entrega contra
el plan no añadió defectos nuevos, solo dos huecos de **cobertura** y una exclusión de workspace.

## Metadatos

| Campo                    | Valor                                                                             |
| ------------------------ | --------------------------------------------------------------------------------- |
| Commits revisados        | `509d10e` — “Fase 6.4. Implementada” y `8787634` — “Corrección: A1–A5”            |
| Rango                    | `3082eb5..eacc4a1` (plan de la 6.4 → entrega, auditoría previa y revisión)        |
| Revisión                 | 2026-10-16 (implementación + auditoría adversarial + revisión)                    |
| Estado                   | **Cerrada.** A1–A5 corregidos; F1 y F2 aplicados; sin pendientes                  |
| Decisiones               | D94 confirmada con cuatro precisiones; R1–R6; P9.11 (ventana TOCTOU del DNS)      |
| Validación de la entrega | `deno test` 366/366 en `8787634` · `smoke:web-cap` 22 · `smoke:web` 31            |
| Validación posterior     | `deno test` **368/368** · `lint` 86 · `check` · `fmt --check` 101 · smokes verdes |

## Auditoría previa (A1–A5)

Cinco defectos reales, encontrados con sondas contra el harness real y el puerto de red real antes
de la revisión de la entrega:

- **A1 · El plazo no era exigible sobre la resolución de nombres.** `Deno.resolveDns` no acepta un
  `AbortSignal`, así que un DNS que no contesta dejaba la comprobación de red privada pendiente para
  siempre: el `timeout` del provider no llegaba y la llamada colgaba. Se corrige con una carrera
  entre el resolvedor y la señal (`resolveOrAbort`), que además hace que la cancelación del run
  corte la comprobación antes de que salga ninguna petición.
- **A2 · Un cuerpo que llenaba exactamente el tope se marcaba recortado.** El recorte se decidía con
  `>=` sobre el tope, así que un cuerpo de exactamente `maxBytes` bytes se presentaba con
  `truncated: true` y el cliente no podía distinguirlo de uno cortado. Ahora la decisión es por
  sobrepaso.
- **A3 · El clasificador de direcciones denegaba cualquier nombre de host.** La comprobación de IPv4
  consideraba privado todo valor que no fuera una IPv4 con puntos, de modo que un host de la
  allowlist como `api.example.com` se rechazaba antes de resolverlo; y la de IPv6 comparaba prefijos
  de cadena, que no reconoce las formas que produce el parser de URL (`::ffff:7f00:1`) ni `::1`.
  Ahora un valor que no es una dirección no se clasifica y las IPv6 se comparan por rango numérico,
  con traducción de las IPv4 embebidas (mapeadas y NAT64).
- **A4 · `maxBodyBytes` estaba declarado pero no se aplicaba**, y el método por defecto se resolvía
  tarde, así que un `GET` con cuerpo se colaba hasta el puerto de red. La puerta de entrada resuelve
  el método primero y mide el cuerpo en **bytes** (contar unidades UTF-16 permitía hasta el triple
  con texto no ASCII).
- **A5 · Un puerto que resolvía después del plazo presentaba un 200 como éxito.** La respuesta se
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
| P4  | `[::ffff:127.0.0.1]`, `[::ffff:7f00:1]`, `[::ffff:10.0.0.1]`     | Denegados como red privada, en las dos formas                                                                  |
| P5  | `[64:ff9b::127.0.0.1]` (NAT64)                                   | Denegado como red privada                                                                                      |
| P6  | `[2606:4700::1111]` (pública)                                    | Permitido                                                                                                      |
| P7  | `Location: http://0x7f000001:9/` por el puerto **real**          | Revalidado en el salto y denegado (allowlist; el host ya es loopback)                                          |
| P8  | `Location: //127.0.0.1:9/` (relativo al protocolo)               | Revalidado y denegado                                                                                          |
| P9  | Cadena de redirects sin fin, por el puerto real                  | `Too many redirects (>5)`                                                                                      |
| P10 | Redirect 301/302 con `POST` y cuerpo                             | Degrada a `GET` y descarta el cuerpo                                                                           |
| P11 | `allowPrivateNetworks: false` con `127.0.0.1` en la allowlist    | Denegado por red privada antes de tocar la red                                                                 |
| P12 | `exämple.com` y su punycode, en las dos direcciones              | El parser pasa a punycode y la allowlist compara exacto: sin ambigüedad                                        |
| P13 | IPv4 en decimal, hex de 8 dígitos, hex por partes y octal        | Todas normalizan a `127.0.0.1`; el bloqueo de red privada las ve igual                                         |
| P14 | Redirect cross-origin con `authorization`, `cookie` y una propia | Sin el segundo host en la allowlist se deniega; declarado, recibe `auth:null cookie:null` y conserva la propia |
| P15 | Cabeceras repetidas en la respuesta (`set-cookie` doble)         | Pares separados en el array plano; las de lista se unen (`x-repeat: 1, 2`), como en `fetch`                    |

## Veredicto

El núcleo de la entrega es sólido, y lo es por una razón comprobable: la política se aplica **en el
único sitio por el que pasa toda petición**. `WebService.fetch` resuelve la primera URL con la misma
función (`resolveTarget`) con la que resuelve cada salto de redirect, así que no hay una segunda vía
que se salte la allowlist o el bloqueo de red privada; y la autorización de las mutaciones vive en
el servicio, no en el clasificador de la tool, así que también cubre al llamador directo
(`session.service("web")`). Las tres propiedades que la garantía de cierre necesita quedaron
verificadas con sondas contra el puerto **real** y no solo contra el falso: la allowlist se
comprueba antes de que salga nada, el bloqueo de red privada se comprueba por nombre y por dirección
resuelta —con las IPv4 embebidas traducidas, que es donde más fácil se cuela una dirección privada—,
y cada salto de redirect vuelve a pasar por las dos.

Lo que la auditoría previa encontró estaba en los **bordes del cálculo y del tiempo**, no en la
estructura: un plazo que la resolución de nombres podía dejar sin efecto (`A1`), un cuerpo que cabía
justo y se marcaba recortado (`A2`), un clasificador que confundía «no es una IPv4» con «es privada»
y denegaba cualquier nombre de host (`A3`), un tope declarado que no se aplicaba (`A4`) y una
respuesta que llegaba tarde y se presentaba como éxito (`A5`). Los cinco se corrigieron con su
prueba. `A3` es el más instructivo: el clasificador era **demasiado** conservador y rompía la
capacidad entera, que es el riesgo simétrico al que se persigue cuando se escribe a mano una lista
de bloqueo.

La revisión de la entrega contra el plan no añadió defectos: los dos hallazgos (`F1`, `F2`) son de
cobertura y de higiene del workspace. Lo que no está cubierto es la ventana entre la comprobación de
red privada y la conexión real (**P9.11**), declarada y acotada, con el mismo tratamiento que P9.7
dio a la ventana de `fs`: es un límite del runtime, no de la política escrita.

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
ya excluía `research/` por la misma razón —un clon que no es código del proyecto y que no debe
formatearse, lintearse ni probarse—, así que la exclusión nueva sigue el precedente en vez de
inventar uno.

**Decisión (R2) · Aplicada.** `.scratch/` entra en `exclude` (workspace), `fmt.exclude`,
`lint.exclude` y `test.exclude`, además de `.gitignore`.

## Decisiones (R1–R6)

| #  | Decisión                                                                                         | Estado   | Dónde quedó                  |
| -- | ------------------------------------------------------------------------------------------------ | -------- | ---------------------------- |
| R1 | La degradación de 301/302 con `POST` queda fijada con prueba                                     | Aplicada | `web.test.ts`                |
| R2 | `.scratch/` se excluye de workspace, `fmt`, `lint` y `test`, como `research/`                    | Aplicada | `deno.json` / `.gitignore`   |
| R3 | El plazo se hace exigible sobre la resolución con una carrera contra la señal (`resolveOrAbort`) | Aplicada | `web.ts` + 2 pruebas (A1)    |
| R4 | El recorte se decide por sobrepaso y el tope de cuerpo se mide en bytes UTF-8                    | Aplicada | `web.ts` + 3 pruebas (A2/A4) |
| R5 | Las IPv6 se clasifican por rango numérico, con las IPv4 embebidas traducidas (mapped y NAT64)    | Aplicada | `web.ts` + pruebas (A3)      |
| R6 | Un puerto que resuelve después del plazo no presenta el resultado como éxito                     | Aplicada | `web.ts` + prueba (A5)       |

## Nota sobre el alcance de la auditoría

La auditoría previa se hizo con sondas propias contra el harness y el puerto de red **reales**
(P1–P15), y sus cinco defectos (`A1`–`A5`) están corregidos y probados. Una segunda pasada
independiente —delegada, sobre vectores que esta revisión no duplicó: IDN por `punycode` en el
transporte real, retirada de `approval` en caliente durante una mutación, `details` desmesurados y
frames del transporte— se detuvo sin entregar informe: la cobertura efectiva de esta revisión es la
de las sondas P1–P15. Si una pasada posterior encuentra algo, se registra como corrección con su
propia entrada en el registro, como se hizo con `A1`–`A5`.

## Dónde vive cada cosa

| Pieza                             | Dónde                                        |
| --------------------------------- | -------------------------------------------- |
| Contratos `Web*`                  | `rorqual/src/contracts.ts` (bloque de `web`) |
| Política, red privada y redirects | `rorqual/src/capabilities/web.ts`            |
| Tool `http_fetch`                 | `rorqual/src/capabilities/web.ts`            |
| Pruebas de la capacidad           | `rorqual/tests/web.test.ts` (66)             |
| Prueba del tope en bytes          | `rorqual/tests/web.test.ts` (A4)             |
| Smoke del puerto real de red      | `examples/web-capability-smoke.ts`           |
| Documentación de uso              | `examples/README.md` (nota de `web`)         |
