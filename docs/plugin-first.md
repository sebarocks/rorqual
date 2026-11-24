# Directriz plugin-first

## Metadatos

| Campo        | Valor                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado       | **Vigente (D131).** Norma de arquitectura para capacidades nuevas y para la revisión de las existentes                                                             |
| Origen       | Estrategia de la etapa 4 (D127–D129), contraste con DSH y requisito del despliegue de extensiones (M14, M16)                                                       |
| Ámbito       | `@rorqual/harness`, plataformas, ejemplos y composiciones                                                                                                          |
| Verificación | Checklist de §7 en la revisión de cada entrega                                                                                                                     |
| Deuda        | **P14**: descomposición plugin-first de `fs` (M10) y revisión de `shell` y `web`. Planificada en [`fase-17-plan.md`](fase-17-plan.md) con las decisiones D240–D261 |

## 1. Por qué

Rorqual no se diferencia por tener un harness cerrado, sino por permitir que la composición cambie
sin recompilar el núcleo: esa es la propiedad que hace posible el despliegue de extensiones (M14,
M16) y la personalización por despliegue. DSH demuestra que una capacidad se puede repartir en
**contrato**, **backend**, **política**, **tools** y **presentación** sin que el núcleo conozca el
filesystem: su paquete `core` no importa `fs`; el contrato vive en `@deepseek-ai/dsh-fs`, el backend
en `fs-local`/`fs-sandbox`, la política de lectura-antes-de-editar en `fs-observation-policy`, las
tools en `tool-fs` y la presentación en el mismo plugin de tools.

La etapa 4 ya adoptó esa estrategia: el prompt, los tokens y la compactación tienen contrato y log
en el núcleo, y la política/contenido en componentes pequeños (`promptComponent`,
`instructionsComponent`, `tokenMeterComponent`, `compactionComponent`). M10 no la siguió: concentró
en `fsProvider` la guarda, la autorización, el modo y la escritura, y dejó las tools como único
plugin real. La consecuencia es que hoy no se puede cambiar la política de un `fs` sin reemplazar la
capacidad entera, ni observar sus intenciones, ni sustituir el backend por uno remoto o atómico sin
tocar el mismo módulo.

**El despliegue de extensiones depende de esta directriz.** Un artefacto de perfil (M14, M16) puede
inyectar servicios y registrar tools, pero no puede reemplazar la política de una capacidad que la
lleva dentro. Si la guarda, la autorización o el modo están enterrados en el provider, la única
forma de cambiarlos es sustituir el provider completo, que es exactamente lo que la composición
debía evitar.

## 2. La regla

**El núcleo posee el contrato, el formato durable, el punto de enforcement y las invariantes. Los
plugins poseen la política, los backends, las tools, la presentación y la composición.**

| Pieza                                                        | Núcleo | Plugin |
| ------------------------------------------------------------ | :----: | :----: |
| Contrato del servicio y keys de `Services`                   |   ✅   |        |
| Identidades de target y versión (tipo opaco)                 |   ✅   |        |
| Formato `.jsonl`, replay, registros de auditoría             |   ✅   |        |
| Punto de enforcement de la mutación                          |   ✅   |        |
| Invariantes (atomicidad, no-clobber, límites, contención)    |   ✅   |        |
| Decisión de política (observación, autorización, contención) |        |   ✅   |
| Backend (local, sandbox, remoto)                             |        |   ✅   |
| Tools, esquemas y validación del input del modelo            |        |   ✅   |
| Prompt por tool y presentación (diff, tarjetas)              |        |   ✅   |
| Composición en código (entrypoint)                           |   ✅   |        |
| Perfil de despliegue (M13)                                   |        |   ✅   |

**La frontera no es «quién llama» sino «quién decide y quién garantiza».** El servicio garantiza que
la mutación pasa por la guarda, la autorización y la contención; el plugin decide qué significan. Un
plugin puede reemplazar la decisión, no saltarse el enforcement.

## 3. Qué vive en el núcleo

