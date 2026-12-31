# Modos web y extensiones: paquetes, cierres y contrato de runtime

| Campo        | Valor                                                                                                                                                                                                                                                                                                                                    |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Hoja de ruta acordada (revisión 3, sincronizada a `D333`).** `D317`–`D320`, `D330`, `D332`–`D333` cerradas; `E1`–`E3`, `E5`–`E6`, `E9` (y la visibilidad del cierre en tarjeta de `E4`) quedan como arquitectura objetivo (ameritan `MINOR` sucesivos, sin número fijo).                                                               |
| Origen       | [`instalacion-global.md`](../archive/instalacion-global.md) (los addons fallan distinto en cada runtime) y [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md) (problemas A–D y §6, camino a paquetes).                                                                                                                    |
| Ámbito       | Salida de `0.2.0` (`D317`–`D319`), identidad por cierre, paquetes, contrato de runtime, autoridad declarada, bucle de autoría, assets, instalación global y XDG.                                                                                                                                                                         |
| Decisiones   | **Cerradas:** `D317` (web incluido en CLI), `D318`/`D320`/`D330` (`@rorqual/webui`), `D319` (XDG, formaliza E8), `D332` (autoría sobre `ctx.fs`, `buildId` y `try_extension`, cierra núcleo de E7), `D333` (camino A-1 sin regex; reemplaza el análisis estático de E4). **Propuestas (ameritan `MINOR`):** E1–E3, E5–E6, E9 (`P19`). |
| Documentos   | [`modelo-extensiones.md`](../modelo-extensiones.md), [`paquetes-extensiones.md`](paquetes-extensiones.md), [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md), [`plan-extensiones-0.1.0.md`](../archive/plan-extensiones-0.1.0.md), [`web-paquetes.md`](../web-paquetes.md), [`distribucion.md`](../distribucion.md), [`decisiones.md`](../decisiones.md). |
| Verificación | Plan y decisiones: no toca código. La evidencia de 0.1.1 está en §10; las puertas se escriben al abrir cada corte.                                                                                                                                                                                                                       |

> **Revisión 3 (2026-12-09, actualizada tras `D330` y `D332`–`D333`): plan en tres entregas (`0.2.0`
> → `MINOR` de P19 → `MINOR` posterior de E5).** La revisión 2 descartó correctamente bundlear el
> modo en un solo `mod.js` (rompe `instanceof LauncherError`), pero acoplaba la solución inmediata
> de instalación global al despliegue completo de paquetes (P19). Se acordó separar ambos problemas:
>
> - **`0.2.0` (`D317`–`D319`, cerradas):** retirar los addons opcionales de D312 (no fueron pensados
>   para terceros), mover el cableado común de los modos web a `@rorqual/launcher`, dejar
>   `@rorqual/web-basic` y `@rorqual/web-a2ui` como paquetes puros de assets incluidos directamente
>   en los arneses CLI, extraer `@rorqual/webui` (generalizado en `D320` y recortado a primitivas en
>   `D330`) y adoptar las raíces XDG. El SDK (`@rorqual/harness`) sigue libre de UI.
> - **Post-`0.3.0` (`D332`–`D333`, cerradas):** `D332` adelantó el bucle de autoría sobre `ctx.fs`
>   (`entryPath`/`filePaths`, caché `buildId` y `try_extension`, núcleo de `E7`) y `D333` resolvió el
>   eje A por el camino A-1 (retiro del escaneo regex, tarjeta con `needs` y `sourceDiff`, sin cerrar
>   `ctx.get` como contención).
> - **Un `MINOR` (P19 — motor de paquetes):** construir cierres, lockfile y contrato de runtime
>   acotado (`E1`–`E3`, `E6`, `E9`, más la tarjeta de cierre de `E4`); el diseño de paquetes y el
>   debate Opción A vs Opción B viven ahora en [`paquetes-extensiones.md`](paquetes-extensiones.md).
>   Amerita un `MINOR` propio sin fijar número.
> - **Un `MINOR` posterior (E5 — clientes web como cierres):** migrar `web-basic` y `web-a2ui` a
>   cierres sobre el motor ya maduro de P19, una vez resuelta la UX de activación sin degradar
>   `rorqual web-basic`.
>
> **Revisión 2, y por qué.** La primera versión de este documento proponía convertir los clientes
> web en artefactos de un solo `mod.js` bundleado bajo los topes actuales. Se midió que cabe —59,2
> KB—, pero el camino se retira como solución de fondo: comprime el desarrollo de la UI, duplica el
> harness y **rompe la identidad de clase en el borde**. Un `LauncherError` creado por el bundle no
> es `instanceof` el `LauncherError` del host (medido: `false`), así que el lanzador no reconoce los
> errores del artefacto. La conclusión es la inversa: el sistema de extensiones tiene que crecer a
> paquetes y cierres, como dejó planteado
> [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md) §6.

---

## 1. El caso que rompe el modelo

`web-basic` no es una tool de tres líneas. Es una **composición de modo**: importa alrededor de
veinte componentes HTTP del harness (carrier, sesiones, aprobaciones, proveedores, SSE, health), usa
helpers del lanzador (`createToken`, `profileSurfaceComponents`, `usageError`) y sirve un cliente
web de 23 archivos entre HTML, CSS, JavaScript y vendor. `web-a2ui` añade su propio shell y su copia
de `lib/*`.

