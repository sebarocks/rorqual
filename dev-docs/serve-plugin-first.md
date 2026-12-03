# `serve` plugin-first

## Metadatos

| Campo        | Valor                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Propuesta.** Sin aprobar: no hay entregas comprometidas ni decisiones cerradas.                                         |
| Superado por | [`modo-serve.md`](modo-serve.md): diseño vigente de `serve` y `web`.                                                      |
| Ámbito       | Transporte HTTP del harness (`httpComponent`), lanzador, hosts y despliegue de extensiones.                               |
| Sujeto       | Repartir `serve` según D131 y abrir su superficie a contribuciones persistentes de artefactos de perfil.                  |
| No toca      | Modelo de sesión, formato `.jsonl`, contrato HTTP/SSE, cliente web (se retira) y nivel 3.                                 |
| Evidencia    | Lectura del código actual y de DSH. Sin prototipo; las capacidades descritas son hipótesis.                               |
| Deuda        | Propone **P21** (descomposición de `serve`), a registrar si se aprueba. P14 cubre `fs`, `shell` y `web` como capacidades. |

> **Documento histórico.** Lo sustituye [`modo-serve.md`](modo-serve.md), que se implementó en M18
> (D179). `httpComponent` y `rorqual/src/http.ts`, citados abajo, se retiraron: sus enlaces ya no
> resuelven y se conservan para leer la propuesta en su contexto.

---

## 1. Qué se propone

Que `serve` cumpla la directriz plugin-first y que un artefacto de perfil —instalado por el agente y
aprobado por hash— pueda **añadir** a la superficie de forma persistente. El cliente web se retira
mientras se trabaja aquí; su plan vive aparte en
[`cliente-web-borrador.md`](archive/cliente-web-borrador.md).

Tres resultados concretos:

1. El runtime conserva el contrato, el enforcement y las invariantes; la política y las rutas pasan
   a componentes.
2. Un artefacto con `mount: "profile"` corre una sola vez por proceso, puede registrar rutas en la
   superficie y proveer servicios a otros artefactos de perfil.
3. El modo sigue siendo composición en código: **no** se implementa el nivel 3.

## 2. Por qué ahora

