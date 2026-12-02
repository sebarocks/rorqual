# Documentación

Índice de la documentación del repositorio. Cada entrada dice qué documento es y si describe el
estado vigente o conserva historia.

## Documentos vigentes

| Documento                                            | Qué es                                                                                                                                                             |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`modelo-extensiones.md`](modelo-extensiones.md)     | Despliegue de extensiones por perfil: artefactos, índice, aprobación, recarga y autoría.                                                                           |
| [`guia-uso.md`](guia-uso.md)                         | Guía práctica: requisitos, modos de uso, LLM real, HTTP/SSE, CLI y capacidades.                                                                                    |
| [`smoke-tests.md`](smoke-tests.md)                   | Smoke tests opt-in: qué son, catálogo y diferencia con la suite de pruebas.                                                                                        |
| [`guia-node.md`](guia-node.md)                       | Uso sin Deno: composición, ejemplos y tests en Node.                                                                                                               |
| [`guia-bun.md`](guia-bun.md)                         | Uso sin Deno: composición, ejemplos y tests en Bun.                                                                                                                |
| [`lanzador.md`](lanzador.md)                         | Diseño del lanzador: selección, modos, costuras e invariantes.                                                                                                     |
| [`plugin-first.md`](plugin-first.md)                 | Directriz plugin-first: qué queda en el núcleo y qué es un plugin en cada capacidad.                                                                               |
| [`niveles-plugin-first.md`](niveles-plugin-first.md) | Modelo de los tres niveles: nivel 3 vigente e implementado, nivel 2 histórico.                                                                                     |
| [`confianza.md`](confianza.md)                       | Postura de confianza: qué contiene el harness, qué no, y la receta de contenedor.                                                                                  |
| [`stroma-portabilidad.md`](stroma-portabilidad.md)   | Análisis de portabilidad entre runtimes: fases, matriz y lo que falta.                                                                                             |
| [`distribucion.md`](distribucion.md)                 | Publicación dual JSR + npm: mapa de paquetes, invariantes y procedimiento de release.                                                                              |
| [`a2ui/prototipo.md`](a2ui/prototipo.md)             | Contrato de datos del prototipo A2UI, conforme a v1.0: mensajes, catálogo v1, congelado persistido, shell y los cinco cortes, cerrados (D288–D306); el reenvío `@ui:` queda diferido. |
| [`development-log.md`](development-log.md)           | Registro de decisiones (D1–D306): estado por fase, qué se decidió y qué se retiró.                                                                                 |

## Notas de diseño

Documentos de trabajo que **no** son planes ni compromisos: separan un frente, fijan las preguntas
abiertas y esperan decisión. No añaden entregas por sí solos.

| Nota                                             | Qué discute                                                                                                                               |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| [`ptc.md`](ptc.md)                               | Modo código/PTC: intérprete, binding de tools, aprobación, auditoría y contención. Cinco preguntas abiertas, Q22–Q26.                     |
| [`sdk.md`](sdk.md)                               | SDK de integración: cliente HTTP+SSE, tipos, fachada y publicación. Se discute junto con P10.6 y [`distribucion.md`](distribucion.md).    |
| [`a2ui/ui-generativa.md`](a2ui/ui-generativa.md) | Composición `web-a2ui`: visión, contrato del prototipo, shell construido y sistema de diseño; en paralelo al modo `web-basic` y fuera del plan del nivel 3. |

El orden de trabajo es **SDK/P10.6 → PTC**. Las notas se discuten en paralelo, pero no comparten
entregas: el SDK es distribución; PTC es una fase grande que se decide después. La propuesta de TUI
([`mejoras/modo-tui.md`](mejoras/modo-tui.md)) y la nota de A2UI
([`a2ui/ui-generativa.md`](a2ui/ui-generativa.md)) son independientes y no entran en ese orden; A2UI
tiene un prototipo con contrato propio ([`a2ui/prototipo.md`](a2ui/prototipo.md)), sus cinco cortes
cerrados y su shell construido (D288–D306), fuera del plan del nivel 3. **M17b** quedó cerrada (D263)
y su plan está archivado ([`archive/m17b-plan.md`](archive/m17b-plan.md)); ya no es un frente abierto.
La propuesta de proveedores tiene decisiones aceptadas (D265–D287) y sus etapas M0a–M4
implementadas; solo queda el paquete nativo de Bedrock (P50), que en v1 entra por gateway. El detalle
vive en [`proveedores.md`](proveedores.md).

## Estudios y propuestas

Análisis de deuda y propuestas que **no** son planes: no comprometen decisiones, entregas ni orden.

