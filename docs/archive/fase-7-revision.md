> **Histórico.** Este documento describe la autoextensión de sesión, retirada por la Fase 14 (M16.1,
> D156/D162). Se conserva como registro de la decisión original; hoy la extensión es despliegue de
> perfil. Ver [`../fase-14-plan.md`](../fase-14-plan.md).

# Revisión de la Fase 7 — Autoextensión

Cierre de la Fase 7 del plan ([`stroma-rorqual.md`](../tesis-stroma-rorqual.md)), sobre la costura
multi-runtime cerrada en la rama `portabilidad`. La fase añade la capa que conecta “el agente
escribe código” con “el loader lo activa”: un puerto de almacenamiento por plataforma, un host por
sesión, tres tools y la persistencia del ciclo de vida. **No toca el núcleo de Stroma.**

## Metadatos

| Campo            | Valor                                                                               |
| ---------------- | ----------------------------------------------------------------------------------- |
| Fase             | 7 — Autoextensión                                                                   |
| Estado           | **Implementada.** D109–D114 cerradas; sin pendientes bloqueantes                    |
| Punto de partida | `6e31749` + plan [`fase-7-plan.md`](fase-7-plan.md)                                 |
| Decisiones       | D109–D114 (las seis recomendaciones del plan)                                       |
| Validación       | `deno task verify` · `deno task smoke:extension` · `deno lint` · `deno fmt --check` |
| Suites           | Deno **429** · Node **429** · plataforma Deno **18** · Node **19** · Bun **18**     |
| Smoke            | `smoke:extension`: 15 comprobaciones, store e importador reales                     |

## 1. Qué se implementó

### 7.1 — Puerto y stores

- **Contratos** en [`contracts.ts`](../../rorqual/src/contracts.ts): `ExtensionArtifact`,
  `ExtensionStore`, `ExtensionStoreFactory`, `ExtensionRecord`, `ExtensionInfo`, `Extensions`,
  `CreateComponentInput`, `CreateComponentResult`, `ExtensionState` y la key `extensions` del mapa
  `Services`.
- **Stores reales**:
  - [`platforms/deno/src/extensions.ts`](../../platforms/deno/src/extensions.ts) sobre `Deno.*`.
  - [`platforms/node/src/extensions.ts`](../../platforms/node/src/extensions.ts) sobre
    `node:fs/promises` y `pathToFileURL`.
  - [`platforms/bun/src/platform.ts`](../../platforms/bun/src/platform.ts) reexporta el de Node,
    como ya hacía con `fs`, sesiones y DNS.
- **Contrato de plataforma**: siete pruebas nuevas en
  [`tools/platform-contract/contract.ts`](../../tools/platform-contract/contract.ts) —escritura,
  importación real del `mod.js`, versiones con URLs distintas, idempotencia, traversal, retirada,
  índice y atomicidad—. Cada plataforma las registra con su runner y aporta
  `createExtensionStore(directory)`.

### 7.2 — Host

[`rorqual/src/capabilities/extensions.ts`](../../rorqual/src/capabilities/extensions.ts) publica
`extensionHostComponent({ store, importer?, maxExtensions?, now? })`:

- Lee el índice de la sesión y reproduce `install`/`remove` en orden.
- Verifica el hash de cada artefacto antes de importarlo; un archivo ausente o alterado se reporta
  como `failed` y **no se importa**.
- Monta un `Loader` derivado del contexto de la sesión; la vida del loader queda atada a la del
  host.
- Publica el servicio `extensions` con `install`, `remove` y `list`, y traduce el lifecycle de la
  fiber a `inactive`/`pending`/`loading`/`active`/`failed`, con `unresolved`, `tools` y `errors`.
- Serializa las mutaciones: dos instalaciones concurrentes no intercalan el índice ni el loader.

La validación de portabilidad vive en
[`extension-source.ts`](../../rorqual/src/capabilities/extension-source.ts): id, purpose, listas de
dependencias, tamaño, UTF-8, NUL y el lint de imports/globals.

### 7.3 — Tools y aprobación

| Tool               | Entrada                                        | Comportamiento                                          |
| ------------------ | ---------------------------------------------- | ------------------------------------------------------- |
| `create_component` | `id`, `purpose`, `inject`, `provide`, `source` | Valida, pide aprobación, escribe, reconcilia y reporta. |
| `remove_component` | `id`                                           | Descarga la fiber y anota la baja.                      |
| `list_components`  | —                                              | Estado, tools y dependencias sin resolver.              |

