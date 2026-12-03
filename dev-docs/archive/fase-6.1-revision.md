# Revisión de la Fase 6.1 — `fs` de solo lectura

> **Histórico.** Fase cerrada y sustituida por entregas posteriores. Se conserva como registro de
> diseño; el estado vigente y las decisiones están en
> [`../development-log.md`](../development-log.md) y la documentación viva en
> [`../README.md`](../README.md).

Revisión del commit `df79533`, **cerrada**: diez hallazgos, ninguno un escape de la política de
roots —los escapes que el plan pedía probar están cubiertos y pasan—. F1–F5 y F8–F10 se corrigieron
en el commit de corrección, F6 se cerró con el commit de plan y F7 (menores y huecos de cobertura)
quedó documentado, con lo instrumental registrado como deuda **P9.7**.

La revisión tuvo dos pasadas: la primera sobre la implementación (F1–F7) y una **auditoría
adversarial** posterior que añadió F8–F10 y **refutó la premisa concreta de F4** —en Deno
`readTextFile` no falla con UTF-8 inválido: decodifica con reemplazo—. La evidencia sale de la
suite, de un puerto de filesystem en memoria escrito para la revisión y de sondas contra el **puerto
real de Deno** sobre un directorio temporal.

## Metadatos

| Campo                    | Valor                                                                                 |
| ------------------------ | ------------------------------------------------------------------------------------- |
| Commit revisado          | `df79533` — “Fase 6.1. Implementada” (`dba3d6f..df79533`)                             |
| Revisión                 | 2026-10-15 (implementación + auditoría adversarial)                                   |
| Estado                   | **Cerrada.** F1–F5 y F8–F10 aplicados; F6 en el commit de plan; F7 documentado (P9.7) |
| Decisiones               | R1–R5 y R8–R10 aplicadas; R6 en el commit de plan; R7 → **P9.7** + decisiones         |
| Validación de la entrega | `deno test` 218/218 en `df79533`                                                      |
| Validación posterior     | `deno test` 224/224 · `deno lint` · `deno task check` · `deno fmt --check`            |

## Veredicto

El núcleo de la política está bien construido y es el mejor argumento de la entrega: la resolución
canónica se comprueba contra el root que produjo la ruta, la contención es por segmento (`/ws2` no
pasa por estar dentro de `/ws`), el escape léxico con `..` se rechaza sin depender de que el destino
exista, un permiso denegado no se enmascara como «no existe», y el límite de tamaño se comprueba
sobre el `stat` previo. Las 12 pruebas de la entrega cubren los casos que el plan enumeraba (escape
con `..`, symlink que sale, archivo grande, inexistente, varios roots, `list_dir` fuera) y la
integración con el registro de tools de la 6.0 (`yield ctx.tools.register(...)`) funciona en ambos
órdenes de montaje.

Lo que falla es el **borde de la configuración y de la traducción**:

- un fallo transitorio al canonicalizar un root deja la capacidad inservible para siempre y el error
  que ve el modelo apunta al root y no a la configuración (F1);
- `list_dir` es la única operación sin límite: no hay tope de entradas y el resultado entra entero
  en el contexto del modelo (F2);
- el contrato promete rutas canónicas en `listDirectory` y el código devuelve la ruta del enlace
  (F3);
- los errores reales de resolución (`FilesystemLoop`, `NotADirectory`) salían sin código estable y
  un binario se devolvía como texto con U+FFFD, contra el propósito declarado de `errors.ts` (F4);
- un root que es un archivo se acepta sin validación (F5).

Nada de esto es un escape de la política: son fallos cerrados, pero opacos (F1), una vía de
crecimiento de contexto (F2), una afirmación del contrato que el código no cumple (F3) y un hueco de
traducción de errores (F4). La política de reversibilidad y la auditoría de la capacidad llegan en
la 6.5 y no se evalúan aquí.

