# Paquetes de extensiones: varios archivos, dependencias y lockfile

| Campo     | Valor                                                                                                                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado    | **Propuesta no comprometida.** Separada de [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md) §6 para discutir y decidir entre las opciones de empaquetado. Sin `D` todavía.              |
| Origen    | [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md) §6 y deuda [`P19`](../deuda.md) (paquetes, lockfile y cierre de extensiones).                                                          |
| Ámbito    | Extensiones con múltiples archivos locales, dependencias externas (npm/JSR), `BuilderPort`, `lockfile.json`, identidad por cierre e instalación sin red.                                                 |
| Preguntas | **PK1–PK5** (abiertas).                                                                                                                                                                                  |
| Relación  | [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md), [`web-como-extensiones.md`](web-como-extensiones.md), [`modelo-extensiones.md`](../modelo-extensiones.md), [`deuda.md`](../deuda.md). |

---

## 1. El problema

Hoy una extensión de Rorqual es un único archivo JavaScript (`mod.js`) que no puede usar `import`:
el lint de portabilidad
([`extension-source.ts`](../../rorqual/src/capabilities/extension-source.ts)) rechaza cualquier
importación y el builder de referencia
([`extension-build.ts`](../../rorqual/src/capabilities/extension-build.ts)) solo normaliza texto.

Cuando una extensión necesita dividirse en varios archivos o usar librerías externas (por ejemplo un
parser, un cliente HTTP o un validador), aparece un problema central de seguridad e integridad:

- Hoy el usuario aprueba `id@huella`, donde la huella es el hash SHA-256 de los archivos de la
  extensión.
- Si una extensión importara librerías externas y Rorqual las resolviera o descargara al instalar,
  **el código que se ejecutaría no sería el mismo que el humano aprobó**.

---

## 2. La regla base (invariantes acordados en principio)

Cualquier diseño de paquetes debe conservar estas cinco reglas:

1. **Resolver en tiempo de autoría, nunca al instalar:** las dependencias se resuelven y congelan
   durante `build_extension`, nunca durante `install_extension`.
2. **Lockfile obligatorio:** el build genera un archivo `lockfile.json` con cada dependencia exacta
   (`nombre`, `versión`, origen y hash de integridad).
3. **Identidad sobre el cierre completo:** la huella que aprueba el humano cubre todo junto
   (archivos propios + `lockfile.json` + dependencias ejecutables), no solo el archivo de entrada.
4. **Instalación sin red:** `install_extension` recibe un cierre ya resuelto; solo verifica hashes y
   escribe en el store local.
5. **Recolección consciente del cierre:** `profile --gc` ([`P19`](../deuda.md)) recorre todo el
   cierre para no borrar dependencias que algún perfil siga usando.

**No objetivos:**

- Nunca descargar dependencias ni consultar registros remotos durante `install_extension`.
- Nunca ejecutar scripts de `postinstall` o build arbitrarios dentro del harness.
- Nunca aprobar solo el hash del archivo de entrada si existen dependencias externas.

---

## 3. Arquitectura a grandes rasgos

El contrato actual ya deja preparada la pieza de separación: **`BuilderPort`**
([`extension-build.ts`](../../rorqual/src/capabilities/extension-build.ts)). El runtime normal que
ejecuta extensiones no incluye bundler; solo la composición de autoría (`creator` o una herramienta
CLI de build) inyecta el bundler.

El flujo general consta de cuatro piezas:

1. **Entrada en el workspace:** una carpeta normal editada con `edit_file` (`mod.js`, helpers
   locales `./utils.js`, assets y un manifiesto o `package.json` con las dependencias externas).
2. **Bundler + resolvedor detrás de `BuilderPort`:** un bundler real (por ejemplo `esbuild` o
   `rolldown`, conectado por puerto/plugin para que `@rorqual/harness` siga libre de dependencias de
   host) resuelve imports relativos y externos y produce el artefacto + `lockfile.json`.
3. **Caché de build y prueba en seco (`try`):** `build_extension` devuelve un `buildId` corto, la
   huella del cierre y el resumen de dependencias; `try_extension(buildId)` permite probar el
   resultado antes de pedir aprobación.
4. **Instalación por `buildId`:** `install_extension` muestra las dependencias del `lockfile.json`
   en la tarjeta de aprobación, verifica la huella completa y guarda el cierre en el store local.

---

## 4. Las dos opciones a discutir

El punto central por decidir es **cómo se empaquetan y cargan las dependencias resueltas** entre
Deno, Node y Bun.

### Opción A — Bundle autocontenido + `lockfile.json` de procedencia

El bundler empaqueta todos los módulos locales y externos en uno (o pocos) archivos ESM dentro del
árbol de la extensión, y guarda `lockfile.json` al lado como registro auditable de exactamente qué
versiones y hashes entraron al bundle.

- **Cómo se ejecuta:** el runtime importa `mod.js` directamente, igual que hoy, sin import maps ni
  cargadores personalizados.
- **Cómo funciona la huella:** la huella del árbol ya cubre el 100 % del código ejecutable más el
  `lockfile.json`.
- **Cómo funciona `--gc`:** trivial; cada extensión sigue siendo un único árbol autocontenido.

| Ventajas                                                                                                            | Desventajas                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Funciona idéntico en Deno, Node y Bun (y en futuros runtimes como Workers) sin resolver módulos en tiempo de carga. | Si dos extensiones usan la misma librería pesada, el código se duplica en disco y en memoria.                                                                     |
| Cero superficie extra en `ExtensionStore` ni reescritura de especificadores.                                        | El bundle generado es más difícil de leer/diffear directamente para un humano (se compensa mostrando el diff del código fuente + el resumen del `lockfile.json`). |
| Menor riesgo de conflictos de versiones entre dos extensiones que piden versiones distintas de la misma librería.   | Sube el tamaño por artefacto (hay que revisar el tope actual de 64 KiB).                                                                                          |

