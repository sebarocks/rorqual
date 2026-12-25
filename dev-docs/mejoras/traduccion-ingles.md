# Traducción al inglés (Niveles 1 y 2)

| Campo        | Valor                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado       | **Propuesta no comprometida.** No hay plan aprobado ni `D`; no se implementa ahora.                                                                                                                                                                                                                                                                                                   |
| Origen       | Publicación dual en JSR y npm (D326), posicionamiento SDK/harness-first con `web-a2ui` como camino dorado (D325) y evaluación del idioma en el repositorio al corte de `0.3.0`.                                                                                                                                                                                                       |
| Ámbito       | Traducción directa al inglés de la cara pública (Nivel 1) y de las superficies de runtime/UX —CLI, prompt/catálogo A2UI y clientes web— (Nivel 2), sin introducir i18n ni reescribir `dev-docs/`.                                                                                                                                                                                     |
| Decisiones   | Ninguna. Preguntas abiertas: **TR1–TR5**.                                                                                                                                                                                                                                                                                                                                             |
| Evidencia    | [`README.md`](../../README.md), [`docs/README.md`](../../docs/README.md), [`args.ts`](../../launcher/src/args.ts), [`render.ts`](../../launcher/src/render.ts), [`config.ts`](../../launcher/src/modes/config.ts), [`catalog.json`](../../launcher/src/a2ui/catalog.json), [`themes.ts`](../../web/ui/src/themes.ts), [`generate-web-assets.ts`](../../tools/generate-web-assets.ts). |
| Verificación | No aplica: no hay código.                                                                                                                                                                                                                                                                                                                                                             |

El repositorio tiene hoy una **frontera de idioma asimétrica**: los contratos técnicos, los nombres
de símbolos, las rutas HTTP, los flags del CLI, las descripciones de tools del núcleo y casi todos
los errores de runtime ya están en inglés, mientras que la cara pública (README, `docs/`,
descripciones de paquetes npm), el CLI (`--help`, `config`), el prompt/catálogo de A2UI y los
clientes web (`web-a2ui`, `web-basic`, `@rorqual/webui`) están en español.

Esta nota propone una traducción acotada a **Nivel 1 + Nivel 2** (cara pública y UX en inglés
directo, sin capa i18n), dejando fuera el JSDoc exhaustivo del árbol interno hasta que se cierre
[`api-publica.md`](api-publica.md) y manteniendo `dev-docs/` y `dev-docs/archive/` en español.

---

## 1. Diagnóstico del estado actual

Al corte de `0.3.0`, el idioma del repositorio se reparte en cuatro zonas bien diferenciadas:

| Zona                                        | Idioma actual     | Situación                                                                                                                                                                                                            |
| ------------------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Contratos, API, tools y errores de core** | Inglés            | Identificadores, exports, flags, rutas HTTP, formatos `.jsonl`, tools de `rorqual/src/capabilities/*`, roles de subagentes y errores de `rorqual`/`plugins`/`platforms`/`sandbox`.                                   |
| **Cara pública y distribución**             | Español           | `README.md`, `docs/*`, READMEs de cada paquete, `examples/README.md`, ejemplos visibles (`agent.ts`, `hello.ts`) y campo `description` en los `package.json`.                                                        |
| **Superficies de runtime y UX**             | Híbrido (ES / EN) | `core-commands.ts` y errores del núcleo salen en inglés, pero `launcher/` (`--help`, `config`), `render_ui`/catálogo A2UI, `web-a2ui`, `web-basic` y mensajes sueltos en `hosts/` y `http-auth.ts` salen en español. |
| **Documentación interna e historia**        | Español           | Comentarios internos, nombres de tests, `dev-docs/` y `dev-docs/archive/` (el mayor volumen textual del repositorio; sin impacto para el usuario final).                                                             |

Dos detalles estructurales condicionan el trabajo en el cliente web:

1. **Propiedad tras D330:** los paneles de Ajustes (`provider-panel.js` y `theme-settings.js`) viven
   ahora en paralelo dentro de `web/a2ui/lib/` y `web/basic/lib/` y no los sincroniza
   [`generate-web-assets.ts`](../../tools/generate-web-assets.ts); traducirlos exige editar ambos
   clientes. En cambio, los seis módulos de `web/a2ui/lib/a2ui/` sí se copian automáticamente a
   `launcher/src/a2ui/lib/a2ui/` al ejecutar `deno task generate:web`.
2. **Símbolos en español en temas v2:** [`web/ui/src/themes.ts`](../../web/ui/src/themes.ts) y
   [`web/ui/lib/themes.js`](../../web/ui/lib/themes.js) combinan textos visibles en español
   (`themeSourceLabel`, `activeThemeSummary`, metadatos `license`/`variant`) con identificadores en
   español en la interfaz pública del controlador (`globalThis.RORQUAL_TEMAS`, `tema`, `temario`,
   `normalizarTema`, `actual`, `definir`, `suscribir`).

