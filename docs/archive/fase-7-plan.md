> **Histórico.** Este documento describe la autoextensión de sesión, retirada por la Fase 14 (M16.1,
> D156/D162). Se conserva como registro de la decisión original; hoy la extensión es despliegue de
> perfil. Ver [`../fase-14-plan.md`](../fase-14-plan.md).

# Plan de la Fase 7 — Autoextensión

Análisis para implementar la Fase 7 del plan ([`stroma-rorqual.md`](../tesis-stroma-rorqual.md),
sección “Fase 7: Autoextensión”) sobre la costura multi-runtime ya cerrada. **Implementada**: este
documento conserva el análisis y las decisiones que se cerraron; el resultado, las pruebas y la
deuda están en [`fase-7-revision.md`](fase-7-revision.md).

## Metadatos

| Campo            | Valor                                                                                        |
| ---------------- | -------------------------------------------------------------------------------------------- |
| Fase             | 7 — Autoextensión                                                                            |
| Estado           | **Implementada.** Análisis histórico; ver [`fase-7-revision.md`](fase-7-revision.md)         |
| Punto de partida | `b1615ac` + postura agnóstica (D106–D108); 408 tests en Deno y Node 24/26; 11/12/11          |
| Entregas         | 7.0 decisiones · 7.1 store · 7.2 host · 7.3 tools · 7.4 persistencia · 7.5 pruebas · 7.6 doc |
| Decisiones       | D109–D114, cerradas                                                                          |
| Validación       | `deno task verify` + contrato de extensión en Deno/Node/Bun + smoke de instalación           |

---

## 1. Punto de partida: lo que la fase puede reutilizar

La Fase 7 no empieza de cero. Casi toda la mecánica existe; lo que falta es la capa que conecta “el
agente escribe código” con “el loader lo activa”.

### 1.1 El loader ya reconcilia en caliente

