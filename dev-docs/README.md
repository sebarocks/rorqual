# Documentación de desarrollo

Registro de desarrollo de Rorqual: decisiones, deuda, metodología, diseño e historia. La
documentación de usuario vive en [`../docs/`](../docs/); este registro conserva el detalle operativo
completo y el material provisional que todavía no se ha movido.

## Para agentes

1. Empieza por [`metodologia.md`](metodologia.md) y consulta la deuda abierta en
   [`deuda.md`](deuda.md).
2. `docs/` es de usuario: no escribas allí planes, decisiones, deuda ni historia.
3. [`decisiones.md`](decisiones.md) contiene el texto de todas las decisiones;
   [`deuda.md`](deuda.md) es el registro único de la deuda;
   [`development-log.md`](development-log.md) es el log único y solo las menciona; `archive/` es
   historia.
4. Antes de cerrar: si el cambio toca código o paquetes, `deno task verify` en 0 (los cambios solo
   documentales no requieren `check` ni `verify`, solo revisión de enlaces y claridad); la decisión
   en [`decisiones.md`](decisiones.md), la deuda en [`deuda.md`](deuda.md) y la entrada de trabajo
   en [`development-log.md`](development-log.md).
5. No muevas un documento entre `docs/` y `dev-docs/` sin justificarlo en el cambio.
6. Los cambios de documentación y método no son `D`: se anotan en el documento y en
   [`development-log.md`](development-log.md). El `CHANGELOG` registra solo las versiones
   publicadas, no cambios por commit.

## Proceso

| Documento                                              | Qué es                                                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| [`metodologia-historica.md`](metodologia-historica.md) | Diagnóstico histórico: las seis épocas del método, el ciclo hasta 0.1.0 y la deriva observada.       |
| [`metodologia.md`](metodologia.md)                     | Manual operativo: cambios, decisiones, deuda, compatibilidad, release, métricas y plantillas.        |
| [`decisiones.md`](decisiones.md)                       | Texto completo de todas las decisiones, ordenado por etapa y por D.                                  |
| [`deuda.md`](deuda.md)                                 | Registro único de deuda abierta y cerrada: severidad, dueño, release objetivo y condición de cierre. |
| [`development-log.md`](development-log.md)             | Log único del proyecto: qué se hizo y en qué orden; menciona D, no las escribe ni registra estado.   |
| [`instalacion-limpia.md`](instalacion-limpia.md)       | Probar el artefacto publicado como usuario en Deno, Node y Bun, sin clonar el repositorio.           |
| [`camino-dorado.md`](camino-dorado.md)                 | Protocolo manual de la puerta de D325: recorrido de `web-a2ui` en Deno, Node y Bun y evidencia.      |
| [`ci.md`](ci.md)                                       | Workflows de GitHub Actions, entorno del runner (`ubuntu-latest`) e incidencias registradas.         |
| [`archive/`](archive/)                                 | Historia: tesis, planes, revisiones y backlog archivado. No se actualiza.                            |

## Diseño y contratos

Documentos que fijan cómo funciona el producto y por qué. Algunos son contratos vigentes; otros
conservan el diseño que llevó a ellos.

| Documento                                            | Qué es                                                                                                                  |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [`confianza.md`](confianza.md)                       | Postura de confianza: qué contiene Rorqual y qué no, aprobación y límites del sandbox.                                  |
| [`modelo-extensiones.md`](modelo-extensiones.md)     | Modelo de extensiones por perfil: almacenamiento en home, artefactos, aprobación y recarga.                             |
| [`nivel-3.md`](nivel-3.md)                           | Las 24 decisiones del nivel 3 (D201–D225), su rúbrica `C1`–`C5` y las etapas A1, A2 y B.                                |
| [`niveles-plugin-first.md`](niveles-plugin-first.md) | Modelo de los tres niveles: nivel 3 vigente y nivel 2 histórico.                                                        |
| [`plugin-first.md`](plugin-first.md)                 | Directriz plugin-first: qué queda en el núcleo y qué es un plugin en cada capacidad.                                    |
| [`modo-serve.md`](modo-serve.md)                     | `serve` y `web-basic` como composiciones de plugins (M18–M20).                                                          |
| [`modo-acp.md`](modo-acp.md)                         | Modo `acp` para editores: protocolo, permisos, tools, diffs y `session/load` (M21).                                     |
| [`subagentes.md`](subagentes.md)                     | Subagentes en proceso, autoridad heredada y fan-out acotado (M11).                                                      |
| [`proveedores.md`](proveedores.md)                   | Kernel de proveedores, plugins, catálogo, credenciales y transcript (D265–D287).                                        |
| [`distribucion.md`](distribucion.md)                 | Publicación dual JSR + npm: mapa de paquetes, invariantes y release.                                                    |
| [`web-paquetes.md`](web-paquetes.md)                 | Paquetes web: D317, D318 y D320 (`@rorqual/webui`) implementadas en el repositorio (reemplazan D312).                   |
| [`smoke-tests.md`](smoke-tests.md)                   | Smoke tests opt-in: qué son, catálogo y diferencia con la suite.                                                        |
| [`stroma-portabilidad.md`](stroma-portabilidad.md)   | Análisis de portabilidad entre runtimes: fases, matriz y lo que falta.                                                  |
| [`windows.md`](windows.md)                           | Compatibilidad y funcionamiento en Windows: soporte por versión, sandbox MXC (D321) y exclusión de Windows 10.          |
| [`a2ui/README.md`](a2ui/README.md)                   | Índice y estado consolidado de la composición `web-a2ui` (cortes 1–5, shell y endurecimiento).                          |
| [`a2ui/prototipo.md`](a2ui/prototipo.md)             | Contrato del prototipo A2UI v1.0, catálogo, congelado y los cinco cortes (D288–D306).                                   |
| [`a2ui/ui-generativa.md`](a2ui/ui-generativa.md)     | Visión de la composición `web-a2ui`, su shell y su sistema de diseño.                                                   |
| [`a2ui/kit.md`](a2ui/kit.md)                         | Especificación del kit A2UI: tokens de forma, contrato de temas v2, invariantes de contraste, procedencia y versionado. |

