# SDK embebido — mejora propuesta

| Campo        | Valor                                                                                                                                                                                                                                         |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Propuesta no comprometida salvo D314/D326.** `SDK-1` (D314), `SDK-3` (D326) y `SDK-6` (`@rorqual/harness-node`) ya están resueltas; `SDK-2`, `SDK-4`, `SDK-5` y `SDK-7` siguen abiertas y se coordinan con [`api-publica.md`](api-publica.md). |
| Origen       | **P10.6**, la nota anterior de este documento y la decisión de dejar el cliente remoto fuera del primer release.                                                                                                                              |
| Ámbito       | SDK embebido: `createAgent`, el bundle `Platform`, la aprobación y el cierre. No incluye cliente remoto, protocolo HTTP ni UI.                                                                                                                |
| Decisiones   | **D314** (`SDK-1`: `createAgent` en `@rorqual/harness/agent`), **D326** (`SDK-3`: versionado en bloque). Preguntas abiertas: **SDK-2, SDK-4, SDK-5, SDK-7**.                                                                                  |
| Documentos   | [`api-publica.md`](api-publica.md), [`distribucion.md`](../distribucion.md), [`web-paquetes.md`](../web-paquetes.md), [`uso.md`](../../docs/uso.md), [`../platforms/README.md`](../../platforms/README.md), [`development-log.md`](../development-log.md). |
| Verificación | No aplica: no hay código. Si se aprueba, la publicación se verifica con los invariantes de [`distribucion.md`](../distribucion.md) §6.                                                                                                        |

El primer release no lleva un cliente HTTP: el **SDK es embebido**. El consumidor corre el agente
dentro de su proceso, con sus tools, su proveedor y su política. La API HTTP de `serve` se documenta
con un `openapi.json`; si algún día hace falta un cliente, se genera desde ahí.

Esa decisión reduce el trabajo y el mapa de paquetes: no hay `@rorqual/client` ni
`@rorqual/protocol`, y la fachada del agente vive como subpath de `@rorqual/harness`.

---

## 1. El problema

Rorqual ya se usa como CLI y como librería, pero la librería obliga a conocer Stroma:

- [`examples/agent.ts`](../../examples/agent.ts) monta un `Context`, un `Llm`, `toolsProvider`,
  `memorySessionProvider` y `agentComponent` a mano.
- `@rorqual/harness` exporta las piezas, pero no una fachada para el caso común.
- El consumidor que quiere el agente en su app tiene que decidir qué componentes montar, cómo
  cerrarlos y cómo resolver aprobaciones.

Lo que falta es una fachada pequeña: `createAgent`. No un cliente HTTP. El cliente remoto era otro
producto, con otro consumidor y otro grafo; se aplaza y se cubre con `openapi.json`.

## 2. Alcance

### V1

- `createAgent` como subpath de `@rorqual/harness` (`@rorqual/harness/agent`).
- Un bundle `Platform` por runtime en `@rorqual/platform-*`.
- Composición mínima: `Context`, agente, tools, store de sesiones; el consumidor aporta `Llm`,
  tools, política y la resolución de aprobaciones.
- Tests con un `Llm` simulado y una tool, sin red, en Deno, Node y Bun.
- `openapi.json` en `docs/` para documentar `serve`; no es un paquete ni una dependencia.

### Fuera de V1

- Cliente remoto HTTP+SSE y paquete de protocolo.
- UI, hooks de React y componentes de navegador.
- Cliente ACP; el editor ya trae el suyo.
- Bindings de Python u otros lenguajes.
- Generación de un cliente desde `openapi.json`; eso es una mejora posterior.
- SDK de autoría de extensiones; vive en [`modelo-extensiones.md`](../modelo-extensiones.md) §13.4.

## 3. Forma propuesta

### `@rorqual/harness/agent`

No es un paquete nuevo: es un subpath del harness. Contiene la fachada, no una copia del agente.
Solo necesita `@rorqual/stroma` y `@rorqual/harness`; no importa `launcher`, `platform-*`, `sandbox`
ni el CLI.