---

## 2. Alcance propuesto: Niveles 1 y 2

Se recomienda ejecutar el cambio en **inglés directo** (sin i18n) y dividido en dos niveles
entregables por separado. Si se busca un primer paso rápido, el Nivel 1 se sostiene solo; el Nivel 2
completa la consistencia del producto en ejecución.

### Nivel 1 — Cara pública y distribución

Objetivo: que cualquier persona que llegue desde GitHub, npm o JSR entienda, instale y pruebe
Rorqual en inglés sin barreras de idioma.

- **Raíz y paquetes:** [`README.md`](../../README.md), los READMEs de cada paquete publicado
  (`rorqual/`, `stroma/packages/core/`, `launcher/`, `sandbox/`, `plugins/providers/`,
  `platforms/*`, `hosts/*`, `web/*`) y [`platforms/README.md`](../../platforms/README.md).
- **Metadatos de publicación:** campo `description` en los `package.json` de los paquetes publicados
  en npm.
- **Documentación de usuario (`docs/`):** guía principal y guías de uso por runtime, proveedores,
  capacidades, plataformas y [`docs/versiones.md`](../../docs/versiones.md) (ver **TR4** sobre los
  nombres de archivo).
- **Ejemplos de entrada:** [`examples/README.md`](../../examples/README.md) y salida visible de los
  ejemplos citados en el README raíz (`examples/hello.ts`, `examples/agent.ts`).

### Nivel 2 — Runtime y UX (CLI, A2UI y clientes web)

Objetivo: eliminar la mezcla actual español/inglés en tiempo de ejecución y unificar el idioma de
los prompts enviados al LLM.

**Corte 2A — CLI, runtime residual y prompt A2UI:**

- **CLI y lanzador:** ayuda y descripciones de flags en
  [`launcher/src/args.ts`](../../launcher/src/args.ts),
  [`launcher/src/render.ts`](../../launcher/src/render.ts), modos interactivos
  ([`launcher/src/modes/config.ts`](../../launcher/src/modes/config.ts) y demás modos con salida
  humana) y descripciones de composiciones en
  [`rorqual/src/composition.ts`](../../rorqual/src/composition.ts).
- **Mensajes residuales del núcleo y hosts:**
  [`rorqual/src/http-auth.ts`](../../rorqual/src/http-auth.ts),
  [`rorqual/src/core-commands.ts`](../../rorqual/src/core-commands.ts),
  [`rorqual/src/presenter.ts`](../../rorqual/src/presenter.ts),
  [`hosts/deno/src/harness.ts`](../../hosts/deno/src/harness.ts) y
  [`hosts/node/src/harness.ts`](../../hosts/node/src/harness.ts).
- **Catálogo y prompt A2UI:** instrucciones y descripciones en
  [`launcher/src/a2ui/catalog.json`](../../launcher/src/a2ui/catalog.json),
  [`launcher/src/a2ui/tool.ts`](../../launcher/src/a2ui/tool.ts) y ejemplos de
  [`launcher/src/a2ui/prompt.ts`](../../launcher/src/a2ui/prompt.ts) (actualizando las pruebas que
  validan los ejemplos contra el store).

**Corte 2B — Clientes web y `@rorqual/webui`:**

- **Primitivas compartidas (`web/ui/`):** etiquetas y mensajes visibles en `web/ui/lib/`
  (`approval.js`, `code-copy.js`, `execution-modes.js`, `themes.js`) y helpers puros
  `themeSourceLabel` / `activeThemeSummary` en [`web/ui/src/themes.ts`](../../web/ui/src/themes.ts).
- **Clientes `web-a2ui` y `web-basic`:** `lang="en"` en ambos `index.html`, textos de `app.js`,
  paneles propios (`provider-panel.js`, `theme-settings.js`, `web-search-panel.js`, `confirm.js`,
  `trajectory.js`, `calls.js`, `surfaces.js`, `tool-result.js`, `transcript.js`, `fixture.js`) y
  mensajes de diagnóstico en `web/a2ui/lib/a2ui/` (`catalog.js`, `protocol.js`, `renderer.js`,
  etc.).
- **Regeneración y pruebas:** ejecutar `deno task generate:web` (regenera `assets.generated.ts` y
  sincroniza los seis módulos de `launcher/src/a2ui/lib/a2ui/`) y actualizar las aserciones de
  `web/tests/`, `launcher/tests/` y `rorqual/tests/` acopladas a literales en español.

### Orden recomendado

