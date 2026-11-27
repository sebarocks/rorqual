# Modo web con A2UI — visión de producto

## Metadatos

| Campo     | Valor                                                                                                                              |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Estado    | **Idea no comprometida.** Visión de producto y decisiones de diseño de un brainstorm; no hay plan, entregas ni `D`.                |
| Ámbito    | Cliente web: shell, superficies generadas por el agente, sistema de diseño y contrato de herramientas.                             |
| Sujeto    | Un renderer A2UI con catálogo propio dentro de la conversación, y un cromo de producto con el mismo sistema.                       |
| No toca   | Stroma, el núcleo, el perfil y el transporte HTTP/SSE. El registro de superficies en el formato de sesión es una pregunta abierta. |
| Relación  | Reescribe la nota anterior de A2UI. El nivel 2 de pluginización no depende de esta idea; el nivel 3 la usaría.                     |
| Evidencia | Brainstorm de producto y lectura de la especificación A2UI v1.0. **Sin prototipo**; lo descrito es una hipótesis.                  |

Este documento describe una dirección, no un compromiso. Las secciones de producto son decisiones de
diseño tomadas en la discusión y todavía revisables; el anexo técnico resume A2UI v1.0 para que la
propuesta no se apoye en capacidades que el protocolo no tiene.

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
   declarativa, se instala en el perfil con aprobación y queda disponible en sesiones futuras.
2. **Un gobierno único del diseño.** Sidebar, pestañas, composer y superficies se dibujan con las
   mismas primitivas y tokens; el agente no puede inventar un lenguaje visual paralelo.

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

### 2.1 Sidebar

Sesiones agrupadas por workspace y botón de opciones. Es cromo del producto: composición estática
del mismo sistema de componentes, inmutable y elegida por perfil (layout, densidad, tokens). No pasa
por A2UI y el agente no la genera.

### 2.2 Canvas

El **canvas es la columna de conversación**, no una región aparte. Chat, tarjetas de tool,
aprobaciones y superficies A2UI conviven en un solo flujo. A2UI no define transcript; el transcript
lo compone la aplicación y la superficie es un bloque más de la lista.

Es **persistente por sesión**: el historial completo sobrevive a recargas, cambios de pestaña y
cambios de turno. El canvas no se reinicia por turno ni desaparece para mostrar el log.

Se conserva el nombre «canvas» por producto, aunque en la práctica sea la conversación.

### 2.3 Pestañas Chat y Trajectory

Se copia el modelo de DSH: **ambas vistas están montadas y cargadas**; el botón hace «toggle
visible», no re-montaje. El cambio no destruye scroll, stream SSE, foco ni borrador.

- **Chat.** Lectura humana: markdown, tarjetas de tool, aprobaciones y superficies.
- **Trajectory.** El registro de la sesión en texto: por turno, mensajes, tool calls con duración,
  resultados, aprobaciones, uso de tokens, errores y los mensajes A2UI con sus rechazos de catálogo.
  Con filtros, _follow tail_, copia y un toggle de JSON crudo.

La pestaña activa es estado de UI por sesión, no estado del agente. La trayectoria es la prueba de
lo que hizo el agente: si una superficie no se dibujó, ahí se ve por qué.

### 2.4 Composer

Debajo del canvas, tipo DSH: multilínea con auto-crecimiento, `Enter` envía y `Shift+Enter` salta,
adjuntos por pegar o arrastrar, menciones `@` de archivos, comandos `/`, cola de mensajes durante el
run con botón de parar y borrador por sesión.

Es cromo del producto: la semántica de teclado no se genera. Pero **composer y acciones del canvas
entran por el mismo bus de intenciones** (`enviar mensaje`, `invocar tool`, `aprobar`). Dos
productores, un solo camino hacia la política del host.

---

## 3. Superficies

### 3.1 Inline

Una superficie es un bloque del transcript, como un mensaje o una tarjeta. Cada una es una isla con
su data model, su `surfaceId` y su catálogo. No hay un panel generativo separado del historial.

### 3.2 Ciclo de vida

1. El agente abre la superficie (`createSurface`) y la llena por stream (`updateComponents`,
   `updateDataModel`).
2. El usuario interactúa.
3. Una acción vuelve al host y la superficie **se congela**.
4. El resultado llega como turno nuevo, con superficie nueva.

Propuesta: **una superficie principal por turno**. Varias por turno solo si un caso concreto lo
justifica; cada una encarece el congelado y el layout.

### 3.3 Congelado

**El congelado no existe en A2UI.** No hay primitiva de «solo lectura» ni de «cerrar» una
superficie: una superficie sigue viva y mutable hasta que se borra. El congelado es una regla de
producto construida sobre dos piezas:

- **Un `MessageProcessor` por turno.** Al cerrar el turno, la superficie deja de ser destino de
  updates. Con uno por conversación el agente podría mutar superficies pasadas por `surfaceId`, y
  eso se rechaza para un transcript.