El modelo de artefacto vigente pide lo contrario:

| Requisito del artefacto                | Efecto en un modo web                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------ |
| `mod.js` sin imports                   | Hay que bundlear el harness y el lanzador dentro del artefacto.                |
| Un solo archivo de entrada             | La UI se comprime a un blob; no hay módulos locales ni `@rorqual/webui`.       |
| 256 KB por archivo, 4 MB y 64 archivos | Alcanza para `web-basic`, pero no deja margen para A2UI ni para compartidos.   |
| Texto UTF-8                            | Un icono, una fuente o un `.wasm` quedan fuera.                                |
| Un montaje y un modo por artefacto     | El modo web cabe; una integración con daemon y tools no.                       |
| Identidad = raíz del árbol             | No cubre dependencias externas ni el contrato de runtime que el artefacto usa. |
| Aprobación por `id@hash`               | La tarjeta no puede mostrar qué parte del harness ejecutará el artefacto.      |

El bundle de 59,2 KB demuestra que el modelo _puede_ con `web-basic`, pero no que sea buena idea:

- **Identidad de clase.** El bundle incluye su propia copia de `LauncherError`/`HarnessError`. Un
  error lanzado desde el artefacto no pasa el `instanceof` del host; el lanzador lo trata como un
  fallo interno, no como un error de uso o de plan. Es la limitación que descarta «bundlear todo»
  como solución de fondo.
- **Duplicación.** El harness y el lanzador viajan dos veces: una en el proceso y otra dentro del
  artefacto. La copia crece con cada import y no comparte correcciones.
- **Desarrollo.** La fuente se escribe en módulos, pero se depura un blob minificado. No hay source
  maps, no hay `@rorqual/webui`, no hay imports relativos y cada cambio reemite el bundle completo.
- **Autoridad.** El bundle importa el harness entero; la tarjeta sigue mostrando una lista de claves
  que no refleja lo que el código puede alcanzar.

**Conclusión.** No hay que comprimir los modos web para que entren en el artefacto actual. Hay que
reevaluar el artefacto para que un modo web sea un paquete normal, con módulos, dependencias y
assets, y con una identidad que cubra todo lo que se ejecuta.

---

## 2. Qué necesita un modo web

Requisitos que el modelo debe cumplir; no son preferencias de la UI:

| Id | Requisito                                                                                                                    |
| -- | ---------------------------------------------------------------------------------------------------------------------------- |
| R1 | Fuente en varios archivos, imports relativos y un paquete compartido (`@rorqual/webui`) sin copiarlo a mano.                 |
| R2 | Usar el harness y el lanzador **del host**, no una copia: la identidad de clases y errores se conserva.                      |
| R3 | Dependencias externas resueltas en autoría y cubiertas por la identidad; el runtime no resuelve ni sale a la red.            |
| R4 | Assets como archivos del paquete; texto hoy, binarios cuando haga falta; servidos por el modo, sin tabla ni puerto del host. |
| R5 | Composición de modo con `serve` y `http`; activación por perfil; sin addons ni auto-registro.                                |
| R6 | La aprobación muestra el cierre completo, el contrato de runtime y la intención/diff, no solo un hash.                       |
| R7 | Instalación global en el home (XDG), independiente de npm, Bun o Deno.                                                       |
| R8 | Bucle de autoría: construir desde el workspace, probar, instalar por identificador y ver diagnóstico.                        |
| R9 | Un modo por arranque alcanza para un cliente web; no se exige multi-montaje para este caso.                                  |

R2 y R3 son los que hoy no se pueden cumplir sin trampa. R1 y R4 chocan con el artefacto de un solo
archivo. R8 quedó cubierto para artefactos de archivo único en `D332` (`entryPath`, `buildId`,
`try_extension`); falta extenderlo a cierres de paquete (`P19`) junto con la visibilidad del cierre
y del contrato de runtime en la tarjeta (R6).

---

## 3. La reevaluación, eje por eje

[`extensiones-en-escala.md`](../archive/extensiones-en-escala.md) separó cuatro problemas y un
camino:

| Eje | Problema                                                        | Estado vigente                                                                                      | Qué queda por decidir                                                                        |
| --- | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| A   | La autoridad declarada no es un límite; el informe puede mentir | **Resuelto por A-1 (`D333`):** retiro del escaneo regex, tarjeta con `needs` + `sourceDiff` y aviso in-process (`P59` retirada) | Acotar el contrato `create(runtime)` y mostrar el cierre en la tarjeta (`MINOR` P19); aislamiento real en **P28**. |
| B   | La composición es de un solo montaje y un solo modo             | **Cerrado con diagnóstico de nivel único (`D332`)**                                                 | Un modo por arranque alcanza; multi-montaje sigue fuera de alcance.                          |
| C   | Un despliegue irresoluble puede dejar el perfil sin arranque    | **Implementado** ([`plan-extensiones-0.1.0.md`](../archive/plan-extensiones-0.1.0.md))              | Resuelto (C1–C5); solo queda la carrera entre procesos (**P58**).                            |
| D   | El bucle de autoría no escala                                   | **Implementado para archivo único (`D332`):** `ctx.fs`, `buildId`, `try_extension`                  | Extender el builder a cierres multi-archivo y dependencias (**P19**).                        |
| §6  | El camino a paquetes: cierre, lockfile, identidad               | Abierto (**P19**, [`paquetes-extensiones.md`](paquetes-extensiones.md))                             | Adoptarlo como motor de extensiones en un `MINOR` y migrar web en un `MINOR` posterior.      |