**Segunda pasada (auditoría adversarial).** Un revisor independiente, con sondas contra el puerto
real de Deno, no encontró ningún escape nuevo —symlink que sale, `..`, prefijo compartido, ciclo de
symlinks y `ENOTDIR` fallan cerrados— y sí tres defectos que la suite no podía ver porque el puerto
en memoria no reproduce al real: el bucle de roots abortaba con `NotADirectory` (F8), las reglas de
ruta de Windows se aplicaban en POSIX (F9) y `read_file` no informaba la procedencia (F10). Además
refutó la premisa de F4, que quedó corregida en la capa correcta. Que el puerto falso mienta en los
tres casos es justo el hueco de cobertura de F7.a, ahora registrado como **P9.7** con un `smoke:fs`
sobre el puerto real.

## Hallazgos y resolución

| #   | Decisión                                                                                                | Estado   | Dónde quedó                      |
| --- | ------------------------------------------------------------------------------------------------------- | -------- | -------------------------------- |
| R1  | No memorizar el rechazo de `resolveRoots`: el fallo de un root no es permanente                         | Aplicada | `fs.ts` + prueba                 |
| R2  | `list_dir` con `maxEntries` y error `too_large`, publicado en el servicio y en la tool                  | Aplicada | `contracts.ts`/`fs.ts` + pruebas |
| R3  | Corregir el contrato de `listDirectory`: rutas sobre el directorio canónico, no canónicas               | Aplicada | `contracts.ts` + D89             |
| R4  | Puerto por bytes y decodificación UTF-8 estricta; `FilesystemLoop` traducido y lista blanca documentada | Aplicada | `fs.ts` + pruebas                |
| R5  | Validar que cada root canónico es un directorio                                                         | Aplicada | `fs.ts` + prueba                 |
| R6  | Registrar la Fase 6 en `stroma-rorqual.md` en un commit de plan aparte                                  | Aplicada | `stroma-rorqual.md`              |
| R7  | Menores y deuda → **P9.7** (descriptor + puerto real); el resto documentado sin cambio de código        | Aplicada | P9.7 + D89                       |
| R8  | `NotADirectory` cede al root siguiente y se traduce a `not_found`                                       | Aplicada | `fs.ts` + prueba                 |
| R9  | Reglas de ruta de Windows solo en Windows; separadores de segmentos por plataforma                      | Aplicada | `fs.ts` + prueba                 |
| R10 | Documentar en la tool que gana el primer root que contiene la ruta                                      | Aplicada | `fs.ts` + D89                    |

### F1 · Un fallo transitorio de un root envenena el provider para siempre

`resolveRoots()` memoiza la promesa completa de `Promise.all`
(`rorqual/src/capabilities/fs.ts:108-122`) y **no distingue el rechazo**: si un root no se puede
canonicalizar en la primera operación, esa promesa rechazada queda cacheada y todas las operaciones
siguientes fallan con el mismo error, incluso cuando el root ya existe. Comprobado con el puerto en
memoria (`roots: ["/missing", "/ws"]`, con `/ws/notes.txt` presente):

```
primera operación  → not_found | Not found: /missing
se crea /missing
segunda operación  → not_found   (mismo rechazo cacheado; el root ya existe)
```

Dos consecuencias:

1. El error apunta al **root** (`Not found: /missing`) mientras el modelo pidió `notes.txt`; sin el
   mensaje del root la causa (configuración, no ruta) sería indistinguible de un `not_found` normal.
2. La recuperación exige remontar el provider. El comentario de `fs.ts:104-107` y la precisión (3)
   de D89 dicen que «la primera operación falla con `not_found`», lo que describe un fallo único; en
   realidad el fallo es permanente y silencioso sobre su causa.

Un root creado después del montaje (el directorio de una sesión, un workspace montado más tarde, un
`--allow-read` que no cubre el root al arrancar) deja la capacidad inservible sin arreglo posible
por reintento.

El alcance es mayor de lo que parece: el caché vive en el cierre de la fábrica (`fs.ts:108`), no en
el montaje, mientras que la composición guarda la **misma instancia** de componente y la reutiliza
en cada sesión (`rorqual/src/sessions.ts:123,470`). Una sola operación fallida en una sesión deja
`fs` inservible en **todas** las sesiones del store, y la única recuperación es remontar con una
instancia nueva (`fsProvider(...)` devuelve un componente con su propio caché).

