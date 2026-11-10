# Plan de la Fase 10 — Escritura y edición (M10)

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

## Metadatos

| Campo        | Valor                                                                                                                                                                                                           |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Etapa 5 de [`mejoras-pendientes.md`](../mejoras-pendientes.md): **M10** (escritura y edición de archivos)                                                                                                       |
| Estado       | **M10 implementada; contrato y backend corregidos por M10b.** La suite está en 587 tests y `deno task verify` pasa completo                                                                                     |
| Decisiones   | Q11 se responde aquí (D130); D132 corrige el contrato y el backend. Las decisiones de M10b están en [`fase-10b-plan.md`](fase-10b-plan.md).                                                                     |
| Estrategia   | **Enforcement en la capacidad y en el backend; política en plugins (D131).** M10b separa `FsBackend` y el backend local; la descomposición de la política en plugins queda en **P14**.                          |
| Verificación | `deno task verify` completo y pruebas nuevas de escritura, edición, guarda, aprobación y modo                                                                                                                   |
| Deuda        | **P13**: `apply_patch`, formateadores, publicación atómica, `mkdir`/`rm`/`mv`, binarios, fusión de ediciones concurrentes y guarda por descriptor. **P14**: descomposición plugin-first de la política de `fs`. |

## 1. Punto de partida

La etapa 4 está cerrada (D127–D129): prompt plugin-first, contabilidad de tokens y compactación, con
la suite en **553 tests** y `deno task verify` limpio. La capacidad `fs` (6.1) sigue siendo de
**solo lectura**: publica `readTextFile`, `listDirectory` y `stat` sobre roots declarados y registra
`read_file` y `list_dir`. La escritura estaba declarada como deuda desde la 6.1 y la 6.5 la citó
como la primera capacidad que consultaría el **modo** de ejecución (M3).

Lo que falta para esta etapa:

- El agente no puede cambiar código: es la mitad del trabajo para el que existe un harness de
  codificación. Sin escritura no hay forma de cerrar el ciclo leer → editar → probar.
- No hay guarda de versión: nada impide pisar un archivo que cambió entre la lectura y la escritura.
- No hay autorización para mutaciones de archivo, aunque `approval` ya soporta `kind: "fs.write"` y
  las reglas persistentes (M4b) atan la decisión a la huella exacta del input.

La comparación de [`mejoras-pendientes.md`](../mejoras-pendientes.md) muestra cuatro respuestas al
mismo problema: DSH exige leer antes de editar y guarda la versión observada; pi aplica reemplazo
exacto con cola de mutaciones; OpenCode usa `edit`/`patch` con formateadores; Codex usa
`apply_patch` con gramática propia y registra el delta aunque la aprobación llegue después. Rorqual
toma lo mínimo que comparten los cuatro y deja el resto como deuda explícita.

## 2. Objetivo y límites

**Objetivo.** Cerrar M10 con dos mutaciones —`write_file` y `edit_file`— que pasen por la política
existente: roots, límites, modo de ejecución, aprobación por llamada, auditoría durable y guarda de
versión por contenido. La capacidad es **opt-in**: una composición de solo lectura no monta las
tools de escritura y no cambia de comportamiento.

**Límites.**

- No se implementa `apply_patch`, ni gramática de parches, ni formateadores, ni LSP.
- No se implementa `mkdir`, `rm`, `mv`, creación de symlinks ni escritura binaria.
- No se implementa escritura atómica (temporal + `rename`) ni fusión de ediciones concurrentes.
- No se abre una superficie HTTP/CLI nueva: la tool y la aprobación viajan por los transportes que
  ya existen; el cliente web ya pinta cualquier `approval` con su `details`.

## 3. Estrategia

**Regla.** La **capacidad** es la frontera: resuelve la ruta, aplica el modo, comprueba límites,
verifica la guarda, pide autorización, audita y escribe. La **tool** solo valida la forma del input
y llama al servicio. Es la misma división que `shell` (6.3): la autorización vive en el servicio
para cubrir también al llamador directo, no solo al seam de tools.

Consecuencias de la regla:

- La escritura no se puede saltar la aprobación llamando al servicio desde una extensión: el
  servicio la pide igual.
- Las tools de escritura son un componente aparte (`fsWriteTools`) para que montar lectura no
  conceda escritura por accidente.
- `writable` es una opción **explícita** del provider: el puerto de escritura es opcional (M5) y sin
  él la capacidad falla cerrada en vez de fingir que puede.

## 4. Decisiones

**D130 · La guarda de versión es el hash SHA-256 del contenido leído, no la fecha de modificación;
la capacidad guarda la versión observada por ruta y canoniza el destino antes de escribir.**