1. **Nivel 1** primero (riesgo bajo, sin tocar runtime ni tests de comportamiento).
2. **Corte 2A** (CLI + runtime residual + prompt A2UI) con `deno task verify`.
3. **Corte 2B** (clientes web + `@rorqual/webui` + `generate:web`) con `deno task verify` y smokes
   web/CDP.
4. Dejar el **Nivel 3** (JSDoc público de JSR) acoplado al cierre de
   [`api-publica.md`](api-publica.md) para no traducir símbolos internos que luego cambien de lugar
   o salgan de la superficie pública.

---

## 3. Preguntas abiertas

### TR1 — ¿Se ejecuta ahora o junto con `api-publica.md` (`createAgent`)?

Si la difusión pública externa espera a que exista `@rorqual/harness/agent`, conviene coordinar
Nivel 1 + 2 con ese mismo `MINOR` para publicar SDK, guía de embebido y clientes ya en inglés de una
vez. Si se quiere abrir el repositorio antes para probar `web-a2ui` y el CLI, Nivel 1 + 2 puede
salir en un `MINOR` previo sin depender de `createAgent`.

### TR2 — ¿Inglés directo o infraestructura de i18n?

La propuesta recomienda **inglés directo sin i18n**. A2UI y `@rorqual/webui` siguen declarados como
superficies _en evolución_ (D326) y aún tienen duplicación entre `web-a2ui` y `web-basic`. Mantener
diccionarios de traducción en CLI y web añadiría fricción a cada cambio sin demanda demostrada de
múltiples idiomas. ¿Se confirma inglés único por ahora?

### TR3 — ¿Se mantienen o se renombran `RORQUAL_TEMAS` y `ThemeController`?

En [`web/ui/src/themes.ts`](../../web/ui/src/themes.ts) solo traducir las cadenas visibles
(`themeSourceLabel`, `activeThemeSummary`) evita una ruptura en `@rorqual/webui/themes`. Renombrar
`RORQUAL_TEMAS`, `tema`, `temario`, `normalizarTema`, `actual`, `definir` y `suscribir` limpiaría la
API, pero es rupturista para consumidores externos del contrato de temas v2 y exige nota en
[`docs/versiones.md`](../../docs/versiones.md) y `CHANGELOG.md`. La recomendación por defecto es no
renombrar esos símbolos en este cambio (o decidirlo explícitamente como cambio rupturista de
`MINOR`).

### TR4 — ¿Se conservan o se traducen los slugs de archivo en `docs/`?

Traducir el contenido de `docs/uso.md`, `docs/proveedores.md`, `docs/capacidades.md`,
`docs/plataformas.md` y `docs/versiones.md` manteniendo los nombres de archivo evita romper enlaces
entrantes (incluyendo los que ya viven en `dev-docs/` y en releases anteriores). Renombrarlos a
`docs/usage.md`, `docs/providers.md`, etc. deja URLs limpias en GitHub pero obliga a actualizar
todas las referencias en `README.md`, `AGENTS.md` y `dev-docs/` vivos (sin tocar
`dev-docs/archive/`).

### TR5 — ¿Qué pasa con `CHANGELOG.md` histórico y `AGENTS.md`?

- **`CHANGELOG.md`:** la opción más pragmática es dejar las secciones históricas (`0.1.0`–`0.3.0`)
  como están y redactar en inglés a partir de la siguiente versión, en lugar de reescribir historia.
- **`AGENTS.md`:** si se esperan contribuidores externos o flujos de agentes en inglés, traducir
  `AGENTS.md` (son ~40 líneas) es barato y aclara las fronteras; `dev-docs/` puede seguir en español
  porque los modelos operan en ambos idiomas sin penalización relevante.

---

## 4. Criterios si se aprueba

- **Nivel 1:**
  - `README.md`, `docs/*`, los READMEs de paquetes, `examples/README.md` y las descripciones de los
    `package.json` están en inglés, con enlaces internos verificados y sin copiar recuentos
    volátiles ([`metodologia.md`](../metodologia.md) §6.4).
  - `deno task check:version` y `deno task publish:dry-run` pasan en 0 y reflejan descripciones en
    inglés en los artefactos empaquetados.
- **Nivel 2:**
  - `rorqual --help`, los subcomandos del CLI (`config`, `repl`, `profile`, `providers`,
    `migrate-home`), `web-a2ui`, `web-basic` y los mensajes visibles de `@rorqual/webui` responden
    en inglés de forma consistente (sin mezcla español/inglés).
  - `launcher/src/a2ui/catalog.json`, `prompt.ts` y `tool.ts` exponen instrucciones y ejemplos en
    inglés, y los ejemplos siguen pasando la validación real contra el store de A2UI.
  - `deno task generate:web` deja el árbol limpio y `web/tests/assets.test.ts` pasa sin derivas.
  - `deno fmt --check`, `deno lint` y `deno task verify` salen en 0 (Deno, Node y Bun).
  - `deno task smoke:web` y `deno task smoke:web-onboarding-cdp` (o recorrido manual del camino
    dorado de [`camino-dorado.md`](../camino-dorado.md)) pasan verificando la UI en inglés.

