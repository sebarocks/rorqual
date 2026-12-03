# Plan de la Fase 17 — `fs` atómico, plugin-first y patch (P13 + P14 + `apply_patch`)

> **Histórico.** Fase cerrada por D240–D261 y sustituida por entregas posteriores. Se conserva como
> registro de diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md). Las entregas E17.1–E17.5 están implementadas: puerto atómico,
> observación como plugin, mutaciones por familia, `apply_patch` y resultado compacto.


## Metadatos

| Campo        | Valor                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Deuda **P13** ([`archive/fase-10-plan.md`](fase-10-plan.md#L314-L318)) y **P14** ([`plugin-first.md`](../plugin-first.md#L161-L170)); contrato y backend de M10b ([`archive/fase-10b-plan.md`](fase-10b-plan.md)); el `apply_patch` que P13 listaba en **P41**, retirada por D259; comparación con DSH, Codex, Autolith, opencode y hermes |
| Estado       | **Plan aprobado, sin código.** Decisiones **D240–D261** resueltas; entregas **E17.1–E17.5** pendientes                                                                                                                                                                                                                                                  |
| Decisión     | La fase une P13 y P14 en un solo recorrido: **invariantes del backend primero, política de observación como plugin después, superficie de mutación sobre la forma final**, más `apply_patch` y el resultado compacto. El enforcement no se mueve (D131); la autorización no se duplica (D244)                                                           |
| Alcance      | Publicación atómica y guarda por descriptor; observación como plugin con `fs/*`; `mkdir`/`rm`/`mv`, symlinks y bytes; `apply_patch` compatible con Codex; resultado para el modelo separado del diff; presentación y cierre documental                                                                                                                  |
| Portabilidad | El contrato queda listo para un backend sin filesystem local (R2/OPFS): **`FsBackend` inyectable en la composición, features por backend y tools por familia** (D251–D254). La plataforma Workers y los backends remotos quedan en **P47**/**P48**                                                                                                      |
| Verificación | `deno task verify` verde con tests nuevos de puerto, backend, política, tools, patch y proyección del resultado; backend remoto falso; `smoke:fs` opcional (§7)                                                                                                                                                                                         |
| Deuda        | Cierra **P13** (con alcance reducido por D248) y **P14**, y retira **P41** (D259); abre **P42**, **P43** (diseño cerrado en D258) y **P44–P48**                                                                                                                                                                                                         |

## 1. Punto de partida

**Qué existe.** La capacidad `fs` escribe y edita con guarda de contenido, aprobación por llamada,
modo y auditoría. El contrato ya separó identidad, versión y backend (M10b), y el backend local
serializa mutaciones por `targetKey`. Lo que falta es lo que P13 y P14 registran.

| Pieza             | Dónde                                                                                                                                                                  | Qué aporta hoy                                                                                               | Qué le falta                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| Contrato de `fs`  | [`contracts.ts`](../../rorqual/src/contracts.ts#L2102-L2250)                                                                                                              | `FsTarget`/`FsVersion` opacos, intención `createIfAbsent`/`replaceIfVersion`, resultado con `before`/`after` | Mutaciones que no son texto (bytes, directorios, borrado, movimiento, symlink) y hooks `fs/*` |
| Backend local     | [`fs-local.ts`](../../rorqual/src/capabilities/fs-local.ts#L223-L340)                                                                                                     | `resolve`/`stat`/`readText`/`list`/`writeText`/`editText` bajo lock por `targetKey`                          | Publicación atómica, lectura acotada por descriptor, `mkdir`/`remove`/`rename`/`symlink`      |
| Puerto local      | [`fs-local.ts`](../../rorqual/src/capabilities/fs-local.ts#L65-L72), [Deno](../../platforms/deno/src/platform.ts#L45-L57), [Node](../../platforms/node/src/platform.ts#L63-L76) | `stat`, `readFile`, `writeFile` directo, `readDir`, `realPath`                                               | `writeFile` no es atómico; Bun reusa el puerto de Node                                        |
| Política de rutas | [`paths.ts`](../../rorqual/src/capabilities/paths.ts#L180-L190)                                                                                                           | Roots canónicos, contención de `..` y symlinks                                                               | `locateTarget` exige que el padre exista: crear directorios no está representado              |
| Capacidad         | [`fs.ts`](../../rorqual/src/capabilities/fs.ts#L106-L387)                                                                                                                 | Observación en un `Map` por sesión, `authorize`, `guardWrite`, límites vivos, auditoría                      | La observación es una rama interna, no un componente; no hay intención publicada              |
| Hooks             | [`contracts.ts`](../../rorqual/src/contracts.ts#L1673-L1732)                                                                                                              | `tools.pre_execute`, `tools.post_execute`, `capability.operation`, `approval.settled`, contexto y extensión  | No existe ningún `fs/*`                                                                       |
| Aprobación        | [`approval.ts`](../../rorqual/src/capabilities/approval.ts#L128), [`contracts.ts`](../../rorqual/src/contracts.ts#L2476-L2499)                                               | Política por `kind`/`tool`/`input`, sin `details`; por defecto `ask`                                         | Nada que cambiar: es el seam que P14 necesita                                                 |
| Composición       | [`composition.ts`](../../rorqual/src/composition.ts#L486-L497) y presets ([`#L320-L344`](../../rorqual/src/composition.ts#L320-L344))                                        | Nodo `fs` + `fs-tools` + `fs-write-tools`; `work` declara `fs.write`                                         | Falta el nodo de política de observación y una opción para inyectar `FsBackend`               |
| Presentación      | [`tool-view.ts`](../../rorqual/src/tool-view.ts#L194-L196), [`acp/content.ts`](../../rorqual/src/acp/content.ts#L143-L177)                                                   | Diff genérico desde `before`/`after`, con tope en ACP                                                        | El resultado lleva `before`/`after` al modelo: falta la proyección y el metadato de UI (D257) |

**Qué falta.** Publicación atómica y guarda por descriptor (P13); `mkdir`/`rm`/`mv`, symlinks y
bytes (P13); observación como plugin con eventos de intención (P14); `apply_patch` y el
resultado compacto (D257). La autorización y la contención por llamada están en la tabla de P14,
pero esta fase decide no duplicar la primera (D244) y aplazar la segunda con diseño cerrado (D245,
D258).

**Lo que se toma de los harnesses estudiados.** La fase no inventa el camino: copia el patch de
Codex (gramática, matching, aprobación por parche y `Move to`), los eventos de intención y la
separación entre resultado del modelo y metadato de UI de DSH, y la revisión opaca de Autolith.
Donde Rorqual se aparta lo dice la decisión: guarda obligatoria (D243), `Add` sin pisar, unicidad
del match, sin rollback transaccional y contención por backend (D258).

**La puerta de portabilidad.** El contrato de `fs` ya es portable: `FsTarget`/`FsVersion` opacos y
`FsBackend` como mundo de ejecución (D132). Pero hoy **la composición no puede usarlo**: exige
`fileSystem` y `pathPort` ([`composition.ts`](../../rorqual/src/composition.ts#L157-L162)), falla sin
ellos ([`#L387-L389`](../../rorqual/src/composition.ts#L387-L389)) y construye siempre
`localFileSystemBackend` ([`#L489`](../../rorqual/src/composition.ts#L489)); el contrato de plataforma
identifica `fs` con ese puerto local
([`contract.ts`](../../tools/platform-contract/contract.ts#L130-L139)). Un target Workers o navegador
implementaría `FsBackend` sobre R2 u OPFS, no `LocalFileSystemPort`: sin un cambio de composición,
no llega. La fase añade esa puerta (D251) en vez de dejarla para después, porque el resto de las
decisiones tocan la misma superficie.

**Por qué juntas y no en dos fases.** Las dos deudas tocan el mismo camino de escritura y hoy se
cruzan:

| Tema                                | P13 | P14                         | Decisión de la fase                           |
| ----------------------------------- | --- | --------------------------- | --------------------------------------------- |
| Publicación atómica                 | Sí  | Sí (fila compartida)        | E17.1, en el backend                          |
| Observación por sesión              | —   | Sí (plugin + `fs/observed`) | E17.2, con la guarda intacta                  |
| Autorización dentro de la capacidad | —   | Sí (política sobre el seam) | D244: se queda en el seam `approval`          |
| Contención por llamada              | —   | Sí (compartida con `shell`) | D245/D258: backend confinado, diseño cerrado  |
| Mutaciones nuevas                   | Sí  | —                           | E17.3, en forma plugin-first desde el día uno |
| Backend sin filesystem local        | —   | —                           | D251–D254, contrato y composición             |
| `apply_patch` y resultado compacto  | —   | —                           | D255–D257, E17.4–E17.5                        |

Hacer P13 antes de P14 sin este plan obligaría a reescribir el mismo `writeText` dos veces. La forma
final se fija ahora y cada entrega construye sobre ella.

## 2. Objetivo y límites

**Objetivo.** Que escribir en el workspace sea **seguro frente a lectores y fallos** (publicación
atómica, lectura acotada por descriptor) y **extensible sin recompilar el núcleo** (la observación
es un componente; las mutaciones son tools sobre un puerto). Al terminar, P13 y P14 quedan cerradas
y M14 (extensiones por perfil) puede reemplazar la política de escritura sin sustituir la capacidad.
Además, el contrato y la composición quedan listos para montar `fs` sobre un backend sin filesystem
local (R2/OPFS), sin implementar ese backend en esta fase. Y la edición gana el patch de Codex con
la guarda de Rorqual (D255), con el resultado para el modelo separado del diff (D257).

**Límites.** No hay plataforma Workers ni backend R2/OPFS (**P47**/**P48**), ni backend `fs`
confinado por sandbox (P43, con diseño cerrado en D258), ni fusión de ediciones (P42), ni borrado
recursivo (P45), ni cambios en `shell`/`web` (P46). `apply_patch` entra (D255), pero no admite
binarios, symlinks, directorios ni rollback transaccional. No hay multi-edit: el patch cubre la
edición múltiple. El modo de ejecución, los límites de sesión, la aprobación y la auditoría
conservan su comportamiento actual. El store de sesiones (`.jsonl`) no cambia de versión: en
Workers/navegador necesitará DO SQLite o IndexedDB, que es parte de **P48**. Los formateadores no
son deuda: tras E17.2 son una autoextensión sobre los hooks de escritura (D259), y el núcleo
conserva la escritura de texto exacto.

## 3. Decisiones (resueltas)

**D240 · La Fase 17 une P13 y P14 y ordena invariantes → política → superficie.** E17.1 puerto y
backend atómicos; E17.2 observación como plugin; E17.3 mutaciones nuevas; E17.4 `apply_patch`; E17.5
resultado compacto, presentación, documentación y cierre. La separación de módulos cierra la última
fila de la tabla de P14: `fs.ts` (capacidad y servicio), `fs-observation.ts` (política),
`fs-tools.ts` (tools) y `fs-local.ts` (backend); la presentación sigue en `tool-view.ts`, que no
conoce `fs`. Ninguna entrega cambia el contrato de sesión ni el formato `.jsonl`.

**D241 · La publicación atómica es una invariante del backend; el puerto local la implementa.** La
garantía es que un lector ve el contenido viejo **o** el nuevo completo, no el mecanismo.
`LocalFileSystemPort` la cumple con un temporal exclusivo en el mismo directorio, `syncData` del
temporal y `rename` para reemplazo; la creación guardada publica con `link`, que nunca reemplaza a
un creador concurrente. Un backend remoto la cumple como pueda —un `PUT` atómico y un `PUT`
condicional para la guarda— y no implementa este puerto. `writeFile` directo desaparece del puerto
local (ruptura pre-1.0, como M10b-14). El modo del archivo se conserva en POSIX; la DACL de Windows
y los enlaces a directorio quedan en **P44**. No se promete `fsync` del directorio: la durabilidad
ante un corte de energía no forma parte de la garantía. Si el puerto informa `NotSupported` para
`link`, la creación cae a comprobar ausencia y `rename`, con la ventana documentada.

**D242 · La guarda por descriptor es local; la versión sigue siendo opaca.** En el backend local,
`readFile(path, maxBytes?)` lee sobre el descriptor abierto (`stat` del descriptor y lectura
acotada) y la versión es SHA-256 del contenido leído (D132). No se guarda un descriptor entre
operaciones: una sesión no retiene fds y el lock por `targetKey` sigue siendo la sección crítica de
la mutación. El contrato solo exige que la lectura sea acotada y que la versión salga de **esa misma
lectura**; un backend remoto puede usar el ETag del objeto, porque la versión es opaca y no se
compara entre backends (M10b-26).

**D243 · La observación es un plugin con tres hooks.** `fs/observed` es `serial` (el plugin anota la
observación; nadie la cambia) y `fs/write-intent`/`fs/edit-intent` son `waterfall` (la política
decide la intención, la rechaza con código o veta). `fsObservationPolicy` mantiene el mapa por
sesión que hoy vive en la capacidad. Sin decisión válida, la mutación **falla cerrada**; la
composición de capacidades y el preset `work` montan la política estándar. El fallo es en la llamada
y no en el montaje, como en `approval`: un árbol sin política arranca y toda escritura se deniega,
que es lo que permite probar el borde sin una composición aparte.

**D244 · No hay una segunda política de autorización.** `approval` sigue siendo el único seam y la
capacidad conserva la llamada y el _framing_ (`kind`, `summary`, `details`). `ApprovalPolicyContext`
ya recibe `kind`, `tool` e `input` —con `path` en una escritura—, que es lo que una política
necesita para decidir por ruta: no hay que ampliar el contrato ni añadir un servicio
`fsApprovalPolicy`. [`plugin-first.md` §10](../plugin-first.md#L224-L232) prohíbe duplicar la política
en dos capas, y esta fase lo aplica.

**D245 · La contención por llamada de `fs` es del backend; el modo se queda en el núcleo.** El
`containment.mode === "read-only"` de la capacidad es una invariante, no una política. Confinar
mutaciones de archivo exige un backend confinado (o delegarlas a un proceso envuelto), que esta fase
no implementa: se abre **P43** con el diseño de D258 y se documenta en
[`confianza.md`](../../dev-docs/confianza.md). `shell` no cambia.

**D246 · Superficie de mutación nueva, en forma plugin-first.** Tools y métodos de servicio:
`make_dir` (crea padres por defecto), `remove_path` (un archivo, o un directorio **vacío** cuando el
backend declara `dirs`), `move_path` (sin sobrescribir; el backend local la implementa con `rename`,
un backend remoto solo la declara si puede ofrecerla), `create_symlink` (destino canónico dentro de
los roots; solo si el backend declara `links`) y `read_binary_file`/`write_binary_file` (el servicio
trabaja con bytes; base64 es solo el esquema de la tool). El borrado recursivo queda en **P45**.
Cada una de estas operaciones es una **feature** del backend (D252): sin feature, la tool no se
registra, no es una tool que falla.

**D247 · Dos clases de aprobación.** `fs.write` cubre crear, reemplazar, editar, `mkdir`, symlink y
bytes; `fs.delete` cubre `remove_path` y el origen de `move_path`. Un `kind` sin regla se pregunta
(la política por defecto es `ask`), así que un despliegue que hoy solo declara `fs.write` no
autoriza borrados por accidente. `kinds` de la composición gana `fs.delete` cuando hay escritura; el
preset `work` declara `fs.write` y `fs.delete`, porque su árbol monta las familias de mutación
disponibles y la lista es declarativa. La autoridad efectiva de un subagente es la política del
padre degradada (**D195**), donde `ask` se convierte en `deny`: un hijo no abre solicitudes de
borrado.

**D248 · Se mantiene §15 de la fase 10, salvo el patch.** Entran `apply_patch` y su gramática
(D255), que era la excepción razonable: es la interfaz que los modelos ya conocen. Siguen fuera la
fusión de ediciones concurrentes (**P42**); los formateadores dejan de ser deuda (D259). La
«superficie HTTP dedicada al diff» se cierra sin endpoint: el diff pasa a ser **metadato de UI**
(D257), no contenido del mensaje al modelo; un recorte por ventana sería una necesidad de cliente,
no del contrato.

**D249 · `shell` y `web` se revisan, no se tocan.** Dictamen contra el checklist de
[`plugin-first.md` §7](../plugin-first.md#L120-L135): el contrato, el enforcement, el puerto, las tools
y la presentación cumplen; la allowlist y el modo no son reemplazables por composición, y eso queda
en **P46**. No hay cambios de código en la fase. **D261 rediseña P46**: la salida no es hacer
reemplazable la allowlist, sino retirarla y dejar la puerta en contención + aprobación.

**D250 · Compatibilidad.** `FsService` conserva nombres, `writable` y `limits`; las tools existentes
(`read_file`, `list_dir`, `write_file`, `edit_file`) conservan nombre, esquema y semántica; el
store, el replay y el contrato de sesión no cambian **salvo el campo aditivo `toolResult` de D257**.
Los hooks `fs/*` son opcionales para un árbol que no los monte, pero sin política de observación la
escritura falla cerrada: un despliegue con `fs` escribible debe montar el componente. Los
componentes de tools pueden partirse en familias (D252) sin que cambie el nombre de ninguna tool.

**D251 · La composición monta `fs` sobre un `FsBackend` inyectable.**
`CapabilitiesCompositionOptions` gana `fsBackend?: FsBackend`; sin él, el default sigue siendo
`localFileSystemBackend` sobre `fileSystem`, así que Deno, Node y Bun no cambian. Los presets
`explore`/`work` usan el mismo backend inyectado. `fileSystem` deja de ser obligatorio cuando hay
`fsBackend` y la composición no aporta instrucciones ni skills (sus únicos otros consumidores);
`pathPort` solo se exige con `shellCommands`. `PlatformCapabilities.fs` sigue significando **el
puerto local**, como `sandbox` significa un backend del host y no un puerto (D233): un backend
R2/OPFS es una decisión de composición y no cambia la declaración de plataforma, así que el contrato
de plataforma no se toca.

**D252 · El backend declara features y las tools se registran por familia.** `FsBackend` gana
`features: FsFeatures` —`write`, `bytes`, `dirs`, `move`, `links`; la lectura siempre está— y el
constructor de la capacidad exige coherencia entre feature y método (`features.move` ⇒ `move` es una
función, y al revés). Las tools se parten en familias (`fsTools` lectura, `fsWriteTools` texto,
`fsDirTools`, `fsMoveTools`, `fsLinkTools`, `fsByteTools`) y la composición monta solo las que las
features permiten. Un backend parcial —R2: sin directorios, sin symlinks, sin rename— nunca expone
una tool que falle por método ausente; el anti-patrón que `fsWriteTools` ya evita. El backend local
declara todas y el preset `work` sigue montándolas todas.

**D253 · Base64 host-free en el núcleo.** El esquema de las tools binarias usa un codificador propio
en el núcleo, no `btoa`/`atob`: no son universales para bytes grandes y `Uint8Array.toBase64` no
está en todos los runtimes. Es el único punto de la fase donde una API de host podía colarse en el
núcleo, y `check:no-host` no lo detectaría porque no es `Deno.*` ni `node:*`.

**D254 · Verificación de portabilidad con un backend remoto falso.** Los tests montan la composición
con un `FsBackend` en memoria que simula R2/OPFS —sin `realPath`, sin directorios, sin symlinks, sin
`rename` y con features reducidas— y comprueban que solo existen las tools declaradas, que la
escritura y la guarda funcionan por versión opaca, y que el resto no se registra ni se puede llamar.
`check:no-host` sigue cubriendo los módulos nuevos. La plataforma Workers y los backends R2/OPFS
reales quedan en **P47**/**P48**; esta fase no implementa ninguno de los dos.

**D255 · `apply_patch` habla la gramática de Codex y aplica la guarda de Rorqual.** Entra el patch
de Codex con sus marcadores (`*** Begin Patch`/`*** End Patch`, `Add File`, `Delete File`,
`Update File`, `*** Move to:`, `@@` y `*** End of File`), parser tolerante con espacios y heredoc, y
`Parser` incremental opcional. Se **rechaza** `*** Environment ID:`: Rorqual no tiene turnos
multi-entorno y aceptarlo enrutaría mal. Diferencias deliberadas, donde Rorqual es más estricto:

- **Matching**: misma escalera que Codex —exacto, sin espacios finales, sin espacios a ambos lados—,
  búsqueda monótona y anclas `@@`/`*** End of File`, pero **la coincidencia debe ser única en los
  tres niveles**; si no lo es, `invalid_input` con el remedio de dar más contexto. Cuando el match
  no es exacto, el resultado lo dice (`fuzzy: true`) y el diff de la aprobación muestra el texto
  real que se toca.
- **`Add`** no pisa: intención `createIfAbsent`; si existe, `conflict`. **No crea directorios
  padre** (a diferencia de Codex): hace falta `make_dir`, y el error lo dice.
- **`Update`** exige lectura previa y usa `replaceIfVersion` con la versión de la lectura de la
  pre-validación, como `edit_file` (D260). Sin observación, `conflict` con remedio «leer y reintentar».
- **`Delete`** solo borra archivos (no directorios), con `fs.delete`; los directorios son
  `remove_path` y el borrado recursivo es P45.
- **`Move to:`** exige la feature `move`, no sobrescribe el destino y se implementa como crear el
  destino con el contenido ya parcheado (`createIfAbsent`) y borrar el origen; no es atómico como
  conjunto, aunque cada paso lo sea por el backend.
- **Sin binarios, symlinks ni directorios** en la gramática, y **sin multi-edit**: el patch cubre la
  edición múltiple y no se adopta el `edits[]` de pi/UniiChat.
- **Pre-validar todo antes de escribir**: parseo, resolución, contenido nuevo e intención de cada
  hunk. Un fallo de validación no deja ningún archivo tocado. Después se aplica **secuencialmente**
  bajo el lock de cada target; si una escritura falla se detiene y devuelve
  `{ applied, failed, partial: true }`, sin fingir una transacción ni hacer rollback.
- **Límites** del provider: `maxPatchFiles` (20 por defecto) y `maxPatchBytes` (512 KiB por
  defecto); el contenido de cada archivo sigue acotado por `maxBytes`.
- **Tool**: `apply_patch` en la familia `fsPatchTools`, que se monta si el backend declara `write`
  (los hunks con `Move to:` fallan en la pre-validación si no hay `move`). `authority: "service"`,
  como el resto de mutaciones.

**D256 · Una sola aprobación `fs.patch`, con el input estructurado.** El patch se autoriza **una
vez**, después de pre-validar y antes de la primera escritura, con una clase propia `fs.patch`:
`input` es `{ files: [{ path, operation }] }` (no el texto crudo), de modo que una política puede
decidir por ruta, y `details` lleva el diff unificado por archivo, acotado y resumido si excede el
tope. `summary` cuenta las operaciones («Apply patch: 2 updates, 1 add»). Una clase nueva hace que
un despliegue que hoy solo declara `fs.write` sea **preguntado** por los parches hasta que añada
`fs.patch`: nadie autoriza patches por accidente. `kinds` de la composición y el preset `work`
declaran `fs.patch`. Un parche con borrados se cubre con esa misma decisión; un despliegue que
quiera prohibir solo los borrados niega `fs.patch` o mira `input.files`.

**D257 · El resultado para el modelo se separa del diff.** `ToolDefinition` gana una proyección
opcional `modelResult(result)`. `agent.ts` envía al modelo la salida de esa proyección cuando
existe, y el resultado completo cuando no; en ambos casos guarda el resultado completo en un campo
opcional `toolResult` del mensaje `tool`, que es **metadato de UI**. El validador del store gana la
regla (`toolResult` solo en rol `tool`) y el `.jsonl` **no cambia de versión**: el campo es aditivo
y opcional. Si el proyecto prefiere disciplina estricta de formato, se sube a v7 con migración
trivial. Las tools de `fs` proyectan
`{ path, operation, bytes, version?, replacements?, applied?, partial? }`; `read_file` sigue
devolviendo el contenido, que es lo que el modelo necesita.
[`acp/content.ts`](../../rorqual/src/acp/content.ts#L143-L177) y
[`tool-view.ts`](../../rorqual/src/tool-view.ts#L194-L196) leen `toolResult` y caen al contenido cuando
falta (sesiones viejas). Reescribir un archivo de 100 KB deja de mandar `before` + `after` (~200 KB)
al modelo en cada llamada.

**D258 · La contención de `fs` es un backend confinado con el modo por llamada (P43).** Se adopta la
forma de DSH: un backend que envuelve al local y aplica la frontera de la **mutación** —`read-only`
deniega todo, `workspace-write` solo admite destinos canónicos dentro del workspace, `full` no
envuelve—, resuelto **por llamada** desde el `containment` de la sesión, que es el único sitio que
conoce el modo. Las **lecturas siguen acotadas a los roots** de Rorqual (DSH las deja libres porque
su backend no tiene roots; copiar eso ampliaría la superficie sin ganancia). **No hay escalado por
aprobación**: una denegación es terminal y cambiar de modo exige sesión nueva (D237), a diferencia
de DSH. **No hay temporales fuera del workspace**: el sandbox de procesos de la Fase 16 da un `/tmp`
privado por proceso, así que un archivo escrito por `fs` en el `/tmp` del host no lo vería el
comando; abrirlo exigiría compartir la raíz temporal y queda como deuda de P43. La instantánea que
recibe el backend (`FsLimits` hoy) crecerá a `{ limits, containment: { mode, roots } }` en P43; la
capacidad conserva `guardWrite` como fallo rápido y **el backend es la autoridad**. La denegación es
`permission_denied` con la marca `[sandbox: file access denied under <mode> mode]`, la misma que usa
`shell`. `PlatformCapabilities` no cambia: el backend es una decisión del host, como el sandbox
(D233). La implementación sigue en **P43**; esta fase cierra el diseño para no volver a decidirlo.

**D259 · P41 se retira: el formateador es una autoextensión, no deuda del núcleo.** Un formateador
por tipo de archivo no necesita nada del núcleo: necesita una costura **después de la mutación**, que
es exactamente la que crea E17.2 con `fs/observed` y los hooks de intención. La tabla de costuras de
[`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md#L493) ya registraba «Formatter tras edición» como
**costura ausente**; con los hooks de escritura de esta fase la costura existe, y el formateador pasa
a ser una autoextensión del usuario, con su propia aprobación y su propio coste (una segunda
escritura). Por eso P41 deja de ser deuda: no se planifica, no se reabre y no aparece en el cierre de
la fase. El núcleo conserva lo que ya decidió D248: escribe texto exacto, sin entender el lenguaje
del archivo. Esto no reabre la otra exclusión de D248: la fusión de ediciones concurrentes sigue en
P42.

**D260 · La base de la edición es la lectura que aprueba, no la que leyó el modelo.** Para `edit_file`
y para los `Update` de `apply_patch`, la intención `replaceIfVersion` usa la versión de la lectura
hecha **en la misma llamada**, antes de `authorize`; la versión que el modelo observó turnos atrás
deja de bloquear la edición y solo se usa para `write_file`, donde no hay ancla. La garantía se
conserva donde importa: el backend revalida bajo el lock contra la lectura que produjo el diff
aprobado, así que un cambio entre la aprobación y la escritura sigue fallando con `conflict`. La
observación sigue siendo requisito de política —sin lectura previa no hay edición— y el resultado
marca `rebased: true` cuando el contenido cambió desde la observación. Consecuencia para E17.2:
`fs/edit-intent` decide permitir o rechazar, pero **no aporta la versión**; la pone el servicio. La
fusión de tres vías sigue en P42: esto no fusiona nada, solo elige qué base se compara.

**D261 · P46 se rediseña: `shell` va hacia C, `web` espera a P35, y la allowlist es una
autoextensión.** Se retira `commands` como opción del provider: `shell` se monta cuando hay `runner`
y el modo de la sesión tiene contención aplicable (`containment.enforcement === "full"`), o cuando la
composición opta explícitamente por `unconfined: true`. El default de ejecución deja de ser `full` y
pasa a `workspace-write`, con `full` explícito y avisado; en una plataforma sin backend de contención
(macOS, P40; Windows, P37) `shell` falla cerrado hasta que exista, o se opta por `unconfined`.
La puerta queda en **contención + aprobación**, como en DSH, y la allowlist deja de ser una
invariante del servicio. Quien la quiera la escribe como **política de `approval`**: recibe `kind` e
`input` con `command`/`args`, y el `shell` la consulta en su propio servicio, así que cubre también
al llamador directo y no solo al seam de tools. Una autoextensión la instala con
`approval.update({ policy })`, envuelve la política anterior y la restaura al desmontarse; los
wildcards son código de la extensión, no datos del núcleo. Esto convive con las reglas exactas de
`approval` (`inputDigest`, ámbito workspace) que ya permiten «no volver a preguntar»: el núcleo no
gana ruleset ni hook nuevo. **`web` conserva su allowlist de hosts** hasta que exista frontera de
red (**P35**) o guardas de URL (esquema, credenciales, loopback/privadas); hoy un `POST` aprobado
sigue siendo el único límite. La implementación es de P46, no de la Fase 17: D249 sigue vigente en
que esta fase no toca `shell`/`web`.

### Alternativas descartadas

| Decisión | Alternativa                                                         | Por qué no                                                                                                                            |
| -------- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| D241     | Publicar con `write` a un temporal y `link` también en reemplazo    | `link` no reemplaza: un reemplazo exige `rename`, y la creación guardada es el único caso que necesita no-clobber atómico             |
| D241     | `fsync` del directorio además del archivo                           | Deno no expone el `fsync` de un directorio; prometerlo en un runtime y no en otro rompe la paridad del contrato                       |
| D242     | Retener el descriptor observado y escribir a través de él           | Un fd abierto entre dos llamadas del modelo es estado fuera de la sesión: se fuga, no se serializa con el lock y no se ve en el log   |
| D244     | Servicio `fsApprovalPolicy` con la decisión de preguntar            | Duplica `approval` y deja dos capas que pueden divergir; `input.path` ya permite decidir por ruta                                     |
| D245     | Contención por llamada en la capacidad (`containment.confineWrite`) | La contención real necesita un backend que aplique la frontera; una comprobación en la capacidad no aísla nada                        |
| D248     | Una gramática de patch propia                                       | El modelo ya conoce la de Codex; inventar otra empeora el acierto sin ganar nada, y los marcadores no son la política                 |
| D255     | Matching difuso sin unicidad (primera coincidencia, como Codex)     | Un parche puede caer en el bloque equivocado sin que nadie lo vea; la unicidad es barata y el error enseña a dar contexto             |
| D255     | Rollback transaccional del parche                                   | Exigiría copias de seguridad y un registro de deshacer que ningún harness estudiado implementa; se reporta `partial` con honestidad   |
| D256     | Reutilizar `fs.write` y añadir `fs.delete` si el parche borra       | Una decisión por operación o hasta dos; un parche es una unidad de intención y Codex lo autoriza así                                  |
| D258     | Escalado por aprobación en `fs` (como DSH)                          | Una denegación terminal es lo que D237 fijó para `shell`; el escalado es la vía por la que Codex retira el sandbox                    |
| D258     | Permitir temporales fuera del workspace                             | El `/tmp` privado del sandbox de procesos no vería el archivo escrito por `fs`; la inconsistencia es peor que la comodidad            |
| D251     | Exigir un `LocalFileSystemPort` que emule R2/OPFS                   | Emular rutas, directorios, symlinks y `rename` sobre almacenamiento de objetos es exactamente la complejidad que M10b evitó           |
| D252     | Un solo `fsWriteTools` que falle por método ausente                 | Una tool registrada que siempre falla es peor que una composición sin ella; es la razón por la que `fsWriteTools` es un componente    |
| D252     | Declarar las features en el provider y no en el backend             | El provider no sabe qué puede el mundo de ejecución; la composición sí, y el backend es quien lo garantiza                            |
| D261     | Política con ruleset en el núcleo (A+B)                             | Reintroduce en el núcleo la política que DSH no tiene; quien la quiera la escribe como extensión, con sus wildcards en su código      |
| D261     | C puro sin puerta (aprobación como único límite)                    | En el default `full` de hoy sería una rebaja de garantía: cualquier binario con credenciales ambientales queda a un «sí» de distancia |

## 4. Contratos propuestos

### 4.1 Puerto local

```ts
interface LocalFileSystemPort extends PathPort {
  stat(path: string): Promise<FileSystemStat>
  /** Lectura acotada sobre el descriptor abierto; `TooLarge` si excede `maxBytes`. */
  readFile(path: string, maxBytes?: number): Promise<Uint8Array>
  readDir(path: string): Promise<readonly string[]>
  /** Escribe un temporal en el mismo directorio y lo publica con `rename` o `link`. */
  writeFileAtomic(
    path: string,
    bytes: Uint8Array,
    options: { readonly replace: boolean },
  ): Promise<"created" | "replaced">
  makeDir(path: string, options: { readonly recursive: boolean }): Promise<void>
  /** Archivo o directorio **vacío**; un directorio con entradas es `invalid_input`. */
  remove(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  symlink(target: string, path: string): Promise<void>
}
```

`AlreadyExists` (Deno) y `EEXIST` (Node) se traducen a `conflict` en
[`mapPortError`](../../rorqual/src/capabilities/paths.ts#L434-L459); `EXDEV` de `rename` se traduce a
`invalid_input` con un mensaje que dice que el movimiento entre dispositivos no está soportado. La
tabla de nombres de Node/Bun ([`errors.ts`](../../platforms/node/src/errors.ts#L16-L23)) gana
`EEXIST → AlreadyExists`, `ENOTSUP`/`EOPNOTSUPP → NotSupported` y `EXDEV → CrossDevice`; Bun la
hereda con el puerto.

### 4.2 Backend

Métodos opcionales, con el mismo patrón que `writeText`/`editText`: reciben `limits`, corren bajo el
lock del `targetKey` cuando mutan y devuelven un resultado con `operation`, `bytes` y `version`
cuando aplica. El backend declara lo que puede, y la capacidad exige coherencia entre feature y
método al construir (D88, D252).

```ts
/** Lo que el backend garantiza, más allá de leer. `read` no se declara: siempre está. */
interface FsFeatures {
  readonly write: boolean // crear y reemplazar texto completo
  readonly bytes: boolean // lectura y escritura binaria
  readonly dirs: boolean // make_dir y borrado de un directorio vacío
  readonly move: boolean
  readonly links: boolean // crear symlinks
}

interface FsMutationResult {
  readonly target: FsTarget
  readonly operation: "mkdir" | "delete" | "move" | "symlink" | "write-bytes"
  readonly bytes?: number
  readonly version?: FsVersion
}

interface FsBackend {
  // … lo existente …
  readonly features: FsFeatures
  readBytes?(target: FsTarget, limits: FsLimits, signal?: AbortSignal): Promise<{
    readonly bytes: Uint8Array
    readonly version: FsVersion
  }>
  writeBytes?(
    target: FsTarget,
    bytes: Uint8Array,
    intent: FsWriteIntent,
    limits: FsLimits,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  makeDir?(target: FsTarget, limits: FsLimits, signal?: AbortSignal): Promise<FsMutationResult>
  remove?(target: FsTarget, signal?: AbortSignal): Promise<FsMutationResult>
  move?(
    target: FsTarget,
    destination: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  symlink?(
    target: FsTarget,
    link: FsTarget,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
}
```

`writeText`/`editText` no cambian de firma: el backend publica atómicamente por dentro y el
resultado conserva `before`/`after`. `writable` se conserva como conveniencia y debe ser coherente
con las features (`writable === (write || bytes || dirs || move || links)`). Un backend de solo
lectura declara todas las features en `false` y no implementa ningún método de mutación.

### 4.3 Servicio y tools

Las tools se agrupan por familia y cada familia se monta solo si el backend declara la feature
(D252). Ninguna tool existe «de adorno»: si la feature falta, la tool no se registra.

| Familia        | Tools                                    | Feature | Aprobación               |
| -------------- | ---------------------------------------- | ------- | ------------------------ |
| `fsTools`      | `read_file`, `list_dir`                  | —       | — (solo lectura)         |
| `fsWriteTools` | `write_file`, `edit_file`, `remove_path` | `write` | `fs.write` / `fs.delete` |
| `fsByteTools`  | `read_binary_file`, `write_binary_file`  | `bytes` | — / `fs.write`           |
| `fsDirTools`   | `make_dir`                               | `dirs`  | `fs.write`               |
| `fsMoveTools`  | `move_path`                              | `move`  | `fs.delete` (origen)     |
| `fsLinkTools`  | `create_symlink`                         | `links` | `fs.write`               |
| `fsPatchTools` | `apply_patch`                            | `write` | `fs.patch`               |

Con un backend local, todas las features están en `true` y la composición monta todas las familias:
el preset `work` se comporta como hoy. Con un backend R2, `bytes` y `write` bastan para leer y
escribir objetos; `dirs`, `move` y `links` en `false` retiran esas tools del registro en vez de
dejarlas fallando. `remove_path` sobre un archivo no necesita `dirs`; sobre un directorio, sí.

`FsService` gana métodos con el mismo estilo de nombres que los actuales:

```ts
interface FsService {
  // …
  makeDirectory(
    path: string,
    options?: { readonly parents?: boolean },
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  removePath(path: string, signal?: AbortSignal): Promise<FsMutationResult>
  movePath(
    path: string,
    destination: string,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  createSymlink(
    target: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
  readBinaryFile(path: string): Promise<{
    readonly path: string
    readonly bytes: Uint8Array
    readonly version: FsVersion
  }>
  writeBinaryFile(
    path: string,
    bytes: Uint8Array,
    signal?: AbortSignal,
  ): Promise<FsMutationResult>
}
```

### 4.4 Hooks

Hooks del registro del ámbito de sesión (D86), no eventos del stream:

```ts
interface FsObserved {
  readonly sessionId: string
  readonly target: FsTarget
  readonly observation: FsObservation
}

type FsIntentDecision =
  | { readonly outcome: "allow"; readonly intent: FsWriteIntent }
  | {
    readonly outcome: "refuse"
    readonly code: "conflict" | "permission_denied"
    readonly reason: string
  }

interface FsWriteIntentRequest {
  readonly sessionId: string
  readonly target: FsTarget
  readonly operation: "create" | "update"
  readonly content: string
  readonly decision?: FsIntentDecision
}

interface FsEditIntentRequest {
  readonly sessionId: string
  readonly target: FsTarget
  readonly edit: FsEditRequest
  readonly decision?: FsIntentDecision
}

interface HarnessHookMap {
  // …
  "fs/observed": FsObserved
  "fs/write-intent": FsWriteIntentRequest
  "fs/edit-intent": FsEditIntentRequest
}
```

La capacidad interpreta el resultado: `vetoed` → `permission_denied` con el motivo; `decision`
ausente → `permission_denied` («no hay política de `fs` montada»); `refuse` con `conflict` →
`conflict` (el modelo debe releer); `allow` → el `intent` pasa al backend, que lo revalida bajo el
lock. La invariante no se delega: un backend rechaza un `createIfAbsent` sobre un archivo existente
y un `replaceIfVersion` con versión distinta, venga la intención de donde venga. Para
`fs/edit-intent`, la política decide pero no aporta la versión: el servicio fija `replaceIfVersion`
con la lectura de la llamada (D260), que es la base sobre la que se calculó el diff aprobado.

Las mutaciones que no son texto (`mkdir`, `remove`, `move`, `symlink`) no pasan por el waterfall: no
hay contenido que guardar. Su puerta es la aprobación y, en `remove`/`move`, la comprobación de
root.

### 4.5 `apply_patch` (D255–D256)

**Gramática.** La de Codex, sin `*** Environment ID:`:

```text
*** Begin Patch
*** Add File: src/new.ts
+export const x = 1
*** Update File: src/app.ts
*** Move to: src/main.ts
@@ function main() {
 const a = 1
-const b = 2
+const b = 3
*** End of File
*** Delete File: src/old.ts
*** End Patch
```

`@@` y `*** End of File` son anclas; `*** Move to:` va justo después de `*** Update File:`. El
parser es tolerante con espacios y heredoc, y el incremental es opcional.

**Matching.** Escalera exacta → sin espacios finales → sin espacios a ambos lados, búsqueda monótona
y anclas, con **unicidad obligatoria en los tres niveles**. Sin unicidad: `invalid_input` con el
remedio «da más contexto». Un match no exacto se reporta como `fuzzy: true`.

**Aplicación.** Primero se parsea, se resuelve cada target, se calcula el contenido nuevo y se pide
la intención de cada hunk (D243); si algo falla, no se escribe nada. Después se aplica en orden con
el lock de cada target:

| Hunk                       | Intención                      | Puerta                                      |
| -------------------------- | ------------------------------ | ------------------------------------------- |
| `Add File`                 | `createIfAbsent`               | `fs.write`; el padre debe existir           |
| `Update File`              | `replaceIfVersion`             | `fs.write`; exige lectura previa            |
| `Delete File`              | —                              | `fs.delete`; solo archivos                  |
| `Update File` + `Move to:` | `createIfAbsent` en el destino | `fs.delete` + feature `move`; destino libre |

Una escritura que falla detiene el parche y devuelve `{ applied, failed, partial: true }`; no hay
rollback ni transacción entre archivos. Los límites son `maxPatchFiles` (20) y `maxPatchBytes` (512
KiB), más `maxBytes` por archivo.

**Aprobación.** Una sola decisión `fs.patch`, después de pre-validar y antes de escribir, con
`input: { files: [{ path, operation }] }` y `details` con el diff por archivo acotado y resumido si
excede el tope.

**Resultado.** Compacto: `{ files: [{ path, operation }], additions, deletions, partial? }`; los
diffs van al metadato de UI (D257).

### 4.6 Resultado para el modelo y metadato de UI (D257)

```ts
interface ToolDefinition {
  // …
  /** Proyección de lo que ve el modelo; el resultado completo queda como metadato de UI. */
  modelResult?(result: unknown): unknown
}
```

`agent.ts` envía `stringifyResult(modelResult?.(result) ?? result)` y el mensaje `tool` guarda el
resultado completo en `toolResult?`, que es aditivo y opcional. `read_file` sigue devolviendo el
contenido; `write_file`, `edit_file`, `apply_patch` y las mutaciones proyectan
`{ path, operation, bytes, version?, replacements?, files?, partial? }`. ACP y `tool-view` leen
`toolResult` y caen al contenido en sesiones viejas.

## 5. Arquitectura

```text
Árbol de la sesión
  ├── approval                    (seam de autorización, sin cambios)
  ├── fs                          (capacidad: guarda, límites, auditoría, aprobación)
  ├── fs-observation              (NUEVO: política de observación, mapa por sesión)
  ├── fs-tools                    (lectura: read_file, list_dir)
  ├── fs-write-tools              (write_file, edit_file, remove_path)
  ├── fs-byte-tools               (solo si features.bytes)
  ├── fs-dir-tools                (solo si features.dirs)
  ├── fs-move-tools               (solo si features.move)
  ├── fs-link-tools               (solo si features.links)
  ├── fs-patch-tools              (apply_patch; solo si features.write)
  └── containment                 (modo; la contención real es del backend, P43)
```

La composición construye el backend local por defecto o usa el `fsBackend` que reciba (D251), y
monta las familias de tools que sus features permiten (D252). Un host Workers/navegador entrega su
propio `FsBackend` y no monta `shell` ni ninguna familia que no declare.

Escritura, paso a paso:

```text
tool write_file
  → fs.writeTextFile
      1. guardWrite: writable ∧ containment.mode ≠ read-only
      2. backend.resolve + backend.stat        (el destino existe o no)
      3. events.waterfall("fs/write-intent")    ← fs-observation decide la intención o veta
      4. approval.authorize({ kind: "fs.write" })  ← seam único, sin política paralela
      5. events.serial("capability.operation")  ← auditoría irreversible
      6. backend.writeText: lock → revalidar intención → publicar (atómico por contrato)
      7. events.serial("fs/observed")           ← la política anota la versión resultante
```

Parche, paso a paso:

```text
tool apply_patch
  → fs.applyPatch
      1. parsear y validar la gramática             (fallo ⇒ nada se toca)
      2. resolver cada target y leer los archivos de Update
      3. intención por hunk (waterfall)             (fallo ⇒ nada se toca)
      4. approval.authorize({ kind: "fs.patch", input: { files } })  ← una sola decisión
      5. aplicar en orden bajo el lock de cada target (atómico por archivo)
      6. events.serial("fs/observed") por cada archivo mutado
```

El patch no es transaccional entre archivos: si una escritura falla, lo aplicado queda y el
resultado lo dice con `partial: true` (D255).

El preset `work` monta `fs`, `fs-observation` y todas las familias que el backend local permite;
`explore` monta `fs` en solo lectura y no necesita política porque `guardWrite` corta antes de
consultar. Un árbol `work` sin `fs-observation` compila y arranca, pero toda escritura falla cerrada
(D243).

## 6. Entregas

### E17.1 · Puerto, backend y contrato portable (P13)

- Extender `LocalFileSystemPort` según §4.1 en Deno y Node; Bun hereda el puerto de Node. Retirar
  `writeFile`.
- `localFileSystemBackend`: `writeText`/`editText` publican con `writeFileAtomic`; la creación usa
  `link` (no-clobber) y el reemplazo `rename`; se conserva el modo del archivo existente.
- `readText` usa `readFile(path, maxBytes)` sobre el descriptor; el prechequeo de tamaño y la
  lectura son la misma operación.
- `editText`: la base de `replaceIfVersion` es la lectura de la misma llamada, no la observación
  del modelo (D260); el prechequeo contra la observación desaparece y el lock revalida contra la base
  aprobada. Los tres mensajes de conflicto ganan el remedio «read the file, then retry» y la versión
  fresca.
- `paths.ts`: `locateCreatable` para `mkdir` con padres (canoniza el ancestro existente más profundo
  y comprueba contención), protección del root para `remove`, `AlreadyExists` → `conflict` y `EXDEV`
  → `invalid_input`.
- Contrato portable: `FsFeatures` en `FsBackend` (§4.2), validación de coherencia feature↔método al
  construir, y `fsBackend?` en `CapabilitiesCompositionOptions` con el backend local como default
  (D251, D252). El backend local declara todas las features; el contrato de plataforma no cambia.
- Tests de puerto falso: el destino nunca se trunca (el temporal se escribe entero antes de
  publicar), un fallo de `rename` no deja temporales, una carrera de creación devuelve `conflict`,
  la lectura acotada no materializa un archivo mayor que `maxBytes` y el modo se conserva.

**Aceptación.** `fs-write.test.ts` y `paths.test.ts` en verde con el backend nuevo; un test que
inspecciona el puerto demuestra que no existe ningún estado en el que el destino esté vacío o a
medias; una composición con `fsBackend`, sin `fileSystem` y con instrucciones y skills apagados
arranca y monta `fs`; una edición con cambio externo fuera del ancla aplica y se marca `rebased`,
mientras `write_file` sigue fallando cerrado; `deno task verify` verde.

### E17.2 · Observación como plugin (P14)

- Añadir los tres hooks de §4.4 y sus tipos en `contracts.ts`.
- Nuevo módulo `fs-observation.ts` con `fsObservationPolicy()`: registra `fs/observed` y decide en
  los dos waterfalls con el mapa por sesión; conserva la regla actual (escribir un existente exige
  lectura previa; crear no; editar exige lectura previa; la ausencia observada bloquea). El
  waterfall `fs/edit-intent` decide permitir o rechazar, pero no aporta la versión: la fija el
  servicio con su lectura (D260).
- Refactor de [`fs.ts`](../../rorqual/src/capabilities/fs.ts): fuera el `Map` y la comprobación previa
  de observación; dentro la consulta al waterfall, la emisión de `fs/observed` tras leer y tras
  mutar, y el mapeo de `refuse`/`veto`/ausencia a errores tipados.
- Separar módulos (D240): `fs.ts` conserva capacidad y servicio, `fs-tools.ts` recibe las familias
  de tools y `fs-observation.ts` la política. `mod.ts` reexporta los mismos nombres, así que la
  superficie pública no cambia.
- Composición: nodo `fs-observation` en el árbol de sesión y en el preset `work`; el preset
  `explore` no lo monta.
- Tests: con política, todo `fs-write` pasa; sin política, `permission_denied` legible; veto con
  motivo; `refuse` con `conflict`; cambio externo en `write_file` (falla) y en `edit_file` (aplica si el
  ancla sigue única, con `rebased`); dos sesiones no se ven; una política
  alternativa (una segunda implementación de test) puede vetar una ruta sin tocar la capacidad.

**Aceptación.** La escritura sigue fallando cerrada en los tres bordes (sin política, sin sesión,
sin decisión `allowed`); el mensaje distingue «no leído» de «cambió» y la edición informa `rebased`
cuando la base cambió desde la observación; `deno task verify` verde.

### E17.3 · Mutaciones nuevas (P13)

- Backend y servicio según §4.2–§4.3; tools por familia y registro condicionado por features (D252):
  `fsWriteTools` (`write_file`, `edit_file`, `remove_path`), `fsByteTools`, `fsDirTools`
  (`make_dir`), `fsMoveTools`, `fsLinkTools`.
- `mkdir`: padres por defecto, `locateCreatable`, límites de ruta; `rm` y `mv` rechazan un root
  canónico y el destino ocupado; `mv` documenta `EXDEV` en el backend local y solo se registra si el
  backend declara `move`; `symlink` canoniza el destino y rechaza lo que quede fuera de los roots;
  bytes con `maxBytes` y sin `before`/`after`.
- Aprobación: `fs.delete` para `remove_path` y el origen de `move_path`; `fs.write` para el resto.
  `kinds` de la composición y [`composition.ts`](../../rorqual/src/composition.ts#L403-L409)
  actualizados.
- Codificador base64 propio en el núcleo para el esquema de las tools binarias (D253), sin
  `btoa`/`atob`.
- Tests: cada tool con y sin aprobación, `read-only` deniega, límites, symlink fuera, directorio no
  vacío, destino existente, nombres inválidos, raíz protegida, ida y vuelta de bytes.

**Aceptación.** El modelo puede crear un directorio, mover, borrar un archivo y un directorio vacío,
crear un symlink interno y escribir/leer binario, todo con `work` y aprobación explícita; `explore`
no ve ninguna tool de mutación; con un backend de features reducidas solo existen las tools
declaradas.

### E17.4 · `apply_patch`

- Nuevo módulo puro `fs-patch.ts`: parser de la gramática (§4.5) y aplicación de chunks a un texto,
  al lado de `fs-edit.ts`. Los fixtures de Codex se portan como suite de compatibilidad.
- `fs.applyPatch(patch)` en el servicio: parsear, validar límites, resolver targets, leer los
  archivos de `Update`, calcular el contenido nuevo y pedir la intención de cada hunk con la versión
  de esa lectura (D260); si algo falla, no se escribe nada. Después, una aprobación `fs.patch` y
  aplicación secuencial.
- Tool `apply_patch` en `fsPatchTools` (feature `write`), `authority: "service"`; los hunks con
  `Move to:` exigen `move` y fallan en la pre-validación si falta.
- Aprobación `fs.patch` (D256): una decisión por parche, `input: { files }` para la política y
  `details` con diff acotado; `kinds` de la composición y el preset `work` la declaran.
- Matching con unicidad en los tres niveles y `fuzzy: true` cuando el match no es exacto; `Add` sin
  pisar y sin crear padres; `Delete` solo archivos; `Move to:` con destino libre.
- Resultado `{ files, additions, deletions, partial? }` y, si falla una escritura,
  `{ applied, failed, partial: true }` sin rollback.
- Tests: fixtures de Codex, `@@`, `*** End of File`, CRLF y finales mixtos, ambigüedad, fuzzy, `Add`
  sobre existente, `Update` sin observación, `Delete` de directorio, `Move to:` con y sin feature,
  destino ocupado, cambio externo entre la pre-validación y la escritura, límites de tamaño y número,
  fallo parcial, una sola aprobación.

**Aceptación.** Un parche de varios archivos se aplica con una sola aprobación y deja el workspace
como el patch describe; un error de validación no toca nada; un fallo de escritura reporta
`partial`; un match difuso se ve en el resultado; `read-only` deniega; `deno task verify` verde.

### E17.5 · Resultado compacto, portabilidad, documentación y cierre

- Resultado compacto (D257): `modelResult` en las tools de `fs`, `toolResult` opcional en el mensaje
  `tool`, validador actualizado, `agent.ts` enviando la proyección, y
  `acp/content.ts`/`tool-view.ts` leyendo el metadato con caída al contenido. El `.jsonl` no cambia
  de versión.
- Presentación: `tool-view` describe las operaciones nuevas (sin diff para bytes).
- Portabilidad: backend remoto falso en `tests` (D254) —composición con `fsBackend`, features
  reducidas, sin directorios ni symlinks, guarda por versión opaca— y comprobación de que solo se
  registran las familias declaradas.
- Documentación: [`plugin-first.md`](../plugin-first.md) §8/§9 y su fila de deuda; tabla de `fs` en
  [`tesis-stroma-rorqual.md`](tesis-stroma-rorqual.md#L694-L704); [`guia-uso.md`](../../dev-docs/guia-uso.md)
  (tools nuevas, tipos de aprobación, qué promete la atomicidad, gramática del patch);
  [`confianza.md`](../../dev-docs/confianza.md) (lectores ven viejo o nuevo, sin `fsync` de directorio, sin backend
  confinado y su diseño en P43); la nota de plataforma en
  [`platforms/README.md`](../../platforms/README.md) y la Fase 4 de
  [`stroma-portabilidad.md`](../stroma-portabilidad.md#L430-L436) con el contrato ya listo; README e
  índice de [`docs/README.md`](../README.md); y la fila «Formatter tras edición» de
  [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md#L493), que pasa de «costura ausente» a expresable
  con los hooks de escritura (D259).
- [`development-log.md`](../development-log.md): D240–D261 y cierre de P13/P14 (D259 retira P41); mover
  este plan a `archive/` con banner.
- `deno task verify` completo y `smoke:fs` si se implementa.

**Aceptación.** La documentación no deja P13/P14 como pendientes; P41 ya no existe como deuda
(D259) y P42/P44–P48 están registradas; la guía permite usar las tools nuevas y el patch sin
leer código; un backend sin filesystem local monta `fs` con solo las tools que declara; el modelo no
recibe `before`/`after` y la UI conserva los diffs.

## 7. Pruebas y verificación

| Área            | Casos                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Publicación     | Temporal completo antes del `rename`; sin temporales tras un fallo; `link` no reemplaza; modo conservado; `EXDEV` traducido                                                                                              |
| Lectura acotada | Archivo mayor que `maxBytes` sin materializarlo; archivo que crece entre `stat` y lectura; descriptor cerrado siempre                                                                                                    |
| Intención       | Sin política; veto; `refuse` con `conflict`; `refuse` con `permission_denied`; intención inválida que el backend rechaza                                                                                                 |
| Observación     | Leer → escribir; escribir sin leer; ausencia observada; cambio externo fuera del ancla (aplica y `rebased`) y dentro (falla); `write_file` con cambio externo (falla); éxito actualiza la versión; dos sesiones aisladas |
| Mutaciones      | `mkdir` con y sin padres; `rm` archivo, directorio vacío, directorio con entradas, root; `mv` destino ocupado y cross-device; symlink fuera                                                                              |
| Bytes           | Ida y vuelta, tope de tamaño, UTF-8 inválido sigue dando `invalid_input` en la lectura de texto                                                                                                                          |
| Aprobación      | `fs.write`, `fs.delete` y `fs.patch` por separado; `kind` sin regla pregunta; `read-only` no pide                                                                                                                        |
| Features        | Coherencia feature↔método al construir (feature sin método y método sin feature fallan); tool ausente si la feature es `false`                                                                                           |
| Portabilidad    | Composición con `fsBackend` y sin `fileSystem`; backend falso sin directorios, symlinks ni `rename`; guarda por versión opaca; familias declaradas                                                                       |
| Patch           | Fixtures de Codex; `@@` y `*** End of File`; CRLF; ambigüedad y fuzzy; `Add` existente; `Update` sin lectura; `Delete` de directorio; `Move to:`; parcial                                                                |
| Resultado       | La proyección no lleva `before`/`after`; `toolResult` guarda el diff; ACP y `tool-view` lo leen; sesión vieja sin metadato cae al contenido                                                                              |

`deno task verify` es la puerta. `smoke:fs` (opcional: tarea en [`deno.json`](../../deno.json) y
`examples/fs-atomic-smoke.ts`) escribe un archivo grande con un lector concurrente y comprueba que
cada lectura es el contenido viejo o el nuevo, nunca un prefijo; se omite si el filesystem no ofrece
`rename` atómico.

## 8. Riesgos y límites

- **Ruptura del puerto.** `writeFile` desaparece y `readFile` cambia de firma; el repo es el único
  consumidor (M10b-14), pero los puertos falsos de `fs.test.ts`, `fs-write.test.ts`,
  `composition.test.ts`, `context.test.ts`, `interception.test.ts`, `skills.test.ts`,
  `subagent.test.ts` y las pruebas de plataforma hay que actualizarlos en la misma entrega.
- **Observación en dos sitios.** El plugin guarda el mapa y el backend revalida; una observación
  obsoleta tras `move`/`remove` produce `conflict` con un mensaje de «ya existe / ya no existe» en
  vez de «lee antes de escribir». Es fail-closed, no un fallo; se documenta.
- **Las observaciones no se persisten.** Siguen siendo estado de sesión viva: reabrir una sesión
  deja el mapa vacío y la primera escritura de un archivo existente exige leer otra vez, como hoy.
  La fase no cambia la versión del `.jsonl`; solo añade el campo opcional `toolResult` (D257).
- **Coste de `syncData`.** Una escritura por llamada pasa a sincronizar a disco; en un workspace
  grande o en red el modelo lo nota. Se acepta a cambio de la invariante y el coste está acotado por
  `maxBytes`.
- **Windows.** El reemplazo atómico con `rename` funciona en NTFS, pero la DACL no se preserva y el
  enlace a directorio exige privilegio: **P44**. La fase no lo oculta en la documentación.
- **Sin política, sin escritura.** Un despliegue que hoy monta `fs` escribible sin `fs-observation`
  deja de escribir. Es el fallo cerrado que pide D131; la guía y el mensaje deben decirlo antes de
  que alguien lo descubra en producción.
- **`fs.delete` es nueva.** Quien tenga una tabla de aprobación con `fs.write` pasa a ser preguntado
  por los borrados; nadie pierde autoridad, pero el flujo cambia.
- **La composición cambia de forma.** `fileSystem` deja de ser obligatorio (D251): un despliegue con
  un backend parcial pierde familias de tools y el aviso es la lista de tools montadas, no el
  compilador. La validación feature↔método, el test del backend falso y la guía de qué monta cada
  despliegue son la red.
- **La edición puede caer sobre contenido cambiado.** Con D260, `edit_file` aplica sobre la lectura
  de la llamada aunque el modelo haya leído el archivo antes: el cambio externo fuera del ancla se
  conserva y el resultado lo marca `rebased`. Quien aprueba ve el diff real porque se calcula sobre
  esa lectura; el riesgo residual es el mismo que aceptan pi, opencode, Kilo, Codex y el patch de
  Hermes, y la unicidad del ancla lo acota.
- **Features y `writable` pueden divergir.** Se validan al construir; un backend que declare
  `write: true` y no implemente `writeText` es un error de composición, no un fallo en la primera
  escritura.
- **El patch tiene falso positivo.** La escalera difusa puede encontrar el bloque vecino correcto
  «parecido» y tocar el equivocado. Lo mitigan la unicidad obligatoria, el `fuzzy: true` visible y
  el diff real en la aprobación; el modelo sigue teniendo que dar contexto suficiente.
- **El patch no es transaccional.** Un fallo a mitad deja archivos aplicados y lo reporta con
  `partial: true`; reintentar el mismo parche fallará en los ya aplicados. La guía debe decir cómo
  continuar (releer y parchear lo que falta), no fingir un rollback.
- **`Add` sin padres.** Un modelo acostumbrado a Codex esperará que `Add File` cree el directorio;
  aquí el error lo dice y hay que llamar a `make_dir`. Es una diferencia de ergonomía a documentar.
- **`fs.patch` es nueva.** Quien solo tenga `fs.write` será preguntado por cada parche hasta añadir
  `fs.patch`; es el default seguro, no una regresión.
- **El resultado cambia de forma.** `modelResult` y `toolResult` son aditivos, pero un consumidor
  externo que lea el contenido del mensaje `tool` para buscar `before`/`after` debe pasar a leer el
  metadato; ACP y `tool-view` se actualizan en la misma entrega.
- **`shell`/`web` quedan igual.** La crítica de capacidad concentrada sigue viva hasta P46.
- **Workers/navegador sigue sin plataforma.** La fase deja el contrato y la composición listos, pero
  sin backend R2/OPFS (**P47**) ni sesiones durables (**P48**) no hay target: el `.jsonl` y el home
  siguen siendo de filesystem local.

## 9. Deuda que abre

| Deuda   | Qué                                                                                                                                                                                                                                                       |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P42** | Fusión de tres vías: base común, resultado fusionado y qué pasa con la aprobación ya concedida. D260 elige la base y elimina el bucle por cambios fuera del ancla, pero **no fusiona** (D248)                                                             |
| **P43** | Backend `fs` confinado con el diseño de D258: modo por llamada, sin escalado, sin temporales fuera del workspace, lecturas acotadas a roots, marca `[sandbox: …]`                                                                                         |
| **P44** | Windows: preservación de DACL en el reemplazo atómico, enlaces a directorio y reintentos de `rename` si un antivirus retiene el archivo                                                                                                                   |
| **P45** | Borrado recursivo seguro: recorrido que no sigue symlinks, tope de entradas y su propia aprobación (`remove_path` vacío no lo cubre)                                                                                                                      |
| **P46** | `shell`/`web`: quitar la allowlist del provider y poner la puerta en contención + aprobación (C); default `workspace-write`; `web` conserva hosts hasta P35; la allowlist que quiera un usuario es una política de `approval` de una autoextensión (D261) |
| **P47** | Backends `FsBackend` remotos: R2 (`PUT` atómico, `If-Match`/ETag como guarda, claves planas) y OPFS (`createWritable` + swap, directorios sin symlinks); features reducidas                                                                               |
| **P48** | Plataforma Workers y target navegador: `@rorqual/platform-workers` con DO SQLite, `export default { fetch }`, sesiones durables, loader estático y home explícito; `shell` fuera                                                                          |

P41 se retira por D259: no hay deuda de formateadores; la extensión, si se quiere, se monta sobre
los hooks de escritura.

## 10. Relación con otras deudas

- **M14 (extensiones por perfil)** queda desbloqueada: con la observación como componente y la
  intención publicada, una extensión puede inyectar otra política sin sustituir `fs` (D131).
- **P13** se cierra con alcance reducido: atomicidad, descriptor, `mkdir`/`rm`/`mv`, symlinks, bytes
  y la puerta de portabilidad (D251–D254); lo demás pasa a P42, P44 y P45.
- **P14** se cierra: observación como plugin, eventos de intención, separación de módulos; la
  autorización ya cumplía (D244) y la contención por llamada pasa a P43 con diseño cerrado (D258).
- **P41** se retira (D259): el formateador es una autoextensión sobre los hooks de escritura que
  crea E17.2; `apply_patch` entra en E17.4 (D255–D256).
- **P42** sigue abierta: D260 elige la base de la edición y elimina el bucle por cambios fuera del
  ancla, pero no fusiona contenido; la fusión de tres vías y la re-aprobación siguen sin decidir.
- **P46** queda rediseñada (D261): `shell` pierde la allowlist del provider y la puerta pasa a
  contención + aprobación; `web` conserva hosts hasta P35; la allowlist de un usuario es una
  política de `approval` de una autoextensión. La implementación es de su fase.
- **P35–P40 (contención)** no se tocan; P43 es el análogo de `fs`, con la forma de DSH y sin
  escalado (D258), y depende de la misma maquinaria de sandbox.
- **Portabilidad (Fase 4 de [`stroma-portabilidad.md`](../stroma-portabilidad.md#L430-L436))** gana el
  contrato y la composición; la plataforma y los backends siguen en **P47**/**P48**. La fase no
  declara `fs` disponible en un runtime sin filesystem local: solo deja de impedirlo. Los hooks y
  `approval` ya eran host-free, así que la política de observación se monta igual en un Worker.
- **P12, P15–P34** no se tocan.

## 11. No objetivos

- Formateadores, LSP o validación semántica: no son deuda; si se quieren, son una autoextensión
  sobre los hooks de escritura (D259). El patch sí entra.
- Multi-edit (`edits[]` en una llamada): descartado; el patch cubre la edición múltiple.
- Binarios, symlinks o directorios en la gramática del patch; rollback transaccional del parche.
- Fusión de ediciones, reintento automático tras `conflict` o escritura optimista. D260 mueve la
  base de la edición, no reintenta ni fusiona.
- Borrado recursivo, `mv` entre dispositivos, copia con preservación de metadatos.
- Un backend `fs` confinado o un sandbox de archivos en esta fase (**P43**, diseño en D258);
  escalado por aprobación y temporales fuera del workspace en `fs`.
- Un backend R2/OPFS, `@rorqual/platform-workers`, sesiones en DO/IndexedDB o un cliente de
  navegador (**P47**/**P48**).
- Endpoint HTTP de diff, ventanas de lectura y numeración de líneas.
- Cambios en `shell` y `web` (D261 fija la forma de P46, no la implementa); cambios en el
  contrato de sesión, el `.jsonl` o el replay.
- Convertir en plugin el contrato, el log o el enforcement (D131).

## 12. Orden de commits

1. `docs: plan de la Fase 17 (P13 + P14 + apply_patch)` — este documento, índice y puntero en
   `plugin-first.md`.
2. `fs: puerto atómico y lectura acotada` — E17.1, contrato del puerto y plataformas.
3. `fs: backend publica atómicamente y protege la creación` — E17.1, backend y `paths.ts`.
4. `fs: features y backend inyectable` — E17.1, `FsFeatures`, validación y composición con
   `fsBackend`.
5. `fs: observación como plugin` — E17.2, hooks, `fs-observation.ts`, capacidad y composición.
6. `fs: mutaciones nuevas por familia` — E17.3, backend, servicio, tools y aprobación.
7. `fs: base64 host-free` — E17.3, codificador y tools binarias.
8. `fs: apply_patch` — E17.4, parser, servicio, tool, aprobación y fixtures.
9. `fs: resultado compacto y metadato de UI` — E17.5, `modelResult`, `toolResult`, ACP y
   `tool-view`.
10. `docs: cierre de la Fase 17` — E17.5, backend remoto falso, log, guía, confianza, tesis e
    índice.

## 13. Referencias

- [`archive/fase-10-plan.md`](fase-10-plan.md#L314-L344) — deuda P13 y revisión plugin-first
  de M10.
- [`archive/fase-10b-plan.md`](fase-10b-plan.md#L254-L290) — atomicidad pendiente,
  contención por llamada y política en P14.
- [`plugin-first.md`](../plugin-first.md) — directriz D131, tabla de desviación de `fs` y checklist.
- [`stroma-portabilidad.md`](../stroma-portabilidad.md#L331-L334) — matriz de runtimes y Fase 4 de
  Workers; [`platforms/README.md`](../../platforms/README.md#L47-L61) y
  [`contract.ts`](../../tools/platform-contract/contract.ts#L130-L139) — qué declara una plataforma.
- [`confianza.md`](../../dev-docs/confianza.md) — qué promete el harness y qué queda fuera.
- [`contracts.ts`](../../rorqual/src/contracts.ts#L1673-L1732) — hooks del registro.
- [`approval.ts`](../../rorqual/src/capabilities/approval.ts#L120-L130) — política por defecto `ask`.
