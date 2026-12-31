# Extensiones a escala: permisos, niveles, flujo de creación y paquetes

> **Histórico.** Ejes A, B, C y D cerrados e implementados ([`../decisiones.md`](../decisiones.md)
> `D332`–`D333` y [`plan-extensiones-0.1.0.md`](plan-extensiones-0.1.0.md)); §6 se separó a
> [`../mejoras/paquetes-extensiones.md`](../mejoras/paquetes-extensiones.md). La deuda abierta sigue
> en [`../deuda.md`](../deuda.md) (`P19`, `P28`, `P49`, `P58`, `P60`; `P59` retirada). Se conserva
> como registro de diseño.

| Campo        | Valor                                                                                                                                                                                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Estado       | **Ejes A, B, C y D implementados (`D332`, `D333`, `plan-extensiones-0.1.0.md`); §6 movido a [`paquetes-extensiones.md`](paquetes-extensiones.md).**                                                                            |
| Origen       | Revisión tras los primeros smokes de autoría (extensiones mínimas de pocas líneas) para ver qué falla cuando una extensión crece.                                                                                              |
| Decisiones   | [`decisiones.md`](../decisiones.md): `D332` (flujo sobre `ctx.fs`, `buildId`, `try_extension`, diagnóstico de nivel único) y `D333` (camino A-1: tarjeta natural, diff, fin regex).                                            |
| Deuda ligada | [`deuda.md`](../deuda.md): `P19` (paquetes/lockfile), `P28` (contención in-process), `P49` (eval de autoría), `P58` (sellado transaccional), `P60` (`P59` retirada en `D333`).                                                 |
| Relación     | [`paquetes-extensiones.md`](paquetes-extensiones.md), [`modelo-extensiones.md`](../modelo-extensiones.md), [`prompt-autoria.md`](prompt-autoria.md), [`web-como-extensiones.md`](web-como-extensiones.md), [`ptc.md`](ptc.md). |

## 0. De qué trata este documento

Hoy el sistema de extensiones funciona bien para herramientas pequeñas (un archivo JS corto sin
dependencias). Este documento estudia **qué se queda corto cuando una extensión crece** en tamaño,
complejidad o dependencias externas.

Se organiza en **cuatro ejes (A–D)**, un resumen con enlace a la **propuesta de paquetes (§6)** y un
**glosario (§7)** con la terminología usada:

| Sección    | Tema                          | Estado                                                                                                                                                                                                                  |
| ---------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **§2 · A** | Permisos y contención         | **Implementado (`D333`, A-1):** retirado el análisis regex de la aprobación; tarjeta con `needs` en lenguaje natural, `sourceDiff` en actualizaciones y aviso sin sandbox (`P59` retirada; `P28` sigue abierta aparte). |
| **§3 · B** | Niveles de montaje            | **Implementado (`D332` / `modelo-extensiones.md`):** límite explícito de un solo nivel por extensión y diagnóstico claro cuando una clave vive en otro ámbito.                                                          |
| **§4 · C** | Atomicidad al instalar        | **Implementado (`plan-extensiones-0.1.0.md`):** validación previa del plan antes de escribir. Queda deuda puntual (`P58`, `P60`).                                                                                       |
| **§5 · D** | Flujo de creación e iteración | **Implementado (`D332`):** flujo sobre `ctx.fs` (`write`/`edit` → `build_extension` por `entryPath` → `try_extension` en árbol desechable → `install_extension` por `buildId` en caché por sesión).                     |
| **§6**     | Paquetes y dependencias       | **En estudio en [`paquetes-extensiones.md`](paquetes-extensiones.md):** regla base validada; queda por discutir Opción A (bundle + lockfile) vs Opción B (store `link: "resolved"`).                                    |

---

## 1. Cómo funciona hoy una extensión

Para entender lo que sigue, este es el flujo actual en cuatro pasos:

```text
profile.json (lista de plugins activos) ──┐
index.jsonl (historial de instalaciones) ─┼──► plan ordenado ──► closure.json ──► carga en runtime
servicios del perfil (fs, tools, http…) ──┘
```

1. **Archivo único:** una extensión es un archivo JavaScript (`mod.js`) —más archivos de datos
   opcionales— junto a un **manifiesto** (ficha JSON con su nombre, propósito, dónde corre y qué
   servicios pide o entrega).
2. **Aprobación por huella:** antes de instalar, Rorqual calcula la **huella** (hash SHA-256 del
   contenido) y muestra una **tarjeta** de confirmación al usuario. Si se aprueba, queda registrada
   por `(perfil, id, huella)`.
