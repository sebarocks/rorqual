# Paquetes de los clientes web — diseño decidido

| Campo        | Valor                                                                                                                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Vigente en 0.1.1 (D312); reemplazo aceptado para 0.2.0 por D317 y D318.**                                                                                                                                     |
| Origen       | Revisión de publicación: los assets de `web/basic` y `web/a2ui` vivían fuera de los paquetes de los arneses y no se publicaban.                                                                             |
| Ámbito       | Empaquetado de los dos clientes, sus modos, sus assets, el catálogo de rutas, el handler HTTP, el descubrimiento por el arnés y la deuda `webui`. No cambia la UI ni el protocolo.                          |
| Decisiones   | **D312** (implementada en 0.1.1); **D317** y **D318** (aceptadas para 0.2.0: retiran los addons y extraen `@rorqual/webui`). Preguntas W1–W4 resueltas en §12.                                              |
| Documentos   | [`distribucion.md`](distribucion.md), [`sdk.md`](mejoras/sdk.md), [`decisiones.md`](decisiones.md), [`../platforms/README.md`](../platforms/README.md), [`../docs/plataformas.md`](../docs/plataformas.md). |
| Verificación | `deno publish --dry-run` y `npm pack` de los dos paquetes con sus assets; `--list-modes` con y sin addons; smokes de los tres runtimes; `deno task verify` en 0.                                            |

Los clientes web dejan de ser parte del CLI. Pasan a ser **paquetes opcionales de modo y assets**:
`@rorqual/web-basic` y `@rorqual/web-a2ui`. El arnés los descubre al arrancar y, si están
instalados, añade su comando. Los assets compartidos se duplican por ahora; `@rorqual/webui` será el
paquete que los unifique y esa duplicación queda como deuda.

---

## 1. El problema

Antes de D312 los clientes web no eran paquetes: eran carpetas que los arneses leían desde fuera de
su propio paquete. Eso funcionaba en el repositorio, pero no al publicar.

- [`hosts/deno/src/assets.ts`](../hosts/deno/src/assets.ts) importaba `../../../web/basic/...` y
  `../../../web/a2ui/...` con `type: "text"`.
- [`hosts/bun/src/assets.ts`](../hosts/bun/src/assets.ts) hacía lo mismo.
- [`hosts/node/src/assets.ts`](../hosts/node/src/assets.ts) leía `../../../web/` del disco.

`deno publish` solo incluye archivos dentro del paquete. El dry-run de `hosts/deno` termina en 0,
pero su lista de archivos no incluye `web/`: el paquete publicado arrancaría y fallaría al servir el
cliente.

El catálogo de rutas y el handler también vivían fuera: `hosts/shared/assets.ts` declaraba
`ASSET_ENTRIES`, `assetHandler` y la CSP. Ese archivo no pertenecía a ningún paquete y se eliminó.

Además, el modo `web-basic` y el modo `web-a2ui` vivían en `defaultModes()` del lanzador, así que el
CLI siempre los anunciaba aunque los assets no estuvieran. Esa es la parte que D312 cambia.

## 2. La decisión

1. **Dos paquetes opcionales.** `@rorqual/web-basic` y `@rorqual/web-a2ui` se publican en JSR y npm.
   Cada uno contiene su modo, sus assets y una copia de los compartidos `/lib/*`.
2. **El arnés los descubre.** `harness-deno` y `harness-node` no dependen de ellos. Al arrancar
   intentan importarlos; si están, registran su modo y su tabla de assets. Si no, el CLI sigue sin
   ese comando.
3. **Instalar es decidir.** `npm install @rorqual/web-basic` (o `deno add jsr:@rorqual/web-basic`)
   añade `web-basic` al `--help` y a `--list-modes`. Sin el paquete, el comando no existe.
4. **Duplicación temporal.** `web-a2ui` incluye su copia de la porción de `/lib/*` que importa para
   poder funcionar solo. Si los dos están instalados, el arnés comprueba que las copias coinciden;
   si difieren, falla cerrado. `@rorqual/webui` será el paquete de los compartidos y eliminará la
   copia.
