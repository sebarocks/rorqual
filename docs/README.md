# Documentación de Rorqual

Guías de uso de Rorqual. Son breves y se amplían después de 0.1.0. El registro de desarrollo, las
decisiones y el método están en [`../dev-docs/`](../dev-docs/README.md).

## Guías

| Guía                          | Contenido                                                              |
| ----------------------------- | ---------------------------------------------------------------------- |
| [Uso](uso.md)                 | Modos, cliente web, home, perfiles y sesiones.                         |
| [Uso en Deno](uso-deno.md)    | Instalación global, permisos, modos web y desinstalación en Deno.      |
| [Uso en Node](uso-node.md)    | Instalación global con npm, modos web y desinstalación en Node.        |
| [Uso en Bun](uso-bun.md)      | Instalación global con Bun, `rorqual-bun`, modos web y desinstalación. |
| [Proveedores](proveedores.md) | Rutas, credenciales, catálogo y variables de entorno.                  |
| [Capacidades](capacidades.md) | Tools, skills, MCP, subagentes, extensiones, aprobación y contención.  |
| [Plataformas](plataformas.md) | Deno, Node, Bun y el contrato de puertos.                              |
| [Versiones](versiones.md)     | Compatibilidad y migración entre versiones.                            |

## Referencia

El detalle operativo completo está en [`../dev-docs/guia-uso.md`](../dev-docs/guia-uso.md). Los
documentos de diseño que describen las superficies y los contratos viven en
[`../dev-docs/`](../dev-docs/README.md):

- [`../dev-docs/modo-serve.md`](../dev-docs/modo-serve.md): `serve` y `web-basic`.
- [`../dev-docs/modo-acp.md`](../dev-docs/modo-acp.md): `acp`.
- [`../dev-docs/confianza.md`](../dev-docs/confianza.md): postura de confianza.
- [`../dev-docs/modelo-extensiones.md`](../dev-docs/modelo-extensiones.md): extensiones.
- [`../platforms/README.md`](../platforms/README.md): contrato de plataforma.
