# Modelo de extensiones: declaración por perfil y montaje por árbol

## Metadatos

| Campo               | Valor                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------ |
| Estado              | **Vigente.** Perfil, artefactos, descriptor, aprobación y recarga (M14); despliegue de perfil (M16.1); autoría por archivos y aprobación A-1 (D332–D333). |
| Ámbito              | Declaración, montaje, almacenamiento, artefacto, aprobación, recarga y autoría.                                                                           |
| Sujeto de confianza | El workspace para la autoridad (`roots`, `cwd`); el home del harness para el almacenamiento.                                                              |
| Contratos afectados | `ExtensionStore`, `ExtensionRecord`, `SessionStoreOptions.composition`, formato de sesión.                                                                |

> **Despliegue de perfil (M16.1–M16.4, D332–D333).** La extensión es despliegue de perfil (D156):
> el perfil declara y la sesión instancia. La generación, el snapshot y la declaración archivada se
> retiraron; el §8 queda como registro de lo descartado. El manifiesto, la aprobación por
> `(perfil, id@hash)`, las tools del agente, el builder y la composición Creator con recarga
> diferida están hechos (M16.2–M16.4; ver [`fase-14-plan.md`](../dev-docs/archive/fase-14-plan.md)).
> `D332` añadió autoría sobre archivos vía `ctx.fs` (`entryPath`/`filePaths`), caché de sesión
> (`buildId`), ensayo seguro (`try_extension`) y diagnóstico de nivel único; `D333` retiró el
> análisis regex de capacidades del flujo de aprobación en favor de explicación en lenguaje natural
> (`needs`), diff compacto (`sourceDiff`) y aviso explícito de ejecución in-process sin sandbox.