3. **Plan y sellado:** el lanzador cruza las extensiones activas de `profile.json` con el índice
   `index.jsonl`, comprueba que cada servicio pedido exista y guarda el **cierre** (el plan validado
   y su huella) en `closure.json`. Al arrancar, Rorqual vuelve a verificar `closure.json` antes de
   ejecutar nada.
4. **Carga por nivel (`mount`):** cada extensión corre en uno de tres niveles:
   - `session`: una instancia por conversación (ej. agrega tools al chat).
   - `profile`: una instancia por proceso/servidor (ej. agrega rutas HTTP).
   - `mode`: reemplaza el bucle principal del CLI (como `repl` o `serve`).

---

## 2. Problema A — permisos, tarjeta y contención

### Qué pasa hoy

Una extensión corre **en el mismo proceso** que Rorqual (no dentro de una máquina virtual ni un
sandbox aislado). Hoy existe una contradicción incómoda entre lo que la tarjeta sugiere y lo que el
código realmente impide:

1. **`consumes` no es una barrera:** el manifiesto declara qué servicios pide la extensión (por
   ejemplo `tools`). Si la extensión lee `ctx.fs`, Stroma bloquea el acceso si `fs` no estaba
   declarado. Pero si llama a `ctx.get("approval")`, puede obtener cualquier servicio del árbol sin
   haberlo declarado —incluido el propio servicio de aprobaciones—.
2. **El escaneo estático con regex es un parche intermedio:**
   [`analyzeSource`](../../rorqual/src/capabilities/extension-build.ts) y
   [`checkSource`](../../rorqual/src/capabilities/extension-source.ts) buscan patrones de texto
   simples (`ctx.fs`, `fetch`, etc.). No detectan formas triviales como `const { fs } = ctx` o
   `ctx["fs"]`, y a veces rechazan texto inocente como una expresión regular `/window/`.
3. **Qué ya se corrigió (A-lite):** tras
   [`plan-extensiones-0.1.0.md`](../archive/plan-extensiones-0.1.0.md), las ausencias ya se marcan
   como `unverified` (no se afirma que una extensión «no usa archivos») y la tarjeta aclara
   explícitamente que `consumes` es intención declarada, no un límite de seguridad.
4. **Tools sin confirmación por llamada:** una tool registrada por una extensión puede omitir su
   regla de aprobación y ejecutarse sin tarjeta individual (aunque `fs`, `shell` y `web` sí pasan
   por sus propias puertas al mutar o salir a red).

### Postura de diseño: sin zonas grises

El análisis por regex fue una medida temporal. **La contención debe ser real o no existir**;
mantener un chequeo superficial genera una falsa sensación de seguridad.

Hay dos caminos limpios para eliminar la contradicción:

| Camino                                                  | Cómo funciona                                                                                                                                                                                                                                                    | Qué exige                                                                                                                                                                                                                  |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Sin contención (confianza explícita, estilo DSH)** | La extensión explica en **lenguaje natural** en la tarjeta qué hace y qué necesita, junto con el diff del código revisable. Se asume que instalar una extensión equivale a aprobar código de confianza, sin fingir aislamiento ni mantener regex de capacidades. | Retirar el análisis regex de capacidades (manteniendo solo el lint de portabilidad si aplica); añadir explicación legible y diff entre hashes en la tarjeta; dejar `P28` como deuda separada para aislamiento real futuro. |
| **2. Contención real**                                  | Bloquear `ctx.get` para claves no declaradas en extensiones y/o ejecutar artefactos en un entorno aislado real (ej. WASM con imports acotados, [`P28`](../deuda.md)).                                                                                            | Rediseñar el aislamiento del contexto de extensión o adoptar un runtime aislado, asumiendo su coste de complejidad.                                                                                                        |

Al aplicar este eje al código se fija explícitamente la vía elegida (por defecto, **Camino 1** ahora
con `P28` abierto para un eventual **Camino 2** real, sin estados intermedios).

---

## 3. Problema B — niveles de montaje y composición

### Qué pasa hoy

El sistema actual impone una regla simple: **una extensión elige un solo nivel (`mount`)** y los
niveles no se comparten servicios entre sí:

- Una extensión `profile` (de proceso) no puede entregarle servicios a una extensión `session` (de
  conversación).
- Solo se puede ejecutar un `mode` por arranque del CLI.
- Las dependencias entre extensiones (`provides`/`consumes`) solo verifican nombres en texto, sin
  esquema ni versión.

