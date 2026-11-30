# Prototipo A2UI — contrato y orden

## Metadatos

| Campo     | Valor                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| Estado    | **Propuesta de prototipo.** No es una fase ni un compromiso; fija el contrato de datos antes de escribir código. Al aceptarse, pasa a vigente y se actualizan los documentos de §7. |
| Ámbito    | Renderer vanilla en el cliente web, catálogo de producto y el canal por el que una superficie llega y se congela.  |
| No toca   | Stroma, el núcleo, el perfil y el transporte. A2UI es una capacidad de la composición `web`, no del arnés.         |
| Evidencia | Nota [`ui-generativa.md`](ui-generativa.md), kit y contrato de temas v2, y el campo aditivo `toolResult` (D257).   |

---

## 1. Orden

Cinco cortes. Cada uno deja algo verificable y no depende del siguiente.

| # | Entrega | Puerta de aceptación |
| - | --- | --- |
| 1 | Contrato (este documento) y catálogo v1 | Revisión: sobres, canal, catálogo y límites |
| 2 | Núcleo puro + renderer vanilla con fixture | Superficie inline con el kit; actualiza sin remontar; congela; rechaza |
| 3 | `render_ui`, ruta del catálogo y SSE | Una superficie real desde el agente; sobrevive a la recarga |
| 4 | Acción → tool call con aprobación | El botón ejecuta la tool con la política del perfil y queda en la trayectoria |
| 5 | Snapshot congelado y reenvío `@ui:` | Congelado reproducible tras recarga y reenviable por el composer |

El corte 1 no produce código: es la revisión que evita rehacer los otros cuatro.

---

## 2. Contrato de datos

### 2.1 Mensajes

El sobre es nuestro; la semántica sigue A2UI v1.0. Del agente al renderer:

```json
{ "type": "createSurface", "surfaceId": "ui-42", "catalogId": "rorqual/a2ui@1",
  "components": [ /* nodos */ ], "dataModel": { "order": { "id": "A-42", "total": 680 } } }

{ "type": "updateComponents", "surfaceId": "ui-42", "components": [ /* nodos por id */ ] }

{ "type": "updateDataModel", "surfaceId": "ui-42", "path": "/order/status", "value": "cancelled" }

{ "type": "deleteSurface", "surfaceId": "ui-42" }
```

Del renderer al host, cuando el usuario interactúa:

```json
{ "type": "action", "surfaceId": "ui-42", "componentId": "cancel",
  "action": { "kind": "event", "name": "order.cancel", "args": { "orderId": "A-42" } },
  "dataModel": { /* el modelo de la superficie al interactuar */ } }
```

`action.kind` es `event` (abre turno y congela) o `functionCall` (resuelve a una función del
catálogo; si produce efectos, también congela). El renderer no ejecuta tools: entrega la intención.

El mensaje que abre el turno es un mensaje `user` normal con un campo aditivo `uiSnapshot` (§2.5).

### 2.2 Nodo y binding

```json
{ "id": "order-card", "type": "card",
  "props": { "title": { "@path": "/order/id" } },
  "children": [
    { "id": "total", "type": "kv", "props": { "rows": [
      { "label": "Total", "value": { "@call": "format.currency", "args": [{ "@path": "/order/total" }, "EUR"] } }
    ] } },
    { "id": "cancel", "type": "button", "props": {
      "label": "Cancelar pedido", "variant": "danger",
      "action": { "kind": "event", "name": "order.cancel", "args": { "orderId": { "@path": "/order/id" } } }
    } }
  ] }
```

Reglas:

- **`id`** es único por superficie y estable entre actualizaciones: es la clave de reconciliación.
- **`type`** tiene que estar en el catálogo. Un tipo desconocido rechaza la superficie entera; no se
  dibuja a medias.
- **Binding:** un string es texto literal; `{ "@path": "..." }` resuelve contra el data model;
  `{ "@call": "fn", "args": [...] }` llama a una función del catálogo. Nada de expresiones ni de
  código: el evaluador es cerrado.
- **`children`** es la composición; el catálogo declara qué tipos admite cada padre.
- **`action`** solo en primitivas interactivas y solo si el catálogo lo permite.

### 2.3 Catálogo

El catálogo es **dato del producto**, no del cliente ni del núcleo: vive en
`launcher/src/a2ui/catalog.ts` y lo consume la composición `web`.