**Q11 respondida.** El hash es la única identidad que el harness ya usa para hablar de contenido: la
huella del input de una aprobación y el `id@hash` de un artefacto son SHA-256. La fecha de
modificación tiene tres problemas que la hacen inservible como frontera: su granularidad es de
segundos en varios sistemas de archivos, muchas herramientas la reescriben o la conservan sin
cambiar los bytes, y no distingue dos escrituras dentro del mismo instante. Un hash detecta
exactamente lo que el modelo leyó.

La guarda **no** la aporta el modelo: no se le pide un número que nunca vio. La capacidad registra
la versión en cada lectura correcta y la compara en la mutación siguiente. Eso reproduce la política
de DSH (leer antes de editar) sin añadir un campo al input ni confiar en que el modelo copie un
hash.

**Decisiones de apoyo.**

- **Escritura sobre un archivo existente exige una lectura previa en la misma sesión** y que el hash
  observado coincida con el actual; si no hay lectura o el archivo cambió, falla con `conflict`. Un
  archivo nuevo se crea sin guarda (no hay nada que pisar) y el resultado lo declara con `created`.
- **Una escritura o edición correcta actualiza la observación** al contenido nuevo, así que dos
  mutaciones seguidas sobre el mismo archivo no exigen una lectura intermedia. Un fallo no cambia
  nada.
- **La edición es reemplazo exacto**: `oldText` debe aparecer exactamente una vez salvo
  `replaceAll`. Cero apariciones o más de una sin `replaceAll` son `invalid_input`; un reemplazo que
  no cambia el contenido también se rechaza. No hay expresiones regulares ni parches.
- **Una sola clase de autorización** (`kind: "fs.write"`) para las dos tools; el `tool` de la
  solicitud distingue `write_file` de `edit_file`. La política puede decidir por tool y las reglas
  persistentes siguen atadas a la huella exacta del input.
- **El resumen de la aprobación lleva el delta** (`bytes`, `created`, `replacements` y tamaños antes
  y después) y no el contenido: el `.jsonl` guarda resumen y huella, nunca el texto escrito.
- **La auditoría de la operación es `irreversible`** y se emite antes de tocar el puerto, como en
  `shell`. Una llamada denegada por el modo, la guarda o la aprobación no llega a registrarse.
- **Sin `mkdir`**: el directorio padre debe existir. Crear directorios es una mutación distinta y
  queda en P13.
- **Sin cambio de formato de sesión**: la escritura no añade registros nuevos; reutiliza `approval`
  y `operation`.

## 5. Contratos

Ampliaciones aditivas en `rorqual/src/contracts.ts`:

```ts
/** Versión de contenido de un archivo: lo que la guarda compara. */
export interface FsFileVersion {
  /** SHA-256 en hexadecimal del contenido UTF-8. */
  readonly hash: string
  readonly size: number
}

/** Resultado de una mutación de archivo. */
export interface FsWriteResult {
  readonly path: string
  readonly created: boolean
  readonly bytes: number
  readonly version: FsFileVersion
}

/** Reemplazo exacto de un fragmento por otro. */
export interface FsEditRequest {
  readonly oldText: string
  readonly newText: string
  /** Reemplaza todas las apariciones; por defecto exige exactamente una. */
  readonly replaceAll?: boolean
}

export interface FsEditResult extends FsWriteResult {
  readonly replacements: number
}
```

`FileSystemPort` gana un método **opcional**:

```ts
export interface FileSystemPort extends PathPort {
  stat(path: string): Promise<FileSystemStat>
  readFile(path: string): Promise<Uint8Array>
  readDir(path: string): Promise<readonly string[]>
  /** Escritura completa del archivo (crea o trunca). Ausente = el host no puede escribir (M5). */
  writeFile?(path: string, bytes: Uint8Array): Promise<void>
}
```

`FsService` gana `writable`, `writeTextFile` y `editTextFile`; `FsProviderOptions` gana `writable`:

```ts
export interface FsService {
  readonly roots: readonly string[]
  readonly limits: FsLimits
  /** `true` si la sesión puede escribir; una composición de solo lectura no registra las tools. */
  readonly writable: boolean
  readTextFile(path: string): Promise<string>
  listDirectory(path: string): Promise<readonly string[]>
  stat(path: string): Promise<FsStat>
  /**
   * Escribe el archivo completo. Sobre un archivo existente exige una lectura previa con la misma
   * versión; sobre uno nuevo lo crea si el directorio padre existe.
   */
  writeTextFile(
    path: string,
    content: string,
    signal?: AbortSignal,
  ): Promise<FsWriteResult>
  /** Reemplazo exacto sobre un archivo existente y observado. */
  editTextFile(
    path: string,
    edit: FsEditRequest,
    signal?: AbortSignal,
  ): Promise<FsEditResult>
  update(patch: FsPolicyUpdate): void
}

export interface FsProviderOptions {
  readonly roots: readonly string[]
  readonly maxBytes?: number
  readonly maxEntries?: number
  readonly fileSystem: FileSystemPort
  /**
   * Habilita la escritura. Sin ella el servicio falla cerrada y `fsWriteTools` no se puede montar.
   * Un `writable: true` exige un puerto con `writeFile`.
   */
  readonly writable?: boolean
}
```