### 3.1 Lo que el estudio ya dejó dicho

No hay que reabrir las conclusiones del estudio; hay que aplicarlas:

- **Identidad = cierre.** El hash del árbol no cubre dependencias externas. Con paquetes, la
  identidad es la huella del cierre (árboles + lockfile + raíces), y la aprobación cubre el cierre.
- **Resolver en autoría, no al instalar.** El install no resuelve ni sale a la red: recibe un cierre
  ya resuelto. Así la aprobación cubre lo que se ejecuta.
- **`link: "resolved"` deja de estar reservado** para paquetes; `format: "tree"` sigue reservado
  para un árbol sin entrada única.
- **`deps` no vuelve**; el lockfile ocupa su lugar.
- **El store gana un objeto de cierre** y la recolección pasa a cubrirlo (**P19**).
- **El manifiesto y el índice guardan la huella del cierre**, no solo la raíz del árbol.

### 3.2 Lo que sigue abierto para web

- **El contrato de runtime no está en §6.** Un paquete puede resolver sus dependencias, pero el
  harness y el lanzador **son el host**: no se resuelven como un paquete más. Si se copian, se rompe
  la identidad (medido). Si se importan por nombre, el runtime tiene que saber resolverlos. Es la
  pieza nueva que este documento pone sobre la mesa.
- **Los assets no están en §6.** Un paquete puede tener archivos, pero el modo necesita leerlos.
  `ctx.artifact` existe para componentes de artefacto, no para la `Composition` de un modo.
- **La visibilidad del cierre y del contrato de runtime.** `D333` resolvió el eje A para artefactos
  simples (retiro del regex + `needs`/`sourceDiff`), pero un modo web con cierre necesita que la
  tarjeta muestre además el cierre, el lockfile y el contrato de runtime acotado (`create(runtime)`).
- **El bucle de autoría sobre cierres.** `D332` cerró `entryPath`, `buildId` y `try_extension` para
  artefactos de archivo único; queda extender el builder para resolver dependencias y armar cierres
  ([`paquetes-extensiones.md`](paquetes-extensiones.md)).

---

## 4. Modelo objetivo

No es un plan de implementación; es la forma que tendría que tener el sistema para que un modo web
sea un paquete normal.

### 4.1 Unidad: el cierre

```text
closure
  rootTree        # el árbol de la extensión: mod.js, módulos relativos, assets
  dependencyTrees # los paquetes resueltos en autoría, cada uno con su raíz
  lockfile        # nombre → raíz, versión y procedencia de cada árbol
  runtime         # contrato de runtime: nombre y rango (no es un árbol)
  fingerprint     # hash canónico del cierre
```

- La **identidad** es `fingerprint`; la aprobación cubre `id@fingerprint`.
- El **store** guarda el cierre y sus árboles; la recolección recorre cierres, no árboles sueltos.
- El **índice y el manifiesto** guardan `fingerprint`, `rootTree`, `format`, `link` y `runtime`.
- El **install** verifica cada árbol contra el lockfile y materializa; no resuelve ni sale a la red.
- Un **árbol simple** sin dependencias sigue existiendo: es un cierre de un solo árbol. La
  compatibilidad con las extensiones de 0.1.x se conserva si el fingerprint de un cierre de un árbol
  coincide con su raíz.

### 4.2 Paquetes y módulos

- La extensión es un directorio, no un archivo: `mod.js`, módulos relativos y assets.
- Los imports relativos se resuelven dentro del árbol; no escapan de él.
- Las dependencias externas se resuelven en autoría y entran al cierre como árboles propios.
- `@rorqual/webui` es una dependencia normal del cierre de los dos clientes; deja de haber copia
  manual de `/lib/*`.
- Los topes se aplican por archivo y por árbol; el cierre necesita un tope propio (archivos y bytes
  totales) que se decide con el esquema. Un cierre de web más `webui` no debería quedar fuera por
  sumar dos árboles que individualmente cumplen.

### 4.3 Contrato de runtime

El harness y el lanzador no son dependencias del cierre: son el **host**. Hay tres formas de
resolverlos, y solo una conserva identidad sin ataduras de runtime.

**Alternativa A — módulos provistos por el host.** El artefacto importa `@rorqual/harness` y el
runtime lo resuelve a su propia instancia. En Deno se puede con un import map o el config del
lanzador; en Node hace falta un hook (`module.register`); en Bun, un plugin o un alias. Es la forma
más natural para la fuente, pero exige un cargador distinto por runtime y un contrato de resolución
global. Además, el artefacto podría importar cualquier export del harness, no solo los declarados.

**Alternativa B — contrato inyectado.** El módulo exporta una fábrica:

```js
// mod.js del artefacto
export default function create(runtime) {
  const { carrierComponent, healthComponent } = runtime.harness
  return { name: "web-basic", /* … */ mount: (ctx, ports, …) => … }
}
```