5. **El CLI base se publica antes.** Los arneses no dependen de los web; P10.6 no queda bloqueado
   por los assets. Los web se publican después, como add-ons.
6. **El handler es genérico y vive en `@rorqual/harness`.** Los paquetes solo declaran datos
   (`WebAsset[]`); el arnés compone la tabla y sirve la respuesta con la CSP. Así `web-a2ui` no
   depende de `web-basic`, que habría instalado los dos modos al instalar uno.

## 3. Cómo se comporta el CLI

| Instalación                                | `rorqual --help`                                   | `rorqual web-basic` |
| ------------------------------------------ | -------------------------------------------------- | ------------------- |
| Solo `@rorqual/harness-node`               | `repl`, `serve`, `ask`, `acp`, `profile`, `config` | No                  |
| + `@rorqual/web-basic`                     | añade `web-basic`                                  | Sí                  |
| + `@rorqual/web-a2ui`                      | añade `web-a2ui`                                   | Sí                  |
| Ambos                                      | los dos                                            | los dos             |
| Deno sin `deno add jsr:@rorqual/web-basic` | sin `web-basic`                                    | No                  |
| Deno con el `deno add`                     | añade `web-basic`                                  | Sí                  |

`--list-modes` muestra solo lo instalado y añade una pista cuando falta una UI:

```text
web-basic  (no instalado: deno add jsr:@rorqual/web-basic)
```

La pista no promete que el paquete funcione; solo dice cómo instalarlo. El `bin` de cada runtime
elige el gestor: `deno add jsr:@rorqual/web-basic`, `npm install @rorqual/web-basic` o
`bun add @rorqual/web-basic`. En el repositorio los dos paquetes son miembros del workspace, así que
`deno task rorqual web-basic` sigue funcionando sin instalar nada.

## 4. Los paquetes

### `@rorqual/web-basic`

Contiene:

- `index.html`, `styles.css`, `themes.css`, `themes.js`, `theme.js`, `app.js`;
- `lib/` completo: `api.js`, `sse.js`, `approval.js`, `confirm.js`, `run-state.js`, `markdown.js`,
  `model-catalog.js`, `settings-tabs.js`, `settings-window.css`, `provider-settings.css`,
  `execution-modes.js`, `streaming.js`, `tool-result.js`, `transcript.js`,
  `lib/vendor/marked.esm.js` y su procedencia;
- el modo `web-basic` en `src/mode.ts` (la composición que vivía en `launcher/src/modes/`);
- `src/assets.generated.ts`, el mapa generado, y `src/assets.ts`, que lo tipa;
- `deno.json` (con `imports` `jsr:` de `@rorqual/harness` y `@rorqual/launcher`) y `package.json`.

Exporta:

```ts
export const mode: Composition<LauncherPorts>
export const assets: readonly WebAsset[]
export const version: string
```

### `@rorqual/web-a2ui`

Contiene:

- `index.html`, `styles.css`, `themes.css`, `app.js`, `fixture.js`;
- `lib/trajectory.js`, `lib/calls.js`;
- `lib/a2ui/catalog.js`, `binding.js`, `functions.js`, `protocol.js`, `renderer.js`, `surface.js`,
  `snapshot.js`, `tree.js`;
- **su propia copia de la porción compartida de `/lib/*`** (la duplicación temporal): `api.js`,
  `approval.js`, `execution-modes.js`, `markdown.js`, `model-catalog.js`, `provider-settings.css`,
  `settings-tabs.js`, `settings-window.css`, `run-state.js`, `sse.js`, `streaming.js` y
  `vendor/marked.esm.js` con su licencia;
- el modo `web-a2ui` en `src/mode.ts`;
- su mapa generado, sus manifiestos y su `LICENSE`.

La copia no es todo `web/basic/lib`: `confirm.js`, `tool-result.js` y `transcript.js` no los usa su
shell. La prueba de assets comprueba que cada `/lib/*` que importa está en la tabla.