- **El contrato**: tipos de petición, resultado, error e identidad; keys de `Services`; eventos y
  hooks de la capacidad. El contrato no nombra ningún host ni ninguna plataforma.
- **El formato y el log**: el `.jsonl` append-only, los registros `operation` y `approval`, el
  replay y la compactación. Lo que decide contenido del prompt o cuándo compactar es un componente;
  lo que garantiza que el archivo sea legible y replayable es el núcleo.
- **El punto de enforcement**: la operación que muta pasa por el servicio y el servicio exige la
  intención (guarda), consulta el seam de autorización y aplica la contención antes de tocar el
  puerto. Una extensión que llame al servicio recibe las mismas invariantes.
- **Las invariantes**: escritura atómica, no-clobber, límites de tamaño, contención de ruta,
  aislamiento por sesión y fallo cerrado cuando falta la política.
- **El pipeline de tools**: registro, ejecución, hooks `tools.pre_execute`/`tools.post_execute` y el
  seam que convierte una decisión en autorización. El pipeline no conoce tools concretas.
- **La composición por defecto segura** (`defaultComposition` y las composiciones de los
  entrypoints), que monta la política estándar sin esconderla.

## 4. Qué vive en un plugin

- **La política**: observación de archivos (leer antes de editar), autorización (cuándo preguntar y
  con qué alcance), contención/sandbox (modo por llamada o por sesión), compactación y prompt. Cada
  política es un componente con su servicio o sus eventos, y se puede omitir o reemplazar.
- **El backend**: el puerto de filesystem, el runner de procesos, el cliente HTTP. Un backend
  sandbox o remoto se compone, no se hereda del núcleo.
- **Las tools**: lectura, escritura, edición, búsqueda y editores alternativos. La superficie del
  modelo es un componente; retirar el componente retira la tool (D87).
- **La presentación**: tarjetas de diff, prompt por tool, formato de resultados. El núcleo entrega
  los datos; el plugin decide cómo se ven.
- **La selección por despliegue**: el perfil (M13) elige entre composiciones registradas; no añade
  ni retira capacidades ni sustituye al código.

## 5. Decisión y enforcement

La distinción central del paradigma:

- **El servicio no decide la política; la consulta.** La capacidad pide la intención a un seam
  (servicio o waterfall) y el seam tiene una política montada por la composición. El default de la
  composición es la política segura; un despliegue que quiera otra cosa monta otro componente.
- **Sin política, falla cerrado.** Es la adaptación de Rorqual al paradigma: DSH deja el provider
  desnudo con mutaciones incondicionales y confía en que la composición monte la política; Rorqual
  no acepta ese default. La ausencia de política no autoriza.
- **Un llamador directo no puede saltarse el enforcement.** En DSH, una tool que llame a
  `ctx.fs.writeText` sin pasar por el waterfall de intención escribe sin guarda; la barrera real es
  el backend (`fs-sandbox`) y la convención de la tool. En Rorqual, el servicio es la barrera: una
  extensión que llame a `ctx.fs` recibe la guarda y la autorización igual que la tool oficial.
- **La política se expresa con servicios y eventos, no con flags enterrados.** Si un despliegue
  pudiera querer cambiarla, no puede ser una rama interna del provider.

## 6. Contratos que exige el paradigma

| Requisito                                                  | Por qué                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Identidad de target y versión **opaca**                    | El backend decide (stat local, revisión remota); la política no la interpreta |
| Resultado de la mutación con **antes/después y operación** | La presentación y el diff son plugins; sin datos no pueden existir            |
| Eventos/waterfalls de **intención** y **observación**      | Una política de terceros decide u observa sin reemplazar el servicio          |
| Puerto con **escritura atómica, lock y versión**           | La atomicidad es invariante del backend, no de la política                    |
| Servicios de política **inyectables y opcionales**         | Reemplazo por composición y despliegue de extensiones                         |
| **Tools y prompt** como componentes                        | Superficie del modelo reemplazable                                            |
| Ausencia de política = **fallo cerrado**                   | El default seguro se monta explícitamente, no se hereda de la omisión         |

## 7. Checklist para una capacidad nueva