> **Una skill no es un artefacto de perfil (M24).** Las skills conformes a Agent Skills son datos
> —texto y recursos en disco—, no módulos ESM que se despliegan y se aprueban por hash. Se descubren
> en `.rorqual/skills` y `.agents/skills` del proyecto y en las raíces del usuario, y su
> [guía de uso](../docs/capacidades.md#skills) describe el formato y los límites. Envolver una skill
> en una extensión obligaría a escribir código por cada skill y a aprobarla por hash, que es justo
> lo que no hace falta para un archivo de texto.

Este documento fija el modelo. No describe implementación ni historial de decisiones; el §8 se
conserva solo para explicar qué se retiró y por qué.

---

## 1. Propósito

Definir cuatro cosas y su relación:

1. **Unidad de declaración:** el perfil, que declara qué artefactos despliega y con qué política.
2. **Unidad de montaje:** el árbol de sesión, que instancia lo declarado.
3. **Artefacto:** qué soporte, formato y metadata tiene lo que se despliega.
4. **Aprobación y auditoría:** quién autoriza y qué queda registrado.

El modelo cubre el **despliegue de perfil**: una persona —o el agente con aprobación humana— instala
un artefacto en un perfil, y cada sesión de ese perfil lo instancia. No hay un régimen de
instalación por sesión.

---

## 2. Vocabulario

| Término               | Definición normativa                                                                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Árbol**             | Contexto de Stroma con su fiber, su registro y su bus. Es la unidad de montaje.                                                                                                                                    |
| **Sesión**            | Árbol propio, aislado, construido desde el log y la composición declarada.                                                                                                                                         |
| **Workspace**         | Directorio de trabajo. Agrupa sus sesiones y concentra la autoridad (`roots`, `cwd`, `hosts`).                                                                                                                     |
| **Home del harness**  | Raíces XDG del usuario (`$XDG_CONFIG_HOME/rorqual` para configuración y perfiles, `$XDG_DATA_HOME/rorqual` para sesiones y artefactos), o `RORQUAL_HOME` si se fija. Un `~/.rorqual` heredado se adopta con aviso. |
| **Sin agrupar**       | Sesión cuya cabecera no declara workspace, o cuya ruta ya no existe. Sigue siendo legible.                                                                                                                         |
| **Perfil**            | Declaración inerte que selecciona una composición y fija opciones. No es código.                                                                                                                                   |
| **Composición**       | Función en código que devuelve componentes. Es la fuente de verdad de _cómo_ se construye un árbol.                                                                                                                |
| **Artefacto**         | Un módulo ESM que implementa el contrato de componente. Su soporte es un archivo.                                                                                                                                  |
| **Descriptor**        | Metadata externa al artefacto: nombre, versión, rango de compatibilidad, hashes, procedencia.                                                                                                                      |
| **Índice**            | Registro append-only de instalaciones y retiradas de un perfil.                                                                                                                                                    |
| **Semilla**           | Valor que el store entrega al árbol al nacer, por copia.                                                                                                                                                           |
| **Puerto**            | Interfaz que el entrypoint provee al árbol. Vehículo de lo compartido.                                                                                                                                             |
| **Ámbito**            | Dónde se registra y se aprueba un artefacto. Hoy solo `profile`; `session` está reservado.                                                                                                                         |
| **Ámbito de montaje** | Dónde corre su fiber: el árbol de cada sesión (`session`) o el del proceso (`profile`, S3-lite).                                                                                                                   |
| **Procedencia**       | Si un artefacto se escribió a mano o se construyó, y con qué insumos verificables.                                                                                                                                 |

---

## 3. Unidad de montaje: el árbol de sesión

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

El perfil es un dato inerte que el árbol consume al nacer. **No es la composición**: desde v2 (D212)
la **declara** —el plugin incorporado y los artefactos, cada uno con su hash— y no aporta código ni
rutas. El incorporado es el nodo que conserva la función de antes: elegir una composición registrada
en código, por su nombre.

### 4.1 Reglas

| Regla | Enunciado                                                                                         |
| ----- | ------------------------------------------------------------------------------------------------- |
| R1    | El perfil **declara** los plugins del cierre; exactamente uno, el incorporado, omite el `hash`.   |
| R2    | El perfil **no contiene rutas ejecutables** ni módulos arbitrarios. Un id de plugin es una clave. |
| R3    | El perfil es inerte: leerlo no monta, no importa y no ejecuta.                                    |
| R4    | Toda opción del perfil se valida con el mismo validador que usaría el montaje de la capacidad.    |
| R5    | El perfil no guarda estado de ejecución, ni resultados, ni decisiones ya tomadas.                 |
| R6    | La ausencia de perfil equivale a la composición por defecto del entrypoint.                       |

### 4.2 Contenido mínimo

El esquema se implementó en M13.2 (D142) y es cerrado: una clave desconocida es un error.

| Campo                | Significado                                                                                         |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| `v`                  | Versión del esquema; hoy `2`. Un archivo v1 se rechaza y el mensaje dice cómo se reescribe (D212).  |
| `plugins`            | Lista de plugins que componen la sesión. Obligatoria. Exactamente uno omite `hash`: el incorporado. |
| `plugins[].id`       | Clave del nodo: el nombre del incorporado o el id de un artefacto.                                  |
| `plugins[].hash`     | Hash de contenido del artefacto (16 hex). Declararlo pide un artefacto instalado.                   |
| `plugins[].disabled` | Instalado y no activo: el nodo se conserva en el cierre y no se monta.                              |
| `mode`               | Modo de arranque por defecto (`repl`, `serve`); la línea de comandos gana.                          |
| `platform`           | Plataforma que debe ejecutarlo, o `inherit`; el binario la **verifica**.                            |
| `executionMode`      | Modo de ejecución por defecto de las sesiones nuevas; la CLI gana.                                  |
| `capabilities`       | Opciones por capacidad, validadas por la composición elegida.                                       |
| `approval`           | Ámbito y política con los que se autorizan instalaciones de perfil (M14).                           |

Un artefacto declarado fija su `hash` y tiene que estar instalado: el cierre lo comprueba y un nodo
declarado y no instalado es **error del plan**, no un nodo deshabilitado (D209, D225). `disabled`
significa instalado y no activo, y deshabilitar gana sobre cambiar `url` o `config`.

El nombre del perfil es el de su directorio (`profiles/<name>/`); el archivo no lo repite y su
nombre se valida con `^[a-z][a-z0-9_-]{0,63}$`. Los `roots`, los `hosts` y el `cwd` **no** están
aquí: son del proyecto y los aporta el entrypoint, que es quien conoce el workspace (cuestión 11,
resuelta). `capabilities` solo puede fijar lo que la composición declara —límites, `web.methods`, la
tabla de `approval.policy` y los límites de extensiones—; nunca allowlists, `roots`, `writable` ni
`containment`.

El perfil no define la composición: la elige por nombre. La selección (`Selection` v2) es el dato
que el lanzador consume, y lleva la procedencia (`argv` o `profile` con nombre y digest).

El perfil declara artefactos; no registra el conjunto que montó una sesión (sección 8).

### 4.3 Estructura en disco

```text
<config>/                          # $XDG_CONFIG_HOME/rorqual (D319)
  profiles/<name>/
    profile.json                   # declaración (sección 4.2)
    extensions/
      index.jsonl                  # índice de perfil (sección 5); cada install lleva hash/format/link
      approvals.jsonl              # aprobaciones durables por (perfil, id@hash) (D150, D157)
      meta/<id>.json               # descriptores de publicación (sección 7.2)

<data>/                            # $XDG_DATA_HOME/rorqual (D319)
  extensions/objects/<raíz>/       # árbol de cada artefacto, content-addressed (A2.1)
    mod.js                         # módulo de entrada
    assets/…                       # archivos que el artefacto lee con ctx.artifact
  sessions/<id>.jsonl              # log; la cabecera v1 lleva workspace, modo y profile
```

`RORQUAL_HOME` apunta `<config>`, `<data>`, `<cache>` y `<state>` al mismo directorio; un
`~/.rorqual` heredado se adopta con aviso hasta ejecutar `rorqual migrate-home`.

El objeto es **global**: dos perfiles que declaran el mismo artefacto comparten un archivo y una
raíz. El cierre aprobado (`closure.json`) y la recolección llegan en A2.2 y A2.3.

El modo local —excepción declarada, no default— sustituye la rama de la sesión por la del propio
directorio, y deja el perfil donde estaba:

```text
<workspace>/.rorqual/
  sessions/<id>.jsonl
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
| `scope`     | `install`   | `profile`; `session` está reservado y se rechaza.            |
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

1. Se materializa el árbol y se calcula su raíz (16 hex del manifiesto canónico de archivos).
2. Se guarda en `<data>/extensions/objects/<raíz>/`: `mod.js` y sus assets. Una raíz existente no se
   pisa con otro contenido.
3. Se registra en el índice: `type`, `id`, `purpose`, `hash` (la raíz), `format`, `link`, `scope`,
   `mount`, `intent`, `createdAt`.
4. Se aprueba `id@hash` —la raíz del árbol— en el ámbito declarado (sección 9).
5. Las sesiones nuevas instancian el artefacto al nacer; las ya montadas no cambian (I8).
6. La recarga es explícita y solo procede en una sesión sin ejecución en curso.

### 5.2 Retirada y recolección

- Retirar es un registro `remove`; el último registro de cada `id` gana.
- El `remove` no borra el árbol: la recolección espera a que ninguna sesión abierta lo tenga
  montado.
- Una sesión cuyo perfil declara un artefacto ausente se abre con esa extensión en `failed`; el
  resto del árbol queda intacto.
- Una sesión cuya composición ya no publica un servicio que una extensión declara en su `intent` se
  abre con esa extensión en `failed` y el servicio faltante en el error (D118).
- Reinstalar el mismo árbol reproduce la misma raíz y, por tanto, la misma identidad.
- Reinstalar es la vía de vuelta: se instala de nuevo y se recarga; no hay historial de conjuntos.

**El plan del perfil (A2.2).** El perfil declara `plugins` y el índice dice qué está instalado; el
lanzador cruza los dos y resuelve el **plan** antes de montar. Un declarado no instalado es error
del plan; un instalado no declarado queda disponible y no activo; `disabled` es instalado e
inactivo. El plan se guarda en `<perfil>/extensions/closure.json` con su huella y se re-verifica al
montar: si falta o no coincide, no se monta ningún artefacto. El plan lo fija el proceso (D225), así
que instalar durante un run se ve en el siguiente arranque, no en la recarga.

**Modos (B.2).** Un artefacto con `mount: "mode"` cuyo `mod.js` exporta una `Composition` es un
modo: el lanzador lo importa con el importador del host, valida nombre, flags, componentes, `mount`,
`start`, `stop`, `ports` y `provides`, y lo superpone al registro. Solo se registra si el perfil lo
declara, el índice lo tiene instalado y no está deshabilitado; no puede pisar un modo de primera
parte. Se activa en el arranque siguiente (D214), `--list-modes` lo incluye con `--profile` y la
sesión anuncia que corre in-process con el privilegio del proceso (D216). Un modo cuyo plan no está
aprobado no se activa (D224).

**Mensajería.** Un modo puede hablar por red con `LauncherPorts.fetch` (el `fetch` nativo del host,
sin la allowlist de la capacidad `web`): corre in-process y su privilegio es el del proceso. El
[ejemplo de extensión de usuario](../examples/modes/telegram.ts) usa long polling de Telegram,
convierte cada mensaje del chat autorizado en un turno de una sesión propia del chat y devuelve la
respuesta con `sendMessage`; no usa webhooks. El token es secreto y el cierre del handle aborta el
poll.

**Implementado en M14.9 y M16.1.** `removeProfileArtifact` anexa el `remove` y no borra el módulo:
la recolección sigue pendiente (P19). El modo `profile --remove` confirma por terminal y no pide la
aprobación de instalación porque retirar reduce privilegios. La recarga
(`POST /sessions/:id/reload`) desmonta y remonta contra el índice vigente del perfil; no hay
generación que reproducir.

---

## 6. Ámbitos: declaración y montaje

Declarar y montar son ejes distintos. El primero decide **quién autoriza y dónde se guarda**; el
segundo, **dónde corre la fiber**.

| Eje             | Valores                                       | Decide                                                               |
| --------------- | --------------------------------------------- | -------------------------------------------------------------------- |
| **Declaración** | `profile`; `session` reservado                | almacenamiento, aprobación y visibilidad                             |
| **Montaje**     | `session` (por defecto) o `profile` (S3-lite) | ámbito de los hooks, visibilidad de servicios y número de instancias |

`mount` se declara en el manifiesto y se guarda en el índice: `session` instancia una fiber por
conversación (S1) y `profile` una sola por proceso, en el árbol del proceso y hermano de las
sesiones (S3-lite). Omitido es `session`, así que los artefactos anteriores a M19 siguen valiendo.

### 6.1 Reglas

| Regla | Enunciado                                                                                                                             |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------- |
| S1    | Un artefacto con `mount: "session"` se instancia **en el árbol de cada sesión**.                                                      |
| S2    | Su `inject` se valida contra el árbol donde se monta. Si no resuelve, el registro se rechaza y el error nombra el servicio faltante.  |
| S3    | Un artefacto con `mount: "profile"` corre **una vez por proceso**, en el árbol del proceso y hermano de las sesiones (S3-lite, D182). |
| S4    | Los hooks son locales al ámbito donde se monta: observar `tools.*` exige una fiber dentro del árbol de la sesión.                     |
| S5    | Reservada. Solo habría conflicto de `id` si volviera a existir una declaración de sesión.                                             |
| S6    | El ámbito `session` está reservado: una línea del índice que lo declare es malformada (D156).                                         |

S1 es la regla que hace útil el perfil: **declarado una vez, instanciado por conversación**. No hay
estado compartido, la aprobación es única y cada sesión conserva su aislamiento. S3-lite es la otra
mitad: el artefacto que aporta superficie —una ruta HTTP— corre una sola vez y ve las keys del
proceso, pero no comparte servicios con las sesiones ni llega a su árbol. Las dos formas son
declaraciones del mismo perfil y la tarjeta de aprobación muestra cuál se aprueba.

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

El host de superficie sigue la misma disciplina: `serve`, `web-basic` y `web-a2ui` lo declaran
**después del carrier**, que es el proveedor de `http`. Un artefacto con `mount: "profile"` que
inyecte una key que el proceso no publica no se monta y se reporta por la salida del modo; uno que
inyecte solo `http` se activa y registra su ruta. En un modo sin carrier (`repl`) el host también se
monta, pero no para un artefacto que necesite la superficie.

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
| `format`     | `source` o `bundle`; `tree` y `wasm` reservados (D223).             |
| `link`       | `inline`; `resolved` reservado para la Etapa C (D223).              |
| `harness`    | Rango de compatibilidad con el harness. Se valida al registrar.     |
| `treeHash`   | Raíz del árbol registrado; la identidad `id@hash`.                  |
| `entryHash`  | Hash de `mod.js`, si el descriptor lo declara.                      |
| `sourceHash` | Hash de las fuentes, si existen.                                    |
| `builtWith`  | Herramienta y versión de construcción, si es `bundle`.              |
| `provenance` | `authored` o `built`, con los insumos verificables que se conozcan. |

El descriptor es opcional para artefactos locales y del agente; es obligatorio para publicar.

**Implementado en M14.8.** `ProfileArtifactDescriptor` vive en el contrato y se escribe en
`profiles/<name>/extensions/meta/<id>.json`; `assertProfileDescriptor` lo valida al registrar contra
`HARNESS_VERSION`. El rango admite el subconjunto exacto, `>=`, `>`, `<=`, `<`, `=`, `^`, `~` y `*`
separados por espacios; sin `||` ni pre-releases. `version` es la etiqueta del autor y `treeHash` la
identidad (el mismo valor que el índice llama `hash`, D148, D210).

### 7.3 Procedencia y auditabilidad

- Un `source` se audita leyendo el archivo.
- Un `bundle` se audita contra su descriptor: hashes de fuentes, herramienta y rango.
- Un `bundle` sin `sourceHash` es aprobable, pero se marca como no reproducible.
- La aprobación se ata al hash del bundle; cambiar la receta de construcción cambia la identidad.

---

## 8. Generación (retirada)

M14 introdujo una identidad de contenido del conjunto declarado —la _generación_, hash de la
declaración canónica más las entradas del índice—, la grabó en la cabecera de la sesión y, encima,
archivó la declaración y las entradas para poder reproducir el conjunto con el que una sesión había
nacido. **M16.1 retiró ese régimen (D158, D162)**: no hay generación, ni snapshot, ni
`declarations/<hash>.json`, y la cabecera v1 solo guarda `profile` como metadata.

La razón es la unidad de declaración: si el perfil es la unidad y la sesión solo instancia, no hay
un conjunto grabado que preservar. El perfil vigente es la verdad; para volver a un estado anterior
se reinstala el artefacto y se recarga, que es una operación explícita y auditable.

Lo que **sí** se conserva de aquel diseño:

- **Identidad por contenido.** El hash del módulo (`version` en el índice) sigue siendo la identidad
  de una versión y el valor de `id@hash` que la aprobación ata (D113).
- **Sin propagación implícita.** Un cambio en el índice del perfil no altera árboles ya montados; se
  ve en la sesión siguiente o tras una recarga (I8).
- **Recarga explícita.** `SessionStore.reload` desmonta y remonta contra el índice vigente y no toca
  el transcript. Solo procede en una sesión sin ejecución en curso.
- **Reversión por descarte.** Una recarga fallida no requiere compensación: el kernel revierte los
  efectos del montaje descartado y la sesión conserva el árbol que tenía.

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

**Aprobación de perfil (D150, D157).** La aprobación autoriza el artefacto (`(perfil, id@hash)`,
ámbito perfil) y su ejecución; **no** autoriza las operaciones que declara su `intent`. Cada llamada
de `fs.write`, `shell` o `web.mutate` pasa por su costura con la política de la sesión y las reglas;
la tabla `approval.policy` del perfil (D146) decide por clase. La instalación se decide fuera de una
sesión —con la persona delante— o en la tarjeta del agente (M16.2), y se registra en
`approvals.jsonl`. El canal humano es el modo `profile` del lanzador (M14.7):
`--profile <nombre> profile --install <manifiesto>`, con confirmación por terminal.

El plan de una instalación se resuelve **antes** de escribir, por los dos canales (la tool
`install_extension` y `profile --install`): un manifiesto cuyo `consumes` no se satisface con el
plan resultante se rechaza sin dejar índice, declaración, aprobación ni cierre. Un plan «antes» roto
no bloquea si el nodo nuevo lo repara. Un despliegue a otro perfil se verifica contra las claves de
su último cierre aprobado; si el destino declara extensiones y no tiene cierre, se rechaza y se pide
arrancarlo una vez. La retirada (`profile --remove`) sigue siendo la recuperación de un perfil cuyo
plan quedó irresoluble.

**Tarjeta en lenguaje natural y diff (D333).** El antiguo escaneo estático regex de capacidades
(`D160`: `verified`/`declared`/`unverified`) fue **retirado del flujo de aprobación y de las
tarjetas nuevas** en `D333` porque no era un sandbox real y generaba falsa sensación de contención
(sus helpers quedan `@deprecated` por compatibilidad; `P59` fue retirada). En su lugar, la tarjeta
de aprobación muestra:

- **Intención en lenguaje natural:** `purpose` y el campo opcional `needs` (hasta 400 caracteres)
  declarados en el manifiesto.
- **Diff compacto en actualizaciones (`sourceDiff`):** cuando `install_extension` actualiza un `id`
  ya instalado con otra huella, la tarjeta adjunta `previousHash` y un diff acotado de `mod.js`
  (máx. 36 líneas / 1 800 caracteres).
- **Aviso explícito de ejecución sin sandbox:** la tarjeta aclara que el artefacto corre in-process
  sin contención y que `consumes` es intención declarada. (Las aprobaciones históricas que ya
  contengan `capabilitySummary` siguen siendo legibles en la presentación.)

**`consumes` es intención, no un límite.** El artefacto corre **in-process** y `consumes` es la
declaración de lo que inyecta, no un sandbox: puede alcanzar otras claves publicadas (por ejemplo
`approval` o `prompt`) con `ctx.get`. La aprobación no contiene ese alcance; la contención técnica
real es deuda (**P28**) y la tarjeta lo dice con esa frase.

---

## 10. Auditoría y reconstrucción

La auditoría de una sesión se responde con tres fuentes durables, sin telemetría adicional:

- el **índice del perfil** (`index.jsonl`): qué se instaló y qué se retiró, con `id`, `version`
  (hash), `scope`, `intent` y `createdAt`;
- **`approvals.jsonl`**: qué artefacto aprobó una persona y cuándo;
- el **log de la sesión**: el evento de instalación y el `profile` de la cabecera v1, que dice con
  qué perfil nació.

La reconstrucción es una función de
`(log, índice del perfil, aprobaciones, artefactos disponibles)`. No hay copia de la declaración por
sesión: `profile.json` es el archivo vigente y editarlo cambia lo que monta la siguiente sesión, no
lo que montó una pasada. Esa es la contrapartida de haber retirado la generación (D158): la
auditoría dice qué declaró el perfil y qué se instaló, no reproduce el conjunto exacto de una sesión
antigua.

Si el perfil declara un artefacto cuyo módulo ya no existe, la sesión se abre con esa extensión en
`failed` y el resto del árbol intacto (sección 5.2).

---

## 11. Invariantes

| Id  | Invariante                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | Una extensión de una sesión no altera el árbol de otra.                                                                                     |
| I2  | Toda instalación es un efecto reversible; desmontar la sesión la revierte.                                                                  |
| I3  | Una activación fallida no deja efectos ni registro de instalación.                                                                          |
| I4  | La declaración de perfil no contiene rutas ejecutables ni módulos arbitrarios.                                                              |
| I5  | El perfil vigente es la verdad: no hay conjunto grabado que reproducir (D158).                                                              |
| I6  | La cabecera registra el perfil como metadata informativa; el montaje lo decide el lanzamiento.                                              |
| I7  | El ámbito de montaje cubre todos los `inject`; si no, la instalación se rechaza (D118).                                                     |
| I8  | No hay propagación implícita a árboles montados.                                                                                            |
| I9  | Toda aprobación se ata a `id@hash` y a un ámbito.                                                                                           |
| I10 | Lo compartido entre sesiones se declara como puerto, no como componente del árbol.                                                          |
| I11 | Declaración y montaje son ejes independientes; una declaración de perfil no implica instancia.                                              |
| I12 | Un artefacto solo importa el contrato del harness en runtime.                                                                               |
| I13 | Un descriptor nunca se importa ni se ejecuta.                                                                                               |
| I14 | Una instalación no deja una declaración sin cierre: el plan «después» se resuelve antes de escribir; la recuperación es `profile --remove`. |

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
| Formatter tras edición               | Claude Code `PostToolUse`                       | hooks de escritura                          | expresable hoy   | árbol de sesión   |
| Allowlist de comandos                | Rorqual `shell` (hoy en el provider)            | política de `approval`                      | expresable hoy   | árbol de sesión   |
| Proveedor de modelo                  | pi `custom-provider-*`, OpenCode                | sustituir el proveedor de LLM               | composición      | —                 |
| Puente MCP                           | Claude Code, DSH, OpenCode                      | puerto de subproceso y puente de tools      | composición      | —                 |
| Estado o notificación en la interfaz | pi `notify.ts`                                  | superficie de cliente                       | fuera de alcance | —                 |

Lecturas del cuadro:

1. **Los hooks son de sesión por construcción.** Cualquier extensión que observe o veté tools es una
   fiber por sesión (sección 6.2).
2. **Lo que cambia la identidad no es artefacto.** Proveedores, puentes y backends son composición o
   puertos; es también donde aparecen las dependencias externas.
3. **Los bloqueos son costuras ausentes, no formato.** Prompt, compactación, ciclo de vida y
   superficie de cliente se resuelven añadiendo la costura correspondiente. La escritura ya tiene
   hooks (`fs/observed`, `fs/write-intent`, `fs/edit-intent`): el formateador es una autoextensión,
   no deuda del núcleo (D259).
4. **Un artefacto no hereda privilegios.** Si usa una capacidad, pasa por la autorización de esa
   capacidad. Su `intent` debe declararlo.
5. **La allowlist de comandos no necesita costura nueva.** `approval` ya recibe el `input` de la
   petición; una extensión la sustituye con `update({ policy })`, envuelve la anterior y la restaura
   al desmontarse (D261).

---

## 13. Contrato de autoría

### 13.1 Lo que el autor debe conocer

1. El contrato de componente: `inject`, `provide`, `apply`, y que toda retirada es un efecto
   reversible.
2. El catálogo de costuras: qué hook existe, cuándo se dispara y qué puede devolver.
3. Su `intent`: qué inyecta, qué provee y qué hooks observa.
4. La regla de declaración y montaje (sección 6).
5. La regla de autoridad: las capacidades se usan por sus servicios; no se heredan privilegios.
6. Que `consumes` es **intención**, no un límite: el artefacto corre in-process y puede alcanzar
   otras claves publicadas con `ctx.get`. La tarjeta muestra `purpose`, `needs` en lenguaje natural
   y un `sourceDiff` al actualizar, sin escaneo regex de capacidades (**D333**).

### 13.2 Lo que el autor no necesita conocer

La implementación del kernel: creación de ámbitos, cálculo de epochs, registro de proveedores y
mecánica del bus. El autor consume un catálogo, no el planificador.

### 13.3 Verificación mecánica

| Mecanismo               | Efecto                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Validación del `intent` | Un `inject` que no resuelve en el ámbito de montaje rechaza el registro nombrando la clave y, si vive en otro ámbito, el límite de nivel (**D332**). |
| Ensayo en seco (`try_extension`) | Monta un `buildId` en un árbol desechable con `approval` cerrado y `fs` solo lectura antes de pedir aprobación (**D332**).          |
| Pruebas del harness     | El artefacto se monta en una sesión real o en las pruebas; no hay kit de conformidad (D155).                                                |
| Error explícito         | Lo que exige composición responde que es composición, no un fallo opaco.                                                                    |
| Rango de `harness`      | El descriptor declara compatibilidad; se valida al registrar.                                                                               |

### 13.4 SDK de autoría

Un SDK de autoría es admisible si cumple una condición: **no existe en runtime**.

| Pieza                  | Qué es                                                 | Cuándo se usa         |
| ---------------------- | ------------------------------------------------------ | --------------------- |
| Tipos del contrato     | Declaraciones que se borran al construir               | autoría               |
| Catálogo de costuras   | Lista generada desde el código, con semántica por hook | autoría y consulta    |
| Kit de conformidad     | Pruebas que montan el artefacto en un árbol falso      | autoría y publicación |
| Cargador de desarrollo | Monta un archivo local en una sesión, con aprobación   | desarrollo            |

**Ninguna de las dos piezas de desarrollo se implementa (D155).** El ciclo real de desarrollo es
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
- Contención del código de extensión sin aislamiento real. La aprobación autoriza; no aísla (la
  contención real in-process queda separada en [`deuda.md`](deuda.md) `P28`).
- Composición multinivel por extensión: cada artefacto elige **un solo nivel de montaje**
  (`session`, `profile` o `mode`) y los niveles no se comparten servicios entre sí. Un solo `mode`
  corre por arranque. A mediano plazo, las herramientas rápidas dentro de una conversación son mejor
  terreno para PTC ([`mejoras/ptc.md`](mejoras/ptc.md)), skills y tools temporales que para
  extensiones persistentes de `session` (que se conservan por compatibilidad).
- Sustituir el registro de tools del proceso por uno compartido.
- Auto-actualización sin aprobación.
- Reproducir el conjunto de artefactos con el que nació una sesión, y llevar historial de
  generaciones. El perfil vigente es la verdad (D158).
- Un kit de conformidad de autoría y un cargador de desarrollo (D155). El ciclo es
  `profile --install` más `POST /sessions/:id/reload`; un contrato de autoría para terceros queda
  fuera mientras no haya terceros.

---

## 15. Cuestiones abiertas

Las resueltas conservan su número y su lugar: el apéndice B las cita por número.

1. **Resuelta (D117; raíces XDG por D319).** El almacenamiento vive en el home del harness:
   `profiles/<name>/` en la raíz de configuración, y `sessions/` y `extensions/` en la de datos. El
   workspace conserva la autoridad y agrupa sus sesiones; el workspace concreto de cada sesión va en
   su cabecera (D119). Implementado en M13.1.
2. **Resuelta (M13-13, D142).** El perfil **declara** `platform` o `inherit`, pero no la elige: el
   binario que arranca la verifica y un host distinto es error de uso. La plataforma sigue siendo
   del entrypoint.
3. **Resuelta (M13-15, implementada en M14.7).** El canal de una instalación de perfil es la consola
   del workspace —el modo `profile` con confirmación por terminal—; el perfil declara el ámbito
   (`scope: "profile"`) y la política. La aprobación durable queda en `approvals.jsonl` (D150).
4. **Resuelta (D158).** No hay desalojo de sesiones ociosas ni recarga automática: la recarga es
   explícita y remonta el índice vigente del perfil.
5. **Retirada (D158).** La apertura degradada por snapshot ausente ya no existe: no hay snapshot que
   echar en falta.
6. **Resuelta (D158).** Volver a un estado anterior es reinstalar el artefacto y recargar; no hay
   historial de conjuntos al que volver.
7. **Resuelta (I8).** Un cambio del índice no toca una sesión en ejecución: la recarga exige una
   sesión sin ejecución en curso y la rechaza con `conflict` si hay una.
8. **Resuelta (D118, M14.2).** Un artefacto puede declarar hooks sobre capacidades que la sesión no
   monta: el `intent` se valida al instalar y al restaurar, y la sesión reporta el servicio faltante
   sin montar el artefacto (I7).
9. **Resuelta (D150).** La aprobación de perfil cubre la **instalación y la ejecución**, no las
   operaciones: cada llamada de una capacidad pasa por su costura y por la política de la sesión; la
   tabla `approval.policy` del perfil es la palanca por clase y el `intent` no autoriza. La
   instalación se decide fuera de una sesión o en la tarjeta del agente y se registra por
   `(perfil, id@hash)` en `approvals.jsonl`.
10. **Resuelta (D158).** La sesión registra el perfil como metadata informativa y no hay conjunto
    que conservar: la auditoría vive en el índice del perfil, `approvals.jsonl` y el log.
11. **Resuelta.** Los `roots`, los `hosts` y el `cwd` los aporta el entrypoint del workspace, que es
    quien conoce el proyecto; el perfil no los declara (§4.2).
12. **Resuelta por retirada (D158).** No hay generación que pueda incluir descriptores; el
    descriptor sigue siendo metadata inerte (I13).

---

## 16. Relación con los contratos actuales

| Concepto del modelo   | Contrato actual                        | Cambio conceptual                                                                                                                                 |
| --------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ámbito                | `ExtensionStoreFactory.forProfile`     | **Hecho en M13.1 y usado en M14.3:** el store de perfil es el único ámbito de declaración                                                         |
| Almacenamiento        | `SessionStoreOptions.directory`        | Sin cambio en el harness: la plataforma resuelve la raíz (home o modo local)                                                                      |
| Índice                | `ExtensionRecord` (`install`/`remove`) | **Hecho en M14.1 (D148):** `scope` e `intent`; `session` se rechaza como malformado (M16.1)                                                       |
| Validación del intent | `extensionHostComponent`               | **Hecho en M14.2 (D118):** I7 aplicado al instalar y al restaurar                                                                                 |
| Instanciación         | `SessionConfig`                        | **Hecho en M14.3 (S1):** `profile` monta la declaración del perfil en cada sesión                                                                 |
| Descriptor            | No existe                              | **Hecho en M14.8:** `meta/<id>.json` inerte, validado contra `HARNESS_VERSION` al registrar                                                       |
| Declaración           | No existe                              | **Hecho en M13.2 (D142):** dato inerte; no se archiva copia por sesión (D158)                                                                     |
| Aprobación de perfil  | No existe                              | **Hecho en M14.6–M14.7 (D150) y M16.2 (D157):** `approvals.jsonl` por `(perfil, id@hash)`, el modo `profile` con terminal y la tarjeta del agente |
| Retirada              | No existe                              | **Hecho en M14.9:** `remove` anexado; el módulo se conserva hasta la recolección (§5.2)                                                           |
| Recarga               | No existe                              | **Hecho en M14.13 y redefinido en M16.1:** `SessionStore.reload` remonta el índice vigente; sin vuelta atrás                                      |
| Semilla               | `llm` y definiciones de tools          | **Hecho en M14.3:** el nombre del perfil viaja en el `SessionConfig` y el host lee su índice                                                      |
| Composición           | `SessionStoreOptions.composition`      | Sin cambios: sigue siendo código                                                                                                                  |
| Conformidad           | `tools/platform-contract`              | **No objetivo por ahora (D155):** la conformidad se comprueba montando el artefacto; el patrón queda si se publica                                |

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

Fuentes: DSH (app-boot y hmr); Claude Code
[plugin loading](https://code.claude.com/docs/en/plugins/loading); pi (extensions); OpenCode
[PR 39224](https://github.com/anomalyco/opencode/pull/39224); Codex (effective_plugin_change).

Observaciones que sostienen el modelo:

1. Solo DSH propaga en vivo, y puede porque el perfil y las sesiones comparten árbol. No es una
   función aislable: es una consecuencia del sustrato.
2. Los demás tratan la actualización como una operación con coste y disparador visible. Claude Code
   conserva la versión anterior para las sesiones que ya la cargaron y advierte del coste sobre la
   caché de prompt.
3. Varios ecosistemas de plugins declaran reglas de identidad de dependencias en runtime: OpenCode
   exige externalizar `effect` porque dos copias no comparten fibras ni estado (plugin README de
   OpenCode). Es la clase de problema que el artefacto de archivo único evita por construcción.
4. DSH separa `sessions/` de `profiles/` y trata el workspace como metadata: filtra por identidad de
   directorio físico (ACP de DSH). Rorqual materializa el workspace como clave de almacenamiento por
   aislamiento, no por imitar la forma.

## Apéndice B. Dependencias de implementación

Orden derivado de las relaciones del modelo, no de preferencias.

| Paso                                             | Estado                                                        |
| ------------------------------------------------ | ------------------------------------------------------------- |
| Registro con `scope` e `intent`                  | **Hecho en M14.1:** todo lo demás depende de él               |
| Factory por ámbito y validación de `intent`      | **Hecho en M14.2:** S2, I7                                    |
| Instanciación por sesión de artefactos de perfil | **Hecho en M14.3:** S1, I11                                   |
| Canal de instalación y retirada                  | **Hecho en M14.6, M14.7 y M14.9:** modo `profile`             |
| Descriptor y rango de `harness`                  | **Hecho en M14.8:** `meta/<id>.json` y validación del rango   |
| Formato `bundle` y procedencia                   | **Hecho en M14.10:** `format` y coherencia con `provenance`   |
| Kit de conformidad y cargador de desarrollo      | **No objetivo (D155, M14.14)**                                |
| Registro de generación, reproducción y recarga   | **Retirados en M16.1 (D158):** el perfil vigente es la verdad |
| Manifiesto, aprobación por hash y tools          | **Hecho en M16.2:** validación, `DeploymentApproval` y tools  |
| Builder y reporte de capacidades                 | **Hecho en M16.3:** `BuilderPort`; análisis regex retirado del flujo en **D333**         |
| Composición Creator                              | **Hecho en M16.4:** `creator`, builder y recarga diferida                                |
| Autoría sobre `ctx.fs`, `buildId` y `try_extension` | **Hecho en D332:** flujo por archivos, caché de sesión, dry-run y diagnóstico de nivel |
| Tarjeta en lenguaje natural y `sourceDiff`       | **Hecho en D333:** `needs`, diff compacto al actualizar y retiro del análisis regex (`P59`) |

No queda ningún bloqueo por decisión pendiente. Siguen abiertas las deudas de paquetes con
dependencias y lockfile (**P19**, [`mejoras/paquetes-extensiones.md`](mejoras/paquetes-extensiones.md))
y el sellado transaccional ante carreras entre procesos (**P58**, [`deuda.md`](deuda.md)); el
registro de paquetes en runtime queda reservado y rechazado.

Este apéndice ordena solo trabajo de este modelo. La raíz del home, la cabecera de workspace y el
modo local son precondiciones de M2 y M6 en
[`mejoras-pendientes.md`](../dev-docs/archive/mejoras-pendientes.md), no pasos de aquí; y los
bloqueos por mejora son los de la ficha M14.