### Dirección acordada

**Mantener un solo nivel por extensión y no construir composición multinivel.** Cruzar niveles rompe
el aislamiento simple del plan y complica la recarga y la aprobación. Este límite queda documentado
como parte explícita del modelo en [`modelo-extensiones.md`](../modelo-extensiones.md).

Respecto a **`mount: "session"`**:

- No se elimina ahora (para no romper lo existente).
- Su caso de uso —dar al agente herramientas o scripts rápidos dentro de una conversación— puede
  cubrirse a mediano plazo con **PTC** ([`ptc.md`](ptc.md), ejecución de código), **skills** y
  **tools temporales** de sesión, reservando las extensiones persistentes para el nivel de
  perfil/proceso o para integraciones estables.

---

## 4. Problema C — atomicidad del despliegue _(resuelto en lo principal)_

### Qué pasaba y cómo quedó

Antes, `install_extension` guardaba la extensión en `index.jsonl` y `profile.json` **antes** de
comprobar si el plan resultante cerraba bien. Si faltaba una dependencia o había un ciclo, la
instalación devolvía error pero el perfil quedaba roto para el siguiente arranque.

[`plan-extensiones-0.1.0.md`](../archive/plan-extensiones-0.1.0.md) cerró el problema principal:
ahora tanto `install_extension` como `profile --install` validan el plan resultante **antes de
escribir** y rechazan cualquier manifiesto que no cierre (incluyendo despliegues a otro perfil).

### Lo que queda pendiente

No requiere un nuevo diseño aquí; se sigue directamente en [`deuda.md`](../deuda.md):

- **`P58`:** hacer transaccional el sellado frente a carreras entre procesos simultáneos.
- **`P60`:** decidir si hace falta un comando de reparación para perfiles dañados a mano.

---

## 5. Problema D — flujo de creación y prueba de extensiones

### Qué pasa hoy

Hoy crear o editar una extensión pasa todo como texto dentro de los argumentos JSON de las tools:

1. `build_extension` recibe el **código completo** como un string (`entry`) en lugar de una ruta.
2. `install_extension` recibe el **manifiesto completo** (código incluido) en otro JSON.

Consecuencias cuando la extensión crece:

- **Coste alto por cambio:** arreglar 1 línea en una extensión de 500 líneas obliga al modelo a
  reescribir las 500 líneas enteras (10–15k tokens por intento).
- **Paso frágil entre tools:** el modelo puede perder campos al copiar el manifiesto de salida de
  `build_extension` a `install_extension`.
- **Sin prueba en seco (`try`):** no hay forma de comprobar si la extensión arranca y responde bien
  antes de pedir aprobación humana, instalar y terminar el turno o reiniciar.
- **Sin diagnóstico propio:** `console.log` sale por el `stdout` del servidor y no llega a la
  sesión.

### Por qué era así (y por qué cambiarlo NO rompe la portabilidad)

`build_extension` nació aceptando texto en memoria por dos razones: el MVP era de un solo archivo
sin imports, y [`authoringTools`](../../rorqual/src/capabilities/extension-authoring.ts) no quería
depender de APIs del sistema operativo (`Deno.*` o `node:fs`) ni obligar a montar un disco en tests
mínimos.

Sin embargo, **adoptar un flujo con archivos no rompe la portabilidad de Rorqual**:

- El harness ya tiene el servicio portable **`ctx.fs`**, respaldado por `FsBackend` (disco local en
  Deno/Node/Bun, en memoria en tests, o R2/OPFS en el futuro).
- La composición `creator` ya monta `fs` escribible (`read_file`, `write_file`, `edit_file`,
  `apply_patch`).
- `build_extension` puede leer los archivos a través de `ctx.fs` sin importar nada del runtime del
  host, manteniendo el modo inline por texto como respaldo opcional cuando `fs` no está montado.

### Dirección acordada: flujo basado en archivos

Adoptar el flujo de cinco pasos sobre `ctx.fs`:

```text
1. write / edit_file  ──► el modelo edita archivos normales en el workspace
2. build (desde ruta) ──► valida, construye y guarda el resultado en caché de sesión -> devuelve buildId
3. try (dry-run)      ──► monta buildId en un árbol desechable, prueba y devuelve logs/errores
4. aprobar            ──► el usuario ve la tarjeta (explicación legible, diff, huella)
5. install (por ID)   ──► install_extension recibe buildId (no el código completo) y despliega
```