Exporta lo mismo que `web-basic`, con sus rutas y su modo.

### `@rorqual/webui` (futuro, deuda)

Será el paquete de los compartidos `/lib/*`. `web-basic` y `web-a2ui` dependerán de él y dejarán de
duplicar. El arnés servirá esos assets una sola vez. Añade un paquete y dos publicaciones: el mapa
pasa de 12/19 a 13/21. La condición de cierre de la deuda es que ninguno de los dos clientes tenga
una copia propia de `/lib/*` y que el arnés sirva una sola tabla compartida.

## 5. Descubrimiento y conflictos

### npm y Bun

- `@rorqual/web-basic` y `@rorqual/web-a2ui` serán **peer dependencies opcionales** de
  `@rorqual/harness-node` cuando exista su `package.json`. No se instalan solos y no avisan si
  faltan.
- El `bin` resuelve e importa `@rorqual/web-basic` y `@rorqual/web-a2ui` antes de lanzar
  (`discoverAddons`). Si el paquete está, registra su modo y sus assets; si no, sigue y apunta la
  pista.
- La **resolución** distingue los casos: si el especificador no resuelve, el paquete no está; si
  resuelve y el import falla, el paquete está roto y el arranque falla. Así un error interno no se
  confunde con una ausencia.
- Un paquete instalado pero incompatible (versión distinta a la del arnés) **no se ignora**: falla
  con un mensaje que nombra las dos versiones.
- Un paquete instalado con un error de importación tampoco se ignora: el arranque falla.

### Deno y JSR

- Los paquetes web **sí se publican en JSR**. La limitación no es la publicación: es que JSR/Deno no
  tiene una dependencia opcional de primera clase como el peer opcional de npm.
- El usuario tiene que `deno add jsr:@rorqual/web-basic`; eso lo deja en su import map. El arnés
  intenta el import dinámico; si no está, sigue sin el modo.
- Si el paquete está en el import map pero la versión no coincide, falla cerrado.
- La documentación de Deno tiene que decir explícitamente que el CLI base no trae UI.

### Colisiones de `/lib/*`

Si los dos paquetes están instalados, los dos declaran rutas `/lib/*`:

- si los cuerpos son idénticos, el arnés sirve una sola copia;
- si difieren, falla cerrado con la ruta, los dos paquetes y una instrucción: «las copias de
  `web-basic` y `web-a2ui` de `/lib/x` difieren; hasta que exista `@rorqual/webui`, reinstala la
  misma versión de los dos».
- El arnés no elige una copia en silencio: la divergencia es un error de configuración.

## 6. Assets y generación

Los archivos del cliente son la fuente. Cada paquete publica un mapa generado en TypeScript:

```ts
export interface WebAsset {
  readonly route: string
  readonly file: string
  readonly contentType: string
  readonly body: string
}
```

- `tools/generate-web-assets.ts` lee `web/basic` y `web/a2ui` y escribe `assets.generated.ts` en
  cada paquete. También copia la porción compartida de `/lib/*`, la procedencia de `marked` dentro
  de `web/a2ui` y el núcleo A2UI (`binding`, `catalog`, `protocol`, `surface`, `snapshot`, `tree`) a
  `launcher/src/a2ui/lib/a2ui/`.
- El generado se commitea, se excluye de `deno fmt` y `deno lint` como `web/basic/lib/vendor/`, y
  tiene una prueba de paridad contra los archivos.
- `WebAsset`, `mergeWebAssets` y `createWebAssetHandler` viven en `@rorqual/harness`
  ([`../rorqual/src/web-assets.ts`](../rorqual/src/web-assets.ts)): son genéricos y no conocen
  ningún cliente. Los paquetes solo declaran datos.
- El arnés no lee `web/` del disco ni usa `type: "text"` para assets. `hosts/*/src/assets.ts`
  compone las tablas de los addons y el handler responde con la CSP.
