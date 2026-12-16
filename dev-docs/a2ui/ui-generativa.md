# Composición `web-a2ui` — visión de producto

## Metadatos

| Campo     | Valor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado    | **Prototipo cerrado (D288–D306).** Los cinco cortes del contrato y el shell están cerrados. La idea sigue fuera del plan del nivel 3 (D204/D206/D220); el prototipo y su contrato viven en [`prototipo.md`](prototipo.md).                                                                                                                                                                                                                                                           |
| Ámbito    | Cliente de la composición `web-a2ui`: shell, superficies generadas por el agente, sistema de diseño y contrato de herramientas.                                                                                                                                                                                                                                                                                                                                                      |
| Sujeto    | Un renderer A2UI con catálogo propio dentro de la conversación, y un cromo de producto con el mismo sistema.                                                                                                                                                                                                                                                                                                                                                                         |
| No toca   | Stroma, el núcleo, el perfil y el transporte HTTP/SSE. El registro de superficies vive en un campo aditivo del mensaje `user` (D296), sin entrada ni versión nuevas.                                                                                                                                                                                                                                                                                                                 |
| Relación  | Reescribe la nota anterior de A2UI. El nivel 2 de pluginización no depende de esta idea; el nivel 3 no la incluye (D206).                                                                                                                                                                                                                                                                                                                                                            |
| Evidencia | Brainstorm, especificación A2UI v1.0 y contrato de datos revisado contra sus esquemas. El **renderer, el canal, la acción, el congelado y el shell existen** (cortes 2–5 y D306): el agente dibuja superficies, el cliente las reconstruye al recargar, una acción ejecuta la tool con la política del perfil, el congelado sobrevive y se pinta en su sitio, y la página tiene sidebar de sesiones, pestañas Chat/Trayectoria, canvas y composer. El reenvío `@ui:` queda diferido. |

Este documento describe la visión y sus decisiones de producto. Lo construido está en el prototipo,
con contrato propio en [`prototipo.md`](prototipo.md); el prototipo es la **composición
`web-a2ui`**, en paralelo al modo `web-basic` y con cliente propio en `web/a2ui/`. Las secciones de
producto siguen siendo revisables y el anexo técnico resume A2UI v1.0 para que la propuesta no se
apoye en capacidades que el protocolo no tiene. La sección 2 describe el shell que existe; cuando
una pieza es visión y no código, lo dice.

---

## 1. Visión

Dos frases:

- **El agente responde con interfaces.** Compone superficies con el catálogo del producto; no
  inyecta HTML ni ejecuta JS. La UI es un contrato, no código de plugins.
- **La UI es un artefacto desplegable.** El cromo es producto y varía por perfil; las recetas y las
  superficies son datos versionados, aprobables y reproducibles.

La conversación y el cromo comparten un solo sistema de diseño. La diferencia es la **autoría**, no
el motor: dentro de la conversación el agente compone y muta; fuera, el producto compone y el perfil
elige variantes.

Lo que hace novedosa la propuesta no es «el agente dibuja tarjetas» —eso ya lo hace A2UI— sino:

1. **Un loop de autoría.** El usuario pide un componente, el agente lo escribe como receta
   declarativa y lo instala en el perfil con el modelo de extensiones —aprobación, instalación y
   recarga—. La autoría se apoya en lo que ya existe; no pide un mecanismo nuevo.
2. **Un gobierno único del diseño.** Sidebar, pestañas, composer y superficies usan las mismas
   primitivas visuales y tokens; dentro de una superficie el agente no puede inventar un lenguaje
   visual paralelo. El sistema de diseño puede extenderse, pero solo instalando un artefacto
   aprobado, no improvisando estilos. El cromo del shell usa el kit por clases y tokens, no el
   renderer de superficies.

No es un framework de UI, ni un editor visual, ni un sistema de plugins de cliente con código
arbitrario.

---

## 2. Shell

```text
┌ sidebar ┬ [ Chat ] [ Trajectory ] ─────────┐
│ sesiones│ transcript: mensajes, tools,      │
│ por     │ aprobaciones y superficies A2UI    │
│ workspace│                                    │
│         ├────────────────────────────────────┤
│         │ composer (compartido)              │
└─────────┴────────────────────────────────────┘
```