`create_component` declara **siempre** `kind: "extension.install"` con un preview del source de 8
KiB. La política de la sesión decide `allow`/`deny`/`ask`; por defecto `ask`. Sin `approval`
montado, el seam de tools falla cerrado con `PERMISSION_DENIED`.

Eventos nuevos del harness: `extension.installed`, `extension.removed` y `extension.failed`. El
cliente web los ignora sin romperse; el transcript sigue siendo la fuente del contenido.

### 7.4 — Ciclo de vida

- Índice en `<sessionId>/index.jsonl`, fuera del `.jsonl` del transcript.
- Reproducción tolerante: una línea inválida se reporta y se salta; una instalación sin archivo se
  reporta como `failed`; la sesión sigue.
- El registro se escribe con la **configuración comprometida**; una instalación fallida no se
  reintenta al reabrir.
- `extensionCleanupComponent({ store })` escucha `session.deleted` y barre al montar los directorios
  de sesiones que ya no existen (cubre una caída a mitad de borrado).
- Límite de 16 extensiones por sesión.

## 2. Flujo de una instalación

```text
1. El agente llama a create_component.
2. El clasificador declara extension.install con el source.
3. La política decide: allow / deny / ask (por defecto ask).
4. Con allowed, install valida, calcula el hash y escribe <id>/<hash>/mod.js.
5. El loader importa y reconcilia; la fiber registra su tool.
6. El resultado vuelve con estado, tools y unresolved.
7. El turno siguiente ya lista la tool nueva.
8. remove_component descarga la fiber y anota el remove.
```

## 3. Decisiones cerradas

- **D109 · `mod.js`.** JavaScript ESM corre sin flags ni transpilador en Deno, Node 24/26 y Bun. No
  hay validación de sintaxis erasable porque no hay TypeScript generado; los tipos van en JSDoc.
- **D110 · Por sesión con índice append-only.** Cada sesión tiene su store, su índice y su loader;
  una extensión no cambia las tools de otra. La restauración al reabrir es la del índice.
- **D111 · Aprobación obligatoria.** La tool declara `extension.install` siempre y la política por
  defecto es `ask`. Se actualizó la frase de alcance de
  [`stroma-rorqual.md`](../tesis-stroma-rorqual.md) que daba el gating por fuera del MVP: sigue
  fuera del **runtime de Stroma**, no de Rorqual.
- **D112 · Validación de portabilidad.** Se rechazan imports de runtime y globals de host. Es un
  lint, no un sandbox: el código corre in-process y la barrera real es la aprobación.
- **D113 · Versión por contenido.** SHA-256 corto (16 hex) y path versionado, nunca `?v=`: Bun
  reutiliza el módulo si solo cambia el query string.
- **D114 · Workers fuera.** El puerto queda preparado para un registro futuro; no se implementa un
  host de Workers.

## 4. Verificación

```bash
deno task verify            # check + no-host + Deno + Node + las tres plataformas
deno task smoke:extension   # flujo completo en Deno con store e importador reales
deno lint
deno fmt --check
```

| Suite                 | Antes | Ahora |
| --------------------- | ----- | ----- |
| `deno task test`      | 408   | 429   |
| `deno task test:node` | 408   | 429   |
| `test:platform:deno`  | 11    | 18    |
| `test:platform:node`  | 12    | 19    |
| `test:platform:bun`   | 11    | 18    |
| `smoke:extension`     | —     | 15 ok |

El smoke de Deno recorre instalar → usar la tool en el turno siguiente → retirar → reinstalar →
reabrir → restaurar → borrar la sesión y comprobar que el directorio desaparece.

## 5. Hallazgos de la implementación

Ninguno es un defecto de la costura; son límites o decisiones que quedan documentados.

- **H1 · El host necesita `inject: ["tools"]`.** `ctx.tools.list()` es acceso mediado: sin declarar
  la key, Stroma lanza `UNDECLARED_ACCESS`. Se detectó al ejecutar las pruebas y se corrigió en el
  componente. Es la misma regla que el resto de las capacidades.
- **H2 · El error de importación envolvía la causa.** `importComponent` conserva el fallo real como
  `cause`; el host ahora incluye `cause.message` al reportar. Sin eso el modelo solo veía la URL.
- **H3 · Una versión fallida deja un archivo huérfano cuando había una anterior.** El puerto retira
  versiones por componente (`removeModule(id)`), no una sola; borrar el directorio del id destruiría
  la versión que sigue activa. El índice no la menciona y la limpieza de la sesión la recoge. Queda
  como **P11.1**.
