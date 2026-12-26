# Plataformas

Cada runtime tiene un paquete de plataforma que implementa los puertos de Rorqual:

| Paquete                  | Runtime | Implementa                                                                       |
| ------------------------ | ------- | -------------------------------------------------------------------------------- |
| `@rorqual/platform-deno` | Deno    | Todo con `Deno.*`, incluido el store de extensiones.                             |
| `@rorqual/platform-node` | Node    | Todo con `node:*`, incluido el store de extensiones.                             |
| `@rorqual/platform-bun`  | Bun     | `Bun.spawn`/`serve`/`stdin`/`env`; `fs`, sesiones, DNS y extensiones desde Node. |

`platform-*` nombra el paquete que implementa los puertos, no un harness para ese runtime. El
harness es el mismo en los tres; lo que cambia es a qué APIs del host se conectan los puertos.

Los arneses pre-compuestos viven en `hosts/`:

| Paquete                     | Runtime | Compone                                                |
| --------------------------- | ------- | ------------------------------------------------------ |
| `@rorqual/harness-deno`     | Deno    | Lanzador, harness, plataforma, sandbox y clientes web. |
| `@rorqual/harness-node`     | Node    | Lanzador, harness, plataforma, sandbox y clientes web. |
| `@rorqual/harness-node/bun` | Bun     | El mismo paquete, con el subpath de Bun.               |

Cada uno expone un `bin.ts` y un registro de modos. El contrato de modos está en
`tools/platform-contract/modes.ts`.

Los clientes web (`@rorqual/web-basic` y `@rorqual/web-a2ui`, sobre `@rorqual/webui`) son paquetes
puros de assets estáticos incluidos directamente por los arneses CLI. `@rorqual/harness` sigue libre
de UI para usos embebidos como librería.

## La regla

**Las plataformas dependen del harness, nunca al revés.** `@rorqual/stroma` y `@rorqual/harness` no
importan ningún paquete de `platforms/`. Eso permite bundlear el harness para un runtime que todavía
no tenga plataforma. `deno task check:no-host` busca nombres de host en los entrypoints y en `src/`
del núcleo y del harness.

## Capacidades

| Capacidad    | Deno | Node | Bun | Puerto                  |
| ------------ | ---- | ---- | --- | ----------------------- |
| `fs`         | sí   | sí   | sí  | `LocalFileSystemPort`   |
| `sessions`   | sí   | sí   | sí  | `SessionFileSystem`     |
| `shell`      | sí   | sí   | sí  | `CommandRunner`         |
| `http`       | sí   | sí   | sí  | `ServeFn`               |
| `extensions` | sí   | sí   | sí  | `ExtensionStoreFactory` |
| `mcp`        | sí   | sí   | sí  | `McpStdioPort`          |
| `sandbox`    | no   | no   | no  | —                       |

Cada plataforma declara sus capacidades en `src/capabilities.ts` y el contrato comprueba que
coinciden con los puertos que entrega. Una capacidad nueva entra por puerto y contrato. Si un
runtime no puede, la declara no disponible y la composición falla cerrada.

`sandbox` no es un puerto de plataforma: el backend lo aporta `@rorqual/sandbox` y el host lo pasa
al lanzador. En Linux, `workspace-write` usa `bwrap`; en Windows 11 24H2+ usa Microsoft MXC. En
macOS, Windows 10 y Windows 11 anteriores a 24H2 los modos que prometen contención fallan cerrados.

## Workers y navegador

El núcleo corre en Cloudflare Workers y en navegador, pero son dos targets separados y ninguno tiene
todavía paquete de plataforma:

- **Cloudflare Workers:** necesita un `FsBackend` (por ejemplo R2) que todavía no existe; MCP
  funciona solo por HTTP y `shell` no está disponible porque no hay procesos.
- **Navegador:** necesita un `FsBackend` sobre almacenamiento de navegador (OPFS/IndexedDB) y
  transporte compatible; tampoco tiene procesos para `shell`.

«Todos los runtimes» significa que el núcleo no elige por ti y que cada host declara qué puede
ofrecer. Un runtime sin procesos no ofrece `run_command`; eso es una capacidad no disponible, no un
fallo de portabilidad.

El detalle del contrato está en [`../platforms/README.md`](../platforms/README.md). Las guías de
Node y Bun están en [`uso-node.md`](uso-node.md) y [`uso-bun.md`](uso-bun.md).
