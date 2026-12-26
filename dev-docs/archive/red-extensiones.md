# Red de las extensiones: ¿allowlist o aprobación?

> **Histórico.** Implementado; la postura vigente vive en [`../confianza.md`](../confianza.md) y la
> deuda pendiente de red en [`../deuda.md`](../deuda.md) (`P35`, `P39`). Se conserva como registro
> de diseño.

| Campo     | Valor                                                                                                                                                                                                             |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen    | La pregunta «¿qué hosts?» de la autoría: la respuesta propuesta es **todos**. D94, D116 y D145 explican por qué hoy hay una allowlist                                                                             |
| Estado    | **Implementado (noviembre de 2026).** Allowlist opcional (ausente = todos), `web` montado con `web: true` y autorización por llamada. Queda pendiente el sandbox de red y la aprobación en el árbol del proceso   |
| Ámbito    | Control de red de la capacidad `web`, de la tool `http_fetch` y de las extensiones; comparación con el corpus de `research/`                                                                                      |
| Evidencia | Código de `rorqual/`, `hosts/` y `launcher/`; `research/codex`, `research/deepseek-harness`, `research/opencode`, `research/kilocode`; [`comparativa-harnesses.md`](../../research/comparativa-harnesses.md) §3.3 |
| Relación  | [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md), [`extensiones-en-escala.md`](extensiones-en-escala.md), [`confianza.md`](../../dev-docs/confianza.md), **P35** y **P39**                         |

## 0. Cómo leerlo

La pregunta que originó esta nota es de autoría: si una extensión necesita red, ¿qué hosts se
declaran? La respuesta corta es **todos**, y esta nota explica por qué la allowlist actual no es la
forma correcta de decirlo, qué hacen los otros harness del corpus y qué habría que cambiar.

La conclusión, si se lee una sola sección, es la §6: la allowlist estática era una política de
**despliegue** que se diseñó cuando el único camino de red era la tool; para un producto con
integraciones el conjunto de hosts es abierto, y el control que escala es la **aprobación por
llamada** con reglas guardadas, más el sandbox para la frontera real. La allowlist quedó como tope
de cumplimiento para un despliegue que lo necesite, no como el mecanismo por defecto. La §7 dice qué
está hecho y qué falta.

## 1. Qué hay hoy

La capacidad `web` es un servicio y una tool (`http_fetch`). Cada petición:

1. valida y normaliza la URL (solo `http`/`https`);
2. comprueba el host contra la **allowlist, si hay** (`host` o `host:port`, sin comodines);
3. revalida esa allowlist en cada redirect;
4. comprueba el método contra una lista (por defecto `GET` y `HEAD`);
5. pide **autorización siempre**: `web.fetch` para una lectura y `web.mutate` para una mutación;
6. aplica plazo, tope de bytes y tope de saltos.