Regla clave que se mantiene intacta: **`try` nunca instala ni modifica el perfil**. Solo ejecuta el
candidato en un contexto desechable (con aprobaciones bloqueadas) para dar retroalimentación rápida
al modelo antes de molestar al usuario con una tarjeta de aprobación.

---

## 6. Camino a paquetes _(movido a `paquetes-extensiones.md`)_

El diseño de paquetes (varios archivos locales, dependencias externas, `lockfile.json`, identidad
por cierre, instalación sin red y la comparativa entre **Opción A: bundle autocontenido + lockfile**
y **Opción B: dependencias separadas en el store con `link: "resolved"`**) pasa a discutirse en su
propio documento: [`paquetes-extensiones.md`](paquetes-extensiones.md) (`PK1–PK5`, deuda `P19`).

---

## 7. Glosario

| Término                             | Significado en una frase                                                                                                                                                     |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Artefacto**                       | Archivo o carpeta de archivos que forma una extensión lista para instalar.                                                                                                   |
| **Ámbito / Montaje (`mount`)**      | Nivel donde corre la extensión: por conversación (`session`), por proceso (`profile`) o como modo completo del CLI (`mode`).                                                 |
| **Bucle de autoría**                | Ciclo que recorre el agente para crear y corregir una extensión (`editar` → `build` → `try` → `aprobar` → `instalar`).                                                       |
| **Cierre (_closure_)**              | Conjunto completo y verificado que necesita una extensión o un perfil para correr (en un perfil: sus plugins ordenados; en un paquete: su código + lockfile + dependencias). |
| **Clave (`provides`/`consumes`)**   | Nombre en texto de un servicio del árbol de Stroma que una extensión ofrece o pide (ej. `"fs"`, `"tools"`, `"http"`).                                                        |
| **Contención in-process**           | Aislamiento técnico real para impedir que una extensión acceda a recursos no permitidos dentro del mismo proceso (ej. WASM, `P28`).                                          |
| **Dry-run (`try`)**                 | Prueba de una extensión en un árbol temporal desechable, sin instalarla ni tocar el perfil real.                                                                             |
| **Huella (_hash_ / _fingerprint_)** | Identificador criptográfico (SHA-256) derivado del contenido exacto; cualquier cambio produce una huella distinta.                                                           |
| **Lockfile**                        | Archivo que fija la versión y huella exacta de cada dependencia externa resuelta en el build.                                                                                |
| **Manifiesto**                      | Ficha JSON con la identidad, propósito, nivel (`mount`), servicios y metadatos de una extensión.                                                                             |
| **Plan**                            | Resultado de ordenar las extensiones activas de un perfil y verificar que todas sus claves requeridas existan sin ciclos.                                                    |
| **PTC**                             | _Programmatic Tool Calling_ ([`ptc.md`](ptc.md)): ejecutar código acotado en una conversación para orquestar tools sin instalar una extensión permanente.                    |
| **Sellado (`closure.json`)**        | Guardar el plan verificado junto a su huella para que el arranque compruebe que nada cambió antes de cargar extensiones.                                                     |
| **Tarjeta**                         | Confirmación interactiva donde el humano revisa qué hace la extensión y decide si aprueba instalarla.                                                                        |

---

## 8. Fuera de alcance y relación

- **Fuera de alcance:** rediseñar el núcleo de Stroma, implementar contención WASM (`P28`), diseñar
  un registro público de paquetes o gestionar secretos por perfil.
- **Relación con otros documentos:**
  - [`paquetes-extensiones.md`](paquetes-extensiones.md): propuesta dedicada a paquetes, lockfile y
    debate Opción A vs Opción B (`P19`, `PK1–PK5`).
  - [`modelo-extensiones.md`](../modelo-extensiones.md): contrato vigente de perfiles, artefactos,
    límite de nivel único y recarga.
  - [`prompt-autoria.md`](prompt-autoria.md): guía que lee el modelo al escribir extensiones; deberá
    alinearse con lo que se implemente en **A** y **D**.
  - [`web-como-extensiones.md`](web-como-extensiones.md): hoja de ruta de `P19` y contrato de
    paquetes/runtime (`E1`–`E9`).
  - [`ptc.md`](ptc.md): modo código/PTC que puede absorber gran parte de los casos hoy cubiertos por
    extensiones de `session`.
  - [`smoke-tests.md`](../smoke-tests.md) y `P49`: evaluación reproducible de autoría con tareas más
    grandes que un ejemplo trivial.
