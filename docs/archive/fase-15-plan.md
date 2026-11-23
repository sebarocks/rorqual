# Plan de la Fase 15 — Skills conforme a Agent Skills (M24)

> **Histórico.** Fase cerrada: M24.1–M24.4 implementadas con **D228–D232** registradas en
> [`../development-log.md`](../development-log.md). Se conserva como registro de diseño y de las
> decisiones; el estado vigente está en el log, la forma de uso en
> [`../guia-uso.md`](../guia-uso.md#skills-instrucciones-bajo-demanda-m24) y la ficha de la mejora en
> [`../mejoras-pendientes.md`](../mejoras-pendientes.md). La deuda que abre la fase es **P31–P34**.

> **Nota de cierre.** El reparto aprobado se movió por dependencia técnica: raíces de usuario,
> `resolveUserDirectory`, el listado de recursos y la recarga entraron con M24.1–M24.2, y M24.3
> añadió `/skill` y los subagentes. Las desviaciones están registradas en el log antes de corregir
> este documento, que se conserva tal como se aprobó.

## Metadatos

| Campo        | Valor                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Comparación con DSH, pi, OpenCode, Kilo, Codex, Hermes y Autolith (`research/`, `comparativa-harnesses.md`), la especificación [Agent Skills](https://agentskills.io/specification.md) y la [guía de implementación de cliente](https://agentskills.io/client-implementation/adding-skills-support.md). La tabla de [`mejoras-pendientes.md`](../mejoras-pendientes.md#L88) ya marcaba ❌ en Skills desde octubre de 2026. |
| Estado       | **Histórico: implementada (M24.1–M24.4).** El plan se aprobó con 1137 tests y `verify` en 0; al cerrar, la suite tiene **1195** y `verify` sigue en 0.                                                                                                                                                                                                                                           |
| Decisión     | **Adoptar el estándar Agent Skills como contrato**, no inventar un formato propio. Rorqual ofrece el formato como cliente: descubre, divulga y activa skills de otros clientes sin conversión.                                                                                                                                                                                                                             |
| Decisiones   | **D228–D232** se registran al aprobar el plan; **P31–P34** como deuda nueva. Nada entra en `development-log.md` hasta la primera entrega.                                                                                                                                                                                                                                                                                  |
| Estrategia   | **Núcleo conforme primero, superficies después.** Descubrimiento, frontmatter, catálogo y tool de carga en M24.1; raíces de usuario y recursos en M24.2; superficies y subagentes en M24.3; conformidad y cierre en M24.4.                                                                                                                                                                                                 |
| Verificación | `deno task verify` completo (Deno y Node, contratos 26/27/26, modos 20/20/20), tests nuevos de parser, descubrimiento, catálogo, tool y compactación, y validación de la skill de ejemplo con `skills-ref validate`.                                                                                                                                                                                                       |
| Deuda        | **P31** recarga en caliente (watcher). **P32** confianza de proyecto y `kind: "skill.load"`. **P33** protección del cuerpo al estilo Kilo. **P34** providers remotos, empaquetados y ejecución de scripts.                                                                                                                                                                                                                 |

## 1. Punto de partida

Rorqual no tiene Skills. Tampoco es un hueco accidental: M8 implementó instrucciones
(`AGENTS.md`/`CLAUDE.md`) y M12.3 implementó exposición diferida de tools, y Skills quedó fuera de
las dos. La comparación lo registra como uno de los tres huecos que comparten los cuatro harnesses
de referencia —skills, ejecución de código del modelo y SDK publicado— y que Rorqual no cubre
([`mejoras-pendientes.md`](../mejoras-pendientes.md#L88), [§2](../mejoras-pendientes.md#L103)), pero
no tiene ficha `M`, ni preguntas `Q`, ni deuda `P`: el diagnóstico existe y la decisión no.

Lo que **sí** existe y este plan reutiliza:

| Pieza                                                    | Dónde                                                                                                                                                            | Qué aporta                                                                                           |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Descubrimiento por puerto, con presupuesto y falla suave | [`instructions.ts#L46`](../../rorqual/src/capabilities/instructions.ts#L46) (184 líneas)                                                                         | Es el molde exacto del componente: `inject: ["prompt"]`, puerto opcional, `undefined` si no hay nada |
| `readDir` en el puerto de filesystem                     | [`fs-local.ts#L55`](../../rorqual/src/capabilities/fs-local.ts#L55)                                                                                              | Escaneo sin contratos nuevos                                                                         |
| Secciones de prompt con orden central                    | [`prompt.ts#L25`](../../rorqual/src/prompt.ts#L25)                                                                                                               | Basta una entrada `SKILLS` y una sección etiquetada                                                  |
| Persistencia y replay del prompt                         | [`prompt.ts#L152`](../../rorqual/src/capabilities/prompt.ts#L152), D127                                                                                          | El catálogo queda durable sin tocar el formato de sesión                                             |
| Re-ensamblado por paso                                   | [`agent.ts#L65`](../../rorqual/src/agent.ts#L65), [`agent.ts#L72`](../../rorqual/src/agent.ts#L72)                                                               | `text: () => render()` se reevalúa en cada paso; el refresco del catálogo es gratis                  |
| Exclusión de `system` en la compactación                 | [`compaction.ts:17`](../../rorqual/src/compaction.ts#L17)                                                                                                        | El catálogo sobrevive a la compactación sin reglas nuevas                                            |
| Exposición diferida de tools                             | [`tool-search.ts#L23`](../../rorqual/src/capabilities/tool-search.ts#L23)                                                                                        | Precedente de un componente que registra tools por sesión                                            |
| Composición y opciones de perfil                         | [`composition.ts#L71`](../../rorqual/src/composition.ts#L71), [`#L182`](../../rorqual/src/composition.ts#L182), [`#L395`](../../rorqual/src/composition.ts#L395) | Montaje y validación de opciones por composición                                                     |
| Home y raíz global                                       | [`home.ts#L67`](../../rorqual/src/home.ts#L67)                                                                                                                   | El precedente del `AGENTS.md` global                                                                 |
| Comandos y arranque de turno                             | [`commands.ts#L57`](../../rorqual/src/commands.ts#L57), [`contracts.ts#L1855`](../../rorqual/src/contracts.ts#L1855)                                             | `/skills` y `/skill <nombre>` sin costuras nuevas                                                    |

**Lo que no se toca:** Stroma, el formato de sesión (sigue en v6), el contrato de plataforma, las
cero dependencias de runtime y `check:no-host`. Una skill es **dato**: texto que entra en el prompt
y en un tool result, nunca código que el harness ejecute.

## 2. Objetivo y límites

**Objetivo.** Que un proyecto o una persona pueda dejar una skill en disco, con el formato Agent
Skills, y que Rorqual la descubra, la anuncie al modelo en una sección del prompt, la cargue bajo
demanda con un tool y la deje operar dentro de la sesión, sin que el catálogo crezca sin control y
sin que la skill pueda ampliar los permisos de la sesión.

**Límites.**

- El formato es el del estándar: directorio `<nombre>/SKILL.md`, frontmatter YAML, cuerpo Markdown,
  referencias relativas a la raíz de la skill. No hay extensiones propietarias de Rorqual.
- La conformidad es de **cliente**, no de distribución: Rorqual no publica skills ni un registro.
- No hay dependencias nuevas. El parser de frontmatter es un subconjunto documentado, escrito a
  mano.
- No hay cambios de formato de sesión ni de plataforma. El descubrimiento va por
  `LocalFileSystemPort`, así que no aparece ningún host en el núcleo.
- No hay watcher ni recarga automática (P31). El catálogo se refresca cuando un componente lo pide o
  cuando la persona invoca `/skills reload`; el cuerpo se relee en cada activación.
- No hay gate de confianza en el descubrimiento (P32). Las skills del proyecto se cargan como se
  carga hoy `AGENTS.md`; lo que decide es la aprobación de los efectos, no el origen del texto.
- `allowed-tools` se **acepta y se ignora como autoridad** (ver §5.4). Es la única desviación
  deliberada del estándar y cae sobre un campo que el propio estándar marca como experimental.
- No hay ejecución de scripts de la skill por fuera de `run_command` y su allowlist (§5.6).

## 3. La decisión

### 3.1 Una capacidad del núcleo, no un artefacto

Skills es una **capacidad de contexto**, como `instructions`: un componente que inyecta `prompt`,
opcionalmente `tools`, y lee por un puerto que el despliegue entrega. No es una extensión de perfil
por tres razones:

1. Las extensiones son despliegue aprobado por hash; una skill del workspace no se aprueba, se lee.
2. Una extensión es un módulo ESM; una skill es texto y recursos. Envolver la segunda en la primera
   obliga a escribir código por cada skill.
3. La directriz plugin-first pide que el contrato, el formato y el punto de enforcement queden en el
   núcleo, y que la política y el backend sean reemplazables. Aquí el backend es el puerto de
   filesystem y la política es la composición.

Un provider de skills empaquetadas o remotas es posible más adelante (P34): el servicio publica una
lista y un `get`, y nada del consumidor asume que vino del disco.

### 3.2 El contrato es el estándar, y se cumple con indulgencia

El estándar define el formato; la guía de implementación define cómo ser buen cliente. Se adoptan
sus reglas operativas:

- **Descubrir** `SKILL.md` en subdirectorios, parando en el primer directorio que lo contiene, con
  tope de profundidad.
- **Parsear** tolerando lo que el mundo real escribe: YAML con dos puntos sin comillas en la
  descripción, BOM, CRLF, escalares en bloque, `metadata` anidado.
- **Fallar suave**: una skill malformada se omite con un diagnóstico; nunca rompe el arranque de la
  sesión ni la carga de las demás.
- **Divulgar** sólo `name` y `description`; el cuerpo nunca entra en el catálogo.
- **Activar** con un tool dedicado y envoltura estructurada, devolviendo la raíz de la skill para
  resolver rutas relativas y la lista de recursos sin leerlos.
- **No anunciar** nada si no hay skills.

### 3.3 Divulgación progresiva

| Nivel         | Qué se carga                                            | Cuándo                                                     | Coste                           |
| ------------- | ------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------- |
| Catálogo      | `name` + `description` de cada skill                    | Al montar la sesión, en la sección `skills`                | ~50–100 tokens por skill        |
| Instrucciones | Cuerpo completo de `SKILL.md`                           | Cuando el modelo llama a `load_skill` o la persona lo pide | <5.000 tokens recomendados      |
| Recursos      | Lista de archivos de la raíz de la skill, sin contenido | Con las instrucciones                                      | Una línea por archivo, con tope |

El catálogo vive en una **sección del prompt**, no en un mensaje durable de usuario. Es una ventaja
del diseño de Rorqual y no un atajo: la sección se apoda como parche `system` (D127), el replay la
reconstruye, la compactación no la toca ([`compaction.ts:17`](../../rorqual/src/compaction.ts#L17))
y `prepare()` la re-renderiza en cada paso. DSH necesita un mensaje `<system-reminder>` con digest y
reemplazos porque su prompt es un string único; aquí no hace falta.

### 3.4 Raíces y precedencia

**Proyecto** (desde el workspace hacia arriba):

1. `<dir>/.rorqual/skills`
2. `<dir>/.agents/skills`

**Usuario:**

3. `<home>/skills` (`~/.rorqual/skills`, o `RORQUAL_HOME`)
4. `<user>/.agents/skills`

**Precedencia:** proyecto gana a usuario; dentro del proyecto, el directorio más cercano al
workspace gana al ancestro; a igual nivel, `.rorqual` gana a `.agents`. Gana el primero y cada
colisión deja un diagnóstico. La razón de este orden está en el corpus: la convención cross-client
es `.agents/skills` (pi, OpenCode, Codex, DSH), el directorio propio es el que el cliente controla,
y el recorrido de ancestros con frontera en la raíz del proyecto es el patrón de pi, Codex y DSH
para monorepos.

**Frontera del proyecto.** El recorrido sube hasta el primer ancestro que contiene `.git` (archivo o
directorio: los worktrees usan archivo), y para ahí, incluido. Si no hay `.git`, se escanea **sólo
el workspace**: no se sube a la raíz del filesystem como sí hace `instructions`. Subir a `/` en una
máquina compartida descubre skills ajenas al proyecto y es una superficie que nadie declaró.

**Escaneo.** Cada raíz se lee con `readDir`; un directorio que contiene `SKILL.md` es una skill y no
se desciende más; se desciende como máximo 2 niveles por debajo de la raíz para tolerar el layout
por categorías (`skills/<categoría>/<nombre>/SKILL.md`, el de Hermes) sin recorrer árboles enteros
ni seguir en `node_modules`/`.git`. Los nombres que empiezan por `.` se omiten.

### 3.5 Identidad y precedencia de nombres

- El **id** de la skill es el **nombre del directorio**, y **es también el nombre que se anuncia y
  el que acepta el tool**. Es lo que el estándar exige que coincida con `name`, lo que OpenCode y
  Codex usan como clave y lo que hace segura la resolución de rutas.
- El `name` del frontmatter se valida pero **no direcciona**: si falta o no coincide con el
  directorio, se deja un diagnóstico y el id manda. La alternativa —anunciar el del frontmatter y
  aceptar ambos en el tool— crea una tabla de alias, un estado que el replay no reconstruye y una
  ambigüedad cuando dos directorios declaran el mismo `name`.
- El id debe cumplir `^[a-z0-9]+(?:-[a-z0-9]+)*$`. Un id que no cumple se omite con diagnóstico: es
  la clave de direccionamiento y de la ruta, y no se negocia.
- `description` vacía o ausente omite la skill: sin descripción no hay enrutamiento posible. Es la
  única omisión dura junto con el YAML ilegible.

### 3.6 Activación

Un tool `load_skill` con `{ name }`, `exposure: "direct"`, `authority: "seam"` y **sin aprobación**:

- `seam` porque el cuerpo es puro sobre su entrada: lee un archivo por el puerto y no muta el
  registro ni el árbol de la sesión. Eso permite que un subagente lo herede sin saltarse política
  ninguna, al contrario de lo que pasa con `fs` (D198).
- Sin aprobación porque leer no es una operación: `read_file` tampoco la pide
  ([`fs.ts#L414`](../../rorqual/src/capabilities/fs.ts#L414)), y pedirla convertiría cada skill en
  un diálogo. Los efectos que la skill ordene siguen pasando por sus propias puertas.
- Relee el archivo en cada activación: una edición del cuerpo se ve en la llamada siguiente sin
  recargar nada.

La envoltura del resultado es parte del contrato, no del estilo:

```text
<skill_content name="pdf-processing">
<skill_resources>
Base directory for this skill: /home/ana/.agents/skills/pdf-processing
Resolve relative paths mentioned by this skill against the base directory.
<file>scripts/extract.py</file>
<file>references/formats.md</file>
</skill_resources>
<skill_instructions>
(cuerpo de SKILL.md, sin frontmatter)
</skill_instructions>
</skill_content>
```

Los recursos se listan, no se leen: se enumeran los archivos de primer nivel de la raíz (incluidos
`scripts/`, `references/` y `assets/`), ordenados y con tope de 32, con una nota cuando se trunca.

### 3.7 Confianza

No hay gate en el descubrimiento. Es una decisión, no una omisión:

- El corpus está partido. pi exige confianza para `.pi/skills` y `.agents/skills` del proyecto y en
  cambio carga `AGENTS.md` siempre
  ([`security.md:35`](../../research/pi/packages/coding-agent/docs/security.md#L35)); OpenCode no
  tiene confianza de proyecto y en su lugar **pide permiso al activar** con efecto por defecto `ask`
  ([`permission.ts:74`](../../research/opencode/packages/core/src/permission.ts#L74)); Codex
  mantiene la raíz de una capa de proyecto **deshabilitada** por falta de confianza
  ([`host_roots_tests.rs:245`](../../research/codex/codex-rs/ext/skills/src/host_roots_tests.rs#L245));
  DSH y Hermes no gatean.
- Rorqual no tiene hoy un concepto de «workspace confiable»: la confianza se expresa con
  `ExecutionMode`, contención y aprobación ([`confianza.md`](../confianza.md)). Inventar un gate
  sólo para skills, y no para `AGENTS.md`, sería incoherente y además inútil: descubrir una skill no
  ejecuta nada.
- La invariante que sí se sostiene: **una skill no puede ampliar permisos**. `allowed-tools` se
  ignora como autoridad; la política de la sesión y las reglas del workspace no cambian por cargar
  una skill.

P32 deja la palanca para cuando exista una noción de confianza: un `skills.requireTrust` de
composición o un `kind: "skill.load"` en la tabla de política, que ya soporta clases de operación
nuevas sin tocar el contrato.

### 3.8 Compactación

- El **catálogo** está protegido por construcción: sección `system`, excluida del corte.
- El **cuerpo** es un tool result normal y puede quedar resumido. Se acepta y se mitiga, en lugar de
  protegerlo:
  1. la sección del catálogo incluye la instrucción de recargar si las instrucciones ya no están en
     contexto;
  2. la plantilla de resumen gana una sección `## Loaded Skills` con las skills activadas antes del
     corte ([`compaction.ts#L132`](../../rorqual/src/compaction.ts#L132)). Los nombres se extraen de
     los `<skill_content name="…">` que hay en el rango resumido: no hay estado nuevo de sesión ni
     un campo nuevo en el `.jsonl`;
  3. el tool es barato e idempotente: recargar es la respuesta.
- No se deduplica la activación: si el modelo o la persona cargan dos veces la misma skill, se
  inyecta dos veces. Es lo que hacen DSH y pi, y evita estado de sesión que el replay no
  reconstruye.
- Kilo protege la salida del tool `skill` del podado
  ([`compaction.ts:43`](../../research/kilocode/packages/opencode/src/session/compaction.ts#L43)) y
  Hermes deja un marcador de recarga con una regla de seguridad
  ([`context_compressor_tail.py:197`](../../research/hermes-agent/agent/context_compressor_tail.py#L197)).
  Rorqual toma la idea del marcador (el `## Loaded Skills` del resumen) y deja la protección literal
  como P33: choca con el corte único y no se paga antes de ver degradación.

### 3.9 Superficies

- **CLI:** `/skills` lista el catálogo con sus diagnósticos, y `/skills reload` vuelve a descubrir y
  a ensamblar el catálogo sin reiniciar la sesión (la recarga existe desde M24.2; lo que falta es el
  watcher, P31). `/skill <nombre> [instrucciones]` carga el cuerpo y arranca un turno con las
  instrucciones del usuario al final, con el mismo chequeo de sesión inactiva que `/compact`
  ([`core-commands.ts#L110`](../../rorqual/src/core-commands.ts#L110)). La sintaxis es con espacio y
  no `/skill:<nombre>` porque el resolvedor de comandos separa por el primer token; no se toca el
  resolvedor.
- **Web:** nada. El cliente no tiene comandos y el catálogo ya llega por el prompt.
- **ACP:** nada. D186 descartó `available_commands_update`; el modelo carga skills con la tool, que
  es el camino que importa en un editor.

## 4. Contratos propuestos

### 4.1 Opciones del componente

```ts
export interface SkillsOptions {
  /** Puerto de filesystem del host. Sin él no hay descubrimiento ni sección. */
  readonly fileSystem?: LocalFileSystemPort
  /** Directorios de proyecto, relativos a cada ancestro del workspace. Por defecto los dos de §3.4. */
  readonly projectDirs?: readonly string[]
  /** Raíces absolutas de usuario, en orden. El despliegue las resuelve; el harness no inventa rutas. */
  readonly userRoots?: readonly string[]
  /** Frontera del recorrido de ancestros. Por defecto `true`: para en la raíz del proyecto. */
  readonly stopAtProjectRoot?: boolean
  /** Skills que se anuncian como máximo. Por defecto 64. */
  readonly maxSkills?: number
  /** Tope del catálogo en bytes, con truncado determinista. Por defecto 16 KiB. */
  readonly maxBytes?: number
  /** Caracteres de `description` en el catálogo, con recorte. Por defecto 500 (mínimo 3). */
  readonly descriptionChars?: number
  /** Tope del cuerpo de un `SKILL.md`, en bytes. Por defecto 256 KiB. */
  readonly maxFileBytes?: number
}
```

Las opciones se validan al construir el componente (D88), no al montarlo. `userRoots` es del
despliegue y **no** del perfil: el perfil no puede inventar rutas del host (D117).

### 4.2 Servicio `skills`

Servicio de sólo lectura, publicado por el mismo componente cuando hay puerto y catálogo:

```ts
export interface SkillsService {
  /** Catálogo vigente, ya ordenado y filtrado por presupuesto. */
  list(): readonly SkillSummary[]
  /** Cuerpo completo y recursos de una skill, releídos del disco; `undefined` si ya no está. */
  get(name: string): Promise<SkillDefinition | undefined>
  /** Diagnósticos de la última observación: archivos omitidos, colisiones, recortes. */
  diagnostics(): readonly SkillDiagnostic[]
}
```

`list()` es lo que consumen la sección, el tool y `/skills`; `diagnostics()` es lo que se muestra
sin ensuciar el prompt. El servicio no promete frescura: es una foto del montaje o de la última
recarga explícita (P31).

### 4.3 Tool `load_skill`

- Entrada: `{ name: string }`, `additionalProperties: false`.
- Nombre desconocido: `HarnessError(NOT_FOUND)` con el nombre pedido y una lista acotada de los
  disponibles; es lo que evita la alucinación de nombres.
- Cuerpo mayor que `maxFileBytes` (256 KiB): `HarnessError(TOO_LARGE)` con el límite.
- Resultado: texto con la envoltura de §3.6. La tool devuelve **texto**, no JSON, porque el cuerpo
  es el payload y el modelo no gana nada con un campo de más.

### 4.4 Parser de frontmatter

`skills-frontmatter.ts`, sin dependencias. Acepta:

- BOM opcional y CRLF.
- Apertura `---` en la primera línea (tras BOM) y cierre en una línea que sea exactamente `---`.
- Líneas `clave: valor` en la columna 0. La **primera** aparición de `:` separa clave y valor; el
  resto es valor. Esto acepta `description: Use this skill when: the user asks about PDFs`, que es
  el caso real que rompe a los parsers estrictos y que la guía recomienda tolerar.
- Escalares sin comillas, entre comillas simples o dobles (con `\\` y `\"`), y bloques `|` y `>` con
  líneas indentadas.
- Un mapa anidado, sólo bajo `metadata`, con dos espacios de sangría y valores escalares. El
  estándar pide un mapa de string a string; números y booleanos se convierten a string.
- Claves desconocidas: se **ignoran** y no entran en el modelo. El frontmatter abierto queda del
  lado del archivo, no del contrato, como en DSH.

Campos del contrato: `name`, `description`, `license`, `compatibility`, `metadata`, `allowed-tools`.
Se validan longitudes del estándar (nombre ≤64 y regex de §3.5, descripción 1–1024, compatibilidad
≤500). Un exceso **no** omite la skill: se recorta con diagnóstico. El `name` no se usa para
direccionar ni para anunciar —la clave es el directorio (§3.5)—, así que un `name` largo, ausente o
distinto sólo produce un diagnóstico.

Lo que **no** acepta, y se documenta como subconjunto: anclas y alias (`&`/`*`), etiquetas, JSON
inline, listas de primer nivel y cualquier YAML que dependa de indentación más allá de `metadata`.
Ninguno de esos casos aparece en las skills publicadas ni en el corpus.

### 4.5 Sección `skills`

Entrada nueva en `PROMPT_ORDERS`, entre instrucciones y extensiones:

```ts
INSTRUCTIONS: 100,
SKILLS: 200,
EXTENSION: 1000,
```

Cuerpo de la sección (el servicio la envuelve en `<skills>`):

```text
Skills provide specialized instructions for specific tasks. When a task matches a skill's
description, load it with the `load_skill` tool before acting. If a skill's instructions are no
longer in the conversation, load it again.

<available_skills>
  <skill>
    <name>pdf-processing</name>
    <description>Extract PDF text, fill forms, merge files. Use when handling PDFs.</description>
  </skill>
</available_skills>
```

Reglas de render:

- Sin skills no hay sección (misma falla suave que `instructions`).
- `name` y `description` se escapan para XML (`&`, `<`, `>`); la descripción se recorta a
  `descriptionChars` con `…`.
- Si el presupuesto de bytes se agota, se incluyen las skills en orden hasta el tope y una línea
  final dice cuántas quedaron fuera. No se trunca a mitad de una entrada.
- No se incluye `<location>`: el directorio base viaja en el resultado del tool. Menos rutas del
  host en el prompt y nada que el modelo tenga que resolver antes de activar.

### 4.6 Diagnósticos

`SkillDiagnostic = { level: "warn" | "info"; path: string; message: string }`. Se acumulan en el
servicio y se muestran en `/skills`; opcionalmente se emiten por `events` si la sesión lo monta. No
entran en el prompt: un catálogo con avisos gasta contexto en algo que el modelo no puede arreglar.

## 5. Puntos de integración

### 5.1 Código nuevo

| Archivo                                          | Qué hace                                                                         | Líneas estimadas |
| ------------------------------------------------ | -------------------------------------------------------------------------------- | ---------------- |
| `rorqual/src/capabilities/skills-frontmatter.ts` | Delimitadores, escalares, bloques, `metadata`, validación y diagnósticos         | ~230             |
| `rorqual/src/capabilities/skills.ts`             | Opciones, descubrimiento, raíces y precedencia, sección, servicio, tool, recarga | ~320             |

### 5.2 Código existente

| Archivo                                                   | Cambio                                                                                                            |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [`prompt.ts`](../../rorqual/src/prompt.ts#L25)            | Entrada `SKILLS: 200` en `PROMPT_ORDERS`                                                                          |
| [`composition.ts`](../../rorqual/src/composition.ts#L71)  | Nodo `skills` en `defaultNodes`, con `skills: false` para omitir                                                  |
| [`composition.ts`](../../rorqual/src/composition.ts#L182) | `CAPABILITY_KEYS.skills = ["maxSkills", "descriptionChars", "maxBytes", "maxFileBytes"]`                          |
| [`composition.ts`](../../rorqual/src/composition.ts#L395) | `"skills"` en el conjunto `mounted` y en las opciones de `capabilities`/`creator`/`delegating`                    |
| [`home.ts`](../../rorqual/src/home.ts#L67)                | `HomeLayout.skills = <home>/skills` y `resolveUserDirectory()` para `~/.agents/skills`                            |
| [`mod.ts`](../../rorqual/mod.ts#L187)                     | Exportar `skillsComponent`, `SkillsOptions`, `SkillsService`, tipos de resumen y diagnóstico                      |
| [`core-commands.ts`](../../rorqual/src/core-commands.ts)  | `/skills` y `/skill`                                                                                              |
| [`compaction.ts`](../../rorqual/src/compaction.ts#L132)   | Sección `## Loaded Skills` en `SUMMARY_TEMPLATE`                                                                  |
| `hosts/{deno,node,bun}/src/root.ts`                       | Construir `skills` con el puerto del host y las raíces de usuario, y pasarlo a las cuatro entradas de composición |

`defaultNodes` es el sitio correcto del nodo: lo heredan `default`, `capabilities`, `delegating` y
`creator`, igual que `instructions`. El componente publica la sección **y** registra el tool; no se
separan, porque un catálogo que anuncia una tool inexistente es peor que no tener catálogo.

### 5.3 Subagentes

Los presets `explore` y `work` montan `shared()` con `instructions` y su propio `fs`
([`composition.ts#L295`](../../rorqual/src/composition.ts#L295)). M24.3 añade `skillsComponent` a
`shared()` con las mismas opciones. El tool es `seam`, así que también se hereda; el catálogo del
hijo se descubre con el mismo workspace y las mismas raíces, que es lo que se quiere: el subagente
trabaja con el mismo material que el padre.

### 5.4 `allowed-tools`

Se **parsea, se conserva en el resumen y no se aplica**. Razones:

- Es experimental en el estándar y no hay dos clientes que lo interpreten igual.
- Aplicarlo sería una exención de aprobación decidida por el contenido de un archivo del workspace:
  exactamente el fallo abierto que D167 prohíbe a un perfil y que el modelo de extensiones evita con
  la tarjeta por hash.
- El campo no es necesario para cumplir el estándar: es opcional y su semántica es «pre-aprobado»,
  no «obligatorio».

Se documenta en la guía y se expone en `/skills` como dato informativo, con la nota de que no cambia
la política. Si algún día se quiere honrar, el camino es la tabla de política de la composición (una
clase `skill.tools`), nunca una exención automática.

### 5.5 Portabilidad

- Sólo `LocalFileSystemPort`, `PathStyle` y `PromptService`: nada de host en `rorqual/src`.
- `deno task check:no-host` sigue en verde; el componente se añade a la lista de archivos que se
  exportan desde `mod.ts` y a la suite del contrato de plataforma no le toca nada.
- El puerto es opcional: una composición sin `fileSystem` sigue siendo válida y no aporta sección.

### 5.6 Scripts de una skill

El estándar espera que el agente ejecute comandos relativos al directorio de la skill. En Rorqual
eso pasa por `run_command`, que exige un `cwd` dentro de `cwdRoots` y una allowlist de nombres
exactos ([`shell.ts#L227`](../../rorqual/src/capabilities/shell.ts#L227),
[`shell.ts#L303`](../../rorqual/src/capabilities/shell.ts#L303)). Consecuencias, documentadas:

- Una skill del workspace con un intérprete en la allowlist funciona.
- Una skill de usuario con scripts **no** puede ejecutarse: su `cwd` está fuera de los roots.
- El campo `compatibility` del estándar es el sitio correcto para declararlo, y la guía lo explica
  así. No se inventa un runtime (P34).

### 5.7 Documentación a tocar

La poda documental es parte de las entregas, no un «después»:

| Documento                                           | Cambio                                                                                                                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`README.md`](../../README.md)                      | Un bullet en Características y la mención del smoke de skills; el conteo de tests se actualiza al cerrar                                                                        |
| [`guia-uso.md`](../guia-uso.md)                     | Sección «Skills» tras «Contexto: prompt, instrucciones, tokens y compactación» (L678): ejemplo de `SKILL.md`, raíces, `/skills`, `/skill`, límites de scripts y `allowed-tools` |
| [`mejoras-pendientes.md`](../mejoras-pendientes.md) | Fila de la tabla de ❌ a «M24 en curso»; ficha M24 con Q18–Q21 y las respuestas; P31–P34 en la deuda; corregir el párrafo de §2 que dice que Rorqual sigue fuera en skills      |
| [`development-log.md`](../development-log.md)       | Entrada por entrega y D228–D232 al cerrar la fase                                                                                                                               |
| [`docs/README.md`](../README.md)                    | La fila del plan mientras está en `mejoras/`, y su paso a la lista de históricos al archivar; rango de `D` al día                                                               |
| [`confianza.md`](../confianza.md)                   | Una línea en §2: una skill es texto inerte, no se aprueba al descubrirla, y sus efectos pasan por la aprobación de siempre                                                      |
| [`modelo-extensiones.md`](../modelo-extensiones.md) | Una nota de que una skill **no** es un artefacto de perfil, con enlace a la guía                                                                                                |
| [`examples/README.md`](../../examples/README.md)    | La skill de ejemplo y el smoke que la carga                                                                                                                                     |
| [`platforms/README.md`](../../platforms/README.md)  | Sin cambios: no hay capacidades nuevas de plataforma ni de puerto                                                                                                               |

## 6. Entregas

| Entrega                          | Contenido                                                                                                                                                                                      | Depende de  | Tamaño  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------- |
| **M24.1 — Núcleo**               | `skills-frontmatter.ts`, descubrimiento con raíces y precedencia, sección `skills`, servicio, tool `load_skill`, nodo en `defaultNodes`, opciones de perfil, hosts, tests, bullet en el README | —           | Pequeña |
| **M24.2 — Usuario y recursos**   | `resolveUserDirectory`, raíces de usuario, listado de recursos, diagnósticos en `/skills`, recarga explícita                                                                                   | M24.1       | Pequeña |
| **M24.3 — Superficies**          | `/skill <nombre> [instrucciones]`, `skillsComponent` en los presets de subagente, decisión web/ACP registrada                                                                                  | M24.2       | Pequeña |
| **M24.4 — Conformidad y cierre** | Skill de ejemplo validada con `skills-ref`, anexo de conformidad en la guía, actualización de `mejoras-pendientes` y `development-log`, mudanza del plan a `archive/`                          | M24.1–M24.3 | Pequeña |

El orden no es negociable: la tool sin descubrimiento no tiene qué cargar, y las superficies sin
servicio duplican lógica.

**Presupuesto orientativo:** ~550 líneas de producción en M24.1 (230 parser + 320 componente), ~200
en M24.2–M24.3 (comandos, raíces de usuario, recursos) y ~450 de tests. Sigue siendo una fase
**Pequeña** en la escala del backlog, cerca del techo.

## 7. Pruebas previstas

**Frontmatter**

- Frontmatter mínimo (`name` + `description`) y con todos los campos opcionales.
- Comillas simples y dobles, escapes, bloques `|` y `>`, `metadata` anidado con números convertidos.
- Descripción con dos puntos sin comillas: se acepta y se conserva entera.
- BOM, CRLF, cierre ausente, apertura ausente, YAML basura: diagnóstico y omisión.
- `name` ausente → aviso y el id manda; `name` que no coincide con el directorio → aviso y el id
  manda; id no kebab → omisión con diagnóstico.
- `description` vacía o ausente → omisión; descripción de 2.000 caracteres → recorte con
  diagnóstico.

**Descubrimiento**

- Las cuatro raíces y su precedencia; proyecto sobre usuario; cercano sobre ancestro; `.rorqual`
  sobre `.agents`.
- Frontera en `.git` (directorio y archivo de worktree); sin `.git`, sólo el workspace.
- Parada en el primer `SKILL.md`; layout por categorías a dos niveles; `.git/` y `node_modules`
  ignorados; nombres con punto omitidos.
- Colisión de id: gana el primero y queda diagnóstico.
- Sin puerto: ni sección ni servicio ni tool.
- Puerto que lanza en `readDir`: falla suave, sin sección.

**Catálogo**

- La sección contiene `name` y `description` y **no** el cuerpo.
- Escapado de `&`, `<`, `>` en la descripción.
- Recorte por `descriptionChars` y por `maxBytes` con la línea de omitidas.
- Sin skills: el transcript no tiene la sección `skills` y `prepare()` no escribe un parche por
  ella.
- Orden: después de `project_context` y antes de las secciones de extensión.
- Replay: reabrir la sesión reproduce la sección y no la duplica.

**Tool**

- Carga con la envoltura, el directorio base y los recursos listados y no leídos.
- Nombre desconocido: `NOT_FOUND` con los disponibles; nombre vacío: `INVALID_INPUT`.
- Editar el cuerpo del archivo y volver a cargar devuelve el cuerpo nuevo sin recargar el catálogo.
- Archivo mayor que `maxFileBytes`: `TOO_LARGE`.
- La tool no pide aprobación y no aparece en la auditoría de `approval`.
- `authority: "seam"`: un subagente con la tool heredada la ejecuta sin saltarse política.

**Composición y perfil**

- `default`, `capabilities`, `delegating` y `creator` incluyen el nodo; `skills: false` lo omite.
- El perfil acepta `skills.maxSkills` y rechaza `skills.userRoots` y claves desconocidas.
- `--show` lista el nodo `skills` y su arista a `prompt`; no cambia ninguna otra arista.

**Compactación**

- La petición de resumen contiene `## Loaded Skills` y nombra la última skill activada.
- Compactar una sesión con una skill cargada deja la sección `skills` intacta y el cuerpo resumido.

**Portabilidad y suite**

- `deno task verify` en 0 en Deno y Node; contratos y modos sin cambios.
- `check:no-host` en verde con los archivos nuevos.
- Una skill de ejemplo en `examples/skills/` pasa `skills-ref validate` y se carga en un smoke real.

## 8. Decisiones (D228–D232)

- **D228 · Skills es una capacidad del núcleo conforme a Agent Skills.** Componente con puerto
  opcional, como `instructions`; el formato es el del estándar y no se extiende. No es un artefacto
  de perfil: una skill es dato, no código.
- **D229 · Raíces y precedencia.** Proyecto `.rorqual/skills` y `.agents/skills` desde el workspace
  hasta la raíz del proyecto (`.git`), luego usuario `<home>/skills` y `<user>/.agents/skills`.
  Proyecto gana a usuario, cercano a ancestro, gana el primero con diagnóstico.
- **D230 · Activación y permisos.** Catálogo en sección `skills` (orden 200) y tool `load_skill`
  `seam`, sin aprobación. El id es el nombre del directorio. `allowed-tools` se ignora como
  autoridad: ninguna skill amplía la política de la sesión.
- **D231 · Compactación.** El catálogo sobrevive por ser `system`; el cuerpo es un tool result y la
  plantilla de resumen gana `## Loaded Skills` con la instrucción de recargar. No se protege el
  cuerpo ni se deduplica la activación.
- **D232 · Superficies.** `/skills` y `/skill <nombre> [instrucciones]` en la CLI; web y ACP fuera
  de alcance porque el modelo ya carga con la tool y el transporte no gana nada.

## 9. Deuda (P31–P34)

- **P31 · Recarga en caliente.** Observar las raíces y refrescar el catálogo y la sección sin
  reiniciar. La recarga explícita (`/skills reload`) entra con M24.2; lo que queda en P31 es que el
  cambio se detecte solo. Requiere un puerto de observación que hoy no existe; el estándar lo
  recomienda y ningún harness del corpus lo resuelve igual.
- **P32 · Confianza de proyecto y activación aprobada.** Un `skills.requireTrust` de composición y/o
  un `kind: "skill.load"` en la tabla de política, para cuando exista una noción de workspace
  confiable. La invariante de D230 no cambia.
- **P33 · Protección del cuerpo en la compactación.** Exención por nombre de tool en el corte, al
  estilo de Kilo, si la evidencia muestra degradación a mitad de tarea.
- **P34 · Providers remotos, empaquetados y scripts.** Raíces por URL, skills empaquetadas como
  assets del despliegue y runtimes para los scripts de una skill. El servicio de §4.2 ya tiene la
  forma para admitirlos sin tocar el consumidor.

## 10. Riesgos y límites

- **El parser es el riesgo.** Un subconjunto propio puede rechazar YAML válido que otro cliente
  acepta. Mitigación: la gramática de §4.4 se elige por lo que hay en el mundo (dos puntos sin
  comillas, bloques, `metadata`), hay tests por cada forma y un diagnóstico siempre acompaña a la
  omisión. Si aparece un caso que el subconjunto no cubre, la salida no es crecer a un YAML
  completo: es documentar y decidir.
- **Inyección en el catálogo.** La descripción es texto de un archivo del workspace dentro del
  prompt. Mitigación: escapado XML y una instrucción que trata la skill como instrucciones, no como
  autoridad; los efectos siguen en aprobación.
- **Crecimiento del contexto.** 64 skills con descripciones de 500 caracteres son ~10k tokens.
  Mitigación: `maxSkills`, `maxBytes`, recorte y una línea de omitidas.
- **Barrido de rutas.** Subir a la raíz del filesystem descubre skills ajenas. Mitigación: frontera
  en `.git` y sólo el workspace sin marcador.
- **Enlaces simbólicos.** El puerto sigue enlaces y no expone `lstat`; una raíz enlazada puede
  escapar del árbol esperado. Se acepta en v1 y se documenta; la contención real es del backend.
- **Catálogo obsoleto.** Sin watcher, una skill nueva no aparece hasta recargar. Se documenta y se
  ofrece `/skills reload`.
- **Skill fantasma tras compactar.** El modelo puede creer que las instrucciones siguen. Mitigación:
  la instrucción de recarga y el `## Loaded Skills` del resumen; P33 si no alcanza.
- **Expectativa de scripts.** Quien traiga skills con `scripts/` desde otro cliente esperará que
  corran. `compatibility` y la guía lo declaran; P34 lo resuelve.
- **Deriva del estándar.** Agent Skills es joven y agrega campos. Mitigación: el contrato sólo tipa
  los seis campos de la especificación vigente y el resto se ignora; un campo nuevo no rompe nada.

## 11. No objetivos

- Watcher, recarga automática o HMR de skills (P31).
- Un gate de confianza de proyecto o aprobación de carga (P32).
- Protección del cuerpo frente a la compactación (P33).
- Raíces por URL, registro, mercado, skills empaquetadas o scripts con runtime propio (P34).
- `allowed-tools` como autoridad.
- Archivos planos `<nombre>.md` fuera de un directorio: no son el formato del estándar.
- Contextos bifurcados por skill (`context: fork`), argumentos declarados y `argument-hint`: no
  están en la especificación vigente y quedan fuera.
- Comandos de skills en el cliente web o en ACP.
- Creación o edición de skills desde el agente. El agente escribe archivos con `write_file`; una
  tool de autoría de skills no se justifica.
- Migración de sesiones: el formato no cambia.

## 12. Preguntas abiertas

Cuatro, con recomendación. Ninguna bloquea M24.1 salvo la primera, que se resuelve al escribir el
parser.

1. **¿`metadata` anidado entra en v1?** La recomendación es **sí**: el ejemplo del estándar lo usa y
   cuesta unas 40 líneas. Si se difiere, una skill con `metadata` se carga igual y el mapa se
   ignora.
2. **¿El catálogo incluye `<location>`?** La recomendación es **no**: el directorio base viaja en el
   resultado del tool, y así el prompt no lleva rutas del home.
3. **¿Se aceptan archivos planos `<nombre>.md` en la raíz?** La recomendación es **no** en v1: DSH y
   OpenCode los aceptan por legado, el estándar no los define y amplían la superficie de escaneo.
4. **¿La sintaxis es `/skill <nombre>` o `/skill:<nombre>`?** La recomendación es **con espacio**,
   que es lo que el resolvedor ya entiende sin tocarlo. pi y DSH usan dos puntos porque su consola
   resuelve el prefijo; Rorqual no necesita ese cambio.

## 13. Criterios de aceptación

M24 se considera cerrada cuando:

1. Una skill en `<workspace>/.agents/skills/<nombre>/SKILL.md` aparece en la sección `skills` de una
   sesión real, se carga con `load_skill` y el resultado trae cuerpo, directorio base y recursos.
2. Una skill en `<home>/skills` se descubre y se carga con la misma tool, y una skill del proyecto
   con el mismo id la tapa.
3. Un `SKILL.md` con frontmatter inválido, sin `description` o con id no kebab se omite con
   diagnóstico y no impide que las demás se carguen.
4. El catálogo no aparece si no hay skills, y sobrevive intacto a una compactación.
5. `load_skill` no pide aprobación, no amplía la política y `allowed-tools` no cambia ningún
   veredicto.
6. `/skills` lista el catálogo y sus diagnósticos; `/skill <nombre> unas instrucciones` arranca un
   turno con el cuerpo cargado y las instrucciones al final.
7. La suite pasa de 1137 a ≥1175 tests (unas cuarenta pruebas nuevas) y `deno task verify` está en 0
   en Deno y Node.
8. `deno task check:no-host` está en verde y no hay dependencias nuevas.
9. `examples/skills/` trae una skill de ejemplo que pasa `skills-ref validate` y un smoke la carga.
10. `README.md`, `guia-uso.md`, `mejoras-pendientes.md` y `development-log.md` reflejan el estado, y
    este plan se mueve a `docs/archive/` con su banner.

## 14. Anexo — Conformidad con Agent Skills

| Requisito del estándar                                  | Cómo lo cumple el plan                                                                                                                          | Nivel                   |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Directorio `<nombre>/SKILL.md`                          | Descubrimiento de §3.4; id = nombre del directorio (§3.5)                                                                                       | Obligatorio             |
| `name` ≤64, kebab, igual al directorio                  | Se valida; la discrepancia avisa y el id sigue siendo el directorio                                                                             | Obligatorio             |
| `description` 1–1024                                    | Requerida; vacía omite la skill; recorte con diagnóstico                                                                                        | Obligatorio             |
| `license`, `compatibility`, `metadata`, `allowed-tools` | Se parsean; sólo `metadata` se tipa; `allowed-tools` se ignora como autoridad                                                                   | Opcional / experimental |
| Cuerpo Markdown sin restricciones                       | Se devuelve tal cual, sin frontmatter                                                                                                           | Obligatorio             |
| Divulgación en tres niveles                             | Catálogo (prompt), cuerpo (tool), recursos (lista)                                                                                              | Recomendado             |
| Referencias relativas a la raíz                         | El resultado del tool incluye el directorio base                                                                                                | Obligatorio             |
| Catálogo con `name` y `description`                     | §4.5; XML escapado; sin cuerpos                                                                                                                 | Recomendado             |
| Instrucciones de comportamiento junto al catálogo       | Primer párrafo de la sección                                                                                                                    | Recomendado             |
| Omitir el catálogo y el tool si no hay skills           | El componente no publica sección ni registra la tool                                                                                            | Recomendado             |
| Validación indulgente con diagnósticos                  | §4.4 y §4.6                                                                                                                                     | Recomendado             |
| Activar por lectura de archivo o tool dedicada          | Tool `load_skill`                                                                                                                               | Elección del cliente    |
| Activación explícita de la persona                      | `/skill <nombre>`                                                                                                                               | Recomendado             |
| Envoltura estructurada y lista de recursos              | §3.6                                                                                                                                            | Recomendado             |
| Permisos: los recursos no deben disparar diálogos       | Ninguna lectura pide aprobación; pero `read_file` está confinado al workspace, así que los recursos de una skill de usuario no son legibles hoy | Parcial: P34            |
| Proteger el contenido de la compactación                | Catálogo protegido; cuerpo con marcador de recarga (§3.8)                                                                                       | Recomendado             |
| Deduplicar activaciones                                 | No se hace, deliberadamente                                                                                                                     | Opcional                |
| Subagente por skill                                     | Fuera de alcance                                                                                                                                | Opcional                |

**Desviación deliberada:** `allowed-tools` no exime de aprobación. Es un campo experimental del
estándar y aplicarlo sería una exención decidida por un archivo del workspace, contra D167. Se
documenta en la guía y en `/skills`.

**Limitación declarada:** los recursos de una skill de usuario quedan fuera de los roots de `fs`,
así que el modelo no puede leerlos con `read_file` aunque la skill los anuncie. No es una desviación
del formato, es una consecuencia de la contención de §5.6; se documenta y P34 la resuelve junto con
los scripts.

## 15. Anexo — Evidencia del corpus, por decisión

| Decisión                       | Precedente                                                                                                    | Diferencia                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Raíces y precedencia (§3.4)    | DSH rangos 100–600; Codex Repo > User > System > Admin; pi ancestros hasta la raíz del repo                   | Rorqual no tiene admin, system ni bundled: cuatro raíces y una sola regla de colisión |
| Escaneo que para en `SKILL.md` | OpenCode `skill-scan.ts`, profundidad 6                                                                       | Rorqual limita a 2 niveles bajo la raíz                                               |
| Parser indulgente              | La guía de cliente recomienda tolerar YAML inválido; DSH usa `yaml` por no crecer a un subconjunto            | Rorqual no puede añadir la dependencia: subconjunto documentado y diagnóstico         |
| Catálogo en sección de prompt  | Estándar lo propone como opción; DSH lo descarta porque su prompt es un string                                | Rorqual tiene secciones nombradas y persistidas (D127): sección, no mensaje           |
| Tool dedicada                  | DSH `skill`, OpenCode `skill`, Codex por fragmento de contexto                                                | Rorqual añade la raíz y los recursos al resultado, como DSH y OpenCode                |
| Sin gate de confianza          | Codex mantiene la raíz de un proyecto deshabilitado; DSH y Hermes no gatean; OpenCode pide permiso al activar | Rorqual no tiene noción de workspace confiable todavía (P32)                          |
| Compactación                   | Kilo protege la tool; Hermes deja marcador de recarga; Codex re-deriva el contexto                            | Rorqual protege el catálogo por diseño y deja marcador en el resumen (P33)            |
| Superficie CLI                 | pi y DSH usan `/skill:<nombre>`; Hermes usa un tool `skill_view`                                              | Rorqual usa `/skill <nombre>` para no tocar el resolvedor                             |