```ts
import { createAgent } from "@rorqual/harness/agent"
import { nodePlatform } from "@rorqual/platform-node"

const agent = await createAgent({
  platform: nodePlatform,
  workspace: process.cwd(),
  home: process.env.RORQUAL_HOME,
  llm: myLlm,
  tools: [myTool],
  approval: { policy: "ask" },
})

const answer = await agent.run("¿Cuánto es 20 + 22?")

for await (const event of agent.stream("Ahora revisa el diff")) {
  // HarnessEvent
}

await agent.approve(approvalId, { outcome: "allowed" })
await agent.close()
```

- **Composición mínima.** `Context`, `agentComponent`, `toolsProvider` y el store de sesiones. No
  incluye modos, `bin`, driver de señales, assets ni los plugins de proveedor del CLI.
- **Aprobaciones.** `agent.approve(id, decision)` o un callback `approval.decide`; el SDK no dibuja
  una UI ni inventa una política.
- **Escape hatch.** `agent.context` permite bajar al `Context` de Stroma para montar componentes
  propios. Es una pregunta abierta (SDK-2), no una promesa de v1.
- **Proveedores.** El consumidor aporta un `Llm` o importa un subpath de `@rorqual/providers`. El
  SDK no los arrastra.

### El bundle `Platform`

Cada plataforma exporta, además de sus puertos individuales, un objeto que los agrupa:

```ts
export const nodePlatform: Platform = {
  fileSystem: nodeFileSystem,
  sessionFileSystem: nodeSessionFileSystem,
  pathStyle: nodePathStyle,
  pathPort: nodePathPort,
  commandRunner: nodeCommandRunner,
  serve: nodeServe,
  stdin: nodeStdin,
  readSecret: nodeReadSecret,
  terminal: nodeTerminal,
  environment: nodeEnvironment,
  extensionStore: nodeExtensionStore,
  credentialFileSystem: nodeCredentialFileSystem,
  mcpStdio: nodeMcpStdio,
}
```

El tipo `Platform` vive en `@rorqual/harness` porque es un contrato de puertos. El bundle es lo que
permite que `createAgent` no dependa de un runtime concreto y que el consumidor elija
`nodePlatform`, `denoPlatform` o `bunPlatform`.

## 4. Mapa de paquetes

Los paquetes web son **opcionales** (D312) y se diseñan en [`web-paquetes.md`](../web-paquetes.md).
El mapa base no los incluye:

| Paquete                  | JSR | npm | Depende de                                                                     |
| ------------------------ | --- | --- | ------------------------------------------------------------------------------ |
| `@rorqual/stroma`        | sí  | sí  | —                                                                              |
| `@rorqual/harness`       | sí  | sí  | `@rorqual/stroma`; exporta `.` y `./agent`                                     |
| `@rorqual/launcher`      | sí  | sí  | `@rorqual/harness`                                                             |
| `@rorqual/sandbox`       | sí  | sí  | `@rorqual/harness` (tipos)                                                     |
| `@rorqual/platform-deno` | sí  | no  | `@rorqual/harness` (tipos)                                                     |
| `@rorqual/platform-node` | no  | sí  | `@rorqual/harness` (tipos)                                                     |
| `@rorqual/platform-bun`  | no  | sí  | `@rorqual/harness` (tipos), `@rorqual/platform-node`                           |
| `@rorqual/harness-deno`  | sí  | no  | `launcher`, `harness`, `platform-deno`, `sandbox`, `providers`                 |
| `@rorqual/harness-node`  | no  | sí  | `launcher`, `harness`, `platform-node`, `platform-bun`, `sandbox`, `providers` |
| `@rorqual/providers`     | sí  | sí  | `@rorqual/harness`; `openrouter` también `./openai`                            |

Son **10 paquetes y 15 publicaciones**. `@rorqual/harness` exporta `.` y `./agent` (D314); el
subpath se declara cuando exista la fachada. La fusión de Node+Bun significa que
`@rorqual/harness-node` publica el arnés de Node en la raíz y el de Bun en `./bun`, con los dos
`bin` (`rorqual` y `rorqual-bun`). `@rorqual/harness-bun` desaparece como paquete;
`@rorqual/platform-bun` se queda porque el SDK embebido en Bun y el subpath de Bun lo necesitan.