- **H4 · `ExtensionInfo.tools` es una heurística de lectura.** Se atribuye por diferencia del
  registro antes/después de cada reconciliación, más la extensión que pasó a `ACTIVE`. Una extensión
  restaurada que se activa cuando aparece un servicio montado después del host puede quedar activa
  con `tools` vacío hasta la siguiente operación. Queda como **P11.2**.
- **H5 · La aprobación vive en el seam de la tool, no en el servicio.** Es una decisión consciente
  del MVP: una sola tarjeta, atribuida a `create_component`, y `PERMISSION_DENIED` limpio sin
  `approval`. `shell` y `web` autorizan en el servicio para cubrir al llamador directo; `install` es
  una superficie privilegiada in-process que solo invocan las tools. Si un transporte llegara a
  exponerla, hay que mover la autorización al servicio.
- **H6 · El lint no es un parser.** Enmascara comentarios y contenidos de cadena (incluidas las
  interpolaciones de plantilla), así que una descripción que mencione `fetch` no rechaza el
  componente, pero una expresión dentro de `${…}` tampoco se inspecciona. Es un lint de
  portabilidad, no una barrera.
- **H7 · El registro de Stroma es compartido por el árbol de la sesión.** Un `provide` de una
  extensión es visible para la sesión y choca con un proveedor existente; el loader reporta el
  conflicto y revierte. No hay namespace por extensión en esta fase.
- **H8 · `inject`/`provide` del input son metadata de la instalación.** El loader usa los del
  módulo, no los de la llamada. La aprobación muestra el source completo, así que una discrepancia
  es visible para quien decide, pero el resultado no la comprueba. Queda como **P11.7**.

## 6. Deuda nueva

| Id        | Deuda                                                                                                                                                                  | Impacto |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| **P11.1** | Limpiar la versión huérfana de una instalación fallida cuando había una anterior (falta un `removeVersion` en el puerto).                                              | Bajo    |
| **P11.2** | Atribución exacta de tools por extensión, sin depender del diff del registro.                                                                                          | Bajo    |
| **P11.3** | Aislamiento de ejecución (worker/subproceso) y límite de tiempo para el código generado. Fuera del MVP.                                                                | Alto    |
| **P11.4** | **P10.2** sigue abierta: el `.jsonl` de sesiones une rutas con `/`; el store de extensiones usa los ayudantes de su plataforma, pero la sesión no declara `pathStyle`. | Medio   |
| **P11.5** | El caché de módulos crece con versiones exitosas; el tope de 16 instalaciones por sesión y el borrado de la sesión lo acotan. No hay LRU.                              | Bajo    |
| **P11.6** | La suite completa bajo Bun sigue pendiente (`@std/assert`), aunque su contrato de plataforma corre.                                                                    | Medio   |
| **P11.7** | Validar que `inject`/`provide` del input coinciden con los del módulo, o reportar los reales.                                                                          | Bajo    |

## 7. Archivos

Nuevos:

- `rorqual/src/capabilities/extensions.ts` — host, servicio, tools y cleanup.
- `rorqual/src/capabilities/extension-source.ts` — validación de portabilidad y hash.
- `platforms/deno/src/extensions.ts`, `platforms/node/src/extensions.ts`.
- `rorqual/tests/extensions.test.ts` — 21 pruebas.
- `examples/extension-smoke.ts`.
- Este documento.

Modificados: `rorqual/src/contracts.ts`, `rorqual/mod.ts`, `platforms/*/mod.ts`,
`platforms/bun/src/platform.ts`, `platforms/*/tests/contract.test.ts`,
`tools/platform-contract/contract.ts`, `deno.json`, `README.md`, `platforms/README.md`,
`examples/README.md`, `docs/guia-uso.md`, `docs/development-log.md`, `docs/fase-7-plan.md`,
`stroma-rorqual.md`.

## 8. Veredicto

**Cerrada.** La autoextensión es una capacidad más de la composición: el núcleo de Stroma no cambió,
el harness no nombra ningún host (`check:no-host` verde) y el mismo contrato de store se cumple en
Deno, Node y Bun. El agente puede detectar una carencia, generar un componente, instalarlo con
aprobación, usarlo en el turno siguiente, retirarlo y recuperarlo al reabrir la sesión. Los límites
—código in-process, sin sandbox, sin Workers— quedan explícitos y con deuda asignada.