Antes de cerrar una entrega, responder:

1. ¿El contrato vive en el núcleo y no nombra ningún host?
2. ¿La política que decide contenido o permiso es un componente reemplazable?
3. ¿El backend es un puerto o un plugin, no una rama del provider?
4. ¿Las tools son componentes separados del provider?
5. ¿La presentación y el prompt son plugins, alimentados por datos del contrato?
6. ¿Un llamador directo recibe las mismas invariantes que la tool oficial?
7. ¿Sin política montada, la operación falla cerrada?
8. ¿Hay eventos o seams para que un tercero observe o decida sin tocar el núcleo?
9. ¿La composición por defecto monta la política segura?
10. ¿Una extensión generada (M14) puede inyectar o reemplazar piezas sin recomponer el núcleo?

Una respuesta negativa no invalida la entrega, pero se registra como deuda con identificador.

## 8. Aplicación

### Etapa 4 — cumple

`prompt`, `tokenMeter` y `compaction` tienen contrato en `contracts.ts` y política/contenido en
componentes (`promptComponent`, `instructionsComponent`, `environmentContextComponent`,
`tokenMeterComponent`, `compactionComponent`). El store conserva el formato y el replay; la
composición por defecto monta los plugins. Es el precedente que M10 debía repetir.

### M10 — desviación, corregida en parte por M10b

M10 cumple en parte: `fsTools` y `fsWriteTools` son componentes, `approval` y `containment` son
capacidades separadas, el puerto es de plataforma y la escritura es opt-in. Pero la guarda, la
autorización, el modo y la escritura están dentro de `fsProvider`. **M10b** ya corrigió la parte de
contrato y backend:

- `FsTarget` y `FsVersion` son opacos; el backend local produce SHA-256 y la política no lo
  interpreta.
- `FsBackend` es el contrato del mundo de ejecución; `localFileSystemBackend` es un backend y
  `LocalFileSystemPort` es su puerto local.
- La capacidad forma una **intención** (`createIfAbsent`/`replaceIfVersion`) y el backend la
  revalida bajo un lock por `targetKey`.
- El resultado lleva `before`/`after` (opcionales) para que un plugin de diff exista sin releer.

Lo que sigue en **P14**:

| Pendiente                                                 | Debería ser                                                            |
| --------------------------------------------------------- | ---------------------------------------------------------------------- |
| `readTextFile` registra la observación en la capacidad    | Plugin de observación alimentado por `fs/observed`                     |
| `approval.authorize` dentro de la capacidad               | Política de autorización (plugin) sobre el seam de tools o un servicio |
| `containment.mode === "read-only"` dentro de la capacidad | Backend/política de contención por llamada, compartida con `shell`     |
| Sin `fs/observed` ni intenciones en los eventos           | Eventos `fs/write-intent`, `fs/edit-intent` y `fs/observed`            |
| `writeFile` directo, sin publicación atómica              | Publicación temporal + `rename`/`link` y `fsync` (P13/P14)             |
| Un solo módulo con provider y tools                       | Provider, política, tools y presentación en componentes separados      |

La deuda **P14** registra esta descomposición. No bloquea M12/M11/M15, pero sí debe resolverse antes
de que una extensión (M14) quiera cambiar la política de escritura. El contrato y el backend están
en [`fase-10b-plan.md`](archive/fase-10b-plan.md); M10b no mueve todavía la política a plugins.

### M12 — cumple

MCP se reparte como la directriz pide: el **contrato** (JSON-RPC, identidad de tools,
`ToolExposure`, `ToolSet.expose`), el **formato** del nombre público y el **punto de enforcement**
(el registro de tools y la aprobación de la sesión) viven en el núcleo. El **transporte** es un
puerto de plataforma (`McpStdioPort`) o `fetch`; el **cliente** es infraestructura de composición y
no se publica como servicio; las **tools**, la contención, la aprobación y la exposición son
componentes de la sesión (`mcpToolsComponent`, `toolSearchComponent`); la búsqueda es un plugin
(`toolSearchComponent`), no una rama del registro.