- El paquete publica el TS; el build JS y `.d.ts` de npm es la deuda de §15.

## 7. Cambios en el repositorio

1. **Sacar los modos del lanzador.** Las composiciones se mudaron a `web/basic/src/mode.ts` y
   `web/a2ui/src/mode.ts`; `defaultModes()` declara solo `acp`, `ask`, `config`, `profile`, `repl` y
   `serve`. El lanzador no importa los paquetes web.
2. **`createNodeHarness`/`createDenoHarness` aceptan `addons`.** Fusionan `defaultModes()` con los
   modos descubiertos (`mergeModes`) y componen la tabla de assets (`mergeWebAssets`). Fallan si hay
   un nombre duplicado o una ruta con cuerpos distintos.
3. **El `bin` descubre antes de lanzar.** Los tres bins usan `discoverAddons` con `WEB_ADDON_SPECS`;
   si no están, el CLI arranca sin UI y pasa `modeHints` a `launch`.
4. **Manifiestos.** `web/basic/deno.json` y `web/a2ui/deno.json` con `name`, `version`, `exports`,
   `license`, `publish.exclude` e `imports` `jsr:` de harness y launcher; `package.json` para npm
   con `exports`, `files`, `license`, `repository` y `engines`. Añadidos al `workspace` y a
   `check:version`.
5. **Catálogo y handler.** `ASSET_ENTRIES` se partió en las tablas de los dos paquetes;
   `mergeWebAssets` y `createWebAssetHandler` viven en `@rorqual/harness` y la CSP se conservó.
   `hosts/shared/assets.ts` se eliminó.
6. **Arneses.** `hosts/deno`, `hosts/node` y `hosts/bun` dejaron de importar `web/` y de leer el
   disco; usan los addons descubiertos. El puerto `assets` solo existe si hay addons.
7. **Tests.** `web/tests/assets.test.ts` cubre composición, conflicto, CSP y paridad contra los
   archivos; `launcher/tests/addons.test.ts` cubre ausencia, versión, import roto y la pista; el
   contrato de los tres arneses comprueba el registro base sin web y con web.
8. **Release.** El CLI base se publica antes; los web después, como opcionales. Dos paquetes y
   cuatro publicaciones más; `webui` añadirá uno y dos.

## 8. Mapa

| Escenario                               | Paquetes | Publicaciones |
| --------------------------------------- | -------: | ------------: |
| Base, sin UI                            |       10 |            15 |
| Con `web-basic` y `web-a2ui` opcionales |       12 |            19 |
| Con `webui` (futuro)                    |       13 |            21 |

`harness-deno` y `harness-node` no dependen de los web; los web dependen de `@rorqual/harness` y
`@rorqual/launcher` para definir su modo. El CLI base se puede publicar antes de que existan los
web.

## 9. Implementación

### Fase 1 — Paquetes y modos (hecha)

- `web/basic/deno.json`, `web/a2ui/deno.json`, sus `package.json`, `LICENSE` y `mod.ts`.
- Las composiciones viven en `web/basic/src/mode.ts` y `web/a2ui/src/mode.ts`.
- `defaultModes()` ya no los incluye y el lanzador no importa los paquetes.
- Criterio cumplido: los paquetes existen; el lanzador no los importa.

### Fase 2 — Assets y generador (hecha)

- `assets.generated.ts` generado en los dos paquetes; `tools/generate-web-assets.ts` y
  `deno task generate:web`.
- Tablas separadas y handler en `@rorqual/harness`; `hosts/shared/assets.ts` eliminado.
- Criterio cumplido: los tests de assets pasan sin `hosts/shared`.

### Fase 3 — Descubrimiento (hecha)

- `addons` en `createXHarness`; `discoverAddons` en los tres `bin`; `modeHints` en `launch`.
- `--help`/`--list-modes` muestran lo instalado y la pista.
- Criterio cumplido: con y sin UI; versión incompatible falla; `/lib/*` divergente falla.

### Fase 4 — Arneses y publicación (hecha en el repositorio)

