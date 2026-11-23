# Documentación

Índice de la documentación del repositorio. Cada entrada dice qué documento es y si describe el
estado vigente o conserva historia.

## Documentos vigentes

| Documento                                            | Qué es                                                                                   |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| [`tesis-stroma-rorqual.md`](tesis-stroma-rorqual.md) | Tesis de composición espaciotemporal, modelo del runtime, estado y no objetivos.         |
| [`modelo-extensiones.md`](modelo-extensiones.md)     | Despliegue de extensiones por perfil: artefactos, índice, aprobación, recarga y autoría. |
| [`guia-uso.md`](guia-uso.md)                         | Guía práctica: requisitos, modos de uso, LLM real, HTTP/SSE, CLI y capacidades.          |
| [`guia-node.md`](guia-node.md)                       | Uso sin Deno: composición, ejemplos y tests en Node.                                     |
| [`guia-bun.md`](guia-bun.md)                         | Uso sin Deno: composición, ejemplos y tests en Bun.                                      |
| [`lanzador.md`](lanzador.md)                         | Diseño del lanzador: selección, modos, costuras e invariantes.                           |
| [`plugin-first.md`](plugin-first.md)                 | Directriz plugin-first: qué queda en el núcleo y qué es un plugin en cada capacidad.     |
| [`niveles-plugin-first.md`](niveles-plugin-first.md) | Modelo de los tres niveles: nivel 2 vigente, nivel 3 como dirección no comprometida.     |
| [`confianza.md`](confianza.md)                       | Postura de confianza: qué contiene el harness, qué no, y la receta de contenedor.        |
| [`stroma-portabilidad.md`](stroma-portabilidad.md)   | Análisis de portabilidad entre runtimes: fases, matriz y lo que falta.                   |
| [`distribucion.md`](distribucion.md)                 | Publicación dual JSR + npm: mapa de paquetes, invariantes y procedimiento de release.    |
| [`mejoras-pendientes.md`](mejoras-pendientes.md)     | Backlog de mejoras (M) y deuda (P) derivado de comparar con DSH, pi, OpenCode y Codex.   |
| [`development-log.md`](development-log.md)           | Registro de decisiones (D1–D238): estado por fase, qué se decidió y qué se retiró.       |

## Estudios

Análisis de deuda que **no** son planes: no comprometen decisiones, entregas ni orden.

| Estudio                                              | Qué analiza                                                                                                          |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| [`mejoras/contexto.md`](mejoras/contexto.md)         | Piezas de **P12**: prompt, medición de tokens, compactación, recuperación y memoria.                                 |
| [`mejoras/mcp.md`](mejoras/mcp.md)                   | Piezas de **P15**: transporte, sesión, contenido del servidor, autenticación y observabilidad de MCP.                |
| [`mejoras/contenedores.md`](mejoras/contenedores.md) | **P39**: granularidad, imagen, almacenamiento, kill y encaje de Docker/Podman como sandbox; **fuera** de la Fase 16. |

## Planes

| Documento                                            | Estado                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`nivel-3.md`](nivel-3.md)                           | **Decisiones cerradas; A1, A2 y B (B.1–B.4) hechas: nivel 3 completo:** paso del nivel 2 al nivel 3, las 24 decisiones con su `D` y el plan de trabajo de §7.1 —A2.1–A2.3 y B.1–B.4—. La Etapa C salió del plan (D205). |
| [`modo-serve.md`](modo-serve.md)                     | **Implementado (M18–M20, D179–D182):** `serve` y `web` como composiciones de plugins, `web` operable y superficie por perfil (S3-lite). El roster `plugins.ui` no se compromete (D180).                                 |
| [`modo-acp.md`](modo-acp.md)                         | **Plan (M21), no implementado:** modo `acp` como transporte para editores. Fija el subconjunto de ACP v1, el reparto harness/lanzador, las entregas y un anexo sobre empezar desde el nivel 3.                          |
| [`markdown-cliente-web.md`](markdown-cliente-web.md) | **Implementado (M22, D183):** markdown en los mensajes del cliente web con el `lexer` de marked vendorizado y mapper propio; opciones evaluadas, decisión y entregas M22.1–M22.3 cerradas.                              |
| [`serve-plugin-first.md`](serve-plugin-first.md)     | **Superado** por [`modo-serve.md`](modo-serve.md); se conserva como historia de la discusión.                                                                                                                           |
| [`cliente-web-borrador.md`](cliente-web-borrador.md) | **Superado** por [`modo-serve.md`](modo-serve.md); se conserva como historia de la discusión.                                                                                                                           |
| [`subagentes.md`](subagentes.md)                     | **Implementado (M11.0–M11.6, D193–D200):** subagentes en proceso con autoridad heredada y degradada, resolvedor de composición como seam, entrada `delegating` y fan-out acotado. Responde Q12.                         |
| [`a2ui-ui-generativa.md`](a2ui-ui-generativa.md)     | Idea no comprometida: capa de UI generativa con A2UI.                                                                                                                                                                   |

## Histórico

[`archive/`](archive/) conserva los planes y las revisiones de las fases cerradas, con un banner que
lo declara. Se mantienen como registro de diseño; no describen el estado vigente.

- `fase-5.1` a `fase-6.5`: planes y revisiones de las capacidades interactivas y externas.
- `fase-7-plan` y `fase-7-revision`: la autoextensión de sesión, **retirada por M16.1** (D156).
- `fase-8-plan` a `fase-13-plan`: confianza, contexto, escritura, MCP, lanzador y perfiles.
- `fase-14-plan`: despliegue de extensiones (M16), **cerrada por D173**; M16.5 queda fuera de
  alcance.
- `fase-15-plan`: Skills conforme a Agent Skills (M24), **cerrada por D228–D232**; deja la deuda
  P31–P34.
- `fase-16-plan`: contención de procesos (P9.3), **cerrada por D233–D238**; Linux con `bwrap`
  verificado y macOS en P40. Deja la deuda P35–P40.

## Fuera de `docs/`

- [`../README.md`](../README.md) — presentación del repositorio, comandos y plataformas.
- [`../platforms/README.md`](../platforms/README.md) — contrato de plataforma y cómo añadir un
  runtime.
- [`../examples/README.md`](../examples/README.md) — las cuatro formas de uso y los smokes.
- `../research/` — clones y comparativas de otros harnesses; nunca es código del proyecto.

## Reglas

1. Un documento de producto describe lo que existe **hoy**. Lo planificado va marcado como pendiente
   y con su entrega (`M16.2`, …); lo retirado se menciona solo para explicar por qué no está.
2. El detalle de una fase cerrada no se reescribe: su plan vive en `archive/` y su resultado y sus
   decisiones en [`development-log.md`](development-log.md).
3. Cada decisión nueva entra en el log con su `D` y, si genera trabajo, en el backlog con su `P`.