## Notas y propuestas

Documentos de trabajo que **no** son planes ni compromisos: separan un frente, fijan preguntas
abiertas y esperan decisión.

| Documento                                                            | Qué discute                                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`ptc.md`](mejoras/ptc.md)                                           | Modo código/PTC: intérprete, binding de tools, aprobación, auditoría y contención (Q22–Q26).                                                      |
| [`sdk.md`](mejoras/sdk.md)                                           | SDK embebido: `createAgent`, bundle `Platform`, `openapi.json` y publicación (SDK-2, SDK-4, SDK-5, SDK-7 abiertas).                               |
| [`mejoras/contexto.md`](mejoras/contexto.md)                         | Piezas de P12: prompt, tokens, compactación, recuperación y memoria.                                                                              |
| [`mejoras/mcp.md`](mejoras/mcp.md)                                   | Piezas de P15: transporte, sesión, contenido, autenticación y observabilidad de MCP.                                                              |
| [`mejoras/contenedores.md`](mejoras/contenedores.md)                 | P39: granularidad, imagen, almacenamiento, kill y Docker/Podman como sandbox.                                                                     |
| [`mejoras/modo-tui.md`](mejoras/modo-tui.md)                         | Propuesta de modo TUI: entrada cruda, editor, historial, multilínea y renderer.                                                                   |
| [`mejoras/modo-en-caliente.md`](mejoras/modo-en-caliente.md)         | Cambiar modo y aprobación sin cerrar la conversación; registro v8 y lo que falta para portar DSH (V1–V10).                                        |
| [`mejoras/paquetes-extensiones.md`](mejoras/paquetes-extensiones.md) | Paquetes de extensiones (`P19`): varios archivos, dependencias, lockfile, identidad por cierre y debate Opción A vs Opción B (`PK1–PK5`).         |
| [`mejoras/prompt-autoria.md`](mejoras/prompt-autoria.md)             | Qué debe contener el documento que lee el modelo al escribir una extensión y cómo se mide.                                                        |
| [`mejoras/web-como-extensiones.md`](mejoras/web-como-extensiones.md) | Hoja de ruta: web en CLI (`D317`–`D319`), cierres P19 y contrato de runtime (`E1`–`E9`) para próximos `MINOR`.                                    |
| [`mejoras/webui.md`](mejoras/webui.md)                               | `@rorqual/webui` como base general: frontera sin chat, capas ortogonales, subpaths tipados (`D320`, `D330`) y pendientes.                         |
| [`mejoras/perfil-chat.md`](mejoras/perfil-chat.md)                   | Propuesta del perfil `chat`: conversación sin workspace, lectura web acotada y postura sin scratch (CH1–CH5).                                     |
| [`mejoras/eval-agente.md`](mejoras/eval-agente.md)                   | Propuesta de eval general del agente: tareas ocultas, métricas y presupuesto (EA1–EA6).                                                           |
| [`mejoras/api-publica.md`](mejoras/api-publica.md)                   | Propuesta de API pública y contratos del SDK: mapa de superficie, `createAgent`, docs y prueba de exports (API1–API4).                            |
| [`mejoras/workers.md`](mejoras/workers.md)                           | Propuesta de Cloudflare Workers (`P48`, separado de navegador `P64`): despliegue modular con panel/UI y alternativa de Worker por sesión (W1–W6). |
| [`mejoras/traduccion-ingles.md`](mejoras/traduccion-ingles.md)       | Propuesta de traducción al inglés acotada a Niveles 1 y 2: cara pública, CLI, A2UI y clientes web (TR1–TR5).                                      |

## Historia

[`archive/`](archive/) conserva la tesis, los planes y las revisiones de las fases cerradas, y el
backlog archivado, con un banner que lo declara. Se mantiene como registro de diseño; no describe el
estado vigente.