**Decisión propuesta (R1).** Que el fallo de canonicalización no se memorice: invalidar la promesa
cacheada cuando `resolveRoots` rechaza, de modo que la operación siguiente vuelva a intentarlo, y
nombrar el root que falló en el mensaje (hoy lo hace) manteniendo el código estable. Alternativa a
considerar: canonicalizar los roots en `apply` —donde ya hay I/O— y fallar el montaje con un error
de configuración, en vez de diferir el fallo a la primera operación.

### F2 · `list_dir` no acota el número de entradas

`maxBytes` acota el contenido de un archivo, pero `listDirectory` (`fs.ts:181-197`) devuelve todas
las entradas del directorio sin tope. Es la única operación de la capacidad sin límite y su
resultado entra entero en el mensaje `tool` de la sesión (y de ahí al LLM y al backlog SSE).
Comprobado con 2000 entradas: se devuelven las 2000, ordenadas, sin marca de recorte ni error.

La asimetría importa porque `list_dir` es la vía natural de descubrimiento del modelo: un
`list_dir(".")` sobre un root grande (un `node_modules`, un `dist`, un home) puede volcar decenas de
miles de rutas al contexto en una sola llamada, y el límite de `read_file` no protege de eso.

**Decisión propuesta (R2).** Acotar `list_dir` con un `maxEntries` (por ejemplo 1000) análogo a
`maxBytes`. Dos formas, y hay que elegir una porque cambian el contrato:

- **error** `too_large` si el directorio supera el tope, coherente con `readTextFile` (nada de
  truncados silenciosos), o
- **truncado explícito**, que obliga a cambiar `listDirectory` de `readonly string[]` a un resultado
  con `{ entries, truncated }` (y con ello la tool y sus pruebas).

La primera conserva el contrato actual; la segunda es más útil para el agente. Si se elige la
primera, el tope debe documentarse en el `description` de la tool para que el modelo no lo descubra
fallando.

### F3 · `listDirectory` no devuelve rutas canónicas

El contrato dice «Rutas canónicas de las entradas de un directorio, ordenadas»
(`rorqual/src/contracts.ts:436`) y la precisión (2) de D89 lo repite. Lo que el código devuelve es
la ruta canónica del **directorio** más el nombre de la entrada (`fs.ts:193-196`), que no es lo
mismo cuando la entrada es un symlink. Comprobado con `inside.txt → notes.txt` dentro del root:

```
listDirectory(".")            → ["/ws/inside.txt", "/ws/notes.txt"]
stat("inside.txt").path       → "/ws/notes.txt"
```

Dos rutas para la misma entrada y una entrada listada que no se puede leer con la ruta listada (un
symlink que sale del root aparece en el listado y su lectura se rechaza con `outside_roots`). No hay
escape —el prefijo sí es canónico y cada lectura revalida— pero el contrato miente, y un cliente que
correlacione listado con `stat` compara cadenas que no coinciden. Comprobado también con el puerto
real: con un root que contiene `escape.txt → /etc/hostname`, el listado devuelve
`/tmp/rorqual-fs-check/escape.txt` y leer esa misma ruta falla con `outside_roots`.

**Decisión propuesta (R3).** Corregir la redacción del contrato y de D89 a «rutas absolutas
construidas sobre el directorio canónico, con el nombre de la entrada sin resolver», y decir
explícitamente que una entrada puede no ser legible por sí misma. Resolver cada entrada con
`realPath` costaría un I/O por entrada y devolvería rutas duplicadas para el mismo destino; no
parece justificado.

### F4 · Errores sin traducir y binarios devueltos como texto

