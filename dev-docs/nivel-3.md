# Nivel 3: análisis y registro de decisiones

| Campo      | Valor                                                                                                                                                                             |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado     | **Implementado y vigente.** A1, A2 y B (B.1–B.4) hechas: el nivel 3 es el sistema vigente y el nivel 2 queda como histórico. Perfil v2, cierre como dato, `--show` con el cierre y montaje desde él; A2 (identidad, plan y recolección) y B (modo de terceros, tarjeta y mensajería) cumplieron el plan de §7.1. Deuda que deja: P20 y P28. |
| Ámbito     | Paso del nivel 2 al nivel 3: perfil como grafo, loader, modos, transporte, cliente, empaquetado y aprobación con grafo.                                                            |
| Decisiones | Cerradas todas en **D201–D225**: **N3-1 a N3-8**, **N3-A1 a N3-A15** y la **N3-A16** que abrió esta revisión, más las cuatro preguntas residuales de §11 (§10).     |
| Documentos | [`niveles-plugin-first.md`](niveles-plugin-first.md), [`plugin-first.md`](plugin-first.md), [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md), [`lanzador.md`](archive/lanzador.md), [`modo-serve.md`](modo-serve.md), [`subagentes.md`](subagentes.md) |
| Evidencia  | [`development-log.md`](development-log.md), [`mejoras-pendientes.md`](archive/mejoras-pendientes.md), código de `rorqual/`, `launcher/`, `stroma/` y `hosts/`.                              |

Este documento reúne el análisis del salto al nivel 3 y, sobre todo, el **registro de decisiones**.
No es un plan de fase: no compromete entregas ni fechas. Su utilidad es que las decisiones se puedan
cerrar una a una, con su recomendación y su coste a la vista. El registro consolidado está en §10.

