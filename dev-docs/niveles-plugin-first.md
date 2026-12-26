# Los tres niveles de plugin-first

| Campo       | Valor                                                                                                                                           |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Estado      | **Arquitectura.** El nivel 3 es el vigente e implementado (A1, A2 y B, D201–D225); el nivel 2 queda como histórico ([`nivel-3.md`](nivel-3.md)). |
| Ámbito      | Modelo de pluginización de Rorqual: composición, perfiles, modos, despliegue de extensiones y cliente.                                          |
| Decisiones  | D131 (plugin-first), D156–D173 (M16 y cierre de Fase 14), D179 (M18: `serve`/`web-basic` como plugins) y D201–D225 (nivel 3).                      |
| Documentos  | [`plugin-first.md`](plugin-first.md), [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md), [`lanzador.md`](archive/lanzador.md), [`nivel-3.md`](nivel-3.md), [`README.md`](README.md). |
| Comparativa | La comparativa de autoextensión.                              |

Este documento explica los tres niveles, los compara y fija cuál está vigente, cuál es histórico y
cuál fue una dirección. No es un plan de implementación: las entregas viven en
[`archive/fase-14-plan.md`](archive/fase-14-plan.md) y en el backlog.

---

## 1. Propósito

Las definiciones de los niveles estaban dispersas:
[`serve-plugin-first.md`](archive/serve-plugin-first.md#L44-L80) las cita para justificar que su plan se
queda en el nivel 2, [`a2ui/ui-generativa.md`](a2ui/ui-generativa.md) §11 las usa para situar la UI,
y [`archive/fase-14-plan.md`](archive/fase-14-plan.md#L357-L371) registra el nivel 3 como dirección
no comprometida. Faltaba un documento que las reuniera y dijera, sin ambigüedad, qué es cada una.

La respuesta corta:

- **Nivel 1** — composición en código, sin despliegue. Es el estado **anterior** a M14; ya no es el
  vigente.
- **Nivel 2** — plugins de host con el perfil como unidad de despliegue y aprobación humana. Fue el
  **vigente** desde M14 hasta el cierre del nivel 3, y quedó cerrado con M16.
- **Nivel 3** — todo es plugin: el perfil es una lista de plugins con dependencias, y los modos, el
  transporte y el cliente son plugins. Es el **vigente**, implementado en A1, A2 y B (D201–D225).

---

## 2. Qué se agregó desde la comparativa

La comparación inicial describía a Rorqual como «autoextensión de sesión». Ese régimen ya no existe:
M16.1 lo retiró y D156 lo reemplazó por el despliegue de perfil. Lo que se agregó después cambia el
punto de partida del documento:

| Agregado                                           | Qué cambia                                                                                                                                                                                                                                                                    |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M16.1 — retirada de la autoextensión de sesión** | Se van `create_component`/`remove_component`/`list_components`, el store por sesión, su índice, su tope y su aprobación. La sesión solo instancia.                                                                                                                            |
| **M16.2 — contrato de despliegue**                 | `install_extension`, `remove_extension` y `list_extensions`; manifiesto; aprobación `(perfil, id@hash)`; segunda tarjeta para otro perfil (D165); sin perfil no hay destino (D166); el perfil no puede `allow` su propio despliegue (D167); rastro `extension.deploy` (D164). |
| **M16.3 — builder y análisis**                     | `BuilderPort`, `analyzeSource` y `CapabilityReport` con `verified`/`declared`/`unverified` (D159, D160, D168–D170). El hash es el del bundle normalizado; lo aprobado es lo observado.                                                                                        |
| **M16.4 — Creator y recarga**                      | `creatorComposition`, `build_extension`, recarga diferida al cierre del run (D172). No hay modo `creator`: es una composición (D161).                                                                                                                                         |
| **D158 — sin generación**                          | La cabecera v6 no lleva `generation` ni `profileDigest`; `profile` es metadata informativa. Se retiran snapshot, verificación y declaración archivada.                                                                                                                        |
| **D162 — formato v6 sin compatibilidad**           | v4 y v5 se rechazan; el producto empieza en 1.0.0.                                                                                                                                                                                                                            |
| **D173 — Fase 14 cerrada**                         | M16.5 (publicación) queda fuera de alcance. P19 (bundler real, multi-archivo, browser/workers, HMR, UI, recolección, nivel 3) y P20 (confirmación tipada) siguen abiertas.                                                                                                    |
| **`serve` plugin-first**                           | **Hecho en M18 (D179):** `serve` y `web-basic` son composiciones de plugins sobre el carrier; P21 cerrada. Abrir la superficie a artefactos de perfil (`mount: "profile"`) **está hecho desde M20 (D182)**: corre una vez por proceso y registra rutas.                                                                       |
| **Cliente web borrador**                           | Shell más regiones; los plugins aportan caras, no reemplazan el shell. El plan de `serve` ya existe (M18); el diseño del cliente sigue abierto.                                                                                                                               |
| **A2UI**                                           | UI declarativa como contrato; encaja con el nivel 3, pero no lo decide; el prototipo lo explora aparte en `web-a2ui` (D288–D290).                                                                                                                                                                |

La comparación también dejó una lección que sigue vigente: DSH pluginiza todo con Cordis y el agente
instala bundles en el perfil; Rorqual llegó a la misma agencia (B) sin adoptar Cordis. El nivel 3
extendió esa agencia a los modos, el transporte y el cliente (D201–D225).

---

## 3. Los tres niveles

### 3.1 Nivel 1 — composición en código, sin despliegue

Es el estado anterior a M14, sin contar la autoextensión de sesión de Fase 7, que fue un régimen
aparte y quedó retirada por M16.1. El núcleo posee el contrato, el formato, el enforcement y las
invariantes; las capacidades, tools, políticas y backends son componentes; la composición es una
función en código y, cuando existe perfil (M13), el perfil elige una de las registradas.

| Eje                           | Cómo queda                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Qué es plugin**             | Capacidades, tools, políticas, backends, presentación.                                                                                   |
| **Composición**               | Código: `SessionCompositionEntry.build` devuelve componentes ([`rorqual/src/composition.ts`](../rorqual/src/composition.ts)).            |
| **Perfil**                    | Si existe (M13), elige una composición registrada y fija opciones (R1/R3 de [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md#L102-L135)). |
| **Modos**                     | Registro en código (`ModeRegistry`).                                                                                                     |
| **Extensión desde el agente** | No hay despliegue. La autoextensión de sesión de Fase 7 fue un régimen aparte, retirado por M16.1.                                       |
| **Personalización**           | Código o perfil; no hay plugin de personalización.                                                                                       |
| **Hot reload**                | No.                                                                                                                                      |
| **Estado**                    | **Histórico.** No es el vigente.                                                                                                         |

El nivel 1 es el más auditable: para saber qué corre se lee la composición. Pero no responde a la
pregunta que abrió M14: ¿cómo instala el agente una capacidad nueva **en el perfil** sin que un
humano edite código?

### 3.2 Nivel 2 — plugins de host y perfil como unidad de despliegue

Es el **histórico** del nivel 3: fue el vigente desde M14 hasta que A1, A2 y B lo reemplazaron. El
perfil es la unidad de carga y de aprobación; la sesión solo instancia; el agente instala, retira y
lista extensiones del perfil con aprobación humana. La composición sigue siendo código —el modo es
un registro, la base es una composición registrada—, pero el perfil declara artefactos en su índice.

| Eje                           | Cómo queda                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Qué es plugin**             | Capacidades, tools, políticas, backends, presentación y artefactos de perfil (incluida la personalización).                       |
| **Composición**               | Código base (`capabilities`/`creator`) + índice de artefactos del perfil.                                                         |
| **Perfil**                    | Unidad de carga y aprobación; declara artefactos en `profiles/<name>/extensions/index.jsonl`; la sesión monta el perfil al nacer. |
| **Modos**                     | Registro en código; el perfil elige uno.                                                                                          |
| **Extensión desde el agente** | Sí: `install_extension`, `remove_extension`, `list_extensions`, con tarjeta y aprobación durable `(perfil, id@hash)`.             |
| **Personalización**           | Un artefacto de perfil más; no hay un contrato separado.                                                                          |
| **Hot reload**                | No hay watcher. La recarga se difiere al cierre del run (`run.settled`) cuando el perfil es el de la sesión (D172).               |
| **Ecosistema**                | Bundle de un archivo; `format: "package"` reservado y rechazado; publicación fuera de alcance (M16.5).                            |
| **Estado**                    | **Histórico** desde el nivel 3; cerrado en su momento (M14, M16, D173).                                                          |

El nivel 2 no es «nivel 1 con una tool más». Cambia la unidad: la extensión deja de ser código que
el agente escribe en la sesión y pasa a ser un artefacto que el agente despliega en el perfil, con
aprobación humana y alcance declarado. La sesión ya no tiene índice propio, ni generación, ni
snapshot; el perfil vigente es la verdad (D158).

Lo que el nivel 2 **no** hace: un modo no se puede instalar, el transporte no es un plugin, el
cliente no es un plugin y el perfil no es una lista de plugins: eso es el nivel 3, ya vigente.

### 3.3 Nivel 3 — todo es plugin

Es el **vigente** (D201–D225, [`nivel-3.md`](nivel-3.md)). El perfil es una lista de plugins con
dependencias; los modos, el transporte y el cliente son plugins; el loader resuelve el grafo.
El perfil dejó de ser una selección y pasó a ser una composición.

| Eje                           | Cómo queda                                                                         |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| **Qué es plugin**             | Todo: capacidades, tools, políticas, personalización, modos, transporte y cliente. |
| **Composición**               | Declarativa: lista de plugins con dependencias; el loader resuelve.                |
| **Perfil**                    | **Define** la composición; sigue siendo dato inerte, pero el dato es el grafo.     |
| **Modos**                     | Plugins con contrato propio: puertos, `start`, `stop`, transporte.                 |
| **Extensión desde el agente** | El agente instala plugins que pueden añadir un modo, un transporte o una tool.     |
| **Personalización**           | Un plugin más.                                                                     |
| **Hot reload**                | Necesario para recomponer el grafo; sin él, reinicio.                              |
| **Ecosistema**                | Grafo, versiones, dependencias, registro, probablemente resolución en runtime.     |
| **Estado**                    | **Vigente e implementado:** A1, A2 y B (D201–D225).                                |

El nivel 3 no es «el nivel 2 con más plugins». Es un cambio de naturaleza del perfil: de
**selección** a **composición**. La inercia se conserva —leer no ejecuta—, pero la fuente de verdad
deja de ser el código y pasa a ser la lista.

Y hay un matiz sobre «cada modo es una lista de plugins»: un modo no es solo una lista. Es un plugin
que aporta el transporte y el bucle, más la lista de plugins que ese modo activa. `serve` no es una
lista; es un plugin que monta HTTP/SSE y declara los puertos que necesita. La lista es la
composición; el modo es una entrada de esa lista con un contrato propio.

---

## 4. Comparación por ejes

| Eje                       | Nivel 1 (histórico)       | Nivel 2 (histórico)                            | Nivel 3 (vigente)                                |
| ------------------------- | ------------------------- | ---------------------------------------------- | ------------------------------------------------ |
| **Unidad de composición** | Código                    | Código base + índice de artefactos             | Lista declarativa de plugins                     |
| **Quién compone**         | El entrypoint             | El entrypoint + el perfil                      | El loader, desde el perfil                       |
| **El perfil…**            | Elige una composición     | Elige una base y declara artefactos            | Define la composición                            |
| **Los modos…**            | Registro en código        | Registro en código                             | Plugins                                          |
| **El agente…**            | Usa                       | Instala, retira y lista artefactos del perfil  | Instala plugins, modos y transporte              |
| **Personalización**       | Código o perfil           | Artefacto de perfil                            | Plugin                                           |
| **Aprobación**            | No aplica                 | Tarjeta `(perfil, id@hash)`, durable, por hash | Tarjeta con grafo de dependencias                |
| **Hot reload**            | No                        | Recarga diferida al cierre del run             | Recomposición del grafo                          |
| **Ecosistema**            | No                        | Bundle de un archivo; sin registro             | Grafo, registro, dependencias                    |
| **Auditabilidad**         | Alta: composición legible | Alta: base + índice + log + approvals          | Media: hay que componer el grafo                 |
| **Portabilidad**          | Alta                      | Alta: bundle por archivo                       | Alta si el formato y el resolvedor son portables |
| **Estado**                | Histórico                 | Cerrado; histórico desde el nivel 3            | Vigente e implementado                           |

La lectura: el nivel 1 es simple y auditable, pero no permite que el agente extienda. El nivel 2 dio
la extensibilidad con un coste medio y conservó la auditabilidad. El nivel 3 da la uniformidad y el
ecosistema, y para eso cambió la naturaleza del perfil y exigió un resolvedor, un ciclo de vida y
una aprobación con grafo: es el vigente desde A1, A2 y B.

---

## 5. Lo que el nivel 2 ya resolvió

M16 cerró el ciclo funcional. No es una propuesta: está implementado y probado.

| Pieza                                      | Qué hace                                                                                                                                                                       | Decisión              |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------- |
| **Retirada de la autoextensión de sesión** | Sin tools de sesión, sin store por sesión, sin índice, sin generación.                                                                                                         | D156, D158, D162      |
| **Aprobación**                             | Tarjeta con perfil, artefacto, dependencias, capacidades, procedencia y efecto; `(perfil, id@hash)`; cada hash se aprueba; otro perfil pide una segunda tarjeta.               | D157, D165, D167      |
| **Sin perfil no hay destino**              | Falla con `invalid_input` y pide `--profile`; no inventa un perfil.                                                                                                            | D166                  |
| **Rastro**                                 | `extension.deploy` en el log de la sesión, con acción, id, hash, perfil y fecha.                                                                                               | D164                  |
| **Builder**                                | `BuilderPort` en el harness, implementación de referencia; análisis estático con `verified`/`declared`/`unverified`; hash del bundle normalizado; lo aprobado es lo observado. | D159, D160, D168–D170 |
| **Creator**                                | Composición registrada, no modo; monta installer, builder y tools; el perfil ordinario no los monta.                                                                           | D161, D171            |
| **Recarga**                                | Diferida al cierre del run si el perfil es el de la sesión; si falla, la extensión queda `failed` y el perfil conserva la instalación.                                         | D172                  |
| **Formato v6**                             | `profile` como metadata; sin `generation` ni `profileDigest`; v4/v5 rechazados.                                                                                                | D158, D162            |

La validación de M16.1 declaró 798 pruebas en Deno y Node, contratos 27/28/27 y modos 17/17/17. La
suite vigente es **1480** pruebas en Deno, con contratos **31/32/30** y modos **21/21/21**, y
`deno task verify` está en 0 en Deno, Node y Bun. El smoke `smoke:deployment` recorre instalar en el
perfil, montar, usar, reabrir, retirar y recargar.

---

## 6. Lo que faltaba para el nivel 3

P19 es el inventario de deuda que incluía el nivel 3, no solo lo que le faltaba al nivel 2. Es el
catálogo de lo que necesitaba; el texto describe el hueco, y ya está decidido e implementado.

- **Resolución de paquetes en runtime.** `format: "package"` está reservado y se rechaza; el builder
  actual produce un archivo. El nivel 3 necesita un grafo de dependencias y una resolución, o un
  bundle multi-archivo.
- **Multi-archivo.** El store y el descriptor actuales aceptan un archivo; un plugin de varios
  módulos exige un formato de paquete.
- **Browser/workers.** El bundle es portable, pero no hay `FsBackend` sobre OPFS/R2 ni home; el
  despliegue no existe ahí.
- **HMR de perfil.** El nivel 2 recarga la sesión; el nivel 3 necesita recomponer el grafo sin
  reiniciar.
- **UI de extensiones.** El cliente es de producto y básico desde M19 (dos paneles, sin regiones); el
  roster de plugins de cliente (camino 1) **no se compromete** por D180, y el borrador de shell con
  regiones sigue como documento histórico.
- **Recolección de módulos.** No hay poda de artefactos que ninguna sesión referencia.
- **Modos, transporte y cliente como plugins.** Es el cambio de naturaleza: `ModeRegistry` y
  `Composition` dejan de ser el registro y pasan a ser plugins con contrato propio.
- **Grafo en la aprobación.** La tarjeta actual muestra un artefacto; el nivel 3 tiene que mostrar
  un grafo y su diff.

**Estado.** Este inventario está cerrado: D201–D225 deciden cada punto y D220 fija la
frontera —D215 descarta el HMR de modo y D205 saca la publicación—, y A1, A2 y B lo
implementan ([`nivel-3.md`](nivel-3.md)).

P20 (confirmación tipada en el transporte de aprobación) sigue abierta: es deuda del nivel 2 que
condiciona el 3, porque sin una confirmación tipada la tarjeta del grafo no se cierra del todo; D207
la resolvió aprobando el plan con `y/n/a`. P21 (descomposición de `serve`) quedó **cerrada** por M18
(D179): el transporte ya es un conjunto de plugins, que era la precondición de este lado.

---

## 7. Cómo encaja con los documentos nuevos

### 7.1 `serve` plugin-first

[`serve-plugin-first.md`](archive/serve-plugin-first.md) se queda explícitamente en el nivel 2: descompone
`serve` según D131, abre su superficie a artefactos de perfil con `mount: "profile"` y propone
S3-lite (un contexto de perfil, hermano de las sesiones). No implementa el nivel 3; en ese
documento el modo sigue siendo composición en código. **S3-lite está implementado desde M20
(D182)**: el artefacto de superficie corre una vez por proceso y registra rutas, sin compartir
servicios con las sesiones; el nivel 2 tiene una superficie extensible, pero el modo no es plugin.

### 7.2 Cliente web

[`cliente-web-borrador.md`](archive/cliente-web-borrador.md) propone un shell de producto con regiones y un
roster de plugins. No es nivel 3: el shell no se configura por fila y los plugins aportan contenido
en regiones, no reemplazan el shell. Es la versión de cliente coherente con el nivel 2, con la
puerta abierta a un plugin de UI en el nivel 3.

### 7.3 A2UI

[`a2ui/ui-generativa.md`](a2ui/ui-generativa.md) propone una UI declarativa como contrato: el agente
y los plugins describen superficies en JSON y el renderer las dibuja. Encaja con el nivel 3 porque
evita plugins de UI con código en la página, pero el documento no decide el nivel 3. Es una pieza
posible, no una entrega; el prototipo en curso vive en
[`a2ui/prototipo.md`](a2ui/prototipo.md) (D288).

### 7.4 Fase 14

[`archive/fase-14-plan.md`](archive/fase-14-plan.md) §6 registra el nivel 3 como dirección no
comprometida y deja preparados el manifiesto (`provides`, `consumes`, `effects`, `deps`,
`capabilities`), `format: "package"` y `scope: "session"` reservados, y la tarjeta diseñada para un
grafo. Es la fuente de las decisiones D156–D173 y el lugar donde vive el plan de M16.

---

## 8. Riesgos y criterios

| Riesgo                            | Qué lo mitiga                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------- |
| **Fatiga de aprobación**          | Resumen y detalles progresivos; la tarjeta no puede ser un volcado.             |
| **Falsos negativos del análisis** | Los tres estados de `CapabilityReport`; no prometer exhaustividad.              |
| **Determinismo del builder**      | Criterio de aceptación entre plataformas; si falla, el hash cambia por host.    |
| **Recarga tras instalar**         | Diferida al cierre del run; reportar si la tool no está disponible en el turno. |
| **Privilegio del Creator**        | No se monta en el perfil ordinario; la instalación es solo de Creator.          |
| **Deriva documental**             | La poda es parte de la entrega, no un «después».                                |
| **Alcance del nivel 3**           | Se partió en A1, A2 y B con puertas; una sola fase lo desbordaba.               |

Criterios con los que se pasó (C1–C5), todos cumplidos al cerrar A1, A2 y B:

1. Un prototipo de «modo como plugin» funciona con los puertos del host y el contrato actual.
2. El grafo se puede mostrar en la tarjeta de aprobación de forma legible.
3. La recomposición no rompe sesiones en curso.
4. Hay un caso de uso real de modo instalable, no solo la simetría.
5. El coste de tests y documentación es asumible sin congelar el producto.

---

## 9. Recomendación

**Mantener el nivel 2. No comprometer el nivel 3.** (Recomendación histórica.)

> **Superada por D201–D225.** Este apartado recomendaba no comprometer el nivel 3. El nivel 3 se
> decidió, se repartió en A1, A2 y B ([`nivel-3.md`](nivel-3.md)) y **hoy es el vigente**. Se conserva
> porque explica por qué era la recomendación correcta hasta que se decidió lo contrario.

El nivel 2 ya resolvió el problema que abrió la comparación: el agente despliega en el perfil con
aprobación humana, sin autoextensión de sesión y sin generación, con builder determinista y recarga
diferida. Es un producto coherente y cerrado. El nivel 3 da la ventaja única —plugins portables con
efectos reversibles y aprobación por capacidades en Deno, Node y Bun— y su coste no está en el
loader: está en el resolvedor, la seguridad y la auditabilidad, que es donde A1, A2 y B pusieron el
trabajo.

La decisión de M16.5 (publicación) es independiente y ya está tomada: fuera de alcance (D173).
Reabrirla es una decisión nueva, no un pendiente olvidado.

El camino que este apartado pedía —un prototipo acotado, un modo como plugin, un perfil como lista,
un grafo en la tarjeta— es el que se siguió: el nivel 3 es el destino desde A1, A2 y B, y ya no
queda una estación por delante del nivel 2.

---

## 10. Preguntas abiertas

**Cerradas en D201–D225.** Cada pregunta tiene su `D` en
[`nivel-3.md`](nivel-3.md#L645-L676): 1 → D201 y D211, 2 → D202, 3 → D203, 4 → D204, 5 → D205,
6 → D206. La lista se conserva como registro de lo que estaba abierto.

1. **Modo como plugin.** ¿El contrato es el `Composition` actual con `ports` y `start`, o uno nuevo?
   ¿Cómo declara los puertos que consume?
2. **Grafo.** ¿La tarjeta muestra el grafo completo o el plugin raíz y sus dependencias directas?
   ¿Cómo se evita la fatiga?
3. **Browser/workers.** ¿Es una etapa de P19 o un proyecto aparte? Sin store ni home, el despliegue
   no existe.
4. **Cliente.** ¿El shell con regiones es el destino del nivel 2, o se espera a un plugin de UI del
   nivel 3?
5. **Publicación.** ¿M16.5 se reabre? D173 la dejó fuera; reabrirla exige una decisión nueva.
6. **A2UI.** ¿Es una pieza del nivel 3 o una dirección paralela? El documento no la compromete; el
   prototipo la explora aparte (D288).

---

## Apéndice. Evidencia

- Plugin-first y niveles: [`plugin-first.md`](plugin-first.md), D131;
  [`serve-plugin-first.md`](archive/serve-plugin-first.md) §3;
  [`a2ui/ui-generativa.md`](a2ui/ui-generativa.md) §11.
- Nivel 2 histórico: [`modelo-extensiones.md`](../dev-docs/modelo-extensiones.md),
  [`archive/fase-14-plan.md`](archive/fase-14-plan.md), [`development-log.md`](development-log.md)
  D156–D173.
- Retirada de la autoextensión de sesión: [`development-log.md`](development-log.md) §M16.1.
- Aprobación y despliegue: [`development-log.md`](development-log.md) D157, D164–D167.
- Builder y capacidades: [`development-log.md`](development-log.md) D159, D160, D168–D170.
- Sin generación y v6: [`development-log.md`](development-log.md) D158, D162.
- Nivel 3 vigente e implementado: [`nivel-3.md`](nivel-3.md), D201–D225;
  [`archive/fase-14-plan.md`](archive/fase-14-plan.md) §6 conserva el registro de cuando era dirección.
- Cliente: [`cliente-web-borrador.md`](archive/cliente-web-borrador.md).
- Comparación con DSH:
  la comparativa de autoextensión.