El artefacto solo importa **tipos** de `@rorqual/harness`; los valores llegan por el parámetro. El
host importa el módulo (sin imports de runtime), llama a la fábrica con un contrato congelado y
versionado, y obtiene la `Composition`. No hay hooks por runtime, no hay clases duplicadas y el
contrato puede acotarse a lo que la extensión declara. El coste es mecánico: la fuente usa
`runtime.harness` en lugar de nombres importados.

**Alternativa C — copia bundleada.** La que se midió: 59,2 KB, sin imports, pero con `LauncherError`
ajeno al host (`instanceof` falso), harness duplicado y UI comprimida. Se descarta como solución de
fondo; puede quedar como formato de compatibilidad para artefactos pequeños, no para un cliente web.

La recomendación es **B**, pero con un **contrato acotado** (no el namespace crudo de 20 componentes
internos del carrier). Al mover el cableado HTTP común de los modos web a `@rorqual/launcher` en
`0.2.0` (`D317`), el contrato que `create(runtime)` inyectará en el `MINOR` de P19 puede exponer
constructores de error, utilidades estables y un helper de modo web de alto nivel en lugar de
congelar internos del lanzador como ABI pública. Si la fuente no quiere renunciar a los imports de
valor, A es el fallback, pero exige un cargador por runtime. C no vuelve.

### 4.4 Carga y assets

- El loader importa el `mod.js` del árbol, llama a la fábrica con el contrato y valida la
  `Composition` como hoy (`mode-plugin.ts`).
- Los módulos relativos los resuelve el runtime desde el propio árbol; el `package.json` con
  `"type": "module"` evita el aviso de Node.
- Los assets son archivos del árbol. El modo los lee con `ctx.artifact(ruta)` —el lanzador deriva el
  contexto del modo con el lector del cierre, igual que hace con los componentes de artefacto— y
  registra sus rutas y su fallback en `http`. No hay puerto `assets` ni tabla `WebAsset`.
- Un asset binario no entra todavía; `format: "tree"`/`wasm` sigue reservado (**P28**). La UI actual
  es texto.

### 4.5 Autoridad y tarjeta del cierre

Un cierre puede ser grande; la tarjeta no puede seguir siendo un hash con una lista de claves.

- **Confianza explícita sin escaneo regex (`D333`).** Para artefactos in-process se adoptó el
  camino A-1: se retiró el antiguo escaneo regex de capacidades y se descartó cerrar `ctx.get` como
  «contención» (solo sería higiene de dependencias, no un sandbox real; la contención técnica real
  vive en **P28**). La tarjeta ya muestra `purpose`, `needs` en lenguaje natural, `sourceDiff` en
  actualizaciones y el aviso explícito de ejecución sin sandbox.
- **Contrato de runtime acotado y visible (`E3` + `E4`).** Al pasar a cierres con dependencias y
  `create(runtime)`, el contrato de runtime se acota a la superficie declarada y la tarjeta muestra
  `id@fingerprint`, el contrato de runtime y su versión, los árboles del cierre y el lockfile. La
  persona aprueba el cierre completo, no un módulo suelto.
- **Claves con autoridad.** `approval`, `prompt` y `session` no son datos: si un cierre las pide o
  el contrato las expone, conviene destacarlas en la tarjeta como puertas de autoridad.

### 4.6 Autoría

Un cliente web se escribe en módulos y se construye; no se reemite como blob. `D332` ya implementó
el núcleo de este bucle para artefactos de archivo único (`creatorComposition`):

- **Build desde el workspace (`D332`, extender en `P19`).** `build_extension` ya acepta
  `entryPath`/`filePaths` vía `ctx.fs` y devuelve un `buildId` de sesión; falta extender el builder
  para resolver dependencias externas y armar el cierre ([`paquetes-extensiones.md`](paquetes-extensiones.md)).
- **`try_extension` (`D332`).** Ya monta el `buildId` candidato en un árbol desechable con
  `approval` cerrado, `fs` en solo lectura y `ctx.log` acotado; no escribe el perfil ni aprueba.
- **Install por identificador (`D332`).** `install_extension` ya acepta `{ buildId }` sin reenviar
  el fuente completo.
- **Diagnóstico (`D332`).** `try_extension` devuelve `registeredTools`, avisos, resultado y logs de
  `ctx.log`; `verifyScopes` informa el límite de nivel único cuando una clave vive en otro ámbito.

Extender este bucle a cierres multi-archivo es lo que hace viable desarrollar `web-basic` y
`web-a2ui` dentro del sistema, no fuera.

### 4.7 Distribución e instalación

- El paquete publicado contiene el **cierre resuelto**: manifiesto de cierre, árbol raíz y árboles
  de dependencias. El consumidor no resuelve.
- **Fetch y install son dos fases.** `fetch` es red y registro; `install` es local, con aprobación y
  escritura en el store. El estudio §6.5 pide que el install no toque la red; esta separación lo
  cumple. Si se quiere un solo comando, la tarjeta debe mostrar el cierre ya resuelto **antes** de
  escribir y la decisión debe registrar esa excepción.
- JSR y npm siguen siendo los registros. JSR sirve archivos con checksums; npm sirve el paquete
  completo. El fetch puede usar cualquiera; la identidad es el cierre, no el registro.
- Deno no tiene instalación global de bibliotecas; el `fetch` del CLI cubre ese hueco para las tres
  plataformas y deja el install igual en todas.

### 4.8 Home y XDG

El cierre vive en el home, así que la instalación global deja de depender del gestor de paquetes.
Las raíces, en corto:

