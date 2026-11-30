# A2UI

Modo web con A2UI: visión de producto, sistema de diseño y kit gráfico.

## Documentos

| Documento                                    | Qué es                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| [`ui-generativa.md`](ui-generativa.md)       | La nota: shell, superficies inline, congelado, sistema de diseño, contrato y persistencia. Idea no comprometida.         |
| [`prototipo.md`](prototipo.md)               | Propuesta de contrato de datos del prototipo: mensajes, catálogo v1, canal, congelado y orden de los cinco cortes.        |

El kit gráfico, el laboratorio de paletas, los cinco temas finales y su contrato son artefactos de
exploración versionados: no forman parte de estos documentos y viven en `research/a2ui/`.

## Estado

**Idea no comprometida.** Sin plan, sin entregas y sin `D`. La nota fija las decisiones de producto y
deja una sola pregunta abierta: el renderer, que se decide en el prototipo (§9 y §8 de la nota). El
kit es el contrato visual de ese prototipo, no el renderer. El contrato de temas está cerrado en
**v2: 18 roles por modo**, con `danger-ink` para el relleno de peligro y el error auditado en
[`research/a2ui/temas/CONTRATO.md`](../../research/a2ui/temas/CONTRATO.md). El laboratorio de paletas
compara referencias y mide su costo; no fija la paleta.

El contrato de datos del prototipo está **propuesto** en [`prototipo.md`](prototipo.md); el estado
«no comprometida» no cambia hasta que se acepte. Al aceptarse, el prototipo pasa a «en curso» y se
actualizan los documentos que enumeran sus §7.

## Relación

- [`modo-serve.md`](../modo-serve.md) — `serve` y `web` como composiciones de plugins.
- [`modelo-extensiones.md`](../modelo-extensiones.md) — artefactos, perfil, aprobación y recarga: el
  sustrato de las recetas y su aprobación.
- [`niveles-plugin-first.md`](../niveles-plugin-first.md) — nivel 3 vigente e implementado; nivel 2 histórico.
- [`docs/README.md`](../README.md) — índice y estado de los documentos.

La relación completa, con la especificación A2UI y las notas vecinas, está en §13 de la nota.