`fsProvider` inyecta `events` y declara `optional: ["approval", "containment"]`, como `shell`.

## 6. Resolución del destino

`paths.ts` gana `locateTarget(requested)` sobre la misma resolución de roots. Es distinto de
`locate` porque el destino puede **no existir todavía**:

1. Si la ruta completa resuelve con `realPath`, se aplica la misma contención que en lectura (un
   symlink final que apunta fuera se rechaza con `outside_roots`) y el destino existe.
2. Si no existe, se canoniza el **directorio padre** y se une el nombre final sin resolver. El padre
   debe existir y quedar dentro de un root; el destino no.
3. Con varios roots y ruta relativa gana el primer root cuyo destino exista o cuyo padre exista, en
   orden de declaración, igual que la lectura.
4. El nombre final no puede ser `.`, `..` ni una cadena vacía; un destino que es un directorio se
   rechaza con `invalid_input`.

La resolución devuelve `{ path, exists }`; la capacidad usa `exists` para decidir si la guarda
aplica y para informar `created`.

## 7. Capacidad `fs`

Orden de puertas de una mutación:

1. `signal.throwIfAborted()`.
2. `writable` y modo: sin `writable` o con `containment.mode === "read-only"` → `permission_denied`,
   **sin** pedir autorización.
3. Forma del input y tamaño del contenido (`maxBytes`); `oldText` no vacío en una edición.
4. Resolución del destino (`locateTarget`) y comprobación de que no es un directorio.
5. **Guarda**: si el destino existe, debe haber una observación de esta sesión para la ruta canónica
   y su hash debe coincidir con el contenido actual; si no, `conflict`.
6. **Autorización** por `approval.authorize({ kind: "fs.write", tool, input, summary, details })`;
   sin capacidad `approval` montada o sin sesión, falla cerrado con `permission_denied`.
7. Comprobación de nuevo de la señal (un permiso a destiempo no escribe).
8. **Auditoría** `capability.operation` con `reversibility: "irreversible"`, antes de tocar el
   puerto.
9. Escritura por el puerto y actualización de la observación con la versión nueva.

La edición reutiliza los pasos 1–9: lee el contenido actual (que la guarda ya exigió), aplica el
reemplazo exacto en memoria y escribe el resultado.

**Límite conocido (P13).** La comprobación de la guarda y la escritura no son atómicas: otro proceso
puede cambiar el archivo entre ambas. Se re-lee justo antes de escribir y la guarda detecta el
cambio en la mutación siguiente; cerrar la ventana exige escritura atómica o bloqueo por descriptor,
que no entra en esta entrega (mismo criterio que P9.7 para la lectura).

## 8. Tools

`fsWriteTools()` registra dos tools sobre el `fs` de la sesión y falla al montarse si el servicio no
es `writable` (error de composición, no una tool que siempre falla):

| Tool         | Input                                          | Resultado                                                |
| ------------ | ---------------------------------------------- | -------------------------------------------------------- |
| `write_file` | `path`, `content`                              | `{ path, created, bytes, version }`                      |
| `edit_file`  | `path`, `old_text`, `new_text`, `replace_all?` | `{ path, created: false, bytes, replacements, version }` |

Las descripciones se computan al leerlas, como en el resto de capacidades: un límite vivo no puede
dejar al modelo con la descripción anterior. Ninguna tool declara `approval`: la pide el servicio.

## 9. Plataformas

`denoFileSystem` y `nodeFileSystem` implementan `writeFile` (`Deno.writeFile`, `fs.writeFile` con la
traducción de errores existente); `bunFileSystem` hereda el de Node, como ya hace con el resto del
puerto. Un host sin escritura no lo implementa y su composición monta solo lectura. El contrato de
plataforma añade una prueba de escritura para Deno y Node.

## 10. Composición

- Solo lectura (por defecto): `fsProvider({ roots, fileSystem })` + `fsTools()`.
- Escritura: `fsProvider({ roots, fileSystem, writable: true })` + `fsTools()` + `fsWriteTools()`, y
  la composición de la sesión monta `approval` (como ya exige `shell`).

El default del harness no cambia: montar escritura sigue siendo una decisión explícita del
entrypoint. Los ejemplos y smokes de plataforma no se tocan en esta entrega salvo la documentación
de la guía de uso.

## 11. Entregas