| Raíz   | Defecto          | Contenido                                                |
| ------ | ---------------- | -------------------------------------------------------- |
| config | `~/.config`      | perfiles, credenciales, `providers.json`, `AGENTS.md`    |
| data   | `~/.local/share` | cierres/árboles de extensiones, sesiones, reglas, skills |
| cache  | `~/.cache`       | snapshots de proveedores                                 |
| state  | `~/.local/state` | reservada                                                |

`RORQUAL_HOME` gana sobre las cuatro y las apunta al mismo directorio; `~/.rorqual` se adopta con
aviso y se migra con un comando explícito, nunca en el arranque. Windows usa
`%APPDATA%`/`%LOCALAPPDATA%`. El detalle de resolución, migración y permisos de Deno es de un corte
propio; aquí solo se fija que el cierre es dato del home, no del workspace.

### 4.9 Lo que no cambia

Formato de sesión, protocolo HTTP/SSE, contrato A2UI, catálogo de proveedores, semántica de
aprobación y contención. Tampoco se rediseña el kernel de Stroma ni se resuelve el multi-montaje
(B); este documento se limita a lo que un modo web necesita.

---

## 5. Cómo encajan `web-basic` y `web-a2ui`

La transición ocurre en dos fases:

### En `0.2.0` (`D317`–`D319`, aceptadas)

- **Paquetes puros de assets:** `@rorqual/webui` reúne los compartidos `/lib/*`;
  `@rorqual/web-basic` y `@rorqual/web-a2ui` dependen de él y solo exportan `assets` y `version`,
  sin importar `@rorqual/harness` ni `@rorqual/launcher`.
- **Modo web en el lanzador:** el cableado HTTP común de `web-basic` y `web-a2ui` vive en
  `@rorqual/launcher`. Se retiran los addons opcionales de D312 (`discoverAddons`,
  `WEB_ADDON_SPECS`, `WebAddon`, `mergeModes`, `modeHints`).
- **Instalación global:** `@rorqual/harness-deno` y `@rorqual/harness-node` dependen directamente de
  los paquetes web (`@rorqual/harness` sigue libre de UI). Una sola orden global habilita
  `rorqual web-basic` y `rorqual web-a2ui` con `defaultProfile` (`dev` / `a2ui`) en los tres
  runtimes.
- **Home XDG (`D319`):** los usuarios nuevos arrancan ya en las raíces XDG sin migración posterior.

### En un `MINOR` posterior (`E5`, sobre el motor de P19)

- **Fuente:** `mod.js` + módulos + assets; imports de **tipos** de `@rorqual/harness` y
  `@rorqual/launcher`; valores por el contrato de runtime acotado (`create(runtime)`);
  `@rorqual/webui` como dependencia del cierre. No hay copia del harness dentro del artefacto.
- **Build:** resuelve `webui` y lo que haga falta, copia los assets, calcula el fingerprint del
  cierre y lo publica. No hay bundle de 59 KB del harness; el bundle del cliente es su propia UI.
- **Modo:** `create(runtime)` devuelve la `Composition`; `ports: ["serve"]`; `provides: ["http"]`;
  assets por `ctx.artifact`; sin puerto `assets`.
- **Activación y UX:** el cierre se instala en `<data>/rorqual` y la activación se resuelve sin
  degradar la experiencia de `0.2.0` (`rorqual web-basic` sin forzar `--profile` en cada arranque;
  ver pregunta abierta §8.11 sobre la circularidad de `defaultProfile` en `launcher/src/launch.ts`).
- **Instalación global:** el cierre vive en `<data>/rorqual`, el perfil en `<config>/rorqual`;
  cualquier CLI global lo ve en Deno, Node o Bun, sin `npx`, `bunx` ni `deno run`.

El bundle de 59 KB puede quedar como formato de compatibilidad de artefactos pequeños
(`format:
"bundle"`), pero no es el camino de los clientes web.

---

## 6. Compatibilidad, versiones y migración

- **`0.2.0` (`D317`–`D319`, cerradas).** Reemplaza D312: se retiran los addons opcionales
  directamente sin ventana de deprecación (no eran superficie pública para terceros), con aviso en
  `CHANGELOG.md` y `docs/versiones.md`. `@rorqual/webui` entra como paquete nuevo (generalizado en
  `D320` y recortado a primitivas mínimas en `D330`); el home XDG adopta `~/.rorqual` con aviso y
  ofrece migración explícita. El formato de sesión no cambia.
- **Post-`0.3.0` (`D332`–`D333`, cerradas).** Aditivo en `@rorqual/harness`: `build_extension` añade
  `entryPath`/`filePaths` y `buildId` de sesión, `try_extension` ofrece ensayo en seco y la tarjeta
  de aprobación adopta el camino A-1 (`needs`, `sourceDiff`, aviso explícito sin sandbox),
  deprecando los helpers del escaneo regex sin romper formatos persistentes.
- **Motor de paquetes (P19 — `E1`–`E3`, `E4` sobre cierre, `E6`, `E9`, amerita un `MINOR`).**
  Revisa D210, D223 y cierra P19: la identidad pasa al `fingerprint` del cierre y `link: "resolved"`
  (o el esquema decidido en [`paquetes-extensiones.md`](paquetes-extensiones.md)) cubre paquetes con
  dependencias. Un árbol simple sin dependencias sigue siendo un cierre de un árbol (si el
  `fingerprint` coincide con la raíz, la declaración y la aprobación se conservan).
