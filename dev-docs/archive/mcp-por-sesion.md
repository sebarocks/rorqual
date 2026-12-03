# MCP por sesión

> **Histórico.** Implementada (M23, D188–D190). Se conserva como registro; el estado vigente está en
> [`../development-log.md`](../development-log.md) y [`../decisiones.md`](../decisiones.md).

| Campo             | Valor                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------ |
| Estado            | **Implementada (M23.1–M23.5).** Origen: M21 (ACP) y la integración con Zed, que reenvía sus servidores MCP en cada alta. |
| Ficha             | M23, nueva; no estaba en [`mejoras-pendientes.md`](mejoras-pendientes.md) porque nace de usar M21.                  |
| Ámbito            | `sessions`, `composition`, `capabilities/mcp*`, `acp` y los tres arneses. No toca `@stroma/core`.                   |
| Decisiones        | D188–D190.                                                                                                         |
| Verificación      | `deno task verify` en 0 y una prueba de extremo a extremo con un servidor MCP falso.                                |

## 1. Problema

Un editor ACP manda sus servidores MCP en `session/new`, y hoy se ignoran: la conexión MCP se monta
**una vez por proceso**, en el árbol raíz, con una lista que se decide en código antes de que exista
ninguna sesión ([`mcp.ts`](../../rorqual/src/capabilities/mcp.ts#L14)). La petición del editor llega
tarde y no hay dónde guardarla. Ignorarla mantiene la invariante —el editor no ejecuta procesos por
nosotros— pero deja al usuario con la mitad de su configuración fuera.

## 2. Diseño

El servidor MCP del cliente es **estado de la sesión**, como el workspace: viaja en el alta, vive en
memoria mientras la sesión está montada y se va con ella.

```
session/new { mcpServers }        (ACP)
        ↓  mapeo y validación
SessionCreateOptions.mcpServers   (contrato del store, M23.1)
        ↓  sin persistir: nunca al .jsonl
SessionConfig.mcpServers          (contrato de la composición)
        ↓
mcpSessionComponent               (M23.2): catálogo propio, tools, cierre
        ↓
mcpToolsComponent(catálogo)       (reutilizado: aprobación por llamada intacta)
```

Lo que **no** cambia: la política de aprobación de cada llamada MCP, la contención, el cliente MCP del
árbol raíz (sigue existiendo para un despliegue que declare servidores fijos) y el transporte del
resto de la sesión.

## 3. Decisiones

**D188 · Los servidores MCP del cliente son de la sesión y no se persisten.** Viajan por
`SessionCreateOptions.mcpServers` y `SessionOpenOptions.mcpServers`, y llegan a la composición como
`SessionConfig.mcpServers`. Un `.jsonl` no guarda `command`, `args` ni `env`: son credenciales y
cambian por arranque. Reanudar una sesión sin ellos es correcto —el editor los reenvía en
`session/resume`— y una sesión sin editor sigue funcionando sin MCP.

El despliegue los habilita explícitamente: en `acp`, con `--client-mcp`; en una composición, pasando
el puerto `mcpStdio`. Sin esa decisión del operador, el campo se sigue ignorando con aviso.

**D189 · El montaje es un efecto de la sesión, y un servidor caído no la tumba.** El catálogo se
construye por sesión con `optional: true`: un servidor que no arranca se informa por diagnóstico y
sus tools no aparecen, pero la sesión nace. El cierre de la sesión cierra los procesos; un servidor
que sobrevive al cierre es una fuga de procesos, que es peor que un servidor ausente.

**D190 · El montaje deja rastro sin secretos.** Emite `capability.operation` con
`service: "mcp"`, `operation: "mount:<serverName>"` y `reversibility: "irreversible"`: el `.jsonl`
dice que se montó un servidor con ese nombre, no qué comando ni con qué entorno.

## 4. Entregas

| Entrega | Contenido                                                                                        |
| ------- | ------------------------------------------------------------------------------------------------ |
| M23.1   | Costura en el store: `mcpServers` en el alta y en la apertura, `SessionConfig`, sin persistir. **Hecha.** |
| M23.2   | `mcpSessionComponent`: catálogo por sesión, tools por la puerta de siempre, cierre y auditoría. **Hecha.** |
| M23.3   | La composición `capabilities` acepta `mcp`; los tres arneses resuelven su `McpStdioPort`. **Hecha.** |
| M23.4   | ACP: `--client-mcp`, mapeo y validación de `mcpServers`, y aviso cuando no está habilitado. **Hecha.** |
| M23.5   | Documentación y `deno task verify` en 0. **Hecha.**                                                |

El mapeo del lado ACP vive en [`session.ts`](../../rorqual/src/acp/session.ts) (`mcpServersFromAcp`):
solo `stdio`, el nombre se sanea a `[A-Za-z0-9_-]{1,32}` —un duplicado se numera— y un servidor
`http` o sin comando se descarta con aviso en vez de romper el alta.

## 5. Pruebas

1. El store transporta los servidores al `SessionConfig` y **no** los escribe en el archivo.
2. El componente monta tools desde un catálogo falso, las retira al cerrar y audita el montaje.
3. Un servidor que no arranca deja la sesión viva y un diagnóstico.
4. ACP: con `--client-mcp` el alta nace con el servidor; sin el flag se ignora con aviso, como hoy.

## 6. Validación

6 pruebas en [`mcp-session.test.ts`](../../rorqual/tests/mcp-session.test.ts) —los servidores llegan a
la composición y **no** al `.jsonl`, el proceso del cliente monta sus tools y muere con la sesión, un
servidor que no arranca deja la sesión viva y sin sus tools, un nombre inválido se descarta, y una
sesión sin servidores no monta catálogo— y 2 en [`acp-server.test.ts`](../../rorqual/tests/acp-server.test.ts)
para el flag y el mapeo. `deno task verify` en 0.

**Lo que falta comprobar en un editor.** `--client-mcp` está cubierto por pruebas, pero no se ha
ejercitado dentro de Zed: queda ver que el servidor del proyecto aparece en el hilo y que sus
procesos mueren al cerrarlo.

## 7. No objetivos

- MCP del cliente por **HTTP** en esta entrega: `stdio` es lo que el editor usa y lo que el protocolo
  exige a todo agente. `http` queda para cuando `mcpCapabilities.http` se anuncie.
- Persistir la configuración del cliente: son credenciales y cambian por arranque.
- Compartir un servidor entre sesiones: cada sesión es su mundo, y compartirlo acoplaría sus ciclos de
  vida.
- Aprobar el montaje con una tarjeta: el operador ya dio el sí con `--client-mcp`/`mcpStdio`, y cada
  llamada sigue pasando por aprobación. Una tarjeta por montaje se reevalúa si aparece un despliegue
  que quiera las dos cosas.