**Construido (D306).** El shell vive en `web/a2ui/`: sidebar de sesiones, cabecera con las pestañas
Chat y Trayectoria, canvas de conversación y composer. Las dos vistas están montadas; la pestaña
solo alterna su visibilidad. El cromo usa los tokens del kit y clases propias del shell, no el
renderer de superficies.

### 2.1 Sidebar

Sesiones agrupadas por workspace, con el estado de cada una, y las acciones de refrescar, crear una
sesión y abrir Ajustes. Es cromo del producto: composición estática con los tokens del kit,
inmutable en la sesión. No pasa por A2UI y el agente no la genera. La sesión activa se marca en la
lista y sobrevive a la recarga por `localStorage`. **La variante por perfil** —layout, densidad y
sustitución de tokens— sigue siendo visión: el shell de esta versión tiene una sola disposición y
los cinco temas del kit, sin artefacto de diseño por perfil.

### 2.2 Canvas

El **canvas es la columna de conversación**, no una región aparte. Texto, diffs, tarjetas de tool,
imágenes, aprobaciones y superficies A2UI conviven en un solo flujo. A2UI no define transcript; el
transcript lo compone la aplicación y la superficie es un bloque más de la lista.

Es **persistente por sesión**: el historial completo sobrevive a recargas, cambios de pestaña y
cambios de turno. El canvas no se reinicia por turno ni desaparece para mostrar el log. El scroll
vive dentro de la columna: si el lector está abajo, los mensajes nuevos lo mantienen ahí; si subió a
leer historial, el stream no lo arrastra. Cambiar de sesión reconstruye el canvas desde el historial
guardado, sin volver a pedirle nada al modelo.

Se conserva el nombre «canvas» por producto, aunque en la práctica sea la conversación.

### 2.3 Pestañas Chat y Trayectoria

Se copia el modelo de DSH: **ambas vistas están montadas y cargadas**; el botón hace «toggle
visible», no re-montaje. El cambio no destruye scroll, stream SSE, foco ni borrador. La pestaña
activa es estado de UI por sesión y se recuerda en `localStorage`.

- **Chat.** Lectura humana: markdown, tarjetas de tool, aprobaciones y superficies.
- **Trajectory.** El registro de la sesión en texto, derivado del log —los mensajes que el cliente
  ya tiene— más los eventos que publica el transporte. Por turno: mensajes, tool calls con su
  resultado, uso de tokens, errores, los mensajes `render_ui` con sus rechazos de catálogo y las
  acciones de superficie con el tool call que producen. Las aprobaciones pendientes y los eventos
  del cliente (envío de una acción, cola, desenlace del run) se añaden a la misma lista. Con filtros
  (todo, conversación, tools, A2UI, rechazos y eventos), _follow tail_, copia al portapapeles y un
  toggle de JSON crudo. No hay un almacén aparte: `web/a2ui/lib/trajectory.js` deriva la lista y el
  cliente solo la pinta.

Cada llamada de tool es **una sola entrada** en el canvas, como en el chat de `web-basic` y en los
otros arneses del estudio: la tarjeta nace con la llamada —el nombre y el resumen de los argumentos
en la fila cerrada, con su estado `en curso`— y el resultado la rellena en el sitio. Al abrirla, el
cuerpo muestra la **entrada** y la **salida** juntas, en ese orden; cerrada ocupa una línea con el
resumen truncado con puntos suspensivos. Así una llamada larga no deja el canvas mudo y su resultado
no aparece en una segunda entrada. El estado de apertura de las tools normales se recuerda por
sesión y `toolCallId` en `localStorage`. Una llamada sin resultado se queda en `en curso`: cancelar
un run no la inventa. Desde **D323**, las tarjetas `render_ui` y los recibos de acción comparten la
misma fila plegable de una línea: la superficie activa o recién actualizada queda expandida en el
turno actual (reubicando la instancia viva si se actualiza desde un turno posterior), mientras que
las tarjetas congeladas, reemplazadas, rechazadas y los recibos de acción exitosos se contraen
automáticamente a una línea; solo las respuestas de texto quedan siempre abiertas. Un resultado
huérfano —un historial compactado a medias— abre su propia tarjeta. El resumen de la fila cerrada se
deriva en `web/a2ui/lib/calls.js`, puro y con suite.

La trayectoria es la prueba de lo que hizo el agente: si una superficie no se dibujó, ahí se ve por
qué. **La duración de una tool se mide en vivo**, mientras el run está abierto; el log de mensajes
no guarda marcas de tiempo, así que tras recargar la línea queda sin duración en vez de inventarla.

