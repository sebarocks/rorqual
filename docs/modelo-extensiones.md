# Modelo de extensiones: carga por árbol y declaración por perfil

## Metadatos

| Campo               | Valor                                                                                                       |
| ------------------- | ----------------------------------------------------------------------------------------------------------- |
| Estado              | **Implementación parcial.** Perfil y artefactos (M14); generación retirada (M16.1); poda pendiente (M16.4). |
| Ámbito              | Carga, declaración, almacenamiento, artefacto, generación, aprobación y autoría.                            |
| Sujeto de confianza | El workspace para la autoridad (`roots`, `cwd`); el home del harness para el almacenamiento.                |
| Contratos afectados | `ExtensionStore`, `ExtensionRecord`, `SessionStoreOptions.composition`, formato de sesión.                  |

> **Tras M16.1.** La extensión es **despliegue de perfil** (D156): la unidad de carga es el perfil,
> no la sesión. La generación, el snapshot y la declaración archivada (§8–§10) se retiraron del
> código; las secciones que los describen son históricas hasta la poda de M16.4. Ver
> [`fase-14-plan.md`](fase-14-plan.md).

Este documento fija el modelo. No describe implementación ni historial de decisiones.

---

## 1. Propósito

Definir cuatro cosas y su relación:

1. **Unidad de carga:** qué monta una extensión y cuándo.
2. **Unidad de declaración:** qué dato describe las extensiones y la composición de un workspace.
3. **Unidad de generación:** cómo se identifica de forma única un conjunto declarado.
4. **Contrato de autoría:** qué debe saber y qué debe cumplir quien escribe una extensión.

El modelo cubre la autoextensión —código que el agente escribe e instala— y las extensiones
declaradas por una persona, con el mismo vocabulario.

---

## 2. Vocabulario

| Término                   | Definición normativa                                                                                 |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Árbol**                 | Contexto de Stroma con su fiber, su registro y su bus. Es la unidad de carga.                        |
| **Sesión**                | Árbol propio, aislado, construido desde el log y la composición declarada.                           |
| **Workspace**             | Directorio de trabajo. Agrupa sus sesiones y concentra la autoridad (`roots`, `cwd`, `hosts`).       |
| **Home del harness**      | Directorio del usuario (`~/.rorqual`, o `RORQUAL_HOME`). Almacén de perfiles, sesiones y artefactos. |
| **Sin agrupar**           | Sesión cuya cabecera no declara workspace, o cuya ruta ya no existe. Sigue siendo legible.           |
| **Perfil**                | Declaración inerte que selecciona una composición y fija opciones. No es código.                     |
| **Composición**           | Función en código que devuelve componentes. Es la fuente de verdad de _cómo_ se construye un árbol.  |
| **Artefacto**             | Un módulo ESM que implementa el contrato de componente. Su soporte es un archivo.                    |
| **Descriptor**            | Metadata externa al artefacto: nombre, versión, rango de compatibilidad, hashes, procedencia.        |
| **Índice**                | Registro append-only de instalaciones y retiradas por ámbito.                                        |
| **Generación**            | Identidad de contenido de una declaración más las entradas de perfil de su índice.                   |
| **Semilla**               | Valor que el store entrega al árbol al nacer, por copia.                                             |
| **Puerto**                | Interfaz que el entrypoint provee al árbol. Vehículo de lo compartido.                               |
| **Ámbito de declaración** | Dónde se registra y se aprueba un artefacto: perfil o sesión.                                        |
| **Ámbito de montaje**     | Dónde corre su fiber: el árbol de cada sesión, o el contexto de perfil para una instancia única.     |
| **Procedencia**           | Si un artefacto se escribió a mano o se construyó, y con qué insumos verificables.                   |

---

## 3. Unidad de carga: el árbol de sesión

### 3.1 Hechos del sustrato