`mapFsError` (`fs.ts:315-328` en `df79533`) traduce `NotFound`, `PermissionDenied` y `NotCapable`;
el resto pasa crudo, así que un fallo real de resolución sale sin `code` estable. En el agent loop
queda como texto del mensaje `tool` igual (`agent.ts:66-74`), así que no rompe nada, pero no se
puede mapear en HTTP, ni probar por código, ni distinguir de un fallo interno —justo lo que
`errors.ts` declara evitar—. `FilesystemLoop` (ciclo de symlinks) era el caso alcanzable: contra el
puerto real, un enlace circular daba `crudo/FilesystemLoop`.

**La auditoría adversarial refutó la premisa concreta de este hallazgo.** La revisión suponía que
`Deno.readTextFile` lanza `InvalidData` con UTF-8 inválido; **no lo hace**: decodifica con reemplazo
(`TextDecoder` no fatal), así que un binario se devuelve como texto con U+FFFD y hasta `maxBytes`
entran en la sesión y en el LLM. Comprobado en Deno 2.9.7 con los bytes `FF FE 00 62 61 64`:

```
read_file("bin.dat") → "\uFFFD\uFFFD\u0000bad"   (sin error; la tool promete texto UTF-8)
```

Traducir `InvalidData` habría sido, por tanto, código muerto. El arreglo es de capa: el puerto
entrega **bytes** (`FileSystemPort.readFile`) y la capacidad decodifica en UTF-8 estricto
(`TextDecoder("utf-8", { fatal: true })`), de modo que el fallo nace en la política y vale igual con
el puerto real y con uno falso. Es un cambio de contrato del puerto introducido en esta misma
entrega: un implementador externo de `FileSystemPort` debe devolver bytes.

**Decisión aplicada (R4).** `readFile` en el puerto y decodificación estricta en la capacidad con
`invalid_input`; `FilesystemLoop` traducido, `NotADirectory` tratado como «no existe» (F8) y la
lista blanca del resto documentada: lo que la capacidad no entiende se propaga tal cual, sin fingir
un código estable.

### F5 · Un root que es un archivo se acepta

`fsProvider` valida que cada root sea una cadena no vacía (`fs.ts:89-97`) pero no que sea un
directorio. `realPath` de un archivo resuelve sin error, la canonicalización funciona y la capacidad
queda montada con un root que no puede contener nada. Comprobado con `roots: ["/ws/notes.txt"]`: la
lectura de ese mismo archivo devuelve su contenido, y solo al intentar listarlo aparece
`invalid_input`. Una raíz mal configurada —un archivo en lugar de su directorio, un típico error de
dedo— se acepta en silencio.

**Decisión propuesta (R5).** Comprobar en `resolveRoots` que cada root canónico es un directorio
(con `port.stat`) y fallar cerrado con un error de configuración que nombre el root. Es la
comprobación que la precisión (3) de D89 ya quería hacer para los roots irresolubles, extendida al
tipo de entrada.

### F6 · El plan maestro sigue sin registrar la Fase 6

La sección 9 del plan de fase prometía que el commit `Fase 6. Plan` contendría «este documento y la
ampliación de la sección de la Fase 6 en `stroma-rorqual.md`». `af08f4d` solo añadió
`docs/fase-6-plan.md`; `stroma-rorqual.md` no se toca desde `d11beb1` (cierre de la 5.3) y su
sección de la Fase 6 (`stroma-rorqual.md:1153-1162`) sigue sin puntero al plan de fase, sin D86–D89
(ya confirmadas en la 6.0 y la 6.1) y sin el rango previsto D90–D96/P9.x. Es el mismo hallazgo que
F6 de la revisión de la 5.3, que se cerró con un commit de plan aparte; aquí la promesa se hizo y no
se cumplió.

**Decisión propuesta (R6).** Commit de plan separado de las correcciones, con el puntero a
`docs/fase-6-plan.md`, el rango de decisiones confirmadas (D86–D89) y la deuda viva (P9.x, incluida
la de F7.d). Este documento viaja con las correcciones o con un commit de cierre propio, como en las
fases 5.1–5.3, y al cerrarse la revisión el plan debe apuntarle.

### F7 · Menores y huecos de cobertura