- **Migración de clientes web (`E5`, amerita un `MINOR` posterior).** Migra `web-basic` y `web-a2ui`
  a cierres sobre el motor ya estable de P19, con transición documentada para usuarios previos.

---

## 7. Decisiones y secuencia de releases

Las decisiones de `0.2.0` (`D317`–`D319`), `@rorqual/webui` (`D320`, `D330`) y el núcleo de
autoría/aprobación A-1 (`D332`–`D333`) ya están cerradas en [`decisiones.md`](../decisiones.md). Las
propuestas restantes (`E1`–`E3`, `E5`–`E6`, `E9` y la parte de cierre de `E4`) se formalizan al abrir
cada corte en los `MINOR` correspondientes.

- **`D317` (cerrada, `0.2.0`).** Clientes web incluidos en los arneses CLI como paquetes puros de
  assets; retirada directa de los addons de D312 (`discoverAddons`, `WEB_ADDON_SPECS`, `WebAddon`,
  `mergeModes`, `modeHints`) y unificación del modo web en `@rorqual/launcher`.
- **`D318` (cerrada, `0.2.0`), `D320` (cerrada, `0.2.2`) y `D330` (cerrada, `0.3.0`).**
  `@rorqual/webui` como base compartida por capas, recortada finalmente a primitivas mínimas,
  sistema de diseño/temas v2, cliente headless y Markdown opt-in ([`webui.md`](webui.md)).
- **`D319` (cerrada, `0.2.0`, formaliza E8).** Raíces XDG Base Directory con `RORQUAL_HOME` como
  override, adopción de `~/.rorqual` con aviso y migración explícita.
- **`D332` (cerrada, post-`0.3.0`, núcleo de E7).** Flujo de autoría sobre `ctx.fs` (`entryPath` /
  `filePaths`), caché de sesión (`buildId`), `try_extension` y diagnóstico de nivel único.
- **`D333` (cerrada, post-`0.3.0`, redefine E4 por A-1).** Retiro del análisis regex de capacidades
  (`P59` retirada), tarjeta con `needs` y `sourceDiff` y aviso explícito de ejecución in-process sin
  sandbox.

**E1 · La unidad de identidad es el cierre, no el árbol.** La aprobación cubre `id@fingerprint`; el
store guarda árboles + lockfile + contrato de runtime; la recolección recorre cierres.

**E2 · Paquetes con módulos y dependencias resueltas en autoría.** La fuente puede tener imports
relativos y dependencias; el build produce el cierre; el install no resuelve ni sale a la red.

**E3 · El runtime se inyecta como contrato acotado, no se importa.** La entrada exporta una fábrica
`create(runtime)`; el artefacto solo importa tipos; el contrato es versionado y de alto nivel (no
expone 20 internos crudos del carrier). Alternativa: módulos provistos con cargador por runtime. Se
descarta la copia bundleada.

**E4 · La tarjeta muestra el cierre y el contrato de runtime (redefinida por `D333`).** La parte de
análisis estático y el cierre de `ctx.get` como «contención» quedaron descartados en `D333` (camino
A-1; contención real en `P28`). Para paquetes y cierres, E4 se limita a mostrar en la tarjeta el
cierre (`id@fingerprint`, árboles, lockfile) y el contrato de runtime acotado (`E3`), destacando las
claves con autoridad.

**E5 · Los clientes web migran a paquetes de cierre de modo (`MINOR` posterior).** Sobre el motor de
P19, `web-basic` y `web-a2ui` pasan a cierres sin degradar la UX de `rorqual web-basic` lograda en
`0.2.0`.

**E6 · Assets en el cierre y `ctx.artifact` en modos.** El modo lee sus archivos del árbol y monta
sus rutas; se retiran el puerto `assets`, `createAssetHandler` y la tabla `WebAsset` del arnés.

**E7 · Bucle de autoría sobre cierres (núcleo cerrado en `D332`).** `entryPath`, `buildId`,
`try_extension` y `ctx.log` ya existen para artefactos de archivo único; queda extender `build` a
cierres multi-archivo y dependencias en `P19`.

**E8 · XDG con home heredado adoptado.** Formalizada y cerrada como **`D319`** (`0.2.0`).

**E9 · Fetch y install separados, aprobación sobre el cierre.** El registro se consulta en `fetch`;
el install verifica y escribe con aprobación. Si se unifican en un comando de CLI, la tarjeta
muestra el cierre resuelto antes de escribir y la decisión registra la excepción.

Secuencia acordada por release y corte (≤ 5 decisiones por corte):

