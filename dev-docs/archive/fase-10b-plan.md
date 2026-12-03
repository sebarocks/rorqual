# Plan de la Fase 10b — Contrato de `fs` portable (M10b)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Origen       | Revisión de M10 (D130) tras la comparación con DSH y la objeción de portabilidad para Workers/navegador                                                |
| Estado       | **M10b.1–M10b.3 implementadas; M10b.4 (documentación) en curso.** El código vive sobre `e095f42`; la suite está en 587 tests y `deno task verify` pasa |
| Decisiones   | D131 se respeta; D130 se revisa en M10b-2; §11 resuelto: límites por sesión, creación sin lectura previa, SHA-256 opaco y lock por target              |
| Estrategia   | Contrato neutral en el núcleo, backend local como implementación, política en la capacidad; la descomposición de política/tools queda en P14           |
| Verificación | `deno task verify` completo (587 tests) con pruebas nuevas de backend, lock, ventana de aprobación y límites por sesión                                |
| Deuda        | **P13** (atomicidad, `mkdir`, `rm`/`mv`, …), **P14** (política/tools), **M10b** (este plan)                                                            |

## 1. Punto de partida

M10 está implementado y commiteado en `e095f42`: `write_file`/`edit_file` con guarda por SHA-256 del
contenido, aprobación por llamada, consulta del modo, auditoría irreversible y 584 tests en verde.
La comparación con DSH dejó una conclusión incómoda: el contrato que M10 puso en `contracts.ts` es
un **contrato de filesystem local**, no un contrato de mundo de ejecución.

Lo que hoy está en el núcleo:

