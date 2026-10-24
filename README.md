# Rorqual

Stroma es un runtime de composición espaciotemporal **agnóstico de host**. Rorqual es un harness de
agentes construido encima. El desarrollo y la suite se hacen en Deno, pero el núcleo no depende de
Deno: cada runtime implementa sus puertos en un paquete de plataforma.

> **Estado.** Portabilidad fases 0–3 y Fase 7 (autoextensión) implementadas: Deno, Node y Bun
> comparten el contrato de plataforma, y Deno y Node ejecutan además la suite completa del harness.
> El núcleo de Stroma y el harness de Rorqual no nombran ningún host (`deno task check:no-host`). La
> brecha principal que queda es implementar la distribución npm (**P10.6**), ya decidida como
> publicación dual JSR + npm en [`docs/distribucion.md`](docs/distribucion.md).

## Qué hay aquí

| Ruta                   | Qué es                                                                                                |
| ---------------------- | ----------------------------------------------------------------------------------------------------- |
| `stroma/packages/core` | Runtime de composición: Context, fibers, efectos revertibles, coeffectos y loader.                    |
| `rorqual/`             | Harness de agentes: LLM, tools, sesiones, `fs`, `web`, `shell`, approval, extensiones, HTTP/SSE, CLI. |
| `platforms/`           | Un paquete por runtime: `@rorqual/platform-deno`, `-node` y `-bun`.                                   |
| `web/`                 | Cliente web estático, sin build.                                                                      |
| `examples/`            | Ejemplos host-free y smokes de las capacidades contra sistemas reales.                                |
| `tools/`               | Runners de test, contrato de conformidad y shims de desarrollo.                                       |
| `docs/`                | Guías de uso, portabilidad y registro de desarrollo.                                                  |

La regla de dirección: **las plataformas dependen del harness, nunca al revés.** `@stroma/core` y
`@rorqual/harness` no importan ningún paquete de `platforms/`, así que se pueden bundlear para un
runtime que todavía no tenga plataforma.

## Requisitos

| Runtime | Versión | Para qué                                     |
| ------- | ------- | -------------------------------------------- |
| Deno    | 2.9+    | Desarrollo, suite del harness y tareas.      |
| Node    | 24.15+  | Plataforma Node y suite del harness en Node. |
| Bun     | 1.4.3+  | Plataforma Bun y su contrato de conformidad. |

Node y Bun son opcionales para trabajar en el núcleo. No hay dependencias externas de runtime: el
núcleo y el harness solo usan estándares ECMAScript/Web. Los tests usan `@std/assert` (JSR).

**Node 24 y 26.** La suite completa corre en ambos sin `--experimental-transform-types`: el núcleo y
los tests usan sintaxis erasable (`FiberState` es un objeto constante, no un `enum`). Node 24 LTS es
la referencia; Node 26.12 también está verificado.

## Verificación rápida

Desde la raíz del repo:

```bash
deno task test                    # 429 tests (~3 s)
deno run examples/hello.ts        # Stroma puro, sin host ni red
deno run examples/agent.ts        # agent loop con LLM simulado
deno run --allow-read=. examples/loader.ts   # loader declarativo
deno task smoke:extension         # autoextensión de extremo a extremo
deno task verify                  # type-check + hosts + cinco suites
```

`deno task verify` ejecuta la matriz completa: 429 tests en Deno, 429 en Node y el contrato de
plataforma en Deno (18), Node (19) y Bun (18). La suite completa bajo Bun sigue pendiente por
`@std/assert`; su contrato sí corre con `bun:test`.

## Uso

Stroma se compone con `Context.create()`. Un provider publica una key y un consumidor se activa
cuando está disponible; retirar el provider descarga al consumidor.

```ts
import { Context } from "@stroma/core"

interface Clock {
  now(): number
}

declare module "@stroma/core" {
  interface Services {
    clock: Clock
  }
}

const ctx = Context.create()

const clock = ctx.use({
  inject: [],
  provide: ["clock"],
  apply: async function* (c) {
    yield c.provide("clock", { now: () => Date.now() })
  },
})
await clock.await()

const greeter = ctx.use({
  inject: ["clock"],
  provide: [],
  apply: async function* (c) {
    console.log(`activo a las ${c.clock.now()}`)
    yield () => console.log("desactivado")
  },
})
await greeter.await()
```

Rorqual añade el harness. La composición elige la plataforma de forma explícita y le pasa los
puertos; no hay detección por globals:

```ts
import { httpComponent, sessionStoreComponent } from "@rorqual/harness"
import { denoServe, denoSessionFileSystem } from "@rorqual/platform-deno"

// `authToken`: credencial Bearer que aporta el entrypoint; no vive en el harness.
await ctx.use(sessionStoreComponent({
  directory: ".rorqual/sessions",
  fileSystem: denoSessionFileSystem,
})).await()
await ctx.use(httpComponent({ serve: denoServe, authToken })).await()
```

La **autoextensión** se monta por sesión con `extensionHostComponent({ store })`, las tools
`create_component`/`remove_component`/`list_components` y `approvalComponent`; el store lo aporta la
plataforma (`denoExtensionStore`, `nodeExtensionStore`). El agente genera un `mod.js`, lo instala
con aprobación y la tool aparece en el turno siguiente. Ver [`docs/guia-uso.md`](docs/guia-uso.md) y
[`docs/fase-7-revision.md`](docs/fase-7-revision.md).

Las cuatro formas de uso —librería, CLI, HTTP/SSE y cliente web— están en
[`examples/README.md`](examples/README.md) y en `platforms/<runtime>/examples/`. Para Node y Bun sin
Deno, ver [`docs/guia-node.md`](docs/guia-node.md) y [`docs/guia-bun.md`](docs/guia-bun.md).

## Comandos

| Comando                          | Qué hace                                                    |
| -------------------------------- | ----------------------------------------------------------- |
| `deno task test`                 | Suite del harness, Stroma y cliente web (429).              |
| `deno task test:node`            | La misma suite bajo Node (429).                             |
| `deno task test:platform:deno`   | Contrato de plataforma Deno (18).                           |
| `deno task test:platform:node`   | Contrato de plataforma Node (19).                           |
| `deno task test:platform:bun`    | Contrato de plataforma Bun (18).                            |
| `deno task verify`               | Todo lo anterior más `check` y `check:no-host`.             |
| `deno task check`                | Type-check de entrypoints, plataformas y ejemplos.          |
| `deno task check:no-host`        | Falla si el núcleo o el harness nombran un host.            |
| `deno task smoke:<nombre>`       | Smokes contra sistemas reales: `store`, `http`, `web`, etc. |
| `deno lint` / `deno fmt --check` | Lint y formato.                                             |

## Plataformas

| Runtime             | Núcleo | Plataforma | Verificación                                 |
| ------------------- | ------ | ---------- | -------------------------------------------- |
| Deno                | ✅     | ✅         | 429 del harness + 18 de contrato             |
| Node                | ✅     | ✅         | 429 del harness + 19 de contrato             |
| Bun                 | ✅     | ✅         | 18 de contrato; suite completa pendiente     |
| Workers / navegador | ✅     | —          | Fase 4, replataformado deliberadamente fuera |

«Todos los runtimes» no significa «todas las capacidades en todos»: significa que el núcleo no elige
por ti y que cada host declara qué puede ofrecer. Un runtime sin procesos no puede ofrecer `shell`;
eso es una capacidad no disponible, no un fallo de portabilidad.

## Documentación

- [`docs/guia-uso.md`](docs/guia-uso.md) — guía práctica, comandos, LLM real, HTTP/SSE y CLI.
- [`docs/guia-node.md`](docs/guia-node.md) y [`docs/guia-bun.md`](docs/guia-bun.md) — uso sin Deno.
- [`platforms/README.md`](platforms/README.md) — contrato de plataforma y cómo añadir un runtime.
- [`examples/README.md`](examples/README.md) — las cuatro formas de uso y los smokes.
- [`docs/stroma-portabilidad.md`](docs/stroma-portabilidad.md) — análisis, fases y lo que falta.
- [`docs/distribucion.md`](docs/distribucion.md) — publicación dual JSR + npm: mapa, invariantes y
  procedimiento de release.
- [`docs/fase-7-revision.md`](docs/fase-7-revision.md) — cierre de la Fase 7 (autoextensión).
- [`docs/fase-7-plan.md`](docs/fase-7-plan.md) — análisis previo de la autoextensión (Fase 7).
- [`stroma-rorqual.md`](stroma-rorqual.md) — tesis, principios y no-objetivos.
- [`docs/development-log.md`](docs/development-log.md) — decisiones (D1–D115) y deuda (P8–P11).

## Principios

1. **El Context como frontera.** Un componente no toca globals del host; recibe un contexto que
   media dependencias, efectos, listeners y recursos.
2. **El núcleo no conoce ningún host.** `Deno.*`, `node:*` y `Bun.*` viven solo en `platforms/`.
3. **La composición elige.** Los puertos son obligatorios y explícitos; no hay defaults mágicos.
4. **Deno es el runtime de desarrollo y de referencia.** Los tests se escriben con `Deno.test`, pero
   el código publicado no depende de él.

Antes de cerrar un cambio, `deno task verify` debe salir con 0.