Con los paquetes web opcionales (dos, ambos en JSR y npm) el mapa pasa a **12 paquetes y 19
publicaciones**; con `@rorqual/webui` en el futuro, a **13 y 21**. El CLI base se publica sin ellos.

## 5. Cambios en el repositorio

1. **`./agent` en `@rorqual/harness`.** Añadir la fachada y el export en `deno.json`/`package.json`.
   No crea paquete nuevo.
2. **`Platform` y bundles.** Añadir el tipo y `denoPlatform`/`nodePlatform`/`bunPlatform` a las
   plataformas. Es aditivo; los puertos individuales se conservan.
3. **`@rorqual/harness-node` con Node y Bun.** Un solo paquete npm con dos bins o un bin que detecta
   el runtime; el subpath de Bun importa `@rorqual/platform-bun`. Eliminar `hosts/bun` como paquete
   publicado; su código pasa a `hosts/node` o a un subpath.
4. **`openapi.json`.** Documentar las rutas de `serve` en `docs/openapi.json`; no es paquete. Si se
   puede generar desde los `http-*.ts`, mejor; si no, se escribe a mano y se prueba contra las
   rutas.
5. **Sin `@rorqual/client` ni `@rorqual/protocol`.** No hay extracción de `api.js`/`sse.js`; el
   cliente web sigue siendo un asset del arnés. Los tipos de evento se quedan en el harness.
6. **Release.** Actualizar el mapa, el orden de dependencias, `check:version` y los smokes. Los
   paquetes web son opcionales y se publican después de los arneses; no son dependencias de estos.
7. **Documentación.** `docs/sdk.md` como guía de usuario después de publicar; `README.md` con la
   instalación; `distribucion.md` con el mapa nuevo.

## 6. Implementación

### Fase 0 — Decisiones

SDK-1 (D314: subpath), SDK-3 (D326: versionado en bloque) y SDK-6 (`@rorqual/harness-node` con
`rorqual`/`rorqual-bun` y `./bun`) ya están resueltas. Quedan abiertas SDK-2, SDK-4, SDK-5 y SDK-7
(coordinadas con [`api-publica.md`](api-publica.md)).

### Fase 1 — `Platform` y bundles

- Añadir el tipo `Platform` y los tres bundles.
- Prueba de tipos: `createAgent` acepta un bundle y no importa ninguna plataforma.
- Criterio: `deno task verify` en 0; los puertos individuales siguen exportados.

### Fase 2 — `createAgent`

- Implementar la fachada sobre `Context`, agente, tools y store de sesiones.
- Prueba con `Llm` simulado, tool, aprobación y `close`; sin red.
- Criterio: funciona con `nodePlatform`, `denoPlatform` y `bunPlatform`; no importa el CLI ni los
  plugins.

### Fase 3 — Node+Bun en `harness-node`

- Mover el arnés de Bun al paquete npm de Node, con dos bins o un bin que detecte el runtime.
- Prueba de que `rorqual` arranca en Node y en Bun; `--version`, `--help` y `--list-modes`.
- Criterio: una sola publicación npm para Node y Bun; `harness-bun` deja de publicarse.

### Fase 4 — `openapi.json`

- Escribir o generar el documento de las rutas de `serve`.
- Prueba de paridad: las rutas del OpenAPI existen en el código y las del código están documentadas.
- Criterio: el archivo se sirve o se publica en `docs/`; no entra en el runtime.

### Fase 5 — Integración de release

- Manifiestos, `package.json`, `tsconfig.build.json`, `exports`, `types`, `files`.
- Build en orden: `core` → `harness` → `launcher`/`sandbox` → `platform-*` → `providers` →
  `harness-*`.
- `deno publish --dry-run` y `npm publish --dry-run` por paquete; instalación limpia desde los
  tarballs.
