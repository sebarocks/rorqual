# A2UI

Composición `web-a2ui`: cliente A2UI en paralelo al modo `web-basic`, con visión de producto,
contrato del prototipo, sistema de diseño y su especificación.

## Documentos

| Documento                              | Qué es                                                                                                                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ui-generativa.md`](ui-generativa.md) | La nota: shell construido, superficies inline, congelado, sistema de diseño, contrato y persistencia. Visión de producto con lo implementado señalado.                                                  |
| [`prototipo.md`](prototipo.md)         | Contrato de datos vigente (D288–D306), conforme a A2UI v1.0: mensajes, catálogo v1, canal, congelado persistido, shell y los cinco cortes, con el estado de cada uno; el reenvío `@ui:` queda diferido. |
| [`kit.md`](kit.md)                     | Especificación del kit: tokens de forma, contrato de temas v2 (dieciocho roles), invariantes de contraste, procedencia y versionado.                                                                    |

El kit es una especificación, no un artefacto de exploración: sus tokens y su contrato de color
viven en la capa compartida `web/ui/lib/` (`tokens.css`, `themes.css`, `themes.js`, `theme.js` y
`kit.css`), mientras que los paneles específicos de Ajustes (`theme-settings.css`,
`theme-settings.js`, `provider-panel.js`) viven en cada cliente (`web/a2ui/lib/` y `web/basic/lib/`,
`D330`); su significado está en [`kit.md`](kit.md). El material de estudio que llevó hasta ellos no
se versiona y no se cita como evidencia.

## Estado

**Prototipo cerrado con contrato fijado (D288–D306).** A2UI sigue fuera del plan del nivel 3
(D204/D206/D220); lo que cambia es que el camino paralelo ya tiene contrato de datos, un prototipo
en cortes, un **shell** y una **composición de primera parte** (`launcher/src/modes/web.ts`) con
cliente propio en `web/a2ui/`. El modo `web-basic` conserva su cliente, su fallback y su tabla de
assets; el módulo compartido de markdown gana la marca `@ui:` de forma aditiva. El contrato vive en
[`prototipo.md`](prototipo.md) y es conforme a A2UI v1.0.

**Corte 2 cerrado (D291, D292).** El cliente ya dibuja superficies reales del fixture con un
renderer vanilla en `web/a2ui/lib/a2ui/renderer.js`: reconciliación por instancia, dos vías del data
model, `@checks`, plantillas con `@index`, congelado con `inert` y rechazo visible con código y
`path`. Las seis funciones del catálogo viven en `functions.js`. Los seis temas v2 viven en la capa
compartida `web/ui/lib/themes.css` (y `themes.js`, versión `2.1.0`), el contrato de color que
especifica [`kit.md`](kit.md); `web-basic` y `web-a2ui` comparten ese contrato y mantienen su propia
pestaña Tema en Ajustes (`D297`, `D318`, `D320`, `D330`).

**Corte 3 cerrado (D293, D294).** El agente ya dibuja superficies reales: la tool `render_ui`
(`launcher/src/a2ui/tool.ts`) valida el lote contra el catálogo con un store por sesión y devuelve
el wrapper completo como `toolResult`, con la proyección al modelo. El prompt del catálogo se deriva
del documento (`prompt.ts`) y la composición `a2ui` envuelve `capabilities` en
`launcher/src/a2ui/composition.ts`; el perfil sembrado `a2ui` es el implícito de `web-a2ui`. El
cliente es una conversación real: crea o reanuda sesión, consume el SSE y, al recargar, reconstruye
las superficies desde los `toolResult.messages` del historial. El kit es el contrato visual de ese
prototipo, no el renderer. El contrato de temas está cerrado en **v2: dieciocho roles por modo**,
con `danger-ink` para el relleno de peligro y el error auditado contra `surface`; los roles, los
invariantes de contraste y la procedencia de cada paleta están en [`kit.md`](kit.md). El laboratorio
de paletas fue material de estudio y no se versiona.

**Corte 4 cerrado (D295).** La acción de una superficie vuelve al host: la ruta
`POST /a2ui/sessions/:id/actions` valida el mensaje `action`, resuelve la superficie y el componente
contra el store del host —reconstruido del historial al montar— y decide. Si el nombre es el de una
tool de la sesión, la ejecuta sin modelo con el mismo ejecutor y la misma política de aprobación que
el agente, y queda como tool call en el transcript (`RunManager.invokeTool`); si no, abre un turno
con el `userMessage` y el `context` resuelto. El cliente congela, pinta el snapshot del turno y
muestra el origen en la tarjeta de aprobación. Los cortes 1–4 quedan cerrados.

**Corte 5 cerrado (D296).** El congelado sobrevive a la recarga. El cliente manda el snapshot dentro
del mensaje de acción (`action.uiSnapshot`); el host lo valida con el mismo
`validateComponents`/`validateSurface` del store —componentes, props y acciones declaradas— y exige
`surfaceId` y `frozenBy` (nombre, componente y vía) coherentes, con 64 KB de snapshot y 96 KB de
cuerpo. Lo guarda como campo aditivo del mensaje `user` que abre el turno, tanto en la tool directa
como en el turno del agente (`RunManager.invokeTool` y `start`), sin entrada nueva ni cambio de
versión de sesión: para el modelo el turno sigue siendo el texto compuesto. Al recargar, el snapshot
se aplica a la superficie original, que queda inerte bajo una capa gris; el turno de la acción se
pinta como un recibo compacto (acción, mensaje y contexto), no como una segunda copia de la
superficie. La referencia `@ui:` del cliente queda **diferida**: no hay botón «Reenviar» ni chip;
`read_ui` sigue en el host para una versión futura. Con eso, los cinco cortes del prototipo quedan
cerrados; el reenvío por composer queda diferido.

**Shell cerrado (D306).** La página de `web/a2ui/` ya es la del producto: sidebar de sesiones
agrupadas por workspace, pestañas Chat y Trayectoria montadas a la vez, canvas persistente y
composer con cola y borrador por sesión. La trayectoria se deriva del log en
`web/a2ui/lib/trajectory.js` —turnos, tool calls, uso, rechazos del catálogo, acciones y
aprobaciones— con filtros, _follow tail_, copia y JSON crudo; la duración de una tool se mide en
vivo y no se reconstruye tras recargar. Adjuntos, menciones `@` y comandos `/` del composer quedan
fuera. La aceptación está en §5.4 de [`prototipo.md`](prototipo.md).

**Alta con modo y sin preguntas (D309, D310).** El shell elige el **modo de ejecución** al crear la
sesión —el servidor ya aceptaba `mode` en el alta; faltaba la UI— y la cabecera muestra el modo
elegido. La composición `a2ui` nace con `approval.auto: true`: el agente no interrumpe el turno con
una tarjeta por llamada, cada autorización queda auditada en el `.jsonl` con `decidedBy: "auto"` y
`extension.install` sigue preguntando. El perfil desactiva el modo con
`capabilities.approval.auto: false`, y `--approve-all` lo enciende en cualquier modo que monte
`approval`. Cambiar el modo durante la conversación queda fuera por ahora: se fija al crear.

**Endurecimiento en JSON directo y re-montaje de congeladas (D322, D323).** `render_ui` conserva
JSON directo como formato de inferencia (A2UI Express queda como idea futura a evaluar) con un
prompt completo derivado de `catalog.json` —los cuatro sobres, `@checks`, `Action`, `KeyValue.rows`,
`Select.options` y ejemplos validados de creación y actualización— y errores de validación
accionables (`protocol.js` y `surface.js`). En el cliente, `web/a2ui/lib/surfaces.js` y
`web/a2ui/lib/calls.js` gestionan el ciclo de vida en vivo y en replay cronológico: todos los
bloques no conversacionales (`render_ui`, tools y recibos de acción) se contraen a una línea con
resumen truncado; la superficie viva o recién actualizada queda expandida en el turno actual
(remontando nueva instancia si la previa se congeló, o reubicando el bloque vivo si seguía abierto),
y toda tarjeta congelada o reemplazada se minimiza automáticamente a una línea.

## Relación

- [`modo-serve.md`](../modo-serve.md) — `serve` y `web-basic` como composiciones de plugins.
- [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) — artefactos, perfil, aprobación y
  recarga: el sustrato de las recetas y su aprobación.
- [`niveles-plugin-first.md`](../niveles-plugin-first.md) — nivel 3 vigente e implementado; nivel 2
  histórico.
- [`dev-docs/README.md`](../README.md) — índice y estado de los documentos de desarrollo.

La relación completa, con la especificación A2UI y las notas vecinas, está en §13 de la nota.