### 2.4 Composer

Debajo del canvas, tipo DSH: multilínea con auto-crecimiento, `Enter` envía y `Shift+Enter` salta,
cola de mensajes durante el run con botón de parar y **borrador por sesión**. Al completarse el run
se envía el primero de la cola; cancelar o fallar no la dispara, la deja a la vista para que el
lector decida. El borrador se guarda en `localStorage` por sesión, así que cambiar de conversación o
recargar no lo pierde.

**Pendiente en esta versión:** adjuntos por pegar o arrastrar, menciones `@` de archivos y comandos
`/`. El host no expone todavía una API para adjuntos, catálogo de archivos ni comandos, así que el
composer no los finge; se documentan como visión hasta que la pieza exista.

Es cromo del producto: la semántica de teclado no se genera. Pero **composer y acciones del canvas
entran por el mismo camino hacia el host** —la API de sesión y la política del perfil—: una acción
de superficie es otro llamador de la misma tool, no un régimen nuevo. No hay un bus de intenciones
aparte.

---

## 3. Superficies

### 3.1 Inline

Una superficie es un bloque más del transcript, junto al texto, los diffs, las tarjetas de tool y
las imágenes. Cada una es una isla con su data model, su `surfaceId` y su catálogo. No hay un panel
generativo separado del historial.

### 3.2 Ciclo de vida

1. El agente abre la superficie (`createSurface`) y la llena; en v1.0 puede traer ya `components` y
   `dataModel` en el mismo mensaje, o llegar después por stream (`updateComponents`,
   `updateDataModel`).
2. El usuario interactúa. Una `action.event` abre un turno y la superficie **se congela**. En el
   prototipo, `action.functionCall` ejecuta una función del renderer —las de validación del
   catálogo— y no abre turno ni congela; el RPC de funciones de v1.0, el que permitiría ejecutar una
   tool desde una función, queda fuera (§5). Por eso el camino con efectos es una `action.event`
   cuyo `name` resuelve a una tool: la ejecuta el host con la política del perfil y también congela.
3. El resultado de un turno llega como turno nuevo y puede dibujar otra superficie o actualizar la
   misma (`updateComponents` / `updateDataModel`). Si la superficie anterior quedó congelada por la
   acción, su bloque congelado se queda arriba como historial y el cliente monta una nueva instancia
   viva en el turno actual (D322): así conviven tarjetas de un solo envío y flujos multi-turno sobre
   el mismo `surfaceId`. Una validación de función deja su mensaje en el componente, sin tocar el
   data model desde el cliente. Una denegación o un error queda visible: no hay un no-op silencioso.

**Una superficie principal por turno.** Varias solo si el caso lo justifica; el límite es de
atención y layout, no de protocolo.

### 3.3 Congelado

**Es un requisito de producto, no una primitiva de A2UI.** Una superficie es interactiva mientras
está viva. Cuando una interacción la deja atrás —abre un turno o ejecuta una tool con efectos—, deja
de ser un formulario vivo y pasa a ser el registro de lo que se envió. Una validación de función no
la congela: la superficie sigue siendo el sitio donde el usuario busca, filtra o corrige.

**A2UI no lo trae.** No hay «solo lectura» ni «cerrar» una superficie: sigue mutable hasta que se
borra. El congelado se construye en el producto: la superficie usada se fija como **snapshot** de lo
que se envió y deja de aceptar interacción. `deleteSurface` limpia; no congela.

**El mecanismo quedó resuelto en el prototipo (D291).** Hay un store por conversación —no uno por
turno—, el snapshot copia el árbol final y el data model, y el congelado desactiva la interacción
con `inert` y una capa gris. El snapshot es lo que se persiste y lo que se pinta al recargar (§3.4).

### 3.4 Reenvío

Un elemento A2UI congelado se puede **reenviar por el composer como referencia**, no como JSON: un
chip `@ui:<surfaceId>` y una tool que lee el snapshot. Sirve para reintentar con otro input, para
fork y para pedir «hazlo igual pero más compacto».

Condición: el snapshot está persistido y es resoluble por id, con su catálogo y su versión. El
reenvío referencia el snapshot, no la receta: la receta puede haber cambiado y lo que se reenvía es
lo que el usuario vio. Pegar la definición en el mensaje gastaría tokens y abriría la puerta a
manipulación.

