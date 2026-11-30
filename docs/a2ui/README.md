# A2UI

Composición `web-a2ui`: cliente A2UI en paralelo al modo `web-basic`, con visión de producto,
contrato del prototipo, sistema de diseño y kit gráfico.

## Documentos

| Documento                                    | Qué es                                                                                                                   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| [`ui-generativa.md`](ui-generativa.md)       | La nota: shell, superficies inline, congelado, sistema de diseño, contrato y persistencia. Visión de producto.           |
| [`prototipo.md`](prototipo.md)         | Contrato de datos vigente (D288–D292), conforme a A2UI v1.0: mensajes, catálogo v1, canal, congelado y los cinco cortes, con el estado de cada uno. |

El kit gráfico, el laboratorio de paletas, los cinco temas finales y su contrato son artefactos de
exploración versionados: no forman parte de estos documentos y viven en `research/a2ui/`.

## Estado

**Prototipo en curso con contrato fijado (D288–D295).** A2UI sigue fuera del plan del nivel 3
(D204/D206/D220); lo que cambia es que el camino paralelo ya tiene contrato de datos, un prototipo
en cortes y una **composición de primera parte** (`launcher/src/modes/web-a2ui.ts`) con cliente
propio en `web/a2ui/`. El modo `web-basic` no se toca. El contrato vive en
[`prototipo.md`](prototipo.md) y es conforme a A2UI v1.0.

**Corte 2 cerrado (D291, D292).** El cliente ya dibuja superficies reales del fixture con un renderer
vanilla en `web/a2ui/lib/a2ui/renderer.js`: reconciliación por instancia, dos vías del data model,
`@checks`, plantillas con `@index`, congelado con `inert` y rechazo visible con código y `path`. Las
seis funciones del catálogo viven en `functions.js`. Los cinco temas v2 se sirven desde
`web/a2ui/themes.css`, copia del contrato generado en `research/a2ui/temas/` que vigila
`deno task check:themes`.

**Corte 3 cerrado (D293, D294).** El agente ya dibuja superficies reales: la tool `render_ui`
(`launcher/src/a2ui/tool.ts`) valida el lote contra el catálogo con un store por sesión y devuelve el
wrapper completo como `toolResult`, con la proyección al modelo. El prompt del catálogo se deriva del
documento (`prompt.ts`) y la composición `a2ui` envuelve `capabilities` en
`launcher/src/a2ui/composition.ts`; el perfil sembrado `a2ui` es el implícito de `web-a2ui`. El
cliente es una conversación real: crea o reanuda sesión, consume el SSE y, al recargar, reconstruye
las superficies desde los `toolResult.messages` del historial. El kit es el contrato visual de ese
prototipo, no el renderer. El contrato de temas está cerrado en
**v2: 18 roles por modo**, con `danger-ink` para el relleno de peligro y el error auditado en
[`research/a2ui/temas/CONTRATO.md`](../../research/a2ui/temas/CONTRATO.md). El laboratorio de
paletas compara referencias y mide su costo; no fija la paleta.

**Corte 4 cerrado (D295).** La acción de una superficie vuelve al host: `POST
/a2ui/sessions/:id/actions` valida el mensaje `action`, resuelve la superficie y el componente contra
el store del host —reconstruido del historial al montar— y decide. Si el nombre es el de una tool de
la sesión, la ejecuta sin modelo con el mismo ejecutor y la misma política de aprobación que el
agente, y queda como tool call en el transcript (`RunManager.invokeTool`); si no, abre un turno con
el `userMessage` y el `context` resuelto. El cliente congela, pinta el snapshot del turno y muestra
el origen en la tarjeta de aprobación. El congelado reproducible tras recarga y el reenvío `@ui:` son
el corte 5.

## Relación

- [`modo-serve.md`](../modo-serve.md) — `serve` y `web-basic` como composiciones de plugins.
- [`modelo-extensiones.md`](../modelo-extensiones.md) — artefactos, perfil, aprobación y recarga: el
  sustrato de las recetas y su aprobación.
- [`niveles-plugin-first.md`](../niveles-plugin-first.md) — nivel 3 vigente e implementado; nivel 2
  histórico.
- [`docs/README.md`](../README.md) — índice y estado de los documentos.

La relación completa, con la especificación A2UI y las notas vecinas, está en §13 de la nota.