- Criterio: los paquetes del mapa instalan y corren en los tres runtimes.

### Fase 6 — Después de V1

- Generar un cliente remoto desde `openapi.json`, si aparece el consumidor.
- Reducers, bindings no TS, cliente ACP.
- No bloquea la publicación del SDK embebido.

## 7. Versionado y publicación

- **Misma versión y mismo tag** que la familia para 0.1.x.
- **Orden:** `core` → `harness` → `launcher` y `sandbox` → `platform-*` → `providers` → `harness-*`.
  Los paquetes web son opcionales y van después; no son dependencias de los arneses.
- **Registros:** `core`, `harness`, `launcher`, `sandbox` y `providers` en JSR y npm;
  `platform-deno` y `harness-deno` solo JSR; `platform-node`, `platform-bun` y `harness-node` solo
  npm.
- **Build:** TypeScript con `declaration` y `rewriteRelativeImportExtensions`; el subpath `/agent`
  se incluye en el build del harness.
- **Smoke:** instalar `@rorqual/harness` y `@rorqual/platform-node` en un directorio limpio de Node;
  `jsr:@rorqual/harness` y `jsr:@rorqual/platform-deno` en Deno; `bun add @rorqual/harness` y
  `@rorqual/platform-bun` en Bun. Ejecutar un agente con un `Llm` simulado.

## 8. Pruebas y criterios de aceptación

- `@rorqual/harness/agent` no importa `launcher`, `platform-*`, `sandbox` ni el cliente web.
- `createAgent` funciona con los tres bundles y con un `Llm` simulado.
- Una tool se ejecuta, una aprobación se resuelve y `close` libera el contexto.
- `@rorqual/harness-node` arranca en Node y en Bun; el bin detecta o elige el runtime correcto.
- `openapi.json` cubre las rutas de `serve`.
- La instalación limpia desde los registros pasa en los tres runtimes.
- `deno task verify` en 0.
- `@std/assert` no entra en el grafo publicado.

## 9. Riesgos

- **Fachada que esconde demasiado.** `createAgent` no debe impedir pasar tools, proveedor, política,
  sandbox o un `Context` propio.
- **`Platform` como objeto gigante.** El bundle puede crecer hasta ser un dios de puertos. Debe
  empezar pequeño y crecer por capacidad.
- **Node+Bun en un paquete.** Node descarga código de Bun aunque no lo ejecute. Es aceptable si el
  código es pequeño y el subpath de Bun no se carga en Node; si molesta, se vuelve a separar.
- **OpenAPI que deriva.** Si las rutas cambian y el documento no, el documento miente. La prueba de
  paridad es obligatoria.
- **Duplicación con el CLI.** `harness-node` y `createAgent` comparten el harness, pero no la
  composición; si el CLI necesita el agente, que lo use en vez de duplicar.
- **Paquetes web en los arneses CLI (`D317`–`D318`).** Desde `0.2.0` los clientes web viajan
  incluidos en los arneses CLI sobre `@rorqual/webui`, mientras `@rorqual/harness` sigue libre de UI
  para el SDK embebido.

## 10. Preguntas abiertas

### SDK-1 — resuelta por D314

`createAgent` es el subpath `@rorqual/harness/agent`; no hay paquete `@rorqual/agent`. Se descartan
el paquete propio (suma uno y dos publicaciones sin ahorrar instalación, porque depende del harness
igual) y el subpath del lanzador (arrastra el CLI al SDK). El subpath se declara en `exports` cuando
exista la fachada y solo importa `@rorqual/stroma` y `@rorqual/harness`.

### SDK-2 — ¿Qué composición trae `createAgent`?

- **Mínima.** `Context`, agente, tools y store de sesiones; el consumidor aporta `Llm`, tools,
  política y aprobaciones. Es la propuesta.
- **Producto completo.** Añade los plugins de proveedor, los defaults del CLI y el sandbox. Más
  cómodo, pero el SDK arrastra el producto.
- **Con escape hatch.** La mínima más `agent.context` para montar componentes propios.

**Qué decide.** El peso del SDK, si depende de los plugins y si el consumidor puede bajar al
`Context` de Stroma.