- Cada sesión monta su árbol sobre un `Context` nuevo, no sobre un hijo del contexto del proceso
  ([sessions.ts](../rorqual/src/sessions.ts#L644)).
- El store publica por valor el proveedor de LLM y las **definiciones** de tools; no comparte el
  registro de tools del proceso ([sessions.ts](../rorqual/src/sessions.ts#L756-L757)).
- La composición se monta después de las dependencias compartidas, en orden de declaración, y debe
  publicar `agent` ([sessions.ts](../rorqual/src/sessions.ts#L764-L768)).
- Retirar una fiber revierte sus efectos en LIFO y descarga a sus consumidores
  ([fiber.ts](../stroma/packages/core/src/runtime/fiber.ts)).
- Una activación fallida revierte las etapas completadas y no publica el componente.
- Cada ámbito de eventos tiene su propio registro de hooks, así que un waterfall de una sesión no
  despierta a observadores de otra ni a los del proceso
  ([events.ts](../rorqual/src/events.ts#L292)).
- `open()` reconstruye el árbol desde el log; `acquire()` y su `release` delimitan la ejecución de
  una sesión ([sessions.ts](../rorqual/src/sessions.ts#L487)).

### 3.2 Propiedades derivadas

| Propiedad       | Enunciado                                                                                       |
| --------------- | ----------------------------------------------------------------------------------------------- |
| Aislamiento     | Una extensión instalada en una sesión no altera el árbol de otra.                               |
| Reversibilidad  | Desmontar una extensión revierte todos sus efectos, sin libro de cuentas externo.               |
| Reconstrucción  | Un árbol puede desmontarse y volver a montarse desde su log sin pérdida de conversación.        |
| Determinismo    | El conjunto de tools de una sesión es el que su árbol instanció; no depende de estado ambiente. |
| Fallo contenido | Una activación fallida no deja efectos ni bloquea al resto del árbol.                           |
| Hooks locales   | Los observadores de hooks viven en el ámbito del árbol que los monta.                           |

### 3.3 Límite

El árbol no comparte servicios vivos. Un recurso que debe ser único entre sesiones —un PTY, un pool
de conexiones, un caché— no puede ser un componente del árbol.

> **Regla de compartición.** La carga es por árbol; lo compartido es por puerto.

Un recurso compartido se declara como puerto que el entrypoint provee, y el árbol lo consume como
cualquier otra dependencia.

---

## 4. Unidad de declaración: el perfil

El perfil es un dato inerte que el árbol consume al nacer. **No es la composición**: la composición
vive en código y el perfil la selecciona.

### 4.1 Reglas

| Regla | Enunciado                                                                                                  |
| ----- | ---------------------------------------------------------------------------------------------------------- |
| R1    | El perfil **selecciona** una composición registrada en código; no la define.                               |
| R2    | El perfil **no contiene rutas ejecutables** ni módulos arbitrarios. Un nombre de composición es una clave. |
| R3    | El perfil es inerte: leerlo no monta, no importa y no ejecuta.                                             |
| R4    | Toda opción del perfil se valida con el mismo validador que usaría el montaje de la capacidad.             |
| R5    | El perfil no guarda estado de ejecución, ni resultados, ni decisiones ya tomadas.                          |
| R6    | La ausencia de perfil equivale a la composición por defecto del entrypoint.                                |

### 4.2 Contenido mínimo

El esquema se implementó en M13.2 (D142) y es cerrado: una clave desconocida es un error.

| Campo           | Significado                                                                |
| --------------- | -------------------------------------------------------------------------- |
| `v`             | Versión del esquema; hoy `1`.                                              |
| `composition`   | Clave de una composición registrada en código. Obligatoria.                |
| `mode`          | Modo de arranque por defecto (`repl`, `serve`); la línea de comandos gana. |
| `platform`      | Plataforma que debe ejecutarlo, o `inherit`; el binario la **verifica**.   |
| `executionMode` | Modo de ejecución por defecto de las sesiones nuevas; la CLI gana.         |
| `capabilities`  | Opciones por capacidad, validadas por la composición elegida.              |
| `approval`      | Ámbito y política con los que se autorizan instalaciones de perfil (M14).  |

El nombre del perfil es el de su directorio (`profiles/<name>/`); el archivo no lo repite y su
nombre se valida con `^[a-z][a-z0-9_-]{0,63}$`. Los `roots`, los `hosts` y el `cwd` **no** están
aquí: son del proyecto y los aporta el entrypoint, que es quien conoce el workspace (cuestión 11,
resuelta). `capabilities` solo puede fijar lo que la composición declara —límites, `web.methods`, la
tabla de `approval.policy` y los límites de extensiones—; nunca allowlists, `roots`, `writable` ni
`containment`.

El perfil no define la composición: la elige por nombre. La selección (`Selection` v2) es el dato
que el lanzador consume, y lleva la procedencia (`argv` o `profile` con nombre y digest).

La generación **no se escribe**: se deriva (sección 8).

### 4.3 Estructura en disco

```text
<home>/                            # ~/.rorqual, o RORQUAL_HOME
  profiles/<name>/
    profile.json                   # declaración (sección 4.2)
    declarations/<hash>.json       # copia de cada generación (sección 10)
    declarations/<hash>.entries.json # conjunto de entradas de cada generación (M14.11)
    extensions/
      index.jsonl                  # índice de perfil (sección 5)
      approvals.jsonl              # aprobaciones durables por id@version (D150)
      mod/<id>/<hash>.js           # artefactos de perfil
      meta/<id>.json               # descriptores de publicación (sección 7.2)

  sessions/<id>.jsonl              # log; la cabecera v5 lleva workspace, perfil y generación
  extensions/<id>/                 # artefactos e índice de sesión (sección 5)
```

El modo local —excepción declarada, no default— sustituye la rama de la sesión por la del propio
directorio, y deja el perfil donde estaba:

```text
<workspace>/.rorqual/
  sessions/<id>.jsonl
  extensions/<id>/
```

El home es un dato del entrypoint, no una ruta que el harness resuelva: la plataforma conoce la
convención de su host —y el permiso que la acompaña— y la composición la pasa como opción, igual que
el directorio de sesiones. El harness sigue sin conocer rutas.

El almacenamiento y la autoridad no coinciden a propósito. El workspace decide **qué puede tocar**
el árbol (`roots` de `fs`, `cwd` de `shell`, `hosts` de `web`) y agrupa sus conversaciones; el home
guarda **qué declaró** la persona y qué conversaciones existen. Reemplazar un workspace no toca el
perfil, y reemplazar el perfil no toca ninguna sesión.

---

## 5. Registro de artefactos

El índice es un JSONL append-only. Se reproduce en orden y el último registro de cada `id` gana.

| Campo       | Presente en | Significado                                                  |
| ----------- | ----------- | ------------------------------------------------------------ |
| `type`      | ambos       | `install` o `remove`.                                        |
| `id`        | ambos       | Identificador estable del artefacto.                         |
| `hash`      | `install`   | Hash de contenido del módulo. Es la identidad de la versión. |
| `scope`     | `install`   | `session` o `profile`.                                       |
| `createdAt` | ambos       | Marca temporal del registro.                                 |
| `intent`    | `install`   | Declaración de lo que el artefacto consume y produce.        |

El modelo nombra `hash` a la identidad de contenido; el código la guarda como `version` desde D113
—es el mismo hash corto— y la aprobación la publica como `hash`. El registro guarda además el
`purpose` legible, que la vista usa sin importar el módulo (M14.1).

Reglas del índice:

- Un `install` cuya versión ya no existe en disco se reporta como `failed` y no tumba el árbol.
- Una línea malformada se salta y se reporta; el resto se reproduce.
- Se escribe con la configuración comprometida, no con el intento: una instalación fallida no deja
  un registro que se reintente al reabrir.
- El índice puede leerse sin montar ningún árbol.

### 5.1 Instalación persistente

1. Se escribe el artefacto y se calcula el hash de su contenido.
2. Se guarda en `mod/<id>/<hash>.js`. Una versión existente no se pisa.
3. Se registra en el índice: `type`, `id`, `purpose`, `version` (el hash), `scope`, `intent`,
   `createdAt`.
4. Se aprueba `id@hash` en el ámbito declarado (sección 9).
5. Cambia la generación (sección 8).
6. Las sesiones nuevas instancian el artefacto al nacer; las ya montadas no cambian (I8).
7. La recarga es explícita y solo procede en una sesión sin ejecución en curso.

### 5.2 Retirada y recolección

- Retirar es un registro `remove`; el último registro de cada `id` gana.
- Un artefacto se puede recolectar cuando ninguna generación viva lo referencia.
- Una sesión cuya generación referencia un artefacto ausente se abre con esa extensión en `failed`;
  el resto del árbol queda intacto.
- Una sesión cuya composición ya no publica un servicio que una extensión declara en su `intent` se
  abre con esa extensión en `failed` y el servicio faltante en el error (D118).
- Reinstalar el mismo contenido reproduce el mismo hash y, por tanto, la misma identidad.
- La vuelta a una generación anterior no es una operación del modelo: se restaura el perfil y se
  recarga, lo que produce una generación nueva (D154).

**Implementado en M14.9, M14.12 y M14.13.** `removeProfileArtifact` anexa el `remove` y **no** borra
el módulo: la recolección espera a que ninguna generación viva lo referencie, como pide esta
sección. El modo `profile --remove` confirma por terminal y no pide la aprobación de instalación
porque retirar reduce privilegios. Al abrir, la sesión monta su snapshot y una extensión cuyo módulo
falta queda en `failed` sin tumbar el resto; si falta el snapshot entero, la sesión abre sin
artefactos de perfil y lo reporta (D152).

---

## 6. Ámbitos: declaración y montaje

Declarar y montar son ejes distintos. El primero decide **quién autoriza y dónde se guarda**; el
segundo, **dónde corre la fiber**.

| Eje             | Valores                               | Decide                                                               |
| --------------- | ------------------------------------- | -------------------------------------------------------------------- |
| **Declaración** | `profile` o `session`                 | almacenamiento, aprobación y visibilidad                             |
| **Montaje**     | árbol de sesión, o contexto de perfil | ámbito de los hooks, visibilidad de servicios y número de instancias |

### 6.1 Reglas

| Regla | Enunciado                                                                                                                                |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| S1    | Un artefacto declarado en el perfil se instancia **en el árbol de cada sesión**, salvo excepción S3.                                     |
| S2    | Su `inject` se valida contra el árbol donde se monta. Si no resuelve, el registro se rechaza y el error nombra el servicio faltante.     |
| S3    | Un artefacto se monta en el contexto de perfil solo si su `intent` no requiere servicios del árbol de sesión y necesita instancia única. |
| S4    | Los hooks son locales al ámbito donde se monta: observar `tools.*` exige una fiber dentro del árbol de la sesión.                        |
| S5    | En conflicto de `id`, gana la declaración más específica: sesión sobre perfil.                                                           |
| S6    | Una declaración de sesión no se propaga a otras sesiones ni se hereda por las futuras.                                                   |

S1 es la regla que hace útil el perfil: **declarado una vez, instanciado por conversación**. No hay
estado compartido, la aprobación es única y cada sesión conserva su aislamiento.

### 6.2 Consecuencia de la regla de hooks

Como cada árbol tiene su propio registro de hooks, un guarda o un redactor declarado en el perfil no
puede ser una instancia compartida: se monta una fiber por sesión, aunque el artefacto se registre y
se apruebe una sola vez. Esto es una propiedad del kernel, no una preferencia.

### 6.3 Consecuencia de I7: orden de composición

Sin activación diferida (D118), S2 se cumple en el instante del montaje: la key tiene que estar
publicada cuando el artefacto se activa. De ahí una disciplina de composición, no una preferencia:
**el host de extensiones se declara después de todo proveedor cuyas keys un artefacto pueda
inyectar.** Una composición que lo declare antes rechaza la instalación nombrando el servicio
faltante, y en la restauración abre esa extensión en `failed`; el resto del árbol queda intacto.

La alternativa —dejar la fiber en espera y activarla cuando el servicio aparece— se descarta porque
hace que el conjunto de tools de una sesión dependa del orden de montaje, que es exactamente lo que
la propiedad de determinismo (sección 3.2) niega.

---

## 7. Artefacto

### 7.1 Soporte y formatos

El soporte de un artefacto es **un archivo**. Se admiten dos formatos, declarados en el descriptor:

| Formato  | Definición                                                              | Uso previsto                            |
| -------- | ----------------------------------------------------------------------- | --------------------------------------- |
| `source` | Escrito a mano; solo importa el contrato del harness.                   | artefactos del agente; máxima auditoría |
| `bundle` | Construido antes de registrarse; dependencias inlineadas en un archivo. | plugins publicados que usan librerías   |

Reglas:

- A1 El artefacto se carga como un módulo; nunca resuelve dependencias en tiempo de carga.
- A2 Sus únicas importaciones de runtime son el contrato del harness.
- A3 Una implementación de varios archivos se bundlea antes de registrarse; el registro solo acepta
  un archivo.
- A4 El formato `bundle` degrada la legibilidad: la aprobación debe registrar su procedencia.

**Implementado en M14.10.** `ProfileArtifactDescriptor.format` declara `source` o `bundle`; la
validación exige `builtWith` y procedencia `built` para un bundle, y procedencia `authored` para un
source. El registro sigue aceptando un archivo en ambos casos; el formato es metadata de auditoría.

### 7.2 Descriptor

Metadata externa al artefacto. Es dato: nunca se importa ni se ejecuta.

| Campo        | Significado                                                         |
| ------------ | ------------------------------------------------------------------- |
| `id`         | Identificador estable.                                              |
| `version`    | Versión legible del autor.                                          |
| `format`     | `source` o `bundle` (sección 7.1).                                  |
| `harness`    | Rango de compatibilidad con el harness. Se valida al registrar.     |
| `bundleHash` | Hash del archivo registrado.                                        |
| `sourceHash` | Hash de las fuentes, si existen.                                    |
| `builtWith`  | Herramienta y versión de construcción, si es `bundle`.              |
| `provenance` | `authored` o `built`, con los insumos verificables que se conozcan. |

El descriptor es opcional para artefactos locales y del agente; es obligatorio para publicar.

**Implementado en M14.8.** `ProfileArtifactDescriptor` vive en el contrato y se escribe en
`profiles/<name>/extensions/meta/<id>.json`; `assertProfileDescriptor` lo valida al registrar contra
`HARNESS_VERSION`. El rango admite el subconjunto exacto, `>=`, `>`, `<=`, `<`, `=`, `^`, `~` y `*`
separados por espacios; sin `||` ni pre-releases. `version` es la etiqueta del autor y `bundleHash`
la identidad (el mismo valor que el índice llama `version`, D148).

### 7.3 Procedencia y auditabilidad

- Un `source` se audita leyendo el archivo.
- Un `bundle` se audita contra su descriptor: hashes de fuentes, herramienta y rango.
- Un `bundle` sin `sourceHash` es aprobable, pero se marca como no reproducible.
- La aprobación se ata al hash del bundle; cambiar la receta de construcción cambia la identidad.

---

## 8. Generación

La generación identifica un conjunto declarado de forma única y reproducible:

```text
generation = H(declaración canónica ‖ entradas de perfil del índice, en orden)
```

**Implementado en M14.4 (D149), M14.11, M14.12 y M14.13.** La fórmula vigente es el digest canónico
de la declaración (D142) más las entradas efectivas de `install` del índice de perfil, en orden, con
`id`/`version`/`scope`/`intent`; el hash es SHA-256 del JSON canónico (D121) y la sesión lo escribe
en su cabecera v5, junto con el perfil y su digest. **Los descriptores no entran en el hash** aunque
la fórmula original de esta sección los mencionara: son metadata inerte (I13), incorporarlos
cambiaría la generación de todo artefacto con descriptor y haría que editar una etiqueta forzara una
recarga (D153, cuestión 12 resuelta). `extensionGeneration` normaliza las entradas antes de hashear,
así que el `purpose` y cualquier otro añadido de lectura tampoco alteran la identidad.

**La reproducción está implementada (M14.12).** Al abrir una sesión v5 con generación, el host lee
`declarations/<hash>.entries.json`, recalcula el hash con la declaración archivada y monta esas
entradas, no el índice vigente. Si el snapshot falta o no coincide, la sesión abre degradada sin
artefactos de perfil y lo reporta; nunca se cae al índice vigente (D152). **La recarga está
implementada (M14.13):** `SessionStore.reload` desmonta y remonta el árbol contra la generación
vigente y anexa un registro `generation` (D154).

Propiedades:

- **Identidad por contenido.** Cambiar la declaración o cualquier entrada del perfil — incluida la
  versión de un módulo — cambia la generación. Cambiar un descriptor no la cambia.
- **Fijación por sesión.** Cada sesión registra la generación con la que cargó. Reabrirla reproduce
  ese conjunto de tools, no el vigente.
- **Sin propagación implícita.** Un cambio de generación no altera árboles ya montados.
- **Recarga explícita.** Recargar es desmontar y volver a montar un árbol contra la generación
  vigente. Solo procede en una sesión sin ejecución en curso.
- **Reversión por descarte.** Una recarga fallida no requiere compensación: el kernel revierte los
  efectos de la generación descartada y el archivo sigue registrando la anterior.

---

## 9. Aprobación

La aprobación autoriza un artefacto concreto en un ámbito concreto.

| Regla | Enunciado                                                                             |
| ----- | ------------------------------------------------------------------------------------- |
| P1    | No hay instalación sin aprobación. Sin decisión favorable, la instalación no procede. |
| P2    | La aprobación se ata a `id@hash` y al ámbito.                                         |
| P3    | Cambiar el hash invalida la aprobación anterior.                                      |
| P4    | La aprobación de perfil se otorga fuera del diálogo de una sesión.                    |
| P5    | La aprobación no es contención: autoriza ejecución en el proceso, no la aísla.        |
| P6    | La aprobación registra el descriptor: hash del bundle y, si existe, hash de fuentes.  |

**Aprobación de perfil (D150).** La aprobación autoriza el artefacto (`id@version`, ámbito perfil) y
su ejecución; **no** autoriza las operaciones que declara su `intent`. Cada llamada de `fs.write`,
`shell` o `web.mutate` pasa por su costura con la política de la sesión y las reglas; la tabla
`approval.policy` del perfil (D146) decide por clase. La instalación se decide fuera de una sesión,
con la persona delante, y se registra en `approvals.jsonl`. El canal es el modo `profile` del
lanzador (M14.7): `--profile <nombre> profile --install <manifiesto>`, con confirmación por
terminal.

---

## 10. Auditoría y reconstrucción

Con el log de la sesión y el registro de generación se puede responder, sin telemetría adicional:

- qué extensiones tuvo una sesión,
- con qué versión y hash,
- bajo qué declaración de perfil,
- y con qué aprobaciones.

La declaración que una sesión usó no se lee del archivo vigente: cada cambio de generación deja una
copia en `declarations/<hash>.json`, y la sesión registra la generación con la que cargó (I6). La
reconstrucción es una función de `(log, generación, declaración archivada, artefactos disponibles)`,
así que no depende de que nadie edite `profile.json` ni de que el workspace exista.

**Implementado en M14.4, M14.5, M14.11, M14.12 y M14.13.** La sesión escribe la generación en su
cabecera v5 junto con el perfil y su digest (M14.4, M14.12), el factory archiva `profile.json` como
`declarations/<hash>.json` (M14.5) y las entradas del perfil como `declarations/<hash>.entries.json`
(M14.11); `verifyGeneration` recalcula el hash. La **reproducción** monta ese conjunto al abrir
(M14.12) y la **recarga** anexa un registro `generation` con la generación nueva (M14.13), así que
la reconstrucción no depende de `profile.json` ni del índice vigente.

Si un artefacto de una generación antigua ya no existe, la sesión se abre con la extensión en
`failed` y el resto del árbol intacto (sección 5.2). Si falta el snapshot entero, la sesión abre sin
artefactos de perfil y lo reporta; no se reconstruye desde el índice vigente.

---

## 11. Invariantes

| Id  | Invariante                                                                                     |
| --- | ---------------------------------------------------------------------------------------------- |
| I1  | Una extensión de una sesión no altera el árbol de otra.                                        |
| I2  | Toda instalación es un efecto reversible; desmontar la sesión la revierte.                     |
| I3  | Una activación fallida no deja efectos ni registro de instalación.                             |
| I4  | La declaración de perfil no contiene rutas ejecutables ni módulos arbitrarios.                 |
| I5  | La identidad de una generación es un hash de contenido.                                        |
| I6  | Cada sesión registra la generación con la que cargó.                                           |
| I7  | El ámbito de montaje cubre todos los `inject`; si no, la instalación se rechaza (D118).        |
| I8  | No hay propagación implícita a árboles montados.                                               |
| I9  | Toda aprobación se ata a `id@hash` y a un ámbito.                                              |
| I10 | Lo compartido entre sesiones se declara como puerto, no como componente del árbol.             |
| I11 | Declaración y montaje son ejes independientes; una declaración de perfil no implica instancia. |
| I12 | Un artefacto solo importa el contrato del harness en runtime.                                  |
| I13 | Un descriptor nunca se importa ni se ejecuta.                                                  |

---

## 12. Casos de referencia

Casos tomados de otros harnesses, evaluados contra las costuras disponibles.

| Caso                                 | Origen                                          | Necesita                                    | Clase            | Ámbito de montaje |
| ------------------------------------ | ----------------------------------------------- | ------------------------------------------- | ---------------- | ----------------- |
| Redactor de secretos en resultados   | pi `tool_result`; DSH `result-pruner`           | `tools.post_execute`                        | expresable hoy   | árbol de sesión   |
| Tool pura registrada en runtime      | pi `examples/extensions/dynamic-tools.ts`       | registro de tools                           | expresable hoy   | árbol de sesión   |
| Reglas del proyecto en el prompt     | pi `examples/extensions/claude-rules.ts`        | ensamblado de prompt                        | costura ausente  | —                 |
| Compactación propia                  | pi `examples/extensions/custom-compaction.ts`   | costura de compactación y modelo por sesión | costura ausente  | —                 |
| Guarda de acción destructiva         | pi `examples/extensions/confirm-destructive.ts` | eventos de ciclo de vida con cancelación    | costura ausente  | —                 |
| Guarda de repositorio sucio          | pi `examples/extensions/dirty-repo-guard.ts`    | subproceso, cancelación y ciclo de vida     | costura ausente  | —                 |
| Formatter tras edición               | Claude Code `PostToolUse`                       | hooks de escritura                          | costura ausente  | —                 |
| Proveedor de modelo                  | pi `custom-provider-*`, OpenCode                | sustituir el proveedor de LLM               | composición      | —                 |
| Puente MCP                           | Claude Code, DSH, OpenCode                      | puerto de subproceso y puente de tools      | composición      | —                 |
| Estado o notificación en la interfaz | pi `notify.ts`                                  | superficie de cliente                       | fuera de alcance | —                 |

Lecturas del cuadro:

1. **Los hooks son de sesión por construcción.** Cualquier extensión que observe o veté tools es una
   fiber por sesión (sección 6.2).
2. **Lo que cambia la identidad no es artefacto.** Proveedores, puentes y backends son composición o
   puertos; es también donde aparecen las dependencias externas.
3. **Los bloqueos son costuras ausentes, no formato.** Prompt, compactación, escritura, ciclo de
   vida y superficie de cliente se resuelven añadiendo la costura correspondiente.
4. **Un artefacto no hereda privilegios.** Si usa una capacidad, pasa por la autorización de esa
   capacidad. Su `intent` debe declararlo.

---

## 13. Contrato de autoría

### 13.1 Lo que el autor debe conocer

1. El contrato de componente: `inject`, `provide`, `apply`, y que toda retirada es un efecto
   reversible.
2. El catálogo de costuras: qué hook existe, cuándo se dispara y qué puede devolver.
3. Su `intent`: qué inyecta, qué provee y qué hooks observa.
4. La regla de declaración y montaje (sección 6).
5. La regla de autoridad: las capacidades se usan por sus servicios; no se heredan privilegios.

### 13.2 Lo que el autor no necesita conocer

La implementación del kernel: creación de ámbitos, cálculo de epochs, registro de proveedores y
mecánica del bus. El autor consume un catálogo, no el planificador.

### 13.3 Verificación mecánica

| Mecanismo               | Efecto                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| Validación del `intent` | Un `inject` que no resuelve en el ámbito de montaje rechaza el registro con el servicio faltante. |
| Contrato de conformidad | Montar el artefacto en un árbol de prueba, comprobar hooks, retirada y servicios no declarados.   |
| Error explícito         | Lo que exige composición responde que es composición, no un fallo opaco.                          |
| Rango de `harness`      | El descriptor declara compatibilidad; se valida al registrar.                                     |

### 13.4 SDK de autoría

Un SDK de autoría es admisible si cumple una condición: **no existe en runtime**.

| Pieza                  | Qué es                                                 | Cuándo se usa         |
| ---------------------- | ------------------------------------------------------ | --------------------- |
| Tipos del contrato     | Declaraciones que se borran al construir               | autoría               |
| Catálogo de costuras   | Lista generada desde el código, con semántica por hook | autoría y consulta    |
| Kit de conformidad     | Pruebas que montan el artefacto en un árbol falso      | autoría y publicación |
| Cargador de desarrollo | Monta un archivo local en una sesión, con aprobación   | desarrollo            |

**Ninguna de las dos está implementada ni es objetivo (D155).** El ciclo real de desarrollo es
`profile --install` seguido de `POST /sessions/:id/reload`, y la conformidad se comprueba montando
el artefacto en una sesión real o en las pruebas del harness. Un kit de autoría solo tendría sentido
si Rorqual publicara un contrato para terceros; hoy no lo hace.

Quedan excluidos los SDK que aportan runtime propio: clase base con ciclo de vida, localizador de
servicios, bus de eventos propio o registro paralelo. Un runtime dentro del artefacto sustituye la
composición del harness por otra, impide validar el `intent` y rompe la garantía de reversión.

> **Regla del SDK.** Las importaciones de runtime de un artefacto son exactamente el contrato del
> harness; todo lo demás ocurre en tiempo de autoría.

### 13.5 Publicación

Publicar un artefacto fuera del repositorio exigiría descriptor válido, ejemplo canónico, guía de
autor y kit de conformidad en verde. Rorqual **no publica hoy un contrato de autoría para terceros**
(D155), así que ese requisito queda suspendido: la vía es el artefacto que instala el agente o el
perfil, con aprobación, y la compatibilidad se comprueba en el montaje real.

---

## 14. No objetivos

- Propagación automática de cambios a árboles ya montados.
- Declarar la composición como árbol de plugins en YAML.
- Instalar módulos por ruta arbitraria desde la declaración.
- Resolver dependencias en tiempo de instalación.
- Ejecutar scripts de instalación o de build dentro del harness.
- Admitir addons nativos como artefactos.
- Compartir servicios vivos dentro del árbol.
- Contención del código de extensión. La aprobación autoriza; no aísla.
- Sustituir el registro de tools del proceso por uno compartido.
- Auto-actualización sin aprobación.
- Un kit de conformidad de autoría y un cargador de desarrollo (D155). El ciclo es
  `profile --install` más `POST /sessions/:id/reload`; un contrato de autoría para terceros queda
  fuera mientras no haya terceros.

---

## 15. Cuestiones abiertas

Las resueltas conservan su número y su lugar: el apéndice B las cita por número.

1. **Resuelta (D117).** El almacenamiento vive en el home del harness: `profiles/<name>/`,
   `sessions/` y `extensions/`. El workspace conserva la autoridad y agrupa sus sesiones; el
   workspace concreto de cada sesión va en su cabecera (D119). Implementado en M13.1.
2. **Resuelta (M13-13, D142).** El perfil **declara** `platform` o `inherit`, pero no la elige: el
   binario que arranca la verifica y un host distinto es error de uso. La plataforma sigue siendo
   del entrypoint.
3. **Resuelta (M13-15, implementada en M14.7).** El canal de una instalación de perfil es la consola
   del workspace —el modo `profile` con confirmación por terminal—; el perfil declara el ámbito
   (`scope: "profile"`) y la política. La aprobación durable queda en `approvals.jsonl` (D150).
4. **Resuelta (D154, M14.13).** No hay desalojo de sesiones ociosas: la recarga es explícita y la
   política de desalojo queda como optimización de P17, no como condición de corrección.
5. **Resuelta (D152, M14.12).** Una sesión cuya generación no tiene snapshot válido se abre
   **degradada**: sin artefactos de perfil, con `<profile>` reportado y el resto del árbol intacto.
   No se rechaza la sesión ni se cae al índice vigente.
6. **Resuelta (D154, M14.13).** Volver a una generación anterior no es una operación del modelo:
   restaurar el perfil y recargar produce una generación nueva. La sesión reproduce la suya al
   abrir.
7. **Resuelta (D154, M14.13).** Un cambio de generación no toca una sesión en ejecución (I8): la
   recarga exige una sesión sin ejecución en curso y la rechaza con `conflict` si hay una.
8. **Resuelta (D118, M14.2).** Un artefacto puede declarar hooks sobre capacidades que la sesión no
   monta: el `intent` se valida al instalar y al restaurar, y la sesión reporta el servicio faltante
   sin montar el artefacto (I7).
9. **Resuelta (D150).** La aprobación de perfil cubre la **instalación y la ejecución**, no las
   operaciones: cada llamada de una capacidad pasa por su costura y por la política de la sesión; la
   tabla `approval.policy` del perfil es la palanca por clase y el `intent` no autoriza. La
   instalación se decide fuera de una sesión y se registra por `id@version` en `approvals.jsonl`.
10. **Resuelta por la estructura del §4.3, con el mapeo de M14.11 y la reproducción de M14.12.** La
    sesión registra su generación y su perfil (I6), el perfil conserva `declarations/<hash>.json` y
    el conjunto de entradas en `declarations/<hash>.entries.json`; `verifyGeneration` recalcula el
    hash y el host monta el snapshot al abrir.
11. **Resuelta.** Los `roots`, los `hosts` y el `cwd` los aporta el entrypoint del workspace, que es
    quien conoce el proyecto; el perfil no los declara (§4.2).
12. **Resuelta (D153, M14.12).** La generación **no** incluye los descriptores: hashea la
    declaración y las entradas normalizadas a `id`/`version`/`scope`/`intent`. El descriptor es
    metadata inerte (I13) y editarlo no cambia la generación. Es una desviación documentada de la
    fórmula del §8.

---

## 16. Relación con los contratos actuales

| Concepto del modelo   | Contrato actual                        | Cambio conceptual                                                                                                  |
| --------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Ámbito                | `ExtensionStoreFactory.forSession`     | **Hecho en M13.1 y usado en M14.3:** `forProfile` monta el ámbito del perfil                                       |
| Almacenamiento        | `SessionStoreOptions.directory`        | Sin cambio en el harness: la plataforma resuelve la raíz (home o modo local)                                       |
| Índice                | `ExtensionRecord` (`install`/`remove`) | **Hecho en M14.1 (D148):** `scope` e `intent`; las líneas previas se leen como sesión                              |
| Validación del intent | `extensionHostComponent`               | **Hecho en M14.2 (D118):** I7 aplicado al instalar y al restaurar                                                  |
| Instanciación         | `SessionConfig`                        | **Hecho en M14.3 (S1):** `profile` monta la declaración del perfil en cada sesión                                  |
| Descriptor            | No existe                              | **Hecho en M14.8:** `meta/<id>.json` inerte, validado contra `HARNESS_VERSION` al registrar                        |
| Declaración           | No existe                              | **Hecho en M13.2 (D142):** dato inerte; M14.5 archiva la copia por generación                                      |
| Generación            | No existe                              | **Hecho en M14.4 y M14.12 (I5/I6):** cabecera v5 con perfil, digest y hash del conjunto                            |
| Aprobación de perfil  | No existe                              | **Hecho en M14.6–M14.7 (D150):** `approvals.jsonl` por `id@version` y el modo `profile` con terminal               |
| Retirada              | No existe                              | **Hecho en M14.9:** `remove` anexado; el módulo se conserva hasta la recolección (§5.2)                            |
| Reproducción          | No existe                              | **Hecho en M14.12:** monta `declarations/<hash>.entries.json` verificado al abrir; degrada si falta                |
| Recarga               | No existe                              | **Hecho en M14.13:** `SessionStore.reload` y registro `generation`; sin vuelta atrás ni desalojo                   |
| Semilla               | `llm` y definiciones de tools          | Extender a artefactos de perfil                                                                                    |
| Composición           | `SessionStoreOptions.composition`      | Sin cambios: sigue siendo código                                                                                   |
| Conformidad           | `tools/platform-contract`              | **No objetivo por ahora (D155):** la conformidad se comprueba montando el artefacto; el patrón queda si se publica |

---

## Apéndice A. Evidencia externa

Mecanismos observados en otros harnesses, como evidencia para I8 (sin propagación implícita) y para
la separación entre declaración y montaje.

| Harness     | Unidad durable                    | ¿Propaga a árboles montados?                       | Disparador                   |
| ----------- | --------------------------------- | -------------------------------------------------- | ---------------------------- |
| DSH         | perfil (manifiesto y pnpm)        | sí: recomposición del árbol común, con rollback    | watcher HMR o plugin manager |
| Claude Code | ámbitos de settings               | no: carga al inicio y `/reload-plugins`            | humano o arranque            |
| pi          | directorios de usuario y proyecto | reemplaza el runtime del proceso                   | `/reload` o `ctx.reload()`   |
| OpenCode    | config del proyecto               | nueva generación en la siguiente activación        | watcher de archivos          |
| Codex       | `config.toml` por capas           | config por hilo; plugins, hooks y MCP se refrescan | arranque o evento de plugin  |

Fuentes: DSH [app-boot](../research/deepseek-harness/packages/boot/app-boot/README.md#L94) y
[hmr](../research/deepseek-harness/packages/boot/hmr/README.md); Claude Code
[plugin loading](https://code.claude.com/docs/en/plugins/loading); pi
[extensions](../research/pi/packages/coding-agent/docs/extensions.md#L50); OpenCode
[PR 39224](https://github.com/anomalyco/opencode/pull/39224); Codex
[effective_plugin_change.rs](../research/codex/codex-rs/app-server/src/effective_plugin_change.rs).

Observaciones que sostienen el modelo:

1. Solo DSH propaga en vivo, y puede porque el perfil y las sesiones comparten árbol. No es una
   función aislable: es una consecuencia del sustrato.
2. Los demás tratan la actualización como una operación con coste y disparador visible. Claude Code
   conserva la versión anterior para las sesiones que ya la cargaron y advierte del coste sobre la
   caché de prompt.
3. Varios ecosistemas de plugins declaran reglas de identidad de dependencias en runtime: OpenCode
   exige externalizar `effect` porque dos copias no comparten fibras ni estado
   ([plugin README](../research/opencode/packages/plugin/README.md)). Es la clase de problema que el
   artefacto de archivo único evita por construcción.
4. DSH separa `sessions/` de `profiles/` y trata el workspace como metadata: filtra por identidad de
   directorio físico ([acp](../research/deepseek-harness/packages/acp/acp/README.md#L67)). Rorqual
   materializa el workspace como clave de almacenamiento por aislamiento, no por imitar la forma.

## Apéndice B. Dependencias de implementación

Orden derivado de las relaciones del modelo, no de preferencias.

| Paso                                             | Depende de             | Habilita                                                      |
| ------------------------------------------------ | ---------------------- | ------------------------------------------------------------- |
| Registro con `scope` e `intent`                  | —                      | todo lo demás                                                 |
| Factory por ámbito y validación de `intent`      | registro               | S2, I7                                                        |
| Instanciación por sesión de artefactos de perfil | factory                | S1, I11                                                       |
| Registro de la generación en la sesión           | instanciación          | I5, I6, auditoría                                             |
| Descriptor y rango de `harness`                  | registro               | **Hecho en M14.8:** `meta/<id>.json` y validación del rango   |
| Formato `bundle` y procedencia                   | descriptor             | **Hecho en M14.10:** `format` y coherencia con `provenance`   |
| Kit de conformidad y cargador de desarrollo      | factory                | **No objetivo por ahora (D155, M14.14)**                      |
| Reproducción al abrir                            | registro de generación | **Hecho en M14.12:** snapshot verificado y apertura degradada |
| Recarga explícita                                | registro de generación | **Hecho en M14.13:** `reload` y registro `generation`         |

Bloqueos por decisión pendiente (sección 15): ya no queda ninguno. La 4, 5, 6, 7 y 12 quedaron
resueltas en D152–D154 (M14.12 y M14.13). El kit de conformidad y el cargador de desarrollo quedaron
fuera del plan en D155 (M14.14); sigue pendiente la recolección de módulos que ninguna generación
viva referencia (P17).

Este apéndice ordena solo trabajo de este modelo. La raíz del home, la cabecera de workspace y el
modo local son precondiciones de M2 y M6 en [`mejoras-pendientes.md`](mejoras-pendientes.md), no
pasos de aquí; y los bloqueos por mejora son los de la ficha M14.