| Estudio                                                                | Qué analiza                                                                                                                                                        |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`mejoras/contexto.md`](mejoras/contexto.md)                           | Piezas de **P12**: prompt, medición de tokens, compactación, recuperación y memoria.                                                                               |
| [`mejoras/mcp.md`](mejoras/mcp.md)                                     | Piezas de **P15**: transporte, sesión, contenido del servidor, autenticación y observabilidad de MCP.                                                              |
| [`mejoras/contenedores.md`](mejoras/contenedores.md)                   | **P39**: granularidad, imagen, almacenamiento, kill y encaje de Docker/Podman como sandbox; **fuera** de la Fase 16.                                               |
| [`mejoras/modo-tui.md`](mejoras/modo-tui.md)                           | **Propuesta de modo TUI:** entrada cruda, editor, historial, multilínea y renderer; recoge S3/S4 y T2–T4.                                                          |
| [`mejoras/modo-en-caliente.md`](mejoras/modo-en-caliente.md)           | **Propuesta:** cambiar el modo de ejecución y la aprobación sin cerrar la conversación; registro durable v8, servicio derivado y lo que falta para portar DSH (V1–V10). |
| [`mejoras/extensiones-en-escala.md`](mejoras/extensiones-en-escala.md) | **Estudio:** autoridad declarada, análisis de capacidades, composición entre extensiones y atomicidad del despliegue cuando crecen.                                |
| [`mejoras/prompt-autoria.md`](mejoras/prompt-autoria.md)               | **Propuesta:** qué debe contener el documento que lee el modelo al escribir una extensión, cómo se mantiene verdadero y cómo se mide.                              |
| [`mejoras/red-extensiones.md`](mejoras/red-extensiones.md)             | **Implementado:** la allowlist de `web` pasó a opcional (ausente = todos) y toda petición pide aprobación; incluye la comparación con Codex, DSH, OpenCode y Kilo. |

## Planes

| Documento                                                                | Estado                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`nivel-3.md`](nivel-3.md)                                               | **Implementado y vigente; A1, A2 y B (B.1–B.4) hechas:** paso del nivel 2 al nivel 3, las 24 decisiones con su `D` y el plan de trabajo de §7.1 —A2.1–A2.3 y B.1–B.4—. La Etapa C salió del plan (D205).                                                                                                                                                                                                                                                           |
| [`modo-serve.md`](modo-serve.md)                                         | **Implementado (M18–M20, D179–D182):** `serve` y `web-basic` como composiciones de plugins, `web-basic` operable y superficie por perfil (S3-lite). El roster `plugins.ui` no se compromete (D180).                                                                                                                                                                                                                                                                |
| [`modo-acp.md`](modo-acp.md)                                             | **Implementado (M21.0–M21.6, D184–D192):** modo `acp` como transporte para editores, con permisos, tools, diffs y `session/load`; `available_commands_update` descartado.                                                                                                                                                                                                                                                                                          |
| [`markdown-cliente-web.md`](markdown-cliente-web.md)                     | **Implementado (M22, D183):** markdown en los mensajes del cliente web con el `lexer` de marked vendorizado y mapper propio; opciones evaluadas, decisión y entregas M22.1–M22.3 cerradas.                                                                                                                                                                                                                                                                         |
| [`serve-plugin-first.md`](serve-plugin-first.md)                         | **Superado** por [`modo-serve.md`](modo-serve.md); se conserva como historia de la discusión.                                                                                                                                                                                                                                                                                                                                                                      |
| [`cliente-web-borrador.md`](cliente-web-borrador.md)                     | **Superado** por [`modo-serve.md`](modo-serve.md); se conserva como historia de la discusión.                                                                                                                                                                                                                                                                                                                                                                      |
| [`subagentes.md`](subagentes.md)                                         | **Implementado (M11.0–M11.6, D193–D200):** subagentes en proceso con autoridad heredada y degradada, resolvedor de composición como seam, entrada `delegating` y fan-out acotado. Responde Q12.                                                                                                                                                                                                                                                                    |
| [`mejoras/plan-extensiones-0.1.0.md`](mejoras/plan-extensiones-0.1.0.md) | **Implementado:** C (despliegue atómico) y A-lite (informe veraz y `consumes` como intención). B, D y §6 siguen en estudio.                                                                                                                                                                                                                                                                                                                                        |
| [`proveedores.md`](proveedores.md)                                       | **Decisiones aceptadas (D265–D287, D302); M0a–M4 implementadas:** kernel de proveedores con cuatro paquetes de primera parte (`llm-openai`, `llm-openrouter`, `llm-anthropic`, `llm-google`), catálogo con snapshot pineado, `connect`, diff y fallback a models.dev, credenciales por referencia, sobre de replay, perfil y cabecera con modelo; `LlmRequest.model`, `models` en la raíz, `--dialect` y `--routing`. Bedrock entra por gateway (P50).             |
| [`onboarding.md`](onboarding.md)                                         | **Aprobado e implementado:** configuración de proveedores sin rutas built-in, catálogo solo por `connect`, detección explícita con importación al almacén, ventana de contexto descubierta con relleno desde models.dev, default compartido, modo `config` y onboarding web; `ask`/`repl`/`serve`/`acp` fallan con preflight.                                                                                                                                         |
| [`proveedor-google-interactions.md`](proveedor-google-interactions.md)   | **Aprobado e implementado (cortes 0–3):** Google habla Interactions `v1` en stateless (`store: false`); GenerateContent se retira del código y de la configuración, con un dialecto centinela que falla con mensaje accionable. El smoke real (corte 4) queda pendiente de credencial.                                                                                                                                                                             |

