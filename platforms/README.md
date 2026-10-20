# Plataformas

Cada runtime tiene su propio paquete, con su propio `deno.json` y su propio `mod.ts`:

| Paquete                  | Runtime | Implementa                                                         |
| ------------------------ | ------- | ------------------------------------------------------------------ |
| `@rorqual/platform-deno` | Deno    | Todo con `Deno.*`                                                  |
| `@rorqual/platform-node` | Node    | Todo con `node:*`                                                  |
| `@rorqual/platform-bun`  | Bun     | `Bun.spawn`/`serve`/`stdin`/`env`; `fs`, sesiones y DNS desde Node |

## La regla

**Las plataformas dependen del harness, nunca al revés.** `@rorqual/harness` y `@stroma/core` no
importan ningún paquete de este directorio: el entrypoint elige la plataforma y le pasa los puertos.

Esa dirección es lo que permite bundlear el harness para un runtime que todavía no tiene plataforma
sin arrastrar `Deno.*`, `node:*` ni `Bun.*`, y es lo que comprueba `deno task check:no-deno`: busca
nombres de host en `stroma/packages/core/src` y `rorqual/src`, y aquí no mira.

## Por qué paquetes y no subpaths

Un subpath (`@rorqual/harness/platform/deno`) obliga a que el paquete del harness **contenga**
código de host: sus dependencias de desarrollo, su `check` y su publicación arrastran los tres
runtimes. Con paquetes, cada uno declara lo suyo y se puede publicar por separado.

## Ejemplos

Cada plataforma trae un ejemplo ejecutable de servidor + sesión + run, con sus comandos en
[`docs/guia-node-bun.md`](../docs/guia-node-bun.md):

| Comando                  | Ejemplo                                            |
| ------------------------ | -------------------------------------------------- |
| `deno task example:deno` | [`deno/examples/serve.ts`](deno/examples/serve.ts) |
| `deno task example:node` | [`node/examples/serve.ts`](node/examples/serve.ts) |
| `deno task example:bun`  | [`bun/examples/serve.ts`](bun/examples/serve.ts)   |

Los tres son casi idénticos a propósito: la diferencia es exactamente lo que cambia de un runtime a
otro.

## Añadir una plataforma

1. Crear `platforms/<runtime>/` con `deno.json` (nombre `@rorqual/platform-<runtime>`) y `mod.ts`.
2. Implementar los puertos que el runtime pueda ofrecer; los que no, no se exportan y la composición
   falla cerrado al no poder pasarlos.
3. Añadir el paquete al `workspace` del `deno.json` raíz y a las tareas `check` y `test:platform:*`.
4. Satisfacer el contrato de conformidad de
   [`rorqual/tests/platform/contract.ts`](../rorqual/tests/platform/contract.ts) en los tres
   runtimes que hoy lo corren. Una plataforma nueva que no lo pase no está terminada.