La excepción deliberada sigue siendo la de `fs`: el **enforcement** no se mueve a un plugin. Una
extensión que llame al handle del cliente no existe —el handle se pasa en código— y una que llame a
una tool pasa por el registro y la aprobación. **P14** sigue con la descomposición de `fs`; **P15**
con la reconexión, los recursos y el SDK como oráculo de pruebas.

### `shell` y `web` — misma forma

Tienen el mismo patrón de capacidad concentrada: la allowlist, la autorización y el modo viven en
`shellProvider`/`webProvider`, no en plugins. La directriz las alcanza; su revisión es posterior y
no forma parte de M10.

### CLI — cumple tras M17.1

El **contrato** (`StdinPort`, `CliCommand`, `Presenter`), el **formato** de `requires` y el **punto
de enforcement** —el despacho comprueba `requires` y reporta un fallo sin cerrar el bucle— viven en
el núcleo. Los **comandos** y la **presentación** son componentes: `coreCommandsComponent` aporta
los built-ins y `RootOptions.plugins` permite añadir comandos o sustituir el presenter sin editar el
bucle. La CLI sigue siendo de `repl`: `serve` no monta ni los comandos ni la presentación (D174). El
color ANSI es mecanismo (`ansi.ts`: TTY, `TERM`, `NO_COLOR`); la paleta vive en el presenter por
defecto, que sigue siendo sustituible. Una paleta o un markdown propios son un presenter de plugin,
no una rama del núcleo (M17.3). El formato por tool (M17.4) tampoco es del núcleo: `tool-view.ts`
solo aporta texto y tono —paleta y mapeo siguen en el presenter (D178)— y una tool sin vista propia
conserva el formato anterior.

### Autoextensión (M14)

La extensión generada puede inyectar servicios (`prompt`, `tokenMeter`, `compaction`, `fs`) y
registrar tools. Para que pueda **reemplazar** una política, la política debe ser un servicio o un
evento, no una rama interna. Con D131, el contrato de autoría de M14 incluye esa puerta.

## 9. Deuda (P14)

Descomponer `fs` según §8: contrato con identidad/versión opacas y outcomes con `before`/`after`;
provider mínimo sobre un puerto con lock y escritura atómica; plugin de observación con los tres
eventos; política de autorización; contención por llamada compartida con `shell`; tools y
presentación separadas; composición por defecto con la política segura. Revisar después `shell` y
`web`.

La fase está planificada en [`fase-17-plan.md`](fase-17-plan.md) junto con **P13** y `apply_patch`.
Las decisiones D240–D261 fijan el alcance: la autorización se queda en `approval` (D244), la
contención por llamada es del backend con diseño cerrado y pasa a **P43** (D245, D258), y la
revisión de `shell`/`web` se dictamina sin cambios de código (D249); su forma queda en P46/D261:
`shell` sin allowlist con la puerta del `containment`, y la allowlist como política de `approval` de
una autoextensión. El `FsBackend` pasa a inyectarse en la composición y declara sus features
(D251–D252): un backend sin filesystem local (R2/OPFS) monta solo las tools que puede ofrecer, y los
backends reales quedan en **P47**/**P48**.
`apply_patch` entra con la gramática de Codex y la guarda de Rorqual (D255–D256), y el resultado
para el modelo se separa del diff, que pasa a metadato de UI (D257). **P41 se retira** (D259): el
formateador es una autoextensión sobre los hooks de escritura, no una deuda del núcleo. Esta
sección se actualiza al cerrar la fase.

## 10. No objetivos

- Un gestor de plugins en runtime o un loader YAML: la composición sigue siendo código y el perfil
  (M13) solo selecciona.
- Convertir en plugin el contrato, el log o el enforcement: son núcleo por definición.
- Copiar la estructura de paquetes de DSH: Rorqual tiene un paquete y composición en código; lo que
  se copia es el reparto de responsabilidades, no el árbol de paquetes.
- Duplicar la política en dos capas: si el servicio garantiza la invariante, el plugin decide; no
  hay una segunda política escondida en la tool.