- `fase-5.1` a `fase-6.5`: planes y revisiones de las capacidades interactivas y externas.
- `fase-7-plan` y `fase-7-revision`: la autoextensión de sesión, **retirada por M16.1** (D156).
- `fase-8-plan` a `fase-13-plan`: confianza, contexto, escritura, MCP, lanzador y perfiles.
- `fase-14-plan`: despliegue de extensiones (M16), **cerrada por D173**.
- `fase-15-plan`: Skills conforme a Agent Skills (M24), **cerrada por D228–D232**.
- `fase-16-plan`: contención de procesos (P9.3), **cerrada por D233–D238**.
- `fase-17-plan`: `fs` atómico, observación como plugin y `apply_patch`, **cerrada por D240–D261**.
- [`archive/mejoras-pendientes.md`](archive/mejoras-pendientes.md): backlog M1–M24 y deuda P1–P40,
  **archivado por D239**.
- [`archive/m17b-plan.md`](archive/m17b-plan.md): entrega (b) de M17, **implementada por D263**.
- [`archive/tesis-stroma-rorqual.md`](archive/tesis-stroma-rorqual.md): tesis de composición
  espaciotemporal; **archivada, no se actualiza**.
- [`archive/cliente-web-borrador.md`](archive/cliente-web-borrador.md) y
  [`archive/serve-plugin-first.md`](archive/serve-plugin-first.md): propuestas superadas por
  `modo-serve.md`; se conservan como historia de la discusión.
- [`archive/lanzador.md`](archive/lanzador.md),
  [`archive/markdown-cliente-web.md`](archive/markdown-cliente-web.md),
  [`archive/mcp-por-sesion.md`](archive/mcp-por-sesion.md),
  [`archive/onboarding.md`](archive/onboarding.md) y
  [`archive/proveedor-google-interactions.md`](archive/proveedor-google-interactions.md): diseño de
  entregas implementadas (lanzador, M22, M23, onboarding y Google Interactions), con su banner.
- [`archive/instalacion-global.md`](archive/instalacion-global.md): nota histórica cerrada (`0.1.x`)
  sobre addons globales, superada por `D317`–`D319`.
- [`archive/sandbox-windows-mxc.md`](archive/sandbox-windows-mxc.md): propuesta del backend MXC en
  Windows 11 24H2+, **implementada y cerrada por D321 (P37)**.
- [`archive/red-extensiones.md`](archive/red-extensiones.md): propuesta de red de extensiones
  (allowlist opcional y aprobación por llamada), **implementada** (pendientes en `P35` y `P39`).
- [`archive/plan-extensiones-0.1.0.md`](archive/plan-extensiones-0.1.0.md): plan pequeño de
  despliegue atómico (C1–C5) e informe veraz (A1–A4), **implementado** (deuda residual en `P58` y
  `P60`; `P59` retirada por `D333`).
- [`archive/extensiones-en-escala.md`](archive/extensiones-en-escala.md): estudio de extensiones a
  escala (ejes A–D cerrados por `D332`–`D333` y `plan-extensiones-0.1.0.md`; §6 separado a
  [`mejoras/paquetes-extensiones.md`](mejoras/paquetes-extensiones.md)).
- [`archive/web-search.md`](archive/web-search.md): propuesta de búsqueda web transversal,
  **adoptada e implementada por `D327`–`D329`** (validación en vivo en `P63`; `WS5` diferida).

## Fuera de `dev-docs/`

- [`../docs/README.md`](../docs/README.md) — documentación de usuario.
- [`../README.md`](../README.md) — presentación del repositorio, comandos y plataformas.
- [`../platforms/README.md`](../platforms/README.md) — contrato de plataforma y cómo añadir un
  runtime.
- [`../examples/README.md`](../examples/README.md) — las cuatro formas de uso y los smokes.

## Reglas

1. Un documento de producto describe lo que existe **hoy**. Lo planificado se marca como pendiente;
   lo retirado se menciona solo para explicar por qué no está.
2. El detalle de una fase cerrada no se reescribe: su plan vive en `archive/`, su relato en
   [`development-log.md`](development-log.md) y las decisiones en [`decisiones.md`](decisiones.md).
3. Cada decisión de producto o contrato se escribe en [`decisiones.md`](decisiones.md) con su `D`;
   el log solo la menciona. La deuda `P` se escribe en [`deuda.md`](deuda.md), con severidad, dueño
   y condición de cierre.
4. Un plan implementado se archiva en [`archive/`](archive/) sin reescribirlo.
5. Los recuentos y versiones no se copian en `docs/` ni en las notas: se leen de la salida de las
   tareas y del `CHANGELOG` de cada release.
6. Los cambios de documentación y método no son `D`: se anotan en el documento y en
   [`development-log.md`](development-log.md). El `CHANGELOG` registra solo las versiones
   publicadas, no cambios por commit.
7. `docs/` y `dev-docs/` no se mezclan: un documento de usuario no lleva planes; uno de desarrollo
   no se presenta como guía de uso. Las guías de uso viven solo en `docs/`; `dev-docs/` no las
   duplica.
