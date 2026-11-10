# Plan de la Fase 14 — Despliegue de extensiones (M16)

> **Histórico.** Fase cerrada por **D173**: M16.1–M16.4 implementadas y M16.5 (publicación del
> paquete de autoría) fuera de alcance por ahora. Se conserva como registro de diseño; el estado
> vigente está en [`../development-log.md`](../development-log.md), el modelo en
> [`../modelo-extensiones.md`](../modelo-extensiones.md) y la guía en
> [`../guia-uso.md`](../guia-uso.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                                                           |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Discusión de diseño posterior a M13–M15: la extensión es **despliegue de perfil**, no autoextensión de sesión. Reemplaza el modelo de Fase 7 y completa M14.                                                                    |
| Estado       | **Diseño cerrado; M16.1 y M16.2 implementadas.** La retirada de la autoextensión de sesión (formato v6) y el contrato de despliegue están en el árbol (817 pruebas); M16.3–M16.5 siguen pendientes.                             |
| Decisiones   | **D156–D163** (M16.1) y **D164–D167** (M16.2) registradas en [`development-log.md`](../development-log.md); **P19** y **P20** como deuda nueva.                                                                                 |
| Estrategia   | **Podar primero, contratar después, Creator al final.** Retirar la autoextensión de sesión y su formato; fijar el manifiesto, la aprobación y el builder; montar el Creator como composición registrada.                        |
| Verificación | `deno task verify` completo, contrato de plataforma del builder y del store de perfil en Deno/Node/Bun, e2e de Creator (instalar → aprobar → recargar → usar) y un test de determinismo del builder entre las tres plataformas. |
| Deuda        | **P19**: resolución de paquetes en runtime, multi-archivo, browser/workers, HMR de perfil, UI de extensiones y nivel 3 de pluginización. **P20**: confirmación tipada en el transporte de aprobación.                           |

## 1. Punto de partida

M13 (home, perfil y composiciones), M14 (artefactos de perfil, generación y recarga) y M15 (lanzador
y modos) están cerradas. La suite declaraba 825 tests antes de M16.1 y hoy declara 832; el perfil es
un JSON inerte que elige una composición registrada, y la sesión es la unidad de montaje.

La **autoextensión de Fase 7** quedó como un segundo régimen: el agente crea un `mod.js` en la
sesión, con su propio índice, su propia aprobación y su propio tope de 16. M14 añadió el perfil como
unidad de declaración, pero mantuvo la sesión como unidad de carga y añadió generación, snapshot y
recarga para reproducir el conjunto. El resultado son dos ciclos de vida, dos índices y dos
regímenes de auditoría para el mismo artefacto.

La decisión de esta fase es que **la extensión es una operación de despliegue**:

- la unidad es el **perfil**;
- el actor es el **agente con aprobación humana**, en una composición **Creator**;
- la autoextensión de sesión **se retira**;
- la generación **se abandona**; el perfil vigente es la verdad y la cabecera guarda el nombre del
  perfil como metadata informativa;
- el artefacto puede ser un **bundle portable** producido por un builder de autoría;
- el nivel 3 de pluginización queda como **dirección no comprometida**.

**Lo que se conserva:** el artefacto ESM, el descriptor, el hash de contenido, el store por
plataforma, el loader, el índice del perfil, `approvals.jsonl`, el modo `profile` para humano/CI y
la recarga explícita.

**Lo que se retira:** el índice de sesión, el store `forSession`, las tools de sesión, el tope por
sesión, la aprobación de sesión, la generación, el snapshot, la declaración archivada y el
`profileDigest` de la cabecera.

## 2. Objetivo y límites

**Objetivo.** Que un agente pueda **desplegar** una extensión en un perfil con una tarjeta de
aprobación que muestre el perfil, el hash, las dependencias y las capacidades observadas; que la
extensión quede disponible en la sesión actual tras una recarga automática y en las futuras; que el
autor pueda escribir un paquete con dependencias y obtener un bundle portable; y que la
documentación deje de describir una autoextensión de sesión que ya no existe.

**Límites.**

- No se toca Stroma. El núcleo de Rorqual sigue sin host, portable, con aislamiento de montaje y
  efectos reversibles.
- La portabilidad es una **propiedad del núcleo**, no una promesa de producto. El producto puede
  relajar cero dependencias, el artefacto de un archivo y la aprobación fuera del diálogo.
- No hay migración de sesiones v4/v5 ni de artefactos de sesión. El formato sube a v6 sin
  compatibilidad.
- No hay multi-archivo ni `format: "package"` en esta fase: el campo se reserva y se rechaza con un
  error explícito.
- No hay resolución de dependencias en runtime, ni `pnpm`, ni registro, ni mercado.
- No hay despliegue en browser/workers: el bundle es portable, pero no hay store ni home ahí.
- No hay HMR de perfil; la recarga es explícita y automática solo tras una instalación en el perfil
  de la sesión.
- No se implementa el nivel 3; solo se deja el contrato preparado.

## 3. La decisión

### 3.1 Arquitectura B: perfil como unidad, agente como actor

El agente instala, retira y lista extensiones **del perfil**, no de la sesión. La sesión monta el
perfil al nacer; las sesiones ya montadas no cambian hasta que se recargan (I8). Una sesión sin
`--profile` no puede desplegar: no hay perfil destino. El agente puede pedir al humano que cree uno.

### 3.2 Aprobación

| Campo de la tarjeta | Contenido                                                                           |
| ------------------- | ----------------------------------------------------------------------------------- |
| Perfil              | Nombre del perfil destino y, si no es el de la sesión, confirmación extra           |
| Artefacto           | `id@hash`, propósito y `scope`                                                      |
| Dependencias        | `deps` y `provides`/`consumes`                                                      |
| Capacidades         | Red (`none`/`ctx`/`direct`), timers, `fs`, `shell`, hooks y globals, con su estado  |
| Procedencia         | `authored`/`built`, `builtWith` y `sourceHash` si existe                            |
| Efecto              | «Afecta a todas las sesiones de este perfil; las vivas no cambian hasta recargarse» |
| Acción              | Instalar o retirar                                                                  |

Reglas:

- La aprobación se ata a `(perfil, id@hash)`. Una aprobación de un perfil no autoriza otro.
- **Cada hash se aprueba.** No hay «aprobar futuras versiones» en esta fase.
- La aprobación durable vive en `profiles/<name>/extensions/approvals.jsonl`.
- La aprobación cubre la instalación y la ejecución, no las operaciones del artefacto: cada
  `fs.write`, `shell` o `web.mutate` sigue pasando por su costura. Con `fetch` directo permitido, la
  red no pasa por `ctx.web`; la tarjeta lo dice.
- La clase de aprobación sigue siendo `extension.install`; se propone que el perfil no pueda ponerla
  en `allow` para sí mismo (circularidad). La política de instalación de perfil vendría del
  entrypoint o de una configuración que el perfil no controla; queda como pregunta abierta.

### 3.3 Instalación y recarga

1. El agente llama a `install_extension` con el manifiesto.
2. El host calcula el hash y muestra la tarjeta.
3. Con aprobación, escribe el artefacto en el store del perfil y anexa el `install` al índice.
4. Anexa la aprobación durable y el evento de instalación al log de la sesión.
5. Si el perfil es el de la sesión, recarga la sesión y devuelve el resultado con la tool ya
   disponible; si no, devuelve «instalado, no activo en esta sesión». **Implementado en M16.4** como
   recarga **diferida al cierre del run** (D172): el árbol que corre la tool no puede remontarse a
   sí mismo porque `reload` exige `idle`. El aviso es el evento `run.settled`.
6. Si la recarga falla, el perfil conserva la instalación, la extensión queda en `failed` y la
   sesión sigue viva; el error se reporta. No hay rollback del perfil por un fallo de montaje.

`remove_extension` reduce privilegios: confirma, anexa `remove`, retira del árbol y recarga si es el
perfil de la sesión. No pide la aprobación de instalación. `list_extensions` lee el índice del
perfil y muestra `scope`, estado y capacidades.

### 3.4 Creator

El Creator es una **composición registrada** `creator`, no un modo nuevo del lanzador.
**Implementado en M16.4** con `creatorComposition` y la tool `build_extension` del plugin de
autoría. Monta `approval`, `fs`, `shell`/`web` si el despliegue los declara, el host de extensiones
de perfil, el plugin de autoría con `BuilderPort`, las tools `install_extension`/`remove_extension`
y `list_extensions`, y el agente al final. La composición ordinaria `capabilities` no monta builder
ni tools de instalación; como mucho, `list_extensions` de solo lectura.

El perfil `creator` es una plantilla documentada; no se añade `profile new` en esta fase.

### 3.5 Sin generación

- La cabecera v6 lleva `profile` (nombre) como metadata informativa y **no** lleva `generation` ni
  `profileDigest`.
- Se eliminan `extensionGeneration`, `GenerationSnapshot`, `verifyGeneration`,
  `declarations/<hash>.json`, `declarations/<hash>.entries.json`, el registro `generation` y el
  `computeGeneration` del store.
- Al reabrir, la sesión monta el perfil del lanzamiento; la cabecera dice con cuál nació, pero no lo
  impone. Sin `--profile`, la sesión abre con la composición por defecto y reporta el perfil que
  tenía.
- La auditoría queda en el log de la sesión (evento de instalación/retirada), en el índice del
  perfil y en `approvals.jsonl`. No hay snapshot del conjunto.

## 4. Contratos propuestos

### 4.1 Manifiesto

> **Implementado en M16.2** con dos ajustes: el manifiesto lleva `purpose` (lo muestra la tarjeta y
> lo exige el registro `install` del índice) y `entry` es el **texto** del módulo, no una ruta. El
> tope del bundle es 256 KiB; el del fuente, 64 KiB.

```ts
/** Declaración de un artefacto de despliegue. Es dato inerte; no se importa. */
export interface ExtensionManifest {
  readonly id: string
  /** Etiqueta del autor; la identidad es `hash`. */
  readonly version?: string
  /** `package` se reserva y se rechaza en esta fase. */
  readonly format: "source" | "bundle" | "package"
  /** `session` se reserva y se rechaza en esta fase. */
  readonly scope: "profile" | "session"
  readonly entry: string
  readonly provides: readonly string[]
  readonly consumes: readonly string[]
  readonly effects: readonly string[]
  readonly deps: readonly string[]
  readonly capabilities: CapabilityReport
  readonly descriptor?: ProfileArtifactDescriptor
}
```

Reglas:

- `format: "source"` admite un archivo escrito a mano; el lint de portabilidad se aplica al archivo.
- `format: "bundle"` exige `builtWith`, `sourceHash?` y `provenance: "built"`; el lint se aplica al
  bundle final.
- `format: "package"` se acepta en el esquema y el host lo rechaza con `unsupported_format`.
- `scope: "session"` se acepta en el esquema y el host lo rechaza con `unsupported_scope`.
- El manifiesto es el del grafo aunque el nivel 2 tenga un solo nodo: `provides`, `consumes`,
  `effects` y `deps` ya están.

### 4.2 BuilderPort

> **Implementado en M16.3** con una implementación de referencia en el harness (`staticBuilder`),
> sin dependencias: el análisis es texto más Web Crypto y no necesita APIs del host (D168). El hash
> es el del bundle normalizado (D169); `files` se rechaza con `not_implemented` hasta P19.

```ts
/** Puerto de autoría: lo implementa la plataforma, no el runtime de producción. */
export interface BuilderPort {
  build(input: BuildInput): Promise<BuildOutput>
}

export interface BuildInput {
  readonly entry: string
  readonly files?: readonly string[]
  /** El contrato del harness se externaliza; el bundle no lo inlinea. */
  readonly externals?: readonly string[]
  readonly target?: "es2022" | "esnext"
}

export interface BuildOutput {
  readonly bundle: string
  readonly hash: string
  readonly sourceHash?: string
  readonly builtWith: string
  readonly capabilities: CapabilityReport
}
```

- El builder es **determinista**: misma entrada, misma versión de builder y mismo target producen el
  mismo `hash` en Deno, Node y Bun. Es un criterio de aceptación, no una recomendación.
- El runtime de producción no monta el builder; solo el plugin de autoría del Creator lo inyecta.
- La implementación por plataforma puede usar esbuild, rolldown o wasm; el contrato no lo decide.
- `externals` incluye el contrato del harness; el bundle solo importa el contrato en runtime.

### 4.3 CapabilityReport

```ts
export type CapabilityState = "verified" | "declared" | "unverified"

export interface CapabilityValue<T> {
  readonly value: T
  readonly state: CapabilityState
}

export interface CapabilityReport {
  readonly network: CapabilityValue<"none" | "ctx" | "direct">
  readonly timers: CapabilityValue<boolean>
  readonly fs: CapabilityValue<boolean>
  readonly shell: CapabilityValue<boolean>
  readonly hooks: CapabilityValue<readonly string[]>
  readonly globals: CapabilityValue<readonly string[]>
}
```

- `verified`: el builder lo encontró en el bundle con análisis estático.
- `declared`: el autor lo declaró pero el builder no pudo verificarlo.
- `unverified`: ni declarado ni verificado; la tarjeta lo muestra como riesgo.
- El informe **no es exhaustivo**. La tarjeta no puede decir «este plugin no hace red»; dice «no se
  observó red» y distingue los tres estados.
- Para `bundle`, el builder analiza el **bundle final**; para `source`, el lint del host analiza el
  archivo. El informe se produce en ambos caminos y tiene la misma forma.

**Lint de portabilidad.** Se aplica al bundle final y mantiene la frontera de lo que puede
ejecutarse en Deno, Node, Bun, browser y workers:

| Permitir                                                                                                                                 | Prohibir                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `fetch`, `crypto`, `TextEncoder`/`TextDecoder`, `URL`, `URLSearchParams`, `AbortController`, `structuredClone`, `atob`/`btoa`, `console` | `globalThis`, `eval`, `new Function`, `process`, `Deno`, `Bun`, `require`, `node:*`, `bun:*`, `cloudflare:*`, `import()` dinámico, `document`, `window`, `localStorage`, `indexedDB` |
| Timers del contrato (recomendado) o `setTimeout`/`setInterval` directos, reportados                                                      | `WebSocket` directo por ahora                                                                                                                                                        |

`fetch` directo se permite y se reporta como `network: "direct"`; la guía de extensión para agentes
recomienda `ctx.web` porque pasa por la allowlist y la aprobación por llamada. La recomendación no
es un enforcement: la tarjeta es la que informa.

### 4.4 Aprobación y alcance

```ts
export interface DeploymentApproval {
  readonly id: string
  readonly hash: string
  readonly profile: string
  readonly scope: "profile"
  readonly capabilities: CapabilityReport
  readonly at: string
}
```

- `approvals.jsonl` guarda una línea por `(profile, id, hash)`.
- La tarjeta muestra el perfil y el efecto; un perfil distinto del de la sesión exige confirmación
  extra (escribir el nombre o una segunda tarjeta).
- No hay aprobación de versiones futuras.
- El evento de instalación va al log de la sesión como registro de auditoría, no como mensaje
  model-visible. **Implementado en M16.2** como
  `{ type: "extension.deploy", deployment: { action,
  id, hash?, profile, at } }` (D164): el `id`
  de la raíz es el de la entrada del árbol, así que el de la extensión va anidado, y un solo tipo
  cubre instalar y retirar.
- La confirmación extra de otro perfil es hoy una **segunda tarjeta** (D165); escribir el nombre
  queda en P20.

### 4.5 Formato de sesión v6

```text
{ "v": 6, "mode": "repl", "workspace": "...", "profile": "dev" }
```

- Sin `generation`, sin `profileDigest`.
- `profile` es informativo; el lanzamiento decide qué perfil montar.
- Los formatos v4/v5 se rechazan con `unsupported_session_format`; no hay migración ni cuarentena
  por versión. Los lectores y tests de v4/v5 se borran.
- Los eventos `extension.install` y `extension.remove` se anexan al log para auditoría; no entran en
  el contexto del modelo.

### 4.6 Composición Creator

```ts
export const creatorComposition: SessionCompositionEntry = {
  name: "creator",
  description: "Despliega extensiones en el perfil con aprobación humana.",
  kinds: ["extension.install", "fs.write"],
  options: {/* extensions.maxExtensions, fs, shell, web */},
  build: () => [
    approvalComponent(),
    fsProvider(),
    fsTools(),
    extensionHostComponent({ store }),
    builderPlugin(), // inyecta BuilderPort
    installExtensionTool(),
    removeExtensionTool(),
    listExtensionsTool(),
    agentComponent(),
  ],
}
```

- El Creator no es un modo del lanzador; es una composición que un perfil elige.
- La composición `capabilities` no monta builder ni tools de instalación.
- El perfil `creator` es una plantilla documentada; el usuario la copia a `profiles/creator/`.

## 5. Retirada de la autoextensión de sesión

### 5.1 Código

| Pieza                                                              | Acción                                                                                   |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `createComponentTool`, `removeComponentTool`, `listComponentsTool` | Se retiran; se sustituyen por `install_extension`, `remove_extension`, `list_extensions` |
| `ExtensionStoreFactory.forSession`                                 | Se retira; queda `forProfile`                                                            |
| Índice `<home>/extensions/<sessionId>/`                            | Se deja de escribir y de leer; los directorios existentes se ignoran                     |
| `EXTENSION_MAX_PER_SESSION`                                        | Se sustituye por `extensions.maxExtensions` del perfil                                   |
| `scope: "session"` en el registro                                  | Se reserva en el tipo y se rechaza en la validación                                      |
| `extension.install` de sesión                                      | Pasa a ser la clase de despliegue de perfil                                              |
| `extensionGeneration`, `GenerationSnapshot`, `verifyGeneration`    | Se retiran                                                                               |
| `declarations/<hash>.json` y `.entries.json`                       | Se retiran                                                                               |
| Registro `generation` y `computeGeneration`                        | Se retiran                                                                               |
| `profileDigest` de la cabecera                                     | Se retira; queda `profile`                                                               |
| `extensionCleanupComponent` de sesión                              | Se retira; la poda de módulos de perfil queda como deuda                                 |

### 5.2 Datos

No hay migración. Las sesiones v4/v5 no se abren; los artefactos de sesión existentes se ignoran. El
producto empieza en 1.0.0; lo anterior es prototipo.

### 5.3 Tests

- Se borran los tests de extensión de sesión y los de generación.
- Se reescriben como tests de despliegue de perfil: aprobación por `(perfil, hash)`, instalación,
  recarga, retirada, listado y fallos.
- El contrato de plataforma del store pasa a cubrir `forProfile` y el builder.
- El smoke `smoke:extension` se convierte en `smoke:deployment` (instalar en perfil, recargar, usar,
  retirar).

## 6. Nivel 3: dirección no comprometida

El nivel 3 —todo es plugin, incluidos los modos, el transporte y el cliente; el perfil como lista de
plugins con dependencias— es una **dirección**, no un objetivo de esta fase. Para no bloquearlo:

- el manifiesto ya tiene `provides`, `consumes`, `effects`, `deps` y `capabilities`;
- `format: "package"` y `scope: "session"` quedan reservados;
- la tarjeta de aprobación se diseña para mostrar un **grafo**, no solo un hash;
- el builder produce un informe de capacidades que el grafo puede consumir;
- la composición `creator` es un caso particular de una lista de plugins.

La hipótesis de la «manera novedosa» es que Rorqual puede ofrecer **plugins portables con efectos
reversibles y aprobación por capacidades** en Deno, Node y Bun, algo que Cordis no da fuera de Node.
Se validará con un prototipo antes de comprometer el modelo.

## 7. Documentación a corregir

La retirada no es solo de código. Esta tabla es el plan de poda; se verifica con un grep de
«autoextensión» que solo debe aparecer en el archivo histórico y en el log. La primera pasada
—quitar lo que ya no era cierto— se hizo con M16.1, después de podar el log; lo que depende de M16.2
y M16.3 (manifiesto, builder, Creator) queda para M16.4.

| Archivo                                                      | Acción           | Estado y cambio pendiente                                                                         |
| ------------------------------------------------------------ | ---------------- | ------------------------------------------------------------------------------------------------- |
| [`README.md`](../README.md)                                  | Reescribir       | **Hecho:** despliegue de perfil, v6 y enlaces; Creator y builder cuando existan (M16.4)           |
| [`docs/guia-uso.md`](../guia-uso.md)                         | Reescribir §5    | **Hecho:** instalar, aprobar, recargar y retirar; pendiente `fetch`/`ctx.web` y builder (M16.3)   |
| [`docs/modelo-extensiones.md`](../modelo-extensiones.md)     | Reescribir       | **Hecho:** perfil como unidad, sin generación, `scope` reservado, auditoría sin snapshot          |
| [`docs/archive/fase-7-plan.md`](fase-7-plan.md)              | Archivar         | **Hecho:** en `docs/archive/` con banner «Histórico»                                              |
| [`docs/archive/fase-7-revision.md`](fase-7-revision.md)      | Archivar         | **Hecho:** igual; conserva el registro de la decisión original                                    |
| [`docs/archive/fase-13-plan.md`](fase-13-plan.md)            | Editar metadatos | **Hecho:** archivado con banner y enlace a este plan                                              |
| [`docs/lanzador.md`](../lanzador.md)                         | Editar           | **Hecho:** el modo `profile` sigue siendo humano/CI; el Creator es composición, no modo           |
| [`docs/plugin-first.md`](../plugin-first.md)                 | Editar           | **Hecho:** autoextensión → despliegue; pendiente el builder como plugin de autoría (M16.3)        |
| [`docs/tesis-stroma-rorqual.md`](../tesis-stroma-rorqual.md) | Editar           | **Hecho:** sección de despliegue de extensiones, v6 y estado de M16                               |
| [`docs/confianza.md`](../confianza.md)                       | Editar           | **Parcial:** pendiente `fetch` directo, Creator y builder (M16.3)                                 |
| [`docs/mejoras-pendientes.md`](../mejoras-pendientes.md)     | Editar           | **Hecho:** ficha M14 reescrita, M16 nueva, P19 y próximos pasos                                   |
| [`docs/development-log.md`](../development-log.md)           | Podar            | **Hecho:** registro de decisiones D1–D163; fuera el relato de la autoextensión y de la generación |
| [`docs/distribucion.md`](../distribucion.md)                 | Editar           | **Pendiente (M16.5):** formato v6, builder como dependencia de autoría y publicación 1.0.0        |
| [`docs/guia-node.md`](../guia-node.md)                       | Editar           | **Parcial:** Creator, perfil y builder en Node, cuando existan                                    |
| [`docs/guia-bun.md`](../guia-bun.md)                         | Editar           | **Parcial:** Creator, perfil y builder en Bun, cuando existan                                     |
| [`docs/stroma-portabilidad.md`](../stroma-portabilidad.md)   | Editar           | **Hecho:** autoextensión → despliegue; pendiente el builder port (M16.3)                          |
| [`examples/README.md`](../../examples/README.md)             | Editar           | **Hecho:** `smoke:extension` → `smoke:deployment`                                                 |
| [`research/comparativa-*.md`](../../research/)               | Opcional         | Nota de decisión posterior; no es documentación de producto                                       |

**Regla de poda.** Un documento de producto no puede describir la autoextensión de sesión ni la
generación como vigentes. La única excepción es el archivo histórico de Fase 7 y el
`development-log` como registro de decisiones, donde aparecen marcadas como retiradas.

## 8. Entregas

| Entrega                            | Contenido                                                                                                                | Depende de    |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------- |
| **M16.1 — Retirada** (hecha)       | Quitar tools, store e índice de sesión; borrar generación y snapshot; formato v6; archivar Fase 7                        | —             |
| **M16.2 — Contrato** (hecha)       | Manifiesto, aprobación `(perfil, hash)`, `install_extension`/`remove_extension`/`list_extensions`, evento de instalación | M16.1         |
| **M16.3 — Builder** (hecha)        | `BuilderPort`, `CapabilityReport`, plugin de autoría, análisis del bundle, determinismo                                  | M16.2         |
| **M16.4 — Creator y docs** (hecha) | Composición `creator`, plantilla de perfil, recarga automática, e2e, poda documental                                     | M16.2 y M16.3 |
| **M16.5 — Publicación (opcional)** | Paquete de autoría, primera versión, guía de autor                                                                       | M16.3         |

El orden no es negociable: si se implementa el Creator antes de retirar la sesión, conviven dos
regímenes y la confusión vuelve.

## 9. Pruebas previstas

- **Manifiesto:** `format: "package"` y `scope: "session"` se rechazan con error explícito; un
  bundle sin `builtWith` se rechaza; un source con `provenance: "built"` se rechaza.
- **Aprobación:** se pide por `(perfil, hash)`; una aprobación de A no autoriza B; cada hash se
  aprueba; un perfil distinto exige confirmación extra; la tarjeta muestra perfil, hash, deps y
  capacidades.
- **Instalación:** escribe artefacto, índice, aprobación y evento; la tool aparece tras la recarga;
  otra sesión no cambia hasta recargarse; un fallo de recarga deja la extensión en `failed`.
- **Retirada:** confirma, anexa `remove`, desmonta y recarga; no pide aprobación de instalación.
- **Builder:** misma entrada y versión producen el mismo hash en Deno/Node/Bun; el bundle no importa
  nada salvo el contrato; `CapabilityReport` distingue `verified`/`declared`/`unverified`.
- **Formato:** v6 acepta `profile` y no `generation`; v5 se rechaza; no queda código de generación.
- **Documentación:** no queda «autoextensión» en docs de producto; todos los enlaces relativos
  existen.

## 10. Decisiones (D156–D163)

- **D156 · La extensión es despliegue de perfil.** El perfil es la unidad de carga; la sesión solo
  instancia. La autoextensión de sesión se retira.
- **D157 · El agente despliega con aprobación humana.** Tarjeta por `(perfil, id@hash)`, alcance
  «todas las sesiones del perfil», cada hash se aprueba, confirmación extra para otro perfil.
- **D158 · Sin generación.** El perfil vigente es la verdad; `profile` queda como metadata
  informativa; el evento de instalación va al log.
- **D159 · Builder de autoría determinista.** `BuilderPort` del harness, implementado por la
  plataforma; el runtime no lo monta; misma entrada y versión producen el mismo hash.
- **D160 · `CapabilityReport` con tres estados.** `verified`/`declared`/`unverified`; no es
  exhaustivo; `fetch` directo permitido y `ctx.web` recomendado en la guía.
- **D161 · Creator como composición.** No es un modo del lanzador; el perfil lo elige.
- **D162 · Formato de sesión v6 sin compatibilidad.** Se borran los lectores v4/v5; el producto
  empieza en 1.0.0.
- **D163 · Nivel 3 como dirección no comprometida.** El manifiesto y la aprobación se preparan para
  el grafo, pero no se implementa la pluginización total.

## 11. Riesgos y límites

- **Fatiga de aprobación.** Una tarjeta con perfil, hash, deps y capacidades puede ser larga. Se
  resuelve con resumen y detalles progresivos; si no, el humano aprueba sin leer.
- **Falsos negativos del informe.** El análisis estático no ve todo. Los tres estados son la
  mitigación; la tarjeta no puede prometer exhaustividad.
- **Determinismo del builder.** Si no se consigue entre plataformas, el hash cambia por host y la
  aprobación durable se vuelve por plataforma. Es un criterio de aceptación, no un detalle.
- **Recarga tras instalar.** Solo si la sesión está idle y el perfil es el suyo; si no, la tool no
  está disponible en el turno. Hay que reportarlo con claridad.
- **Privilegio del Creator.** Es la composición más peligrosa; no se monta en el perfil ordinario.
- **Deriva documental.** La poda es parte de la entrega, no un «después».
- **Alcance del nivel 3.** Es una dirección; si se cuela en M16, el plan se desborda.

## 12. No objetivos

- Multi-archivo y `format: "package"` (reservados, no implementados).
- Resolución de dependencias en runtime, `pnpm`, registro o mercado.
- Despliegue en browser/workers (el bundle es portable; el store y el home no existen).
- HMR de perfil, observadores de archivos o recarga automática fuera de la instalación.
- UI de extensiones en el cliente web.
- Migración de sesiones v4/v5 o de artefactos de sesión.
- Aprobar versiones futuras.
- Implementar el nivel 3.
- Un modo `creator` en el lanzador: es una composición.

## 13. Preguntas abiertas

1. **Esquema del evento de instalación.** ¿Qué campos lleva, en qué punto del log se anexa y cómo se
   distingue de un mensaje? La recomendación es `{type:"extension.install", id, hash, profile, at}`.
2. **Plantilla del perfil Creator.** ¿Se documenta como JSON copiable o se añade un escritor mínimo?
   La recomendación es JSON copiable; `profile new` queda fuera.
3. **`list_extensions` en la composición ordinaria.** ¿Solo Creator o también `capabilities` en modo
   lectura? La recomendación es lectura en ambas; instalación solo en Creator.
4. **Confirmación extra para otro perfil.** ¿Escribir el nombre o una segunda tarjeta? La
   recomendación es escribir el nombre; es más difícil de aprobar por inercia.
5. **Builder por plataforma.** ¿esbuild, rolldown o wasm? Es una decisión de implementación; el
   contrato no la fija.
6. **Sesiones sin perfil.** ¿Se rechaza el despliegue con un mensaje que pide `--profile`, o se crea
   un perfil por defecto? La recomendación es rechazar y pedir un perfil.
7. **Artefactos de sesión existentes.** ¿Se ignoran o se borran? La recomendación es ignorarlos; la
   poda es deuda.
8. **Fallo de recarga tras instalar.** ¿Se revierte la instalación del perfil o se deja la extensión
   en `failed`? La recomendación es dejarla en `failed` y reportar; revertir exige un `remove` y
   otra escritura, y puede fallar también.
9. **Política de instalación de perfil.** ¿Puede el propio perfil poner `extension.install` en
   `allow`? La recomendación es no: la política de instalación de perfil no debería depender del
   perfil que se modifica.

## 14. Criterios de aceptación

- No queda «autoextensión» en documentación de producto; solo en `docs/archive/` y en el
  `development-log` como historial.
- `deno task verify` sale con 0; los recuentos se actualizan.
- Un e2e de Creator instala en el perfil A, recarga y usa la tool; una sesión B no cambia hasta
  recargarse; una aprobación de A no autoriza B; cada hash se aprueba.
- La tarjeta muestra perfil, hash, deps, procedencia y capacidades con los tres estados.
- El builder produce el mismo hash en Deno, Node y Bun con la misma entrada y versión.
- El formato v6 no lleva generación; v5 se rechaza; no queda código de generación.
- `format: "package"` y `scope: "session"` se rechazan con error explícito.
- Todos los enlaces relativos de la documentación existen.