**Construido (corte 5, D296).** El snapshot viaja con la acción y se guarda como campo aditivo del
mensaje `user` que abre el turno. Al recargar, el snapshot se aplica a la superficie original, que
queda inerte bajo una capa gris; el turno de la acción se pinta como un recibo compacto, no como una
copia de la superficie. **El reenvío por composer queda diferido**: no hay botón «Reenviar» ni chip
en esta versión, y la tool `read_ui` sigue en el host para reabrirlo más adelante.

### 3.5 Cancelación

Un turno cancelado **no genera snapshot**: no se congela a medias ni deja un registro como si se
hubiera enviado. Lo que llegó queda en el log y en la trayectoria para diagnóstico. El descarte
automático de la superficie parcial no está en esta versión: el cliente no la borra al cancelar.

---

## 4. Sistema de diseño en capas

| Capa        | Qué es                                                    | Autoría                        | Mutabilidad             |
| ----------- | --------------------------------------------------------- | ------------------------------ | ----------------------- |
| Tokens      | Espaciado, tipografía, color por rol, elevación, densidad | Producto o artefacto de diseño | Por perfil; sustitución |
| Primitivas  | 13 componentes base del renderer                          | Producto o plugin (código)     | Inmutable               |
| Recetas     | Composición de primitivas con slots y bindings            | Agente, con aprobación         | Por perfil              |
| Superficies | Instancias con data model                                 | Agente                         | Por turno; congela      |

**«Componente» en la v1 significa receta**: datos, no código. Un componente con lógica real (un
editor, drag&drop) lo implementa el producto o llega como plugin aprobado; es la excepción, no el
camino. Si esa frontera no queda clara desde el principio, la promesa «pídele un componente al
agente» se rompe en el tercer caso.

Un sistema de diseño nuevo es viable si empieza por **restricciones** —escala tipográfica,
espaciado, roles de color, densidad, movimiento— y no por clonar Material. Los tokens se versionan.

El catálogo base —primitivas y funciones— es del producto. Se amplía instalando un artefacto o un
plugin, no en caliente: el agente no registra vocabulario nuevo durante una sesión.

El cromo por perfil no es una variante cerrada ni un roster de regiones: se compone de **artefactos
declarativos** (layout, densidad, tokens), con el conjunto abierto a extensión. No es código por
perfil: se amplía instalando o reemplazando artefactos, no editándolos; si fuera código, se
reconstruiría el problema de confianza del cliente y se multiplicaría la matriz de soporte.

Detalle que confirma la dirección: en A2UI v1.0 el `theme` salió de `createSurface`; el estilo es
100 % del renderer. Los tokens los aporta el producto o un artefacto de diseño, y el perfil elige
cuál.

---

## 5. Contrato y herramientas

Herramienta construida (D293); lo que sigue separa lo que existe de lo que es visión:

- **`render_ui`** — crea, actualiza y borra superficies del canvas. La herramienta no ejecuta nada:
  dibujar no pide aprobación. La superficie dibujada tampoco es inerte: un binding `@call` se evalúa
  al renderizar y una `action.functionCall` ejecuta una función del renderer —las de validación—.
  Las funciones del agente y el RPC de funciones de v1.0 que ejecutaría una tool quedan fuera (§6 de
  [`prototipo.md`](prototipo.md)); el camino con efectos es `action.event` con nombre de tool.

Reglas:

- **El catálogo es la frontera de confianza, y cubre componentes y funciones.** El agente solo
  compone lo registrado; un componente o una función desconocidos se rechazan y el rechazo queda
  visible en la trayectoria. Nada de HTML ni JS. Una función con efectos declararía
  `requiresUserActivation` y su `callAgentFunction` —fuera del prototipo— pasaría por la política
  del host: dibujar no autoriza una operación.
- **Una acción puede ser un turno o una función.** `action.event` abre un turno y el agente elige la
  tool; `action.functionCall` ejecuta una función del renderer sin turno y sin efectos fuera de la
  superficie. En el prototipo, una acción con efectos es una `action.event` cuyo nombre resuelve a
  una tool: pasa por el mismo ejecutor y la misma política que una llamada del agente, y el perfil
  decide si pide aprobación, la concede o la niega. No hay un régimen de confianza distinto para la
  superficie; hay otro llamador.
