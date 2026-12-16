# Prototipo A2UI — contrato y orden

## Metadatos

| Campo     | Valor                                                                                                                                                                                                                                         |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado    | **Vigente (D288–D306).** Contrato aceptado; cortes 1–5 cerrados y shell cerrado (D306). El prototipo sigue fuera del plan del nivel 3.                                                                                                        |
| Ámbito    | Renderer vanilla en el cliente de la composición `web-a2ui`, shell de la página, catálogo de producto y el canal por el que una superficie llega y se congela.                                                                                |
| No toca   | Stroma, el núcleo ni el perfil. El transporte existente (SSE + POST) se usa tal cual; A2UI es una composición `web-a2ui` de primera parte, en paralelo al modo `web-basic`, no una capacidad suya.                                            |
| Evidencia | [Especificación A2UI v1.0](https://a2ui.org/specification/v1.0-a2ui/), [esquemas v1.0](https://a2ui.org/specification/v1.0/schemas/), la [especificación del kit](kit.md) con su contrato de temas v2 y el campo aditivo `toolResult` (D257). |

---

## 1. Orden

Cinco cortes. Cada uno deja algo verificable y no depende del siguiente.

| # | Entrega                                                         | Puerta de aceptación                                                          | Estado                       |
| - | --------------------------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------------- |
| 1 | Contrato (este documento) y catálogo v1                         | Revisión: sobres, canal, catálogo y límites                                   | **Hecho (D288)**             |
| 2 | Núcleo puro, cliente `web/a2ui/` y renderer vanilla con fixture | Superficie inline con el kit; actualiza sin remontar; congela; rechaza        | **Hecho (D290, D291, D292)** |
| 3 | `render_ui`, ruta del catálogo y SSE                            | Una superficie real desde el agente; sobrevive a la recarga                   | **Hecho (D293, D294)**       |
| 4 | Acción → tool call con aprobación                               | El botón ejecuta la tool con la política del perfil y queda en la trayectoria | **Hecho (D295)**             |
| 5 | Snapshot congelado; reenvío `@ui:` diferido                     | Congelado reproducible tras recarga; el reenvío por composer queda diferido   | **Hecho (D296)**             |

El corte 1 no produjo código: fue la revisión que evitó rehacer los otros cuatro. El corte 2 se
cerró en D291 con el renderer, el fixture y los temas, y en D292 con la copia propia del store. El
corte 3 se cerró en D293 con la tool `render_ui` y en D294 con el cliente que dibuja y reconstruye
las superficies del historial. El corte 4 se cerró en D295: la acción vuelve al host y la tool se
ejecuta con el mismo ejecutor y la misma política que una llamada del agente. El corte 5 se cerró en
D296: el snapshot viaja con la acción, el host lo valida y lo guarda en el turno; el congelado se
pinta en su sitio y el turno de la acción muestra un recibo. El reenvío `@ui:` queda diferido.

Después del contrato, el **shell de la página** —producto, no protocolo— se cerró en D306: sidebar
de sesiones agrupadas por workspace, pestañas Chat y Trayectoria montadas a la vez, canvas
persistente y composer con cola y borrador por sesión. No añade mensajes ni cambia el contrato:
consume los mismos `toolResult` y snapshots que los cortes 2–5. Su aceptación está en §5.4.

---

## 2. Contrato de datos

El protocolo es el de A2UI v1.0: **no inventamos sobre**. Lo que añadimos vive en el transporte
(tool result, SSE) y en el producto (congelado, aprobación), y se marca como tal.

**El modo es una composición de primera parte.** `web-a2ui` comparte la fábrica de
[`launcher/src/modes/web.ts`](../../launcher/src/modes/web.ts), se registra en `defaultModes` y
sirve su propio cliente en `web/a2ui/`; sus rutas son `/` → `/a2ui/` y `/a2ui/catalog.json`. El modo
`web-basic` no se toca: conserva su cliente, su fallback y su tabla de assets. La raíz del modo
redirige al shell para que el enlace de lanzamiento aterrice en el cliente correcto.

### 2.1 Mensajes

Cada mensaje es un objeto JSON con `version: "1.0"` y **una sola** clave de tipo. El sobre es el de
[`agent_to_renderer.json`](https://a2ui.org/specification/v1_0/agent_to_renderer.json): claves extra
son inválidas.

```json
{ "version": "1.0", "createSurface": {
  "surfaceId": "s-42",
  "catalogId": "rorqual.dev:a2ui-kit@1",
  "sendDataModel": true,
  "components": [ /* lista plana, con id "root" */ ],
  "dataModel": { "order": { "id": "A-42", "total": 680 } }
} }

{ "version": "1.0", "updateComponents": { "surfaceId": "s-42", "components": [ /* … */ ] } }

{ "version": "1.0", "updateDataModel": { "surfaceId": "s-42", "path": "/order/status", "value": "cancelled" } }

{ "version": "1.0", "deleteSurface": { "surfaceId": "s-42" } }
```

Reglas que vienen de la especificación:

- **`surfaceId` único por `MessageProcessor`.** El nuestro es uno por conversación. Repetir un
  `createSurface` es `INTEGRITY_ERROR`; actualizar una superficie que no existe, también.
- **`createSurface` instancia el contenedor `Surface`** con `child: "root"`; uno de los componentes
  debe tener `id: "root"`. `Surface` no se envía ni se modifica.
- **`components` es una lista plana**, no un árbol: los vínculos son referencias por `id`.
- **`updateComponents` añade o reemplaza por `id`.** Omitir un componente no lo borra: deja de estar
  referenciado desde `root` y no se dibuja. Para borrar, se cambia el padre o se borra la
  superficie.
- **`updateDataModel`** hace upsert en el JSON Pointer `path`; sin `path` o con `/` reemplaza la
  raíz; `value: null` borra la clave. `value` es obligatorio.
- **`catalogId`** es opcional en v1.0 y fija el catálogo por defecto de la superficie.
- **`sendDataModel: true`** hace que el renderer adjunte el data model completo en la metadata de
  transporte de cada mensaje al agente (`a2uiRendererDataModel` en v1.0).
- **`metadata.extensions`** es el único hueco de extensión del sobre; nuestro prototipo no lo usa.

### 2.2 Nodo, binding y acciones

Un componente es `{ id, component, …props }`, con las props **en línea** y los hijos por referencia:

```json
{ "id": "root", "component": "Card", "child": "order-body" }

{ "id": "order-body", "component": "Column", "children": ["order-title", "order-total", "cancel"] }

{ "id": "order-title", "component": "Text", "text": { "@path": "/order/id" }, "variant": "heading" }

{ "id": "order-total", "component": "KeyValue", "rows": [
  { "label": "Total", "value": { "@call": "formatCurrency",
    "args": { "value": { "@path": "/order/total" }, "currency": "EUR" } } }
] }

{ "id": "cancel", "component": "Button", "child": "cancel-label", "variant": "danger",
  "action": { "event": {
    "name": "order.cancel",
    "userMessage": "Cancelar el pedido A-42",
    "context": { "orderId": { "@path": "/order/id" } }
  } } }

{ "id": "cancel-label", "component": "Text", "text": "Cancelar pedido" }
```

Reglas:

- **`id`** es único por superficie y estable entre actualizaciones; es la clave del grafo.
- **`component`** es el nombre del tipo en el catálogo. Un tipo desconocido rechaza la superficie.
- **Hijos:** `child` (uno) o `children` (`ChildList`: array de ids, o plantilla
  `{ "path": "/guests", "componentId": "guestRow" }`). Nunca nodos anidados.
- **`root`** es obligatorio; el renderer dibuja lo alcanzable desde `root`.
- **Binding:** `{ "@path": "/…" }` (JSON Pointer) o `{ "@call": "fn", "args": { … } }`. `args` es un
  **objeto** con nombres, no un array. Dentro de una plantilla, `{ "@path": "name" }` es relativo al
  item y `{ "@call": "@index" }` da el índice.
- **Dos vías:** los inputs declaran `value: { "@path": … }`; el renderer escribe el data model local
  al interactuar y el agente lo recibe con `sendDataModel`.
- **Claves de sobre por componente:** `@catalogId`, `@accessibility` (`label`, `description`,
  `live`, `hidden`), `@metadata.extensions` y `@checks` (`condition` + `message`) en los componentes
  que admiten validación.
- **Acciones:** `action.event` (`name`, `userMessage?`, `context?`) o `action.functionCall`
  (`@call`, `catalogId?`, `args`). El renderer resuelve los bindings antes de enviar.
- **Camino de una acción (extensión de producto, D295).** `action.functionCall` se resuelve en el
  renderer. `action.event` vuelve al host, que resuelve la acción **desde la superficie viva** —no
  desde el payload— y decide: si `name` es el de una tool registrada en la sesión, la ejecuta
  directo con el `context` como entrada, sin modelo y con la aprobación del perfil, y queda como
  tool call en el transcript; si no, abre un turno con el `userMessage` y el `context` resuelto. Un
  componente o una superficie que el host no tiene se rechazan: no se dispara nada que no exista. El
  `context` viaja resuelto por el cliente —son los valores que la persona ve y edita— y el host no
  reescribe sus valores: la aprobación muestra los argumentos con los que la tool se ejecutaría y la
  tool los valida al ejecutar.
- **Nada de HTML, CSS ni scripts.** Solo tipos y props del catálogo.

El mensaje de vuelta, cuando el usuario interactúa, también es el de la especificación:

```json
{
  "version": "1.0",
  "action": {
    "name": "order.cancel",
    "surfaceId": "s-42",
    "sourceComponentId": "cancel",
    "timestamp": "2026-06-08T12:00:00Z",
    "userMessage": "Cancelar el pedido A-42",
    "context": { "orderId": "A-42" }
  }
}
```

### 2.3 Catálogo

El catálogo es un **documento JSON Schema** conforme a
[`catalog_definition.json`](https://a2ui.org/specification/v1_0/catalog_definition.json), no un
descriptor propio. Es dato del producto y vive en `launcher/src/a2ui/`; la composición `web-a2ui` lo
sirve en `GET /a2ui/catalog.json` y el cliente lo descarga una vez.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://rorqual.dev/a2ui/catalogs/kit/v1/catalog.json",
  "protocolVersion": "1.0",
  "catalogId": "rorqual.dev:a2ui-kit@1",
  "title": "Rorqual A2UI Kit",
  "description": "Primitivas del kit gráfico de Rorqual.",
  "instructions": "…reglas de composición y del kit, en Markdown…",
  "components": { "Text": { "…": "…" } },
  "functions": { "formatCurrency": { "…": "…" } },
  "$defs": { "anyComponent": { "…": "…" }, "anyFunction": { "…": "…" } }
}
```

- **Componentes:** cada uno es un JSON Schema con `component: { "const": "Text" }`, props con `$ref`
  a `DynamicString`/`DynamicNumber`/`DynamicBoolean`/`DynamicStringList`, hijos con `$ref` a
  `Child`/`ChildList`, y `allowedParents`/`allowedChildren` cuando aplica. Los validadores usan esos
  `$ref` para comprobar la integridad del grafo: no se declaran ids como `string` suelto.
- **Funciones:** `returnType`, `allowedCallers` (`rendererOnly` por defecto) y
  `requiresUserActivation`; `args` es un esquema de objeto.
- **`instructions`** es el prompt del catálogo (reglas de diseño), no el JSON de una superficie.
- **Versión:** `catalogId` es un string estable; si el cliente no conoce el de la superficie,
  rechaza con `VALIDATION_FAILED`. `protocolVersion: "1.0"`.
- **Límites del prototipo:** 200 nodos por superficie, profundidad 12, 4 superficies vivas, 64 KB de
  mensajes por llamada. Un límite excedido rechaza con motivo.

### 2.4 Canal (transporte nuestro, no protocolo)

`render_ui` es una tool del host, no un mensaje A2UI. Su entrada y su resultado usan el **wrapper
oficial**
[`agent_to_renderer_list_wrapper.json`](https://a2ui.org/specification/v1_0/agent_to_renderer_list_wrapper.json)
(`{ "messages": [ … ] }`), y el resultado viaja como metadato de UI (D257):

```ts
// entrada
{ "messages": [ { "version": "1.0", "createSurface": { … } } ] }

// salida completa → Message.toolResult (no viaja al modelo)
{ "messages": [ … ] }

// proyección al modelo
"superficie s-42 · 7 componentes · catálogo rorqual.dev:a2ui-kit@1"
```

- El host valida cada mensaje contra el catálogo antes de devolver; si falla, devuelve el error
  estándar (código, `path`, mensaje) para que el modelo corrija. Es el loop generar-validar de la
  especificación.
- El cliente reduce los mensajes con un `MessageProcessor` por conversación, como recomienda la
  [guía de integración](https://a2ui.org/guides/client-integration/).
- El cliente engancha en `web/a2ui/app.js`: si la llamada es `render_ui` y su `toolResult` trae
  `messages`, pinta la superficie en lugar del JSON crudo. La trayectoria sigue mostrando los
  mensajes. El cliente del modo `web-basic` no cambia.
- **Dibujar no pide aprobación.** Las acciones pasan por la política cuando resuelven a una tool.

El corte 4 añade el otro extremo. `POST /a2ui/sessions/:id/actions` recibe el mensaje `action` tal
cual (cuerpo acotado a 64 KB), lo valida contra `renderer_to_agent.json` y lo resuelve con
`launcher/src/a2ui/actions.ts`: `dispatchAction` comprueba que la superficie y el componente estén
vivos en el host y que la acción sea la declarada por el componente, y elige camino. El store de
superficies del host se publica como servicio `a2ui` (`A2uiSurfaces.actionOf`) y se reconstruye del
historial al montar la sesión (`replaySurfaces`), así que la resolución no depende de que el proceso
haya dibujado la superficie en esta vida. El camino directo entrega el call a
`RunManager.invokeTool`: apunta `user` + `assistant(toolCalls)` + `tool` en el transcript y ejecuta
con el mismo `tools.execute`, la misma proyección y la misma política que el agente. El cliente
pinta el origen de la acción en la tarjeta de aprobación y registra el turno en la trayectoria.

La implementación del corte 3 vive en `launcher/src/a2ui/`: `tool.ts` registra `render_ui` en un
componente de sesión (store por sesión, límite de cuatro superficies), `prompt.ts` deriva el prompt
del catálogo —instrucciones, componentes, funciones y un ejemplo que la suite valida— y
`composition.ts` envuelve `capabilities` en la composición `a2ui`. El perfil sembrado `a2ui` es el
implícito del modo `web-a2ui`; sin él, el lanzador cae al árbol mínimo y no hay tool. Un lote
inválido viaja como resultado `{ error: { code, path, message } }`, no como excepción: el modelo
corrige. El cliente engancha en `web/a2ui/app.js`, comparte la capa de transporte de `web-basic`
(`/lib/*`) y aplica el lote al mismo store con el que dibuja; al recargar, recorre el historial,
vuelve a aplicar cada `toolResult.messages` y reconstruye la superficie en su bloque. La trayectoria
sigue mostrando los mensajes y la proyección que vio el modelo.

### 2.5 Congelado (producto, no protocolo)

A2UI no tiene «solo lectura» ni «cerrar» una superficie. El congelado es una regla nuestra:

- Al enviar un `action.event` —o una función con efectos—, el cliente captura el **snapshot** y deja
  la superficie inerte. Un turno cancelado no genera snapshot.
- El snapshot es canónico para pintar el congelado; los mensajes quedan como traza. Se guarda como
  campo aditivo del mensaje `user` que abre el turno, sin entrada nueva ni cambio de versión de
  sesión:

```ts
interface Message {
  readonly uiSnapshot?: {
    readonly surfaceId: string
    readonly catalogId: string
    readonly tree: readonly unknown[] // componentes finales
    readonly dataModel: unknown // modelo final (lo mismo que sendDataModel)
    readonly frozenBy: { via: "event" | "functionCall"; name: string; componentId: string }
  }
}
```

- El cliente aplica cada snapshot en orden cronológico sobre la instancia activa de su superficie,
  que queda inerte bajo una capa gris y se contrae automáticamente a una línea dentro de su tarjeta
  `render_ui` (expandible a demanda); el turno que abrió la acción muestra un **recibo compacto**
  colapsable a una línea —acción, mensaje y contexto truncados—, no una segunda copia de la
  superficie (D323). Si en un turno posterior el agente envía `updateComponents` o `updateDataModel`
  sobre ese mismo `surfaceId`, el cliente muestra la versión actualizada y expandida en el turno
  actual (montando una instancia viva nueva si la previa estaba congelada, o reubicando el bloque
  vivo y contrayendo la tarjeta anterior si seguía viva, D322–D323); `deleteSurface` retira una
  superficie viva pero preserva en el DOM los bloques congelados. La referencia `@ui:` está diferida
  en el cliente; `read_ui` sigue en el host para una versión futura.
- **Validación (D296).** El cliente manda el snapshot dentro del mensaje de acción
  (`action.uiSnapshot`), como extensión aditiva del producto. El host lo recompone con
  `surfaceOfSnapshot` y el **mismo validador del store** (`validateComponents` y `validateSurface`):
  componentes, props y acciones declaradas, `@catalogId`, referencias y presupuesto de nodos. Exige
  además que `surfaceId`, `frozenBy.name`, `frozenBy.componentId` y `frozenBy.via` coincidan con la
  acción, y que `dataModel` sea un objeto. El snapshot no pasa de 64 KB y el cuerpo que lo
  transporta —sobre y escapes incluidos— de 96 KB; el arnés repite el tope del snapshot antes de
  abrir el run. Un snapshot inventado, corrupto o desmedido se rechaza con `VALIDATION_FAILED` (con
  `path`) o `payload_too_large`; el turno no se escribe y la trayectoria lo muestra.
- **Persistencia (D296).** El snapshot viaja como campo aditivo del mensaje `user` que abre el
  turno, por los dos caminos del run manager: la tool directa (`invokeTool`) y el turno del agente
  (`start`). No hay entrada nueva ni cambio de versión de sesión: para el modelo el turno sigue
  siendo el texto compuesto, y el snapshot es metadato del cliente. Al recargar, el snapshot se
  aplica a la superficie original —inerte, con la capa gris y el data model de la acción— y el turno
  de la acción queda como recibo.
- **Reenvío `@ui:<surfaceId>` (D296, diferido).** No se expone en esta versión: no hay botón
  «Reenviar» ni chip en el composer. La tool `read_ui` y el snapshot persistido siguen en el host
  para reabrirlo en una versión futura; un id sin snapshot devuelve `INTEGRITY_ERROR`.

### 2.6 Rechazos

Se usa el mensaje `error` de la especificación, con `surfaceId` y `path` (JSON Pointer):

```json
{
  "version": "1.0",
  "error": {
    "code": "VALIDATION_FAILED",
    "surfaceId": "s-42",
    "path": "/components/3/text",
    "message": "El tipo «Boton» no está en el catálogo."
  }
}
```

- Códigos de validación: `VALIDATION_FAILED`, `UNALLOWED_PARENT`, `UNALLOWED_CHILD`; de estado:
  `INTEGRITY_ERROR`; de evaluación: `EXPRESSION_ERROR`. Un mensaje no soportado usa un código
  genérico (`UNSUPPORTED_MESSAGE`).
- El host registra el error en la trayectoria y la superficie no se dibuja parcialmente.
- El host valida como agente y el cliente como renderer: el primero para que el modelo corrija; el
  segundo para no pintar algo que no entiende.

### 2.7 Compatibilidad

El cliente se sirve tal cual, sin bundler ni transpilación. El objetivo es **Project Baseline ·
Widely available**: nada de polyfills ni sintaxis pensada para navegadores viejos.

- Módulos ESM nativos, `const`/`let`, funciones flecha, clases con campos privados, `?.`, `??`,
  `Object.hasOwn`, `Array.prototype.at` y `structuredClone`.
- DOM moderno: `inert` para congelar, `replaceChildren` para reconciliar, `CustomEvent` y
  `EventTarget`; nada de `innerHTML` con datos del modelo.
- Sin `var`, sin IIFE, sin `arguments` y sin callbacks de compatibilidad.
- CSS del kit con `:is()`, `:where()` y `:has()` cuando haga falta; los tokens ya son `:root`.

Un navegador fuera de Baseline no se soporta: el cliente puede no cargar. Es una decisión de
producto, no un fallo.

---

## 3. Conformidad con A2UI v1.0

| Pieza                                                                      | Referencia                                                                                          | Estado                                                                                                          |
| -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Sobre `{ version, <tipo> }`, una clave                                     | `agent_to_renderer.json`                                                                            | Cumple                                                                                                          |
| `createSurface` / `updateComponents` / `updateDataModel` / `deleteSurface` | `agent_to_renderer.json`                                                                            | Cumple                                                                                                          |
| Componente `{ id, component, props }`                                      | `Component` + `ComponentCommon`                                                                     | Cumple                                                                                                          |
| `root` y contenedor `Surface`                                              | `Surface`                                                                                           | Cumple                                                                                                          |
| `child` / `children` (`ChildList` + plantilla)                             | `common_types.json`                                                                                 | Cumple                                                                                                          |
| `@path` (JSON Pointer) y `@call` con `args` objeto                         | `DataBinding` / `FunctionCall`                                                                      | Cumple                                                                                                          |
| Dos vías en `value`                                                        | guía de data binding                                                                                | Cumple                                                                                                          |
| `action.event` / `action.functionCall`                                     | `Action`                                                                                            | Cumple                                                                                                          |
| Mensaje `action` con `sourceComponentId`, `timestamp`, `context`           | `renderer_to_agent.json`                                                                            | Cumple                                                                                                          |
| `error` con `code`, `surfaceId`, `path`, `message`                         | `renderer_to_agent.json`                                                                            | Cumple                                                                                                          |
| Catálogo como documento                                                    | `catalog_definition.json`                                                                           | Cumple                                                                                                          |
| `sendDataModel` → `a2uiRendererDataModel`                                  | `createSurface` + metadata                                                                          | Cumple                                                                                                          |
| `@catalogId`, `@accessibility`, `@metadata`, `@checks`                     | `ComponentCommon`                                                                                   | Cumple                                                                                                          |
| RPC de funciones v1.0                                                      | `callRendererFunction`, `agentFunctionResponse`, `callAgentFunction`, `rendererFunctionResponse`    | **Subconjunto**: no se implementan; se rechazan con `UNSUPPORTED_MESSAGE`                                       |
| Congelado y snapshot                                                       | no existe en la especificación                                                                      | **Extensión de producto**                                                                                       |
| `render_ui` y `toolResult`                                                 | wrapper oficial `agent_to_renderer_list_wrapper.json`; la especificación es agnóstica de transporte | **Binding de transporte**                                                                                       |
| Aprobación de acciones                                                     | no existe en la especificación                                                                      | **Política del producto**                                                                                       |
| `action.event` que resuelve a una tool                                     | no existe en la especificación                                                                      | **Extensión de producto**: el host la resuelve desde la superficie viva y la ejecuta con la política del perfil |
| Mezcla de catálogos por `@catalogId`                                       | opcional en v1.0                                                                                    | **Restricción**: un catálogo por superficie                                                                     |
| Una superficie principal por turno                                         | no existe en la especificación                                                                      | **Límite de producto**                                                                                          |

Lo que era un desvío y ya no lo es: el sobre propio (`type` + campos), el nodo
`{ type, props,
children }` anidado, `args` como array, `action: { kind, name, args }`,
`componentId` en el mensaje de acción, el catálogo como descriptor propio y la ausencia de
`version`/`root`/`@claves`.

---

## 4. Catálogo v1

Trece componentes. Los nombres estándar siguen al catálogo básico; los propios del kit se marcan.

| Tipo        | Base del kit        | Props                                                                                                                       |
| ----------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `Text`      | `p`                 | `text` (req), `variant` (`body`\|`caption`\|`heading`\|`muted`\|`code`), `weight`                                           |
| `Button`    | `.btn`              | `child` (un `Text`, req), `variant` (`default`\|`primary`\|`danger`\|`borderless`), `action` (req), `@checks`               |
| `TextField` | `.field` + `.input` | `label` (req), `value` (req, dos vías), `placeholder`, `variant` (`shortText`\|`longText`\|`number`\|`obscured`), `@checks` |
| `CheckBox`  | `.check-row`        | `label` (req), `value` (req, dos vías), `@checks`                                                                           |
| `Slider`    | `.slider`           | `label`, `min`, `max` (req), `value` (req, dos vías), `steps`, `@checks`                                                    |
| `Select`    | `.select`           | `label`, `options` (`[{label, value}]`, req), `value` (req, dos vías)                                                       |
| `Badge`     | `.badge`            | `text` (req), `tone` (`accent`\|`warning`\|`danger`\|`neutral`)                                                             |
| `List`      | `.list`             | `children` (req), `direction` (`vertical`\|`horizontal`), `align`                                                           |
| `Divider`   | `.divider`          | `axis` (`horizontal`\|`vertical`)                                                                                           |
| `Card`      | `.card`             | `child` (req)                                                                                                               |
| `Row`       | `.row`              | `children` (req), `justify`, `align`                                                                                        |
| `Column`    | flujo del kit       | `children` (req), `justify`, `align`                                                                                        |
| `KeyValue`  | `.kv`               | `rows` (`[{label, value}]`, req)                                                                                            |

`Select`, `Badge` y `KeyValue` son propios del kit; el resto reutiliza nombres y semántica del
catálogo básico. Las recetas (tarjeta de pedido, vuelo, formulario, aprobación) **no son tipos del
catálogo**: son árboles de primitivas que el agente compone.

Funciones (todas del catálogo básico, implementadas en el renderer): `formatString`,
`formatCurrency`, `formatDate`, `formatNumber`, `required`, `email`. Las dos últimas devuelven
`validationResult` y se usan en `@checks`; `formatString` cubre la interpolación `${…}`.

---

## 5. Aceptación del corte 2

**Estado: cumplida (D291).** El renderer y el fixture están implementados; el detalle de cada puerta
y cómo se verificó vive en el log (D291) y en `web/tests/a2ui-renderer.test.ts`.

- Los fixtures validan contra el catálogo compilado y el store real en la suite, no contra copias:
  el catálogo es un documento y un tipo inventado falla. La conformidad contra los cuatro esquemas
  oficiales sigue a la espera de la decisión de §7.4; la suite actual es estructural.
- Una superficie se dibuja inline en el transcript con las clases y tokens del kit, incluido `root`.
- `updateComponents` y `updateDataModel` actualizan sin remontar: la reconciliación es por instancia
  (`id` + `scope` + índice), el foco y el texto en curso se conservan y el cursor mantiene su
  posición. El data model hace upsert y `null` borra.
- Una lista con plantilla (`children: { path, componentId }`) repite el item y resuelve `@index`; el
  fixture de pedido la usa para numerar sus artículos.
- Un tipo fuera de catálogo, un `id` duplicado o un padre no permitido rechazan con el `error`
  estándar y su `path`, sin dibujar nada parcial: la fase de resolución termina antes de tocar el
  DOM.
- Una `action.event` congela: inputs inertes, `userMessage`/`context` resueltos y snapshot en
  memoria. El cliente fija el snapshot en el mensaje del turno.
- El mismo fixture se ve en claro y en oscuro con los cinco temas v2 (`themes.css`, el contrato de
  color que especifica [`kit.md`](kit.md)).
- Sin polyfills ni transpilación: solo APIs y sintaxis de Baseline Widely available.
- `toText(tree)` devuelve una representación legible (respaldo para CLI/TUI y trayectoria).
- Las pruebas de Deno cubren protocolo, binding, árbol, funciones del catálogo, fixture y rechazos.
  La reconciliación, el foco, el congelado y los temas se comprobaron en Chromium headless con CDP
  sobre el cliente servido; el script de esa comprobación es de trabajo y no forma parte de la
  suite.

### 5.1 Aceptación del corte 3

**Estado: cumplida (D293, D294).** El canal y la reconstrucción se probaron contra el cliente
servido, con un stub de Chat Completions que pide `render_ui` y contesta después:

- Una pregunta real del usuario produce un `render_ui` del agente y la superficie se dibuja inline,
  con el tool call cerrado y la proyección del modelo como pie; no se pinta el JSON crudo.
- El `toolResult` completo queda en el mensaje `tool` del `.jsonl`; el modelo solo ve la proyección.
- Al recargar, el cliente reenvía el historial al store, vuelve a aplicar `render_ui` y reconstruye
  la misma superficie una sola vez. La sesión se conserva entre recargas.
- Un lote inválido devuelve `{ error }` con código y `path`; el store es atómico y no deja la
  superficie a medias ni pierde la identidad de las existentes.
- Una acción de la superficie la congela con su snapshot local (data model incluido); enviarla al
  agente con su tool call y su aprobación era el corte 4, cerrado en §5.2.

### 5.2 Aceptación del corte 4

**Estado: cumplida (D295).** La acción se probó contra el host servido, primero por HTTP y después
en Chromium headless por CDP con un stub de Chat Completions:

- Un botón cuyo `action.event.name` es una tool de la sesión (`write_file`) la ejecuta directo: el
  host valida la acción contra su superficie, apunta el turno (`user`, `assistant` con el
  `toolCalls` y `tool`) y pide la aprobación con la política del perfil. Permitirla ejecuta la tool,
  escribe el archivo con el data model vivo y deja el resultado en el transcript y la trayectoria.
- Un botón cuyo nombre no es una tool (`order.cancel`) abre un turno: el agente recibe la acción con
  su `userMessage` y su contexto resuelto, y contesta. No hay tool call ni aprobación.
- Una acción sobre una superficie que el host no tiene se rechaza con `409`; una acción que no es la
  declarada por el componente, con `400`. El payload del cliente no elige la tool.
- El cliente congela la superficie, pinta el bloque de la acción con su snapshot (el data model
  incluye lo que la persona escribió) y muestra el origen en la tarjeta de aprobación. La
  trayectoria registra el envío, el tool call pendiente, el camino (tool directa o turno), la
  decisión y el resultado.
- Al recargar, la superficie se reconstruye viva desde el historial, el turno de la acción se ve
  como el texto compuesto y el par `assistant`/`tool` sobrevive. El congelado reproducible es el
  corte 5; el reenvío queda diferido.

### 5.3 Aceptación del corte 5

**Estado: cumplida (D296).** Se probó contra el host servido en Chromium headless por CDP, con un
stub de Chat Completions que dibuja una ficha, dispara una tool directa y un turno:

- El mensaje `user` del turno de la acción guarda `uiSnapshot` con la superficie, el catálogo, el
  árbol de componentes, el data model —incluida la nota que escribió la persona en la superficie— y
  `frozenBy`; el texto del turno no arrastra el árbol. La persistencia cubre los dos caminos del run
  manager: la CDP comprobó la tool directa (`write_file`) y la suite cubre el turno del agente
  (`RunManager.start`), que era el que perdía el snapshot en la primera versión.
- Tras recargar, el snapshot se aplica a la superficie original: queda inerte bajo la capa gris con
  el data model de la acción. El turno de la acción se pinta como recibo compacto (acción, mensaje y
  contexto) y no duplica la superficie.
- No hay botón «Reenviar» ni chip: la referencia `@ui:` está diferida. La tool `read_ui` sigue en el
  host para una versión futura.
- Cero errores de consola.

### 5.4 Aceptación del shell

**Estado: cumplida (D306).** Se probó contra el host servido en Chromium headless por CDP, en el
caso `web-a2ui` del smoke de arranque, y con la suite pura de la trayectoria:

- La sidebar lista las sesiones agrupadas por workspace, marca la activa y permite crear y
  refrescar; el cromo usa los tokens del kit y clases propias del shell, no el renderer de
  superficies.
- Chat y Trayectoria están montadas a la vez; `aria-selected` y `hidden` alternan la visibilidad sin
  remontar el canvas ni cerrar el stream. La pestaña activa se recuerda por sesión.
- La trayectoria deriva del log y de los eventos vivos: turnos, mensajes, tool calls y resultados,
  uso, rechazos del catálogo, acciones de superficie y aprobaciones pendientes. Tiene filtros,
  follow tail, copia y JSON crudo. La duración de una tool se mide en vivo; no se reconstruye tras
  recargar porque el log no guarda marcas de tiempo.
- El composer mantiene un borrador por sesión (`localStorage`) y lo restaura al cambiar de sesión;
  el smoke lo verifica. La cola del run y el botón de parar están implementados sobre el mismo envío
  —al completarse el run se envía el primero; cancelar o fallar no lo dispara—, pero no tienen una
  prueba de extremo a extremo en el smoke: el stub de arranque no produce un run largo. Adjuntos,
  menciones y comandos quedan fuera.
- Cada llamada de tool es una sola entrada en el chat: la tarjeta se abre con la llamada —nombre,
  resumen de los argumentos y estado `en curso`— y el resultado la rellena en el sitio, sin chips ni
  una segunda tarjeta. El cuerpo plegado muestra la entrada y la salida juntas; cerrada ocupa una
  línea. El estado se recuerda por sesión y `toolCallId` en `localStorage`; `render_ui` no se pliega
  porque su salida es la superficie. El resumen y el formato se prueban en
  `web/tests/calls.test.ts`, y el plegado y la persistencia se comprobaron en Chromium con mensajes
  sintéticos.
- Cambiar de sesión y volver conserva el borrador de cada una; la recarga reconstruye la misma
  sesión y sus superficies, y el smoke no registra excepciones JavaScript.
- La suite pura cubre la derivación: turnos, pareja llamada/resultado, rechazo con código y `path`,
  acción de superficie y filtros (`web/tests/trajectory.test.ts`).

---

## 6. Fuera del prototipo

- RPC de funciones v1.0 (`callRendererFunction`, `agentFunctionResponse`, `callAgentFunction`,
  `rendererFunctionResponse`). Por eso el camino directo del corte 4 es el **nombre de
  `action.event`**, no una función del catálogo que resuelva a una tool.
- Mezcla de catálogos por componente (`@catalogId`).
- Macros y extensiones (`@metadata.extensions`).
- Bindings A2A y MCP; el transporte es SSE + POST.
- `openUrl` y funciones con `requiresUserActivation`.
- Tema en `createSurface`: no existe en v1.0; el estilo es 100 % del renderer y los tokens.
- Reenvío `@ui:` desde el composer (diferido en D296); la tool `read_ui` sigue en el host.
- Adjuntos, menciones `@` y comandos `/` del composer: el host no expone API para ellos.
- Preview y aprobación de recetas en el perfil, y descarte automático de la superficie parcial de un
  turno cancelado.
- Formatos de inferencia alternativos como **A2UI Express** (DSL compilado en el host a mensajes
  v1.0): `render_ui` conserva JSON directo por compatibilidad multi-modelo (D322) y deja Express
  como idea a evaluar en el futuro si pruebas reales muestran fricción por verbosidad.

---

## 7. Preguntas abiertas

1. **Resuelto (D291): por conversación.** El cliente monta un store por conversación, como
   recomienda la guía de integración, y el límite de 4 superficies vivas es del store.
2. **Resuelto (D291): árbol crudo más data model.** `createSnapshot` copia los componentes finales y
   el data model sin resolver los bindings; el snapshot es canónico para pintar y reenviar.
3. **Resuelto (D293): no.** `render_ui` solo la monta la composición `a2ui`, que es la del perfil
   implícito de `web-a2ui`; `serve` y `web-basic` siguen en `capabilities`/`dev` y no la tienen. Sin
   renderer la superficie no tiene destino.
4. **Resuelto (D295): estructural.** Vendorizar los cuatro esquemas oficiales exigiría un validador
   JSON Schema de desarrollo que no cambia lo que el prototipo decide. La suite sigue comprobando
   contra el catálogo compilado y el store real, que es donde un tipo o un mensaje inventado falla.
5. **Resuelto (D295): sí.** El componente `render-ui` reaplica los `toolResult` de `render_ui` del
   historial al montar la sesión (`replaySurfaces`), así que el host no monta un store vacío: un
   `updateComponents` sobre una superficie creada antes de reiniciar el proceso funciona, y la ruta
   de acciones resuelve contra una superficie viva.
6. **Resuelto (D296): puede, pero queda diferido en el cliente.** El reenvío es texto
   (`@ui:<surfaceId>`) más una tool del producto que lee el snapshot persistido, así que no hace
   falta inventar un sobre `user` ni un transporte nuevo. La proyección es textual porque el modelo
   solo necesita lo que la superficie dice y hace; el árbol queda para el cliente, que es quien
   pinta. El botón y el chip no se exponen en esta versión.
7. **Resuelto (D296): sí, con tres presupuestos.** El snapshot se valida con el mismo validador del
   store y se limita a 64 KB; el cuerpo de la acción que lo transporta se limita a 96 KB para el
   sobre y los escapes; y una sesión antigua sin `uiSnapshot` no puede referenciar la superficie (la
   UI está diferida); `read_ui` responde `INTEGRITY_ERROR` si se le pide un id sin snapshot.

---

## 8. Actualización de documentos al aceptar el contrato

Con §2 aceptado, A2UI deja de ser «idea no comprometida» y pasa a **prototipo en curso con contrato
fijado**. Eso no lo mete en el plan del nivel 3: D204, D206 y D220 siguen diciendo que el cliente y
A2UI quedaron fuera de ese plan, y el prototipo es un camino aparte, no una entrega del nivel 3.

**Criterio:** una decisión histórica no se reescribe. Se supera con una decisión nueva en el log y
se deja el puntero donde el texto anterior engañaría. **Estado: aplicado (D288).**

| Documento                                                       | Qué cambia                                                                                                      |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [`README.md`](../../README.md)                                  | «visión (no comprometida)» → «visión y contrato del prototipo»                                                  |
| [`docs/README.md`](../README.md)                                | fila del índice: «Idea no comprometida» → «Prototipo en curso; contrato fijado»                                 |
| [`dev-docs/a2ui/README.md`](README.md)                          | estado y tabla de documentos: el prototipo pasa a segundo documento y a «en curso»                              |
| [`ui-generativa.md`](ui-generativa.md)                          | metadatos `Estado`/`Evidencia`; §11: A2UI sigue fuera del nivel 3, con puntero al prototipo                     |
| [`nivel-3.md`](../nivel-3.md)                                   | **no** se reescriben N3-6 ni el registro de D204/D206/D220; una nota en N3-6 y en el cierre apunta al prototipo |
| [`niveles-plugin-first.md`](../niveles-plugin-first.md)         | §7.3 y la pregunta 6: «no la compromete» → «el prototipo la explora aparte»                                     |
| [`serve-plugin-first.md`](../serve-plugin-first.md)             | «idea distinta y no comprometida» → puntero al prototipo                                                        |
| [`mejoras/modo-tui.md`](../mejoras/modo-tui.md)                 | «visión del modo web; no…» → puntero al prototipo                                                               |
| [`cliente-web-borrador.md`](../archive/cliente-web-borrador.md) | histórico: no se reescribe; su sección de ideas no comprometidas ya apunta a la nota                            |
| [`development-log.md`](../development-log.md)                   | histórico: no se reescribe; se añade la decisión nueva que abre el prototipo                                    |
| Este documento                                                  | `Estado`: de «Propuesta» a «Vigente»                                                                            |