- `FsFileVersion { hash, size }` ([`contracts.ts:1271`](../../rorqual/src/contracts.ts#L1271)): la
  versión es un hash concreto, no un token opaco.
- `FsService` con `roots: readonly string[]`, `readTextFile(path)`, `listDirectory(path)` y
  `stat(path)` ([`contracts.ts:1319`](../../rorqual/src/contracts.ts#L1319)): presupone rutas
  locales y un espacio de nombres con directorios.
- `FileSystemPort` con `realPath`, `pathStyle`, symlinks y `readDir`
  ([`fs.ts`](../../rorqual/src/capabilities/fs.ts),
  [Deno](../../platforms/deno/src/platform.ts#L44)): es un puerto de host con sistema de archivos
  local.
- La guarda, la autorización, el modo y la escritura viven dentro de `fsProvider`
  ([`fs.ts:135`](../../rorqual/src/capabilities/fs.ts#L135)); solo las tools son componentes.

La comparación con DSH muestra el reparto contrario: su `core` no conoce `fs`; el contrato
(`@deepseek-ai/dsh-fs`) usa `FsTarget`/`FsVersion` opacos y eventos `fs/*`; `fs-local` y
`fs-sandbox` son backends; `fs-observation-policy` es un plugin de política; `tool-fs` es el plugin
de tools y presentación; `sandbox-policy` y `user-approval` son plugins. El backend local de DSH usa
identidad de stat (`dev:ino:size:mtimeNs:ctimeNs`), no un hash de contenido, y publica con
temporal + `rename`/`link` bajo un lock por `targetKey`.

**La objeción de portabilidad.** La matriz de
[`stroma-portabilidad.md`](../stroma-portabilidad.md#L319) ya declaraba «Workers: `fs` ⚠️ R2 o
contenedor» y «Navegador: `fs` ❌», y el [README](../../README.md#L144) decía «el núcleo los
soporta», que es cierto para Stroma pero ambiguo para el harness. El problema no es que `fs` sea
opcional —eso está bien—: es que el contrato del harness no puede representar un backend de R2 (sin
directorios ni `realPath`) ni uno de OPFS (sin symlinks) sin emular un filesystem local. La frase
«R2 o contenedor» no estaba respaldada por el contrato.

**Conclusión.** El contrato debe pasar al núcleo como **identidad y versión opacas + puerto de
backend**, y el filesystem local debe bajar a un backend. La documentación debe separar tres cosas
que hoy se mezclan: el núcleo es agnóstico, la capacidad `fs` está disponible o no por plataforma, y
el contrato de la capacidad es neutral respecto del mundo de ejecución.

## 2. Objetivo y límites

**Objetivo.** Corregir M10 para que `fs` no dependa de un filesystem local: contrato con `FsTarget`
y `FsVersion` opacos, `FsBackend` como puerto, backend local separado (`localFileSystemBackend`) y
la capacidad como política (observación, aprobación, modo) y tools. La corrección debe conservar el
comportamiento actual de Deno/Node/Bun, cerrar la ventana entre aprobación y escritura y dejar la
documentación honesta sobre Workers/navegador.

**Límites.**

- No se implementa un backend de Workers/R2 ni de navegador/OPFS; solo se deja el contrato que
  podrían implementar.
- No se implementa la descomposición completa de política/tools de P14 (eventos `fs/*`, autorización
  como plugin, contención por llamada). M10b corrige contrato y backend; P14 sigue después.
- No se implementan atomicidad real, locks, `mkdir`, `rm`/`mv`, binarios ni formateadores; se decide
  si entran en M10b o quedan en P13 (§11).
- No se cambia el formato de sesión ni el replay.
- No se toca `shell` ni `web`, que tienen la misma forma de capacidad concentrada; su revisión es
  posterior.

## 3. Estrategia

| Capa                                       | Qué posee en M10b                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| Núcleo (`contracts.ts`)                    | `FsTarget`, `FsVersion`, `FsInfo`, `FsObservation`, `FsWriteIntent`, resultados y `FsBackend`; `FsService` como fachada |
| Backend local (`capabilities/fs-local.ts`) | Roots, rutas canónicas, symlinks, hash, lock por target, intención revalidada; límites recibidos por operación          |
| Capacidad (`capabilities/fs.ts`)           | Observación por sesión, límites vivos, aprobación, modo, auditoría, tools                                               |
| Plataformas                                | `LocalFileSystemPort` para Deno/Node/Bun; un backend remoto implementa `FsBackend` sin puerto local                     |
| Documentación                              | Núcleo agnóstico, disponibilidad por plataforma y forma del contrato, separados                                         |

**Regla de enforcement.** La **decisión** de política sigue en la capacidad (por ahora); el
**enforcement** de la versión y la publicación está en el backend. En una escritura, la capacidad no
vuelve a leer el contenido para comprobar el hash: entrega una intención y el backend la revalida
dentro de la misma operación que escribe. En una edición, la capacidad sí lee para calcular el
reemplazo y el delta de la aprobación, pero esa comprobación es **temprana y advisory**: la
autoritativa es la del backend con `replaceIfVersion`. El lock por `targetKey` del backend local
serializa a dos escritores internos entre la revalidación y la escritura; la publicación atómica
frente a lectores y procesos externos queda en P13.

## 4. Contratos propuestos

```ts
/** Identidad estable en el mundo de ejecución del backend. */
export interface FsTarget {
  readonly targetKey: string
  readonly displayPath: string
}

declare const fsVersionBrand: unique symbol

/** Versión opaca: la produce el backend, la política no la interpreta. */
export type FsVersion = string & { readonly [fsVersionBrand]: "FsVersion" }

export function asFsVersion(token: string): FsVersion

export interface FsInfo {
  readonly kind: "file" | "directory" | "other"
  readonly size?: number
}

export type FsObservation =
  | { readonly kind: "present"; readonly version: FsVersion }
  | { readonly kind: "absent" }

export type FsWriteIntent =
  | { readonly kind: "createIfAbsent" }
  | { readonly kind: "replaceIfVersion"; readonly version: FsVersion }

export interface FsWriteResult {
  readonly target: FsTarget
  readonly operation: "create" | "update"
  readonly bytes: number
  readonly version: FsVersion
  readonly before?: string | null
  readonly after?: string
}

export interface FsEditRequest {
  readonly oldText: string
  readonly newText: string
  readonly replaceAll?: boolean
}

export interface FsEditResult extends FsWriteResult {
  readonly replacements: number
}

/** Puerto del mundo de ejecución. */
export interface FsBackend {
  readonly writable: boolean
  resolve(path: string, signal?: AbortSignal): Promise<FsTarget>
  stat(target: FsTarget, signal?: AbortSignal): Promise<FsInfo | undefined>
  readText(
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<{ readonly text: string; readonly version: FsVersion }>
  list(
    target: FsTarget,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<readonly FsTarget[]>
  writeText?(
    target: FsTarget,
    content: string,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsWriteResult>
  editText?(
    target: FsTarget,
    edit: FsEditRequest,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsEditResult>
}

/** Fachada de la sesión: mismos métodos de hoy, sin `roots`. */
export interface FsService {
  readonly writable: boolean
  readonly limits: FsLimits
  resolve(path: string, signal?: AbortSignal): Promise<FsTarget>
  readTextFile(path: string): Promise<string>
  listDirectory(path: string): Promise<readonly string[]>
  stat(path: string): Promise<FsStat>
  writeTextFile(path: string, content: string, signal?: AbortSignal): Promise<FsWriteResult>
  editTextFile(path: string, edit: FsEditRequest, signal?: AbortSignal): Promise<FsEditResult>
  update(patch: FsPolicyUpdate): void
}
```

Notas de diseño:

- **`FsService` sigue hablando de nombres, no de targets**, para no romper las tools ni el modelo
  (`file_path`). `resolve` es la puerta que traduce el nombre al `FsTarget` del backend.
- **`roots` desaparece del contrato**: es configuración del backend local. Un backend de R2 usa un
  prefijo; uno de OPFS, un directorio; uno en memoria, nada.
- **Los límites son de la sesión, no del backend.** `FsService` conserva `limits`/`update` (6.5) y
  entrega la instantánea en cada operación; el backend no guarda estado de política. Así dos
  sesiones que comparten el mismo backend no comparten los límites.
- **El lock es del backend.** `localFileSystemBackend` serializa `writeText`/`editText` por
  `targetKey` con una cola de promesas. Es compartido entre sesiones porque el backend también lo
  es. No cubre lecturas concurrentes ni escritores externos: eso exige publicación atómica (P13).
- **`stat` no devuelve versión** (recomendación): la versión que usa la guarda es la de `readText`,
  que corresponde a los bytes leídos. Si una UI necesita metadata versionada, se decide en M10b-3.
- **`FsWriteResult.before`/`after`** permiten que un plugin de diff exista sin releer; su presencia
  es opcional porque un backend remoto puede no devolverla (M10b-9). El backend local los acota con
  `maxBytes` y normaliza a LF para el diff; no hay un `diffBasisMaxBytes` separado en M10b.
- **`LocalFileSystemPort`** es el puerto local, no el contrato de `fs`; se renombra desde
  `FileSystemPort` (M10b-14). Implementa `realPath`, `stat`, `readFile`, `readDir` y `writeFile`
  opcional.

## 5. Backend local

`capabilities/fs-local.ts` implementa `FsBackend` sobre `LocalFileSystemPort`:

- `localFileSystemBackend({ roots, fileSystem })` valida la forma de los roots y el puerto al
  construir. La existencia de cada root se resuelve en la primera operación con
  `createRootResolver`, que no memoriza un fallo, así que un root creado después se recoge sin
  remontar el backend. No guarda límites: cada operación recibe la instantánea de la sesión.
- `resolve(path)` usa `locate` si la ruta existe —incluye `.` y directorios— y `locateTarget` si no
  existe, para dar identidad a un destino nuevo. Un fallo que no sea «no existe» (escape, permiso)
  no cae a `locateTarget`.
- `stat(target)` lee metadata; `undefined` si no existe; `kind` distingue archivo, directorio y
  «otro».
- `readText(target, limits)` comprueba tipo y `maxBytes`, lee bytes, decodifica UTF-8 estricto y
  produce la versión con SHA-256 del contenido (decisión M10b-2).
- `list(target, limits)` exige directorio, aplica `maxEntries` y devuelve `FsTarget` hijos con la
  parte del directorio canónica y el nombre sin resolver (misma regla que la 6.1). El `targetKey`
  del hijo es la ruta de la entrada, no el destino de un symlink: `resolve` del mismo nombre vuelve
  a aplicar la contención y puede rechazarlo.
- `writeText(target, content, intent, limits)` se ejecuta bajo el lock del `targetKey`:
  1. comprueba texto y `maxBytes`;
  2. comprueba que el destino no sea directorio;
  3. revalida la intención: `createIfAbsent` rechaza un archivo existente; `replaceIfVersion` exige
     existencia y que el hash actual sea el de la versión observada;
  4. usa el contenido actual —ya leído para el hash— como `before`; `null` en una creación;
  5. escribe bytes;
  6. devuelve `{ target, operation, bytes, version, before, after }`.
- `editText(target, edit, intent, limits)` también corre bajo el lock: revalida la versión **antes**
  del reemplazo literal, lee el contenido, aplica `applyExactEdit` y escribe; una edición sobre
  contenido nuevo reporta «cambió», no «no se encontró el texto». Exige `replaceIfVersion`.
- El lock es una cola de promesas por `targetKey` (`Map<string, Promise<void>>`), compartida por
  todas las sesiones que usan el backend. Serializa mutaciones del mismo target; no bloquea lecturas
  ni escritores externos.

**Ventana de aprobación.** En una escritura, la capacidad no lee el contenido para comparar el hash
antes de pedir aprobación: solo consulta la observación, forma la intención y la entrega al backend,
que la revalida al escribir. En una edición, la capacidad lee para calcular el reemplazo y el delta,
y esa comprobación es temprana; el backend la repite bajo el lock con `replaceIfVersion`. Si el
archivo cambia mientras la persona decide, la escritura falla con `conflict` en lugar de pisarlo. Es
la diferencia principal con M10.

**Atomicidad y locks.** M10b incorpora un **lock por `targetKey`** en el backend local: las
mutaciones del mismo target se serializan con una cola de promesas, así la revalidación y la
escritura son una sola sección crítica frente a otros escritores internos. La publicación sigue
siendo `writeFile` directo, sin temporal ni `rename`: una lectura concurrente puede ver el archivo a
medio escribir y un proceso externo no pasa por el lock. La publicación atómica queda en P13.

## 6. Capacidad y política

`fsProvider({ backend, writable?, maxBytes?, maxEntries? })`:

- Valida al construir: backend obligatorio; `writable: true` exige `backend.writable` y
  `writeText`/`editText`; `maxBytes`/`maxEntries` son los límites iniciales de la sesión.
- `apply` guarda `Map<targetKey, FsObservation>` y los límites vivos **por sesión**; `update` cambia
  solo estos últimos.
- `readTextFile`: `resolve` → `stat`; si no existe, registra `absent` y falla `not_found` sin
  auditar; si no es archivo, `invalid_input`; audita; `readText(target, limits)` → registra
  `present` y devuelve texto.
- `writeTextFile`: `resolve` → `stat`; si existe y no hay observación, `conflict` sin pedir
  aprobación; si existe y la observación es `absent`, `conflict` (apareció después de observarlo
  ausente); si la observación es `present`, la intención es `replaceIfVersion`; si no existe, la
  intención es `createIfAbsent` **sin exigir lectura previa** (se conserva M10); pide aprobación con
  resumen y delta; delega en el backend con `limits`; registra la versión resultante.
- `editTextFile`: exige observación presente; `stat`; `readText(target, limits)` interna para
  calcular reemplazos y delta (sin registrar observación); comprueba que la versión actual sea la
  observada para dar un error temprano; pide aprobación; delega en el backend con `replaceIfVersion`
  y `limits`; registra la versión.
- `listDirectory`/`stat` delegan, pasan `limits` y traducen a rutas de presentación.
- `update` valida el parche y sustituye los límites de la sesión; no toca el backend.
- `guardWrite` conserva la comprobación de `writable` y `containment.mode === "read-only"`; la
  contención por llamada queda para M10b-6/P14.
- Auditoría: `capability.operation` con `irreversible` antes de delegar, como hoy.
- Tools: `fsTools`/`fsWriteTools` conservan nombres, esquemas y validación; solo cambian los tipos
  de resultado (`target`, `operation`, `version` opaca) y las descripciones dicen «backend» en vez
  de «roots». El `targetKey` es opaco y no se interpreta.

La política de observación sigue dentro de la capacidad en M10b. Pasarla a un plugin con
`fs/observed`/`fs/write-intent` es P14 (§11, M10b-15).

## 7. Plataformas y compatibilidad

- Deno/Node/Bun exportan un `LocalFileSystemPort` (hoy `FileSystemPort`) y la composición construye
  `localFileSystemBackend` + `fsProvider`. No se toca el contrato de plataforma salvo el nombre del
  tipo.
- Un runtime sin filesystem no monta `fs`; uno con R2/OPFS implementa `FsBackend` directamente, sin
  `realPath` ni symlinks. No se implementan esos backends en M10b (M10b-17).
- La capacidad `fs` sigue siendo una sola; `writable` distingue lectura de escritura. No se parte en
  `fs`/`fs-write` salvo decisión contraria (M10b-18).
- La matriz de portabilidad deja de decir «R2 o contenedor» como si el contrato lo soportara: dirá
  «contrato `FsBackend` disponible; backend R2 no implementado», y el navegador «OPFS posible;
  backend no implementado».
- El README separa «núcleo agnóstico» de «capacidad disponible»; no vuelve a decir que el harness
  soporta `fs` en Workers/navegador.

## 8. Documentación a corregir

1. **D130** ([`development-log.md`](../development-log.md)): la decisión pasa de «la guarda compara
   SHA-256» a «la guarda compara una versión opaca; el backend local usa SHA-256, no mtime». El
   fundamento (no usar la fecha) se conserva; el mecanismo deja de ser contrato.
2. **D132** (registrada): «El contrato de `fs` es un mundo de ejecución: `FsTarget`/`FsVersion`
   opacos y `FsBackend`; el filesystem local es un backend».
3. **D131 / [`plugin-first.md`](../plugin-first.md)**: M10b corrige el contrato y el backend; la
   política/tools siguen en P14. La tabla de desviación de M10 se actualiza (la fila del contrato
   deja de ser deuda; la de política sigue).
4. **[`fase-10-plan.md`](fase-10-plan.md)**: la §16 enlaza este plan y distingue contrato portable
   (M10b) de descomposición de política (P14).
5. **[`stroma-portabilidad.md`](../stroma-portabilidad.md)**: matriz y notas de Workers/navegador;
   `fs` local vs `FsBackend`; qué falta para un backend R2/OPFS.
6. **[`tesis-stroma-rorqual.md`](tesis-stroma-rorqual.md)**: tabla de puertos y de capacidades;
   `FsBackend` como puerto, `LocalFileSystemPort` como puerto local; `fs` opcional.
7. **[`guia-uso.md`](../../dev-docs/guia-uso.md)** y **[`confianza.md`](../../dev-docs/confianza.md)**: composición
   `localFileSystemBackend` + `fsProvider`; roots como política del backend local; la escritura no
   está contenida por un sandbox.
8. **[`mejoras-pendientes.md`](mejoras-pendientes.md)**: M10 apunta a M10b; P14 queda explícito.
9. **README**: tabla de plataformas y lista de documentos; enlace a este plan.

## 9. Entregas

1. **M10b.0 — Plan y decisiones.** ✅ Este documento; §11 resuelto.
2. **M10b.1 — Contrato y backend local.** ✅ Tipos opacos, `FsBackend` con límites por operación,
   `LocalFileSystemPort`, `localFileSystemBackend`, `resolvePath`, intención revalidada, lock por
   `targetKey`, `before`/`after`; pruebas de backend, de ruta y de concurrencia.
3. **M10b.2 — Capacidad y tools.** ✅ `fsProvider` sobre `FsBackend`, observación, aprobación, modo,
   tools y pruebas; prueba específica de cambio durante la aprobación.
4. **M10b.3 — Plataformas y exports.** ✅ Renombre del puerto, `mod.ts`, contrato de plataforma,
   ejemplos/composiciones y recuentos.
5. **M10b.4 — Documentación.** En curso: D130/D132, D131, tesis, portabilidad, guía, confianza,
   README, backlog y log.
6. **M10b.5 — Opcional según decisiones.** Pendiente: solo quedaría la publicación atómica y lo que
   P14 decida (eventos `fs/*`, política como plugin).

## 10. Pruebas previstas

- **Contrato**: `FsTarget`/`FsVersion` opacos; un backend falso en memoria devuelve una versión
  arbitraria y la capacidad la guarda sin interpretarla; `FsService` no expone `roots`.
- **Rutas**: `resolvePath` para existente, `.`, directorio, ausente con padre y ausente sin padre;
  escapes, symlinks y varios roots siguen igual.
- **Backend local**: lectura, listado, límites por operación, hash, `createIfAbsent` contra un
  archivo existente, `replaceIfVersion` contra versión vieja, ausencia, `editText` con la
  comprobación antes del reemplazo y `before`/`after`.
- **Concurrencia**: dos escrituras con la misma versión observada se serializan por el lock; una
  gana y la otra falla con `conflict`.
- **Capacidad**: lectura registra `present`/`absent`; crear un archivo nuevo no exige lectura
  previa; escribir uno existente sin lectura falla; una escritura correcta habilita la siguiente; la
  edición exige observación presente; aprobación `allow`/`deny`/`ask`; modo `read-only`; auditoría;
  dos sesiones comparten backend y el `update` de límites de una no cambia la otra.
- **Ventana de aprobación**: con política `ask`, se lee, se pide aprobación, se cambia el archivo
  por el puerto, se resuelve `allowed` y la escritura falla con `conflict` (no pisa).
- **Tools**: esquemas, validación, resultados con `target`/`operation` y retirada al desmontar.
- **Plataforma**: `LocalFileSystemPort` sigue cumpliendo el contrato; escritura/truncado/creación.
- **Replay**: sin cambios de formato; los fixtures existentes no cambian.
- **Verify**: `deno task verify` completo; recuentos actualizados.

## 11. Decisiones

No son `D` ni `Q` del backlog: son decisiones de esta corrección. Las estructurales ya están
resueltas (M10b-2, M10b-4, M10b-7, M10b-12 y M10b-24); al cerrar la entrega se registran como
`D132+` y, si afectan al backlog, como `Q` nuevas. La columna «Bloquea» dice qué entrega no puede
empezar sin resolverlas.

| ID      | Pregunta                                                                                      | Opciones                                                               | Recomendación                                                                                                                                                                | Bloquea |
| ------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| M10b-1  | ¿Cómo se representa `FsVersion`?                                                              | string plano, string marcado, objeto `{ token }`                       | String marcado (`asFsVersion`), como DSH; el runtime sigue siendo string                                                                                                     | M10b.1  |
| M10b-2  | ¿Qué versión produce el backend local?                                                        | SHA-256 del contenido (actual), identidad de stat (DSH), híbrido       | **SHA-256.** DSH usa stat de alta resolución, pero Deno solo da ms y reintroduce metadata; el coste está acotado por `maxBytes` y la versión opaca permite cambiarlo después | M10b.1  |
| M10b-3  | ¿`FsInfo` lleva versión?                                                                      | Sí, para metadata versionada; no, la versión sale de `readText`        | No; evita dos monedas de versión y una lectura extra                                                                                                                         | M10b.1  |
| M10b-4  | ¿Se registra la ausencia?                                                                     | Solo `present`; `present`/`absent`                                     | `present`/`absent`; crear un archivo nuevo **no** exige observación (se conserva M10)                                                                                        | M10b.2  |
| M10b-5  | ¿La aprobación sigue siendo por escritura?                                                    | Por escritura (actual), solo escalada de sandbox (DSH), híbrida        | Por escritura en M10b; la política de autorización se decide en P14                                                                                                          | M10b.2  |
| M10b-6  | ¿Dónde vive la contención?                                                                    | Modo de sesión en la capacidad (actual), política/backend por llamada  | Modo de sesión en M10b; contención por llamada es P14                                                                                                                        | M10b.2  |
| M10b-7  | ¿M10b implementa atomicidad y lock?                                                           | Escritura directa (actual), temporal+`rename`+`fsync`, lock por target | **Lock por `targetKey` en el backend local; publicación atómica en P13.** El lock hace que la revalidación y la escritura sean una sección crítica                           | M10b.1  |
| M10b-8  | ¿El backend local crea directorios padre?                                                     | Exigir padre (actual), `mkdir` recursivo (DSH)                         | Exigir padre en M10b; `mkdir` es una mutación distinta (P13)                                                                                                                 | M10b.1  |
| M10b-9  | ¿El resultado lleva `before`/`after`?                                                         | Siempre, opcional, nunca                                               | Opcional; el local los devuelve acotados por `maxBytes` y normaliza a LF para el diff                                                                                        | M10b.1  |
| M10b-10 | ¿La fachada `FsService` usa nombres o targets?                                                | Nombres (actual), targets, ambas                                       | Nombres + `resolve` expuesto; las tools no cambian                                                                                                                           | M10b.1  |
| M10b-11 | ¿Se expone `roots` en `FsService`?                                                            | No, solo el backend; sí, como metadata                                 | No; roots es configuración del backend local                                                                                                                                 | M10b.1  |
| M10b-12 | ¿Quién posee `limits` y `update`?                                                             | Backend, capacidad, ambos                                              | **Capacidad**, por sesión (6.5); el backend recibe `FsLimits` en cada operación y no guarda estado de política                                                               | M10b.1  |
| M10b-13 | ¿Taxonomía de errores `FS_*` o códigos genéricos?                                             | Genéricos (`conflict`, `invalid_input`, …), `FS_*` (DSH), ambos        | Genéricos en M10b; `FS_*` solo si una tool necesita ramificar                                                                                                                | M10b.1  |
| M10b-14 | ¿Se renombra `FileSystemPort` a `LocalFileSystemPort`?                                        | Mantener el nombre, renombrar con alias, renombrar sin alias           | **Renombrar sin alias** (pre-1.0); alcanza `fs`, `instructions.ts`, el contrato de plataforma y los tests                                                                    | M10b.1  |
| M10b-15 | ¿Se añaden `fs/observed`/intents ahora?                                                       | Ahora, en M10b; después, en P14                                        | Después; M10b no necesita eventos y P14 los define con la política                                                                                                           | M10b.2  |
| M10b-16 | ¿M10b incluye la descomposición de política/tools de P14?                                     | Sí, en M10b; no, P14 separado                                          | Separado; M10b corrige contrato y backend, P14 la política                                                                                                                   | M10b.2  |
| M10b-17 | ¿Se implementa un backend R2/OPFS?                                                            | Sí, en M10b; no, solo contrato y docs                                  | No; contrato y documentación ahora, backend cuando haya target real                                                                                                          | M10b.3  |
| M10b-18 | ¿`fs` es una capacidad o dos (lectura/escritura)?                                             | Una con `writable`; dos capacidades                                    | Una; el puerto y la composición ya distinguen lectura y escritura                                                                                                            | M10b.3  |
| M10b-19 | ¿`defaultComposition` monta `fs`?                                                             | No (actual), sí con backend local                                      | No; sigue siendo opt-in y explícito                                                                                                                                          | M10b.3  |
| M10b-20 | ¿Compatibilidad de la API vieja?                                                              | Ruptura pre-1.0; alias `FileSystemPort`/`FsFileVersion`                | Ruptura pre-1.0, sin alias; el repo es el único consumidor                                                                                                                   | M10b.1  |
| M10b-21 | ¿Se añaden ventanas de lectura, numeración de líneas o `read_image`?                          | Sí, en M10b; no, entrega posterior                                     | No; son tools/lectura, no el contrato de escritura                                                                                                                           | —       |
| M10b-22 | ¿Se implementa `mkdir`/`rm`/`mv`?                                                             | Sí, en M10b; no, P13                                                   | No; P13                                                                                                                                                                      | —       |
| M10b-23 | ¿El fallo por cambio durante la aprobación se reintenta solo?                                 | Reintentar, fallar y pedir releer, fallar sin más                      | Fallar con `conflict` y remedio «releer y reintentar»; no reintentar solo                                                                                                    | M10b.2  |
| M10b-24 | ¿El lock, si existe, es por sesión o por backend compartido?                                  | Por sesión, por backend/plataforma, por proceso                        | **Por backend/plataforma**, por `targetKey`: el backend local es compartido y serializa entre sesiones                                                                       | M10b.1  |
| M10b-25 | ¿La documentación dice «Workers soporta fs» o «contrato disponible, backend no implementado»? | Frase actual, frase precisa                                            | Frase precisa: núcleo agnóstico, `fs` opcional, backend R2/OPFS no implementado                                                                                              | M10b.4  |
| M10b-26 | ¿La versión es comparable entre backends?                                                     | Sí, formato común; no, solo mismo backend                              | No; cada backend produce su token y la comparación es local a él                                                                                                             | M10b.1  |
| M10b-27 | ¿`before`/`after` normalizan finales de línea?                                                | No, tal cual; sí, LF para el diff                                      | LF para el diff y conservar el original en la escritura (decisión del backend)                                                                                               | M10b.1  |

## 12. Riesgos y límites

- **Ruptura de API.** `FsFileVersion`, `roots` y `FileSystemPort` desaparecen o cambian; el repo es
  el único consumidor, pero la documentación y los ejemplos deben actualizarse a la vez.
- **Rendimiento y alcance del hash local.** Releer y hashear en cada lectura/mutación cuesta más que
  un `stat`; es el precio de detectar contenido, no metadata. Está acotado por `maxBytes`, pero un
  archivo existente mayor que `maxBytes` no se puede sobrescribir. Cambiar a identidad de stat queda
  como opción futura, no como decisión de M10b.
- **Portabilidad no probada.** El contrato queda neutral, pero sin un backend R2/OPFS real no se
  demuestra; los tests usarán un backend en memoria con `targetKey`/versión arbitrarios.
- **Lock parcial.** El lock por `targetKey` serializa escritores internos, no lectores ni procesos
  externos. Una lectura concurrente puede ver un archivo a medio escribir; la publicación atómica
  sigue en P13.
- **Atomicidad incompleta.** M10b añade el lock, así que dos escritores internos no se pisan; sin
  `rename`/`link` la ventana frente a lectores y procesos externos sigue (P13). M10b cierra la
  ventana de la aprobación, no la del sistema de archivos.
- **Doble trabajo con P14.** Mover política a plugins después de M10b exige volver a tocar
  `fsProvider`; el contrato de M10b debe dejar los seams listos (intención y observación) aunque los
  eventos lleguen en P14.
- **Alcance.** Este plan puede crecer hacia P14; la separación M10b/P14 es explícita para evitarlo.

## 13. Relación con otras deudas

- **P13** sigue con publicación atómica, `mkdir`/`rm`/`mv`, binarios, formateadores, fusión de
  ediciones y guarda por descriptor. M10b-7 ya decidió: lock sí, atomicidad no; M10b-8 mantiene
  «exigir padre».
- **P14** sigue con la descomposición plugin-first de `fs`, `shell` y `web`: observación como
  plugin, autorización como política, contención por llamada, tools y presentación separadas.
- **P12** (watcher de instrucciones, windows de lectura, etc.) no se toca aquí.
- **M14** depende de que la política sea reemplazable; M10b no la hace reemplazable, P14 sí.

## 14. No objetivos

- Implementar Workers/R2 u OPFS en esta entrega.
- Un gestor de plugins en runtime o un loader YAML.
- Cambiar el formato `.jsonl` o el replay.
- Rediseñar la aprobación o la contención más allá de lo que exige el contrato.
- Convertir `fs` en un VFS completo con permisos POSIX, symlinks remotos o atributos.
- Resolver la portabilidad de `shell` o del transporte en Workers.
