# Capacidades

## Tools

| Familia     | Tools                                                                                                                                                                |
| ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fs`        | `read_file`, `list_dir`, `write_file`, `edit_file`, `remove_path`, `make_dir`, `move_path`, `create_symlink`, `read_binary_file`, `write_binary_file`, `apply_patch` |
| `shell`     | `run_command`                                                                                                                                                        |
| `web`       | `http_fetch`, `web_search` (si hay backend configurado)                                                                                                              |
| MCP         | tools del servidor y `tool_search`                                                                                                                                   |
| Skills      | `load_skill`                                                                                                                                                         |
| Subagentes  | `subagent_explore`, `subagent_work`                                                                                                                                  |
| Extensiones | `install_extension`, `remove_extension`, `list_extensions`, `build_extension`, `try_extension`                                                                       |
| A2UI        | `render_ui`                                                                                                                                                          |

`fs` escribe de forma atómica, observa los cambios como plugin y expone solo las tools que el
backend declara. `apply_patch` usa la gramática de Codex. `run_command` y `http_fetch` aplican
allowlist, timeout y límites de salida o tamaño.

## Búsqueda web

Las composiciones con capacidades (`dev`, `a2ui`, `delegating`, `creator`) montan `webSearch` en
cascada; `minimal` permanece sin herramientas.

- **Nivel 1 (backend propio, opt-in):** cuando el despliegue tiene configurado un motor de búsqueda,
  se registra la tool `web_search` con límites de resultados, longitud de extracto, tamaño de
  respuesta, plazo y cupo por turno. Los resultados llegan saneados y delimitados como datos
  externos no confiables.
  - **Brave Search:** `BRAVE_API_KEY` o clave `web-search:brave` en `<config>/credentials.json`.
  - **Tavily:** `TAVILY_API_KEY` o clave `web-search:tavily` en `<config>/credentials.json`.
  - **SearXNG:** `SEARXNG_URL` o clave `web-search:searxng-url` en `<config>/credentials.json`
    (instancia con `format: json` habilitado).
  - **Selección explícita y preferencia persistente:** puede guardarse desde la pestaña **Buscador**
    de **Ajustes** en `web-a2ui` (en `<config>/web-search.json`, que prevalece sobre el entorno) o
    con `RORQUAL_WEB_SEARCH=brave|tavily|searxng|none`. Sin definir, se elige el primero configurado
    en orden `brave → tavily → searxng`. Los cambios de configuración se aplican en la próxima
    sesión.
- **Nivel 2 (respaldo del proveedor LLM):** sin backend propio (o seleccionando _Solo respaldo del
  proveedor LLM_), la sesión no registra `web_search` y delega en la búsqueda nativa cuando el `Llm`
  activo declara `capabilities.webSearch` y la clase `web.search` está autorizada. Los cuatro
  dialectos oficiales lo soportan sobre su endpoint oficial (`openrouter:web_search`,
  `google_search`, `web_search` en OpenAI Responses y `web_search_20250305` en Anthropic Messages);
  las rutas compatibles (`openai-compatible`, DeepSeek o proxies propios) quedan excluidas y
  degradan cerrado o a nivel 1. Desde **Ajustes → Buscador** en `web-a2ui` también puede
  desactivarse el respaldo de nivel 2 o deshabilitar ambos niveles.

## Prompt y contexto

El prompt se arma por secciones. Incluye `environment`, las instrucciones de `AGENTS.md` y
`CLAUDE.md`, y el catálogo de skills. El medidor de tokens y la compactación mantienen el contexto
bajo control; el historial completo se conserva en la sesión.

En `repl`: `/prompt` muestra las secciones, `/usage` el consumo y `/compact` pide una compactación
manual. Una compactación no se ejecuta mientras hay un run.

## Skills

Una skill es una carpeta con `SKILL.md` y recursos. El prompt recibe solo `name` y `description`; el
cuerpo y los recursos se cargan con `load_skill`. Se buscan en `.rorqual/skills` y `.agents/skills`
del workspace, y en las raíces del usuario (`<data>/skills` y `~/.agents/skills`). El contrato es
Agent Skills.

## MCP

Los servidores MCP se montan por stdio o HTTP. `tool_search` busca entre las tools diferidas y las
expone cuando hacen falta. En `acp --client-mcp`, el servidor lo aporta el editor.

## Subagentes

La composición `delegating` registra `subagent_explore` (solo lectura) y `subagent_work` (escribe
con la política degradada del hijo). El subagente hereda la autoridad del padre, no abre solicitudes
de aprobación y tiene un tope de turnos.

## Extensiones

Una extensión es despliegue de perfil, no autoextensión de sesión, y elige un único nivel de montaje
(`session`, `profile` o `mode`). La composición `capabilities` monta la lectura (`list_extensions`);
la composición `creator` monta además `build_extension`, `try_extension`, `install_extension` y
`remove_extension`.

En `creator`, las extensiones pueden editarse como archivos del workspace, construirse por ruta con
`build_extension` (que devuelve un `buildId` de sesión), probarse en seco con `try_extension` en un
árbol desechable (sin escribir el perfil ni abrir aprobaciones) e instalarse por `buildId`. Cada
instalación pide aprobación humana por `(perfil, id@hash)` mostrando qué necesita en lenguaje
natural y, al actualizar, un diff compacto del código. Las extensiones corren in-process sin
sandbox: la aprobación autoriza código de confianza.

El perfil `creator` se siembra en el home. Montarlo exige `--profile creator`. El plan del proceso
se fija al arrancar: una extensión instalada queda disponible en el siguiente arranque.
`POST /sessions/:id/reload` remonta el mismo plan y no cambia el transcript. Editar `profile.json`
exige reiniciar el proceso.

## Aprobación

Cada tool que lo requiere pasa por `allow`, `deny` o `ask`. La política se declara por clase de
operación (`shell`, `fs.write`, `fs.delete`, `fs.patch`, `web.fetch`, `web.mutate`, `web.search`,
`extension.install`); lo omitido decide `ask`, salvo `web.search` que nace en `allow` (y puede
endurecerse a `ask` o `deny` en `approval.policy`). Las reglas por workspace afinan el `ask` y la
auditoría es durable.

`--approve-all` pone la sesión en modo automático: convierte `ask` en `allow`, audita cada
autorización y deja pasar los `deny`. `web-a2ui` nace en modo automático. `minimal` no monta
`approval`, así que `/approve` y `/deny` no tienen efecto.

En `repl`, una aprobación pendiente se contesta con `y` (una vez), `n` (denegar) o `a` (permitir y
recordar en el workspace). `/approve`, `/deny`, `/rules` y `/revoke` son la vía explícita.

## Contención

| Modo              | Efecto                                                                                                      |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| `read-only`       | No lanza procesos; `run_command` falla con `permission_denied`.                                             |
| `workspace-write` | Mantiene allowlist, roots y aprobación; contiene el proceso con `bwrap` en Linux o MXC en Windows 11 24H2+. |
| `full`            | Sin contención adicional.                                                                                   |

El backend reporta `full`, `partial` o `none`. Sin backend, solo `full` es aplicable y los modos que
prometen contención fallan cerrados.

El despliegue puede fijar un techo con `--max-execution-mode`. Los modos se ordenan
`read-only < workspace-write < full`; una petición explícita por encima del techo recibe
`403 mode_exceeds_ceiling`, y las sesiones existentes con un modo mayor quedan bloqueadas sin
cambiar su `.jsonl` (`list` y `view` lo señalan con `blocked`). Sin el flag, el techo es el modo de
ejecución resuelto, así que arrancar con `--execution-mode read-only` o `workspace-write` ya limita
a los clientes; `--max-execution-mode` permite separar un default bajo de un techo más alto.

El techo es una política de admisión, no un sandbox. Si un modo está permitido pero el backend no
puede aplicarlo, el alta sigue fallando cerrada con `501`; el techo solo decide qué modos acepta el
despliegue, no cuánta contención aplica el sistema operativo.

En Linux el sandbox `bwrap` deja el workspace como única escritura, `/` en solo lectura y `/tmp`
privado (grado `full`). En Windows 11 24H2+ el backend MXC bloquea la escritura fuera del workspace
con grado `partial`. Ninguno contiene la red, las lecturas, los artefactos in-process, macOS ni
Windows 10 o Windows 11 anteriores a 24H2.

La postura completa está en [`../dev-docs/confianza.md`](../dev-docs/confianza.md) y el detalle de
Windows en [`../dev-docs/windows.md`](../dev-docs/windows.md).