### SDK-3 — resuelta por D326

Todos los paquetes publicados de la familia comparten versión y se publican en bloque desde el mismo
tag (`D326`, [`distribucion.md`](../distribucion.md)). No hay versión independiente para el SDK.

### SDK-4 — ¿Cómo se resuelven las aprobaciones?

- **`agent.approve(id, decision)`.** Explícito; el consumidor dibuja la UI.
- **Callback `approval.decide`.** Cómodo para integraciones sin UI; el SDK llama al callback.
- **Ambos.** El callback por defecto y `approve` para el control manual.

**Qué decide.** La API de la fachada y la responsabilidad de la UI.

### SDK-5 — ¿`openapi.json` a mano o generado?

- **A mano.** Rápido; riesgo de deriva.
- **Generado desde los `http-*.ts`.** Fuente única; exige un generador y una prueba de paridad.
- **Híbrido.** Generado y revisado; el generador cubre rutas y esquemas básicos.

**Qué decide.** El coste y la garantía de que el documento no miente.

### SDK-6 — resuelta (implementada en `@rorqual/harness-node`)

`@rorqual/harness-node` publica ambos bins (`rorqual` para Node y `rorqual-bun` para Bun) y expone
el arnés de Bun en el subpath `@rorqual/harness-node/bun` (`D314`, [`distribucion.md`](../distribucion.md)).

### SDK-7 — ¿El bundle `Platform` es un objeto o una función?

- **Objeto `nodePlatform`.** Simple y estático; el consumidor lo pasa.
- **Función `createNodePlatform(options)`.** Permite opciones por host (home, cwd, extensiones).
- **Objeto más overrides.** El consumidor extiende el bundle con `{ ...nodePlatform, ... }`.

**Qué decide.** La forma del contrato y cuánto se puede personalizar sin salir del SDK.

## 11. Relación con `platform-*` y `harness-*`

El SDK embebido es el consumidor que justifica que `platform-*` sea público:

- `createAgent` recibe un `Platform`; no depende de un host concreto.
- El consumidor elige `denoPlatform`, `nodePlatform` o `bunPlatform`.
- Los arneses `harness-deno` y `harness-node` son el producto CLI; el SDK no los usa.
- Si el SDK no se aprueba, `platform-*` no tiene consumidor público y puede plegarse en los arneses.
  La separación de código se mantiene; la superficie pública se reduce.

Los paquetes web son otra cosa: no son SDK ni puertos; son paquetes de assets estáticos incluidos en
los arneses CLI sobre `@rorqual/webui` (`D317`–`D318`, [`web-paquetes.md`](../web-paquetes.md)). La
propuesta de superficie pública y orden de implementación se coordina con
[`api-publica.md`](api-publica.md).

## 12. Fuera de alcance

- Cliente remoto HTTP+SSE y paquete de protocolo.
- UI, hooks de React y un cliente de navegador con opiniones de producto.
- Cliente ACP.
- Bindings de Python u otros lenguajes.
- Generación de un SDK de autoría de extensiones.
- Servidor de autenticación, multitenencia y hosting.
- Reemplazar el CLI: `harness-deno` y `harness-node` siguen siendo el producto para arrancar
  Rorqual.

## 13. Coste y orden

- **Fase 1** es pequeña: tipo y bundles.
- **Fase 2** es mediana: la fachada y sus pruebas.
- **Fase 3** es mediana: mover el arnés de Bun a `harness-node` y probar los dos runtimes.
- **Fase 4** es pequeña o mediana según se genere el OpenAPI.
- **Fase 5** es la integración de release; el CLI base no depende de los web, que se publican como
  add-ons opcionales.

**En una frase:** el SDK es una fachada pequeña sobre el harness que recibe un `Platform`; no es un
cliente HTTP. Esa decisión deja el mapa en 10 paquetes/15 publicaciones, o 12/19 con los paquetes
web opcionales y 13/21 con `@rorqual/webui`, y mantiene el agente embebido como la pieza de librería
del proyecto.