- **a. El puerto real no tiene ninguna prueba.** Toda la suite usa el puerto en memoria; la
  traducción de `Deno.stat`/`readDir`/`realPath`, el `SEP` de Windows y los permisos reales no se
  ejercitan nunca. Falta un smoke (`examples/fs-smoke.ts` con `deno task smoke:fs`, sobre un
  directorio temporal) o un test con `--allow-read`, que es la única forma de cubrir el camino que
  corre en producción. Comprobado a mano contra el puerto real (ver «Verificación reproducible»): el
  camino funciona —lee, lista, informa `stat`, rechaza el symlink que sale y el `..`—, así que lo
  que falta es la prueba. La auditoría adversarial confirmó el coste de este hueco: F8, F9 y F10
  solo se ven con el puerto real, y el puerto falso devuelve `NotFound` donde el real da
  `NotADirectory`, no modela bytes inválidos y devuelve `size: 0` donde el real da el tamaño del
  inodo. Queda como **P9.7** con un `smoke:fs` sobre un directorio temporal.
- **b. El límite por defecto (1 MiB) no está probado**, solo los explícitos. Comprobado a mano: el
  comportamiento es el correcto, el que falta es la prueba.
- **c. `roots` se expone tal como se configuró** (`fs.ts:164`) mientras las rutas que devuelven las
  operaciones son canónicas: con `roots: ["/ws/"]`, `ctx.fs.roots` es `["/ws/"]` y `stat` devuelve
  `/ws/notes.txt`. Es coherente con lo que documenta el contrato, pero la asimetría no tiene prueba
  ni mención.
- **d. El TOCTOU está declarado en el código y no en la deuda.** `fs.ts:22-24` documenta que la
  resolución es por ruta y no por descriptor, así que una carrera que cambie un symlink entre
  `realPath`, el `stat` y la lectura queda fuera del límite. Es una decisión razonable para una
  entrega de solo lectura, pero la lista P9 del plan (P9.1–P9.6) no la recoge: sin identificador, la
  limitación se pierde en un comentario. Debería ser una P9.x (endurecimiento por descriptor, junto
  a la escritura de P9.2).
- **e. Un symlink que apunta a otro root declarado se rechaza** con `outside_roots` (comprobado con
  `roots: ["/ws", "/b"]` y `/ws/link → /b`). Es coherente con D89 —la contención se mide contra el
  root que produjo la ruta— y falla cerrado, pero conviene decidirlo explícitamente y documentarlo:
  un workspace real con dos roots enlazados entre sí no funciona por ninguno de los dos nombres.
- **f. En POSIX `normalizeRelative` separa también por `\\`** (`fs.ts:352`), así que un nombre de
  archivo legal en POSIX que contenga una barra invertida no es alcanzable por ruta relativa (sí por
  ruta absoluta). Menor, pero es una divergencia entre plataformas no declarada.
- **g. Las tools no dicen al modelo cuáles son los roots.** El `description` de
  `read_file`/`list_dir` habla de «the configured filesystem roots» sin nombrarlos, y `fsTools()`
  los tiene disponibles (`ctx.fs.roots`) al construir las definiciones. El descubrimiento queda en
  `list_dir(".")`, que con varios roots solo muestra el primero.
- **h. `roots` con duplicados, solapados o anidados no se rechaza**, y no hay prueba de montaje de
  `fsTools()` antes de `fsProvider()` (comprobado que funciona: los `inject` se resuelven igual).
- **i. «Los roots son por sesión» es impreciso.** La composición es del store
  (`rorqual/src/sessions.ts:123`) y todas sus sesiones comparten el mismo componente, así que los
  roots, `maxBytes` y el caché son **por composición**: dos sesiones del mismo store no pueden tener
  roots distintos, y el aislamiento por sesión que la frase sugiere llegará con `isolate`
  (P8.4/P9.1). Conviene corregir la redacción en el log y en D88, sin cambiar el comportamiento.
- **j. `size` de un directorio no significa nada y varía por plataforma.** El contrato no lo define
  para directorios; la prueba con el puerto en memoria espera `0` y el puerto real devolvió `40`
  para un directorio. Documentado en el contrato: `size` solo es relevante para `kind: "file"`.