`hosts` es **opcional**: ausente significa todos
([`web.ts`](../../rorqual/src/capabilities/web.ts#L138-L157)). Un despliegue que necesite un tope de
cumplimiento lo declara en código; el perfil no puede fijarlo, solo plazos, métodos y topes
([`CAPABILITY_KEYS`](../../rorqual/src/composition.ts#L210-L218)). Los tres hosts montan `web` con
`web: true` y sin allowlist ([`root.ts`](../../hosts/deno/src/root.ts#L176-L207)); una extensión
`session` que declare `consumes: ["web"]` la recibe. Un `mode` sigue teniendo red por `ports.fetch`
**sin** la puerta de `web`.

## 2. Por qué existe

La allowlist no salió de una necesidad de las extensiones: salió de la Fase 6.4, cuando el único
camino de red del agente era la tool.

- **D94** montó `web` con validación, normalización, allowlist por salto y bloqueo de red privada.
- **D116** retiró el bloqueo de red privada y su `WebResolver` por la ventana TOCTOU del DNS, y dejó
  escrito que «la allowlist es el control que carga el peso».
- **D145** fijó que `shell` y `web` solo se montan con allowlist del entrypoint, porque el perfil no
  puede inventar red ni comandos.

El modelo de amenaza es razonable: el agente no es confiable (inyección de prompt), y si el modelo
puede pedir cualquier URL, puede sacar del workspace lo que haya leído. La allowlist acota **a dónde
puede ir el dato**. Es una política de egreso, no un cortafuegos de proceso.

Lo que la allowlist **no hacía**:

- no cubría `shell`: la allowlist de comandos es por ejecutable, no por argumentos, así que `git`
  podía salir a la red sin pasar por `http_fetch`;
- no cubría un `mode`, que usa el `fetch` crudo del host;
- no cubría el proceso: la red del host sigue abierta para todo lo demás (**P35**);
- no distinguía por llamada: un host autorizado quedaba autorizado para siempre y para cualquier
  método de lectura;
- no podía expresar «todos», que es justo lo que una integración necesita.

Lo que la aprobación tampoco cubre: `shell`, un `mode` y el proceso siguen teniendo su propia red.
La aprobación es una puerta por petición; la frontera de proceso es el sandbox (**P35**/P39).

## 3. Qué hacen los otros

El corpus no tiene un cortafuegos de hosts en la capa de la tool como mecanismo principal. Tiene
tres posturas, y Rorqual es la única que eligió la cuarta.

| Sistema               | Control de red                                                                                                           | Allowlist estática             | Aprobación por llamada | Sandbox de red                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------ | ---------------------- | ---------------------------------------------- |
| **Rorqual**           | `web` con allowlist de hosts del entrypoint; `fetch` directo prohibido por lint                                          | Sí, exacta y no vacía          | Solo métodos que mutan | No (**P35**/P39)                               |
| **DSH**               | `web_fetch` anónimo a destinos públicos validados; sin allowlist                                                         | No                             | No                     | No: el sandbox es de archivos y no reclama red |
| **OpenCode**          | `webfetch` con permiso por URL, reglas wildcard y `save`                                                                 | No: reglas por URL             | Sí                     | No                                             |
| **Kilo**              | Hereda OpenCode; sandbox con perfiles de FS, red y entorno, opt-in                                                       | Reglas de permiso              | Sí                     | Sí, apagado por defecto                        |
| **Codex**             | Sandbox con `network_access` binario; aprobación por petición con host, puerto y protocolo; reglas persistentes por host | No estática: reglas aprendidas | Sí                     | Sí (SO) + firewall de contenedor               |
| **pi**                | Nada: permisos del proceso; el usuario containeriza                                                                      | No                             | No                     | Externalizada                                  |
| **Hermes / Autolith** | Aislamiento por entorno (Docker, SSH, Modal, `cl-exec-sandbox`)                                                          | No aplica                      | Sí (comando)           | La frontera es el entorno                      |

**DSH** es el caso más cercano a «todos»: `web_fetch` está montado por defecto y permite peticiones
anónimas `http`/`https` a destinos públicos validados, **sin aprobación por llamada**, y su nota
dice explícitamente que la validación de destino público «no impide la salida de datos públicos». Es
una decisión consciente: el producto acepta el egreso y lo documenta.

**OpenCode y Kilo** mueven el control a la aprobación: `webfetch` llama a
`permission.assert({ action: "webfetch", resources: [url] })` con reglas wildcard y opción de
guardar, así que el humano decide por URL y puede recordar la decisión. No hay lista de hosts en el
proveedor.

**Codex** separa los dos planos: el sandbox decide si hay red (`NetworkAccess::Restricted` o
`Enabled`) y, cuando la hay, una aprobación por petición lleva `host`, `protocol` y `port`, con
enmiendas persistentes por host. El firewall de dominios de su devcontainer es operativo, no la
política de la tool.

**pi** no tiene permisos ni sandbox y lo dice; **Hermes** y **Autolith** externalizan la frontera en
el entorno de ejecución. Ninguno confía en una lista estática dentro del harness.

## 4. Diagnóstico

La allowlist de Rorqual estaba **bien planteada para el producto de la Fase 6.4** y **mal planteada
para el de ahora**:

1. **Nació cuando la red era una tool, no una capacidad de integración.** Un agente de código que
   lee el workspace necesita una lista corta: el proveedor del modelo, la documentación, un par de
   APIs. Una extensión que habla con Telegram, Slack o GitHub necesita un conjunto abierto.
2. **Es una política de despliegue en el sitio equivocado.** El entrypoint es código; el usuario no
   puede ampliar la lista sin tocar el host, y el perfil no puede declararla (D142 lo prohíbe
   explícitamente). El resultado práctico es que la capacidad no se monta y la red se resuelve por
   la puerta de atrás: `shell` con `git` o un `mode` con `fetch` crudo.
3. **Duplica el control que ya existe.** Rorqual tiene un seam de aprobación por llamada con
   política por clase, reglas persistentes y auditoría durable. Una allowlist estática es una
   segunda política, menos expresiva y sin decisión humana por operación.
4. **Da una sensación de cortafuegos que no es.** La allowlist solo cubre `http_fetch`; el proceso,
   `shell` y los modos quedan fuera. Si la intención es contener la red, el sitio es el sandbox
   (**P35**/P39), no el proveedor de la tool.
5. **No podía decir «todos».** Y «todos» es la respuesta honesta para una integración: el conjunto
   de hosts no se conoce de antemano.

## 5. Opciones

| Opción                                      | Qué hace                                                                                           | Coste                                    | Riesgo                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------- |
| **Mantener la allowlist**                   | El entrypoint enumera hosts; el perfil no puede ampliarla                                          | Cero                                     | Las integraciones no existen o van por `shell`/`mode`; falsa sensación de control |
| **`hosts: "all"` + aprobación por llamada** | La tool pide autorización por URL (o por host la primera vez) y el humano decide; reglas guardadas | Medio: un `kind` nuevo, política y tests | Fatiga de aprobación si no hay reglas guardadas                                   |
| **`hosts: "all"` sin aprobación**           | Como DSH: destinos públicos, sin preguntar                                                         | Bajo                                     | Egreso libre; solo aceptable si el producto lo asume y lo documenta               |
| **Allowlist opcional por despliegue**       | Por defecto todos; un despliegue que necesita un tope la fija en código                            | Bajo                                     | Dos modos de operación que hay que probar                                         |
| **Sandbox de red**                          | La frontera real: contenedor o proxy con política                                                  | Alto (**P39**)                           | Fuera del alcance de esta nota                                                    |
| **Bloqueo de red privada**                  | SSRF: impide `localhost` y rangos privados                                                         | Medio                                    | D116 lo retiró por TOCTOU; solo vuelve con resolución en el conector o un proxy   |

## 6. La decisión

1. **Todos los hosts por defecto.** `hosts` es opcional y su ausencia significa «todos»; un
   despliegue que necesite un tope de cumplimiento lo fija con `webHosts`. Es la respuesta a la
   pregunta de autoría y no contradice D142, porque el perfil sigue sin declarar allowlists.
2. **Aprobación por llamada.** `web.fetch` para las lecturas y `web.mutate` para las mutaciones; la
   URL y el método van en el resumen, la política decide `allow`/`ask`/`deny` y las reglas guardadas
   permiten recordar por host. Es el modelo de OpenCode y Codex, sobre el seam que ya existe.
3. **Montar `web` en los hosts.** Con `web: true`; sin esto la capacidad no existe y la red va por
   `shell` o por un modo.
4. **La tarjeta de la extensión muestra `network: ctx`**, que ya está en el informe de capacidades.
   No hay lista de hosts por artefacto: la aprobación por llamada es el control.
5. **El bypass de `shell` y de `mode` queda documentado.** La frontera real es el sandbox
   (**P35**/P39), no la allowlist.

## 7. Qué cambió

Hecho:

- `WebProviderOptions.hosts` opcional; ausente = todos. Una lista vacía es un error, para que
  «todos» y «ninguno» no se confundan.
- `webProvider` ya no exige allowlist; el servicio expone `["*"]` cuando no hay tope.
- `web.ts` autoriza **toda** petición: `web.fetch` o `web.mutate` según el método.
- `web: true` monta `web` y `web-tools` en la composición; `kinds` incluye las dos clases.
- `hosts/deno` y `hosts/node` (que también sirve Bun) montan `web` abierto.
- `http_fetch` dice que la red es abierta y que toda petición pide autorización.
- Pruebas: allowlist opcional, `GET` autorizado, `GET` denegado, host arbitrario.
- Documentación: [`docs/capacidades.md`](../../docs/capacidades.md),
  [`confianza.md`](../../dev-docs/confianza.md) y esta nota.

Pendiente:

- **Sandbox de red** (**P35**/P39): `shell` y `mode` siguen fuera de la puerta.
- **Aprobación en el árbol del proceso**: un artefacto `mount: "profile"` que use `web` falla
  cerrado porque ese árbol no monta `approval`. Decidir si la superficie monta aprobación o si la
  red de superficie queda fuera.
- **Validación de destino público** (SSRF), como hardening aparte: D116 ya explicó por qué el
  bloqueo por DNS no era confiable.
- **Reglas guardadas por host**: el seam de `approval` ya las tiene por operación exacta; falta
  confirmar que `web.fetch`/`web.mutate` se recuerdan con la URL como parte del recurso.

No toca el perfil (D142), ni el manifiesto, ni el plan: la red no es una capacidad que la extensión
declare, es una puerta que la sesión abre y la persona autoriza.

## 8. Fuera de alcance

- Sandbox de red y contención de procesos (**P35**, **P39**): aquí solo se decide la capa de la tool
  y del servicio.
- Un proxy con MITM o políticas de dominio: es una opción de despliegue, no del harness.
- La red de los modos (`ports.fetch`): un modo corre con el privilegio del proceso y eso no cambia
  con esta nota.
- La red del cliente web o del carrier HTTP: es otro contrato.

## 9. Relación

- [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) §6 y D145: la allowlist como
  decisión del entrypoint; esta nota propone cambiar el default, no el principio de que la capacidad
  se monta o no se monta.
- [`extensiones-en-escala.md`](extensiones-en-escala.md) §2: las claves con autoridad; `web` es una
  puerta, no un dato.
- [`confianza.md`](../../dev-docs/confianza.md) y **P35**: la red del proceso sigue abierta; la
  contención real es el contenedor.
- [`comparativa-harnesses.md`](../../research/comparativa-harnesses.md) §3.3: las cinco posturas de
  confianza del corpus y dónde cae Rorqual.