- Los tres `src/assets.ts` componen los addons.
- `deno publish --dry-run` y `npm pack` de los dos web: assets dentro y sin tests.
- `/` y `/a2ui` responden 200 en un arranque real de los dos modos.
- **Pendiente fuera de D312:** la instalación limpia desde los registros, el build npm y la
  publicación del arnés base (§15).

## 10. Criterios de aceptación

| Criterio                                                                       | Estado                                                                |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| Los dos paquetes contienen todos sus assets; no hay imports fuera              | Cumplido: dry-run y `npm pack` listan los assets dentro.              |
| Instalar el paquete añade el modo; quitarlo lo retira                          | Cumplido en los tres `bin`; la detección distingue ausencia y rotura. |
| El CLI base arranca sin UI y `--list-modes` explica cómo instalar la que falta | Cumplido con `modeHints`; el repositorio siempre tiene los dos.       |
| Una versión incompatible falla con un mensaje claro                            | Cumplido y cubierto en `launcher/tests/addons.test.ts`.               |
| Dos copias de `/lib/*` iguales se sirven una vez; distintas fallan             | Cumplido con `mergeWebAssets` y su prueba.                            |
| El arnés no lee `web/` del disco ni usa `type: "text"` para assets             | Cumplido: los tres `hosts/*/src/assets.ts` solo componen tablas.      |
| `/` y `/a2ui` cargan con la CSP actual                                         | Comprobado con los dos modos en un arranque real (200 y CSP).         |
| `deno task verify` en 0                                                        | Cumplido.                                                             |

## 11. Riesgos

- **Auto-descubrimiento implícito.** El CLI depende de lo instalado. `--list-modes` y los errores
  claros son obligatorios; sin eso, el usuario no sabe por qué falta un comando.
- **Deno/JSR sin peer opcional.** El usuario tiene que `deno add`; el arnés solo puede intentar. Hay
  que documentarlo y no prometer que el comando existe por defecto.
- **Duplicación de `/lib/*`.** Duplica tamaño y puede derivar. La comprobación de igualdad y la
  deuda `webui` son la mitigación.
- **Dos fuentes de modo.** Mover las composiciones de `launcher` a los paquetes toca tests y
  `defaultModes()`; hay que actualizar los que esperan siete modos.
- **Versión.** Un paquete web de otra versión puede romper el protocolo de assets. La comprobación
  de versión es obligatoria.
- **Arranque más lento.** El import dinámico suma latencia; se puede cachear, pero no debe cambiar
  `--help` si falla.

## 12. Preguntas abiertas

### W1 — ¿Mapa generado o archivos crudos? (resuelta: mapa generado)

Se eligió el **mapa generado**: `tools/generate-web-assets.ts` escribe `assets.generated.ts` en cada
paquete y una prueba de paridad lo compara con los archivos. Es uniforme en Deno, Node y Bun, evita
imports de texto y no necesita leer `web/` en tiempo de petición. El coste —generador y archivo
commiteado— queda acotado por la prueba y por `deno task generate:web`.

### W2 — ¿Dónde vive el handler HTTP? (resuelta: `@rorqual/harness`)

El handler y la CSP viven en `@rorqual/harness` (`src/web-assets.ts`) y son **genéricos**: reciben
la tabla, no conocen ningún cliente. La opción de `web-basic` se descartó porque `web-a2ui` tendría
que depender de él; instalarlo traería el otro paquete y el arnés descubriría los dos modos,
rompiendo «instalar es decidir». Un módulo compartido entre los dos tiene el mismo problema. El
handler no mezcla el agente: es el mismo tipo de pieza que `assetsUiComponent`, que ya vivía en el
harness.

### W3 — ¿Quién gana si los dos paquetes declaran `/lib/*`? (resuelta: fallo cerrado)

Si los cuerpos son idénticos, el arnés sirve una sola copia; si difieren, falla cerrado con la ruta,
los dos nombres y la instrucción de reinstalar la misma versión hasta que exista `@rorqual/webui`.
No hay preferencia fija: elegir una copia vieja en silencio es peor que no arrancar.