```ts
interface A2uiCatalog {
  readonly id: "rorqual/a2ui@1"
  readonly version: 1
  readonly components: Record<string, A2uiComponentSpec>
  readonly functions: Record<string, A2uiFunctionSpec>
}
```

- **Una sola fuente.** El modo `web` monta un componente de launcher que registra el catálogo y lo
  sirve en `GET /a2ui/catalog.json` (mismo origen, cookie, admisión normal). El cliente lo descarga
  una vez y lo cachea; el cliente no lleva copia propia.
- **Versión.** `catalogId` viaja en `createSurface`; si el cliente no conoce esa versión, rechaza y
  lo muestra. Cambiar un tipo o un prop sube el `id`.
- **Prompt.** El texto que se manda al modelo se deriva del mismo catálogo (nunca el JSON de una
  superficie). Es la pieza de §5 de la nota; en el prototipo puede ser una descripción compacta en
  la propia tool.
- **Límites del renderer:** 200 nodos por superficie, profundidad 12, 4 superficies vivas y 64 KB de
  mensajes por llamada. Un límite excedido rechaza con motivo, no degrada.

### 2.4 Canal

Una superficie no es una entrada nueva del log: viaja en el **resultado de la tool**, con el
precedente de D257.

```ts
// definición de render_ui
modelResult(result) {
  const { surfaceId, components } = result.a2ui
  return `superficie ${surfaceId} · ${count(components)} componentes · catálogo ${catalogId}`
}
```

- El modelo ve una línea compacta; no paga el JSON de la superficie en el turno siguiente.
- El resultado completo queda en `Message.toolResult` (aditivo, sin cambiar la versión del `.jsonl`),
  y por eso el cliente lo recibe en `run.message` y el replay lo reconstruye sin tocar el store.
- El cliente engancha en `app.js`: si `toolResult.a2ui` existe, el bloque pinta la superficie en
  lugar del JSON crudo. La pestaña de trayectoria sigue mostrando los mensajes crudos.
- **Dibujar no pide aprobación.** La tool solo valida y devuelve; las acciones de la superficie
  pasan por la política cuando resuelven a una tool (§2.6).

### 2.5 Congelado

El snapshot es canónico para pintar y para reenviar; los mensajes quedan como traza.

```ts
interface Message {
  /** … */
  readonly uiSnapshot?: {
    readonly surfaceId: string
    readonly catalogId: string
    readonly tree: readonly A2uiNode[]      // árbol final, sin bindings
    readonly dataModel: unknown             // modelo final
    readonly frozenBy: { kind: "event" | "functionCall"; name: string; componentId: string }
  }
}
```

- Vive en el mensaje `user` que abrió el turno, como `toolResult` vive en el `tool`: aditivo, sin
  entrada nueva y sin subir la versión de sesión.
- El cliente lo indexa por `surfaceId`; al pintar el bloque de la superficie busca el último
  snapshot y lo dibuja congelado. La posición del bloque no se mueve al historial del usuario.
- Un turno cancelado descarta la superficie parcial y no genera snapshot.
- El reenvío `@ui:<surfaceId>` lo resuelve el host leyendo el snapshot de la sesión.

### 2.6 Rechazos

Todo rechazo es visible, nunca un no-op:

- componente o función fuera de catálogo, padre no permitido, ciclo, `id` duplicado, límite excedido,
  catálogo desconocido;
- se muestran en la tarjeta de la tool y en la trayectoria con el motivo;
- la superficie no se dibuja parcialmente.

---

## 3. Catálogo v1

Doce primitivas del kit y tres funciones puras.

| Tipo | Base del kit | Props |
| --- | --- | --- |
| `text` | `p` con variante | `text`, `variant` (`body`\|`heading`\|`muted`\|`code`) |
| `button` | `.btn` | `label`, `variant` (`primary`\|`secondary`\|`ghost`\|`danger`), `size` (`md`\|`sm`), `action` |
| `textField` | `.field` + `.input` | `label`, `value`, `placeholder`, `hint`, `error`, `bind` |
| `checkBox` | `.check-row` | `label`, `checked`, `bind` |
| `slider` | `.slider` | `label`, `min`, `max`, `value`, `hint`, `bind` |
| `select` | `.select` | `label`, `options[]`, `value`, `hint`, `bind` |
| `badge` | `.badge` | `text`, `tone` (`accent`\|`warning`\|`danger`\|`neutral`) |
| `list` | `.list` | `items[]` de `{ label, value }` |
| `divider` | `.divider` | — |
| `card` | `.card` | `title`, `subtitle`, `children` |
| `row` | `.row` | `children`, `align` (`start`\|`between`) |
| `kv` | `.kv` | `rows[]` de `{ label, value }` |