1. **E5.0 — Plan y decisión.** Este documento; D130 registrada y Q11 respondida.
2. **E5.1 — Contratos, rutas y helpers puros.** Tipos nuevos, `FileSystemPort.writeFile`,
   `locateTarget` y los ayudantes de hash y reemplazo con sus pruebas.
3. **E5.2 — Capacidad y tools.** `writable`, observaciones, `writeTextFile`/`editTextFile`, orden de
   puertas, `fsWriteTools` y pruebas de autorización, modo, guarda y auditoría.
4. **E5.3 — Plataformas.** Escritura en Deno y Node, contrato de plataforma y `mod.ts`.
5. **E5.4 — Documentación.** Guía de uso, postura de confianza, tesis, README, recuentos y sección
   «Etapa 5 — M10» del log de desarrollo.

## 12. Pruebas

- **Rutas**: destino existente, destino nuevo con padre existente, padre ausente, escape con `..`,
  symlink final que apunta fuera, nombre final inválido, destino que es un directorio, varios roots.
- **Guarda**: escribir sin leer falla con `conflict`; escribir tras leer funciona; un cambio externo
  invalida la observación; una escritura correcta habilita la siguiente; un fallo no actualiza nada.
- **Edición**: reemplazo único, `replaceAll`, cero y múltiples apariciones, texto vacío, reemplazo
  sin cambio, archivo no observado.
- **Límites**: contenido mayor que `maxBytes`; lectura y escritura comparten el límite.
- **Autorización**: sin `approval` montado, política `deny`, política `allow`, `ask` resuelto por
  `request`/`resolve`, `details` y digest en la solicitud, resumen con el delta.
- **Modo**: `read-only` deniega sin publicar solicitud; sin `containment` se comporta como `full`.
- **Auditoría**: registro `operation` irreversible antes del mensaje; ninguno en una llamada
  denegada; replay sin cambios.
- **Puertas**: `fsWriteTools` sin `writable` falla al montar; `writable` sin `writeFile` falla al
  construir.

## 13. Riesgos y límites

- **TOCTOU**: la guarda y la escritura no son atómicas (P13).
- **Observaciones en memoria**: reabrir una sesión pierde lo observado y la primera escritura pide
  leer otra vez. Es fail-closed, no un fallo.
- **Dos sesiones sobre el workspace**: cada una tiene sus observaciones; un cambio ajeno se detecta
  como `conflict` en la siguiente mutación.
- **Sin `mkdir`**: escribir en un directorio nuevo falla; el modelo debe usar un directorio
  existente.
- **Superficie pública**: `FsService` y `FileSystemPort` crecen; una implementación de puerto que no
  añada `writeFile` sigue siendo válida para solo lectura.

## 14. Deuda nueva (P13)

`apply_patch`/gramática de parches, formateadores por tipo de archivo, escritura atómica por
temporal + `rename`, `mkdir`/`rm`/`mv`, escritura binaria, creación de symlinks, fusión de ediciones
concurrentes, guarda por descriptor y superficie HTTP dedicada al diff.

## 15. No objetivos

- Un `apply_patch` propio ni compatibilidad con el de Codex.
- Un editor completo: la tool escribe texto exacto, no entiende el lenguaje del archivo.
- Formateadores, LSP o validación semántica del contenido.
- Escritura fuera de los roots, con o sin modo `full`.

## 16. Revisión plugin-first (D131)

La corrección del contrato —target y versión opacos, `FsBackend` y backend local— está implementada
en **M10b**; el plan y las decisiones cerradas están en [`fase-10b-plan.md`](fase-10b-plan.md). La
directriz [`plugin-first.md`](../plugin-first.md) se escribió después de M10 y deja una desviación:
la observación, la autorización y el modo viven en la capacidad, no en plugins. Lo que cumple M10
—tools como componentes, `approval` y `containment` como capacidades, backend de plataforma y
escritura opt-in— se conserva. M10b ya resolvió el contrato y el backend; lo que queda para **P14**
es:

| Hoy                                          | Debería ser                                                            |
| -------------------------------------------- | ---------------------------------------------------------------------- |
| La capacidad registra la observación         | Plugin de observación alimentado por `fs/observed`                     |
| `approval.authorize` dentro de la capacidad  | Política de autorización (plugin) sobre el seam de tools o un servicio |
| `containment.mode` dentro de la capacidad    | Backend/política de contención por llamada, compartida con `shell`     |
| Sin eventos de intención ni de observación   | `fs/write-intent`, `fs/edit-intent` y `fs/observed`                    |
| `writeFile` directo, sin publicación atómica | Publicación temporal + `rename`/`link` y `fsync` (P13/P14)             |
| Provider y tools en el mismo módulo          | Provider, política, tools y presentación en componentes separados      |