- **k. La normalización léxica acepta rutas que el sistema operativo rechaza.**
  `read_file("a.txt/.")` devuelve el contenido del archivo, donde el SO daría `ENOTDIR` (la variante
  real `a.txt/x` sí falla, vía F8). Divergencia menor entre el puerto falso y el real, del mismo
  tipo que P9.7.

### F8 · Con varios roots, un `NotADirectory` abortaba la búsqueda

La auditoría adversarial encontró que el bucle de roots solo continuaba con `NotFound`
(`fs.ts:144-147` en `df79533`): si en el primer root un componente de la ruta es un archivo,
`realPath` lanza `NotADirectory`, que no se traducía ni cedía al root siguiente. Con
`roots: ["/tmp/a", "/tmp/b"]`, `/tmp/a/x` un archivo y `/tmp/b/x/y.txt` existente, el contrato
(«gana el primer root donde la ruta canónica existe») exige `"en-b"` y el código devolvía
`crudo/NotADirectory`. El puerto en memoria contesta `NotFound` a cualquier ruta ausente, así que la
suite no podía verlo: es el hueco de F7.a en acto.

**Decisión aplicada (R8).** `isMissing(error)` acepta `NotFound` y `NotADirectory` para ceder al
root siguiente, y `mapFsError` traduce `NotADirectory` a `not_found` en los demás caminos (petición
absoluta, `stat`, `readFile`, `readDir`), con lo que el puerto real se comporta como el falso.
Verificado contra el puerto real: `"en-b"` y, cuando ningún root lo tiene, `not_found` con código.

### F9 · Reglas de ruta de Windows aplicadas en POSIX

`isAbsolutePath` (`fs.ts:331-333`) aplicaba en todas las plataformas la regla de unidad (`C:/…`) y
la barra invertida inicial, y `normalizeRelative` (`fs.ts:352`) separaba segmentos por barra
invertida también en POSIX. Consecuencia: en Linux, `read_file("C:/notes.txt")` se resolvía contra
el **CWD del proceso** —no contra los roots— y devolvía `not_found` o `permission_denied` en vez de
leer el archivo del root; y un nombre legal con barra invertida no era alcanzable por ruta relativa.
No es un escape —la contención se sigue comprobando sobre el canónico— pero la resolución era
incorrecta y el error engañoso.

**Decisión aplicada (R9).** Las reglas de Windows viven detrás de `IS_WINDOWS`, y con ellas los
separadores de segmentos: en POSIX `C:/notas.txt` y `\notas.txt` son nombres relativos y se
resuelven dentro del root. Cubierto por una prueba que se salta en Windows.

### F10 · `read_file` no informa la ruta canónica resuelta

`read_file` devuelve solo el contenido, así que con varios roots el modelo no puede saber qué
archivo leyó (`list_dir` sí devuelve rutas, y `list_dir(".")` solo muestra el primero). La auditoría
propone devolver `{ path, content }`.

**Decisión aplicada (R10).** Documental: el `description` de la tool declara que gana el primer root
configurado que contiene la ruta, y el resultado se mantiene como contenido para no cambiar el
contrato de las tools por una decisión de ergonomía. Devolver la ruta canónica queda como opción
futura, no como deuda de esta entrega.

## Decisiones (R1–R10)

| #  | Decisión                                                                                                              | Estado    | Dónde quedaría             |
| -- | --------------------------------------------------------------------------------------------------------------------- | --------- | -------------------------- |
| R1 | No memorizar el rechazo de `resolveRoots`; el fallo de root no es permanente                                          | Propuesta | **D88/D89** + test         |
| R2 | `list_dir` con tope de entradas: error `too_large` o truncado explícito (elegir uno)                                  | Propuesta | **D89** + contrato + test  |
| R3 | Corregir el contrato: rutas construidas sobre el directorio canónico, no canónicas                                    | Propuesta | `contracts.ts` + **D89**   |
| R4 | Traducir `InvalidData` (y decidir la lista blanca completa de `mapFsError`)                                           | Propuesta | `errors.ts`/`fs.ts` + test |
| R5 | Validar que cada root canónico es un directorio                                                                       | Propuesta | **D89** + test             |
| R6 | Registrar la Fase 6 en `stroma-rorqual.md` en un commit de plan aparte                                                | Propuesta | `stroma-rorqual.md`        |
| R7 | Menores y deuda: smoke del puerto real, TOCTOU como P9.x, symlink entre roots, roots en la tool, `size` de directorio | Propuesta | P9.x + tests               |

