# Perfil `chat` — conversación sin workspace

| Campo        | Valor                                                                                                                                                                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora.                                                                                                                                                            |
| Origen       | Pruebas reales de conversación libre en `web-a2ui` desde el repositorio de Rorqual, donde el agente leyó `AGENTS.md` y archivos del proyecto pese a estar en una charla sin relación con código.                                               |
| Ámbito       | Nueva composición `chat` y perfil sembrado `chat`: agente conversacional sin workspace, sin `fs` ni `shell`, con lectura web acotada (`http_fetch`, y `web_search` cuando exista) y postura explícita sobre archivos temporales.               |
| Decisiones   | Ninguna. Preguntas abiertas: **CH1–CH5**.                                                                                                                                                                                                      |
| Evidencia    | [`rorqual/src/composition.ts`](../../rorqual/src/composition.ts), [`launcher/src/shipped.ts`](../../launcher/src/shipped.ts), [`environment.ts`](../../rorqual/src/capabilities/environment.ts), `research/hermes-agent`, `research/UniiChat`. |
| Verificación | No aplica: no hay código.                                                                                                                                                                                                                      |

Hoy Rorqual tiene perfiles para trabajar sobre un repositorio (`dev`, `creator`, `a2ui`) y un perfil
sin herramientas (`minimal`). Falta el punto medio más habitual fuera del trabajo con código: un
**agente conversacional general** sin workspace, que no lea `AGENTS.md` de la carpeta desde donde se
lanzó el CLI ni exponga `fs` o `shell`, pero que sí pueda consultar información en la web.

Esta nota propone `chat` como **composición + perfil sembrado**, no como un modo nuevo, y fija las
preguntas abiertas antes de abrir un corte.

---

## 1. Por qué es un perfil y no un modo

En Rorqual los **modos** definen el transporte y la interfaz (`repl`, `ask`, `serve`, `web-basic`,
`web-a2ui`, `acp`), mientras que los **perfiles** eligen la composición de capacidades del agente
([`shipped.ts`](../../launcher/src/shipped.ts)).

Declarar `chat` como perfil sembrado (`--profile chat`):

- funciona en cualquier superficie existente (`rorqual web-basic --profile chat`,
  `rorqual web-a2ui --profile chat`, `rorqual repl --profile chat`, `rorqual serve --profile chat`)
  sin duplicar modos ni carriers HTTP;
- conserva la separación de responsabilidades de nivel 3 (`D212`): el perfil elige capacidades y
  política, el modo elige el cliente;
- deja abierta la puerta a combinar `chat` con plugins de superficie (como `render_ui`) sin
  arrastrar `capabilities`.

---

## 2. Qué incluye y qué excluye