- **Nadie usa la superficie.** El cliente actual no arranca: `web/app.js` importa
  `./lib/streaming.js` y ese módulo no está en el mapa de ningún host
  ([hosts/deno/src/assets.ts:27](../hosts/deno/src/assets.ts#L27)), así que el grafo de módulos
  falla con `404`. Su único smoke importa un archivo inexistente
  ([examples/web-smoke.ts:37](../examples/web-smoke.ts#L37)). Retirarlo no rompe nada.
- **La directriz ya señala el hueco.** D131 reconoce que `shell` y `web` tienen la misma forma
  concentrada y que su revisión queda pendiente ([plugin-first.md:191](plugin-first.md#L191));
  `serve` no figura en P14 ni en ninguna ficha.
- **El despliegue ya existe.** M14/M16 instalan, aprueban por `(perfil, id@hash)` y auditan. Lo que
  falta no es el mecanismo de despliegue, sino que el artefacto **alcance la superficie**.

## 3. Los niveles, y por qué este plan no los necesita

No hay un documento canónico que numere los niveles. Las definiciones están dispersas y conviene
citarlas tal como están:

- **Nivel 2** — plugins de host con el perfil como unidad de despliegue y aprobación humana
  ([a2ui/ui-generativa.md §11](a2ui/ui-generativa.md)). Es el modelo vigente (M14/M16).
- **Nivel 3** — «todo es plugin, incluidos los modos, el transporte y el cliente; el perfil como
  lista de plugins con dependencias» ([fase-14-plan.md:359](archive/fase-14-plan.md#L359)),
  registrado como **dirección no comprometida** por D163
  ([development-log.md:1217](development-log.md#L1217)) y como deuda P19.
- **Nivel 1** — implícito: composición en código, sin despliegue. Es el estado anterior a M14.

Este plan se queda en nivel 2 y cierra dos piezas suyas: **S3** (montaje en el contexto de perfil,
hoy reservado) y los **seams de superficie**. El nivel 3 solo haría falta para _reemplazar_ el modo
—transporte, shell, composición del arranque—; aquí se trata de _añadir_ a él.

## 4. Estado actual

Checklist §7 de D131 aplicado a `serve`:

| #  | Pregunta                                                   | Hoy | Evidencia                                                                                                                                |
| -- | ---------------------------------------------------------- | --- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | ¿El contrato vive en el núcleo y no nombra ningún host?    | ✅  | `HttpRoute` y `HarnessError` en `contracts.ts`; el bind es un puerto de plataforma                                                       |
| 2  | ¿La política que decide permiso es un componente?          | ❌  | token único y `allowAnonymous` dentro de `HttpRuntime` ([http.ts:637](../rorqual/src/http.ts#L637))                                      |
| 3  | ¿El backend es un puerto o un plugin?                      | ✅  | `ports.serve` ([launcher/src/modes/serve.ts](../launcher/src/modes/serve.ts))                                                            |
| 4  | ¿Las tools son componentes separados?                      | n/a | no hay tools en esta capacidad                                                                                                           |
| 5  | ¿La presentación se alimenta del contrato?                 | ⚠️  | los JSON son contrato, pero las rutas del contrato viven en el módulo del runtime ([http.ts:156](../rorqual/src/http.ts#L156))           |
| 6  | ¿Un llamador directo recibe las mismas invariantes?        | ✅  | todo pasa por `fetch` ([http.ts:556](../rorqual/src/http.ts#L556)); SSE registra su propia ruta ([sse.ts:57](../rorqual/src/sse.ts#L57)) |
| 7  | ¿Sin política montada, falla cerrado?                      | ✅  | sin `--token` ni `--anonymous` no arranca                                                                                                |
| 8  | ¿Hay seams para observar o decidir sin tocar el núcleo?    | ⚠️  | `httpServer.register` sí; para auditar solo hay un callback `logger` ([http.ts:77](../rorqual/src/http.ts#L77))                          |
| 9  | ¿La composición por defecto monta la política segura?      | ✅  | `serve` monta http + sse (+ assets) y genera token si falta                                                                              |
| 10 | ¿Una extensión puede inyectar o reemplazar sin recomponer? | ❌  | un artefacto corre en el árbol de cada sesión (S1) y no alcanza el proceso                                                               |

La asimetría que ordena el trabajo: **el enforcement ya es un punto único** —nada se salta auth,
cuota, CORS ni el sobre de error— pero la **decisión** vive dentro del runtime y las rutas del
contrato conviven con él en el mismo módulo de 895 líneas.

## 5. La decisión central: dónde se monta la superficie

Hecho del sustrato: cada sesión monta su árbol sobre un `Context` nuevo, no sobre un hijo del
contexto del proceso ([modelo-extensiones.md:64](../dev-docs/modelo-extensiones.md#L64)). El `httpServer` lo
provee el proceso. Por eso un artefacto montado en la sesión **no puede verlo**: no hay camino.

| Alternativa                                        | Qué es                                                                                                                | Veredicto                                                                    |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **A1 · S3-lite**                                   | Un contexto de perfil, hijo del proceso y hermano de las sesiones, donde corren los artefactos con `mount: "profile"` | **Recomendada**                                                              |
| A2 · Exponer la superficie al árbol de sesión      | Serviría para añadir rutas desde la sesión                                                                            | Imposible sin cambiar el sustrato: el árbol de sesión no es hijo del proceso |
| A3 · El lanzador monta los artefactos directamente | Equivale a S3 con otro nombre                                                                                         | Rechazada: duplica la semántica de montaje                                   |

**S3-lite no comparte servicios con las sesiones.** Sirve para registrar rutas en la superficie y
para proveer servicios de proceso; no para inyectar servicios en cada sesión. Convertir las sesiones
en hijas del contexto de perfil —para compartir servicios— es **S3-full**, una decisión distinta y
más cara que este plan no necesita.

## 6. Diseño propuesto

### 6.1 Reparto núcleo / plugin

| Pieza                                                            | Hoy                            | Después                                             | Dónde                |
| ---------------------------------------------------------------- | ------------------------------ | --------------------------------------------------- | -------------------- |
| Dispatch, preflight, CORS mecánica, cuota, sobre de error, lease | `HttpRuntime`                  | igual                                               | Núcleo               |
| Enforcement de auth (denegar sin principal)                      | `HttpRuntime`                  | igual                                               | Núcleo               |
| Decisión de auth (quién es el llamador)                          | `#authorize` con token         | `authComponent`; `bearerTokenComponent` por defecto | Plugin/política      |
| Orígenes permitidos y valores de cuota                           | flags del componente           | componentes de política                             | Plugin/política      |
| Rutas del contrato (16)                                          | `sessionRoutes()` en `http.ts` | `sessionRoutesComponent`                            | Componente de núcleo |
| SSE                                                              | componente                     | igual                                               | Componente           |
| Assets del cliente                                               | mapa por host                  | **se retira** con el cliente                        | —                    |
| Rutas de extensiones                                             | no existen                     | `httpServer.register` desde un artefacto de perfil  | Extensión            |

El núcleo conserva lo que D131 llama enforcement: la comparación en tiempo constante, la cubeta de
intentos fallidos, la exención de `/health`, el mapa de códigos a estados y la garantía de que toda
ruta registrada pasa por ahí.

### 6.2 Contrato de contribución

- **Manifiesto:** gana `mount: "session" | "profile"`, con `session` por defecto. El campo entra en
  el hash que se aprueba, así que el alcance de montaje no puede cambiar sin una aprobación nueva.
  `scope` sigue reservado para la _declaración_ (perfil vs sesión), que es otra cosa.
- **`provides`:** declara el aporte a la superficie (`http.route`, y el vocabulario que se elija)
  para que el grafo y la tarjeta lo muestren.
- **Montaje:** el artefacto inyecta `httpServer` y registra rutas; S2 valida el `inject` contra el
  árbol de perfil, y una inyección que no resuelve se rechaza nombrando el servicio.
- **Capacidades:** el `CapabilityReport` no cambia. Se muestra en la tarjeta e **informa**; no
  condiciona la instalación.

### 6.3 Ensamblaje

El lanzador monta el proceso y, después, el contexto de perfil con los artefactos que declaran
`mount: "profile"`. El oyente puede empezar antes: `httpServer.register` es dinámico —una ruta
registrada después de `listen` se atiende igual, no hay caché—, así que lo único que importa es que
el contexto de perfil exista antes de la primera petición que dependa de él.

Queda fuera de este plan el roster de cliente. Cuando exista, sí impondrá orden estricto: la
superficie se compone al arrancar y un cambio exige recarga.

### 6.4 Persistencia y recarga

- Instalar es persistente: índice del perfil, aprobación por hash y rastro en el log.
- El efecto en la superficie llega en el **siguiente arranque**. No hay HMR.
- Una recarga de perfil —desmontar el contexto y volver a montarlo— es posible y posterior; no hace
  falta para que el cambio sea persistente.

### 6.5 Aprobación y capacidades

- La tarjeta muestra hash, `mount`, `provides`/`consumes` y el reporte de capacidades.
- `install_extension` valida el `mount` y sigue exigiendo aprobación
  ([extension-tools.ts:70](../rorqual/src/capabilities/extension-tools.ts#L70)).
- El reporte informa: un autor que mienta no queda contenido. Es la postura de
  [confianza.md:35](../dev-docs/confianza.md#L35) y el plan no la cambia.

### 6.6 Observabilidad

Hoy solo hay `logger`. Se propone un seam en `httpServer` (registro de observadores por ámbito) con
un evento por petición atendida y por denegación, para que un despliegue audite sin reemplazar el
transporte. Es el punto 8 del checklist y la deuda más antigua de esta capacidad.

## 7. Lo que DSH bloquea

DSH demuestra que la superficie se puede extender de forma persistente; también deja partes
deliberadamente cerradas. Conviene decidir si las copiamos:

| Pieza                            | En DSH                                                     | Por qué                          | Propuesta para Rorqual                                                           |
| -------------------------------- | ---------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------- |
| Shell/frontend                   | Bloqueado: `dist` de ensamblaje, «never user config»       | El chrome es producto            | Igual: el shell es producto; las regiones son el seam (ver borrador del cliente) |
| Entradas requeridas del arranque | Bloqueadas: si están presentes y habilitadas deben activar | El modo no puede quedar a medias | Igual: runtime, contrato y SSE son núcleo; lo extensible son rutas y política    |
| Instalación                      | Directa (`dsh plugin` → pnpm), sin gate de capacidades     | Su postura de confianza          | Aprobación por hash (ya) y reporte informativo                                   |
| Sandbox                          | No hay; el host corre in-process                           | Su postura                       | Igual, declarado en `confianza.md`                                               |
| Transporte                       | Reemplazable por composición; Desktop ya lo cambió por IPC | Necesario para escritorio        | Reemplazable **solo por composición en código**, no por artefacto                |
| Auditoría de plugins             | Débil: no hay log de auditoría                             | No es su objetivo                | Seam de observación (§6.6)                                                       |

La diferencia con DSH no está en qué se bloquea, sino en **quién puede añadir**: allí un paquete
npm; aquí un artefacto de perfil aprobado por hash, con el agente como vía de instalación.

## 8. Entregas

| #  | Entrega                      | Qué hace                                                                                                                                                | Verificación                                                             | Depende de |
| -- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------- |
| E0 | Retirar el cliente           | Borra `web/app.js`, `web/lib/`, `web/styles.css`, sus tests y `examples/web-smoke.ts`; deja `web/index.html` como marcador; reduce los mapas a esa ruta | `serve --ui` sirve el marcador; ningún import roto                       | —          |
| E1 | Separar runtime y contrato   | `http-runtime` (dispatch/enforcement/errores) y `sessionRoutesComponent`; `httpServer.register` intacto                                                 | Los tests de `http.ts` pasan sin cambios de contrato                     | E0         |
| E2 | Auth como componente         | `authComponent` con `authenticate` → principal; default bearer; sin política, 401 salvo `/health`                                                       | Un componente de prueba concede y otro deniega; el enforcement no cambia | E1         |
| E3 | Contexto de perfil (S3-lite) | El lanzador monta los artefactos con `mount: "profile"` en un contexto hijo del proceso                                                                 | Un artefacto de prueba registra una ruta y la ruta responde              | E2         |
| E4 | Contribución y manifiesto    | `mount` en el manifiesto y en el hash; `provides` para rutas; `install_extension` valida                                                                | Instalar, aprobar, reiniciar y ver la ruta; retirar y verla desaparecer  | E3         |
| E5 | Observabilidad               | Seam de observación por petición                                                                                                                        | Un observador recibe atendidas y denegadas                               | E2         |
| E6 | Ejemplo y smoke              | Un artefacto que añade una ruta, instalado por el agente                                                                                                | `smoke` con `curl`: instalar → aprobar → reiniciar → `curl` → retirar    | E4         |
| E7 | Documentación                | `guia-uso` §4.2/§4.3, `plugin-first` §8, `modelo-extensiones` (S3), `confianza`                                                                         | Revisión de docs; sin enlaces rotos                                      | E6         |

E0 puede ir en paralelo con E1. E1 y E2 son orden interno; E3 y E4 son la extensión; E5 es
independiente de E4.

## 9. Tests

- **Runtime:** dispatch, preflight, cuota, sobre de error y lease, sin cambios de comportamiento.
- **Auth:** principal válido, inválido, ausente y `/health` exento; sin `authComponent`, 401.
- **S3-lite:** montaje y desmontaje del contexto de perfil; dos artefactos con el mismo `id` chocan;
  el `inject` que no resuelve se rechaza (S2).
- **Contribución:** ruta registrada desde un artefacto de perfil; duplicado rechazado; retirada
  efectiva.
- **Aprobación:** el hash cubre `mount` y `provides`; cambiar el manifiesto invalida la aprobación.
- **Fail-closed:** sin token ni `--anonymous` el proceso no arranca; sin ruta, 404 con sobre.

## 10. Riesgos

- **S3-lite toca el lanzador.** Es el único cambio de ensamblaje; si se cuela S3-full, el plan se
  desborda.
- **Dos fuentes de verdad.** El `mount` del manifiesto y el `inject` del componente pueden
  contradecirse; la validación debe fallar cerrado y nombrar el campo.
- **Sin recarga.** Un cambio instalado por el agente no se ve hasta reiniciar; hay que decirlo en la
  tarjeta, o el usuario creerá que falló.
- **Confianza.** Un artefacto de perfil corre in-process y ve servicios de proceso; la aprobación es
  la única barrera. No se promete contención.
- **Compatibilidad.** `mount` es un campo nuevo del manifiesto: las aprobaciones existentes no lo
  declaran, y el default `session` las mantiene válidas.

## 11. No objetivos

- Nivel 3: modos como plugins, perfil como lista, transporte reemplazable por artefacto.
- HMR o recarga en vivo del perfil.
- Cliente web: se rehace después, contra el contrato que salga de aquí.
- S3-full: sesiones hijas del contexto de perfil y servicios compartidos.
- Sandbox, gate de capacidades o contención de código in-process.
- Cambios al contrato HTTP, al formato de sesión o al modelo de aprobación.

## 12. Decisiones a tomar

1. **¿S3-lite o superficie cerrada?** Recomendación: S3-lite, porque sin ella el requisito
   «extensible desde el agente» no se cumple.
2. **¿El montaje de perfil es opt-in (`mount: "profile"`) o implícito (todo artefacto que inyecte
   `httpServer`)?** Recomendación: opt-in explícito, hasheado y aprobado.
3. **¿`authComponent` reemplazable o política fija del lanzador?** Recomendación: componente con
   bearer por defecto; el lanzador solo genera el token.
4. **¿Recarga de perfil ahora o solo reinicio?** Recomendación: solo reinicio en este plan.
5. **¿Retirar `--ui` o dejar un marcador?** Recomendación: marcador, para conservar el servidor de
   assets como banco de pruebas del roster futuro.

## 13. Relación

- **D131 / [`plugin-first.md`](plugin-first.md):** aplica la directriz a `serve` como P14 la aplica
  a `fs`.
- **M14/M16 ([`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md)):** usa el despliegue existente; añade
  S3-lite y el `mount` al manifiesto.
- **P14:** sigue siendo la deuda de `fs`, `shell` y `web`; este plan no la toca.
- **P19:** el nivel 3 sigue sin comprometerse.
- **[`cliente-web-borrador.md`](archive/cliente-web-borrador.md):** depende de este plan; consume el
  contrato de superficie y el roster.
- **A2UI ([`a2ui/ui-generativa.md`](a2ui/ui-generativa.md)):** idea distinta; este plan no la requiere
  y su prototipo vive aparte (D288).