Funciones: `format.currency`, `format.date` y `format.number`. Son puras y sin efectos; una función
con efectos se declara con `requiresUserActivation` y no entra en v1.

Las recetas (tarjeta de pedido, vuelo, formulario, aprobación) **no son tipos del catálogo**: son
árboles de primitivas que el agente compone. Así sigue valiendo «componente = dato».

---

## 4. Aceptación del corte 2

- Una superficie de fixture se dibuja inline en el transcript con las clases y tokens del kit.
- `updateComponents` y `updateDataModel` actualizan sin remontar: el foco y el texto en curso se
  conservan.
- Un tipo fuera de catálogo rechaza con motivo visible y no dibuja nada parcial.
- Una `action.event` congela: inputs inertes, snapshot en memoria y lo enviado visible.
- El mismo fixture se ve en claro, en oscuro y con los cinco temas.
- `toText(tree)` devuelve una representación legible (respaldo para CLI/TUI y para la trayectoria).
- Pruebas en Deno para protocolo, binding, árbol y congelado; comprobación visual del fixture.

---

## 5. Fuera del prototipo

- Escribir recetas como artefactos del perfil con aprobación (el loop de autoría de §1 de la nota).
- El renderer en CLI o TUI.
- Adjuntos y composer como superficie.
- `callRendererFunction` / `rendererFunctionResponse` (v1.0): el prototipo no las necesita.
- Persistir el catálogo en el perfil: primero es de la composición `web`.

---

## 6. Preguntas abiertas

1. ¿El límite de 4 superficies vivas es por sesión o por turno? Se decide al implementar el store de
   superficies del cliente.
2. ¿El snapshot guarda el árbol con bindings resueltos o el árbol crudo más el data model? La
   propuesta es crudo + data model, que es más chico y permite auditar el binding.
3. ¿La tool `render_ui` se expone también en `serve` (sin cliente)? La propuesta es no: sin renderer,
   la superficie no tiene destino.

---

## 7. Actualización de documentos al cerrar el contrato

Al aceptarse §2, A2UI deja de ser «idea no comprometida» y pasa a **prototipo en curso con contrato
fijado**. Eso no lo mete en el plan del nivel 3: D204, D206 y D220 siguen diciendo que el cliente y
A2UI quedaron fuera de ese plan, y el prototipo es un camino aparte, no una entrega del nivel 3.

**Criterio:** una decisión histórica no se reescribe. Se supera con una decisión nueva en el log y se
deja el puntero donde el texto anterior engañaría.

| Documento | Qué cambia |
| --- | --- |
| [`README.md`](../../README.md) | «visión (no comprometida)» → «visión y contrato del prototipo» |
| [`docs/README.md`](../README.md) | fila del índice: «Idea no comprometida» → «Prototipo en curso; contrato fijado» |
| [`docs/a2ui/README.md`](README.md) | estado y tabla de documentos: el prototipo pasa a segundo documento y a «en curso» |
| [`ui-generativa.md`](ui-generativa.md) | metadatos `Estado`/`Evidencia`; §11: A2UI sigue fuera del nivel 3, con puntero al prototipo |
| [`nivel-3.md`](../nivel-3.md) | **no** se reescriben N3-6 ni el registro de D204/D206/D220; una nota en N3-6 y en el cierre apunta al prototipo |
| [`niveles-plugin-first.md`](../niveles-plugin-first.md) | §7.3 y la pregunta 6: «no la compromete» → «el prototipo la explora aparte» |
| [`serve-plugin-first.md`](../serve-plugin-first.md) | «idea distinta y no comprometida» → puntero al prototipo |
| [`mejoras/modo-tui.md`](../mejoras/modo-tui.md) | «visión del modo web; no…» → puntero al prototipo |
| [`cliente-web-borrador.md`](../cliente-web-borrador.md) | histórico: no se reescribe; el puntero de §8 ya apunta a la nota |
| [`development-log.md`](../development-log.md) | histórico: no se reescribe; se añade la decisión nueva que abre el prototipo |
| Este documento | `Estado`: de «Propuesta» a «Vigente» |