### Opción B — Dependencias separadas en el store (`link: "resolved"`)

El código propio de la extensión se guarda en su árbol y cada dependencia externa se almacena como
un objeto inmutable separado en el store de extensiones. El `lockfile.json` mapea cada especificador
(`"zod"` → `hash-del-objeto`) y el **cierre** es un objeto compuesto que apunta al árbol propio, al
lockfile y a los hashes de cada dependencia.

- **Cómo se ejecuta:** el cargador de cada plataforma (Deno, Node, Bun) debe resolver los imports de
  la extensión hacia los archivos del store (reescribiendo rutas relativas al materializar en caché
  o usando resolución específica de cada runtime).
- **Cómo funciona la huella:** el manifiesto y el índice guardan la huella del cierre completo
  (`árbol + lockfile + hashes de dependencias`).
- **Cómo funciona `--gc`:** el recolector recorre el grafo de cierres para conservar dependencias
  compartidas mientras alguna extensión activa las referencie.

| Ventajas                                                                                                      | Desventajas                                                                                                     |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Deduplica librerías compartidas en disco entre múltiples extensiones.                                         | Mucho más complejo de mantener con comportamiento idéntico en Deno, Node y Bun.                                 |
| Mantiene el código propio de la extensión limpio y separado del código de terceros (diff humano más directo). | Exige ampliar el formato del store, el cargador de plataformas y la lógica de `profile --gc`.                   |
| Encaja directamente con el campo reservado `link: "resolved"` del manifiesto actual.                          | Dos dependencias transitivas o copias de librerías con estado global pueden introducir sutilezas de resolución. |

### Comparativa rápida

| Criterio                         | Opción A (Bundle + lockfile)                                                                | Opción B (Store `link: "resolved"`)           |
| -------------------------------- | ------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Complejidad en Deno / Node / Bun | **Baja** (carga ESM directa)                                                                | **Alta** (resolución/reescritura por runtime) |
| Integridad de lo aprobado        | **Completa** (huella del árbol)                                                             | **Completa** (huella del cierre)              |
| Deduplicación en disco           | No                                                                                          | Sí                                            |
| Complejidad en `--gc` y store    | **Baja**                                                                                    | **Media-alta**                                |
| Camino incremental               | Se puede hacer primero A y evolucionar a B si el peso en disco llega a ser un problema real | Exige diseñar todo el grafo desde el inicio   |

---

## 5. Orden incremental sugerido

Independientemente de si se elige A o B al final, el trabajo se puede partir en etapas pequeñas:

1. **Prerrequisito (eje D):** flujo de autoría con archivos en disco (`write`/`edit` → `build` desde
   ruta → `try` → `install` por `buildId`).
2. **Módulos locales (sin dependencias externas):** permitir `import` relativos dentro de la carpeta
   de la extensión (`./utils.js`). Aquí no hay red ni registro externo; sirve para validar el
   `BuilderPort` multi-archivo.
3. **Dependencias externas + `lockfile.json`:** elegir entre Opción A y Opción B e implementar el
   cierre completo (`P19`).
4. **Registro y publicación de paquetes:** etapa posterior, fuera de este documento.

---

## 6. Preguntas abiertas

- **PK1 — ¿Opción A (bundle autocontenido + lockfile) u Opción B (dependencias compartidas en el
  store con `link: "resolved"`)?** ¿O adoptamos Opción A como primer paso práctico y dejamos B solo
  si la duplicación demuestra ser un problema real?
- **PK2 — ¿Qué herramienta implementa `BuilderPort`?** ¿`esbuild`, `rolldown`, un subproceso
  opcional o un módulo WASM portable? ¿Vive en los arneses (`hosts/*`) o como plugin opt-in?
- **PK3 — ¿Qué registros externos se admiten al resolver en autoría?** ¿npm, JSR, ambos, o también
  paquetes locales en el workspace?
- **PK4 — ¿Cómo cambia el límite de tamaño?** Hoy el tope por artefacto es 64 KiB
  (`EXTENSION_SOURCE_MAX_BYTES`); un bundle con dependencias reales necesitará un límite mayor y
  distinguir peso de código propio vs dependencias.
- **PK5 — ¿Cómo se presenta el lockfile en la tarjeta de aprobación?** ¿Lista compacta de
  `paquete@versión` + total de dependencias transitivas + diff del código propio del autor?

---

## 7. Glosario

| Término                | Significado en una frase                                                                                                 |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Bundle**             | Archivo(s) JavaScript resultante(s) de combinar varios módulos en un paquete listo para ejecutar.                        |
| **`BuilderPort`**      | Interfaz de Rorqual que separa el empaquetador (solo usado al construir extensiones) del runtime de producción.          |
| **Cierre (_closure_)** | Paquete completo y autocontenido: código propio de la extensión + `lockfile.json` + todas sus dependencias exactas.      |
| **Huella (_hash_)**    | Código SHA-256 que identifica de forma única un archivo o cierre; cualquier cambio modifica la huella.                   |
| **Import relativo**    | Importación de otro archivo dentro de la misma carpeta de la extensión (ej. `import { x } from "./utils.js"`).           |
| **Lockfile**           | Archivo que fija la versión exacta, origen y hash de cada dependencia externa resuelta en el build.                      |
| **`link: "resolved"`** | Modo reservado en el manifiesto actual para artefactos cuyas dependencias se enlazan desde el store en vez de ir inline. |
| **`profile --gc`**     | Comando de recolección de basura que elimina del store artefactos que ningún perfil activo referencia.                   |
