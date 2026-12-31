# Prompt de autoría — propuesta

| Campo        | Valor                                                                                                                                                                                                             |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origen       | Smokes de autoría (etapas 31–32). La guía que lee el modelo sigue siendo un literal de [`authoring-open-smoke.ts`](../../examples/authoring-open-smoke.ts#L13-L42)                                               |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora. Actualizada a `D332`–`D333` (flujo por archivos, `try_extension` y tarjeta A-1 sin regex)                                    |
| Ámbito       | El documento que lee el modelo cuando escribe una extensión: contrato, catálogo de claves y hooks, montajes, límites, ejemplos, ciclo de despliegue y diagnóstico                                                 |
| Verificación | Propuesta: prueba de documento que construye y monta los ejemplos, y tarea de `check` que compara las listas con el código                                                                                        |
| Relación     | [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) §13, [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md), [`smoke-tests.md`](../smoke-tests.md), [`docs/uso.md`](../../docs/uso.md) |

## 0. Cómo leerlo

Esta nota propone **un documento**, no un SDK ni un runtime. El objeto es el `AUTHORING.md` que el
modelo lee antes de escribir una extensión: hoy sigue siendo un literal corto dentro de un smoke,
con un bullet falso, sin catálogo y todavía sin reflejar el flujo nuevo de `D332` (`entryPath`,
`buildId`, `try_extension`) ni `needs` (`D333`). El recorrido de los smokes funciona; lo que no
escala es lo que se le cuenta al autor.

La propuesta tiene tres partes: **qué debe contener** (§3), **cómo se mantiene verdadero** (§4) y
**qué debe decir del builder y de los límites** (§5). El resto sitúa el problema y la medición.

## 1. El problema

El literal vigente del smoke contiene todavía estas instrucciones (junto con el aviso de `consumes`
y plan resoluble):

```markdown
- `inject` debe incluir `tools` si el componente registra una tool.
- `execute` recibe el input de la tool y devuelve un valor serializable.
- Sin imports, red, fs, shell, timers ni globals del host.
- `build_extension` valida el módulo y devuelve `{ manifest, hash }`.
- Pasa el **manifiesto completo** a `install_extension`: incluye `provenance` y no se puede
  reconstruir a mano.
```

Cinco problemas concretos:

1. **Es un literal de un smoke.** No se publica con el producto, no vive en `docs/`, no se versiona
   con el contrato y no hay nada que detecte que diverge —de hecho ya quedó atrás respecto de `D332`
   (`entryPath`/`filePaths`, `buildId`, `try_extension`) y `D333` (`needs`). El
   [README de ejemplos](../../examples/README.md) y [`docs/capacidades.md`](../../docs/capacidades.md#extensiones)
   tienen más información, pero no son lo que el modelo lee.
2. **Un bullet es falso en las dos direcciones.** «Sin red, fs, shell, timers»: el lint de
   portabilidad (`checkSource`) **sí** permite `setTimeout`/`setInterval` y los servicios mediados
   `ctx.fs`, `ctx.shell` y `ctx.web` son el camino soportado (lo prohibido son imports externos y
   globals de host como `Deno`, `process` o `Bun`). Un autor que crea el bullet se autocensura
   capacidades legítimas y no aprende la frontera real.
3. **No hay catálogo.** Ni de claves inyectables por montaje, ni de su autoridad, ni de hooks, ni de
   `ctx.artifact`, ni del segundo argumento de `apply`. El modelo tiene que adivinar, y aunque
   `try_extension` (`D332`) ya permite ensayar antes de instalar, sin catálogo sigue probando a
   ciegas.
4. **No hay montajes.** `mount: "session"` y `mount: "profile"` cambian las instancias, las claves
   visibles y cuándo se activa. La guía no los menciona, y `build_extension` sigue sin aceptar
   `mode` ([`extension-authoring.ts`](../../rorqual/src/capabilities/extension-authoring.ts)).
5. **No hay límites ni diagnóstico.** Nada dice 64 KiB de fuente, 16 claves, 16 artefactos por
   perfil, cómo usar `try_extension` antes de instalar ni cómo leer un fallo de montaje
   (`unresolved`, `errors`, `extension.failed`).

El smoke abierto pasó con una tool sin `inputSchema`; el guiado necesitó un reintento porque en el
flujo inline anterior el modelo perdió `provenance` al reenviar el manifiesto. `D332` eliminó esa
fragilidad mecánica en el harness (ahora `build_extension` devuelve `buildId` e `install_extension`
acepta `{ buildId }`, y `try_extension` avisa si falta `inputSchema`), pero la guía del smoke aún no
explica ese flujo.

## 2. A quién le habla

El lector es un modelo dentro de la composición `creator`: tiene tools de `fs`, no tiene `shell` ni
`web` en el smoke, y no puede leer el código del harness. Necesita, en este orden:

1. el contrato mínimo para escribir algo que monte;
2. el catálogo para elegir claves sin adivinar;
3. los límites para no chocar;
4. el ciclo de despliegue para saber cuándo verá el efecto;
5. el diagnóstico para corregir sin reinstalar a ciegas;
6. ejemplos que cubran los casos que el catálogo nombra.

No necesita la implementación del kernel, ni el formato del índice, ni la historia de las
decisiones. Eso es [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md).

## 3. Qué debe contener

Este es el esqueleto propuesto. Cada sección tiene un contrato claro; si una no puede escribirse con
la verdad del código, es una señal de que el código o el documento están mal, no de que la sección
sobre.

```markdown
# Autoría de extensiones

1. Qué es una extensión (y qué no)
2. El componente: inject, provide, apply
3. El contexto: claves, autoridad y artifact
4. Dónde corre: mount
5. Casos: tool, estado, servicio, hook, assets, superficie
6. Límites y lint
7. Ciclo de despliegue
8. Diagnóstico
9. Reglas de oro
10. Referencia: claves, hooks, errores
```

### 3.1 Qué es una extensión

Un artefacto es un módulo ESM `mod.js` que exporta `component`; es **dato inerte** hasta que se
instala en un perfil y se monta en un árbol. Corre **in-process** con el poder del proceso: la
aprobación autoriza, no aísla. Se declara en el perfil, se aprueba por `id@hash` y las sesiones lo
instancian; no hay autoextensión de sesión.

### 3.2 El componente

- `inject`: claves que el artefacto consume. Se valida al activar; si falta una, el artefacto queda
  `failed` con el nombre de la clave.
- `provide`: claves que publica para otras extensiones del **mismo montaje**. Sin duplicados y sin
  solaparse con `inject`.
- `apply(ctx, config)` es un **generador asíncrono**: cada `yield` entrega una etapa de retirada, y
  la retirada ocurre en LIFO cuando el componente se descarga. `config` es `{ extension, hash }`.
- Todo efecto debe ser reversible y la retirada idempotente.

### 3.3 El contexto

Una tabla por clave, con tres columnas: **qué es**, **qué autoriza** y **qué cuesta**. Debe incluir
al menos las que el árbol de sesión puede publicar: `tools`, `events`, `prompt`, `fs`, `shell`,
`web`, `approval`, `extensions`, `artifact`, `skills`, `compaction`; la guía tiene que decir cuáles
dependen de la composición, y marcar las que son **puertas** (`approval`, `fs`, `shell`, `web`,
`prompt`) frente a las que son datos.

Dos avisos que la guía actual no da:

- `ctx.get(nombre)` resuelve cualquier clave publicada, aunque no esté en `inject`; el acceso
  mediado (`ctx.fs`) sí respeta la declaración. La guía debe decir cuál es el contrato, no dejar la
  puerta abierta a la interpretación.
- `ctx.artifact(ruta)` lee un archivo del árbol; es de solo lectura y una ruta ausente falla
  cerrado.

### 3.4 Dónde corre

Una tabla de montajes: instancias, claves visibles, cuándo se activa y qué hooks alcanza.

| Montaje   | Instancias           | Claves visibles                                 | Se activa                        |
| --------- | -------------------- | ----------------------------------------------- | -------------------------------- |
| `session` | una por conversación | árbol de la sesión                              | al nacer la sesión o al recargar |
| `profile` | una por proceso      | árbol del proceso (`http`, `sessionStore`, ...) | al arrancar `serve`/`web`        |
| `mode`    | el bucle del proceso | árbol del proceso y puertos del host            | en el siguiente arranque         |

Y la consecuencia: los hooks son locales al árbol; una arista de servicio no cruza de un montaje a
otro. Si la guía no lo dice, el autor descubre el límite al montar.

### 3.5 Casos

Cinco ejemplos completos, no fragmentos:

1. tool con `inputSchema` y validación de entrada;
2. tool con estado en el closure y retirada;
3. extensión que publica un servicio y otra que lo consume;
4. extensión que observa o veta un hook (con la retirada);
5. extensión de superficie con una ruta HTTP (`mount: "profile"`).

Cada ejemplo debe estar copiado de una prueba que lo construye y lo monta (§4). Un ejemplo sin
prueba es una promesa.

### 3.6 Límites y lint

La lista **exacta** de lo que el lint rechaza, con la etiqueta que usa el error, y los topes:

| Límite                        | Valor   |
| ----------------------------- | ------- |
| Fuente (`format: source`)     | 64 KiB  |
| Bundle (`format: bundle`)     | 256 KiB |
| Archivos por árbol            | 64      |
| Tamaño por archivo            | 256 KiB |
| Tamaño total del árbol        | 4 MiB   |
| Claves por `inject`/`provide` | 16      |
| Artefactos por perfil         | 16      |

El de 256 KiB es **reserva** del modo resuelto: el camino del agente termina en 64 KiB. `deps` no
existe: se retiró del manifiesto porque no participaba en ninguna decisión.

Y la frase que hoy falta: el lint es un **escaneo de texto**, no una barrera de seguridad; su
objetivo es la portabilidad entre Deno, Node y Bun.

### 3.7 Ciclo de despliegue

Editar en el workspace (`write_file`/`edit_file`) → `build_extension` desde `entryPath`/`filePaths`
(devuelve un `buildId` guardado en la caché de la sesión; el modo inline se conserva como respaldo)
→ `try_extension` (ensayo en un árbol desechable sin escribir el perfil ni abrir aprobaciones) →
`install_extension({ buildId })` → tarjeta (`purpose`, `needs` y `sourceDiff` si actualiza) →
escritura → recarga (**D332–D333**). Cuándo se ve el efecto: al cerrar el run (sesión), en el
siguiente arranque (`profile`, `mode`). Qué se aprueba: el `id@hash` y el plan. Qué no hay: HMR,
recarga en caliente, despliegue sin perfil.

### 3.8 Diagnóstico

Qué mirar antes y después de instalar: `try_extension` (`D332`) reporta estado de montaje,
`registeredTools`, avisos por falta de `inputSchema`/descripción, logs de `ctx.log` y resultado de
una invocación de prueba **antes** de pedir aprobación humana. Si falla el plan, `verifyScopes`
nombra el ámbito donde vive una clave faltante y recuerda la regla de un solo nivel por extensión.
Tras instalar, mirar `unresolved`, `errors` de `list_extensions`, el evento `extension.failed` y el
error de `install_extension` (`invalid_input`, `unsupported_link`, `unsupported_format`,
`permission_denied`).

### 3.9 Reglas de oro

Diez bullets, no más. Por ejemplo: declara todo lo que usas; no uses `ctx.get` para saltarte
`inject`; una tool sin `inputSchema` es una tool a ciegas; no guardes secretos en el fuente; no
dependas del orden de montaje entre extensiones; valida la entrada de la tool; devuelve valores
serializables; cierra lo que abras; prueba el caso vacío con `try_extension`; pide ayuda con
`list_extensions` antes de inventar una clave.

### 3.10 Referencia

Las tablas generadas: claves de `Services` con su autoridad, hooks de `HarnessHookMap` con su modo
(`serial`, `waterfall`, ...) y los códigos de error con su significado. Es la sección que se
regenera desde el código.

## 4. Reglas del documento

Para que el prompt no vuelva a ser un literal con un bullet falso:

1. **Una sola fuente.** El texto vive en `docs/authoring.md` (o en un módulo exportado como
   `AUTHORING_GUIDE`), y el harness lo publica tal cual. El smoke escribe **ese** texto en el
   workspace; no tiene copia propia.
2. **Una tool que lo sirva.** `read_authoring` (o `describe_authoring`) devuelve el mismo texto
   desde el proceso que corre, así el modelo lee la versión del harness y no la de un archivo
   olvidado.
3. **Tablas generadas.** Un script lee `Services` y `HarnessHookMap` y regenera las tablas de §3.3 y
   §3.10; un `deno task check:authoring` falla si el documento no está al día, igual que
   `check:version`.
4. **Listas sincronizadas con el lint.** Una prueba compara las etiquetas de rechazo del documento
   con `FORBIDDEN` de
   [`extension-source.ts`](../../rorqual/src/capabilities/extension-source.ts); si el código añade o
   quita una, la prueba falla.
5. **Prueba de documento.** Cada ejemplo de §3.5 se construye con `staticBuilder` y se monta en un
   árbol falso, y se ejecuta su caso. Es el embrión del kit que D155 dejó fuera.
6. **Honestidad de la tarjeta (`D333`).** El antiguo escaneo regex de capacidades fue retirado del
   flujo de aprobación (`D333`); la guía debe explicar la confianza explícita in-process (sin
   sandbox), cómo redactar `needs` en lenguaje claro y que el lint `checkSource` es solo de
   portabilidad.
7. **Presupuesto de contexto.** El documento entero debería caber en unos pocos miles de tokens; si
   crece, las tablas y los ejemplos van a un apéndice que la tool sirve por secciones.

## 5. El builder y los límites que el prompt debe decir

### 5.1 Qué hace el builder

`staticBuilder.build(entrada)` ([`extension-build.ts`](../../rorqual/src/capabilities/extension-build.ts)):

1. rechaza `externals` (con `link: "inline"` no hay nada que resolver);
2. lee el fuente con el tope del bundle;
3. pasa el lint de portabilidad (`checkSource`, con enmascarado de literales regex desde `D333`);
4. **normaliza** el texto (sin espacios al final, con un único salto de cierre);
5. valida el árbol (`mod.js` + `files`) con las mismas reglas que la instalación;
6. calcula tres hashes: la raíz del árbol, el del `mod.js` y el del fuente (ya no ejecuta el
   antiguo escaneo regex de capacidades, retirado en `D333`).

No empaqueta, no transpila, no minifica y no inlinea dependencias: el «bundle» es el mismo texto
normalizado. Por eso `staticBuilder` es sustituible por un bundler real sin cambiar el contrato
(**P19**), y por eso `target` se acepta en el esquema de la tool pero hoy no lo lee nadie: también
es decorativo.

`build_extension` envuelve ese builder
([`extension-authoring.ts`](../../rorqual/src/capabilities/extension-authoring.ts)): acepta
`entryPath` y `filePaths` leídos vía `ctx.fs` (o `entry`/`files` inline como respaldo), acepta el
campo opcional `needs`, valida la entrada como fuente, construye, arma el manifiesto con
`format: "bundle"`, `link: "inline"`, `provenance { kind: "built" }` y `builtWith`, valida la salida
con el mismo lector que la instalación y la guarda en la caché de la sesión (`authoringBuilds`,
devolviendo `buildId`, **D332**). Esa doble validación es la garantía de que lo que devuelve se
puede probar con `try_extension` e instalar con `install_extension({ buildId })`.

### 5.2 Qué decir de los límites

Los topes son **constantes del camino del artefacto**, no del builder en sentido estricto: viven en
[`extension-source.ts`](../../rorqual/src/capabilities/extension-source.ts#L24-L27),
[`extension-manifest.ts`](../../rorqual/src/capabilities/extension-manifest.ts#L40-L53) y
[`artifact-tree.ts`](../../rorqual/src/capabilities/artifact-tree.ts#L29-L41), y los aplican tanto
el builder como la instalación. El de 64 KiB es el que más se nota: `build_extension` valida la
entrada como `format: "source"`, así que el camino del agente está limitado a 64 KiB. El de 256 KiB
queda **declarado reserva** del modo resuelto: solo se alcanza con un bundle construido fuera y no
es una promesa del camino actual.

Pero el techo real **no es el número**: es que no se puede importar nada. 64 KiB son del orden de
1.500–2.000 líneas de JavaScript a mano, suficientes para una tool o un formateador y escasos para
una integración con cliente, paginación y reintentos, no por los bytes sino porque cada dependencia
hay que escribirla. La guía debe decir las dos cosas: el número y la razón.

### 5.3 `deps` se retiró

El manifiesto ya no declara `deps`. Era una lista de etiquetas que no participaba en ninguna
decisión: el builder no la leía, la instalación no la resolvía, el plan solo usa
`provides`/`consumes` y la tarjeta la mostraba como información. Un campo que parece una dependencia
y no lo es enseña a confiar en un gestor de paquetes que no existe.

Cuando haya paquetes, la declaración será el **lockfile** y la identidad el **cierre**
([`paquetes-extensiones.md`](paquetes-extensiones.md)), no una lista informativa. Hasta entonces,
`externals` sigue rechazándose con `link: "inline"` y `link: "resolved"` sigue reservado
([`extension-source.ts`](../../rorqual/src/capabilities/extension-source.ts#L129-L164)).

## 6. Cómo medirlo

**P49** es el eval que falta. Las tareas deben cubrir el catálogo, no solo el caso feliz:

| Tarea                                | Qué mide                                      |
| ------------------------------------ | --------------------------------------------- |
| slugify (la actual)                  | contrato mínimo, build e install              |
| dos tools con `inputSchema`          | esquema, validación y nombres                 |
| tool con estado y retirada           | `apply` como generador y teardown             |
| hook que veta una escritura          | catálogo de hooks, waterfall y decisión       |
| extensión con asset                  | `files` y `ctx.artifact`                      |
| proveedor + consumidor               | `provide`/`consumes` y orden                  |
| superficie con ruta                  | `mount: "profile"` y `http`                   |
| error deliberado (clave inexistente) | diagnóstico: `unresolved` y `list_extensions` |

Cada tarea: instalar, recargar, ejecutar y comprobar. La tasa de instalación y la de corrección
después de un fallo son las dos métricas que dicen si el documento sirve.

## 7. Qué no incluye

- Un **SDK de autoría en runtime**: D155 lo excluye y este documento no lo reabre. Tipos, si acaso,
  en tiempo de autoría.
- Un **kit de conformidad** completo: la prueba de documento de §4, punto 5, es el mínimo; el kit es
  una decisión aparte.
- El **contrato de modos**: `Composition`, flags, puertos y secretos viven en
  [`mode-plugin.ts`](../../launcher/src/mode-plugin.ts) y en el ejemplo de Telegram; la guía de
  autoría debe enlazarlo, no duplicarlo.
- **Publicación y registro** (Etapa C, **P19**): el diseño de paquetes y sus opciones están en
  [`paquetes-extensiones.md`](paquetes-extensiones.md).
- **Secretos y configuración por perfil**: hueco de capacidades, no de prompt; su nota es propia.
- La **historia** de las decisiones: eso es [`development-log.md`](../development-log.md).

## 8. Relación

- [`modelo-extensiones.md`](../../dev-docs/modelo-extensiones.md) §13 fija el contrato de autoría y
  D155 el alcance; esta nota propone cómo se le cuenta al modelo, sin cambiar el modelo.
- **D332** y **D333** cerraron respectivamente el flujo por archivos (`entryPath`, `buildId`,
  `try_extension`) y el camino A-1 (retiro del escaneo regex, tarjeta con `needs` y `sourceDiff`);
  el histórico del análisis queda en [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md).
- [`smoke-tests.md`](../smoke-tests.md): el smoke abierto pasa a leer el documento real; el guiado
  sigue midiendo el cableado.
- **P49** y [`development-log.md`](../development-log.md) etapas 31–32: el eval y el registro de lo
  que ya se probó.
