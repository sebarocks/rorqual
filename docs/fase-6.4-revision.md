# Revisión de la Fase 6.4 — `web`

Revisión de la entrega 6.4. **En curso**: la implementación quedó en `509d10e` (con `3296cda` de
ruido y `8787634`/`47a303f` de las correcciones de la auditoría previa). El veredicto, los hallazgos
`F1`–`Fn` y las decisiones `R1`–`Rn` se completan al cerrar la revisión.

## Metadatos

| Campo                    | Valor                                                                         |
| ------------------------ | ----------------------------------------------------------------------------- |
| Commits revisados        | `509d10e` — “Fase 6.4. Implementada” y `8787634` — “Corrección: A1–A5”        |
| Rango                    | `3082eb5..47a303f` (plan de la 6.4 → entrega y auditoría previa)              |
| Revisión                 | 2026-10-16 (implementación + auditoría adversarial + revisión)                |
| Estado                   | **En curso**                                                                  |
| Decisiones               | D94 confirmada con precisiones; P9.11 (ventana TOCTOU del DNS)                |
| Validación de la entrega | `deno test` 366/366 en `8787634` · `smoke:web-cap` 22 · `smoke:web` 31        |
| Validación posterior     | `deno test` 367/367 · `lint` 86 · `check` · `fmt --check` 100 · smokes verdes |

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

## Hallazgos y resolución

_Pendiente de completar al cerrar la revisión._

## Decisiones (R1–Rn)

_Pendiente de completar al cerrar la revisión._

## Dónde vive cada cosa

| Pieza                             | Dónde                                        |
| --------------------------------- | -------------------------------------------- |
| Contratos `Web*`                  | `rorqual/src/contracts.ts` (bloque de `web`) |
| Política, red privada y redirects | `rorqual/src/capabilities/web.ts`            |
| Tool `http_fetch`                 | `rorqual/src/capabilities/web.ts`            |
| Pruebas de la capacidad           | `rorqual/tests/web.test.ts` (65)             |
| Smoke del puerto real de red      | `examples/web-capability-smoke.ts`           |
| Documentación de uso              | `examples/README.md` (nota de `web`)         |