- **Una regla del renderer.** Al enviar una acción, el cliente captura el data model vigente
  (`sendDataModel`), lo fija como estado final y deshabilita inputs y acciones de esa superficie.

La superficie congelada queda como **snapshot** de lo que se envió. `deleteSurface` se usa para
limpiar, no para congelar. Los `surfaceId` llevan prefijo de turno para no colisionar en el contexto
de render.

### 3.4 Reenvío

Un elemento A2UI congelado se puede **reenviar por el composer como referencia**, no como JSON: un
chip `@ui:<surfaceId>` y una tool que lee el snapshot. Sirve para reintentar con otro input, para
fork y para pedir «hazlo igual pero más compacto».

Condición: el snapshot está persistido y es resoluble por id, con su catálogo y su versión. Pegar la
definición en el mensaje gastaría tokens y abriría la puerta a manipulación.

### 3.5 Cancelación

Un turno cancelado **descarta la superficie parcial**; no se congela a medias ni deja componentes
huérfanos. Lo que llegó queda en la trayectoria para diagnóstico.

---

## 4. Sistema de diseño en capas

| Capa        | Qué es                                                    | Autoría                        | Mutabilidad        |
| ----------- | --------------------------------------------------------- | ------------------------------ | ------------------ |
| Tokens      | Espaciado, tipografía, color por rol, elevación, densidad | Producto; se eligen por perfil | Por perfil         |
| Primitivas  | ~10–12 componentes base del renderer                      | Producto (código)              | Inmutable          |
| Recetas     | Composición de primitivas con slots y bindings            | Agente, con aprobación         | Por perfil         |
| Superficies | Instancias con data model                                 | Agente                         | Por turno; congela |

**«Componente» en la v1 significa receta**: datos, no código. Un componente con lógica real (un
editor, drag&drop) lo implementa el producto o llega como plugin aprobado; es la excepción, no el
camino. Si esa frontera no queda clara desde el principio, la promesa «pídele un componente al
agente» se rompe en el tercer caso.

Un sistema de diseño nuevo es viable si empieza por **restricciones** —escala tipográfica,
espaciado, roles de color, densidad, movimiento— y no por clonar Material. Los tokens se versionan.

El cromo por perfil es un **conjunto cerrado de variantes del producto** (layout, densidad, tokens),
no código por perfil. Si no, se reconstruye el problema de confianza del cliente y se multiplica la
matriz de soporte.

Detalle que confirma la dirección: en A2UI v1.0 el `theme` salió de `createSurface`; el estilo es
100 % del renderer. Los tokens viven en el producto y el perfil los elige.

---

## 5. Contrato y herramientas

Nombres propuestos, no cerrados:

- **`render_ui`** — crea, actualiza y borra superficies del canvas. No ejecuta nada: dibujar no pide
  aprobación.
- **`author_ui`** — crea o edita recetas y tokens, y los instala en el perfil. Pasa por la
  aprobación por `(perfil, id@hash)` del modelo de extensiones y la sesión recarga al cerrar el
  turno.

Reglas:

- **El catálogo es la frontera de confianza.** El agente solo compone lo registrado; un componente
  desconocido se rechaza y el rechazo queda visible en la trayectoria. Nada de HTML ni JS.
- **Las acciones no saltan la política.** Una `action` vuelve al host por el bus de intenciones y se
  traduce a una tool con su autorización y su aprobación de siempre.
- **Límites explícitos.** Profundidad y tamaño del árbol, número de superficies, acciones permitidas
  por superficie. Un límite excedido rechaza, no degrada en silencio.
- **El prompt lleva el catálogo, no el JSON de la superficie.** El generador de skills de A2UI
  construye las instrucciones desde el catálogo; así el modelo conoce lo que puede usar sin
  arrastrar la superficie entera en cada turno.
- **Toda superficie tiene representación textual.** CLI, TUI y lectores de pantalla no renderizan
  A2UI en la primera etapa, pero nunca se quedan sin la respuesta.

---

## 6. Persistencia, replay y versionado

El log de sesión debe poder guardar los mensajes A2UI, el snapshot final congelado y los
identificadores de catálogo y tokens con los que nació la superficie. Con eso, recargar, `fork` y
`clone` reconstruyen el canvas sin volver a pedirle nada al modelo.

- **Cómo se registra** —entrada propia, resultado de tool o evento aparte— es pregunta abierta; el
  formato de sesión no se compromete en esta nota.
- **Versionado.** El `catalogId` incluye versión y los tokens están versionados. Una superficie
  congelada se renderiza con la versión con la que nació; una receta retirada no rompe el historial.

---

## 7. Confianza y accesibilidad

El catálogo ya resuelve lo que el modelo de DSH deja abierto: no hay código de UI de terceros en la
página, solo componentes registrados. El límite honesto sigue siendo el mismo: **el catálogo
declara, alguien implementa**. Las recetas cubren composición, no UI rica.

- La aprobación de una receta cubre el artefacto en el perfil; la aprobación de una acción sigue
  siendo la de la tool que invoca.