## Verificación reproducible

La entrega estaba verde tal como se implementó y el árbol corregido lo está:

```
deno test        → 218 passed | 0 failed   (df79533)
deno test        → 224 passed | 0 failed   (tras las correcciones)
deno lint        → Checked 76 files
deno task check  → deno check stroma/packages/core/mod.ts rorqual/mod.ts, sin errores
deno fmt --check → Checked 88 files (incluye este documento)
```

Los experimentos de la primera pasada se corrieron con un archivo temporal de pruebas sobre un
puerto en memoria (roots ausentes, symlinks entre roots, 2000 entradas, root que es un archivo,
`roots` con barra final, prefijo compartido `/ws2`); ese archivo se eliminó y las correcciones
dejaron sus casos dentro de la suite: `rorqual/tests/fs.test.ts` pasa de 12 a **18 pruebas** (root
que aparece después, root que no es directorio, `maxEntries` justo y excedido, binario no UTF-8,
multiroot con `NotADirectory`, rutas POSIX con letra de unidad y enlace listado cuya lectura se
rechaza).

Resultados que sostienen los hallazgos de la primera pasada: F1 `not_found` en el segundo intento
con el root ya creado; F2 2000 entradas devueltas sin recorte; F3 `/ws/inside.txt` en el listado
contra `/ws/notes.txt` en el `stat`; F4 el binario devuelto con U+FFFD y `FilesystemLoop` crudo; F5
lectura correcta con `roots: ["/ws/notes.txt"]`; F7.e `outside_roots` para el symlink entre roots
declarados.

Sondas contra el **puerto real de Deno 2.9.7** sobre un directorio temporal (evidencia de F8–F10 y
de la corrección de F4):

```
roots ["…/a", "…/b"]; a/bin.dat = FF FE 00 62 61 64; a/blocker archivo; b/blocker/y.txt = "en-b"
a/C:/notes.txt = "dentro"; a/escape.txt → /etc/hostname

antes (df79533)                            después (árbol corregido)
bin.dat       → "\uFFFD\uFFFD\u0000bad"        bin.dat       → HarnessError/invalid_input
blocker/y.txt → crudo/NotADirectory               blocker/y.txt → "en-b"
C:/notes.txt  → not_found                         C:/notes.txt  → "dentro"
list(".")     → incluye escape.txt                escape.txt    → outside_roots
                                                  ../b/blocker/y.txt → outside_roots
```

En la primera pasada, además, el listado real devolvía `.../escape.txt` y leer esa misma ruta
fallaba con `outside_roots`, y `stat` de un directorio devolvía `size: 40` (F3 y F7.j).

## Dónde vive cada cosa

- **Implementación revisada:** `rorqual/src/capabilities/fs.ts` (política, puerto y tools),
  `rorqual/src/contracts.ts:417-465` (contratos `FsService`/`FsLimits` y key `fs`),
  `rorqual/src/errors.ts` (códigos nuevos), `rorqual/src/http.ts:118-130` (mapa exhaustivo),
  `rorqual/mod.ts` (exports), `rorqual/tests/fs.test.ts` (18 pruebas).
- **Plan y registro:** `docs/fase-6-plan.md` (entrega 6.1, D88/D89, P9.1–P9.6),
  `dev-docs/development-log.md` (Fase 6.1), `stroma-rorqual.md:1153-1162` (sección de la fase).
- **Referencias de la entrega:** `rorqual/src/providers.ts:75-118` (registro de tools de la 6.0),
  `rorqual/src/agent.ts:53-75` (un fallo de tool es un mensaje `tool`).