| Release           | Corte | Contenido / Decisiones                                                                                                                                                     |
| ----------------- | ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `0.2.0`           | 1     | `D317` (cerrada) — retirar addons, modo web en `launcher`, web puro de assets incluido en CLI                                                                              |
| `0.2.0`           | 2     | `D318` (cerrada) — `@rorqual/webui` compartido, fin de la copia `/lib/*`                                                                                                   |
| `0.2.0`           | 3     | `D319` / E8 (cerrada) — XDG + guías de usuario (`docs/uso*.md`, `docs/versiones.md`) y smoke global                                                                        |
| `0.2.2` / `0.3.0` | —     | `D320`, `D330` (cerradas) — `@rorqual/webui` en capas con subpaths tipados y recorte a primitivas mínimas                                                                  |
| post-`0.3.0`      | 4     | `D332`, `D333` (cerradas) — núcleo de E7 (workspace, `buildId`, `try_extension`, `ctx.log`) y camino A-1 (`needs`, `sourceDiff`, sin regex)                                |
| `MINOR` (P19)     | 5     | E1, E2, E9, E4 (tarjeta de cierre) y extensión de E7 — cierres, lockfile, store + GC, `fetch` e `install` separados ([`paquetes-extensiones.md`](paquetes-extensiones.md)) |
| `MINOR` (P19)     | 6     | E3, E6 — contrato `create(runtime)` acotado + `ctx.artifact` en modos                                                                                                      |
| `MINOR` posterior | 7     | E5 — migración de `web-basic` y `web-a2ui` a cierres + UX de activación sin fricción                                                                                       |

---

## 8. Preguntas abiertas

1. **Contrato de runtime (E3, `MINOR` P19).** Se recomienda fábrica con contrato inyectado (B)
   frente a cargador por runtime (A). Falta cerrar la superficie mínima exacta de `runtime`
   (errores, helpers de modo web, utilidades estables) sin exponer internos del carrier.
2. **Cierre (E1, `MINOR` P19).** ¿Cómo se serializa (manifiesto JSON + árboles, o un archivo de
   cierre)? ¿Qué tope total tiene? Se recomienda incluir la versión/rango del contrato de runtime en
   el `fingerprint`. (Ver también `PK1`–`PK5` en [`paquetes-extensiones.md`](paquetes-extensiones.md).)
3. **`format`/`link` (E2, `MINOR` P19).** ¿Un cierre de paquete es `format: "bundle"`,
   `format: "tree"` o un valor nuevo? ¿`link: "resolved"` cubre el paquete o solo la resolución de
   dependencias?
4. **Fetch (E9, `MINOR` P19).** Mantener `fetch` e `install` separados en el contrato; decidir si el
   CLI ofrece un atajo que haga `fetch` → tarjeta del cierre resuelto → `install` sin romper §6.5.
5. **Visibilidad del cierre y claves con autoridad (E4, `MINOR` P19).** Tras `D333` (camino A-1, sin
   escaneo regex ni cierre de `ctx.get` como contención), queda definir cómo presentar en la tarjeta
   el cierre, el lockfile, el contrato `create(runtime)` y las claves de autoridad (`approval`,
   `prompt`, `session`).
6. **Multi-montaje (B).** Un modo web no lo necesita (y el backend A2UI vive en `launcher/`), pero
   una integración con daemon y tools sí. Queda fuera de esta hoja de ruta (`D332` cerró el
   diagnóstico de nivel único).
7. **Atomicidad (C).** **Resuelta en `0.1.0`** por
   [`plan-extensiones-0.1.0.md`](../archive/plan-extensiones-0.1.0.md) (C1–C5: el plan irresoluble
   se rechaza antes de escribir). Solo queda la carrera entre procesos (**P58**).
8. **Compatibilidad.** Los addons de `0.1.x` se retiraron en `0.2.0` (`D317`); al adoptar paquetes
   en `P19` queda verificar que los artefactos simples existentes conserven compatibilidad como
   cierres de un solo árbol.
9. **Assets binarios.** ¿Entran con `format: "tree"`/`wasm` (P28) o el cliente web se queda en
   texto?
10. **Windows y macOS (D319, `0.2.0`).** Validar con smoke las raíces `%APPDATA%`/`%LOCALAPPDATA%` y
    defectos XDG.
11. **UX de activación de cierres de modo (E5, `MINOR` posterior).** Hoy un modo de perfil no puede
    declarar `defaultProfile` (circularidad en `launcher/src/launch.ts`). Antes de migrar
    `web-basic` y `web-a2ui` en ese `MINOR`, hay que decidir cómo conservar la comodidad de
    `rorqual web-basic` sin exigir `--profile` en cada arranque (p. ej. perfil por defecto del home
    o cierres preinstalados).

---

## 9. Deuda que este cambio toca

- **P19 · Paquetes, lockfile y cierre.** Deja de ser deuda lejana: es el camino
  ([`paquetes-extensiones.md`](paquetes-extensiones.md)). Condición de cierre: un paquete con
  dependencias se instala desde un cierre resuelto, la aprobación cubre el fingerprint y la
  recolección lo respeta.
- **P28 · Contención y artefactos binarios.** Aislamiento real in-process (WASM) y soporte binario.
  No entra en el primer corte.
- **`@rorqual/webui`.** La copia de `/lib/*` y de `themes.css` quedó cerrada en `D318`, `D320`
  generalizó el paquete en capas ortogonales con subpaths tipados y `D330` lo recortó a primitivas
  mínimas ([`webui.md`](webui.md)). Queda pendiente integrarlo como dependencia de cierre en un
  `MINOR` posterior.
- **Autoridad y tarjeta.** `D333` cerró el eje A para artefactos simples (camino A-1, `P59`
  retirada); queda extender la tarjeta para mostrar cierres y contrato `create(runtime)` en `P19`.
- **Firma y procedencia.** El checksum verifica integridad, no autoría. Condición de cierre:
  procedencia verificable de extremo a extremo.