- **El atajo del prototipo (D295).** Mientras el RPC de funciones de v1.0 queda fuera, una
  `action.event` cuyo `name` es el de una tool de la sesión se ejecuta directo, sin modelo y con la
  aprobación del perfil; si el nombre no resuelve, la acción abre un turno. Es una regla del
  prototipo, no del protocolo: la vía general sigue siendo el RPC de funciones.
- **El tool call es explícito.** Cuando la acción resuelve a una tool, no la ejecuta el handler de
  la superficie: la entrega al ejecutor de tools del agente, que la registra como un tool call con
  su origen, sus argumentos y su resultado. El log y el transcript lo muestran como tal; una llamada
  de superficie no se esconde dentro de la respuesta de una función.
- **La aprobación muestra el origen y los argumentos.** Quién la disparó —agente o
  superficie/componente—, qué tool y los argumentos resueltos. La acción se resuelve desde la
  superficie viva del host, no desde el payload; el host valida la acción y el componente, y los
  argumentos los valida la tool al ejecutar.
- **La superficie no concede lo que el perfil no concede.** `allowedCallers` y
  `requiresUserActivation` acotan quién puede iniciar; la política del perfil decide si se pregunta.
- **Una receta se prueba antes de instalarse.** _(No implementado: el prototipo no instala
  recetas.)_ Se renderiza en una superficie de preview con el catálogo instalado y no se escribe en
  el perfil hasta que se aprueba. La preview usa las mismas primitivas y tokens, así que lo que se
  ve es lo que se instala.
- **La aprobación es la de la tool.** Una acción no añade una segunda aprobación: la de la tool se
  puede mostrar junto a la superficie de origen o en el panel de aprobaciones, pero es la misma.
- **Límites explícitos.** El número de nodos y de superficies, la profundidad de referencias y los
  ciclos o referencias huérfanas son límites del renderer, no del protocolo; un límite excedido
  rechaza, no degrada en silencio. Las restricciones de composición y de llamada las declara el
  catálogo: `allowedParents`/`allowedChildren` por componente y
  `allowedCallers`/`requiresUserActivation` por función.
- **El prompt lleva el catálogo, no el JSON de la superficie.** `launcher/src/a2ui/prompt.ts`
  construye las instrucciones desde el catálogo —sobres, componentes con sus formas internas,
  funciones y ejemplos validados de creación y actualización en JSON directo (D322)—; así el modelo
  conoce lo que puede usar sin arrastrar la superficie entera en cada turno. Formatos compactos como
  **A2UI Express** quedan como alternativa futura a evaluar si hace falta.
- **Toda superficie tiene representación textual.** CLI, TUI y lectores de pantalla no renderizan
  A2UI en la primera etapa, pero nunca se quedan sin la respuesta.

---

## 6. Persistencia, replay y versionado

El log de sesión guarda los mensajes A2UI, el snapshot final congelado, la acción que lo congeló y
el tool call que disparó, con los identificadores de catálogo y del artefacto de diseño con los que
nació la superficie. Con eso, recargar —y `fork` o `clone` cuando se usen— reconstruye el canvas sin
volver a pedirle nada al modelo. **El snapshot es canónico**: es lo que se pinta al recargar y lo
que se reenviará cuando el reenvío exista; los mensajes quedan como traza para la trayectoria. Un
turno cancelado no produce snapshot (§3.5).

- **Cómo se registra.** Se registra como resultado de `render_ui` (`toolResult.messages`), no como
  entrada nueva; el snapshot es un campo aditivo del mensaje `user` que abre el turno (D296).
- **Versionado.** El `catalogId` incluye versión y los tokens están versionados. Una superficie
  congelada se renderiza con el catálogo y el artefacto de diseño con los que nació; el renderer
  garantiza compatibilidad hacia delante. Si una primitiva desaparece, la superficie muestra un
  hueco visible, no un fallo. Es reproducible en datos y composición, no necesariamente en píxeles.

---

## 7. Confianza y accesibilidad

El catálogo ya resuelve lo que el modelo de DSH deja abierto: no hay código de UI de terceros en la
página, solo componentes registrados. El límite honesto sigue siendo el mismo: **el catálogo
declara, alguien implementa**. Las recetas cubren composición, no UI rica.

- La aprobación de una receta cubre el artefacto en el perfil; la de una acción es la de la tool que
  invoca, con su origen y sus argumentos a la vista.