---

## 5. Fuera de alcance

- **Nivel 3 (JSDoc del SDK completo):** traducir la documentación inline de los módulos internos y
  de `rorqual/mod.ts` antes de fijar el mapa de API pública en [`api-publica.md`](api-publica.md).
- **Nivel 4 (traducción total del repositorio):** comentarios internos de implementación, nombres de
  pruebas unitarias, entradas históricas de `CHANGELOG.md`, `dev-docs/` y `dev-docs/archive/`
  (congelado por regla en [`AGENTS.md`](../../AGENTS.md)).
- **Internacionalización (i18n):** selector de idioma, archivos de locales o detección automática de
  `Accept-Language` / `navigator.language`.
- **Cambios de contrato o formato:** no se renombran flags del CLI, nombres de tools, rutas HTTP,
  claves JSON ni formatos persistentes (`.jsonl`, perfiles, credenciales).

---

## 6. Coste y riesgos

- **Coste.**
  - **Nivel 1:** bajo (1–2 días). Trabajo puramente documental y de manifiestos.
  - **Nivel 2:** medio (3–5 días). Mecánico en su mayoría, pero exige coordinar `launcher/`,
    `web/ui`, `web/a2ui`, `web/basic`, la regeneración de assets y las aserciones de tests.
- **Nivel de revisión** ([`metodologia.md`](../metodologia.md) §3.3): **Bajo** para Nivel 1
  (autorevisión + enlaces + `verify`); **Medio** para Nivel 2 porque modifica el prompt/catálogo de
  A2UI y la UI web (autorevisión + `verify` + smoke web/CDP).
- **Riesgos y mitigaciones:**
  - **Regresión silenciosa en `render_ui`:** traducir `catalog.json` y `prompt.ts` cambia el texto
    que guía al modelo para componer superficies A2UI. _Mitigación:_ validar `EXAMPLE_MESSAGES` y
    `EXAMPLE_UPDATE_MESSAGES` contra el store real en la suite y correr una comprobación en vivo de
    `web-a2ui` con un modelo real.
  - **Deriva entre `web-a2ui` y `web-basic`:** `provider-panel.js` y `theme-settings.js` están
    duplicados desde D330. _Mitigación:_ traducirlos en pareja y comparar el diff de ambos archivos
    antes de regenerar assets con `deno task generate:web`.
  - **Tests rotos por acoplamiento a cadenas:** varias pruebas en `web/tests/` y `launcher/tests/`
    validan mensajes exactos en español. _Mitigación:_ separar la actualización de aserciones por
    corte (2A y 2B) y no aprovechar el diff para cambiar comportamientos no relacionados.
  - **Ruptura accidental en `@rorqual/webui/themes`:** tocar identificadores de `ThemeController` o
    `RORQUAL_TEMAS` sin decisión explícita. _Mitigación:_ resolver **TR3** antes de editar
    `web/ui/src/themes.ts` y `web/ui/lib/themes.js`.
  - **Retrabajo documental si cambia la API pública:** traducir guías detalladas de embebido antes
    de `createAgent`. _Mitigación:_ traducir en Nivel 1 lo que existe hoy sin anticipar
    `@rorqual/harness/agent`; la guía de embebido nacerá ya en inglés al implementar
    [`api-publica.md`](api-publica.md).

---

## 7. Relación

- [`api-publica.md`](api-publica.md) — mapa de API pública, `createAgent` y guía curada del SDK
  (donde encaja naturalmente el Nivel 3 de JSDoc público).
- [`webui.md`](webui.md) y [`../a2ui/kit.md`](../a2ui/kit.md) — frontera de `@rorqual/webui` y
  contrato de temas v2 (`RORQUAL_TEMAS`, D320 y D330).
- [`../distribucion.md`](../distribucion.md) — publicación dual JSR + npm y metadatos de paquetes.
- [`../camino-dorado.md`](../camino-dorado.md) — protocolo manual de verificación de `web-a2ui`.
- [`../decisiones.md`](../decisiones.md) — D325 (posicionamiento SDK-first y camino dorado), D326
  (superficies y versionado en bloque) y D330 (recorte de `@rorqual/webui`).
- [`../../docs/versiones.md`](../../docs/versiones.md) — política de superficies y notas de
  compatibilidad entre releases.
- [`../metodologia.md`](../metodologia.md) — niveles de riesgo (§3.3), compatibilidad (§8) y regla
  sobre recuentos (§6.4).
- [`../deuda.md`](../deuda.md) — registro único de deuda abierta (para priorizar frente a las `S2`
  pendientes).