### W4 — ¿Versión y hash de los assets? (resuelta: misma versión y tag)

Los dos paquetes llevan la **misma versión y el mismo tag** que la familia. `check:version` compara
los 18 manifiestos, los `version` exportados y los `imports` `jsr:`; `discoverAddons` falla si el
paquete instalado declara otra versión. No hay hash en la ruta ni ETag: la CSP y el handler
responden `no-store`, así que la caché vieja no es el riesgo que justifique la complejidad; el
riesgo real es la divergencia de versión, y esa se comprueba al arrancar.

## 13. Relación con el SDK y la distribución

- El SDK embebido (`@rorqual/harness/agent`) no depende de estos paquetes; el agente no sirve UI.
- Los arneses `harness-deno` y `harness-node` son los que descubren los web; no los importan
  estáticamente. El `bin` es el único que resuelve e importa.
- El CLI base se puede publicar antes; los web son add-ons. Eso desbloquea P10.6 del bloqueo de
  assets.
- Con los dos web, el mapa es 12/19; con `webui`, 13/21. La deuda `webui` tiene su condición de
  cierre en §4.

## 14. Fuera de alcance

- Cambiar el diseño, el HTML, el CSS o el JavaScript de los clientes.
- Introducir un bundler en el navegador.
- Un servidor de assets separado o un CDN.
- Un cliente web remoto o un SDK de UI.
- Cambiar la CSP o el modelo de mismo origen (D179).
- Publicar los tests del cliente.

## 15. Lo que queda

- **Build npm.** `package.json` exporta el TS (`./mod.ts`) y `files` incluye los assets, pero no hay
  build de JS ni `.d.ts`. Es deuda de `distribucion.md` §4, no de D312. Hasta que exista, el
  artefacto npm no es ejecutable en Node (Node no aplica type stripping a `node_modules`); Bun y
  Deno sí leen el TS. El `deno publish` de los dos paquetes sí es válido.
- **Peer dependencies opcionales.** `@rorqual/harness-node` todavía no tiene `package.json`; cuando
  lo tenga, los dos web serán `peerDependencies` con `peerDependenciesMeta.optional`.
- **Dependencias npm.** Los `package.json` de los web no declaran `dependencies` de
  `@rorqual/harness`/`@rorqual/launcher`: Deno resolvería esos nombres como paquetes npm del
  workspace y el `deno task` fallaría. Se añaden con el build npm; el JSR ya las fija en `imports`.
- **`@rorqual/webui`.** Elimina la copia de `/lib/*` y la comprobación de cuerpos. Su condición de
  cierre está en §4.
- **Núcleo A2UI duplicado.** El lanzador monta la composición de sesión `a2ui` y su tool, y necesita
  el mismo binding, catálogo, protocolo, superficie, snapshot y árbol que el renderer. No puede
  importarlos de `@rorqual/web-a2ui` sin hacer que el CLI base dependa del addon, así que
  `launcher/src/a2ui/lib/a2ui/` tiene una copia generada y una prueba de paridad. Se unifica cuando
  exista un paquete de protocolo compartido (o con `webui`).
- **Imports fuera del paquete de los arneses.** `hosts/deno` y `hosts/node` todavía importan
  `hosts/shared/provider-deployment.ts` y `hosts/shared/llm-audit.ts` desde fuera de su paquete. No
  es parte de D312 (es glue de despliegue, no assets web), pero sigue bloqueando su publicación real
  y hay que resolverlo antes de P10.6.
- **Arnés con `--allow-slow-types`.** El `declare module "@rorqual/stroma"` de
  [`../rorqual/src/contracts.ts`](../rorqual/src/contracts.ts) hace que JSR rechace el paquete; el
  release lo publica con `--allow-slow-types` (dry-run en 0) y la deuda es encontrar una forma que
  JSR acepte. Sin el arnés publicado, los web no tienen consumidor.