- **Bucle de autoría.** `D332` cerró `entryPath`, `buildId`, `try_extension` y `ctx.log` para
  artefactos de archivo único; queda extender `build` a cierres multi-archivo en `P19`.

---

## 10. Evidencia de esta revisión (2026-12-09)

Las pruebas se hicieron en prefijos aislados bajo `.scratch/`, con `DENO_DIR`, `npm_config_cache`,
`BUN_INSTALL` y `BUN_INSTALL_CACHE_DIR` dentro del workspace; no tocan el home real.

### 10.1 Bundle del modo

```text
esbuild web/basic/src/mode.ts --bundle --format=esm --platform=neutral --minify \
  --alias:@rorqual/harness=./rorqual/dist/mod.js \
  --alias:@rorqual/launcher=./launcher/dist/mod.js \
  --alias:@rorqual/stroma=./stroma/packages/core/dist/mod.js
```

Resultado: **59,2 KB**, sin imports, con `crypto`, `Response`, `AbortController` y `fetch` como
globals. El árbol de assets son 23 archivos y 242.754 bytes; `mod.js` 60.645 bytes. Cabe en los
topes actuales, pero no resuelve la identidad ni el desarrollo.

### 10.2 La limitación medida: identidad de clase

```js
const host = await import("./launcher/dist/src/errors.js")
const m = await import("./.scratch/artifact-probe/mod.js")
try {
  m.mode.validate({ anonymous: true, hostname: "0.0.0.0" }, { token: "x" })
} catch (e) {
  console.log(e.constructor.name, e instanceof host.LauncherError) // LauncherError false
}
```

El error del bundle es `LauncherError` por nombre, pero **no** es la clase del host. Cualquier
`instanceof` en el lanzador o en el harness falla; el error se degrada a interno. Es la razón por la
que «bundlear todo» no es una solución de fondo.

### 10.3 Instalación global

1. **Deno sin addon.** `deno install -g -n rorqual --root … jsr:@rorqual/harness-deno@0.1.1/bin`
   genera un config `{"workspace": []}`; `rorqual --version` falla con
   `Import "@rorqual/web-basic" not a dependency`.
2. **Deno con `imports: {}`.** El CLI arranca y lista el addon como `(no instalado: deno add …)`.
3. **Deno con el import map del addon.** El lanzador copia el mapa y el addon se descubre.
4. **npm global.** El cierre del CLI queda en `harness-node/node_modules`; el addon no ve
   `@rorqual/harness` y falla al importar.
5. **npm con dependencias reales.** Un `web-basic` simulado con `dependencies` instala su cierre
   bajo `web-basic/node_modules` y el modo se descubre, **pero duplica `@rorqual/launcher`**
   respecto al de `harness-node/node_modules`, reproduciendo el fallo
   `instanceof LauncherError === false` de §10.2. Por eso se descarta como arreglo de D312.
6. **Bun global.** Árbol compartido; funciona sin cambios.

### 10.4 Otras mediciones

- **Node ESM.** Importar `mod.js` sin `package.json` emite `MODULE_TYPELESS_PACKAGE_JSON`; con
  `{"type":"module"}` en el directorio, no.
- **Permisos de Deno.** `deno install -g --allow-read=/tmp …` genera
  `deno run --allow-read=/tmp --config …`; los flags de instalación fijan los permisos. La guía debe
  dar las raíces XDG, no `~/.rorqual`.
- **JSR.** `https://jsr.io/@rorqual/web-basic/0.1.1_meta.json` publica `manifest` con tamaño y
  checksum por archivo; los archivos se sirven en `https://jsr.io/@rorqual/web-basic/0.1.1/<ruta>`.
  Es una fuente viable para el `fetch` del cierre.

---

## 11. Lo que no se hace en este documento

- No se implementa nada; el estudio no toca código.
- No se comprime un cliente web a un `mod.js` de 256 KB como solución de fondo.
- No se bundlea una copia del harness: rompe la identidad.
- No se resuelve al cargar; la resolución es de autoría.
- No se aprueba un árbol suelto cuando hay cierre: se aprueba el cierre.
- No se migran datos de usuario en silencio.
- No se rediseña el kernel de Stroma ni se resuelve el multi-montaje (B) en este cambio.
- No se convierte `@rorqual/webui` en requisito del primer corte; es deuda que el cierre hace
  tratable.

---

## 12. Relación con los documentos vigentes

- [`modelo-extensiones.md`](../modelo-extensiones.md) fija el modelo vigente; este documento propone
  la evolución que un modo web exige y no la contradice en lo que ya funciona (aprobación, plan,
  cierre, ámbitos).
- [`extensiones-en-escala.md`](../archive/extensiones-en-escala.md) §6 fija el camino a paquetes;
  este documento lo adopta y añade la pieza que faltaba: el contrato de runtime.
- [`web-paquetes.md`](../web-paquetes.md) describe D312; el descubrimiento de addons se reemplaza,
  el empaquetado de assets y modos se conserva como cierre.
- [`instalacion-global.md`](../archive/instalacion-global.md) registra la limitación actual; la
  salida no es arreglar cada gestor, es instalar el cierre en el home.
- [`distribucion.md`](../distribucion.md) fija JSR + npm; el fetch puede usar JSR y el install no
  depende del registro.