- **La accesibilidad es requisito del renderer, no solo del catálogo.** La v1.0 impone a la
  implementación propagar atributos de accesibilidad e inferir semántica por defecto, y
  `@accessibility` los sobrescribe. Etiquetas, foco, teclado y regiones vivas son baseline del
  renderer: sin él, la UI generada es bonita e inusable. El prototipo debe probarse con teclado.
- El texto es siempre el canal de respaldo; A2UI es una mejora, no un requisito.

---

## 8. Prototipo mínimo

El experimento acotado que el contrato de [`prototipo.md`](prototipo.md) ordena en cinco cortes; ya
no decide si la idea merece una fase, sino si el renderer y el catálogo sostienen el producto. Los
cinco cortes están cerrados (D291–D296) y el shell se cerró en D306: el renderer vanilla dibuja el
fixture con el kit y los cinco temas, el canal real (`render_ui` + `toolResult`/SSE) entrega
superficies del agente que sobreviven a la recarga, una acción de superficie ejecuta la tool con el
mismo ejecutor y la misma aprobación que el agente, o abre un turno si su nombre no resuelve, y la
página tiene sidebar, pestañas Chat/Trayectoria, canvas y composer. La reconciliación, el foco, el
congelado, el rechazo, la reconstrucción, la acción y el shell se comprobaron en un navegador real
(D291–D296, D306).

1. **Hecho (D306).** Shell de una página: sidebar de sesiones agrupadas por workspace, pestañas Chat
   y Trayectoria montadas a la vez, canvas y composer con cola y borrador por sesión. El cromo se
   dibuja con los tokens del kit y clases propias del shell.
2. **Hecho (D288, D291).** Catálogo base de 13 primitivas y 6 funciones. Las recetas —tarjeta de
   pedido, formulario, aprobación— son árboles de primitivas que el agente compone, no tipos del
   catálogo.
3. **Hecho (D293, D294).** `render_ui` con SSE: la superficie se dibuja inline y se congela cuando
   una acción abre un turno o ejecuta una tool con efectos.
4. **Hecho (D295).** Una acción que vuelve como tool call ejecutado por el agente, con su aprobación
   y su entrada en la trayectoria. La tool directa la ejecuta el host con el mismo ejecutor, y el
   turno lleva la acción al agente.
5. **Hecho (D306).** Trayectoria que muestra los mensajes, las tool calls, las acciones de
   superficie con su tool call y los rechazos del catálogo, con filtros, _follow tail_, copia y JSON
   crudo. Se deriva del log en `web/a2ui/lib/trajectory.js`.
6. **Hecho (D296).** Persistencia del snapshot y reconstrucción al recargar; el congelado se pinta
   en la superficie original, no en una copia.
7. **Decidido (D288).** El renderer es vanilla mínimo sobre el kit; Lit queda como escape si no
   cubre el catálogo o la accesibilidad base, y solo con build aislado en este modo.

Criterios de éxito: crear, actualizar y congelar una superficie; una acción ejecutada con aprobación
y visible como tool call; un componente fuera de catálogo rechazado y visible en la trayectoria; el
canvas sobrevive a la recarga y al cambio de pestaña; el chat sigue siendo legible sin superficies;
la cola no pierde un mensaje escrito durante el run y el borrador es de cada sesión.

**Fuera de esta versión:** adjuntos, menciones `@` y comandos `/` del composer; reenvío `@ui:`; RPC
de funciones de v1.0; preview y aprobación de recetas; descarte automático de la superficie de un
turno cancelado.

Criterio de descarte: si la UI que el producto necesita no se puede expresar sin código de cliente,
A2UI complementa al modelo de DSH, no lo sustituye.

---

## 9. Preguntas abiertas

1. ~~¿Renderer vanilla, Lit u otro?~~ Decidido: vanilla en el prototipo (D288). Lit sigue siendo la
   salida si el prototipo no cubre el catálogo o la accesibilidad base, y solo con build aislado.

El resto de las decisiones de producto quedó fijado en las secciones anteriores.

---

## 10. No objetivos

- Reescribir el cliente web ahora.
- Plugins de cliente con código arbitrario.
- Meter A2UI en el núcleo o en Stroma.
- Prometer A2UI en CLI o TUI en la primera etapa.
- Editor visual con drag&drop.
- Cambiar el protocolo HTTP/SSE o el transporte de sesiones.

---

## 11. Relación con la pluginización