Hoy incluso `minimal` ([`composition.ts`](../../rorqual/src/composition.ts#L88-L106)) inyecta
`Workspace: <cwd>` en `<environment>` y monta `instructions` (que busca `AGENTS.md`/`CLAUDE.md` en
el directorio actual si hay `fileSystem`). En una sesión conversacional, eso contamina el contexto
del modelo con instrucciones del repositorio donde se ejecutó el comando.

| Pieza                                            | En `chat`     | Motivo                                                                                                                                     |
| ------------------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `prompt`                                         | Sí            | Identidad breve de asistente conversacional, sin suponer herramientas de repositorio.                                                      |
| `environment`                                    | Sí            | Solo fecha (`{ workspace: false, mode: false, date: true }` en [`environment.ts`](../../rorqual/src/capabilities/environment.ts#L14-L23)). |
| `meter` y `compaction`                           | Sí            | Mismo presupuesto de contexto y compactación de sesiones largas.                                                                           |
| `approval`                                       | Sí            | Política de autorización para la red (y para cualquier servidor MCP si el despliegue lo habilita).                                         |
| `web` (`http_fetch`)                             | Sí            | Solo lectura por defecto (`methods: ["GET", "HEAD"]`), acotada por tiempo, bytes y redirects.                                              |
| `web_search`                                     | Cuando exista | Propuesta aparte en [`web-search.md`](web-search.md); complemento natural de `http_fetch`.                                                 |
| `mcp`                                            | Opcional      | Solo si el despliegue/sesión lo configura explícitamente.                                                                                  |
| `fs` (`read_file`, `write_file`, `apply_patch`…) | **No**        | Sin acceso al disco ni al repositorio.                                                                                                     |
| `shell` (`run_command`)                          | **No**        | Sin ejecución de procesos ni contención de workspace.                                                                                      |
| `instructions` y `skills` de proyecto            | **No**        | Evita inyectar `AGENTS.md` o skills del directorio donde se lanzó el CLI.                                                                  |
| Autoría/instalación de extensiones               | **No**        | Reservada a `creator`.                                                                                                                     |

---

## 3. Archivos temporales (`scratch`): criterio basado en `research/`

La duda natural en un perfil sin workspace es si conviene ofrecer un directorio temporal efímero por
sesión para que el agente cree notas o archivos intermedios. La evidencia del corpus de `research/`
apunta a **empezar sin archivos temporales**:

- **`hermes-agent`** ([`toolsets.py`](../../research/hermes-agent/toolsets.py#L170),
  [`coding_context.py`](../../research/hermes-agent/agent/coding_context.py)): distingue
  explícitamente la postura `coding` (workspace de código con `AGENTS.md`/`deno.json`) del toolset
  `safe`, que **excluye `file` y `terminal`** y deja únicamente red/medios. Además, su subsistema de
  scratch temporal
  ([`hermes_constants_scratch.py`](../../research/hermes-agent/hermes_constants_scratch.py)) supera
  las 500 líneas solo para retención, limpieza por inactividad, permisos y procesos huérfanos.
- **`UniiChat`** ([`prompt.txt`](../../research/UniiChat/prompt.txt),
  [`Tools.ts`](../../research/UniiChat/Tools.ts)): agente conversacional sin workspace de proyecto;
  no monta un scratch local de disco —la conversación y su memoria son el espacio de trabajo—, y las
  herramientas de archivo solo aparecen si el usuario conecta explícitamente un dispositivo.
- **Utilidad real sin `shell`:** sin terminal ni intérprete de código (PTC), escribir archivos
  temporales en disco resuelve muy pocos casos de uso de chat puro y añade superficie de cuotas,
  limpieza y borrado al eliminar sesiones. Cuando haga falta intercambiar archivos en `chat`, el
  mecanismo más natural son **adjuntos de entrada en el composer** (lectura acotada del mensaje) o
  **descarga de artefactos del transcript**, no un `fs` completo sobre `/tmp`.

Por eso esta propuesta deja `chat` **sin `fs` ni scratch temporal en v1**, y mantiene el scratch
como posible extensión futura solo si aparece un flujo concreto (p. ej. modo código/PTC sobre datos
descargados con `http_fetch`).

---

## 4. Preguntas abiertas

### CH1 — ¿Cómo se agrupan las sesiones de `chat` en la sidebar?

Hoy las sesiones guardan `workspace` en su cabecera `.jsonl` y los clientes web agrupan la sidebar
por esa ruta. Si una sesión `chat` se lanza desde `/home/user/repo-a` un día y desde `/home/user`
otro, agrupar por `cwd` fragmentaría las charlas y mostraría rutas de proyecto engañosas.

- **Opción A:** guardar `workspace` omitido (`undefined`) o un marcador lógico (p. ej. `"chat"`) y
  que la sidebar muestre un grupo propio «Chat» sin ruta de disco.
- **Opción B:** conservar la compatibilidad actual del `.jsonl` sin tocar la cabecera y agrupar por
  perfil o etiqueta en el cliente.

**Qué decide.** Si el formato de sesión `.jsonl` admite `workspace` opcional sin migración
rupturista y cómo conviven sesiones `chat` y sesiones de workspace en `web-basic`/`web-a2ui`.

### CH2 — ¿Cuál es la política por defecto de `web.fetch` en `chat`?

`webProvider` ([`web.ts`](../../rorqual/src/capabilities/web.ts)) autoriza toda llamada contra
`approval`: `web.fetch` para `GET`/`HEAD` y `web.mutate` para mutaciones.

- **Opción A (`web.fetch: "allow"` con métodos `["GET", "HEAD"]`):** consultar URLs fluye sin
  interrumpir cada turno, y al estar restringido a lectura sin `fs`, el riesgo de exfiltración de
  archivos locales no existe (aunque persiste el riesgo de _prompt injection_ desde contenido web o
  acceso a endpoints internos en LAN/loopback).
- **Opción B (`web.fetch: "ask"` con reglas persistentes):** máxima cautela por dominio, con más
  fricción en los primeros turnos.

**Qué decide.** El equilibrio entre fluidez de chat y protección frente a destinos locales/privados
(recordando **D116** y [`red-extensiones.md`](red-extensiones.md)).

### CH3 — ¿Cómo se combina `chat` con `web-a2ui`?

Hoy `a2uiComposition` ([`launcher/src/a2ui/composition.ts`](../../launcher/src/a2ui/composition.ts))
envuelve `capabilitiesComposition`, así que `--profile a2ui` siempre arrastra `fs`, `shell` y
`AGENTS.md`. Si se quiere conversar con superficies A2UI sin workspace:

- **Opción A:** mantener `chat` sin `render_ui` en v1 (solo texto + web) y abrir después `render_ui`
  como plugin combinable con cualquier composición base (`chat` o `capabilities`).
- **Opción B:** permitir una opción `a2ui: true` o una composición `chat-a2ui`.

**Qué decide.** Si `render_ui` pasa a ser un complemento ortogonal (más limpio a largo plazo) en vez
de multiplicar perfiles combinados.

### CH4 — ¿Carga instrucciones globales de usuario (`~/.config/rorqual/AGENTS.md`) o ninguna?

Excluir `AGENTS.md` del **workspace** es seguro e indiscutible. Queda abierto si `chat` debe leer
las preferencias globales del usuario en su home XDG (tono, idioma, estilo) o arrancar con cero
lectura de archivos.

### CH5 — ¿Qué modo declara por defecto el perfil sembrado `chat`?

`dev` declara `mode: "repl"`, `a2ui` declara `mode: "web-a2ui"`, `minimal` no fija modo. Para
`chat`, decidir si fija `mode: "web-basic"` (superficie natural para conversar) o deja `mode`
omitido para acompañar al modo elegido en CLI (`rorqual web-basic --profile chat`,
`rorqual repl --profile chat`).

---

## 5. Criterios si se aprueba

- Una sesión con `--profile chat` no monta `fs`, `shell` ni `instructions`/`skills` de proyecto.
- `<environment>` no incluye ruta de workspace ni modo de contención
  (`read-only`/`workspace-write`).
- El agente puede leer páginas públicas con `http_fetch` (`GET`/`HEAD`) y rechaza métodos mutantes
  por defecto.
- Funciona en Deno, Node y Bun (`check:no-host` limpio) y en `web-basic`, `repl` y `serve`.
- `minimal` conserva intacto su contrato de cero herramientas; `dev` y `creator` no cambian.

## 6. Fuera de alcance

- Crear un modo CLI nuevo (`rorqual chat`) que duplique `web-basic` o `repl`.
- Directorio temporal (`scratch`) con `fs` escribible o ejecución de código/PTC.
- Memoria persistente multi-sesión al estilo `UniiChat` (vive aparte en
  [`contexto.md`](contexto.md)).
- Implementación de `web_search` (vive en [`web-search.md`](web-search.md)).
- Adjuntos de archivos/imágenes en el composer web.

## 7. Coste y riesgos

- **Coste.** Pequeño: casi todas las piezas ya existen (`environmentContextComponent` ya acepta
  `workspace: false` y `mode: false`; `webProvider` y `approvalComponent` ya son componibles). El
  mayor punto de diseño es **CH1** (sesiones sin workspace en la sidebar).
- **Riesgos.**
  - Que `web.fetch: "allow"` permita leer servicios locales en `127.0.0.1`/LAN si el usuario corre
    Rorqual en una red interna (SSRF por inyección de prompt).
  - Que la proliferación de perfiles sembrados confunda si no se mantiene clara la matriz `minimal`
    / `chat` / `dev` / `a2ui` / `creator`.
  - Que sin `web_search`, el perfil `chat` con solo `http_fetch` se perciba limitado para preguntas
    abiertas de actualidad.

## 8. Relación

- [`web-search.md`](web-search.md) — propuesta hermana para dotar de búsqueda web a todos los
  perfiles.
- [`red-extensiones.md`](red-extensiones.md) — política de red de `web`, allowlist opcional y
  aprobación por llamada.
- [`contexto.md`](contexto.md) — compactación, memoria y recuperación de contexto.
- [`../a2ui/ui-generativa.md`](../a2ui/ui-generativa.md) — composición `web-a2ui` y uso de
  superficies.
- [`../confianza.md`](../confianza.md) — frontera de confianza, contención y aprobaciones.