- La accesibilidad es requisito de catálogo: etiquetas, foco, teclado y regiones vivas. Sin
  baseline, la UI generada es bonita e inusable. El prototipo debe probarse con teclado.
- El texto es siempre el canal de respaldo; A2UI es una mejora, no un requisito.

---

## 8. Prototipo mínimo

No es un plan; es un experimento acotado para decidir si la idea merece una fase.

1. Shell de una página: sidebar, pestañas, canvas y composer, con el sidebar dibujado con las mismas
   primitivas.
2. Catálogo base de ~10 primitivas y ~5 recetas.
3. `render_ui` con SSE: la superficie se dibuja inline y se congela al enviar una acción.
4. Una acción que vuelve como tool call con la aprobación de siempre.
5. Trayectoria que muestra los mensajes A2UI y los rechazos del catálogo.
6. Persistencia del snapshot y reconstrucción al recargar.

Criterios de éxito: crear, actualizar y congelar una superficie; una acción ejecutada con
aprobación; un componente fuera de catálogo rechazado y visible en la trayectoria; el canvas
sobrevive a la recarga y al cambio de pestaña; el chat sigue siendo legible sin superficies.

Criterio de descarte: si la UI que el producto necesita no se puede expresar sin código de cliente,
A2UI complementa al modelo de DSH, no lo sustituye.

---

## 9. Preguntas abiertas

1. ¿Cómo se registran las superficies en el formato de sesión sin romper v6?
2. ¿Una superficie principal por turno o varias?
3. ¿El catálogo base es del producto o del perfil? ¿Se puede ampliar sin instalar una receta?
4. Si una receta o un token cambia, ¿qué renderiza una superficie congelada?
5. ¿El reenvío referencia el snapshot o la receta?
6. ¿Cómo se prueba una receta antes de instalarla en el perfil?
7. ¿El cromo por perfil es variante cerrada o composición de regiones?
8. ¿La trayectoria se guarda o se deriva del log?
9. ¿Una acción puede abrir una aprobación inline sobre la superficie congelada?
10. ¿Renderer vanilla, Lit u otro? ¿Se acepta build en el cliente?

---

## 10. No objetivos

- Reescribir el cliente web ahora.
- Plugins de cliente con código arbitrario.
- Meter A2UI en el núcleo o en Stroma.
- Prometer A2UI en CLI o TUI en la primera etapa.
- Editor visual con drag&drop.
- Elegir un renderer definitivo antes del prototipo.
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
- **Independencia:** se puede prototipar con la API actual sin esperar al nivel 3, y así se valida
  la idea sin comprometer la arquitectura de plugins.

---

## 12. Anexo: A2UI v1.0

Especificación vigente: [protocolo](https://a2ui.org/specification/v1.0-a2ui/),
[mensajes](https://a2ui.org/concepts/messages/), [catálogos](https://a2ui.org/concepts/catalogs/),
[integración de cliente](https://a2ui.org/guides/client-integration/).

**Mensajes del agente al renderer:** `createSurface`, `updateComponents`, `updateDataModel`,
`deleteSurface`; v1.0 añade funciones bidireccionales (`callRendererFunction`,
`agentFunctionResponse`).

**Mensajes del renderer al agente:** `action`, `callAgentFunction`, `rendererFunctionResponse`,
`error`.

**Catálogo.** Componentes y funciones registrados; el agente solo puede usar lo que existe. Un
catálogo propio restringe el lenguaje visual al del producto. `@catalogId` permite mezclar catálogos
por componente.

**Data binding.** `@path` y `@call`; `sendDataModel` adjunta el data model completo en la metadata
de cada mensaje.

**Transporte.** Agnóstico: AG-UI, A2A, MCP, SSE + JSON-RPC, WebSocket o REST. Rorqual ya tiene SSE y
POST; no hace falta inventar un RPC.

**Alcance del renderer.** Un `MessageProcessor` por conversación permite al agente actualizar
cualquier superficie pasada; uno por turno lo limita al turno activo. De ahí sale el congelado.

**Lo que no trae.** No hay congelado ni solo lectura; no hay transcript; no hay tema en
`createSurface` (v1.0); no hay garantía de accesibilidad más allá de lo que declare el catálogo.

---

## 13. Relación y evidencia

- [`modo-serve.md`](modo-serve.md) — `serve` y `web` como composiciones de plugins.
- [`modelo-extensiones.md`](modelo-extensiones.md) — artefactos, perfil, aprobación y recarga: el
  sustrato de `author_ui`.
- [`plugin-first.md`](plugin-first.md) — qué queda en el núcleo y qué es un plugin.
- [`niveles-plugin-first.md`](niveles-plugin-first.md) — nivel 3 vigente e implementado; nivel 2 histórico.
- [`cliente-web-borrador.md`](cliente-web-borrador.md) — historia de la discusión del cliente.
- [`docs/README.md`](README.md) — índice y estado de los documentos.