Para leer esta sección: **nivel 2** significa plugins de host con el perfil como unidad de
despliegue y aprobación humana; **nivel 3** significa composición de plugins declarativa, con el
perfil como lista y los modos como plugins. Ninguno de los dos se decide aquí.

- **Nivel 2 (histórico):** no necesita A2UI. La UI puede seguir clásica y añadir una vista de
  extensiones; A2UI sería una idea posterior.
- **Nivel 3 (vigente, sin A2UI):** A2UI es una pieza natural, pero quedó fuera (D206). El catálogo
  es la composición de UI, el renderer es el producto y los plugins aportan superficies y recetas.
  El prototipo vive aparte, es una composición de primera parte en paralelo al modo `web-basic`
  (D288, D289) y no reabre este plan.
- **Independencia:** se prototipa con la API actual y sin esperar al nivel 3 (D288), y así se valida
  la idea sin comprometer la arquitectura de plugins.

---

## 12. Anexo: A2UI v1.0

Especificación vigente: [protocolo](https://a2ui.org/specification/v1.0-a2ui/),
[mensajes](https://a2ui.org/concepts/messages/), [catálogos](https://a2ui.org/concepts/catalogs/),
[integración de cliente](https://a2ui.org/guides/client-integration/).

**Mensajes del agente al renderer:** `createSurface`, `updateComponents`, `updateDataModel`,
`deleteSurface`, `callRendererFunction` y `agentFunctionResponse` (v1.0).

**Mensajes del renderer al agente:** `action`, `callAgentFunction`, `rendererFunctionResponse`,
`error`.

**Forma del hilo:** cada mensaje es `{ "version": "1.0", "<tipo>": { … } }`, con una sola clave de
tipo; claves extra son inválidas. El sobre es `agent_to_renderer.json` / `renderer_to_agent.json`.

**Catálogo.** Componentes y funciones registrados; el agente solo puede usar lo que existe. Un
catálogo propio restringe el lenguaje visual al del producto. `@catalogId` permite mezclar catálogos
por componente. El catálogo es un documento `catalog_definition.json`: componentes como JSON Schema
con `component: { const: … }`, hijos `Child`/`ChildList`, `allowedParents`/`allowedChildren`, y
funciones con `returnType`, `allowedCallers` y `requiresUserActivation`.

**Data binding.** `@path` y `@call`; los inputs usan dos vías en `value` y `sendDataModel` adjunta
el data model completo en la metadata de cada mensaje (`a2uiRendererDataModel` en v1.0).

**Transporte.** Agnóstico: AG-UI, A2A, MCP, SSE + JSON-RPC, WebSocket o REST. Rorqual ya tiene SSE y
POST; no hace falta inventar un RPC.

**Alcance del renderer.** El prototipo usa un `MessageProcessor` por conversación (D291), así que el
agente puede actualizar una superficie de un turno anterior. El congelado no depende de esa
elección: es un requisito de producto (§3.3) y su mecanismo quedó en snapshot más `inert`.

**Lo que no trae.** No hay congelado ni solo lectura, ni transcript, ni tema en `createSurface`
(v1.0). En accesibilidad sí hay obligación: la spec exige al renderer propagar atributos e inferir
semántica por defecto, y `@accessibility` sobrescribe lo inferido.

---

## 13. Relación y evidencia

- [`modo-serve.md`](../modo-serve.md) — `serve` y `web-basic` como composiciones de plugins.
- [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) — artefactos, perfil, aprobación y
  recarga: el sustrato de las recetas y su aprobación.
- [`plugin-first.md`](../plugin-first.md) — qué queda en el núcleo y qué es un plugin.
- [`niveles-plugin-first.md`](../niveles-plugin-first.md) — nivel 3 vigente e implementado; nivel 2
  histórico.
- [`cliente-web-borrador.md`](../archive/cliente-web-borrador.md) — historia de la discusión del
  cliente.
- [`prototipo.md`](prototipo.md) — contrato de datos del prototipo, conforme a A2UI v1.0, y sus
  cinco cortes.
- [`kit.md`](kit.md) — especificación del kit: tokens de forma, contrato de temas v2, invariantes de
  contraste, procedencia y versionado.
- [`web/ui/lib/themes.css`](../../web/ui/lib/themes.css) — implementación del contrato de color:
  cinco paletas × dos modos × dieciocho roles.
- [`../README.md`](../README.md) — índice y estado de los documentos de desarrollo.