Regla de trabajo: cuando una decisión de este documento se cierre, entra en
[`development-log.md`](development-log.md) con su `D` nueva y, si genera trabajo, en la nota de
diseño del frente con su `P` (regla 3 de [`README.md`](README.md#L80)). El
[backlog archivado](archive/mejoras-pendientes.md) conserva la deuda histórica.
Ninguna queda abierta: cada bloque conserva la pregunta y las opciones tal como se plantearon, y el
panel de §10 registra la decisión tomada con su `D`.

---

## 1. Qué se entiende por nivel 3

Las definiciones están en [`niveles-plugin-first.md`](niveles-plugin-first.md#L113-L138). No es
«nivel 2 con más plugins»: son **cuatro cambios de naturaleza** que se sostienen entre sí, más dos
condiciones de ecosistema.

| Eje                     | Nivel 2 (histórico)                           | Nivel 3                                             |
| ----------------------- | --------------------------------------------- | --------------------------------------------------- |
| **Perfil**              | selección de una composición registrada        | **define** la composición: lista con dependencias   |
| **Composición**         | código (`SessionCompositionEntry.build`)       | dato resuelto por un loader                         |
| **Alcance del plugin**  | sesión o superficie de proceso                 | además **modo**, transporte y cliente               |
| **Aprobación**          | un artefacto `(perfil, id@hash)`               | un **plan/grafo** con su diff                       |
| **Empaquetado**         | un módulo de un archivo, hash de contenido     | paquete multi-archivo, versiones, registro          |
| **Ciclo de vida**       | recarga diferida al cierre del run             | recomposición del grafo                             |

La consecuencia de diseño que el documento subraya: la inercia se conserva —leer no ejecuta—, pero
**la fuente de verdad deja de ser el código y pasa a ser la lista**
([`niveles-plugin-first.md`](niveles-plugin-first.md#L131-L138)).

Y el matiz que evita simplificar de más: un modo no es una lista. Es un plugin que aporta el
transporte y el bucle, más la lista de plugins que ese modo activa. `serve` no es una lista; es un
plugin que monta HTTP/SSE y declara los puertos que necesita.

### 1.1 Criterios de paso (rúbrica)

El documento de niveles ya fijó cinco criterios
([`niveles-plugin-first.md`](niveles-plugin-first.md#L263-L269)). Este documento los adopta como
rúbrica de cierre y los numera para poder citarlos:

1. **C1** — Un prototipo de «modo como plugin» funciona con los puertos del host y el contrato actual.
2. **C2** — El grafo se puede mostrar en la tarjeta de aprobación de forma legible.
3. **C3** — La recomposición no rompe sesiones en curso.
4. **C4** — Hay un caso de uso real de modo instalable, no solo la simetría.
5. **C5** — El coste de tests y documentación es asumible sin congelar el producto.

## 2. Estado actual, con evidencia

| Pieza                | Qué hay hoy                                                                                                                                                  | Qué falta para el nivel 3                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| **Perfil**           | esquema cerrado **v2**: `v`, `plugins`, `mode`, `platform`, `executionMode`, `capabilities`, `approval` ([`profile.ts`](../launcher/src/profile.ts#L21-L59)); v1 se rechaza (D212); el plan resuelve los plugins contra el índice y el modo de terceros se importa (A2.2, B.2) | — |
| **Composición**      | código: `SessionCompositionEntry.build()` devuelve **nodos** con id y el cierre de sesión los ordena (A1, [`composition.ts`](../rorqual/src/composition.ts#L87-L110)); los artefactos se siguen montando del índice | que el artefacto sea un árbol y que el plan del perfil gobierne el montaje (A2) |
| **Loader**           | **existe**: entradas declarativas ([`configuration.ts`](../stroma/packages/core/src/loader/configuration.ts#L15-L29)) y `reconcile()` transaccional ([`loader.ts`](../stroma/packages/core/src/loader/loader.ts#L96-L212), [`reconcile.ts`](../stroma/packages/core/src/loader/reconcile.ts#L21-L57)) | usarlo para sesión, raíz y modo; hoy solo monta artefactos ([`extensions.ts`](../rorqual/src/capabilities/extensions.ts#L105), [`profile-extension-host.ts`](../rorqual/src/capabilities/profile-extension-host.ts#L73)) |
| **Modos**            | contrato de valor `Composition` con `mount`/`start` ([`contracts.ts`](../launcher/src/contracts.ts#L195-L262)) y registro `ReadonlyMap` que inyecta el arnés ([`modes.ts`](../launcher/src/modes/modes.ts#L10-L20), [`contracts.ts`](../launcher/src/contracts.ts#L309)) | registro resoluble en runtime, `ports` declarados, `stop` explícito        |
| **Transporte**       | carrier con contrato y `register` dinámico ([`contracts.ts`](../rorqual/src/contracts.ts#L1827-L1835), [`http-carrier.ts`](../rorqual/src/http-carrier.ts#L179-L192)); `serve`/`web-basic` ya son composiciones (D179) | carrier y pipeline sustituibles por artefacto                             |
| **Cliente**          | cada cliente publica su tabla de assets ([`web-assets.ts`](../rorqual/src/web-assets.ts), [`web/basic`](../web/basic/mod.ts)); el arnés las compone (D312)   | tipo de artefacto de cliente y mecanismo de servicio                      |
| **Empaquetado**      | árbol con raíz de 16 hex y store global content-addressed (A2.1, [`artifact-tree.ts`](../rorqual/src/capabilities/artifact-tree.ts)); `format`/`link` en el manifiesto y el índice, y `deps` como etiquetas libres ([`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts)); recolección con raíces (A2.3) | — |
| **Aprobación**       | plan resuelto y re-verificado contra `closure.json` (A2.2); tarjeta de plan con diff, privilegio y re-verificación al ejecutar (B.3) | P20 (confirmación tipada de operaciones peligrosas) |
| **Estado del arte**  | suite 1137 y `deno task verify` en 0 en Deno, Node y Bun ([`development-log.md`](development-log.md#L2779))                                             | —                                                                         |

Dos observaciones que cambian el cálculo de coste:

1. **El sustrato de composición ya está construido.** Stroma tiene el loader declarativo con
   reconciliación por lotes y reversión por entrada, y Rorqual ya lo usa en dos ámbitos (sesión y
   superficie). El nivel 3 no exige escribir un loader: exige decidir **qué se compone con él y en
   qué ámbito**. Esto es coherente con D194 y D197, que definieron la resolución como costura antes
   de implementarla ([`contracts.ts`](../rorqual/src/contracts.ts#L271-L273),
   [`development-log.md`](development-log.md#L2199-L2202)).
2. **Hay una decisión previa que lo contradice.** D174 establece que un artefacto de perfil **no**
   aporta comandos ni presentación y que la costura para extender la CLI es un componente raíz en
   código ([`development-log.md`](development-log.md#L1466-L1471)), con remisión expresa a S3-lite.
   D182 dejó S3-full y el HMR fuera ([`development-log.md`](development-log.md#L1740-L1747)). Un
   «modo como plugin» reabre exactamente eso, y con más privilegio: el modo posee el bucle y el
   socket. **No es una decisión de ingeniería: es una decisión de producto y de confianza.**

## 3. Qué hay que hacer, por aspecto

### 3.1 Perfil como grafo

Subir el perfil a una declaración de composición: `plugins: [{ id, hash o rango, scope, disabled }]`
—D212 quitó `scope`: el ámbito de montaje vive en el manifiesto—, validada como dato inerte y resuelta a un orden topológico antes de montar nada. El digest canónico
actual sirve para la declaración ([`profile.ts`](../launcher/src/profile.ts#L155-L162)); el plan
resuelto necesita su propia huella, distinta del digest.

### 3.2 Loader que compone

Montar la composición de sesión y el árbol raíz como entradas del loader en lugar de listas de
código, conservando el orden de §6.3 del modelo: host de extensiones después de todo proveedor
inyectable, superficie después del carrier. La recomposición se apoya en `reconcile()`.

**Hecho en A1 con una precisión:** el cierre ordena el árbol de sesión y el lanzador lo monta en ese
orden, así que la lista de código deja de decidir el orden (§6.3 se cumple por claves, no por
posición). Las **entradas del loader** siguen siendo las de los artefactos: convertirlas en nodos del
cierre es A2, cuando el nodo sea un árbol.

### 3.3 Modos como plugins

Extender el contrato `Composition` con `ports`, `depends` y un `stop` explícito —D201 dejó fuera
`depends`: las aristas viven en el manifiesto y en el cierre—, y resolver el modo
desde el perfil y no desde el mapa del arnés. Esto obliga a cambiar el orden de arranque: hoy `parse`
y `compose` resuelven el registro de forma síncrona antes de montar nada
([`launch.ts`](../launcher/src/launch.ts#L44-L52), [`compose.ts`](../launcher/src/compose.ts#L48-L52)).

### 3.4 Transporte como plugin

Casi hecho a nivel de rutas: un artefacto `mount: "profile"` ya registra rutas en el carrier
([`profile-extension-host.ts`](../rorqual/src/capabilities/profile-extension-host.ts#L93-L95)).
Falta que el carrier y las piezas de política (`wire`, `trust`, `cors`, `identity`, `access`,
`limits`, `observe`) sean sustituibles sin editar la composición
([`serve.ts`](../launcher/src/modes/serve.ts#L105-L176)), y que el validador de las nueve
invariantes de M18 se aplique a un carrier de terceros.

### 3.5 Cliente como plugin

Requiere un tipo de artefacto de navegador, un mecanismo de servicio distinto del catálogo estático
—que falla al construirse si falta un archivo—, CSP y un modelo de confianza: hoy el código de página
corre con el origen y la cookie. D180 eligió el camino 2 y **no comprometió** el roster
([`development-log.md`](development-log.md#L1661-L1678)).

### 3.6 Empaquetado y ecosistema

Multi-archivo y `format: "package"`, rangos de dependencia —el parser de rangos de
[`descriptor.ts`](../rorqual/src/descriptor.ts#L49-L117) se reutiliza—, resolución en arranque o
lockfile, y un registro. Sin registro, el grafo solo contiene plugins locales escritos por el agente.

Y una limitación que conviene mirar de frente: **un artefacto no puede importar nada**. El lint de
portabilidad rechaza `import`, `import()`, re-exportaciones, `require`, los especificadores `node:` y
`bun:` y los globals del host; las dependencias solo llegan por `inject`
([`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L34-L58)). Bundlear no
cambia la regla: el módulo resultante tampoco puede importar. Es la decisión N3-A14.

### 3.7 Aprobación con grafo

Un `plan` con nodos, hashes y scopes; tarjeta con resumen y expansión progresiva; diff contra lo
instalado; aprobación durable atada a la huella del plan. P20 es precondición declarada
([`niveles-plugin-first.md`](niveles-plugin-first.md#L210-L212)).

### 3.8 Almacén y confianza (transversal)

Recolección de módulos que ninguna sesión referencia —hoy no existe— y sandbox: los artefactos
corren in-process y **no están sujetos al modo de ejecución**
([`mejoras-pendientes.md`](archive/mejoras-pendientes.md#L194-L197)). Un modo plugin hereda ese hueco
ampliado.

---

## 4. Decisiones ya escritas (N3-1 a N3-8)

Estas decisiones ya están planteadas en la documentación vigente. Aquí se recogen, se les da
identificador estable y, donde el análisis lo permite, se añade opciones y recomendación. **Todas
cerradas** en esta revisión: cada bloque conserva la pregunta y las opciones, y la decisión tomada con
su `D` está en §10.

### N3-1 · Contrato del modo como plugin

**Pregunta.** ¿El contrato es el `Composition` actual con `ports` y `start`, o uno nuevo? ¿Cómo
declara los puertos que consume?
**Opciones.** (a) Extender `Composition` con `ports`, `depends` y `stop`; (b) un contrato nuevo
`ModePlugin` separado del de valor; (c) mantener `Composition` y declarar los puertos por
`inject`/`optional` del componente raíz.
**Recomendación.** (a). `Composition` ya es un valor con ciclo de vida (`mount` devuelve componentes y
`start` es el bucle); lo que falta es la declaración de puertos y el `stop` explícito, y hoy la
ausencia de puerto se descubre dentro de `mount` con `missingPortError`. Un contrato nuevo duplicaría
la superficie sin ganar nada.
**Impacto si se cierra en falso.** Un contrato nuevo obliga a mantener dos formas de modo y a
duplicar `--show`, `--list-modes` y el driver.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L295-L296).

### N3-2 · Qué muestra la tarjeta del grafo

**Pregunta.** ¿La tarjeta muestra el grafo completo o el plugin raíz y sus dependencias directas?
¿Cómo se evita la fatiga?
**Opciones.** (a) Grafo completo con expansión; (b) raíz y dependencias directas, con el resto bajo
demanda; (c) lista plana de nodos con su hash.
**Recomendación.** (b) como presentación por defecto y (a) bajo demanda: el resumen que decide es
«qué entra, qué scope tiene y qué hash», y el detalle es para auditar. La fatiga de aprobación ya está
registrada como riesgo ([`niveles-plugin-first.md`](niveles-plugin-first.md#L251-L256)).
**Impacto si se cierra en falso.** Una tarjeta que vuelca el grafo entrena a aprobar sin leer; una
que oculta los nodos deja la aprobación sin sustancia.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L297-L298).

### N3-3 · Browser y workers

**Pregunta.** ¿Es una etapa de P19 o un proyecto aparte? Sin store ni home, el despliegue no existe
ahí.
**Opciones.** (a) Etapa de P19; (b) proyecto aparte, fuera del criterio de cierre del nivel 3;
(c) bloqueante del nivel 3.
**Recomendación.** (b). Es un problema de plataforma (`FsBackend` sobre OPFS/R2, home, permisos), no
de composición. Meterlo en el criterio de cierre haría que el nivel 3 no se pueda cerrar nunca por
una razón que no es suya.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L299-L300).

### N3-4 · Destino del cliente

**Pregunta.** ¿El shell con regiones es el destino del nivel 2, o se espera a un plugin de UI del
nivel 3?
**Opciones.** (a) Shell con regiones y roster de plugins (camino 1 de D180); (b) cliente de producto
que evoluciona por versiones, sin roster; (c) UI declarativa (A2UI) como contrato de superficies.
**Recomendación.** (b) como base y (c) como vía de extensión declarativa; (a) solo si aparece un caso
de uso que lo exija. El cliente es producto por D180 y D181, y el roster no quedó como deuda con
fecha sino como decisión futura.
**Impacto si se cierra en falso.** Reabrir el roster sin caso de uso reintroduce el problema que D180
resolvió: dos mecanismos de extensión para el mismo hueco.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L301-L302),
[`development-log.md`](development-log.md#L1661-L1678).

### N3-5 · Publicación (M16.5)

**Pregunta.** ¿Se reabre M16.5? D173 la dejó fuera de alcance.
**Opciones.** (a) No reabrir; (b) reabrir como decisión nueva y con su propia fase.
**Recomendación.** Solo si N3-A1 se cierra en la variante de rangos resueltos. Publicar sin resolución
produce un paquete que nadie puede instalar de forma verificable; resolver sin publicar produce un
grafo que solo contiene artefactos locales.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L303),
[`development-log.md`](development-log.md#L1420-L1424).

### N3-6 · Papel de A2UI

**Pregunta.** ¿Es una pieza del nivel 3 o una dirección paralela?
**Opciones.** (a) Pieza del nivel 3; (b) dirección paralela que el nivel 3 no decide; (c) descartada.
**Recomendación.** (b), con una salvedad: si el cliente se decide en la variante declarativa (N3-4c),
A2UI pasa a ser el contrato de esa vía y deja de ser paralela. Encaja con el nivel 3 porque evita
plugins de UI con código en la página, pero no lo decide.
**Después (D288).** El prototipo A2UI se abrió como camino aparte con contrato propio; esta decisión
no se reabre y el nivel 3 sigue sin A2UI.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L235-L240),
[`niveles-plugin-first.md`](niveles-plugin-first.md#L304).

### N3-7 · Confirmación tipada en la aprobación (P20)

**Pregunta.** ¿Se cierra P20 antes de la tarjeta del grafo?
**Opciones.** (a) Antes: campo nuevo en `ApprovalDecision`, en la ruta HTTP y en el cliente;
(b) después, aceptando la tarjeta `y/n/a` para el plan.
**Recomendación.** (a) si el plan puede instalar un modo; (b) si el plan solo añade tools. La
confirmación tipada existe para que aprobar un despliegue de otro perfil no sea un reflejo; aprobar
un modo —que corre con el privilegio del proceso— es al menos tan grave.
**Fuente.** [`niveles-plugin-first.md`](niveles-plugin-first.md#L210-L212),
[`mejoras-pendientes.md`](archive/mejoras-pendientes.md#L917-L920).

### N3-8 · Alcance de `mount` y recarga

**Pregunta.** ¿`mount: "profile"` es opt-in o implícito? ¿Un cambio en el perfil recarga el proceso
o exige reinicio?
**Opciones.** (a) Mantener `session|profile` y añadir `mode` como tercer valor; (b) sustituir el
enum por un identificador de ámbito libre; (c) recarga en caliente de la superficie.
**Recomendación.** (a) con enum cerrado y validación en el índice —un valor desconocido sigue siendo
línea malformada, no se adivina—, y (sin c) reinicio para modos y recarga diferida para artefactos,
como hoy. Un ámbito libre convierte un dato aprobado en una ruta de ejecución.
**Fuente.** [`serve-plugin-first.md`](archive/serve-plugin-first.md#L236-L241),
[`extension-index.ts`](../rorqual/src/capabilities/extension-index.ts#L127-L137).

---

## 5. Decisiones que este documento añade (N3-A1 a N3-A16)

Son las que el análisis del código y de los documentos revela como **necesarias y no planteadas**. La
tabla es el índice; cada decisión tiene su bloque con la recomendación y el motivo.

| ID    | Decisión                                                  | Recomendación                              | Bloquea a    |
| ----- | --------------------------------------------------------- | ------------------------------------------ | ------------ |
| A1    | Unidad del grafo: hash pinnado o rango semver             | hash pinnado primero                       | N3-5, A6     |
| A2    | Unidad del plugin: un módulo o paquete multi-archivo      | un módulo por nodo                         | A1, A6       |
| A3    | Dónde se resuelve el grafo                                | lanzador (datos) + loader (montaje)        | N3-1         |
| A4    | Versionado del perfil y migración                         | perfil v2 explícito                        | N3-A5        |
| A5    | Generalización de `mount`                                 | enum cerrado con su invariante por valor   | N3-8         |
| A6    | Quién instala un modo y cuándo se activa                  | instalar sí, activar al siguiente arranque | N3-7, A8     |
| A7    | Semántica de recomposición                                | sin HMR de modo en v1                      | C3           |
| A8    | Modelo de confianza de los plugins de proceso             | decisión explícita, no implícita           | A6, A13      |
| A9    | Aprobación: una tarjeta o una por nodo                    | una tarjeta por plan                       | N3-2, N3-7   |
| A10   | Auditoría compensatoria                                   | `--show` con plan y hashes                 | C5           |
| A11   | Modos actuales como plugins de primera parte              | incorporados, no externos                  | arranque     |
| A12   | Frontera del nivel 3 (qué no entra)                       | cliente y browser fuera del cierre         | C4, C5       |
| A13   | Caso de uso real de modo instalable                       | nombrarlo antes de empezar                 | C4           |
| A14   | Dependencias externas y resolución de módulos             | bundler real; sin imports en el artefacto  | N3-5, A1, A2 |
| A15   | Modos de enlace: inline o resuelto                        | `format` declara el modo; una identidad por plan | A14, A1, N3-7 |
| A16   | Store global, recolección y re-verificación del cierre    | las tres, con raíces que incluyen sesiones vivas | A1, A2       |

### N3-A1 · Unidad del grafo: hash pinnado o rango semver

**Pregunta.** ¿El grafo pide versiones (`^1.2.0`) y las resuelve, o fija hashes?
**Recomendación.** Empezar con **hashes pinnados** (nivel 3a) y dejar los rangos para cuando exista
registro.
**Por qué.** Hoy la identidad es el hash de contenido y `deps` son etiquetas libres con tope de 64
([`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L90-L91),
[`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L202-L231)). Resolver
rangos exige un registro, un lockfile y una política de actualización: es otro producto, no otra capa.
Pinnear da un grafo verificable y aprobable sin nada de eso.
**Coste.** Bajo con hashes; alto con rangos.

### N3-A2 · Unidad del plugin: un módulo o paquete multi-archivo

**Pregunta.** ¿Un nodo del grafo es el módulo actual, o un paquete con varios archivos?
**Recomendación.** **Un módulo por nodo**; el grafo aporta la composición entre nodos, no el
empaquetado interno.
**Por qué.** El store escribe un archivo por `(id, versión)`
([`contracts.ts`](../rorqual/src/contracts.ts#L915-L937)), el índice guarda un hash y el descriptor
declara `bundleHash`. Multi-archivo obliga a cambiar el store, el descriptor y el hash —a un árbol o
Merkle— sin que el grafo lo necesite. El modelo ya lo había decidido como no objetivo
([`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md#L303-L306)).

### N3-A3 · Dónde se resuelve el grafo

**Pregunta.** ¿Resuelve el lanzador, el harness o el loader?
**Recomendación.** **Datos en el lanzador, montaje con el loader de Stroma.** El lanzador lee el
perfil, resuelve el plan (orden, hashes, scopes) y lo valida; el montaje usa `reconcile()` por ámbito.
El núcleo del harness no resuelve nada.
**Por qué.** El lanzador es host-free y ya recibe el perfil como dato; el loader ya monta artefactos
en dos ámbitos. D194 y D197 dejaron la resolución como costura justamente para este cambio
([`contracts.ts`](../rorqual/src/contracts.ts#L271-L273),
[`development-log.md`](development-log.md#L2199-L2202)). Poner la resolución en el núcleo rompería la
regla de [`plugin-first.md`](plugin-first.md#L37-L58).

### N3-A4 · Versionado del perfil y migración

**Pregunta.** ¿Perfil v2 con `plugins`, o campo aditivo sobre v1?
**Recomendación.** **v2 explícito**, con `composition` convertida en un plugin incorporado, migración
declarada y digest sobre la declaración.
**Por qué.** El esquema es cerrado y una clave desconocida es error
([`profile.ts`](../launcher/src/profile.ts#L21-L29)); un campo aditivo dejaría dos formas de declarar
composición conviviendo sin decir cuál gana. El digest debe cubrir la declaración, no el plan: el plan
tiene su propia huella, que es la que se aprueba.
**Coste.** Medio: toca validación, `--show`, `--list-profiles` y las pruebas de perfil.

### N3-A5 · Generalización de `mount`

**Pregunta.** ¿Cómo se declara el ámbito de un nodo cuando hay más de dos?
**Recomendación.** **Enum cerrado** (`session`, `profile`, `mode`, y quizá `client` cuando exista) y
que **cada valor nuevo traiga su propia aplicación del invariante 10**: no se adivina el ámbito.
**Por qué.** El índice ya trata un `mount` desconocido como línea malformada
([`extension-index.ts`](../rorqual/src/capabilities/extension-index.ts#L127-L137)). Un identificador
libre convertiría un dato aprobado en una ruta de ejecución.

### N3-A6 · Quién instala un modo y cuándo se activa

**Pregunta.** ¿Puede el agente instalar un modo durante una sesión? ¿Se activa en ese run?
**Recomendación.** **Instalarlo como dato, sí; activarlo, no.** El agente puede declararlo en el
perfil (misma aprobación `(perfil, id@hash)`), pero la activación ocurre **solo en el siguiente
arranque** y se anuncia. Dentro de un run no se sustituye el bucle.
**Por qué.** Es la misma regla que ya rige para la superficie: el efecto llega en el siguiente
arranque, sin HMR ([`mejoras-pendientes.md`](archive/mejoras-pendientes.md#L901-L907)). Cambiar el bucle en
caliente mientras hay runs vivos no tiene modelo de cancelación ni de auditoría.

### N3-A7 · Semántica de recomposición

**Pregunta.** ¿Qué significa «recomponer sin reiniciar»?
**Recomendación.** **Artefactos: recarga diferida al cierre del run** (lo que ya hay). **Modos:
reinicio.** **HMR de modo en v1: no.**
**Por qué.** `reconcile()` reconcilia fibers, pero reemplazar la composición de una sesión viva
cambia prompts y tools a mitad de conversación, y eso es un cambio de modelo, no una optimización. El
criterio C3 se satisface no rompiendo sesiones, no necesariamente sin reiniciar el proceso.
**Coste.** Bajo si se acepta el reinicio; alto si se exige caliente.

### N3-A8 · Modelo de confianza de los plugins de proceso

**Pregunta.** Un plugin de modo corre con el privilegio del proceso: abre sockets, lee todas las
sesiones. ¿Se acepta, se contiene o se prohíbe?
**Opciones.** (a) Aceptar «código aprobado por humano, sin sandbox» y declararlo; (b) exigir sandbox
antes de habilitar modos de terceros; (c) limitar modos de terceros a componentes que no posean el
bucle.
**Recomendación.** **Decisión explícita y escrita**; la postura por defecto, si no se decide otra
cosa, es (a) **solo para plugins de primera parte** y (b) para los de terceros —igual que hoy un
artefacto de superficie ya corre in-process y sin sujeción al modo
([`mejoras-pendientes.md`](archive/mejoras-pendientes.md#L194-L197)).
**Por qué.** Es la decisión que el documento de niveles no toma y sin la cual el nivel 3 promete un
privilegio que hoy no puede contener. No es un detalle de implementación: cambia qué se puede vender
del producto.

### N3-A9 · Aprobación: una tarjeta por plan o una por nodo

**Pregunta.** ¿Se aprueba el plan entero o cada nodo?
**Recomendación.** **Una tarjeta por plan**, con huella que cubre todos los hashes y expansión
progresiva; el diff contra lo instalado va en la misma tarjeta.
**Por qué.** Aprobar nodo a nodo multiplica la fatiga que ya es un riesgo declarado
([`niveles-plugin-first.md`](niveles-plugin-first.md#L251-L256)) y deja el grafo sin unidad de
aprobación. La aprobación durable ya se ata a un valor —hoy `(perfil, id@hash)`—; el plan es el mismo
patrón con una huella compuesta.

### N3-A10 · Auditoría compensatoria

**Pregunta.** El nivel 3 baja la auditabilidad de alta a media. ¿Se compensa?
**Recomendación.** **Sí: `--show` imprime el plan resuelto con hashes y scopes, y hay una forma
`--json`** para máquinas. Además, el rastro `extension.deploy` se extiende al plan.
**Por qué.** La auditabilidad es la propiedad que el nivel 2 conserva y el nivel 3 pierde
([`niveles-plugin-first.md`](niveles-plugin-first.md#L144-L157)). Si no se compensa, el salto no es
solo técnico: cambia qué se puede afirmar de un despliegue.

### N3-A11 · Modos actuales como plugins de primera parte

**Pregunta.** Los modos (`repl`, `ask`, `serve`, `web-basic`, `web-a2ui`, `acp`, `profile`) ¿se externalizan?
**Recomendación.** **Incorporados y registrados por el arnés**; el perfil puede además declarar
plugins de terceros.
**Por qué.** El arranque sin perfil tiene que seguir funcionando y `check:no-host` tiene que seguir
pasando. Externalizarlos convierte cada arranque en una resolución de grafo, incluido `--help`.

### N3-A12 · Frontera del nivel 3

**Pregunta.** ¿Qué queda fuera del criterio de cierre?
**Recomendación.** **Fuera: cliente con roster, browser/workers y publicación.** Dentro: perfil como
grafo, loader, modos como plugins de primera parte y de terceros, transporte y tarjeta de plan.
**Por qué.** Sin frontera, C5 no se puede evaluar: el coste deja de ser medible porque el alcance no
tiene borde. El propio documento avisa de que el nivel 3 «si se cuela en una fase, la desborda»
([`niveles-plugin-first.md`](niveles-plugin-first.md#L251-L261)).

### N3-A13 · Caso de uso real (C4)

**Pregunta.** ¿Qué modo instalable necesita alguien de verdad?
**Recomendación.** **Nombrarlo antes de empezar.** Si no aparece, el nivel 3 es simetría y el nivel 2
es el destino, como ya recomienda el documento.
**Por qué.** C4 no es una formalidad: es el único criterio que no se puede satisfacer con ingeniería.
Candidatos a evaluar: un modo de integración con un servicio concreto (CI, mensajería, un editor
distinto de ACP), un modo de mantenimiento del propio home, o un transporte alternativo al HTTP para
un cliente existente.

### N3-A14 · Dependencias externas y resolución de módulos

**Pregunta.** ¿Un artefacto puede importar paquetes (npm, JSR) o todo va inlineado? Hoy el lint de
portabilidad prohíbe **cualquier** `import`, `import()`, re-exportación, `require`, los
especificadores `node:`/`bun:`/`cloudflare:` y los globals del host (`Deno`, `Bun`, `process`,
`fetch`, `globalThis`, `document`, `window`, `localStorage`, `indexedDB`, `WebSocket`,
[`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L34-L58),
[`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L171-L185)). Las
dependencias solo llegan por `inject` y se resuelven contra el árbol. DSH hace lo contrario: `name`
se resuelve como paquete y el perfil ejecuta `pnpm` para instalarlo, incluidas dependencias
`git:`/`github:` que se construyen con `prepare`.

**Opciones.** (a) Bundler real detrás de `BuilderPort` que inlinea las dependencias en el módulo
único; (b) resolución en el host —import map o loader hook— con el lockfile dentro del plan
aprobado; (c) permitir `import` en el artefacto, como DSH.

**Recomendación.** (a) ahora; (b) solo si el nivel 3 abre la Etapa C, y con el árbol de dependencias
en la tarjeta; (c) no. La convivencia de las dos y lo que identifica a cada artefacto es N3-A15.

**Por qué.** El hash es la identidad y el objeto de la aprobación: con resolución en runtime, el
mismo `id@hash` deja de determinar qué código corre y la portabilidad Deno/Node/Bun deja de poder
afirmarse. El modelo ya lo decidió como no objetivo —declarar la composición en YAML, instalar
módulos por ruta arbitraria, resolver dependencias en tiempo de instalación, ejecutar scripts de
instalación o de build dentro del harness y admitir addons nativos
([`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md#L522-L529))—, y el apéndice A documenta el caso
OpenCode/`effect` duplicado que se evita por construcción
([`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md#L627-L630)). El coste del camino actual es real y
hay que nombrarlo: sin bundler, inlinear es manual —el builder de referencia no empaqueta—
([`extension-build.ts`](../rorqual/src/capabilities/extension-build.ts#L1-L16)); el tope es 64 KB de
fuente y 256 KB de bundle ([`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L16),
[`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L34)); dos artefactos que
usen la misma librería la duplican; no hay addons nativos; y cada actualización de una dependencia
cambia el hash y exige aprobación nueva.

**Coste.** (a) medio: determinismo del bundle, tamaño y un builder por plataforma o uno en JS puro;
(b) alto: lockfile, resolución reproducible en tres runtimes y grafo de dependencias en la tarjeta;
(c) no es un coste, es un cambio de modelo que rompe la identidad por hash.

### N3-A15 · Modos de enlace: inline o resuelto

**Pregunta.** ¿Pueden convivir (a) y (b) de N3-A14, o se excluyen? Y si conviven, ¿qué identifica a
cada artefacto?

**Respuesta.** **No se excluyen por arquitectura y sí chocan si conviven sin declararse.** Actúan en
capas distintas —(a) al construir, (b) al cargar— y el loader monta igual las dos. El choque es de
semántica: con (a) el hash determina todo el código; con (b) determina el módulo y lo demás depende
de qué resuelva el host. Si la tarjeta no dice cuál es cuál, la aprobación miente en uno de los dos
casos.

**El híbrido que no funciona.** Reescribir los especificadores a rutas del store al instalar parece
lo mejor de los dos y rompe las dos propiedades: una URL `file://<home>/…` hace que el texto del
módulo dependa del home y **el hash cambie en cada máquina**; una ruta relativa deja de ser portable
fuera del store y el loader tiene que resolver igual. Por eso los dos modos coherentes son inline o
puerto de resolución, y no hay un tercero.

**Recomendación.** **Declarar el modo por artefacto y una sola identidad por plan:**

- `format: "bundle"` = **inline**: cero imports y el hash cubre todo el código.
- `format: "package"` = **resuelto**: imports permitidos, el hash cubre el módulo y el plan cubre el
  closure con su lockfile.
- El **hash del plan** cubre nodo más closure en los dos casos, y es lo que se aprueba.
- La **tarjeta muestra el modo**: un inlineado no enseña árbol, uno resuelto lo enseña.
- El **lint deja de ser global**: prohíbe imports en inline y los admite en resuelto, como regla por
  modo ([`extension-source.ts`](../rorqual/src/capabilities/extension-source.ts#L171-L185)).

**Por qué.** Reutiliza un campo reservado en vez de añadir un enum nuevo: `format` ya distinguía
`source`/`bundle`, y `package` estaba reservado justamente para un artefacto que nombra dependencias
([`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L146-L155)). Y evita el
fallo más caro: que `id@hash` signifique dos cosas distintas sin que la tarjeta lo diga.

**Secuencia.** (a) en la Etapa A/B; (b) en la Etapa C, junto con N3-A1 y N3-A2, porque un lockfile
**es** un grafo pinnado. La excepción que invierte el orden: si el caso de uso real (N3-A13) depende
de un paquete grande, nativo o con estado compartido —el caso `effect` de OpenCode—, (b) adelanta y
(a) queda como camino por defecto para lo pequeño.

**Coste.** Hacer las dos multiplica la **matriz**, no el diseño: tres runtimes por dos modos, dos
rutas de build y dos formas de tarjeta. Mitigable si se comparte un único `deployPlan` —nodos,
closure y hashes— y se añade una prueba de conformidad de que ambos modos producen el mismo
comportamiento observable. Con eso es un producto y un modo de compatibilidad; sin eso, son dos
productos.

### N3-A16 · Store global, recolección y re-verificación del cierre

**Pregunta.** ¿El store es por perfil como hoy, cuándo se recolecta lo que ninguna sesión referencia, y
se comprueba al montar que lo que corre es el cierre aprobado?
**Recomendación.** Las tres piezas juntas: **store global content-addressed** —con el hash como nombre
de archivo, el dedup entre perfiles es automático y las aprobaciones siguen por perfil, porque son
decisiones y no contenido—, **recolección con raíces** que incluyen el índice de cada perfil **y los
cierres de las sesiones vivas**, y **re-verificación de la forma del cierre al montar**.
**Por qué.** Hoy `forProfile(name)` duplica cada artefacto una vez por perfil. Con store global la
recolección deja de ser opcional, y barrer por «ningún perfil lo declara» sin mirar sesiones vivas
rompería sesiones en curso, contra C3. La re-verificación no protege el contenido —eso ya lo hace el
hash al leer—: protege que lo montado sea el conjunto aprobado, que es lo que hace creíble `--show` y
lo que cierra la brecha con Nix, donde una referencia no puede mentir porque es física.
**Coste.** Medio: store, índice y el cálculo de raíces. La re-verificación es barata y no depende de
las otras dos.
**Fuente.** Esta revisión; abre la deuda P29.

---

## 6. Factibilidad por aspecto

Veredicto y motivo. Los importes son juicio del análisis, no cifras documentadas.

| Aspecto                                          | Veredicto         | Qué lo hace posible                                                      | Qué lo bloquea                                     |
| ------------------------------------------------ | ----------------- | ------------------------------------------------------------------------ | -------------------------------------------------- |
| Perfil como grafo (esquema y resolución de datos) | **Alta**          | perfil inerte y esquema cerrado ya existen; el orden topológico es código | migración y semántica del digest (A4)              |
| Resolución con rangos semver                     | **Baja-media**    | el parser de rangos se reutiliza                                         | sin registro ni lockfile; reabre M16.5 (N3-5)      |
| Loader que compone sesión y raíz                  | **Alta**          | `reconcile()` transaccional ya probado en dos ámbitos                    | reordenar §6.3 sin romper invariantes              |
| Recomposición en caliente                        | **Media**         | reconciliación por entrada                                               | sesiones vivas, prompts a mitad de run, HMR de modo |
| Modo como plugin (contrato y registro)           | **Media-baja**    | `Composition` ya es un valor con `mount`/`start`                         | arranque síncrono, `ports` sin contrato, D174, confianza |
| Transporte como plugin                           | **Alta** (rutas)  | carrier y `register` ya son contrato; artefactos ya registran rutas      | sustituir wire y pipeline; revalidar las 9 invariantes |
| Transporte: carrier sustituible                  | **Media**         | contrato cerrado (`HttpCarrier`)                                         | quién garantiza admisión si el carrier es de terceros |
| Cliente con roster (camino 1)                    | **Baja-media**    | catálogo y CSP existen                                                   | tipo de artefacto de navegador, servicio de assets, confianza; D180 |
| Cliente declarativo (A2UI)                       | **Media**         | no ejecuta código de terceros                                            | catálogo y renderer; sin prototipo                 |
| Empaquetado multi-archivo                        | **Baja**          | —                                                                        | store de un archivo, hash de contenido, descriptor |
| Dependencias externas (npm, JSR) en un artefacto | **Baja** (runtime) / **Media** (bundler) | el lint de portabilidad es explícito y comprobable; un bundler entra por `BuilderPort` | cero imports por diseño; el builder de referencia no empaqueta; topes de 64/256 KB |
| Convivencia de inline y resuelto (A15)          | **Media**         | el plan puede llevar el modo y el closure; el loader no cambia            | dos matrices de build y dos tarjetas; sin lockfile, el modo resuelto no es verificable |
| Aprobación con grafo                             | **Media**         | tarjeta y aprobación durable ya existen                                  | P20 y diseño anti-fatiga                           |
| Recolección de módulos                           | **Media**         | el índice es la verdad; el refcount es calculable                        | política de vida de sesiones                       |
| Sandbox y contención de artefactos               | **Baja**          | —                                                                        | P9.3 cerrada en Linux (Fase 16); artefactos in-process (D216); macOS en P40 |

**Lectura de conjunto.** El cambio de naturaleza es **más barato de lo que suena en el perfil y en el
loader** y **más caro de lo que suena en modos y confianza**. El punto crítico no es componer: es
quién puede aportar el bucle del proceso y cómo se contiene. Coincide con la recomendación del
documento de niveles, que sitúa el coste «no en el loader, sino en el resolvedor, la seguridad y la
auditabilidad» ([`niveles-plugin-first.md`](niveles-plugin-first.md#L273-L289)).

## 7. Camino propuesto

No entregar «nivel 3» de una vez: es el riesgo que el documento nombra
([`niveles-plugin-first.md`](niveles-plugin-first.md#L251-L261)). **Tres entregas con puerta de
salida** —A1, A2 y B—, no dos: la Etapa A se parte para que la composición se valide sin arrastrar el
cambio de identidad, y la Etapa C salió al cerrar la publicación (D205). La partición tiene una
consecuencia que conviene decir: **C1 no se valida en A**, porque el contrato del modo —`ports` y
`stop` (D201)— entra en B; C3 sí, porque lo que A1 demuestra es componer sin romper sesiones en curso.

### Etapa A1 — El cierre compone (valida C3)

Perfil v2 en lectura con lista de plugins: el perfil declara qué y si está activo y el manifiesto dice
dónde corre (D212). Las aristas son `provides`/`consumes` (D209); el lanzador resuelve el cierre y el
loader lo monta (D211); el orden es topológico, y un ciclo o un `consumes` insatisfecho son error del
plan (D225). `--show` imprime el cierre resuelto y admite `--json` (D218). La composición de sesión se
monta desde el cierre, no desde la lista de código. **La identidad es la de hoy** —el hash de contenido
del módulo—: A1 no toca el store, el descriptor ni el índice. Sin artefactos de terceros, sin tarjeta
de plan y sin confianza nueva.

- **Puerta de salida.** El cierre sustituye a la lista de código en `capabilities` y `minimal` sin
  cambiar la superficie observable; `--show` y `--list-modes` siguen funcionando sin perfil; la suite
  no pierde contratos ni modos; un `consumes` no satisfecho y un ciclo fallan como error del plan.
- **Decisiones necesarias antes de empezar.** N3-A3, N3-A4, N3-A10, N3-A11, la regla de N3-A15 (el
  cierre lleva el modo de enlace desde el primer día, aunque solo exista `inline`), la mitad de
  identidad de N3-A1 (`id@hash`, D209) y las tres precisiones de §11.1.
- **Estado.** **Hecha.** El perfil v2 con `plugins`, el cierre resuelto como dato —identidad,
  completitud, orden, huella y diff—, `--show` con el cierre y su `--json`, y la composición de
  sesión montada en el orden del cierre ([`development-log.md`](development-log.md)). La puerta se
  cumple: la superficie no cambió, `--show` y `--list-modes` siguen sin perfil, la suite no perdió
  contratos ni modos, y un `consumes` insatisfecho o un ciclo devuelven `invalid_plan` sin montar.

### Etapa A2 — La identidad (valida D210 y D224)

El nodo pasa a ser un árbol con hash canónico (D210): store, descriptor e índice reescritos, servicio
de claves del tipo `ctx.artifact(...)` y `format`/`link` separados (D223). Store global
content-addressed con dedup entre perfiles, recolección con raíces que incluyen los cierres de las
sesiones vivas y re-verificación de la forma del cierre al montar (D224). Las aprobaciones existentes
se re-firman. El plan confirmado la parte en A2.1 (identidad), A2.2 (plan del perfil y
re-verificación) y A2.3 (recolección); ver §7.1. El perfil deja de ser una declaración que solo elige
el incorporado: sus `plugins` gobiernan el montaje y la instalación los escribe.

- **Puerta de salida.** Dos perfiles que declaran el mismo artefacto comparten un archivo y un hash; el
  recolector no retira nada que una sesión viva tenga en su cierre; montar un cierre modificado en
  disco falla cerrado; toda aprobación anterior a A2 deja de valer y se pide de nuevo.
- **Decisiones necesarias.** N3-A1 entera, N3-A2, N3-A16 y las tres precisiones de §11.1.
- **Por qué va después.** A2 no aporta composición: es la mitad del coste de la Etapa A original
  —identidad, store y recolección— y no valida C1 ni C3. Su sitio es después de tener el cierre
  funcionando, cuando ya se puede re-firmar algo que existe y medir el dedup con dos perfiles reales.
- **Estado.** **A2 hecha**: el árbol es la identidad, el store es global, `ctx.artifact` monta, el
  plan del perfil gobierna el montaje con su cierre aprobado, la recolección tiene raíces y la sesión
  registra el plan con el que abrió. B queda por delante.

### Etapa B — Modo de terceros y tarjeta de plan (valida C1, C2 y C4)

Un modo desde el store, activado solo en el siguiente arranque (D214), con `stop` explícito (D201),
tarjeta de plan y diff. **No requiere P20**: el plan se aprueba con `y/n/a` (D207), y esa decisión se
sostiene solo porque instalar no activa. El caso de uso real es el modo de mensajería de D221 (P30),
con Telegram por long polling y transporte inyectable para las pruebas; ver §7.1.

- **Puerta de salida.** El caso de uso real (D221) corre de punta a punta; la tarjeta se lee sin volcar
  el cierre y no esconde ningún nodo con poder (D202); un fallo de un nodo no tumba el proceso; el
  rastro queda en el log.
- **Decisiones necesarias.** N3-1, N3-2, N3-7, N3-A5, N3-A6, N3-A8, N3-A9, N3-A10.
- **Estado.** **B hecha**: `ports`/`stop`, el modo del store, la tarjeta de plan con diff, privilegio
  y re-verificación, y el modo de mensajería de referencia con Telegram por long polling (B.4).

### Etapa C — fuera del plan

Rangos, `link: "resolved"` —el modo resuelto de N3-A15, que antes se llamaba `format: "package"`—,
registro y publicación. **Sale del plan**: sin registro los rangos no son verificables, así que es un
proyecto posterior con las versiones y no una etapa pendiente (D205, D222). El descriptor y su parser
de rangos se conservan como costura.

### Fuera de secuencia

Cliente con roster y browser/workers quedan fuera del plan y sin fecha (D203, D204), y A2UI como
contrato también quedó fuera (D206); se deciden por su propia vía y no bloquean el cierre del nivel
3. El prototipo A2UI se abrió como camino aparte (D288), con contrato y cortes, y sigue fuera de ese
cierre. La contención WASM tampoco entra (D216, P28).

### 7.1 Plan de trabajo confirmado (A2 y B)

Al abrir A2 se fijaron cuatro elecciones de implementación. **No cambian ninguna decisión de
D201–D225**; fijan el orden y el alcance con el que se implementan, y las precisiones que el código
exige están en §11.2.

1. **El perfil manda y se escribe.** Instalar o retirar escribe `profiles/<name>/profile.json`, el
   índice y el cierre aprobado en la misma aprobación. El plan son los `plugins` declarados resueltos
   contra el índice: un artefacto instalado y no declarado está disponible y no activo —no es un
   error—, y uno declarado y no instalado es error del plan (D225).
2. **La identidad del árbol va primero, con raíz de 16 hex.** Son los primeros 8 bytes de SHA-256 del
   manifiesto canónico de archivos; es el mismo ancho que la identidad actual, así que el hash del
   perfil, el descriptor y la aprobación no cambian de forma, solo de contenido. A2.1 reescribe store,
   índice, descriptor y montaje; A2.2 añade el plan y la re-verificación. Así se re-firma una sola vez.
3. **La sesión registra el plan con el que abre** como un registro `plan`, sin subir la versión del
   formato de sesión: es auditoría, el lector lo salta y un binario anterior lo pone en cuarentena.
4. **B incluye el caso de uso real.** El modo de mensajería de D221 (P30) se implementa con Telegram
   por long polling, con transporte inyectable para las pruebas y smoke manual con token. Sin él, la
   puerta de B no se cumple.

| Sub-etapa | Entrega                                                                                                                            | Puerta de salida                                                                                                             |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **A2.1**  | Árbol canónico, store global content-addressed, `hash`/`format`/`link` en el índice, manifiesto y descriptor, `ctx.artifact` y montaje desde árboles | Dos perfiles comparten un objeto y un hash; el hash del árbol es determinista en Deno, Node y Bun; un índice viejo se reporta malformado |
| **A2.2**  | Plan del perfil (declarado + instalado), orden y completitud por ámbito; hosts montan solo el plan; `--show` con plan; `closure.json` y re-verificación; instalar/retirar escriben perfil, índice y cierre; re-firma | Instalar activa en el arranque siguiente; un cierre modificado en disco no monta artefactos y se reporta; `disabled` y no declarado tienen su semántica; las aprobaciones viejas dejan de valer |
| **A2.3**  | Recolección con raíces (índices, cierres y planes de sesiones vivas), registro `plan` de la sesión y documentación                      | El recolector no retira nada que una sesión viva tenga en su cierre; dos perfiles deduplican; suite y `verify` en 0           |
| **B.1**   | `Composition.ports` y `stop`; los seis modos declaran sus puertos                                                                   | Un puerto faltante falla cerrado antes de montar el árbol raíz; `stop` corre una vez y antes de `dispose`                      |
| **B.2**   | Modo desde el store: descubrimiento en el plan, importador del host, validación de `Composition`, registro superpuesto y anuncio (D214) | **C1**: un modo desde el store monta con los puertos del host; sin perfil, `--help` y `--list-modes` siguen igual        |
| **B.3**   | Tarjeta de plan: una por plan, diff, privilegio escrito, `y/n/a`; render legible en REPL y web; aprobación durable atada a la huella | **C2**: la tarjeta se lee sin volcar el cierre y no esconde ningún nodo con poder; una aprobación, un plan                  |
| **B.4**   | Caso de uso real: modo de mensajería con Telegram por long polling, `stop` que cierra el listener y smoke con transporte falso          | **C4**: corre de punta a punta; un fallo de nodo no tumba el proceso; el rastro queda en el log                              |

El orden no cambia §7; lo hace medible. Cada sub-etapa cierra con `deno task verify` y su sección en
[`development-log.md`](development-log.md). **Estado:** A1, A2 y B (B.1–B.4) hechas; nivel 3 completo.

## 8. Riesgos

| Riesgo                            | Qué lo mitiga                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------ |
| **Fatiga de aprobación**          | Resumen y detalle progresivo; el plan no puede ser un volcado (N3-2, N3-A9).    |
| **Privilegio sin contención**     | Decidir N3-A8 antes de habilitar modos de terceros; no prometer sandbox.        |
| **Auditabilidad degradada**       | `--show` con plan y hashes; rastro del plan (N3-A10).                           |
| **Determinismo del hash del plan** | Criterio de aceptación entre plataformas en la Etapa C.                        |
| **Arranque circular**             | Los modos de primera parte se registran en el arnés (N3-A11).                   |
| **Deriva documental**             | Ver §9: se corrigió antes de abrir A1 y A2, no después.                         |
| **Alcance sin borde**             | Frontera explícita (N3-A12) y rúbrica C1–C5.                                    |
| **Simetría sin caso de uso**      | C4 y N3-A13: sin caso real, el nivel 2 es el destino.                           |
| **Etapa A demasiado grande**      | Partición en A1 (cierre) y A2 (identidad, plan y recolección), con sus puertas; A2 se trabaja en A2.1–A2.3 (§7.1). |

## 9. Deriva documental detectada

Parte de los documentos que describen el nivel 2 estaban desfasados. Se corrigieron al abrir las
etapas A1 y A2, no después; la tabla se conserva como registro de lo que decía cada uno.

| Documento                                                       | Dice                                                                     | Estado real                                                                                     |
| --------------------------------------------------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- |
| [`niveles-plugin-first.md`](niveles-plugin-first.md#L181-L184)   | suite 925, contratos 28/29/28, modos 18/18/18                            | **corregido**: la suite es 1137 y `verify` está en 0 en Deno, Node y Bun                       |
| [`niveles-plugin-first.md`](niveles-plugin-first.md#L5)          | cabecera: «nivel 3 no comprometido» (D163, P19)                         | **corregido**: M19, M20, M21, M22, M23 y M11 están hechas; el nivel 3 tiene decisiones cerradas |
| [`development-log.md`](development-log.md#L10-L52)               | tabla de estado hasta Fase 17 y suite 925                                | **corregido**: filas para M19–M23 y M11, y el recuento vigente                                 |
| [`development-log.md`](development-log.md)                       | «D1–D183»                                                                | **corregido**: ya no queda esa mención; el log llega a D225                                    |
| [`docs/README.md`](README.md#L22)                                | «Registro de decisiones (D1–D183)»                                       | **corregido**: dice D1–D225                                                                    |
| [`docs/README.md`](README.md#L28)                                | la entrada decía «decisiones escritas (N3-1–N3-8 y N3-A1–N3-A13)»        | **corregido**: refleja las 24 decisiones cerradas y la Etapa C fuera del plan                  |
| [`niveles-plugin-first.md`](niveles-plugin-first.md#L52)         | «Abrir la superficie a artefactos de perfil no se hizo»                  | **corregido**: está hecho, M20/D182 (`mount: "profile"`)                                       |
| [`niveles-plugin-first.md`](niveles-plugin-first.md#L227-L230)   | S3-lite «implementado desde M20» y `serve` «se queda en el nivel 2»      | coherente; solo la cabecera de estado estaba atrasada                                          |
| [`niveles-plugin-first.md`](niveles-plugin-first.md#L278-L313)   | recomendaba «no comprometer el nivel 3» y listaba seis preguntas abiertas | **no registrada hasta ahora**: D201–D225 las cierra; corregido con remisión a este documento  |
| §2 de este documento                                             | perfil v1 y artefactos montados desde el índice                          | **corregido al abrir A2**: el perfil es v2 (A1); lo que falta es el plan que gobierna el montaje |

Con estas correcciones la deriva de A1 queda cerrada; la última fila registra lo que A1 dejó
explícitamente para A2. La tabla no se borra: dice qué estaba mal y quién lo decía, que es la mitad
del registro.

## 10. Registro consolidado de decisiones

Panel de control del documento. Las 24 decisiones están cerradas en **D201–D225**
([`development-log.md`](development-log.md)); la tabla registra la decisión tomada y su `D`. Donde la
decisión se apartó de la recomendación del bloque, la columna lo dice.

| ID     | Decisión                                      | Decisión tomada                                                                                        | D    |
| ------ | --------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---- |
| N3-1   | Contrato del modo como plugin                 | `ports` + `stop` en `Composition`; sin `depends`, que vive en el manifiesto y el cierre. No toca Stroma | D201 |
| N3-2   | Contenido de la tarjeta del grafo             | El objeto lleva el cierre completo; el REPL muestra raíz y deps directas y **nunca esconde un nodo con poder** | D202 |
| N3-3   | Browser y workers                             | Proyecto aparte, fuera del cierre y sin bloquearlo                                                     | D203 |
| N3-4   | Destino del cliente                           | Fuera del plan: el estático queda como cliente mínimo; roster y A2UI sin fecha                         | D204 |
| N3-5   | Publicación (M16.5)                           | No se reabre, y **la Etapa C sale del plan**                                                           | D205 |
| N3-6   | Papel de A2UI                                 | Fuera y sin fecha, de la misma clase que el roster                                                     | D206 |
| N3-7   | Confirmación tipada (P20)                     | **El plan se aprueba con `y/n/a`**; P20 sigue abierto                                                  | D207 |
| N3-8   | `mount` y recarga                             | Enum cerrado `session`, `profile` y `mode`; la recarga sigue el árbol, no el artefacto                 | D208 |
| N3-A1  | Unidad del grafo                              | `id@hash`, aristas de `provides`/`consumes` y **regla de completitud del cierre**                      | D209 |
| N3-A2  | Unidad del plugin                             | **Árbol Merkle**, con `format` y `link` separados                                                      | D210 |
| N3-A3  | Dónde se resuelve                             | Lanzador resuelve el cierre, loader de Stroma monta                                                    | D211 |
| N3-A4  | Versionado del perfil                         | v2 con `composition` como plugin incorporado                                                           | D212 |
| N3-A5  | Generalización de `mount`                     | Enum cerrado con `mode`, cuyo valor entra en la huella del cierre                                      | D213 |
| N3-A6  | Instalar y activar un modo                    | Instalar sí, activar en el arranque siguiente y anunciarlo                                             | D214 |
| N3-A7  | Recomposición                                 | Sin HMR de modo en v1                                                                                  | D215 |
| N3-A8  | Confianza de plugins de proceso               | **El privilegio se acepta y se declara en la tarjeta**; no se promete sandbox                          | D216 |
| N3-A9  | Una tarjeta o una por nodo                    | Una tarjeta por plan                                                                                   | D217 |
| N3-A10 | Auditoría compensatoria                       | `--show` con el cierre y `--json`                                                                      | D218 |
| N3-A11 | Modos actuales como plugins de primera parte  | De primera parte, registrados por el arnés                                                             | D219 |
| N3-A12 | Frontera del nivel 3                          | Cliente, A2UI, browser, publicación y WASM fuera                                                       | D220 |
| N3-A13 | Caso de uso real                              | **Un modo de mensajería**                                                                              | D221 |
| N3-A14 | Dependencias externas y resolución de módulos | Bundler real; el modo resuelto se diseña y queda fuera                                                 | D222 |
| N3-A15 | Modos de enlace: inline o resuelto            | `format` (empaquetado) + `link` (enlace), con el anti-híbrido                                          | D223 |
| N3-A16 | Store global, recolección y re-verificación   | Store global content-addressed, GC con raíces que incluyen sesiones vivas y re-verificación del cierre | D224 |

### Lo que cada decisión arrastra

Cuatro dependencias que hay que respetar al implementar, y que no se ven en la tabla:

- **D207 depende de D214.** Aprobar un plan que instala un modo con `y/n/a` solo es defendible porque
  instalar no activa. Si alguna vez se adopta la activación en el mismo run, P20 vuelve a la mesa.
- **D205 cambia el plan de §7.** Las etapas quedan en A1, A2 y B; la Etapa C pasa a proyecto
  posterior con las versiones, y no debe quedar en la lista como etapa pendiente.
- **D210 arrastra store, descriptor e índice**, y obliga a re-firmar las aprobaciones existentes. No es
  un cambio de formato: es un cambio de identidad.
- **D209 y D224 son la misma propiedad.** La completitud del cierre se comprueba al construir el plan;
  la re-verificación, al montarlo. Sin las dos, el cierre lo garantiza el resolvedor y puede mentir.

**Una consecuencia de secuencia, no de decisión.** D210 y D224 se implementan en A2, después del
cierre (A1): no aportan composición y su coste es el cambio de identidad. Ninguna decisión cambia;
cambia el orden, y las aprobaciones se re-firman una sola vez, al final.

Las dos decisiones que el análisis técnico no podía cerrar —N3-A8, de producto, y N3-A13, de
negocio— se cerraron las dos, y la primera es la que sostiene el resto: sin privilegio aceptado y
escrito, la tarjeta no podría ser honesta.

## 11. Preguntas residuales

Solo lo que ninguna decisión anterior cubría. **Las cuatro quedaron resueltas en D225**; se conserva el
planteamiento y se añade la resolución. Cerradas las cuatro, quedan tres **precisiones de
implementación** que no son preguntas abiertas (§11.1): el código las exige en cuanto se empieza.

1. **Orden de montaje con grafo.** El orden de §6.3 se expresa entero como claves —la superficie consume
   `http`, que da el carrier—, así que el orden topológico **sustituye** a la lista y §6.3 queda como
   documentación de lo que producen las claves; una restricción de orden que no quepa en una clave se
   arregla **añadiendo la clave**. Con dos precisiones: el loader no ordena —monta entrada a entrada y
   una que inyecta una clave no publicada se abre en `failed`—, así que el lanzador entrega la lista ya
   ordenada y **un ciclo es error del plan**.
2. **Plan y sesiones vivas.** Lo fija el **proceso**, porque la activación ocurre al arrancar (D214), y
   cada sesión **registra la huella con la que se abrió**. Se conserva la semántica de hoy sin que el
   plan cambie por debajo.
3. **Huella del plan.** Las dos opciones son **el mismo objeto**: el registro canónico de nodos —con
   `id`, `hash`, `scope` y `link`, más el cierre— es a la vez lo que se hashea y lo que permite el diff
   por nodo. Se hashea la estructura; el diff compara dos de esas estructuras.
4. **Qué es un nodo deshabilitado.** Los dos estados se distinguen **por dónde falla**:
   `disabled: true` es **instalado y no activo**, con la semántica que el loader ya le da —no se activa,
   y deshabilitar gana sobre cambiar `url` o `config`—; **declarado y no instalado** no es
   «deshabilitado», es **error del plan**, por la regla de completitud (D209).

### 11.1 Precisiones de implementación

Tres detalles que las decisiones no escriben y que el código exige en cuanto se empieza. No abren `D`:
no eligen entre opciones de producto, fijan cómo se leen tres campos ya decididos.

1. **El perfil v1 se rechaza, no se migra.** D212 cierra el v2 pero no dice qué pasa con un archivo
   `v: 1`. Se rechaza con `invalid_profile`, que nombra la versión y pide `v: 2`, como D162 hizo con el
   formato de sesión: hay dos declaraciones sembradas en código
   ([`shipped.ts`](../launcher/src/shipped.ts#L26-L50)) y cualquier home sembrado por M13 ya tiene v1,
   así que auto-migrar escribiría en un archivo del usuario sin que lo pida. La siembra pasa a v2 y
   la composición registrada se declara como el nodo incorporado del cierre, con el nombre que tenía.
2. **El árbol es la identidad; `format` describe la entrada.** Con D210 todo nodo es un árbol, así que
   `format` no puede responder «árbol sí o no»: enumera la pieza que el nodo nombra como entrada. La
   lectura de los cuatro valores de D223 queda: `source` = árbol con un archivo de fuente, `bundle` =
   árbol con un bundle, `tree` = varios archivos sin una entrada de módulo única, `wasm` = entrada WASM
   (P28, no se implementa). `link` aplica al nodo y solo existe `inline` hasta la Etapa C: un
   `link: "resolved"` se rechaza con el error que lo declara reservado, igual que hoy `package`.
3. **La línea del índice nombra el hash del árbol.** Hoy el índice no guarda hash —vive en el
   descriptor— y monta por nombre de archivo
   ([`extension-index.ts`](../rorqual/src/capabilities/extension-index.ts#L104-L133)); con D210 el
   montaje necesita la raíz del árbol en la línea, así que la línea `install` gana `hash`, `format` y
   `link`, y una línea sin `hash` es **malformada**: el artefacto no se monta y se reporta, en vez de
   interpretarse con la identidad vieja. El lector ya es tolerante por línea, así que el cambio no exige
   un `v` de índice. Además se retira el rechazo de `format: "package"` que cita D163
   ([`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L146-L155)): con D223
   `package` deja de ser un formato y pasa a ser `link: "resolved"`.

### 11.2 Precisiones de A2

Las decisiones de D201–D225 no eligen estos detalles; el código los exige antes de escribir la
primera línea de A2. No abren `D` por la misma regla que §11.1.

1. **Qué es el plan.** Los `plugins` declarados por el perfil resueltos contra el índice instalado. Un
   nodo declarado y no instalado es **error del plan** (D225); uno instalado y no declarado está
   **disponible y no activo**, no es un error ni un nodo del plan. `disabled: true` es **instalado e
   inactivo**: se conserva en el cierre, no se monta y sus `provides` no satisfacen a ningún
   consumidor (D209). El orden de desempate de los nodos sin arista es el orden de `plugins`, no el
   del índice.
2. **Dos cierres.** El **plan de artefactos** es lo que se aprueba y lo que la tarjeta muestra; el
   **cierre de componentes de sesión** de A1 sigue siendo el árbol que monta cada conversación.
   `--show` imprime los dos con huellas separadas y `--json` los da como dato. El plan no incluye la
   composición incorporada: sus claves son las disponibles del ámbito de sesión.
3. **Completitud por ámbito.** Un nodo `session` consume las claves del árbol raíz,
   `SESSION_STORE_KEYS` y las de la composición de sesión; uno `profile` o `mode`, las del proceso.
   El orden topológico solo ordena dentro del ámbito; la huella cubre el conjunto. Para que el ámbito
   `profile` sea comprobable de forma estática, el modo declara las claves que publica
   (`Composition.provides`, añadido en A2.2). `artifact` es una propiedad del contexto que el
   envoltorio entrega al artefacto, no una clave del registro: dos nodos del mismo árbol pueden
   tenerla sin chocar.
4. **El árbol y su hash.** Archivos con ruta relativa y separador `/`: sin `..`, sin `\`, sin rutas
   absolutas y sin dos rutas que colisionen al pasar a minúsculas. Contenido de texto UTF-8 sin NUL,
   con topes por archivo y por árbol. La raíz es de **16 hex**: SHA-256 de
   `{ "v": 1, "files": [{ "path", "hash" }] }`, con los archivos ordenados por ruta y `hash` el de
   contenido de cada archivo (16 hex). El orden de los archivos no cambia la raíz. El soporte binario
   queda para P28 y el nodo `wasm`.
5. **`format` y `link`.** `format`: `source | bundle | tree | wasm`; `link`: `inline | resolved`.
   `package` deja de ser un formato y su error remite a `link: "resolved"`. `tree` y `wasm` quedan
   reservados y se rechazan con el error que lo declara; `resolved` también, hasta la Etapa C.
   `externals` se rechaza en el builder de referencia: con `inline` no hay nada que resolver en
   runtime (D222).
6. **Sin migración del store viejo.** Un índice sin `hash` es línea malformada: se reporta y el
   artefacto no se monta. Las aprobaciones y los cierres anteriores a A2 se re-firman una sola vez, al
   final de A2.2; no se conservan dos identidades conviviendo. El store global guarda el árbol bajo
   `<home>/extensions/objects/<raíz>/`, y el índice, las aprobaciones, los descriptores y el cierre
   siguen en `<home>/profiles/<name>/extensions/`.
7. **Re-verificación del cierre.** Al montar se compara el plan resuelto con `closure.json`. Si
   difiere o falta, **no se monta ningún artefacto**, se reporta el diff y la sesión sigue sin ellos:
   el fallo es del montaje, no del proceso (D202, D214). `--show` marca el plan como no aprobado y
   permite re-firmarlo.
8. **Escritura del perfil.** Instalar y retirar editan `plugins` conservando el resto de la
   declaración, validan la lista resultante y escriben de forma atómica. El orden es árbol, índice,
   perfil, cierre y aprobaciones: si el perfil falla después del índice, el artefacto queda instalado
   y no declarado, que es inactivo y recuperable; el orden inverso declararía algo no instalado, que
   es error del plan. Retirar invierte los dos primeros —perfil y luego índice— por la misma razón.
9. **Recolección.** Raíces: el índice y el cierre aprobado de cada perfil, más el plan de cada sesión
   viva. Se ejecuta con `profile --gc`; no hay recolección automática mientras otro proceso con
   sesiones vivas no sea una raíz conocida. Nunca borra un objeto que una raíz nombre, y si una raíz
   no se puede leer aborta sin borrar nada. El límite entre procesos es el que D224 no resuelve y se
   documenta como tal.
10. **La sesión registra el plan.** Al abrir una sesión se anexa un registro `plan` con la huella y
    los nodos con los que se montó. El lector lo salta como `operation` y `approval`; un binario
    anterior lo pone en cuarentena, no lo pierde.
11. **`ctx.artifact(key)`.** Devuelve el texto del archivo del árbol y falla cerrado si la clave no
    existe, nombrando la clave y sin rutas del home. El envoltorio entrega a cada artefacto un contexto
    con su lector —no publica una key en el registro compartido—, así que dos nodos no comparten el
    espacio de claves. `WebAssembly` entra en el lint de portabilidad mientras `wasm` esté reservado
    (P28).

## Apéndice. Evidencia de código

| Pieza                              | Dónde                                                                                              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------- |
| Contrato de componente             | [`component.ts`](../stroma/packages/core/src/runtime/component.ts#L18-L26)                          |
| Entradas y configuración del loader | [`configuration.ts`](../stroma/packages/core/src/loader/configuration.ts#L15-L29)                   |
| Reconciliación transaccional       | [`loader.ts`](../stroma/packages/core/src/loader/loader.ts#L96-L212)                                |
| Diff de entradas                   | [`reconcile.ts`](../stroma/packages/core/src/loader/reconcile.ts#L21-L57)                           |
| Composición de sesión en código    | [`composition.ts`](../rorqual/src/composition.ts#L87-L96), [`composition.ts`](../rorqual/src/composition.ts#L315-L497) |
| Resolución como costura            | [`contracts.ts`](../rorqual/src/contracts.ts#L271-L273)                                             |
| Manifiesto y `format`              | [`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L83-L91), [`extension-manifest.ts`](../rorqual/src/capabilities/extension-manifest.ts#L146-L155) |
| Índice del perfil                  | [`extension-index.ts`](../rorqual/src/capabilities/extension-index.ts#L16-L27)                      |
| Store de extensiones               | [`contracts.ts`](../rorqual/src/contracts.ts#L915-L937)                                             |
| Host de sesión                     | [`extensions.ts`](../rorqual/src/capabilities/extensions.ts#L83-L105)                               |
| Host de superficie                 | [`profile-extension-host.ts`](../rorqual/src/capabilities/profile-extension-host.ts#L52-L185)       |
| Carrier HTTP                       | [`contracts.ts`](../rorqual/src/contracts.ts#L1827-L1835), [`http-carrier.ts`](../rorqual/src/http-carrier.ts#L179-L192) |
| Descriptor y rangos                | [`descriptor.ts`](../rorqual/src/descriptor.ts#L49-L117)                                            |
| Tarjeta de aprobación              | [`contracts.ts`](../rorqual/src/contracts.ts#L106-L121)                                             |
| Selección y modos                  | [`contracts.ts`](../launcher/src/contracts.ts#L138-L146), [`contracts.ts`](../launcher/src/contracts.ts#L195-L262) |
| Registro de modos                  | [`modes.ts`](../launcher/src/modes/modes.ts#L10-L20), [`contracts.ts`](../launcher/src/contracts.ts#L309) |
| Arranque y modo                    | [`launch.ts`](../launcher/src/launch.ts#L44-L52), [`compose.ts`](../launcher/src/compose.ts#L48-L52) |
| Esquema de perfil                  | [`profile.ts`](../launcher/src/profile.ts#L21-L59)                                                  |
| Superficie del perfil en el modo   | [`profile-surface.ts`](../launcher/src/profile-surface.ts#L17-L29)                                  |
| Catálogo del cliente               | [`web-assets.ts`](../rorqual/src/web-assets.ts), [`web/basic`](../web/basic/mod.ts)                  |