`Loader.reconcile(entries)` acepta la configuración completa, calcula el diff mínimo y aplica altas,
bajas y reemplazos sin reiniciar el proceso
([`loader.ts:96`](../../stroma/packages/core/src/loader/loader.ts#L96)). Es transaccional por
entrada: importa antes de tocar el runtime, retira lo viejo antes de crear lo nuevo y revierte si
una entrada no alcanza un estado consistente. El importador es inyectable
([`loader.ts:68`](../../stroma/packages/core/src/loader/loader.ts#L68)), y `importComponent`
normaliza las formas admitidas (`component`, `default`, `apply` en la raíz o una fábrica)
([`import-component.ts:20`](../../stroma/packages/core/src/loader/import-component.ts#L20)).

Lo que **no** tiene el loader es persistencia: sus entradas viven en memoria y nadie las guarda. La
Fase 7 tiene que aportar ese almacenamiento.

### 1.2 El registro de tools es vivo

`ToolSet.register` añade una tool y devuelve su retirada; retirar el componente retira la tool
([`contracts.ts:72`](../../rorqual/src/contracts.ts#L72)). El agent loop vuelve a pedir
`ctx.tools.list()` en **cada** turno ([`agent.ts:27`](../../rorqual/src/agent.ts#L27)), así que una
tool registrada durante la ejecución de otra tool aparece en el turno siguiente sin reiniciar nada.
Este es el mecanismo exacto que la autoextensión necesita.

La contrapartida es D87: cada sesión **copia** las definiciones del registro raíz al montar su árbol
([`sessions.ts:586`](../../rorqual/src/sessions.ts#L586)). Una tool añadida al registro raíz no
llega a una sesión ya montada. Por eso la extensión debe vivir en el árbol de la sesión, no en el
raíz.

### 1.3 La sesión es el ámbito correcto

`SessionStoreOptions.composition` permite montar capacidades por sesión
([`sessions.ts:23`](../../rorqual/src/sessions.ts#L23)), cada una con su `Context` y su bus de
eventos. `approval` ya vive ahí y su política por defecto es `ask`
([`approval.ts:114`](../../rorqual/src/capabilities/approval.ts#L114)). `ManagedSession.service()`
deja que un transporte lea un servicio del árbol sin exponer el `Context`
([`contracts.ts:124`](../../rorqual/src/contracts.ts#L124)).

Consecuencia: la autoextensión es **por sesión**. Una extensión instalada en una sesión no cambia
las tools de otra, no comparte aprobaciones y no hereda autoridad.

### 1.4 Las plataformas aportan puertos, no código del harness

`@stroma/core` y `@rorqual/harness` no nombran ningún host (`deno task check:no-host`), y cada
plataforma implementa sus puertos en `platforms/`. La Fase 7 debe mantener esa dirección: el store
de extensiones es un **puerto** que Deno, Node y Bun implementan por separado.

### 1.5 Lo que falta, en una lista

- Un **puerto de escritura** para el código generado. `FileSystemPort` es de solo lectura y
  `SessionFileSystem` es para el `.jsonl`; ninguno sirve tal cual.
- Un **almacén de configuración** para que una extensión sobreviva a reabrir la sesión.
- La **capa de host** que valida, escribe, reconcilia y reporta.
- Las **tools** `create_component`, `remove_component` y `list_components`.
- La **política de aprobación** de una operación que escribe y ejecuta código.
- La **prueba de que el mismo artefacto funciona en Deno, Node y Bun**.

---

## 2. Objetivo y límites

**Objetivo.** Que el agente, dentro de una sesión, pueda:

1. Detectar que le falta una capacidad.
2. Generar un componente pequeño que la aporte.
3. Instalarlo con aprobación humana.
4. Verlo activarse y usar la tool que publica en el turno siguiente.
5. Retirarlo sin reiniciar el proceso.
6. Reabrirlo con la sesión y encontrarlo como estaba.

**Fuera de alcance de la Fase 7:**

- Aislamiento real del código generado (worker, subproceso, WASM). El componente corre in-process y
  es código confiable, como dice la tesis
  ([`tesis-stroma-rorqual.md:808`](../tesis-stroma-rorqual.md#L808)).
- Workers, navegador y edge: no tienen `import()` de archivos arbitrarios. La costura queda
  preparada, pero la capacidad no se ofrece.
- Componentes remotos, registry, paquetes npm, múltiples archivos y versionado semántico.
- Una UI específica de extensiones. El approval existente y el transcript alcanzan para el MVP.
- Promover una extensión de una sesión a otra o al árbol raíz.

---

## 3. La decisión central: qué artefacto se genera y cómo se carga

### 3.1 El artefacto

El componente generado es **un único módulo ESM** que exporta `component`. La pregunta es el
lenguaje del archivo. Sondeo hecho contra los tres runtimes del repo:

| Caso                                           | Deno | Node 24/26                             | Bun 1.4.3              |
| ---------------------------------------------- | ---- | -------------------------------------- | ---------------------- |
| `mod.ts` con `import type` (sintaxis erasable) | ✅   | ✅ sin flag                            | ✅                     |
| `mod.ts` con `enum`                            | ✅   | ❌ `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` | ✅                     |
| `mod.js` plano                                 | ✅   | ✅                                     | ✅                     |
| `import()` con `?v=hash` para invalidar caché  | ✅   | ✅                                     | ❌ Bun reusa el módulo |
| `import()` de un nombre de archivo versionado  | ✅   | ✅                                     | ✅                     |

**Recomendación: generar `mod.js` (JavaScript ESM) en el MVP.** No es abandonar TypeScript: el
código del proyecto sigue en TS. Es elegir el artefacto que corre **sin flags, sin transpilador y
sin validadores de sintaxis** en los tres runtimes. Un componente generado es código ejecutable, no
código del repo; JSDoc puede documentarlo.

La alternativa —`mod.ts` con sintaxis erasable— es viable en Node 24/26, pero obliga a validar que
el modelo no emita `enum`, `namespace` ni propiedades de constructor. Queda como decisión abierta
(D109).

### 3.2 El cargador

Se escribe el módulo en disco y se importa con `import()` sobre una URL `file://`. Es lo que ya hace
el loader y funciona en Deno/Node/Bun. El artefacto se guarda versionado por **contenido**:

```text
.rorqual/extensions/<sessionId>/<componentId>/<hash>/mod.js
```

El hash (SHA-256 corto con Web Crypto) identifica la versión que se escribe y cambia la URL cuando
cambia el contenido. **No se usa `?v=`**: Bun ignora el query string al resolver el módulo y
devolvería la versión vieja (sondeo de la tabla). Un path nuevo es la única invalidación que
funciona en los tres.

El loader recibe la URL absoluta; la `base` no participa. La plataforma construye la URL (`file://`
en Deno/Node/Bun), así que el harness sigue sin saber cómo se escribe una ruta en el host.

### 3.3 Por qué no un `data:` URL o `new Function`

- `data:` no admite TypeScript en Node y no es un módulo ESM con imports relativos.
- `new Function` no es ESM, no tiene `import`, y en Workers está restringido.
- Un registro en memoria con un importador falso sirve para tests, no para producción: el agente
  necesita un artefacto inspeccionable en disco.

### 3.4 Workers, explícitamente fuera

En Workers no existe `import()` de un archivo en runtime. Las opciones son un registro estático o
Dynamic Workers, que cambia el modelo: el componente no comparte el `Context` del host y habría que
exponer capacidades por RPC (análisis de workerd/celld, en `research/`, fuera del repo). La Fase 7
define el puerto `ExtensionStore` y el `ModuleImporter` ya inyectable, de modo que un host Workers
pueda implementar un registro más adelante. Pero no se implementa ahora.

### 3.5 Compatibilidad de Node

Node 24.15 y Node 26.12 ejecutan la suite completa sin `--experimental-transform-types`: el núcleo y
los tests son sintaxis erasable (**D108**). Node 26 eliminó la flag, así que **no hay transformación
de respaldo**: un artefacto `mod.ts` tiene que ser erasable en todos los casos. Para el MVP,
`mod.js` sigue siendo la opción con menos requisitos; `mod.ts` solo si se añade el validador.

---

## 4. Contratos propuestos

### 4.1 El puerto `ExtensionStore`

La plataforma implementa un **factory** por sesión. El host no conoce rutas ni el filesystem.

```ts
/** Identifica una versión escrita de un componente generado. */
export interface ExtensionArtifact {
  readonly version: string
  /** URL absoluta que el loader importa. */
  readonly url: string
  /** Ruta legible para el approval, el log y la inspección humana. */
  readonly path: string
}

/** Estado persistente de una sesión. Cada método es de la sesión, no global. */
export interface ExtensionStore {
  /** Escribe `source` como una versión nueva. No pisa una versión existente. */
  writeModule(id: string, version: string, source: string): Promise<ExtensionArtifact>
  /** Retira las versiones de un componente. Best-effort si alguna está importada. */
  removeModule(id: string): Promise<void>
  /** Lee una versión concreta para verificar su hash antes de restaurarla. */
  readModule(id: string, version: string): Promise<string | undefined>
  /** Texto del índice append-only, o `undefined` si la sesión no tiene extensiones. */
  readIndex(): Promise<string | undefined>
  /** Añade una línea al índice. */
  appendIndex(line: string): Promise<void>
  /** Borra todo el estado de la sesión. */
  removeAll(): Promise<void>
}

/** Lo que la plataforma entrega al host; el host pide una instancia por sesión. */
export interface ExtensionStoreFactory {
  forSession(sessionId: string): ExtensionStore
  /** Directorios de sesión que existen, para el barrido de huérfanos. */
  listSessions(): Promise<readonly string[]>
}
```

`writeModule` valida `id` (`^[a-z][a-z0-9_-]{0,63}$`), `version` (`^[0-9a-f]{12,64}$`) y escribe de
forma atómica (temporal + `rename`). `readIndex`/`appendIndex` son texto JSONL; el host es quien
serializa y valida los registros.

### 4.2 El índice append-only

```ts
export type ExtensionRecord =
  | {
    readonly type: "install"
    readonly id: string
    readonly purpose: string
    readonly inject: readonly string[]
    readonly provide: readonly string[]
    readonly version: string
    readonly createdAt: string
  }
  | { readonly type: "remove"; readonly id: string; readonly createdAt: string }
```

Se reproduce en orden: el último `install`/`remove` de cada id gana. Un `install` cuya versión ya no
existe en disco se reporta como `failed` y no tumba la sesión. Una línea malformada se salta y se
reporta; el resto se reproduce. El índice vive en `<sessionId>/index.jsonl`, fuera del `.jsonl` del
transcript, para no cambiar el formato de sesión ni poner en cuarentena a un lector anterior. Se
actualiza con la **configuración comprometida** (`loader.entries`), no con el intento: una
instalación fallida no deja un registro que se reintente al reabrir.

### 4.3 El servicio `extensions`

```ts
export interface ExtensionInfo {
  readonly id: string
  readonly purpose: string
  readonly inject: readonly string[]
  readonly provide: readonly string[]
  readonly version?: string
  readonly state: "inactive" | "pending" | "loading" | "active" | "failed"
  readonly unresolved: readonly string[]
  readonly tools: readonly string[]
  readonly errors: readonly string[]
}

export interface Extensions {
  install(input: CreateComponentInput): Promise<CreateComponentResult>
  remove(id: string): Promise<boolean>
  list(): readonly ExtensionInfo[]
}

export interface CreateComponentInput {
  readonly id: string
  readonly purpose: string
  readonly inject: readonly string[]
  readonly provide: readonly string[]
  /** Un único módulo en el MVP: `mod.js`. */
  readonly source: string
}

export interface CreateComponentResult extends ExtensionInfo {
  readonly url?: string
  readonly path?: string
}
```

El `extensions` service es el punto de lectura para transportes y tests. La tool `create_component`
es un envoltorio fino sobre `install`; toda la lógica vive en el servicio.

### 4.4 Las tools

| Tool               | Entrada                                        | Qué hace                                                       |
| ------------------ | ---------------------------------------------- | -------------------------------------------------------------- |
| `create_component` | `id`, `purpose`, `inject`, `provide`, `source` | Valida, pide aprobación, escribe, reconcilia y reporta estado. |
| `remove_component` | `id`                                           | Descarga la fiber, retira su tool y anota la baja.             |
| `list_components`  | —                                              | Lista las extensiones de la sesión con estado y tools.         |

Las tres se registran desde un componente de la composición de la sesión, no desde el harness. La
descripción de `create_component` debe incluir la plantilla del componente y las reglas; es el
“system prompt” de la autoextensión.

### 4.5 Aprobación

`create_component` declara aprobación **siempre**:

```ts
const approval = (input: CreateComponentInput) => ({
  kind: "extension.install",
  summary: `Instalar componente "${input.id}": ${input.purpose}`,
  details: {
    id: input.id,
    purpose: input.purpose,
    inject: input.inject,
    provide: input.provide,
    bytes: input.source.length,
    source: preview(input.source, 8 * 1024),
  },
})
```

El hash de contenido no aparece en la aprobación: Web Crypto es asíncrono y el callback de
`approval` es síncrono. Se calcula en `install`, después de que la aprobación conceda la escritura,
y vuelve en el resultado como `version`. La aprobación revisa el source, que es lo que decide.

La política de la sesión decide `allow`/`deny`/`ask`, igual que `shell`. El valor por defecto es
`ask` ([`approval.ts:114`](../../rorqual/src/capabilities/approval.ts#L114)). Sin
`approvalComponent` montado, el registro de tools falla cerrado con `PERMISSION_DENIED`, que es el
comportamiento correcto para una tool que ejecuta código.

**Esto revisa una decisión de la tesis.** `tesis-stroma-rorqual.md:947-949` decía que el gating de
aprobación quedaba fuera del MVP; eso se escribió antes de la Fase 6.2. La Fase 7 debe actualizar
esa frase: la aprobación no es un sandbox, pero sí es una política explícita y coherente con
`shell`. Si se prefiere honrar la frase antigua, la alternativa es no pedir aprobación y aceptar que
el agente instale código sin revisión; no la recomiendo.

### 4.6 Validación

La validación es **estructural y de portabilidad**, no de seguridad:

- `id` con el patrón y sin colisionar con una entrada existente.
- `purpose` no vacío, máximo 200 caracteres.
- `inject`/`provide`: listas de strings, máximo 16, sin duplicados, sin intersección.
- `source`: un solo archivo, máximo 64 KiB, UTF-8, sin NUL.
- Sin `import` de runtime. En `mod.js` no se admite ningún `import` (los tipos van en JSDoc); en
  `mod.ts` solo `import type`, que los tres runtimes borran sin resolver el especificador. Esto
  evita que un componente generado dependa de un host o de un paquete.
- Sin globals de host: `Deno`, `process`, `Bun`, `require`, `node:`, `bun:`, `cloudflare:`, `eval`,
  `new Function`, `import(` dinámico, `fetch` directo. `fetch` se prohíbe porque saltaría la
  política de `web`; el componente debe inyectar `web`.
- Si el artefacto es TS (decisión abierta), rechazar `enum`, `namespace` y propiedades de
  constructor: son las formas que Node 24/26 no transforman.

El escaneo es un lint de portabilidad, **no una barrera**: código in-process siempre puede alcanzar
globals por vías que un regex no ve. La barrera real es la aprobación y, más adelante, un worker.

---

## 5. Flujo de una instalación

```text
1. El usuario pide una capacidad que no existe.
2. El LLM ve `create_component` en la lista de tools.
3. Llama con { id, purpose, inject, provide, source }.
4. toolsProvider evalúa `approval` antes de ejecutar (seam 6.2).
5. approval publica `extension.install`; el cliente muestra el source.
6. Con `allowed`, `extensions.install` valida y escribe la versión.
7. El loader reconcilia: importa, activa y registra la tool del componente.
8. El resultado vuelve al LLM: estado, tools publicadas, dependencias sin resolver, errores.
9. El turno siguiente lista la tool nueva y el LLM la usa.
10. `remove_component` descarga la fiber; la tool desaparece.
11. El transcript guarda la llamada y el resultado; el índice guarda el install/remove.
```

Puntos finos:

- **La tool nueva aparece en el turno siguiente, no en el mismo.** El LLM ya recibió la lista de
  tools de su turno; el loop la reconstruye en el turno siguiente. Es el comportamiento correcto.
- **Un fallo de importación no rompe la composición anterior.** El loader importa antes de retirar;
  si la entrada nueva falla, la vieja sigue activa.
- **Un componente `PENDING` no es un fallo.** Si inyecta un servicio que la sesión no monta, el
  loader lo deja esperando. El resultado debe decir `pending` y `unresolved` para que el LLM pida
  ayuda en vez de reintentar a ciegas.
- **Un nombre de tool duplicado falla.** `register` es un error de composición; el loader revierte y
  el resultado lo reporta. El LLM debe elegir otro nombre.
- **El componente debe ceder su retirada como etapa del efecto.** Si registra la tool fuera del
  iterador, la tool no se retira al descargar. La plantilla de la tool lo exige; los tests lo fijan.

---

## 6. Persistencia y ciclo de sesión

### 6.1 Restauración

`extensionHostComponent({ store })` recibe el factory y, en `apply(ctx, config)`, usa `config.id`
—el `SessionConfig` que el store ya pasa a cada componente— para pedir su store. Lee el índice,
reconstruye las entradas y llama a `loader.reconcile`. Antes de importar cada módulo restaurado,
recalcula el hash del archivo y lo compara con la versión registrada: si no coincide, la extensión
se reporta como `failed` y **no se importa**. Después publica `extensions`.

El orden de la composición importa:

```ts
composition: [
  approvalComponent(),          // registra el waterfall antes de cualquier tool
  fsProvider(...),              // opcional: servicios que la extensión puede inyectar
  extensionHostComponent({ store }), // lee el índice y reconcilia
  createComponentTool(),        // inyecta `extensions`
  removeComponentTool(),
  listComponentsTool(),
  agentComponent(),             // último: ya ve todas las tools
]
```

Una extensión restaurada que inyecta un servicio montado **después** del host queda `PENDING` y se
activa sola cuando el servicio aparece. Es el comportamiento reactivo normal de Stroma.

### 6.2 Borrado

El índice y los módulos viven bajo `.rorqual/extensions/<sessionId>/`. `SessionStore.remove`
mueve/borra `<id>.jsonl`, pero no conoce ese directorio. Dos opciones:

1. Un componente raíz `extensionCleanupComponent({ store })` que escucha `session.deleted` y llama a
   `removeAll`. Es explícito y no toca el store de sesiones.
2. Un barrido al arrancar: `store.listSessions()` devuelve los directorios de extensión y
   `sessionStore.list()` las sesiones vivas; los que sobran se borran con
   `forSession(id).removeAll()`. Cubre también una caída a mitad de borrado.

Recomiendo **las dos**: el listener para el caso normal y el barrido para el crash. El barrido puede
vivir en el mismo componente raíz y ejecutarse una vez al montar.

### 6.3 Corrupción

El índice es append-only y se reproduce con tolerancia: una línea inválida se reporta y se salta; un
`install` sin archivo se reporta como `failed`; el resto de la sesión sigue. La sesión no se pone en
cuarentena por una extensión rota.

---

## 7. Multi-runtime: qué cambia en cada plataforma

| Pieza                      | Deno                          | Node                                 | Bun                            |
| -------------------------- | ----------------------------- | ------------------------------------ | ------------------------------ |
| Escritura                  | `Deno.writeTextFile`          | `node:fs/promises`                   | reutiliza el store de Node     |
| URL del módulo             | `file://` construida por Deno | `pathToFileURL` de `node:url`        | reutiliza el de Node           |
| Importación                | `import()` nativo             | `import()` nativo (JS o TS erasable) | `import()` nativo              |
| Invalidación de caché      | path versionado               | path versionado                      | path versionado (no `?v=`)     |
| Aprobación                 | `approvalComponent`           | `approvalComponent`                  | `approvalComponent`            |
| Persistencia               | índice JSONL                  | índice JSONL                         | índice JSONL                   |
| Workers / navegador / edge | —                             | —                                    | — (sin `import()` de archivos) |

### 7.1 Plataformas

- `platforms/deno`: `denoExtensionStore({ directory })` con `Deno.*`. La tarea o el ejemplo necesita
  `--allow-read` y `--allow-write` sobre el directorio de extensiones; la aprobación no concede
  permisos de Deno. Sin ellos, la instalación falla con el error del host y la tool lo reporta.
- `platforms/node`: `nodeExtensionStore({ directory })` con `node:fs/promises` y `pathToFileURL`.
  Node 24.15 y 26.12 ejecutan la suite sin flags; Node y Bun no tienen un modelo de permisos por
  proceso.
- `platforms/bun`: reexporta el de Node, como ya hace con `fs`, sesiones y DNS. Bun implementa
  `node:fs` y `node:url`; el único cuidado es el caché, que se resuelve con paths versionados.
- `platforms/workers` (futuro): un store sobre R2/DO y un importer de registro. No entra en la fase.

### 7.2 Contrato de plataforma

`tools/platform-contract/contract.ts` gana una sección de extensión con el store real:

- Una escritura produce un archivo y una URL que el runtime puede importar.
- Dos versiones del mismo id producen URLs distintas y ambas importan.
- La misma versión no pisa ni duplica.
- `removeModule` deja de encontrar el módulo; `removeAll` borra la sesión.
- Un `id` con `/`, `..` o vacío se rechaza.
- El índice append-only se lee en orden.
- La escritura es atómica: un fallo a mitad no deja un `mod.js` truncado.

Esto suma pruebas a `test:platform:deno`, `test:platform:node` y `test:platform:bun`, que hoy están
en 11/12/11.

### 7.3 Windows

El store construye rutas con la plataforma, no con `/`. **P10.2** (rutas de sesiones) sigue abierta
y es la misma clase de problema: el `.jsonl` y el índice usan `/`. Para la Fase 7 conviene que el
store resuelva sus rutas con el helper de la plataforma y que el contrato cubra un id y una sesión
con caracteres normales, no que dependa del separador.

---

## 8. Pruebas

### 8.1 Unitarias (Deno y Node, con store/importador falsos)

| Prueba                                                                     | Qué fija                                                             |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Instalar un componente que registra una tool                               | La tool aparece en `extensions.list()` y en el registro de la sesión |
| El agente ve la tool en el turno siguiente                                 | El loop relee `ctx.tools.list()`                                     |
| Retirar el componente retira la tool                                       | El efecto cedido como etapa se ejecuta                               |
| Un componente con una dependencia ausente queda `PENDING` con `unresolved` | El resultado no miente                                               |
| Un import roto no destruye la versión anterior                             | Transaccionalidad del loader                                         |
| Un `provide` duplicado revierte y reporta                                  | Conflicto de provider                                                |
| Un nombre de tool duplicado falla                                          | `register` es un error de composición                                |
| Actualizar el mismo `id` con otra fuente crea una versión nueva            | Path versionado, no `?v=`                                            |
| La misma fuente produce la misma versión y no recarga                      | Idempotencia por hash                                                |
| `remove` deja de restaurar en la siguiente apertura                        | Índice append-only                                                   |
| Un archivo alterado no se restaura                                         | Verificación de hash contra la versión registrada                    |
| Un índice con una línea corrupta no tumba la sesión                        | Tolerancia a fallos                                                  |
| Una aprobación denegada no escribe ni importa                              | El seam va antes de `execute`                                        |
| Una aprobación permitida instala                                           | El flujo completo                                                    |
| `list_components` refleja estado y tools                                   | Lectura para el modelo                                               |

### 8.2 Contrato de plataforma (Deno, Node y Bun reales)

- Escritura, lectura e importación del `mod.js` real.
- Versiones distintas, URLs distintas.
- Traversal y ids inválidos.
- `removeModule`/`removeAll`.
- Índice en orden.
- Atomicidad.

### 8.3 Smoke de extremo a extremo

Un LLM guionizado (sin red) que:

1. Recibe una petición de capacidad.
2. Llama a `create_component` con una fuente fija que registra `line_count`.
3. Recibe el resultado `active`.
4. Llama a `line_count` en el turno siguiente.
5. Llama a `remove_component`.
6. Comprueba que la tool ya no está.

Se ejecuta en Deno, Node y Bun con el store real. Puede ser un `smoke:extension` y una variante por
plataforma si el ejemplo necesita el store de cada una.

### 8.4 Negativas

- Fuente con `import` de runtime: rechazada.
- Fuente con `Deno.`/`process.`/`Bun.`/`fetch`: rechazada.
- Fuente con `enum` si se elige TS: rechazada.
- Fuente de más de 64 KiB: rechazada.
- `id` con `../`: rechazado.
- Sin `approvalComponent`: `PERMISSION_DENIED`, no instalación silenciosa.
- Sesión borrada: el barrido no deja el directorio.

---

## 9. Entregas y estimación

| Entrega | Contenido                                                                | Días |
| ------- | ------------------------------------------------------------------------ | ---- |
| 7.0     | Cerrar D109–D114                                                         | 1    |
| 7.1     | `ExtensionStore` + stores de Deno/Node/Bun + contrato de plataforma      | 2–3  |
| 7.2     | `extensionHostComponent`: validación, hash, versiones, índice, reconcile | 3–4  |
| 7.3     | Tools `create/remove/list`, aprobación y eventos                         | 1–2  |
| 7.4     | Restauración, borrado, barrido y auditoría                               | 1–2  |
| 7.5     | Tests unitarios, contrato, smoke y ejemplos por plataforma               | 2–3  |
| 7.6     | Revisión, hallazgos y documentación                                      | 1–2  |

**Total: 10–15 días de trabajo, ~2–3 semanas.** Sin Workers. Un registro para Workers añadiría 1–2
semanas y no lo recomiendo en esta fase.

---

## 10. Riesgos

| Riesgo                                                     | Impacto | Mitigación                                                                                       |
| ---------------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------ |
| El código generado corre in-process y no está aislado      | Alto    | Aprobación obligatoria, escaneo de portabilidad, tamaño máximo; sandbox en una fase posterior    |
| Un `import` o un `apply` que no termina bloquea la sesión  | Alto    | Aprobación y revisión del source; límite de tiempo y worker en una fase posterior                |
| El caché de módulos crece con cada versión                 | Medio   | Límite de instalaciones por sesión (p. ej. 16), versiones por hash, limpieza al borrar la sesión |
| Bun ignora `?v=` al resolver el módulo                     | Medio   | Paths versionados (sondeo de la sección 3)                                                       |
| El artefacto TS use sintaxis no erasable                   | Medio   | `mod.js` por defecto; validador erasable si se elige TS                                          |
| Un `allow` global de `extension.install` evita la revisión | Medio   | El valor por defecto es `ask`; documentar que `allow` es una decisión deliberada                 |
| Un componente generado registra una tool sin `approval`    | Medio   | Las capacidades (`shell`, `web`) autorizan en su servicio; la aprobación de la tool es extra     |
| Índice corrupto o archivo ausente                          | Bajo    | Reproducción tolerante, reporte por extensión, la sesión sigue                                   |
| Rutas en Windows                                           | Medio   | Store con helpers de la plataforma; **P10.2** y contrato de plataforma                           |
| La tool nueva no aparece hasta el turno siguiente          | Bajo    | Documentarlo; es el comportamiento correcto del loop                                             |
| Una extensión se instala en una sesión y se espera en otra | Bajo    | Es por sesión por diseño; `list_components` y el transcript lo dicen                             |

---

## 11. Decisiones abiertas

1. **D109 · Artefacto: `mod.js` o `mod.ts`.** Recomiendo `mod.js` para el MVP: corre sin flags en
   Deno, Node y Bun, y evita validar sintaxis erasable. `mod.ts` queda como opción si el valor de
   los tipos generados compensa el validador; Node 24/26 no transforman TS, así que tendría que ser
   erasable en todos los casos.
2. **D110 · Ámbito y persistencia.** Recomiendo extensión **por sesión** con índice append-only y
   restauración al reabrir. Global y efímera son alternativas peores para una capacidad que ejecuta
   código.
3. **D111 · Aprobación obligatoria.** Recomiendo que `create_component` declare siempre
   `extension.install` y que la política por defecto sea `ask`. Actualizar
   `tesis-stroma-rorqual.md:947-949`.
4. **D112 · Validación de portabilidad.** Recomiendo rechazar imports de runtime y globals de host,
   no solo avisar. Es un lint, no un sandbox; se documenta como tal.
5. **D113 · Versión por contenido.** Recomiendo hash SHA-256 corto y path versionado, no query
   string. La misma fuente no recarga; una fuente nueva sí.
6. **D114 · Workers fuera.** Recomiendo no implementar autoextensión en Workers en esta fase; el
   puerto queda preparado para un registro futuro.

---

## 12. Recomendación

**Sí, la Fase 7 es viable sin tocar el núcleo de Stroma.** El loader ya reconcilia, el registro de
tools ya es vivo y la sesión ya tiene composición y aprobación. Lo que falta es una capa de
`extensions` en Rorqual y un puerto de almacenamiento por plataforma.

La forma más pequeña que cumple el flujo del MVP:

- Un módulo **`mod.js`** por componente, escrito bajo `.rorqual/extensions/<sesión>/<id>/<hash>/`.
- Un **store** por plataforma y un **host** que valida, versiona, reconcilia y persiste.
- Tres tools: `create_component`, `remove_component`, `list_components`.
- **Aprobación obligatoria** antes de escribir e importar.
- **Deno, Node y Bun** con el mismo contrato; Workers fuera.
- Pruebas unitarias, de contrato y un smoke guionizado en los tres runtimes.

Eso deja la autoextensión como una capacidad más de la composición, no como una excepción del
runtime, y mantiene la regla que la portabilidad acaba de fijar: el núcleo no conoce ningún host.