## Histórico

[`archive/`](archive/) conserva la tesis, los planes y las revisiones de las fases cerradas, y el
backlog archivado, con un banner que lo declara. Se mantienen como registro de diseño; no describen
el estado vigente.

- `fase-5.1` a `fase-6.5`: planes y revisiones de las capacidades interactivas y externas.
- `fase-7-plan` y `fase-7-revision`: la autoextensión de sesión, **retirada por M16.1** (D156).
- `fase-8-plan` a `fase-13-plan`: confianza, contexto, escritura, MCP, lanzador y perfiles.
- `fase-14-plan`: despliegue de extensiones (M16), **cerrada por D173**; M16.5 queda fuera de
  alcance.
- `fase-15-plan`: Skills conforme a Agent Skills (M24), **cerrada por D228–D232**; deja la deuda
  P31–P34.
- `fase-16-plan`: contención de procesos (P9.3), **cerrada por D233–D238**; Linux con `bwrap`
  verificado y macOS en P40. Deja la deuda P35–P40.
- `fase-17-plan`: `fs` atómico, observación como plugin y `apply_patch` (P13 + P14), **cerrada por
  D240–D261**; P13 y P14 cerradas y P41 retirada por D259. Deja P42–P48.
- [`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md): el backlog M1–M24 y la deuda
  P1–P40, **archivado por D239**. Se conserva como registro de la comparación y de las fichas; no
  describe el estado vigente ni se actualiza.
- [`archive/m17b-plan.md`](archive/m17b-plan.md): la entrega (b) de M17 —la cola de entrada y los
  comandos `/status` y `/approvals`—, **implementada por D263** y archivada al cerrarse. S3/S4
  siguen en [`mejoras/modo-tui.md`](mejoras/modo-tui.md) como propuesta.
- [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md): la tesis de composición
  espaciotemporal, el modelo del runtime y sus no objetivos, con el estado que los acompañó.
  **Archivada: ya no se actualiza.** El estado vigente está en este índice, en
  [`guia-uso.md`](guia-uso.md) y en [`development-log.md`](development-log.md); las referencias por
  línea dentro de ella son aproximadas.

## Fuera de `docs/`

- [`../README.md`](../README.md) — presentación del repositorio, comandos y plataformas.
- [`../platforms/README.md`](../platforms/README.md) — contrato de plataforma y cómo añadir un
  runtime.
- [`../examples/README.md`](../examples/README.md) — las cuatro formas de uso y los smokes.

## Reglas

1. Un documento de producto describe lo que existe **hoy**. Lo planificado va marcado como pendiente
   y con su entrega (`M16.2`, …); lo retirado se menciona solo para explicar por qué no está.
2. El detalle de una fase cerrada no se reescribe: su plan vive en `archive/` y su resultado y sus
   decisiones en [`development-log.md`](development-log.md). La tesis y el modelo del runtime son
   [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md): documentan el diseño, no el
   estado de hoy.
3. Cada decisión nueva entra en el log con su `D` y, si genera trabajo, en la nota o fase que lo
   abre y en su deuda `P`. El backlog no es un documento vivo: cada frente abierto tiene su nota o
   plan (`ptc.md`, `sdk.md`) y el log es la fuente de verdad de lo decidido. La propuesta de TUI
   vive en [`mejoras/modo-tui.md`](mejoras/modo-tui.md) y no es un frente abierto. Un plan
   implementado se archiva en [`archive/`](archive/) sin reescribirlo.
